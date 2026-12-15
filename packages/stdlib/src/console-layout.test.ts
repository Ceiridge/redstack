import assert from "node:assert/strict";
import { it } from "node:test";
import { type Vec3, M, add, groupCells, interfaces, key, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { compostChances } from "@redstack/mechanics";
import { CompostCell, type OperatorRequest, operatorConsole, routeUp } from "./index.js";

// A 100% compost ingredient makes a missing throw visible in the final count.
const item = "minecraft:pumpkin_pie";
const output = "minecraft:bone_meal";
const recipe = { item, chance: compostChances[item]! };

/** Place the receiver against a composter. Return the bone meal from below the floor. */
function recyclingStation(name: string, maxSize?: Vec3) {
  const request: OperatorRequest = {
    input: { item, perHour: 3500 }, output, palette: "deepslate",
    entry: [0, 0, 3], stands: { min: [0, 0, 0], max: [0, 0, 1] }, maxWalk: 6, maxSize,
    build(f, { from, to, chestTurn }) {
      // The entrance has a post on the east side.
      f.line(M.frame, [1, -1, 3], "up", 3);
      const bin = f.add(CompostCell, { recipe }).attach("in", from);
      routeUp(f, bin.port("out"), to, { item: output, height: 4, rotation: chestTurn });
    },
  };
  return operatorConsole(name, request);
}

const station = recyclingStation("auto-console");
const corner = recyclingStation("corner", [5, 8, 6]);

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
  it(`${plan.design.name}: the layout uses the installed controls, labels and delivery`, () => {
    const a = plan.design.resolve();
    assert.deepEqual(runChecks(a).filter(d => d.severity !== "info"), []);
    assert.deepEqual(plan.operator, groupCells(a, "consoleTile")[0]);
    assert.deepEqual([plan.chest], groupCells(a, "consoleChest"));
    assert.deepEqual(plan.lever, groupCells(a, "consoleLever")[0]);
    assert.equal(a.blocks.get(key(plan.lever))!.block.props.powered, true);
    assert.ok(interfaces(a).flatMap(i => i.endpoints).some(e => e.spec.role === "control" && !e.spec.startPowered));
    const bowl = add(groupCells(a, "consoleDrop")[0]!, [0, -1, 0]);
    const frames = new Map(a.frames?.map(f => [key(f.labels[0]!), f.item]));
    assert.equal(frames.get(key(bowl)), "minecraft:pumpkin_pie");
    assert.equal(frames.get(key(plan.chest)), "minecraft:bone_meal");
    assert.ok(a.frames?.every(f => key(f.at) !== key(add(plan.chest, [0, 1, 0]))));
    const flow = analyzeFlow(a);
    assert.equal(flow.storedPerHour["minecraft:bone_meal"], 500);
    assert.ok(flow.bases.has("estimate"));
  });
}
