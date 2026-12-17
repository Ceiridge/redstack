import { mechanicsFor, miningCycle, oreXp } from "@redstack/mechanics";
import type { Conversion } from "@redstack/economy";
import type { GameData } from "./index.js";

/** Expected net items at harvest, before collection and transport. */
export interface FarmSource {
  id: string;
  name: string;
  inputsPerHour: Readonly<Record<string, number>>;
  outputsPerHour: Readonly<Record<string, number>>;
  basis: "estimate" | "game-mechanic" | "measured";
  evidence: string;
  unit: string;
  /** Block to cut. A harvest interaction does not imply a removable block. */
  harvestBlock?: string;
  requirements: readonly string[];
  /** Manual picks, breaks or placements required by this harvest method.
   * Absence does not prove that an automatic design exists. */
  playerActionsPerHour?: number;
  /** One full-time operator. Additional crop units cannot copy this player. */
  occupiesPlayer?: boolean;
}

type State = Readonly<Record<string, string>>;
type Counts = Record<string, number>;

// Only the 26.3 loot subset used below. A new predicate or modifier must not
// silently turn a conditional drop into a guaranteed one.
function check(ok: unknown, value: unknown): asserts ok {
  if (!ok) throw new Error(`Unsupported harvest loot: ${JSON.stringify(value)}`);
}

function object(value: unknown, ...keys: string[]): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value), value);
  check(Object.keys(value).every(k => keys.includes(k)), value);
  return value as Record<string, unknown>;
}

function probability(value: unknown): number {
  check(typeof value === "number" && value >= 0 && value <= 1, value);
  return value;
}

function count(value: unknown): number {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0, value);
  return value;
}

/** Deterministic predicates for an empty tool, no explosion and a known block state. */
function matches(value: unknown, block: string, state: State): boolean {
  if (value === undefined) return true;
  if (value === "minecraft:tool/can_silk_touch" || value === "minecraft:tool/can_shear") return false;
  if (typeof value === "object" && value && "type" in value) {
    switch (value.type) {
      case "minecraft:survives_explosion":
        object(value, "type");
        return true;
      case "minecraft:match_block": {
        const c = object(value, "type", "blocks", "state");
        check(c.blocks === `minecraft:${block}`, value);
        const props = object(c.state, ...Object.keys(state));
        return Object.entries(props).every(([key, expected]) => {
          check(typeof expected === "string", value);
          return state[key] === expected;
        });
      }
      case "minecraft:all_of":
      case "minecraft:any_of": {
        const { terms } = object(value, "type", "terms");
        check(Array.isArray(terms) && terms.length > 0, value);
        const results = terms.map(term => matches(term, block, state));
        return value.type === "minecraft:all_of" ? results.every(Boolean) : results.some(Boolean);
      }
      case "minecraft:match_tool": {
        const { predicate } = object(value, "type", "predicate");
        check(object(predicate, "items").items === "#minecraft:cluster_max_harvestables", value);
        return false;
      }
    }
  }
  throw new Error(`Unsupported harvest condition: ${JSON.stringify(value)}`);
}

function chance(value: unknown, block: string, state: State, fortune: number): number {
  if (typeof value === "object" && value && "type" in value) {
    if (value.type === "minecraft:random_chance") return probability(object(value, "type", "chance").chance);
    if (value.type === "minecraft:table_bonus") {
      const { enchantment, chances } = object(value, "type", "enchantment", "chances");
      check(enchantment === "minecraft:fortune" && Array.isArray(chances), value);
      return probability(chances[Math.min(fortune, chances.length - 1)]);
    }
  }
  return Number(matches(value, block, state));
}

