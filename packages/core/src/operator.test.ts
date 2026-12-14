import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly, operatorArea, operatorSpot } from "./index.js";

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
