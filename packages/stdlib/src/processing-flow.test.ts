import assert from "node:assert/strict";
import { it } from "node:test";
import { assembly, interfaces } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { Chest, DoubleChest, SupplyChest } from "./logistics.js";
import { SmelterArray } from "./processing.js";

it("recognizes boxes of unstackable raid drops as packed deliveries", () => {
  const item = "minecraft:totem_of_undying";
  const r = assembly("raid", f => f.add(DoubleChest, { item, stackSize: 27 }).at([0, 0, 0])).resolve();
  const [delivery] = interfaces(r).flatMap(i => i.endpoints);
  assert.deepEqual(delivery!.spec, { role: "delivery", item, slots: 27, stack: 1, packed: true });
  assert.equal(delivery!.cells.length, 2);
});

it("caps actual production by both delivered coal and cobblestone", () => {
  const rate = (input: number, fuel: number) => analyzeFlow(assembly("stone", f => {
    const machine = f.add(SmelterArray).at([0, 0, 0]);
    f.add(SupplyChest, { perHour: input }).attach("out", machine.port("in"));
    f.add(SupplyChest, { item: "minecraft:coal", perHour: fuel }).attach("out", machine.port("fuel"));
    machine.to(Chest);
  }).resolve()).storedPerHour["minecraft:stone"];
  assert.equal(rate(2000, 0), 0);
  assert.equal(rate(2000, 10), 80);
  assert.equal(rate(20, 10), 20);
});
