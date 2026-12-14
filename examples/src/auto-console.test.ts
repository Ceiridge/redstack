import assert from "node:assert/strict";
import { it } from "node:test";
import { add, groupCells, interfaces, key, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { station, recyclingStation, consoleTrials } from "./auto-console.js";
import { corner } from "./auto-console-corner.js";

it("refits the same machine around a corner and moves the operator in a four-wide room", () => {
  assert.equal(Math.abs(station.chestTurn - station.dropTurn), 2);
  assert.equal(Math.abs(corner.chestTurn - corner.dropTurn) % 2, 1);
  assert.ok(station.size[0] > 5 && corner.size[0] <= 5);
  assert.ok(corner.rejected.some(d => d.code === "layout-budget"));
  assert.ok(station.ranked.some(p => p.score === corner.score));
  assert.ok(station.score < corner.score);
  const narrow = recyclingStation("narrow", [4, 8, 7]);
  assert.notDeepEqual(narrow.operator, station.operator);
  assert.ok(narrow.steps > station.steps);
  assert.deepEqual([station.rate, corner.rate, narrow.rate], [500, 500, 500]);
});

for (const plan of [station, corner]) {
  it(`${plan.design.name}: the game trial uses the installed controls, labels and delivery`, () => {
    const trials = consoleTrials(plan);
    const s = trials.operator();
    const a = s.assembly;
    assert.deepEqual(runChecks(a).filter(d => d.severity !== "info"), []);
    assert.deepEqual(s.world.afkSpot, groupCells(a, "consoleTile")[0]);
    assert.deepEqual(s.measure.containers, groupCells(a, "consoleChest"));
    const lever = s.actions.find(act => act.type === "use")!;
    assert.deepEqual(lever.at, groupCells(a, "consoleLever")[0]);
    assert.deepEqual(lever.from, s.world.afkSpot);
    assert.equal(a.blocks.get(key(lever.at))!.block.props.powered, true);
    assert.ok(interfaces(a).flatMap(i => i.endpoints).some(e => e.spec.role === "control" && !e.spec.startPowered));
    const bowl = add(groupCells(a, "consoleDrop")[0]!, [0, -1, 0]);
    assert.deepEqual(trials.paused().measure.containers, [bowl]);
    const frames = new Map(a.frames?.map(f => [key(f.labels[0]!), f.item]));
    assert.equal(frames.get(key(bowl)), "minecraft:pumpkin_pie");
    assert.equal(frames.get(key(plan.chest)), "minecraft:bone_meal");
    assert.ok(a.frames?.every(f => key(f.at) !== key(add(plan.chest, [0, 1, 0]))));
    const flow = analyzeFlow(a);
    assert.equal(flow.storedPerHour["minecraft:bone_meal"], 500);
    assert.ok(flow.bases.has("estimate"));
  });
}
