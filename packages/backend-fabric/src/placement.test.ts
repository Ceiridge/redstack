import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly } from "@redstack/core";
import { placementOrder } from "./index.js";

it("places a locked receiver after the lever, but preserves strict replay order", () => {
  const design = assembly("intake", c => {
    c.block(B.hopper().with({ enabled: false })).at([0, 0, 0]);
    c.block("minecraft:stone").at([1, 0, 0]);
    c.block(B.of("lever", { face: "floor", powered: true })).at([1, 1, 0]);
  }).resolve();
  const order = (placement: "strict" | "with-updates") =>
    placementOrder({ assembly: design, placement }).map(b => b.block.block.id.slice(10));
  assert.deepEqual(order("with-updates"), ["stone", "lever", "hopper"]);
  assert.deepEqual(order("strict"), ["hopper", "stone", "lever"]);
});