// Keep the maximum too: applying a cap to the mean of a distribution is wrong.
function stackMean(modifiers: unknown[], block: string, state: State, fortune: number): number {
  let mean = 1, max = 1;
  for (const value of modifiers) {
    check(value && typeof value === "object" && "type" in value, value);
    switch (value.type) {
      case "minecraft:explosion_decay":
        object(value, "type");
        break;
      case "minecraft:set_count": {
        const m = object(value, "type", "condition", "count");
        if (!matches(m.condition, block, state)) break;
        if (typeof m.count === "number") mean = max = count(m.count);
        else {
          const range = object(m.count, "type", "min", "max");
          const min = count(range.min);
          max = count(range.max);
          check(range.type === "minecraft:uniform" && min <= max, value);
          mean = (min + max) / 2;
        }
        break;
      }
      case "minecraft:apply_bonus": {
        const m = object(value, "type", "condition", "enchantment", "formula", "parameters");
        check(m.enchantment === "minecraft:fortune", value);
        if (!matches(m.condition, block, state)) break;
        if (m.formula === "minecraft:ore_drops") {
          check(m.parameters === undefined, value);
          // ApplyBonusCount.OreDrops: multipliers 1, 1, 2, ..., level + 1.
          mean *= 1 + fortune * (fortune + 1) / (2 * (fortune + 2));
          max *= fortune + 1;
        } else if (m.formula === "minecraft:uniform_bonus_count") {
          const extra = fortune * count(object(m.parameters, "bonusMultiplier").bonusMultiplier);
          mean += extra / 2;
          max += extra;
        } else {
          check(m.formula === "minecraft:binomial_with_bonus_count", value);
          const p = object(m.parameters, "extra", "probability");
          const trials = count(p.extra) + fortune;
          mean += trials * probability(p.probability);
          max += trials;
        }
        break;
      }
      case "minecraft:limit_count": {
        const { limit } = object(value, "type", "limit");
        check(max <= count(object(limit, "max").max), value);
        break;
      }
      default: throw new Error(`Unsupported harvest modifier: ${JSON.stringify(value)}`);
    }
  }
  return mean;
}

function expectedLoot(text: string, interaction: boolean, block: string, state: State, fortune = 0): Counts {
  const table = object(JSON.parse(text), "type", "pools", "modifier", "random_sequence");
  check(table.type === (interaction ? "minecraft:block_interact" : "minecraft:block") && Array.isArray(table.pools), table);
  const drops: Counts = {};
  function visit(value: unknown, outer: unknown[]): number {
    check(value && typeof value === "object" && "type" in value, value);
    if (value.type === "minecraft:alternatives") {
      const { children } = object(value, "type", "children");
      check(Array.isArray(children) && children.length > 0, value);
      // Only a final branch may be random. Earlier branches select by state or tool.
      for (const [i, child] of children.entries()) {
        const p = visit(child, outer);
        check(i === children.length - 1 || p === 0 || p === 1, child);
        if (p > 0) return p;
      }
      return 0;
    }
    const e = object(value, "type", "name", "condition", "modifier");
    check(e.type === "minecraft:item" && typeof e.name === "string" && e.name.startsWith("minecraft:"), value);
    const p = chance(e.condition, block, state, fortune);
    if (p > 0) {
      const mods = [e.modifier, ...outer].filter(m => m !== undefined).flat();
      drops[e.name] = (drops[e.name] ?? 0) + p * stackMean(mods, block, state, fortune);
    }
    return p;
  }
  for (const raw of table.pools) {
    const pool = object(raw, "rolls", "entries", "condition", "modifier");
    check(pool.rolls === 1 && Array.isArray(pool.entries) && pool.entries.length === 1, raw);
    if (matches(pool.condition, block, state)) visit(pool.entries[0], [pool.modifier, table.modifier]);
  }
  return drops;
}

/** Placed ore costs one item per run. A reusable pick is equipment, not loot. */
export function miningConversions(tables: GameData["lootTables"], fortune = 3): Conversion[] {
  check(Number.isInteger(fortune) && fortune >= 0 && fortune <= 3, fortune);
  const out: Conversion[] = [];
  for (const [type, xp] of Object.entries(oreXp)) {
    for (const prefix of type.startsWith("nether_") ? [""] : ["", "deepslate_"]) {
      const block = `${prefix}${type}_ore`;
      const table = tables.get(`minecraft:blocks/${block}`);
      if (!table) continue;
      const outputs = expectedLoot(table, false, block, {}, fortune);
      check(Object.keys(outputs).length === 1 && !outputs[`minecraft:${block}`], outputs);
      const cycle = miningCycle(`minecraft:${block}`, fortune);
      out.push({
        id: `mechanic:fortune_${fortune}/${block}`, kind: "mining", automatic: false, basis: "game-mechanic",
        inputs: [{ options: [`minecraft:${block}`], count: 1 }], outputs,
        player: { ...cycle, xp },
        note: `Offhand ore, netherite pick, Fortune ${fortune}, Efficiency ${cycle.enchantments.efficiency}, Unbreaking III, Mending. ` +
          (xp[1] ? `Collect ${xp.join("–")} XP per ore.` : "No mining XP. Supply external repairs."),
      });
    }
  }
  return out;
}

