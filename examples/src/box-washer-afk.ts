import { groupCells, key, type Vec3 } from "@redstack/core";
import { scenario, type Action, type Expectation } from "@redstack/testing";
import { washer, washerTest } from "./box-washer.js";

export const one = washer(1);
const two = washer(2);
export default two;

const { dyed, pink, plain, spot, belt, aim, hold, load, run, wait, stock, ticks, perHour } = washerTest;

function shift(hours: 1 | 2) {
  const a = (hours === 1 ? one : two).resolve();
  const boxes = hours * perHour;
  const actions: Action[] = [];
  let left = boxes - 1;
  for (const [i, at] of groupCells(a, "dyedBins").entries()) {
    if (!left) break;
    const n = Math.min(27, left);
    actions.push(load(at, i % 2 ? pink : dyed, n));
    left -= n;
  }
  if (left) throw new Error(`Not enough chest slots for ${boxes} boxes.`);
  const upstream = [...groupCells(a, "intake"), ...groupCells(a, "feeder"), ...belt];
  return scenario(a, {
    name: `${a.name}-shift`, world: { afkSpot: spot }, requires: ["fake-player", "items", "block-updates"],
    actions: [...actions, wait(600), ...run, hold], durationTicks: boxes * ticks + 80, sampleEveryTicks: 36_000,
    measure: { containers: groupCells(a, "delivery"), items: [dyed, pink, plain],
      groups: { bins: groupCells(a, "plainBins"), upstream } },
    expectations: [stock(plain, boxes), stock(pink, 0), stock(dyed, 0),
      ...[dyed, pink, plain].map(item => stock(`${item}@upstream`, 0)),
      { type: "matches-flow-model", tolerance: 0.002 }, { type: "no-ground-items" }],
  });
}

// A separate run keeps the rate test free of collection. Read the player's
// inventory only after releasing use. Empty chests, never hoppers.
function collectBatch() {
  const s = shift(2);
  const buckets = ["minecraft:bucket", "minecraft:water_bucket"];
  return scenario(s.assembly, {
    name: "box-washer-2h-collect", world: s.world, requires: s.requires,
    actions: [...s.actions, wait(s.durationTicks), { type: "stop-use" }],
    // The rack reading precedes collection. Take a fourth reading after the third pickup.
    durationTicks: 3600, sampleEveryTicks: 1200,
    measure: { containers: [], collect: groupCells(s.assembly, "plainBins"), player: true,
      items: [dyed, pink, plain, ...buckets], groups: { rack: groupCells(s.assembly, "delivery") } },
    expectations: [stock(plain, 9000), stock(dyed, 0), stock(pink, 0), stock(`${plain}@rack`, 0),
      { type: "combined-stock", items: [`${plain}@rack`], change: true, min: -9000, max: -9000 },
      { type: "combined-stock", items: buckets, min: 1, max: 1 }, { type: "no-ground-items" }],
  });
}

// Fill just the twelve vertical hoppers in one column. The bottom chest
// cannot hold all 60 boxes. Check the rack after the last collection.
function drainColumn() {
  const a = two.resolve();
  const rack = groupCells(a, "delivery").filter(([, y, z]) => z === 1 && y <= -3);
  const chests = rack.filter(p => a.blocks.get(key(p))!.block.id === "minecraft:chest");
  const hoppers = rack.filter(p => a.blocks.get(key(p))!.block.id === "minecraft:hopper");
  return scenario(a, {
    name: "box-washer-2h-column", world: { afkSpot: spot },
    actions: hoppers.map(at => load(at, plain, 5)), durationTicks: 3600, sampleEveryTicks: 1200,
    measure: { containers: [], collect: chests, items: [plain], groups: { rack } },
    expectations: [stock(plain, 60), stock(`${plain}@rack`, 0), { type: "no-ground-items" }],
  });
}

function control(name: string, actions: Action[], checks: Expectation[], afkSpot: Vec3 = spot) {
  const a = two.resolve();
  return scenario(a, {
    name: `${a.name}-${name}`, world: { afkSpot }, requires: ["fake-player", "items", "block-updates"],
    actions, durationTicks: 400, sampleEveryTicks: 400,
    measure: { containers: groupCells(a, "delivery"), items: [dyed, plain],
      groups: { feed: groupCells(a, "feedDropper"), belt } },
    expectations: [...checks, stock(dyed, 0), { type: "no-ground-items" }],
  });
}

const seven = load([0, 2, 0], dyed, 7);
export const scenarios = {
  "box-washer-1h-shift": () => shift(1),
  "box-washer-2h-shift": () => shift(2),
  "box-washer-2h-collect": collectBatch,
  "box-washer-2h-column": drainColumn,
  "box-washer-2h-input": () => control("input", [{ type: "open-chest", lookAt: [-1.92, 25.5, -12.5] }],
    [stock(plain, 0)], [-4, 21, -13]),
  "box-washer-2h-output": () => control("output", [{ type: "open-chest", lookAt: [-0.92, -25.5, 1.5] }],
    [stock(plain, 0)], [-3, -26, 1]),
  "box-washer-2h-off": () => control("off", [seven, wait(20), hold], [stock(plain, 1), stock(`${dyed}@feed`, 7)]),
  "box-washer-2h-pause": () => control("pause", [seven, ...run, hold, wait(56), { type: "stop-use" },
    wait(60), { type: "resume-use", lookAt: aim }], [stock(plain, 8), stock(`${plain}@belt`, 0)]),
  "box-washer-2h-full": () => control("full", [
    { type: "set", at: [0, -2, 2], block: "minecraft:redstone_block" },
    load([0, -1, 1], plain, 27), load([1, -1, 1], plain, 26), seven, ...run, hold,
  ], [stock(plain, 54), stock(`${dyed}@feed`, 5), stock(`${plain}@belt`, 2)]),
};

export const variantScenarios = { one: ["box-washer-1h-shift"] };
