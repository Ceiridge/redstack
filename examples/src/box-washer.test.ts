import assert from "node:assert/strict";
import { it } from "node:test";
import { groupCells, interfaces, key, operatorSpot, runChecks } from "@redstack/core";
import { analyzeFlow, requiredInputs } from "@redstack/flow";
import { toVizModel } from "@redstack/viz";
import washer from "./box-washer.js";
import two, { one, scenarios } from "./box-washer-afk.js";

it("accounts for one dyed box per wash and caps service at the batch size", () => {
  const a = washer.resolve();
  assert.deepEqual(runChecks(a).filter(d => d.severity !== "info"), []);
  const flow = analyzeFlow(a);
  const rate = 72_000 / 16;
  const root = interfaces(a).find(m => m.id === a.name)!;
  assert.equal(root.service!.hours * rate, 54);
  assert.equal(root.full, "hold");
  const enable = root.endpoints.find(e => e.name === "enable")!;
  assert.equal(a.blocks.get(key(enable.cells[0]!))!.block.props.powered, true);
  assert.equal(flow.storedPerHour["minecraft:shulker_box"], rate);
  assert.equal(requiredInputs(flow)["minecraft:green_shulker_box"], rate);
  assert.deepEqual(flow.bottlenecks, []);
});

it("links the two water levels, both chests and the feed switch to the operating guide", () => {
  const a = washer.resolve();
  const model = toVizModel(a);
  assert.equal(model.guide?.length, 3);
  const targets = model.guide.flatMap(s => s.links.map(l => a.blocks.get(key(l.at))!.block));
  assert.equal(targets.filter(b => b.id === "minecraft:chest").length, 2);
  assert.ok(targets.some(b => b.id === "minecraft:lever"));
  assert.ok(targets.some(b => b.id === "minecraft:water_cauldron" && b.props.level === 3));
  assert.ok(targets.some(b => b.id.endsWith("_slab") && b.props.type === "bottom" && b.props.waterlogged === false));
  assert.equal(model.build?.materials.find(m => m.item === "cauldron")?.count, 1);
});

for (const [hours, design, shift] of [[1, one, scenarios["box-washer-1h-shift"]], [2, two, scenarios["box-washer-2h-shift"]]] as const) {
  it(`runs the ${hours}h washer at full speed from one initial load`, () => {
    const a = design.resolve();
    assert.deepEqual(runChecks(a).filter(d => d.severity !== "info"), []);
    const flow = analyzeFlow(a);
    assert.equal(flow.storedPerHour["minecraft:shulker_box"], 4500);
    assert.equal(requiredInputs(flow)["minecraft:green_shulker_box"], 4500);
    assert.deepEqual(flow.bottlenecks, []);
    assert.ok(flow.sinks[0]!.hoursToFull >= hours);
    assert.equal(interfaces(a).find(m => m.id === a.name)!.service!.hours, hours);
    const s = shift();
    const inputs = new Set(groupCells(a, "dyedBins").map(key));
    let loaded = 0;
    for (const action of s.actions) {
      if (action.type !== "insert") continue;
      assert.ok(inputs.delete(key(action.at)));
      assert.equal(action.stack, 1);
      assert.ok(action.count <= 27);
      loaded += action.count;
    }
    assert.equal(loaded + 1, hours * 4500);
    assert.equal(s.actions.at(-1)?.type, "hold-use");
    assert.ok(s.durationTicks >= hours * 72_000);
    // Both samples used to extrapolate initial stock must precede the final drain.
    assert.ok(2 * s.sampleEveryTicks <= hours * 72_000);
    assert.equal(s.feeds.length, 0);
    assert.equal(s.service, undefined);
    assert.equal(s.measure.collect, undefined);
    assert.equal(s.measure.player, undefined);
    assert.ok(groupCells(a, "plainBins").length * 27 >= loaded + 1);
  });

  it(`reaches each ${hours}h rack chest from the ladder landing in survival`, () => {
    const a = design.resolve();
    for (const group of ["dyedBins", "plainBins"]) {
      const west = groupCells(a, group).filter(p => a.blocks.get(key(p))!.block.props.type === "right" && p[1] !== -1);
      assert.equal(west.length, 84 * hours);
      for (const [x, y, z] of west) {
        const feet = y > 0 ? 3 + 6 * Math.floor((y - 3) / 6) : -8 - 6 * Math.floor((-4 - y) / 6);
        assert.equal(a.blocks.get(key([-5, feet, -1]))?.block.id, "minecraft:ladder");
        operatorSpot(a, { entry: [-4, feet, -1], targets: [{ aim: [x + 0.08, y + 0.5, z + 0.5] }] });
      }
    }
  });
}
