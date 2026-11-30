import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bounds, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { kelpFarm } from "./kelp-farm.js";
import { kelpTwin } from "./kelp-twin.js";
import { kelpPacking, kelpPackingFullBox } from "./kelp-packing.js";
import { compactMossFarm } from "./compact-moss.js";

describe("example farms", () => {
  it("kelp packing: all feed and harvest variants fit and route product to box storage", () => {
    for (const mode of ["natural", "assisted", "batch", "pulse"] as const) {
      const farm = kelpPacking(mode).resolve();
      assert.deepEqual(runChecks(farm, { registry }).filter((d) => d.severity === "error"), []);
      const flow = analyzeFlow(farm);
      assert.deepEqual(flow.sinks.map((s) => s.instanceId), ["Chest#1"]);
      assert.ok(flow.storedPerHour["minecraft:dried_kelp_block"]! > 0);
      assert.equal(flow.externalItems.has("minecraft:bone_meal"), mode === "assisted");
    }
  });

  it("kelp delivery: count the output chest and all consumables but exclude the box being filled", () => {
    const s = kelpPackingFullBox();
    const measured = new Set(s.measure.containers!.map((p) => p.join(",")));
    for (const { block, pos } of s.assembly.blocks.values()) {
      if (block.id === "minecraft:shulker_box") assert.ok(!measured.has(pos.join(",")));
      if (["minecraft:barrel", "minecraft:chest", "minecraft:smoker"].includes(block.id)) assert.ok(measured.has(pos.join(",")));
    }
    assert.ok(measured.has("1,0,0"), "include the fertilizer dispenser");
  });
  it("compact moss: keeps the complete loop inside a ten-block cube and exports only surplus", () => {
    for (const [period, split] of [[184, false], [192, false], [196, false], [184, true]] as const) {
      const farm = compactMossFarm(period, split).resolve();
      assert.deepEqual(runChecks(farm, { registry }).filter((d) => d.severity === "error"), []);
      assert.deepEqual(bounds(farm), { min: [-5, -5, -5], max: [4, 4, 4] });
      const flow = analyzeFlow(farm);
      assert.deepEqual(flow.inputsPerHour, {});
      assert.deepEqual([...flow.externalItems], []);
      assert.deepEqual(flow.sinks.map((s) => s.instanceId), ["Chest#1"]);
      assert.ok(flow.storedPerHour["minecraft:bone_meal"]! > 300);
    }
    assert.throws(() => compactMossFarm(20).resolve(), /use 184/);
  });
  it("kelp farm: passes the checks with the real block registry", () => {
    const r = kelpFarm(2).resolve();
    assert.deepEqual(
      runChecks(r, { registry }).filter((d) => d.severity === "error"),
      [],
    );
  });

  it("kelp twin: the layout search places both cores for one player, one hopper per dispenser", () => {
    const r = kelpTwin().resolve();
    const diags = runChecks(r, { registry });
    assert.deepEqual(
      diags.filter((d) => d.severity === "error"),
      [],
    );
    const hoppers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper");
    assert.equal(hoppers.length, 4, "each supply chest sits right above a hopper next to its dispenser");
    // Both cores deliver to the one player: twice the single farm
    assert.ok(Math.abs(analyzeFlow(r).storedPerHour["minecraft:kelp"]! - 2 * 18_000 * 0.93) < 1e-6);
  });
});
