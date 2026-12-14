import { isDeepStrictEqual } from "node:util";

export interface EntityDrop {
  readonly id: string;
  /** Mean item counts per kill that meets all the requirements. */
  readonly outputs: Readonly<Record<string, number>>;
  readonly requirements: readonly string[];
}

export interface EntityLoot {
  readonly drops: readonly EntityDrop[];
  readonly skipped: Readonly<Record<string, number>>;
}

type Kill = "environmental" | "player";
type Json = Record<string, unknown>;

// Each model describes one population. Never average over an assumed mix of sizes.
const cubes = new Map([
  ["minecraft:slime", { size: 1, requirement: "Slime size = 1" }],
  ["minecraft:magma_cube", { size: { min: 2 }, requirement: "Magma cube size >= 2" }],
]);

class Unsupported extends Error {}

function shape(value: unknown, ...keys: string[]): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}

function integer(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && Math.abs(n) <= 0x7fffffff;
}

/** Average max(0, draw), including zero and negative draws in the denominator. */
function mean(value: unknown): number {
  if (integer(value)) return Math.max(0, value);
  if (shape(value, "type", "min", "max") && value.type === "minecraft:uniform") {
    const { min, max } = value;
    if (integer(min) && integer(max) && min <= max) {
      const first = Math.max(1, min);
      return max < first ? 0 : (first + max) * (max - first + 1) / (2 * (max - min + 1));
    }
  }
  throw new Unsupported("number-provider");
}

function probability(value: unknown): number {
  if (typeof value === "number" && value >= 0 && value <= 1) return value;
  throw new Unsupported("probability");
}

function chance(condition: unknown, id: string, kill: Kill): number {
  if (condition === undefined) return 1;
  if (isDeepStrictEqual(condition, { type: "minecraft:killed_by_player" })) return kill === "player" ? 1 : 0;
  if (shape(condition, "type", "chance") && condition.type === "minecraft:random_chance") {
    return probability(condition.chance);
  }
  if (shape(condition, "type", "enchantment", "enchanted_chance", "unenchanted_chance")
    && condition.type === "minecraft:random_chance_with_enchanted_bonus" && condition.enchantment === "minecraft:looting") {
    return probability(condition.unenchanted_chance);
  }
  if (shape(condition, "type", "terms") && condition.type === "minecraft:all_of" && Array.isArray(condition.terms)) {
    let p = 1;
    for (const term of condition.terms) p *= chance(term, id, kill);
    return p;
  }
  if (shape(condition, "type", "term") && condition.type === "minecraft:inverted" && condition.term !== undefined) {
    return 1 - chance(condition.term, id, kill);
  }
  if (shape(condition, "type", "entity", "predicate") && condition.type === "minecraft:entity_properties") {
    const cube = cubes.get(id);
    if (cube && condition.entity === "this"
      && isDeepStrictEqual(condition.predicate, { "minecraft:type_specific/cube_mob": { size: cube.size } })) return 1;
    if (condition.entity === "attacker" && isDeepStrictEqual(condition.predicate, { "minecraft:entity_type": "#minecraft:skeletons" })) return 0;
  }
  if (shape(condition, "type", "predicate") && condition.type === "minecraft:damage_source_properties"
    && shape(condition.predicate, "source_entity")) {
    const source = condition.predicate.source_entity;
    // Neither kill mode uses a frog, regardless of its variant.
    if (shape(source, "minecraft:entity_type", "minecraft:components") && source["minecraft:entity_type"] === "minecraft:frog") return 0;
  }
  throw new Unsupported("condition");
}

// Only this specific conditional smelt is a no-op for unenchanted kills without fire.
const smelt = {
  type: "minecraft:furnace_smelt",
  condition: {
    type: "minecraft:any_of",
    terms: [
      { type: "minecraft:entity_properties", entity: "this", predicate: { "minecraft:flags": { is_on_fire: true } } },
      {
        type: "minecraft:entity_properties", entity: "direct_attacker",
        predicate: { "minecraft:equipment": { mainhand: { predicates: { "minecraft:enchantments": [{ enchantments: "#minecraft:smelts_loot" }] } } } },
      },
    ],
  },
};