/** Project timed, single-input jobs into the same study as growth sources.
 * The operator supplies the input. Recovery applies only to the output. */
export function playerSources(game: GameData): FarmSource[] {
  const rows: FarmSource[] = [];
  for (const c of game.conversions) {
    if (!c.player || c.inputs.length !== 1) continue;
    const runs = 72000 / c.player.ticks;
    const slot = c.inputs[0]!;
    const outputsPerHour = Object.fromEntries(Object.entries(c.outputs).map(([item, n]) => [item, n * runs]));
    for (const item of slot.options) {
      const name = item.replace(/^minecraft:/, "");
      rows.push({
        id: `player:${c.kind}/${name}`, name: `${c.kind}: ${name}`, unit: "one operator", occupiesPlayer: true,
        inputsPerHour: { [item]: slot.count * runs }, outputsPerHour,
        playerActionsPerHour: c.player.actions.length * runs, basis: c.player.basis,
        evidence: `${c.id}: ${c.player.actions.join(" + ")} in ${c.player.ticks.toFixed(2)} ticks at 20 TPS. ` +
          `Expected yield from Java ${game.version}. ${c.player.ref ?? "Estimated cycle."}`,
        requirements: [c.note ?? c.id, "Supply the input and collect the output. Check storage and repair costs."],
      });
    }
  }
  return rows;
}

interface Harvest {
  block: string;
  state?: State;
  /** Use a harvest interaction instead of breaking this block. */
  pick?: string;
  /** Expected number of blocks of this type per cycle. */
  quantity?: number;
}

interface Rule extends Harvest {
  id?: string;
  name: string;
  unit: string;
  needs: string;
  replant?: string;
  /** The block that receives random ticks can differ from the harvested block. */
  ticking?: string;
  natural?: { ticks: number; why: string; meals?: number; extra?: Harvest };
  bonemeal?: { meals: number; why: string; extra?: Harvest };
}

const field = "Light ≥9. Center of hydrated 3×3 farmland. Keep the same crop out of the eight adjacent cells.";
// CropBlock#getGrowthSpeed: wet center, no crowding penalty. A fruit turns
// farmland into dirt before the observer fires (experiments/pumpkin-harvest.md).
const growthChecks = (wetNeighbors: number) => Math.floor(25 / (1 + 3 + wetNeighbors * 3 / 4)) + 1;
const ticksPerAge = growthChecks(8);
// At age 7, P(needs >2 meals) = 6/16 and P(needs >3) = 1/64.
const cropMeals = 2 + 6 / 16 + 1 / 64;

