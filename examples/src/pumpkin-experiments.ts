/**
 * Experiments for a pumpkin farm (docs/experiments/pumpkin-farm.md).
 *
 * `dispenser-shears-pumpkin`: can a dispenser with shears carve a pumpkin block, as a player with shears does
 * (carved pumpkin + 4 pumpkin seeds)? If it can, a farm can sell carved pumpkins (worth 144) and seeds (4 × 24)
 * instead of pumpkins (worth 72). Hoppers around the pumpkin catch any seeds; the lever fires the dispenser twice.
 */

import { B, type Vec3, assembly } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";

function dispenserShearsPumpkin(): Scenario {
  const hoppers: Vec3[] = [[-1, 0, 0], [0, 0, 1], [0, 0, -1], [-1, 0, 1], [-1, 0, -1], [1, 0, 1], [1, 0, -1]];
  const r = assembly("dispenser-shears-pumpkin", (f) => {
    f.block(B.of("minecraft:stone")).at([0, 0, 0]);
    f.block(B.of("minecraft:pumpkin")).at([0, 1, 0]);
    f.block(B.of("minecraft:stone")).at([1, 0, 0]);
    f.block(B.of("minecraft:dispenser", { facing: "west", triggered: false }).containing(["minecraft:shears", 1])).at([1, 1, 0]);
    f.block(B.of("minecraft:stone")).at([2, 0, 0]);
    f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([2, 1, 0]);
    for (const h of hoppers) f.block(B.hopper().outputTo("down")).at(h);
    // Control: a dispenser with cobblestone on the same lever. If it empties, the lever fired both dispensers.
    f.block(B.of("minecraft:stone")).at([3, 0, 0]);
    f.block(B.of("minecraft:dispenser", { facing: "up", triggered: false }).containing(["minecraft:cobblestone", 2])).at([3, 1, 0]);
  }).resolve();
  return scenario(r, {
    name: "dispenser-shears-pumpkin",
    durationTicks: 200,
    warmupTicks: 0,
    sampleEveryTicks: 50,
    actions: [
      { type: "wait", ticks: 20 },
      { type: "use", at: [2, 1, 0] },
      { type: "wait", ticks: 20 },
      { type: "use", at: [2, 1, 0] },
      { type: "wait", ticks: 20 },
      { type: "use", at: [2, 1, 0] },
      { type: "wait", ticks: 20 },
      { type: "use", at: [2, 1, 0] },
    ],
    measure: { containers: [...hoppers, [1, 1, 0], [3, 1, 0]], items: ["minecraft:pumpkin_seeds", "minecraft:shears", "minecraft:cobblestone"] },
    expectations: [],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "dispenser-shears-pumpkin": dispenserShearsPumpkin,
  "piston-breaks-pumpkin": pistonBreaksPumpkin,
  "mud-hopper-pumpkin": mudHopperPumpkin,
};

/**
 * `piston-breaks-pumpkin`: a piston above a pumpkin pushes down into it; a hopper minecart on a rail under the
 * pumpkin's dirt, over a hopper and a chest. Does the piston break the pumpkin (drop an item), and does the hopper
 * minecart pull that item through the dirt block (a hopper block cannot: a full block above blocks it)?
 */
function pistonBreaksPumpkin(): Scenario {
  const r = assembly("piston-breaks-pumpkin", (f) => {
    f.block(B.chest()).at([0, -3, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -2, 0]);
    f.block(B.of("minecraft:rail", { shape: "north_south", waterlogged: false })).at([0, -1, 0]);
    f.block(B.of("minecraft:stone")).at([0, -1, 1]);
    f.block(B.of("minecraft:stone")).at([0, -1, -1]);
    f.block(B.of("minecraft:dirt")).at([0, 0, 0]);
    f.block(B.of("minecraft:pumpkin")).at([0, 1, 0]);
    f.block(B.of("minecraft:piston", { facing: "down", extended: false })).at([0, 2, 0]);
    f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([0, 3, 0]);
  }).resolve();
  return scenario(r, {
    name: "piston-breaks-pumpkin",
    durationTicks: 300,
    warmupTicks: 0,
    sampleEveryTicks: 50,
    actions: [
      { type: "hopper-minecart", at: [0, -1, 0], motion: [0, 0, 0] },
      { type: "wait", ticks: 10 },
      { type: "use", at: [0, 3, 0] },
    ],
    measure: { containers: [[0, -3, 0], [0, -2, 0]], items: ["minecraft:pumpkin"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

/**
 * `mud-hopper-pumpkin`: pumpkin fruit may stand on mud (#substrate_overworld). Mud is 14/16 tall, so a hopper
 * under it is not blocked (only full blocks block hoppers). Does a hopper under the mud collect the item of a
 * pumpkin a piston breaks? And next to it: a water source at farmland height over a hopper (for hydration) — does it
 * stay put (no water in the hopper's cell, none spreading)?
 */
function mudHopperPumpkin(): Scenario {
  const r = assembly("mud-hopper-pumpkin", (f) => {
    f.block(B.chest()).at([0, -2, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -1, 0]);
    f.block(B.of("minecraft:mud")).at([0, 0, 0]);
    f.block(B.of("minecraft:pumpkin")).at([0, 1, 0]);
    f.block(B.of("minecraft:piston", { facing: "down", extended: false })).at([0, 2, 0]);
    f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([0, 3, 0]);
    // Water over a hopper, walled in by farmland at the same height
    f.block(B.hopper().outputTo("down")).at([3, -1, 0]);
    f.block(B.chest()).at([3, -2, 0]);
    f.block(B.of("minecraft:water", { level: 0 })).at([3, 0, 0]);
    for (const [x, z] of [[2, 0], [4, 0], [3, 1], [3, -1]] as const) f.block(B.of("minecraft:farmland", { moisture: 0 })).at([x, 0, z]);
  }).resolve();
  return scenario(r, {
    name: "mud-hopper-pumpkin",
    durationTicks: 300,
    warmupTicks: 0,
    sampleEveryTicks: 50,
    actions: [
      { type: "wait", ticks: 10 },
      { type: "use", at: [0, 3, 0] },
    ],
    measure: { containers: [[0, -2, 0], [0, -1, 0]], items: ["minecraft:pumpkin"] },
    expectations: [{ type: "no-ground-items" }],
  });
}
