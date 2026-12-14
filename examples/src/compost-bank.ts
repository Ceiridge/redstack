import { type ResolveOptions, assembly } from "@redstack/core";
import { Chest, CompostCell, DeepWaterDistributor, SupplyChest, mossCompost } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

/** Three independent composters per channel segment. Route their bone meal to a common store. */
export function compostBank(segments = 2, recipe = mossCompost.block, feedPerHour = 30_000) {
  return assembly("compost-bank", (c) => {
    const stream = c.add(DeepWaterDistributor, { segments }).at([0, 0, 0]);
    c.output("feed", stream.onlyPort("in").cells[0]!, { item: recipe.item, external: true,
      rate: { perHour: feedPerHour, basis: "estimate", note: "Loose compostables supplied from outside the bank." } });
    c.connect(c.port("feed"), stream.port("in"));
    const outputs = stream.onlyPort("out").cells.map((p) => {
      const cell = c.add(CompostCell, { recipe, inletHopper: false }).at(p);
      c.connect(stream.port("out"), cell.port("in"));
      return cell.port("out");
    });
    const store = c.add(Chest, { item: "minecraft:bone_meal" }).at([0, -5, 0]);
    c.collect(outputs, store.port("in"));
  });
}

/** `v`: a design variant (`redstack squeeze`) */
export function compostBankScenario(v: ResolveOptions = {}) {
  const r = compostBank().resolve(v);
  return scenario(r, {
    requires: ["items", "block-updates", "composting"], durationTicks: 40_000, warmupTicks: 24_000, sampleEveryTicks: 2_000, repeats: 3,
    feeds: [{ at: [0, 0, 0], item: mossCompost.block.item, perHour: 30_000, everyTicks: 80 }],
    measure: { items: ["minecraft:bone_meal"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.10 }, { type: "no-ground-items" }],
  });
}

export function compostCellScenario(recipe = mossCompost.block) {
  const r = assembly("compost-cell", (c) => {
    c.add(SupplyChest, { item: recipe.item }).at([0, 1, 0]).to(CompostCell({ recipe })).to(Chest({ item: "minecraft:bone_meal" }));
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates", "composting"],
    durationTicks: 12_000, warmupTicks: 1_000, sampleEveryTicks: 1_000, repeats: 3,
    actions: [{ type: "insert", at: [0, 1, 0], item: recipe.item, count: 27 * 64 }],
    measure: { items: ["minecraft:bone_meal"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.10 }, { type: "no-ground-items" }],
  });
}

export default compostBank();