const rules: Rule[] = [
  ...([
    ["wheat", "Wheat", "wheat_seeds"],
    ["carrots", "Carrots", "carrot"],
    ["potatoes", "Potatoes", "potato"],
  ] as const).map(([block, name, replant]) => ({
    block, name, replant, state: { age: "7" }, unit: "one crop", needs: field,
    natural: { ticks: 7 * ticksPerAge, why: "CropBlock.randomTick: 7 advances at 1/3" },
    bonemeal: { meals: cropMeals, why: "CropBlock.getBonemealAgeIncrease: +2…5 until age 7" },
  })),
  {
    block: "beetroots", name: "Beetroot", replant: "beetroot_seeds", state: { age: "3" }, unit: "one crop", needs: field,
    natural: { ticks: 3 * ticksPerAge / (2 / 3), why: "BeetrootBlock.randomTick: 3 advances at 2/3 × 1/3" },
    bonemeal: { meals: 3 / (3 / 4), why: "BeetrootBlock.getBonemealAgeIncrease: floor((2…5)/3), 3 advances" },
  },
  {
    block: "torchflower", ticking: "torchflower_crop", name: "Torchflower", replant: "torchflower_seeds", unit: "one crop", needs: field,
    natural: { ticks: 2 * ticksPerAge / (2 / 3), why: "TorchflowerCropBlock.randomTick: 2 advances at 2/3 × 1/3, then torchflower" },
    bonemeal: { meals: 2, why: "TorchflowerCropBlock.getBonemealAgeIncrease: +1 to age 2" },
  },
  {
    block: "pitcher_crop", name: "Pitcher plant", replant: "pitcher_pod", state: { age: "4", half: "lower" },
    unit: "one two-block crop", needs: `${field} Leave air above. Harvest the lower half once.`,
    natural: { ticks: 4 * ticksPerAge, why: "PitcherCropBlock.randomTick: 4 advances at 1/3" },
    bonemeal: { meals: 4, why: "PitcherCropBlock.performBonemeal: +1 to age 4" },
  },
  {
    block: "nether_wart", name: "Nether wart", replant: "nether_wart", state: { age: "3" },
    unit: "one crop", needs: "Plant on soul sand.",
    natural: { ticks: 30, why: "NetherWartBlock.randomTick: 3 advances at 1/10" },
  },
  {
    block: "cocoa", name: "Cocoa", replant: "cocoa_beans", state: { age: "2" },
    unit: "one pod", needs: "Plant on the side of a jungle log.",
    natural: { ticks: 10, why: "CocoaBlock.randomTick: 2 advances at 1/5" },
    bonemeal: { meals: 2, why: "CocoaBlock.performBonemeal: +1 to age 2" },
  },
  ...(["pumpkin", "melon"] as const).map(block => ({
    block, name: block === "pumpkin" ? "Pumpkin" : "Melon slices", ticking: `${block}_stem[age=7]`,
    unit: "one mature stem with four fruit sites",
    needs: "Light ≥9. Hydrate the center and corners. Leave all four mud sites open for fruit. Keep adjacent cells free of stems. Break only the fruit.",
    natural: { ticks: growthChecks(4), why: "StemBlock.randomTick: 1/4 with four wet corners and four mud sites. AttachedStemBlock.updateShape restores age 7" },
  })),
  {
    block: "sugar_cane", name: "Sugar cane", unit: "one rooted column",
    needs: "Plant on sand beside water. Cut the second block on growth. Keep the base.",
    natural: { ticks: 16, why: "SugarCaneBlock.randomTick: age 0…15, then growth and reset" },
  },
  {
    block: "cactus", name: "Cactus", unit: "one rooted column",
    needs: "Sand with clear sides at the base. Put a fence beside the growth cell to prevent flowers and break new growth. Cactus can destroy drops.",
    natural: { ticks: 16, why: "CactusBlock.randomTick: age 0…15. The growth cell fails canSurvive at age 8" },
  },
  {
    block: "cactus", id: "cactus_and_flower", name: "Cactus and flowers", unit: "one open column",
    needs: "One cactus on sand. Keep the sides clear at both heights. Remove each flower and each new segment at once. Keep the base.",
    natural: { ticks: 16, why: "CactusBlock.randomTick: one 10% flower check at age 8 per 16 ticks", extra: { block: "cactus_flower", quantity: 0.1 } },
  },
  {
    block: "bamboo", name: "Bamboo", unit: "one established stalk",
    needs: "Keep one stage-0 stalk on dirt. Leave two air cells above with light ≥9. Cut all new segments.",
    natural: { ticks: 3, why: "BambooStalkBlock.randomTick: 1/3 below the height cap" },
    bonemeal: { meals: 1, why: "BambooStalkBlock.performBonemeal: 1 or 2 segments equally likely", extra: { block: "bamboo", quantity: 0.5 } },
  },
  {
    block: "kelp", name: "Kelp", unit: "one submerged column",
    needs: "Keep one kelp base under source water. Cut each new tip so the exposed base gets age 0…24.",
    natural: { ticks: 1 / 0.14, why: "KelpBlock and GrowingPlantHeadBlock.randomTick: 14% on an active tip" },
    bonemeal: { meals: 1, why: "KelpBlock.getBlocksToGrowWhenBonemealed: one segment" },
  },
  ...(["twisting_vines", "weeping_vines"] as const).map(block => ({
    block, name: block === "twisting_vines" ? "Twisting vines" : "Weeping vines", unit: "one rooted vine",
    needs: `Keep the root on netherrack. Allow exactly two air cells ${block === "twisting_vines" ? "above" : "below"}. Cut all growth after each event.`,
    natural: { ticks: 10, why: "GrowingPlantHeadBlock.randomTick: 10% on an active tip. Cutting resets age to 0…24" },
    bonemeal: { meals: 1, why: "NetherVines.getBlocksToGrowWhenBonemealed: one tip and 82.6% chance of one body in two cells",
      extra: { block: `${block}_plant`, quantity: 0.826 } },
  })),
  ...(["2", "3"] as const).map(age => ({
    block: "sweet_berry_bush", pick: "sweet_berry_bush", state: { age }, id: `sweet_berries_age_${age}`,
    name: `Sweet berries (pick at age ${age})`, unit: "one established bush",
    needs: `Light ≥9 above a bush on dirt. A player picks at age ${age}. Keep the bush at age 1.`,
    natural: { ticks: (Number(age) - 1) * 5, why: "SweetBerryBushBlock.randomTick: 1/5 per age. useWithoutItem resets to 1" },
    bonemeal: { meals: Number(age) - 1, why: "SweetBerryBushBlock.performBonemeal: +1 per meal. Picking resets to 1" },
  })),
  {
    block: "cave_vines", name: "Glow berries (cut)", unit: "one hanging vine",
    state: { berries: "true" }, quantity: 0.11,
    needs: "Keep the hanging root. Cut each new tip below it, including bare tips. The new head gets age 0…24.",
    natural: { ticks: 10, why: "GrowingPlantHeadBlock.randomTick: 10% growth. CaveVinesBlock.getGrowIntoState: 11% bear fruit" },
  },
  {
    block: "cave_vines", pick: "cave_vine", id: "glow_berries", name: "Glow berries (pick)", unit: "one hanging vine",
    state: { berries: "true" }, needs: "Feed a bare vine. A player picks the berries without breaking the vine.",
    bonemeal: { meals: 1, why: "CaveVinesBlock.performBonemeal sets berries. CaveVines.use clears them" },
  },
  {
    block: "sea_pickle", name: "Sea pickles", unit: "one submerged colony", replant: "sea_pickle", state: { pickles: "4" },
    needs: "Use a live coral block under water. Harvest and replant the center only. No credit for spread.",
    bonemeal: { meals: 1, why: "SeaPickleBlock.performBonemeal sets the center to four pickles" },
  },
  {
    block: "mangrove_propagule", ticking: "mangrove_propagule[hanging=true]", name: "Mangrove propagules",
    state: { age: "4", hanging: "true" }, unit: "one mangrove leaf with a hanging propagule",
    needs: "Keep persistent mangrove leaves. After harvest apply one meal to the leaf to start the next propagule.",
    natural: { ticks: 4, meals: 1, why: "MangroveLeavesBlock.performBonemeal creates age 0. Hanging MangrovePropaguleBlock advances every random tick" },
    bonemeal: { meals: 5, why: "MangroveLeavesBlock.performBonemeal starts one. MangrovePropaguleBlock.performBonemeal adds one age four times" },
  },
  {
    block: "amethyst_cluster", ticking: "budding_amethyst", name: "Amethyst shards", unit: "one face of budding amethyst",
    needs: "Keep the budding block. Leave one face clear. Break only full clusters without a tool. At most six faces per block.",
    natural: { ticks: 4 * 5 * 6, why: "BuddingAmethystBlock.randomTick: 4 stages at 1/5 × 1/6 per face" },
  },
  ...(["pointed_dripstone", "sulfur_spike"] as const).map(block => ({
    block, name: block === "pointed_dripstone" ? "Pointed dripstone" : "Sulfur spikes",
    ticking: `${block}[vertical_direction=down]`, unit: "one hanging tip",
    needs: `Hang one tip from ${block === "pointed_dripstone" ? "a dripstone block with a water source above" : "sulfur"}. Leave open air below. Cut only the extension. Exclude stalagmites.`,
    natural: { ticks: 2 / 0.011377778, why: "SpeleothemBlock.randomTick: 0.011377778 growth chance × 1/2 downward" },
  })),
  {
    block: "clay", ticking: "pointed_dripstone[vertical_direction=down]", name: "Clay balls from mud", replant: "mud",
    unit: "one mud drying cell", needs: "Outside the Nether, place mud on a solid block with a hanging dripstone tip underneath. A player breaks the clay.",
    natural: { ticks: 1 / 0.17578125, why: "PointedDripstoneBlock.maybeTransferFluid: 0.17578125 chance to dry mud" },
  },
];

