import assert from "node:assert/strict";
import { it } from "node:test";
import { interfaces } from "@redstack/core";
import { farm, stockPlan } from "@redstack/stdlib";
import { commission, evaluateExpectations, type Scenario } from "@redstack/testing";
import { bricks, brickPlan, plan, scenarios } from "./tests/commission.js";
import { planTags, tagTrials } from "./name-tag-hub.js";
import { fastShulkerLoaderScenario, smelterTrials } from "./scenarios.js";
import { whitelistFullSpeed } from "./whitelist-scenarios.js";

it("selects capacity, orientation and service access together", () => {
  assert.equal(brickPlan(9000).blocks, 25);
  assert.deepEqual(brickPlan(9000).operator, [-1, -1, 2]);
  assert.equal(plan.rates["minecraft:stone_bricks"], 18000);
  assert.deepEqual(plan.ranked.map(r => r.blocks), [50, 51, 52]);
  assert.deepEqual(plan.operator, [-2, -1, 2]);
  assert.ok(plan.rejected.some(r => r.reason.includes("operator spot")));
  const request = { machine: bricks, production: { "minecraft:stone_bricks": 18000 },
    packing: "loose" as const, hours: 1, serviceHours: 1 / 6 };
  assert.equal(farm("vertical", { ...request, weights: { footprint: 10 } }).height, 10);
  assert.throws(() => farm("short", { ...request, operator: "single-spot", limits: { blocks: 49 } }), /no feasible layout/);
  assert.throws(() => farm("long", { ...request, serviceHours: 1 }), /slots per shift/);
  assert.throws(() => farm("boxed", { ...request, packing: "shulker" }), /Requires shulker/);
});

it("does not use the short final shift to hide an earlier shortage", () => {
  const stock = stockPlan({ item: "minecraft:stone", perHour: 640, slots: 10 }, 2.1, 1);
  assert.equal(stock.topUp, 10);
  assert.equal(stock.shifts, 3);
});

it("reserves stock in shared branches before promising a service interval", () => {
  const tags = planTags();
  assert.equal(tags.layout, "2-cells");
  assert.equal(tags.plan.stock["minecraft:copper_nugget"]!.shift, 98);
  assert.throws(() => planTags(9000, 0.5), /slots per shift/);
  assert.throws(() => planTags(25000), /25000/);
  const trial = tagTrials(2, 2);
  assert.equal(trial.controls.length, 3);
  assert.equal(trial.suite.full!().measure.containers?.length, 8);
  assert.deepEqual(trial.missing, []);
  const water = trial.suite.water!();
  assert.equal(water.assembly, trial.suite.production!().assembly);
  assert.equal(water.actions.filter(a => a.type === "drop").length, 2);
  assert.deepEqual(commission(water.assembly, { durationTicks: 100, minimum: { "minecraft:name_tag": 1 } }).missing, ["water"]);
});

it("tests the installed controls and excludes a missing feed until refill", () => {
  const s = scenarios.production!();
  assert.equal(s.actions.filter(a => a.type === "use").length, 2);
  assert.ok(s.actions.every(a => a.type !== "use" || a.from === plan.operator));
  assert.ok(s.requires.includes("fake-player"));
  assert.equal(scenarios.operator!().actions.length, 4);
  assert.ok(scenarios["chunk-reload"]!().requires.includes("chunk-reload"));
  const { suite } = smelterTrials();
  assert.ok(suite["without-coal"]!().actions.every(a => a.type !== "insert" || a.item !== "minecraft:coal"));
  assert.equal(suite["refill-coal"]!().actions.at(-1)?.type, "insert");
  assert.throws(() => commission(s.assembly, { durationTicks: 10, minimum: {} }), /minimum/);
});

function judge(s: Scenario, readings: Record<string, number>[], measuredPerHour: Record<string, number>) {
  return evaluateExpectations(s, [{ run: 1, ticks: s.durationTicks, wallClockMs: 1, measuredPerHour, events: [],
    samples: readings.map((stored, i) => ({ tick: i * s.durationTicks, stored })) }]);
}

it("fails delivery if an old full box and a working loader mask a missing swap", () => {
  const s = fastShulkerLoaderScenario(), box = "minecraft:shulker_box", item = "minecraft:cobblestone";
  assert.deepEqual(s.measure.groups?.packed0, [[0, -2, 2]]);
  assert.ok(interfaces(s.assembly).some(p => p.mechanisms.includes("loader")));
  const sample = (n: number) => ({ [`${box}@packed0`]: n, [`${item}@packed0`]: n * 1728 });
  assert.ok(judge(s, [sample(0), sample(2)], { [item]: 18000 }).every(r => r.passed));
  assert.equal(judge(s, [sample(1), sample(2)], { [item]: 18000 }).filter(r => !r.passed).length, 1);
});

it("checks foreign items throughout, even if they leave the product path before the end", () => {
  const s = whitelistFullSpeed();
  const results = judge(s, [{ "minecraft:egg@out": 1 }, { "minecraft:egg@out": 0 }], { "*": 9000 });
  assert.equal(results.find(r => r.expectation.type === "stock-range" && r.expectation.item === "minecraft:egg@out")?.passed, false);
});
