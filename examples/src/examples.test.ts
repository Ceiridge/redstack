import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { bounds, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { kelpFarm } from "./kelp-farm.js";
import { kelpTwin } from "./kelp-twin.js";
import { kelpTower, towerDelivery } from "./kelp-tower.js";
import { kelpPacking, kelpPackingFullBox } from "./kelp-packing.js";
import { compactMossFarm } from "./compact-moss.js";
import carvingStation from "./pumpkin-carving-station.js";
import { containerSignal } from "@redstack/stdlib";

describe("example farms", () => {
  it("resolves the same design every time: the layout search starts afresh", () => {
    const a = kelpTwin();
    const sig = () => {
      const r = a.resolve();
      return JSON.stringify([[...r.blocks.keys()].sort(), r.diagnostics.map((d) => d.code), [...r.instances.keys()].sort()]);
    };
    const first = sig();
    assert.equal(sig(), first);
    assert.equal(sig(), first);
  });

  it("README: the example code is the water composter's source, word for word", () => {
    // Checkouts may use CRLF line endings
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const readme = read("../../README.md");
    const source = read("../src/water-composter.ts");
    const code = /```ts\n([\s\S]*?)```/.exec(readme)?.[1];
    assert.ok(code?.includes('assembly("water-composter"'), "the first ts block of the README shows the water composter");
    assert.ok(source.includes(code!), "README code differs from examples/src/water-composter.ts");
  });

  it("kelp tower: eight decks share the footprint, harvest switch, loader and output chest", () => {
    for (const levels of [1, 2, 3, 4, 8]) {
      const a = kelpTower(levels).resolve();
      assert.deepEqual(runChecks(a, { registry }).filter((d) => d.severity === "error"), []);
      assert.deepEqual(bounds(a), { min: [-6, -10, -5], max: [16, 5 + 8 * (levels - 1), 7] });
      const count = (id: string) => [...a.blocks.values()].filter((b) => b.block.id === `minecraft:${id}`).length;
      assert.equal(count("smoker"), 12 * levels);
      assert.equal(count("crafter"), levels);
      for (const id of ["lever", "shulker_box"]) assert.equal(count(id), 1);
      assert.equal([...a.instances.values()].filter((i) => i.template.typeName === "Chest").length, 1);
      assert.ok(Math.abs(analyzeFlow(a).storedPerHour["minecraft:dried_kelp_block"]! - 72_000 / 28 / 3 * levels) < 0.01);
    }
    for (const n of [0, 2.5, 9]) assert.throws(() => kelpTower(n), /1–8 decks/);
  });

  it("kelp tower: delivered stock excludes the active box and includes every fertilizer dispenser", () => {
    const s = towerDelivery();
    const cells = new Set(s.measure.containers!.map(String));
    for (const { block, pos } of s.assembly.blocks.values()) {
      if (block.id === "minecraft:shulker_box") assert.ok(!cells.has(String(pos)));
      if (block.id === "minecraft:dispenser" && pos[2] === 0 || block.id === "minecraft:chest") assert.ok(cells.has(String(pos)));
    }
  });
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
  it("pumpkin carving station: passes the checks, and each barrel's comparator gives 6 (shearing)", () => {
    const r = carvingStation.resolve();
    assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
    const barrels = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:barrel");
    assert.equal(barrels.length, 2);
    for (const b of barrels) {
      const items = (b.block.items ?? []).reduce((n, x) => n + x.count, 0);
      assert.equal(containerSignal([[items, 64]], 27), 6);
    }
  });
});