/** Java 26.3 baseline. Random-tick rates are ideal means. Feed cadence is an estimate. */
export function farmSources(game: GameData): FarmSource[] {
  if (game.version !== "26.3") throw new Error(`Review growth rules for ${game.version}. Farm sources support Java 26.3.`);
  const mc = mechanicsFor(game.version);
  const sources: FarmSource[] = [];
  const ticksPerHour = 20 * 3600;
  const randomTicksPerHour = ticksPerHour * 3 / 4096;
  for (const rule of rules) {
    for (const mode of ["natural", "bonemeal"] as const) {
      const cycle = rule[mode];
      if (!cycle) continue;
      const natural = "ticks" in cycle;
      if (natural && !mc.blockFacts(rule.ticking ?? rule.block).randomTicks) {
        throw new Error(`Check ${rule.name}: the growth block does not receive random ticks.`);
      }
      const harvests = cycle.extra ? [rule, cycle.extra] : [rule];
      const tables = harvests.map(h => `minecraft:${h.pick ? `harvest/${h.pick}` : `blocks/${h.block}`}`);
      if (!tables.every(t => game.lootTables.has(t))) continue;
      const net: Counts = {};
      for (const [i, h] of harvests.entries()) {
        const table = tables[i]!;
        try {
          const drops = expectedLoot(game.lootTables.get(table)!, !!h.pick, h.block, h.state ?? {});
          for (const [item, amount] of Object.entries(drops)) {
            mc.itemFacts(item);
            net[item] = (net[item] ?? 0) + amount * (h.quantity ?? 1);
          }
        } catch (error) {
          throw new Error(`Check ${table} in ${game.version}: ${String(error)}`, { cause: error });
        }
      }
      if (rule.replant) {
        const item = `minecraft:${rule.replant}`;
        net[item] = (net[item] ?? 0) - 1;
      }
      const cycles = natural ? randomTicksPerHour / cycle.ticks : 3600 / cycle.meals;
      const inputsPerHour: Counts = {}, outputsPerHour: Counts = {};
      for (const [item, amount] of Object.entries(net)) {
        if (amount < 0) inputsPerHour[item] = -amount * cycles;
        if (amount > 0) outputsPerHour[item] = amount * cycles;
      }
      if (!Object.keys(outputsPerHour).length) continue;
      if (cycle.meals) inputsPerHour["minecraft:bone_meal"] = natural ? cycles * cycle.meals : 3600;
      const pace = natural ? `${Number(cycle.ticks.toPrecision(6))} expected random ticks/cycle at 20 TPS and random_tick_speed 3`
        : `${cycle.meals} mean bone meal/cycle at an assumed 1 application/s`;
      const requirements = [
        rule.needs,
        natural ? "Keep the unit in random-tick range. Harvest and reset at once."
          : "Supply one accepted bone meal/s. Finish harvest and reset between feeds. Ignore natural growth.",
        "No enchants or explosions. Rates exclude collection losses and downtime.",
      ];
      if (rule.replant) requirements.push(`Replace one minecraft:${rule.replant} per harvest. Allow for player placement. Rates are net of this cost.`);
      const state = Object.entries(rule.state ?? {}).map(([key, value]) => `${key}=${value}`).join(", ");
      if (state) requirements.push(`Count drops from ${rule.block} at ${state}.`);
      sources.push({
        id: `source:${rule.id ?? rule.block}${natural ? "" : "/bonemeal"}`,
        name: `${rule.name}${natural ? "" : " (bone meal)"}`, unit: rule.unit, harvestBlock: rule.pick ? undefined : rule.block,
        playerActionsPerHour: cycles * (Number(!!rule.pick) + Number(!!rule.replant) + Number(rule.block === "clay")),
        inputsPerHour, outputsPerHour, basis: natural ? "game-mechanic" : "estimate",
        evidence: `Java ${game.version}: ${cycle.why}. ${pace}. Loot: ${[...new Set(tables)].join(", ")}.`,
        requirements,
      });
    }
  }
  return sources;
}
