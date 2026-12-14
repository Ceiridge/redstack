import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembly, interfaces, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import * as std from "./index.js";
import { componentCatalog, planTransport, searchCatalog } from "./catalog.js";

const slow = std.withSettings(std.vanilla, { id: "slow", hopperTransferTicks: 16 });

describe("component catalog", () => {
  it("includes each public component once, including exports with a different template name", () => {
    const exports = Object.entries(std).filter(([, v]) => typeof v === "function" && "instantiate" in v);
    const all = componentCatalog();
    assert.deepEqual(all.map(c => c.name).sort(), exports.map(([name]) => name).sort());
    for (const c of all) {
      const a = assembly("catalog", f => f.add(c.type).rotated(1).at([2, 0, 4])).resolve();
      const root = interfaces(a).find(p => a.instances.get(p.id)?.parent === a.name);
      assert.ok(root?.startup && root.endpoints.length, c.name);
      assert.ok(c.constraints && c.evidence, c.name);
      assert.equal(c.materials.reduce((sum, m) => sum + m.count, 0), c.blocks, c.name);
      assert.ok(c.ports.every(p => p.cells.length), c.name);
    }
    assert.equal(all.find(c => c.name === "BulkIntake")?.typeName, "DropSpot");
    const row = all.find(c => c.name === "CactusRow")!;
    assert.deepEqual(row.ports.map(p => p.name), ["out"]);
    assert.equal(row.rates.filter(r => r.type === "produces" && r.basis === "measured").length, row.params.cells);
    assert.ok(row.blocks > 0);
  });

  it("finds ports, supplies, materials and evidence without promoting draft status", () => {
    const [lift] = searchCatalog("DRAFT soul_sand bubble");
    assert.equal(lift?.name, "BubbleLift");
    assert.match(lift.evidence, /573/);
    assert.ok(searchCatalog("inWest boxes game-tested").some(c => c.name === "FastShulkerLoader"));
    assert.ok(searchCatalog("minecraft:coal sorting").some(c => c.name === "ItemFilter"));
    assert.deepEqual(searchCatalog("not-a-component"), []);
  });

  it("distinguishes environment limits from historical fixture measurements", () => {
    const line = searchCatalog("HopperLine", slow).find(c => c.name === "HopperLine")!;
    assert.deepEqual(line.size, [1, 1, 9]);
    assert.deepEqual(line.materials, [{ id: "minecraft:hopper", count: 8 }]);
    assert.ok(line.rates.some(r => r.type === "passes" && r.maxPerHour === 4500));
    assert.match(line.evidence, /9,000/);
    assert.equal(line.serverTime[0]?.fixture, "hopper-line-throughput");
    assert.equal(line.serverTime[0]?.backend, "horizon");
    const delivery = assembly("line", c => {
      c.add(std.SupplyChest).at([0, 0, 0]).to(line.type).to(std.Chest);
    }, { env: slow }).resolve();
    assert.equal(analyzeFlow(delivery).storedPerHour["minecraft:cobblestone"], 4500);
  });
});

const raised = { distance: 12, rise: 4, perHour: 18_000 };

describe("transport selection", () => {
  it("compares the real lift, collection hopper and gate bottlenecks at 18,000/h", () => {
    const { best, alternatives } = planTransport(raised);
    assert.ok(best);
    assert.equal(best.mode, "bubble-gate");
    assert.deepEqual(best.offset, [3, 4, 9]);
    assert.equal(best.basis, "estimate");
    assert.deepEqual(best.stages.map(s => s.status), ["draft", "draft"]);
    assert.deepEqual(alternatives.flatMap(o => o.feasible ? [[o.mode, o.perLanePerHour, o.lanes, o.blocks]] : []), [
      ["dropper", 2250, 8, 288], ["bubble-gate", 72_000, 1, 84], ["bubble-hopper", 9000, 2, 172],
    ]);
    assert.match(alternatives.find(o => o.mode === "hoppers")!.reasons.join(" "), /cannot move items up/);
    assert.equal(planTransport({ ...raised, output: "inventory" }).best?.mode, "bubble-hopper");
    assert.equal(planTransport({ ...raised, input: "inventory" }).best?.mode, "dropper");
    assert.equal(planTransport({ ...raised, output: "inventory", maxLanes: 1 }).best, null);
    assert.equal(planTransport({ ...raised, maxBlocks: 83 }).best, null);
  });

  it("docks every viable lane in a real assembly and passes the requested flow to its own receiver", () => {
    const item = "minecraft:paper";
    for (const o of planTransport({ ...raised, item }).alternatives) {
      if (!o.feasible) continue;
      const perHour = raised.perHour / o.lanes;
      const a = assembly(o.mode, c => {
        const source = o.input === "inventory" ? c.add(std.SupplyChest, { item, perHour }) : c.add(std.BulkIntake, { item, perHour });
        const lane = source.at([0, 0, 0]).to(o.lane);
        if (o.output === "inventory") lane.to(std.Chest({ item }));
        // Put the center of the pickup zone's top layer under the gate.
        else lane.to(std.PlayerPickup, { cellIndex: 22 });
      }).resolve();
      assert.deepEqual(runChecks(a, { registry }).filter(d => d.severity !== "info"), []);
      assert.equal(analyzeFlow(a).storedPerHour[item], perHour);
    }
  });

  it("sizes parallel feeds for the requested profile and honors exact height and distance", () => {
    const level = { perHour: 9000, distance: 8, input: "inventory" as const };
    assert.equal(planTransport(level).best?.lanes, 1);
    assert.equal(planTransport({ ...level, env: slow }).best?.lanes, 2);
    assert.equal(planTransport({ ...level, perHour: 9001 }).best?.lanes, 2);
    assert.equal(planTransport({ ...raised, env: slow, output: "inventory" }).best?.mode, "dropper");
    assert.equal(planTransport({ ...raised, env: slow, input: "loose", output: "inventory" }).best?.lanes, 4);
    assert.deepEqual(planTransport({ ...level, rise: 1 }).best?.offset, [0, 1, -8]);
    assert.deepEqual(planTransport({ ...level, rise: -3 }).best?.offset, [0, -3, -8]);
    assert.deepEqual(planTransport({ ...level, distance: 0, rise: 5 }).best?.offset, [0, 5, 0]);
    const stepped = planTransport({ distance: 21, rise: -2, perHour: 70_000, input: "loose" }).best!;
    assert.equal(stepped.mode, "item-stream");
    assert.equal(stepped.stages[0]?.rate.basis, "measured");
    assert.equal(stepped.basis, "estimate");
    assert.equal(stepped.ports.find(p => p.name === "out")?.cells.length, 2);
  });

  it("rejects invalid requests before constructing geometry", () => {
    for (const overrides of [{ perHour: NaN }, { perHour: 0 }, { rise: 1.5 }, { distance: -1 }, { distance: Infinity },
      { distance: 0, rise: 0 }, { maxLanes: 0 }, { maxBlocks: 1.1 }]) {
      assert.throws(() => planTransport({ ...raised, ...overrides }));
    }
  });
});
