import assert from "node:assert/strict";
import { it } from "node:test";
import { groupCells, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { kelpFactoryV2 } from "./kelp-factory-v2.js";
import { nameTagHub } from "./name-tag-hub.js";
import { sugarCaneShuttle } from "./sugar-cane-shuttle.js";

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
