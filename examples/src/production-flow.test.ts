import assert from "node:assert/strict";
import { it } from "node:test";
import { groupCells, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { serverPreflight } from "@redstack/stdlib";
import { kelpFactoryV2 } from "./kelp-factory-v2.js";
import { nameTagHub } from "./name-tag-hub.js";
import { nine, paperShift, scenarios, sugarCaneShuttle } from "./sugar-cane-shuttle.js";

it("covers eight planted layers at one AFK spot and catches saturation at nine", () => {
  const trial = scenarios["shuttle-eight-growth"]!();
  const r = trial.assembly;
  const flow = analyzeFlow(r);
  assert.equal([...r.blocks.values()].filter(b => b.block.id === "minecraft:sugar_cane").length, 4480);
  assert.equal(serverPreflight(r, { afkSpot: trial.world.afkSpot, simulationDistance: 4 }).uncoveredChunks, 0);
  assert.equal(flow.bottlenecks.length, 0);
  assert.ok(flow.storedPerHour["minecraft:paper"]! > 6500);
  assert.ok(flow.sinks.length && flow.sinks.every(s => s.hoursToFull >= 5));
  assert.equal(trial.measure.collect?.length, 22);
  assert.ok(analyzeFlow(nine().resolve()).bottlenecks.some(b => b.instanceId.startsWith("CrafterRow")));
});

it("routes the paper output to a sealed loader, with separate accessible spares and pickup", () => {
  const trial = scenarios["shuttle-packed-shift"]!();
  const r = trial.assembly;
  assert.deepEqual(runChecks(r).filter(d => d.severity === "error" || d.code === "possible-crosstalk"), []);
  const flow = analyzeFlow(r);
  assert.equal(flow.sinks.length, 1);
  assert.equal(flow.sinks[0]!.capacityItems, 27 * 1728);
  assert.ok(flow.sinks[0]!.hoursToFull >= 5);
  assert.equal(flow.bottlenecks.length, 0);
  assert.ok(flow.storedPerHour["minecraft:paper"]! > 6164);
  assert.equal(serverPreflight(r, { afkSpot: trial.world.afkSpot, simulationDistance: 3 }).uncoveredChunks, 0);
  const output = trial.measure.containers![0]!;
  assert.equal(r.blocks.get(output.join(","))!.instanceId, flow.sinks[0]!.instanceId);
  assert.equal(trial.measure.collect, undefined);
  const links = r.instances.get(r.name)!.template.locatedNotes!.filter(n => n.step);
  assert.equal(new Set(links.map(n => n.step!.index)).size, 3);
  assert.ok(links.every(n => r.blocks.has(n.at.join(","))));
  const levers = links.filter(n => r.blocks.get(n.at.join(","))!.block.id === "minecraft:lever");
  assert.equal(levers.length, 3);
  assert.ok(levers.every(n => r.blocks.get(n.at.join(","))!.block.props.powered === true));
  assert.ok(links.some(n => n.at.join() === output.join()));
  assert.ok(links.some(n => n.at.join() === groupCells(r, "supplyBins")[0]!.join()));
});

it("routes five hours of projected paper around the west clock without claiming a measured rate", () => {
  const r = paperShift(20, 4, 5).resolve();
  assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
  const flow = analyzeFlow(r);
  assert.equal(groupCells(r, "bins").length, 12);
  assert.equal(flow.storedPerHour["minecraft:paper"], 3528);
  assert.ok(flow.sinks.length && flow.sinks.every(s => s.hoursToFull >= 5));
  assert.equal(r.instances.get(r.name)!.template.datasheet?.[0]?.basis, "estimate");
  assert.throws(() => paperShift(20, 4, 0), /service hours/);
});

for (const [farm, product, rate] of [
  [nameTagHub(2), "name_tag", 9000],
  [nameTagHub(6), "name_tag", 24000], // shared metering limit
  [sugarCaneShuttle(), "paper", 2646],
  [kelpFactoryV2(2), "dried_kelp_block", 2 * 101270 / 9],
] as const) {
  it(`${farm.name}: flow reaches storage through physical ports`, () => {
    const r = farm.resolve();
    assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
    const flow = analyzeFlow(r);
    assert.deepEqual(flow.diagnostics.filter(d => d.severity !== "info"), []);
    assert.ok(Math.abs(flow.storedPerHour[`minecraft:${product}`]! - rate) < 0.001);
    if (product === "dried_kelp_block") {
      assert.equal(flow.convertedPerHour["minecraft:bone_block"], 2 * 13_223);
      assert.equal(groupCells(r, "smokerFuel").length, 620);
      assert.equal(groupCells(r, "smokerInputs").length, 288);
      assert.equal(flow.convertedPerHour["minecraft:kelp"], 202540);
    }
  });
}
