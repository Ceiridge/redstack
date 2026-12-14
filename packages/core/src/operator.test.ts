import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly, operatorArea, operatorSpot, useAim } from "./index.js";

it("routes the lever click past a hopper rim instead of opening the hopper", () => {
  const target = [-1, 1, 0] as const;
  const a = assembly("click", f => {
    f.block(B.of("lever", { face: "wall", facing: "south", powered: true })).at(target);
    f.block(B.hopper().outputTo("down")).at([0, 0, 1]);
    operatorArea(f).floor([-1, -2, 2], [0, 2]);
  }).resolve();
  assert.deepEqual(useAim(a, target, [0, -1, 2]), [-0.35, 1.5, 0.0625]);
  assert.deepEqual(operatorSpot(a, { entry: [0, -1, 2], targets: [target] }), [-1, -1, 2]);
  assert.throws(() => operatorSpot(a, { entry: [0, -1, 2], targets: [target], avoidPickup: [[-2, 0, 2]] }), /reachable/);
});

it("fills around a reserved shaft and reaches a chest without walking through it or collecting drops", () => {
  const farm = assembly("walk", f => {
    f.keepClear([2, -1, 0]);
    f.block(B.chest()).at([4, 0, 0]);
    operatorArea(f).floor([0, -1, 0], [4, 1]);
  });
  const a = farm.resolve();
  assert.ok(!a.blocks.has("2,-1,0"));
  assert.deepEqual(operatorSpot(a, { entry: [0, 0, 0], targets: [[4, 0, 0]], avoidPickup: [[5, 0, 2]] }), [3, 0, 0]);
  assert.throws(() => operatorSpot(a, { entry: [0, 0, 0], targets: [[4, 0, 0]], avoidPickup: [[2, 0, 1]], reach: 2 }), /reachable/);
  farm.block(B.stone()).at([4, 1, 0]);
  assert.throws(() => operatorSpot(farm.resolve(), { entry: [0, 0, 0], targets: [[4, 0, 0]] }), /lid/);
});

it("enforces build limits on fixed designs too", () => {
  const farm = assembly("budget", f => {
    f.layout({ maxBlocks: 1, maxFrames: 0, maxSize: [1, 1, 1] });
    f.label(f.block(B.chest()).at([0, 0, 0]), "minecraft:paper");
    f.block(B.stone()).at([2, 0, 0]);
  });
  assert.equal(farm.resolve().diagnostics.filter(d => d.code === "layout-budget").length, 3);
});
