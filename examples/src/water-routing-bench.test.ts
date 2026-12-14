import assert from "node:assert/strict";
import { it } from "node:test";
import { hopperItemsPerHour, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { scenarios } from "./water-routing-bench.js";

it("builds the water benches with one storage chest and a valid channel for each experiment", () => {
  for (const [name, make] of Object.entries(scenarios)) {
    const r = make().assembly;
    assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity !== "info"), [], name);
    const params = r.instances.get("WaterRoute#1")!.template.params;
    assert.equal(params["bends"], name === "water-downhill" ? 0 : 4);
    assert.equal(params["drops"], name === "water-detour" ? 0 : 2);
    const flow = analyzeFlow(r);
    assert.deepEqual(flow.sinks.map((s) => s.instanceId), ["Chest#1"]);
    if (name === "water-mixed-load") assert.equal(flow.storedPerHour["minecraft:cobblestone"], hopperItemsPerHour(r.env));
  }
});
