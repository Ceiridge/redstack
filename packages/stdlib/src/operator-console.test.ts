import assert from "node:assert/strict";
import { it } from "node:test";
import {
  B, M, VANILLA_26_3, add, assembly, groupCells, interfaces, key, operatorSpot, runChecks,
} from "@redstack/core";
import { OperatorCounter, OperatorDrop, type OperatorRequest, operatorConsole } from "./operator-console.js";
import { routeUp } from "./dropper-elevator.js";
import { ComparatorClock } from "./redstone.js";

const item = "minecraft:ender_pearl";
const transfer: OperatorRequest = {
  entry: [1, 0, 4], stands: { min: [0, 0, 0], max: [1, 0, 0] },
  standingSpace: [1, 2], maxWalk: 6,
  input: { item, perHour: 200 }, output: item,
  build(f, { from, to, chestTurn }) {
    f.block(M.wall).at([0, 1, 0]);
    f.block(M.wall).at([1, 1, 2]);
    routeUp(f, from, to, { item, height: 2, rotation: chestTurn });
  },
};

it("moves off a low ceiling and paves the shortest detour around a second beam", () => {
  const plan = operatorConsole("pearl-return", transfer);
  const a = plan.design.resolve();
  assert.deepEqual(plan.operator, [1, 0, 0]);
  assert.equal(plan.steps, 6);
  const path = groupCells(a, "consoleAisle");
  assert.ok(path.some(p => key(p) === "1,0,1"));
  assert.ok(path.every(p => a.blocks.has(key(add(p, [0, -1, 0]))) && a.clear.has(key(p)) && a.clear.has(key(add(p, [0, 1, 0])))));
  assert.deepEqual(operatorSpot(a, {
    entry: transfer.entry, targets: [plan.lever, plan.chest, { aim: plan.throwAim }],
    standingSpace: transfer.standingSpace, avoidPickup: [plan.drop],
  }), plan.operator);
  const bin = interfaces(a).flatMap(i => i.endpoints).find(e => e.spec.role === "delivery");
  assert.ok(bin?.spec.role === "delivery" && bin.spec.stack === 16);
  assert.deepEqual(bin.cells, [plan.chest]);
  assert.equal(plan.rate, 200);
  assert.ok(plan.ranked.some(p => p.hoppers > plan.hoppers));
  assert.ok(plan.rejected.some(r => r.code === "overlap" && r.instances?.length === 2));
});

it("rejects an unreachable tile, inadequate reach, insufficient headroom and an unconnected counter", () => {
  for (const change of [{ maxWalk: 5 }, { reach: 2.5 }, { standingSpace: [1, 3] as const }, { build: () => {} }]) {
    assert.throws(() => operatorConsole("blocked", { ...transfer, ...change }), /no feasible console/);
  }
  assert.throws(() => operatorConsole("invalid", { ...transfer, weights: { reach: -1 } }), /weights/);
});

it("includes other installed machine controls in the reach check", () => {
  assert.throws(() => operatorConsole("remote-clock", {
    ...transfer, build(f, ports) {
      transfer.build(f, ports);
      f.add(ComparatorClock).at([12, 0, 0]);
    },
  }), /no feasible console/);
});

it("protects the receiver against a drain bypass and the output against a blocked lid", () => {
  const a = assembly("bypass", f => {
    f.add(OperatorDrop).at([0, 0, 0]);
    f.block(B.hopper()).at([0, -2, 0]);
    f.add(OperatorCounter).at([4, 0, 0]);
    f.block(M.wall).at([4, 1, 0]);
  }).resolve();
  const conflicts = runChecks(a).filter(d => d.code === "reserved-cell");
  assert.deepEqual(new Set(conflicts.map(d => key(d.at!))), new Set(["0,-2,0", "4,1,0"]));
});

it("uses the installed hopper speed to limit hand supply", () => {
  const env = { ...VANILLA_26_3, hopperTransferTicks: 16 };
  assert.throws(() => assembly("slow", f => {
    f.add(OperatorDrop, { perHour: 4501 }).at([0, 0, 0]);
  }, { env }), /4500/);
});
