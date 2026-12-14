import assert from "node:assert/strict";
import { it } from "node:test";
import { groupCells, interfaces, operatorSpot } from "@redstack/core";
import { evaluateExpectations, verify } from "@redstack/testing";
import { hubCycles, hubOperation, hubPlan, hubTest, hubV2 } from "./pumpkin-carving-hub-v2.js";
import { carvingStation } from "./pumpkin-carving-station.js";

it("includes the station's extra stock banks and its single reject chest", () => {
  const parts = interfaces(carvingStation.resolve());
  assert.ok(parts.every(p => p.startup));
  const stock = new Map<string, number>();
  const roles = parts.flatMap(p => p.endpoints);
  for (const { spec, cells } of roles) {
    if (spec.role === "supply") stock.set(spec.item, (stock.get(spec.item) ?? 0) + spec.slots * cells.length);
  }
  assert.equal(stock.get("minecraft:pumpkin"), 270);
  assert.equal(stock.get("minecraft:shears"), 81);
  assert.equal(roles.filter(e => e.spec.role === "rejects").flatMap(e => e.cells).length, 1);
});

it("publishes the installed controls, rejects and common receiver without component paths", () => {
  const a = hubV2.resolve(), parts = interfaces(a);
  assert.ok(parts.every(p => p.startup));
  const roles = parts.flatMap(p => p.endpoints);
  const cells = (role: string) => roles.filter(e => e.spec.role === role).flatMap(e => e.cells);
  assert.deepEqual(cells("control"), [[-3, 0, 1]]);
  assert.deepEqual(cells("rejects"), groupCells(a, "rejects"));
  assert.deepEqual(cells("delivery"), groupCells(a, "delivered"));
  assert.deepEqual(hubPlan.operator, [-2, 0, 0]);
  assert.equal(hubPlan.plan.packing?.boxes, 47);
});

it("reaches the control tile from between the lamps and lines up all three chest clicks", () => {
  const s = hubTest("operator");
  const targets = s.actions.flatMap(a => a.type === "open-chest" ? [{ aim: a.lookAt }] : []);
  assert.equal(targets.length, 3);
  assert.deepEqual(operatorSpot(s.assembly, { entry: [-2, 0, 3], targets: [...targets, [-3, 0, 1]] }), s.world.afkSpot);
});

it("keeps the hub's loading list separate from what the player holds and what later shifts need", () => {
  const plan = hubOperation(groupCells(hubV2.resolve(), "toolChests"));
  assert.deepEqual(plan.stock, {
    "minecraft:pumpkin_seeds": 640, "minecraft:pumpkin": 61440, "minecraft:shulker_box": 110, "minecraft:shears": 68,
  });
  assert.deepEqual(hubTest("day").actions, plan.actions);
  assert.equal(plan.service([]).everyTicks, 252000);
});

it("regenerates recovery scenarios without losing the independent packed-output check", () => {
  const suite = hubCycles();
  for (const mode of ["chunk-reload", "server-restart"] as const) {
    const s = suite[mode](), original = hubTest(mode);
    assert.deepEqual(s.actions, original.actions);
    assert.deepEqual(s.service, original.service);
    assert.ok(s.requires.includes(mode));
    const result = evaluateExpectations(s, [{
      run: 1, ticks: 24000, measuredPerHour: { "minecraft:pumpkin_seeds": 18000, "minecraft:carved_pumpkin": 4500 },
      events: [], wallClockMs: 1,
      samples: [0, 12000, 24000].map(tick => ({ tick, stored: { "minecraft:pumpkin_seeds@output": tick ? 1728 : 0 } })),
    }]);
    assert.equal(result.find(e => e.expectation.type === "shift-stock" && e.expectation.item.endsWith("@output"))?.passed, false);
  }
  assert.throws(() => verify(hubV2.resolve(), { durationTicks: 10 }, {}), /acceptance/);
});
