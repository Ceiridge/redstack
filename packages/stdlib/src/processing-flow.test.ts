import assert from "node:assert/strict";
import { it } from "node:test";
import { assembly } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { Chest, SupplyChest } from "./logistics.js";
import { SmelterArray } from "./processing.js";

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
