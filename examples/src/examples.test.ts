import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { bounds, extentReport, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { kelpFarm } from "./kelp-farm.js";
import { kelpTwin } from "./kelp-twin.js";
import { compactMossFarm } from "./compact-moss.js";
import carvingStation from "./pumpkin-carving-station.js";
import { barrelsFor, compactLapTicks, compactShape, kelpSmokerStation, stackShape, stationFigures } from "./kelp-smoker-station.js";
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

describe("kelp smoker station", () => {
  for (const [packing, smokers] of [["stack", 20], ["stack", 80], ["bank", 20], ["bank", 80]] as const) {
    it(`${packing}, ${smokers} smokers: no errors; 70 stacks of kelp per smoker; every smoker under two barrels`, () => {
      const o = { packing, smokers };
      const r = kelpSmokerStation(o).resolve();
      assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
      const f = stationFigures(o);
      assert.equal(f.smokers, smokers);
      assert.equal(f.barrels, 2);
      assert.equal(f.stockStacks, smokers * 70);
      assert.equal(f.dropStacks, Math.floor(smokers * (5 + 750 / 64)));
      const blocks = [...r.blocks.values()];
      const smokerCells = blocks.filter((b) => b.block.id === "minecraft:smoker");
      assert.equal(smokerCells.length, smokers);
      for (const s of smokerCells) assert.equal(r.blocks.get(`${s.pos[0]},${s.pos[1] + 2},${s.pos[2]}`)?.block.id, "minecraft:barrel");
    });
  }

  for (const [smokers, maxVolume] of [[20, 95], [40, 65], [80, 68]] as const) {
    it(`compact, ${smokers} smokers: no errors; 80 stacks per smoker under two barrels; two intake hoppers each; box ≤ ${maxVolume} per smoker`, () => {
      const o = { packing: "compact" as const, smokers };
      const r = kelpSmokerStation(o).resolve();
      assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
      const f = stationFigures(o);
      assert.equal(f.smokers, smokers);
      assert.equal(f.barrels, 2);
      assert.equal(f.stockStacks, smokers * 80);
      assert.equal(f.intakeHoppersPerSmoker, 2);
      // Measured on Horizon: 30 stacks per smoker per round in loads (a 5-hour refill in two rounds), 18 all at once
      assert.equal(f.roundStacksPerSmoker, 30);
      assert.equal(f.burstStacksPerSmoker, 18);
      assert.equal(f.roundsFor5h, 2);
      const smokerCells = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker");
      assert.equal(smokerCells.length, smokers);
      for (const s of smokerCells) for (const y of [-1, -3]) assert.equal(r.blocks.get(`${s.pos[0]},${y},${s.pos[2]}`)?.block.id, "minecraft:barrel");
      const e = extentReport(r);
      assert.ok(e.volume / smokers <= maxVolume, `${e.volume / smokers} per smoker`);
    });
  }

  it("shapes compact stations: pairs of modules of at most 12 cells, an even number of tiers for the stock", () => {
    assert.deepEqual(compactShape(20, 5), { pairs: 1, cells: 5, tiers: 2 });
    assert.deepEqual(compactShape(40, 5), { pairs: 1, cells: 10, tiers: 2 });
    assert.deepEqual(compactShape(80, 5), { pairs: 2, cells: 10, tiers: 2 });
    assert.deepEqual(compactShape(48, 8), { pairs: 1, cells: 12, tiers: 4 });
    // The laps measured on Horizon: about 590 game ticks with 5 cells per module, 680–690 with 10
    assert.equal(compactLapTicks(5, 2), 590);
    assert.equal(compactLapTicks(10, 2), 685);
  });

  it("rounds a stack up to whole odd layers of at most 12 cells", () => {
    assert.deepEqual(stackShape(20), { layers: 1, cells: 10 });
    assert.deepEqual(stackShape(40), { layers: 3, cells: 7 });
    assert.deepEqual(stackShape(80), { layers: 5, cells: 8 });
    assert.equal(barrelsFor(5), 2);
    assert.equal(barrelsFor(3), 1);
    assert.equal(barrelsFor(24), 9);
  });
});
