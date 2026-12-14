import assert from "node:assert/strict";
import { it } from "node:test";
import { VANILLA_26_3, assembly, groupCells } from "@redstack/core";
import { carvingProducts, pack, planPacking, stockBank, stockLoads, CarvingCore } from "./index.js";

it("sizes each loader against the server hopper limit and the product stack size", () => {
  const p = planPacking(VANILLA_26_3, carvingProducts, 3.5);
  assert.deepEqual(p.lanes.map(l => l.loaders), [["fast"], ["single"]]);
  assert.equal(p.boxes, 47);
  const slowed = planPacking({ ...VANILLA_26_3, hopperTransferTicks: 16 }, carvingProducts, 3.5);
  assert.deepEqual(slowed.lanes[0]!.loaders, ["fast", "fast"]);
  const burst = planPacking(VANILLA_26_3, [{ name: "bulk", item: "minecraft:stone", perHour: 18001 }], 0.01);
  assert.equal(burst.boxes, 2);
  const loose = planPacking(VANILLA_26_3, [{ name: "tools", item: "minecraft:shears", perHour: 28, stackSize: 1 }], 1);
  assert.equal(loose.boxes, 2);
  assert.throws(() => assembly("stop", f => pack(f, f.add(CarvingCore), carvingProducts, { hours: 4, layout: "carving-console" })), /51/);
});

it("splits bulk deliveries and fits stock banks inside their bay", () => {
  assert.deepEqual(stockLoads(960), [352, 352, 256]);
  const r = assembly("bank", f => {
    stockBank(f, { stacks: 160, group: "feed", width: 3, depth: 4, outlet: [0, 0, 0] });
  }).resolve();
  assert.equal(groupCells(r, "feed").length, 6);
  assert.equal(r.blocks.get("0,0,0")!.block.props.facing, "east");
  assert.throws(() => assembly("small", f => stockBank(f, { stacks: 28, width: 1, depth: 1, group: "feed", outlet: [0, 0, 0] })), /width/);
});
