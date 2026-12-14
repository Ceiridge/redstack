import assert from "node:assert/strict";
import { it } from "node:test";
import { catalogCommand } from "./catalog-command.js";

it("reports the endpoint constraint and returns failure for an impossible lane budget", t => {
  const log = t.mock.method(console, "log", (_text: string) => {});
  const query = { rate: "18000", distance: "12", rise: "4", "max-lanes": "1" };
  assert.equal(catalogCommand("transport", ["any", "inventory"], query), false);
  const report = log.mock.calls[0]!.arguments[0];
  assert.match(report, /No option fits/);
  assert.match(report, /Needs 2 lanes/);
  assert.equal(catalogCommand("transport", [], { ...query, json: true }), true);
  const plan = JSON.parse(log.mock.calls[1]!.arguments[0]);
  assert.equal(plan.best.mode, "bubble-gate");
  assert.equal(plan.best.basis, "estimate");
  assert.equal(plan.best.stages[1].params.height, 6);
});

it("keeps an uncapped declaration distinct from a missing rate in catalog JSON", t => {
  const log = t.mock.method(console, "log", (_text: string) => {});
  assert.equal(catalogCommand("show", ["TapLane"], { json: true }), true);
  const [lane] = JSON.parse(log.mock.calls[0]!.arguments[0]);
  assert.equal(lane.rates.find((r: { to: string }) => r.to === "overflow").maxPerHour, "Infinity");
  assert.equal(catalogCommand("show", ["Hopper"], { json: true }), false);
  assert.equal(log.mock.calls[1]!.arguments[0], "[]");
  assert.throws(() => catalogCommand("transport", [], { rate: "18000" }), /--distance/);
});
