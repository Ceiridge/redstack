import { hardRaid, raidPrinciple } from "@redstack/mechanics";
import type { FarmSource, GameData } from "./index.js";

type Counts = Record<string, number>;

/** Combine a population with the game's environmental drops. Each rate covers the entire site. */
export function populationLoot(game: GameData, rates: Counts) {
  const outputs: Counts = {};
  const needs = new Set<string>();
  for (const [mob, count] of Object.entries(rates)) {
    const row = game.entityLoot.drops.find(d => d.id === `minecraft:${mob}`);
    if (!row || !(count > 0 && Number.isFinite(count))) throw new Error(`Use a supported mob and a positive site rate for ${mob}.`);
    for (const [item, n] of Object.entries(row.outputs)) outputs[item] = (outputs[item] ?? 0) + count * n;
    for (const need of row.requirements) needs.add(need);
  }
  return { outputs, needs: [...needs] };
}

/** One ordinary Java spawner, optimistic successful cycles. No natural spawn assumptions. */
export function spawnerSource(game: GameData, mob: string): FarmSource {
  if (game.version !== "26.3") throw new Error(`Check BaseSpawner rules for ${game.version}.`);
  const cycles = 72000 / (1 + (200 + 799) / 2);
  const { outputs, needs } = populationLoot(game, { [mob]: 4 * cycles });
  return { id: `spawner:${mob}`, name: `Ideal ${mob} spawner`, unit: "one default spawner", inputsPerHour: {},
    outputsPerHour: outputs, playerActionsPerHour: 0, basis: "estimate",
    evidence: `Java ${game.version} BaseSpawner.serverTick: four successful attempts every 200–799 delay ticks plus one spawn tick.`,
    requirements: [...needs, "Supply the specified spawner. Stay within 16 blocks. Clear nearby mobs before each cycle.",
      "Check light, collisions, conditions and actual kills. This is an upper estimate, not a measured spawn rate."] };
}

/** Join raid waves with ordinary loot, without importing an example layout. */
export function hardRaidSources(game: GameData, plan = raidPrinciple()): FarmSource[] {
  if (game.version !== "26.3") throw new Error(`Check raid rules for ${game.version}.`);
  const { strip, deck, floor, fall, period, rings, glass } = plan;
  const full = hardRaid(true), short = hardRaid(false);
  const cycles = 72000 / period;
  return [1, 2].map(bottles => {
    const q = bottles === 1 ? 0.2 : 0;
    const rate = (key: "evokers" | "ravagers" | "witches") => cycles * (q * short[key] + (1 - q) * full[key]);
    const { outputs, needs } = populationLoot(game, { evoker: rate("evokers"), ravager: rate("ravagers"), witch: rate("witches") });
    return {
      id: `raid:hard/${bottles}`, name: `Hard raid, ${bottles} bottle(s)`, unit: "one player and village",
      inputsPerHour: { "minecraft:ominous_bottle": bottles * cycles }, outputsPerHour: outputs,
      basis: "estimate", playerActionsPerHour: bottles * cycles,
      evidence: `Java ${game.version} Hard: seven waves plus a bonus at level II+. ${period} ticks/raid. Mean environmental drops before collection.`,
      requirements: [...needs, "Claim one bed. Spawn-proof other surfaces. Hold use with an empty slot.",
        `Spawn cells X/Z ${JSON.stringify(strip.cells)} at deck Y ${deck} relative to bed. Estimated miss ${strip.miss.toExponential(2)}/wave.`,
         `Sweep every 20 ticks. Drop ${fall} blocks to Y ${floor}. Verify all drops and separate unstackables.`,
         `Contain drift with ${rings} glass rings on alternate levels below the deck (${glass} blocks).`,
        bottles === 1 ? "Assume 20% level I bottles." : `Add another bottle after ${period / 2} ticks for the bonus wave.`,
        "Check docs/experiments/raid-farm.md for losses. Do not equate ideal drops with delivery."],
    };
  });
}

/** Renewable events without a block loot table. Keep manual resets explicit. */
export function renewableSources(game: GameData): FarmSource[] {
  if (game.version !== "26.3") throw new Error(`Check event rates for ${game.version}.`);
  const randomTicks = 72000 * 3 / 4096;
  const events = [
    { item: "egg", unit: "one adult temperate chicken", rate: 72000 / 8999.5, rule: "Chicken egg timer: 6000–11999 ticks" },
    { item: "armadillo_scute", unit: "one adult armadillo", rate: 72000 / 8999.5, rule: "Armadillo scute timer: 6000–11999 ticks" },
    { item: "lava_bucket", unit: "one lava dripstone cauldron", rate: randomTicks * 0.05859375,
      rule: "PointedDripstoneBlock.maybeTransferFluid: lava chance 15/256 per random tick", input: "bucket" },
    { item: "water_bucket", unit: "one water dripstone cauldron", rate: randomTicks * 0.17578125 / 3,
      rule: "PointedDripstoneBlock.maybeTransferFluid: three water levels at 45/256 each", input: "bucket" },
  ];
  return events.map(e => ({
    id: `event:${e.item}`, name: e.item, unit: e.unit, inputsPerHour: e.input ? { [`minecraft:${e.input}`]: e.rate } : {},
    outputsPerHour: { [`minecraft:${e.item}`]: e.rate }, basis: "game-mechanic", playerActionsPerHour: e.input ? e.rate : 0,
    evidence: `Java ${game.version}: ${e.rule}. Ideal mean at 20 TPS.`,
    requirements: [e.input ? "Place a fluid source above the support. Empty the full cauldron by hand. Random tick speed 3."
      : "Keep the adult loaded, calm and alive. Collect loose items. Check entity limits."],
  }));
}
