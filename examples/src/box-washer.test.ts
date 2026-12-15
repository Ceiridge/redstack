import assert from "node:assert/strict";
import { it } from "node:test";
import { interfaces, key, runChecks } from "@redstack/core";
import { analyzeFlow, requiredInputs } from "@redstack/flow";
import { toVizModel } from "@redstack/viz";
import washer, { short } from "./box-washer.js";

it("accounts for one dyed box per wash and caps service at the batch size", () => {
  for (const [design, batch] of [[washer, 54], [short, 10]] as const) {
    const a = design.resolve();
    assert.deepEqual(runChecks(a).filter(d => d.severity !== "info"), []);
    const flow = analyzeFlow(a);
    const rate = 72_000 / 16;
    const root = interfaces(a).find(m => m.id === a.name)!;
    assert.equal(root.service!.hours * rate, batch);
    assert.equal(root.full, "hold");
    const enable = root.endpoints.find(e => e.name === "enable")!;
    assert.equal(a.blocks.get(key(enable.cells[0]!))!.block.props.powered, true);
    if (design === washer) {
      assert.equal(flow.storedPerHour["minecraft:shulker_box"], rate);
      assert.equal(requiredInputs(flow)["minecraft:green_shulker_box"], rate);
      assert.deepEqual(flow.bottlenecks, []);
    }
  }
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
