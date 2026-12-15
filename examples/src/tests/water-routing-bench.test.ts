import assert from "node:assert/strict";
import { it } from "node:test";
import { assembly, hopperItemsPerHour, runChecks } from "@redstack/core";
import { Chest, routeUp } from "@redstack/stdlib";
import { analyzeFlow } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { scenarios } from "./water-routing-bench.js";

it("routes a hopper feed to a raised chest and rejects loads beyond the lift estimate", () => {
  const lift = (minPerHour: number) => assembly("lift", (c) => {
    const chest = c.add(Chest).at([0, 5, 0]).internal();
    routeUp(c, [0, 0, 4], chest.port("in"), { item: "minecraft:stone", height: 5, minPerHour });
  }).resolve();
  const r = lift(1800);
  assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
  assert.deepEqual(r.instances.get("HopperRoute#1")?.ports.get("out")?.absCells, [[0, 0, 0]]);
  assert.throws(() => lift(1801), /lift capacity 1800/);
});

it("routes to every receiver and accounts for each storage chest", () => {
  for (const [name, make] of Object.entries(scenarios)) {
    const r = make().assembly;
    assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity !== "info"), [], name);
    const params = r.instances.get("WaterRoute#1")!.template.params;
    if (name === "water-lift") assert.equal(r.instances.get("DropperElevator#1")?.ports.get("out")?.absCells[0]?.[1], 4);
    else assert.equal(params["bends"], ["water-downhill", "water-overflow"].includes(name) ? 0 : 4);
    assert.equal(params["drops"], ["water-detour", "water-overflow", "water-lift"].includes(name) ? 0 : 2);
    const flow = analyzeFlow(r);
    assert.deepEqual(flow.sinks.map((s) => s.instanceId), name === "water-overflow" ? ["Chest#1", "Chest#2", "Chest#3"] : ["Chest#1"]);
    if (name === "water-mixed-load") assert.equal(flow.storedPerHour["minecraft:cobblestone"], hopperItemsPerHour(r.env));
  }
});
