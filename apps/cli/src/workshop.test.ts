import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { analyzeFlow, formatFlowReport } from "@redstack/flow";
import { processingSteps } from "@redstack/economy";
import { machineCalibration } from "./machine-calibration.js";
import { gameDataFromFiles } from "@redstack/recipes";
import { auditCraftLines, craftTarget, jobTarget, selectedRecipe } from "./craft-target.js";
import { volumeQuotes } from "./economy-command.js";
import { rankFarms } from "./profit-command.js";

const game = gameDataFromFiles("26.3", new Map([
  ["data/minecraft/recipe/stone_button.json", JSON.stringify({
    type: "minecraft:crafting_shapeless", ingredients: ["minecraft:stone"], result: { id: "minecraft:stone_button" },
  })],
  ["data/minecraft/recipe/shears.json", JSON.stringify({
    type: "minecraft:crafting_shaped", key: { X: "minecraft:iron_ingot" }, pattern: [" X", "X "], result: { id: "minecraft:shears" },
  })],
  ["data/minecraft/recipe/chest.json", JSON.stringify({
    type: "minecraft:crafting_shaped", key: { X: ["minecraft:oak_planks", "minecraft:birch_planks"] },
    pattern: ["XXX", "X X", "XXX"], result: { id: "minecraft:chest" },
  })],
]));

it("clocks a one-slot recipe instead of waiting for an edge that never comes", () => {
  const line = craftTarget("craft:stone_button", game);
  const a = line.default.resolve();
  assert.ok([...a.instances.keys()].some(id => id.includes("ComparatorClock")));
  assert.equal(analyzeFlow(a).storedPerHour["minecraft:stone_button"], 9000);
  const audit = auditCraftLines(game);
  assert.deepEqual(audit.failed, []);
  assert.deepEqual(audit.checked.sort(), ["craft:chest@oak_planks", "craft:shears", "craft:stone_button"]);
});

it("keeps measured and custom craft cycles without dropping the physical bill", () => {
  const id = "minecraft:stone_button";
  const farm = { id: "stone", name: "Stone", site: { needsPlayerNearby: true },
    inputsPerHour: {}, outputsPerHour: { "minecraft:stone": 100 } };
  for (const timing of [2, { seconds: 2, ref: "trial" }]) {
    const workshop = { stations: { crafting: 1 }, recipeSeconds: { [id]: timing } };
    const [job] = processingSteps([farm], game.conversions, [], new Map(), workshop, { [id]: 10 });
    const result = machineCalibration(game, workshop).apply(job!);
    assert.equal(result.recipe?.seconds, 2);
    assert.equal(result.recipe?.basis, typeof timing === "number" ? "estimate" : "measured");
    assert.equal(result.recipe?.machineMaterials?.["minecraft:crafter"], 1);
  }
});

it("keeps the actual metal selected by the workshop in the diagonal name tag grid", () => {
  const data = gameDataFromFiles("26.3", new Map([["data/minecraft/recipe/name_tag.json", JSON.stringify({
    type: "minecraft:crafting_shaped", key: { N: ["minecraft:copper_nugget", "minecraft:iron_nugget"], P: "minecraft:paper" },
    pattern: [" N", "P "], result: { id: "minecraft:name_tag" },
  })]]));
  const id = "minecraft:name_tag";
  const target = jobTarget(data, { id, name: id, site: { needsPlayerNearby: false },
    inputsPerHour: { "minecraft:paper": 1, "minecraft:iron_nugget": 1 }, outputsPerHour: { [id]: 1 },
    recipe: { id, seconds: 1, station: "crafting", basis: "estimate" } });
  assert.equal(target, "craft:name_tag@iron_nugget+paper");
  assert.throws(() => selectedRecipe(data, id), /select a valid/);
  assert.throws(() => selectedRecipe(data, id, "paper+iron_nugget"), /select a valid/);
  const recipe = selectedRecipe(data, id, target.split("@")[1]);
  assert.deepEqual(recipe.pattern, [".A.", "B..", "..."]);
  assert.deepEqual(recipe.key, { A: "minecraft:iron_nugget", B: "minecraft:paper" });
});

it("keeps the shears diagonal in the generated machine and sizes its storage for unstackable tools", () => {
  const line = craftTarget("craft:shears", game);
  const a = line.default.resolve();
  const crafter = [...a.blocks.values()].find(b => b.block.id === "minecraft:crafter");
  assert.equal(crafter?.block.data?.disabled_slots, "[I;0,2,4,5,6,7,8]");
  const flow = analyzeFlow(a);
  assert.ok(Math.abs(flow.sinks[0]!.hoursToFull * 3600 - 43.2) < 1e-6);
  assert.match(formatFlowReport(flow), /43.* s/);
  assert.ok(line.scenarios.production!().durationTicks < 864);
  assert.throws(() => craftTarget("craft:chest", game), /select a valid input/);
  assert.throws(() => craftTarget("craft:chest@iron_ingot", game), /select a valid input/);
  assert.ok(craftTarget("craft:chest@birch_planks", game).scenarios.operator);
});

it("ranks farm-specific jobs and skips processing when it earns the same as a direct sale", () => {
  const farm = (item: string) => ({ id: item, name: item, inputsPerHour: {}, outputsPerHour: { [item]: 10 }, site: { needsPlayerNearby: true } });
  const quotes = new Map(["stone", "stone_button", "iron_ingot", "shears"].map((id, i) => {
    const item = `minecraft:${id}`;
    return [item, { item, sellPrice: [2, 2, 1, 6][i]!, asOf: new Date(0), source: "test", channel: "shop" }];
  }));
  const r = rankFarms([farm("minecraft:stone"), farm("minecraft:iron_ingot")], game, quotes, { stations: { crafting: 1 } });
  assert.equal(r.directWithoutTarget, 20);
  assert.equal(r.profitPerHour, 30);
  assert.ok(r.farms[0]?.selected);
  assert.equal(r.farms[0]?.directWithoutTarget, 10);
  assert.equal(r.jobs[0]?.craft, "craft:shears");
  assert.deepEqual(r.farms[1]?.jobs, []);
});

it("ignores unmeasured order and auction prices in hourly sales, purchases and the seller floor", () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-quotes-"));
  try {
    const path = join(dir, "market.csv");
    writeFileSync(path, "item,worth,order_price,order_per_day,ah_price\niron_ingot,1,10,240,900\nshears,2,400,,500\n");
    const q = volumeQuotes(path, true, game);
    const iron = q.get("minecraft:iron_ingot")!;
    assert.equal(iron.buyPrice, 10.2);
    assert.equal(iron.maxBuyPerHour, 10);
    assert.equal(iron.maxSellPerHour, 10);
    assert.equal(iron.bulkPrice, 1);
    assert.equal(q.get("minecraft:shears")!.buyPrice, undefined);
    assert.equal(q.get("minecraft:shears")!.sellPrice, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
