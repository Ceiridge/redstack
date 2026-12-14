import assert from "node:assert/strict";
import { it } from "node:test";
import { groupCells } from "@redstack/core";
import { evaluateExpectations, verify } from "@redstack/testing";
import { hubCycles, hubOperation, hubTest, hubV2 } from "./pumpkin-carving-hub-v2.js";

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
