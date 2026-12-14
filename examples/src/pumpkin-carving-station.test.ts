import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, key } from "@redstack/core";
import { CarvingCore, Chest, SupplyChest, carvingProducts, pack } from "@redstack/stdlib";
import { carvingStation, carvingStationChests, carvingStationScenario, catcherStation } from "./pumpkin-carving-station.js";

describe("carving station probes", () => {
  for (const [storage, station, total, carved, seeds, catchers] of [
    ["filtered", carvingStation, 47, 13, 25, 1],
    ["shulkers", catcherStation, 49, 18, 22, 2],
    ["chests", carvingStationChests, 24, 7, 15, 0],
  ] as const) {
    it(`${storage}: separates output, purity and stray inventories`, () => {
      const { measure, assembly: r } = carvingStationScenario(station);
      const counted = new Set(measure.containers!.map(key));
      const path = (group: string) => new Set(measure.groups![group]!.map(key));
      assert.equal(counted.size, total);
      assert.equal(path("carved").size, carved);
      assert.equal(path("seeds").size, seeds);
      assert.equal(path("catchers").size, catchers);
      assert.equal(path("seedBoxes").size, storage === "chests" ? 0 : 3);
      if (storage !== "chests") assert.ok(path("seeds").has(storage === "filtered" ? "1,-7,-1" : "1,-6,-1"));
      for (const p of path("seedBoxes")) assert.ok(path("seeds").has(p) && counted.has(p));
      for (const p of path("seeds")) assert.ok(!path("carved").has(p) && !path("catchers").has(p));
      for (const [p, b] of r.blocks) {
        if (b.block.id === "minecraft:hopper") assert.ok(counted.has(p));
        if (b.block.id === "minecraft:dispenser") {
          assert.ok(!counted.has(p));
          assert.ok(path("seeds").has(p) || path("carved").has(p));
        }
      }
    });
  }

  it("follows a relocated core and ignores unconnected stock and hoppers", () => {
    const station = assembly("workshop", f => {
      f.add(SupplyChest, { item: "minecraft:shulker_box" }).at([0, 0, 0]);
      f.block(B.hopper().outputTo("down")).at([0, -1, 0]);
      const core = f.add(CarvingCore, { storage: "filtered" }, "bench").at([20, 5, 10]);
      f.add(Chest).attach("in", core.port("rest")).group("catchers", "in");
      pack(f, core, carvingProducts, { hours: 4, layout: "separate" });
    });
    const s = carvingStationScenario(station, 6000, {}, undefined, { straysPerHour: 240 });
    assert.deepEqual(s.world.afkSpot, [20, 5, 10]);
    assert.deepEqual(s.actions.find(a => a.type === "use"), { type: "use", at: [21, 5, 11], from: [21, 5, 10] });
    assert.deepEqual(s.actions.find(a => a.type === "hold-use")?.lookAt, [23, 5.5, 10.5]);
    assert.deepEqual(s.feeds[0]?.at, [22, 5, 10]);
    assert.equal(s.actions.filter(a => a.type === "insert" && a.item === "minecraft:shulker_box").length, 3);
    assert.ok(!s.measure.containers!.some(p => key(p) === "0,-1,0"));
  });
});
