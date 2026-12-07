/**
 * Experiments for a name tag factory (docs/experiments/name-tag-factory.md).
 *
 * `crafter-output-full`: one seeded crafter turns copper ingots into nuggets (1 → 9) into its barrel and output
 * hopper, and nothing takes the nuggets away. Once the barrel and the hopper are full, does the crafter stop,
 * or does it throw the nuggets out? (Game code: CrafterBlock spawns what the container in front cannot take.)
 */

import { B, type Vec3, assembly } from "@redstack/core";
import { CrafterRow, type Recipe } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

export const nuggetRecipe: Recipe = { pattern: ["I..", "...", "..."], key: { I: "minecraft:copper_ingot" }, result: "minecraft:copper_nugget", count: 9 };

function crafterOutputFull(): Scenario {
  const r = assembly("crafter-output-full", (f) => {
    f.add(CrafterRow, { recipe: nuggetRecipe, crafters: 1 }).at([0, 0, 0]);
    // The ingots: a chest over the feeding hopper. Below the output hopper: nothing that takes items.
    f.block(B.chest()).at([0, 2, 0]);
  }).resolve();
  return scenario(r, {
    name: "crafter-output-full",
    // 900 crafts/h fill the barrel (1,728) and the hopper (320) in about 9,600 ticks
    durationTicks: 24_000,
    warmupTicks: 0,
    sampleEveryTicks: 2_000,
    actions: [
      { type: "insert", at: [0, 2, 0] as Vec3, item: "minecraft:copper_ingot", count: 27 * 64 },
      { type: "use", at: [-4, 2, -1] },
    ],
    measure: { containers: [[0, -1, 0], [0, -2, 0]], items: ["minecraft:copper_nugget"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

export const nameTagRecipe: Recipe = { pattern: [".X.", "#..", "..."], key: { X: "minecraft:copper_nugget", "#": "minecraft:paper" }, result: "minecraft:name_tag" };

/** The same with `outputLock`: the row must stop once its output hopper backs up, with nothing on the ground. */
function crafterOutputLock(): Scenario {
  const r = assembly("crafter-output-lock", (f) => {
    f.add(CrafterRow, { recipe: nuggetRecipe, crafters: 2, outputLock: true }).at([0, 0, 0]);
    for (const x of [0, 2]) f.block(B.chest()).at([x, 2, 0]);
  }).resolve();
  return scenario(r, {
    name: "crafter-output-lock",
    durationTicks: 24_000,
    warmupTicks: 0,
    sampleEveryTicks: 2_000,
    actions: [
      ...[0, 2].map((x) => ({ type: "insert" as const, at: [x, 2, 0] as Vec3, item: "minecraft:copper_ingot", count: 27 * 64 })),
      { type: "use", at: [-4, 2, -1] },
    ],
    measure: { containers: [0, 2].flatMap((x): Vec3[] => [[x, -1, 0], [x, -2, 0]]), items: ["minecraft:copper_nugget"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

/**
 * Two name tag grids with the output lock, fed from chests; the output of grid 0 goes into a chest that is
 * nearly full, grid 1's into an empty one. Grid 0's chest fills: the row must stop with nothing on the ground.
 */
function nameTagRowLock(): Scenario {
  const r = assembly("name-tag-row-lock", (f) => {
    f.add(CrafterRow, { recipe: nameTagRecipe, crafters: 2, outputLock: true }).at([0, 0, 0]);
    for (const x of [0, 8]) {
      f.block(B.chest()).at([x, 1, -1]); // paper, over the north feed hopper
      f.block(B.chest()).at([x - 1, 1, 0]); // nuggets, over the west feed hopper
      f.block(B.chest()).at([x, -3, 0]); // name tags
    }
  }).resolve();
  return scenario(r, {
    name: "name-tag-row-lock",
    durationTicks: 30_000,
    warmupTicks: 0,
    sampleEveryTicks: 2_000,
    actions: [
      ...[0, 8].flatMap((x) => [
        { type: "insert" as const, at: [x, 1, -1] as Vec3, item: "minecraft:paper", count: 27 * 64 },
        { type: "insert" as const, at: [x - 1, 1, 0] as Vec3, item: "minecraft:copper_nugget", count: 27 * 64 },
      ]),
      // Grid 0's output chest: 26 full stacks, room for 64 more name tags
      { type: "insert", at: [0, -3, 0] as Vec3, item: "minecraft:name_tag", count: 26 * 64 },
      { type: "use", at: [-4, -1, -7] },
    ],
    measure: { containers: [[0, -3, 0], [8, -3, 0]], items: ["minecraft:name_tag"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

/** After the lock: grid 0's full chest is swapped for an empty one (air first: a setblock to the same block keeps its items); the row must resume at full rate (two grids). */
function nameTagRowResume(): Scenario {
  const locked = nameTagRowLock();
  return {
    ...locked,
    name: "name-tag-row-resume",
    durationTicks: 12_000,
    warmupTicks: 1_000,
    sampleEveryTicks: 1_000,
    actions: [...locked.actions, { type: "wait", ticks: 6_000 }, { type: "set", at: [0, -3, 0], block: "minecraft:air" }, { type: "set", at: [0, -3, 0], block: "minecraft:chest" }],
    // Two grids, clock period 16: 9,000 name tags/h
    expectations: [{ type: "rate-at-least", item: "minecraft:name_tag", perHour: 8_500 }, { type: "no-ground-items" }],
  };
}

export const scenarios: Record<string, () => Scenario> = {
  "name-tag-row-resume": nameTagRowResume,
  "crafter-output-full": crafterOutputFull,
  "crafter-output-lock": crafterOutputLock,
  "name-tag-row-lock": nameTagRowLock,
};
