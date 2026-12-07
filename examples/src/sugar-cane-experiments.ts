/**
 * Experiments for a sugar cane farm (docs/experiments/sugar-cane-farm.md).
 *
 * `cane-push-into-water`: eight canes, three tall, on mud beside a water channel. A piston behind each cane pushes
 * its middle block towards the channel. Where do the two items of each cane end up: in the channel (hoppers under
 * the water count them), or on the cane's own soil (reported as items on the ground)? If most reach the water, the
 * farm needs no hopper under every plant (a hopper costs about 8,500 on DonutSMP).
 */

import { B, type Vec3, assembly } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";

const N = 8;

function canePushIntoWater(): Scenario {
  const channel: Vec3[] = [];
  const r = assembly("cane-push-into-water", (f) => {
    for (let x = 0; x < N; x++) {
      f.block(B.of("minecraft:stone")).at([x, -1, 0]);
      f.block(B.of("minecraft:mud")).at([x, 0, 0]);
      for (const y of [1, 2, 3]) f.block(B.of("minecraft:sugar_cane", { age: 0 })).at([x, y, 0]);
      f.block(B.of("minecraft:stone")).at([x, 1, -1]);
      f.block(B.of("minecraft:piston", { facing: "south", extended: false })).at([x, 2, -1]);
      // Dust on the block behind the piston: a powered block switches the piston beside it (dust on the piston does not)
      f.block(B.of("minecraft:stone")).at([x, 2, -2]);
      f.block(B.of("redstone_wire")).at([x, 3, -2]);
      // The channel: still water over hoppers into chests
      f.block(B.of("minecraft:water", { level: 0 })).at([x, 0, 1]);
      f.block(B.hopper().outputTo("down")).at([x, -1, 1]);
      f.block(B.chest()).at([x, -2, 1]);
      channel.push([x, -2, 1], [x, -1, 1]);
      f.block(B.of("minecraft:stone")).at([x, 0, 2]);
    }
    for (const x of [-1, N]) for (const z of [0, 1]) f.block(B.of("minecraft:stone")).at([x, 0, z]);
    f.block(B.of("minecraft:stone")).at([-1, 2, -2]);
    f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([-1, 3, -2]);
  }).resolve();
  return scenario(r, {
    name: "cane-push-into-water",
    durationTicks: 400,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [
      { type: "wait", ticks: 10 },
      { type: "use", at: [-1, 3, -2] },
      { type: "wait", ticks: 10 },
      { type: "use", at: [-1, 3, -2] },
    ],
    measure: { containers: channel, items: ["minecraft:sugar_cane"] },
    expectations: [{ type: "no-ground-items" }],
  });
}


/**
 * `cane-top-push`: the same, but the pistons sit one block higher and push only the top block. The cane keeps two
 * blocks, regrows to three at the same rate, and each harvest makes one item, which the piston head shoves towards
 * the channel. A wall two blocks high on the far side of the channel.
 */
function caneTopPush(): Scenario {
  const channel: Vec3[] = [];
  const r = assembly("cane-top-push", (f) => {
    for (let x = 0; x < N; x++) {
      f.block(B.of("minecraft:stone")).at([x, -1, 0]);
      f.block(B.of("minecraft:mud")).at([x, 0, 0]);
      for (const y of [1, 2, 3]) f.block(B.of("minecraft:sugar_cane", { age: 0 })).at([x, y, 0]);
      for (const y of [1, 2]) f.block(B.of("minecraft:stone")).at([x, y, -1]);
      f.block(B.of("minecraft:piston", { facing: "south", extended: false })).at([x, 3, -1]);
      f.block(B.of("minecraft:stone")).at([x, 3, -2]);
      f.block(B.of("redstone_wire")).at([x, 4, -2]);
      f.block(B.of("minecraft:water", { level: 0 })).at([x, 0, 1]);
      f.block(B.hopper().outputTo("down")).at([x, -1, 1]);
      f.block(B.chest()).at([x, -2, 1]);
      channel.push([x, -2, 1], [x, -1, 1]);
      for (const y of [0, 1, 2]) f.block(B.of("minecraft:stone")).at([x, y, 2]);
    }
    for (const x of [-1, N]) for (const z of [0, 1]) for (const y of [0, 1, 2]) f.block(B.of("minecraft:stone")).at([x, y, z]);
    f.block(B.of("minecraft:stone")).at([-1, 3, -2]);
    f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([-1, 4, -2]);
  }).resolve();
  return scenario(r, {
    name: "cane-top-push",
    durationTicks: 400,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [
      { type: "wait", ticks: 10 },
      { type: "use", at: [-1, 4, -2] },
      { type: "wait", ticks: 10 },
      { type: "use", at: [-1, 4, -2] },
    ],
    measure: { containers: channel, items: ["minecraft:sugar_cane"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "cane-push-into-water": canePushIntoWater,
  "cane-top-push": caneTopPush,
};
