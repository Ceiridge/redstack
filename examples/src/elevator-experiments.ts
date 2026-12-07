/**
 * Bubble column item elevator: soul sand at the bottom, a column of water sources above it, items spawned
 * near the bottom. Does a hopper at the top catch what the bubbles carry up? Variants:
 * - `elevator-hopper-top`: a hopper right on top of the column, into a chest
 * - `elevator-side-hopper`: the top water cell is covered; a hopper beside the top cell catches nothing in water,
 *   so the column ends one block below a solid roof with a side opening into a one-cell stream over a hopper
 */

import { B, type Vec3, assembly, mirrored } from "@redstack/core";
import { BubbleLift, FastShulkerLoader, FlatStream, TapLane } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

const box = "minecraft:shulker_box";

function elevator(name: string, height: number, variant: "hopper-top" | "side"): Scenario {
  const counted: Vec3[] = [];
  const r = assembly(name, (f) => {
    f.block(B.of("soul_sand")).at([0, 0, 0]);
    for (let y = 1; y <= height; y++) {
      f.block(B.water()).at([0, y, 0]);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!(variant === "side" && y === height && dx === 1)) f.block(B.glass()).at([dx, y, dz]);
    }
    if (variant === "hopper-top") {
      f.block(B.hopper().outputTo("east")).at([0, height + 1, 0]);
      f.block(B.chest()).at([1, height + 1, 0]);
      counted.push([0, height + 1, 0], [1, height + 1, 0]);
    } else {
      // Roof over the column; the top cell flows east over two cells, the second one lies on a hopper
      for (let x = 0; x <= 2; x++) f.block(B.glass()).at([x, height + 1, 0]);
      for (const x of [1, 2]) {
        f.keepClear([x, height, 0]);
        for (const dz of [1, -1]) f.block(B.glass()).at([x, height, dz]);
      }
      f.block(B.glass()).at([3, height, 0]);
      // A tower of chests under the hopper: shulker boxes do not stack, 27 fill a chest
      for (let k = 0; k < 4; k++) {
        f.block(B.hopper().outputTo("down")).at([2, height - 1 - 2 * k, 0]);
        f.block(B.chest()).at([2, height - 2 - 2 * k, 0]);
        counted.push([2, height - 1 - 2 * k, 0], [2, height - 2 - 2 * k, 0]);
      }
    }
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 6_000, warmupTicks: 600, sampleEveryTicks: 600,
    feeds: [{ at: [0, 1, 0], item: box, perHour: 600, everyTicks: 20 }],
    measure: { containers: counted, items: [box] },
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "elevator-hopper-top": () => elevator("elevator-hopper-top", 24, "hopper-top"),
  "elevator-side": () => elevator("elevator-side", 24, "side"),
};

/** FastShulkerLoader with `drop`: the full box falls three blocks onto a hopper over a chest. */
function loaderDrop(name: string): Scenario {
  const r = assembly(name, (f) => {
    f.add(FastShulkerLoader, { drop: true }).at([0, 0, 0]);
    f.keepClear([0, -2, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -3, 0]);
    f.block(B.chest()).at([0, -4, 0]);
  }).resolve();
  return scenario(r, {
    requires: ["items", "redstone", "block-updates"],
    durationTicks: 24_000, warmupTicks: 0, sampleEveryTicks: 1_200,
    actions: [{ type: "insert", at: [0, 0, -1], item: box, count: 9, stack: 1 }],
    feeds: [{ at: [-1, 1, 0], item: "minecraft:cobblestone", perHour: 9_000, everyTicks: 20 }, { at: [0, 1, 1], item: "minecraft:cobblestone", perHour: 9_000, everyTicks: 20 }],
    measure: { containers: [[0, -4, 0], [0, -3, 0]], items: [box, "minecraft:cobblestone"] },
  });
}
scenarios["loader-drop"] = () => loaderDrop("loader-drop");

/**
 * Input lift for the operating area at the floor: items dropped onto a short stream ride a bubble column 20 up,
 * leave through the gate exit, fall down a dry shaft into a tap lane's inlet pocket and are tapped into ten
 * chests. Fed with charcoal at 80,000/h, the rate six kelp modules burn (one hopper exit passes 9,000/h).
 */
function liftToLane(name: string, perHour: number): Scenario {
  const counted: Vec3[] = [];
  const h = 20;
  const yL = 8;
  const item = "minecraft:charcoal";
  const r = assembly(name, (f) => {
    // Source, one flowing cell, then the lift's entry: the pattern that fed the factory's lift. Over a dry joint
    // (sign over packed ice) right before the entry the items stopped: the column's water flows back into the entry.
    f.add(FlatStream, { length: 2, item }).at([0, 1, -3]);
    f.add(BubbleLift, { height: h, item, exit: "gate", entry: "joint" }).at([0, 0, 0]);
    for (let y = yL + 1; y <= h - 2; y++) f.keepClear([3, y, 0]);
    // Mirrored lane: its pocket cell (4,0,-1) lies under the lift's exit at (3, …, 0); the lane runs along +z at x 6…7
    const taps = Array.from({ length: 10 }, (_, i) => i);
    f.add(mirrored(TapLane), { length: 12, taps, tapFacing: "down", item, perTap: 9_000 }).at([7, yL, 1]);
    // Overflow: what passes all taps falls at the lane's end into a hopper over a chest
    f.block(B.hopper().outputTo("down")).at([3, yL - 3, 13]);
    f.block(B.chest()).at([3, yL - 4, 13]);
    counted.push([3, yL - 3, 13], [3, yL - 4, 13]);
    for (const i of taps) {
      f.block(B.chest()).at([7, yL - 2, 1 + i]);
      counted.push([7, yL - 2, 1 + i], [7, yL - 1, 1 + i]);
    }
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 7_200, warmupTicks: 1_200, sampleEveryTicks: 600,
    feeds: [{ at: [0, 1, -3], item, perHour, everyTicks: 20 }],
    measure: { containers: counted, items: [item] },
  });
}
scenarios["lift-to-lane"] = () => liftToLane("lift-to-lane", 80_000);