function itemCount(modifier: unknown): number {
  if (modifier === undefined) return 1;
  let count: number | undefined;
  for (const m of Array.isArray(modifier) ? modifier : [modifier]) {
    if (shape(m, "type", "count") && m.type === "minecraft:set_count" && count === undefined) {
      count = mean(m.count);
    } else if (shape(m, "type", "count", "enchantment", "limit")
      && m.type === "minecraft:enchanted_count_increase" && m.enchantment === "minecraft:looting") {
      continue;
    } else if (!isDeepStrictEqual(m, smelt)) {
      throw new Unsupported("modifier");
    }
  }
  return count ?? 1;
}

/** Resolve the entire pool before crediting anything. Unknown entries can change the odds of every sibling. */
function poolOutputs(pool: unknown, id: string, kill: Kill): Record<string, number> {
  if (!shape(pool, "entries", "rolls", "condition") || !Array.isArray(pool.entries) || !pool.entries.length) {
    throw new Unsupported("pool");
  }
  const rolls = chance(pool.condition, id, kill) * mean(pool.rolls);
  if (!rolls) return {};
  const weighted: Record<string, number> = {};
  let total = 0;
  for (const entry of pool.entries) {
    if (!shape(entry, "type", "name", "weight", "condition", "modifier")) throw new Unsupported("entry");
    const p = chance(entry.condition, id, kill);
    if (!p) continue;
    // Random entry eligibility changes the denominator on each roll.
    if (p !== 1) throw new Unsupported("random-entry-condition");
    const weight = entry.weight === undefined ? 1 : entry.weight;
    if (!integer(weight) || weight < 1) throw new Unsupported("weight");
    total += weight;
    if (entry.type === "minecraft:empty" && entry.modifier === undefined && entry.name === undefined) continue;
    const item = entry.name;
    if (entry.type !== "minecraft:item" || typeof item !== "string" || !/^minecraft:[a-z0-9_.-]+$/.test(item)) {
      throw new Unsupported("entry");
    }
    weighted[item] = (weighted[item] ?? 0) + weight * itemCount(entry.modifier);
  }
  const outputs: Record<string, number> = {};
  for (const [item, n] of Object.entries(weighted)) if (n > 0) outputs[item] = rolls * n / total;
  return outputs;
}

/** Vanilla 26.3 entity tables from zipTexts. No spawning, splitting or collection model. */
export function entityLoot(files: ReadonlyMap<string, string>, kill: Kill = "environmental"): EntityLoot {
  const prefix = "data/minecraft/loot_table/entities/";
  const drops: EntityDrop[] = [];
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1; };
  for (const [path, text] of files) {
    if (!path.startsWith(prefix) || !path.endsWith(".json")) continue;
    const name = path.slice(prefix.length, -5);
    if (!/^[a-z0-9_.-]+$/.test(name)) {
      skip("subtable");
      continue;
    }
    const id = `minecraft:${name}`;
    let table: unknown;
    try {
      table = JSON.parse(text);
    } catch {
      skip("invalid-json");
      continue;
    }
    if (!shape(table, "type", "pools", "random_sequence") || table.type !== "minecraft:entity"
      || (table.pools !== undefined && !Array.isArray(table.pools))) {
      skip("table");
      continue;
    }
    const outputs: Record<string, number> = {};
    for (const pool of table.pools ?? []) {
      try {
        for (const [item, n] of Object.entries(poolOutputs(pool, id, kill))) outputs[item] = (outputs[item] ?? 0) + n;
      } catch (error) {
        if (!(error instanceof Unsupported)) throw error;
        skip(error.message);
      }
    }
    if (!Object.keys(outputs).length) continue;
    const requirements = [
      kill === "player" ? "Direct player kill" : "Environmental kill without attacker or player credit",
      "No fire or enchantments", "Adult where applicable",
    ];
    const cube = cubes.get(id);
    if (cube) requirements.push(cube.requirement);
    drops.push({ id, outputs, requirements });
  }
  drops.sort((a, b) => a.id.localeCompare(b.id));
  return { drops, skipped };
}
