import assert from "node:assert/strict";
import { test } from "node:test";
import { gameDataFromFiles, itemName, parseRecipe, parseTrade, resolveTags, zipBuild, zipTexts } from "./index.js";

const tags = new Map([
  ["minecraft:metal_nuggets", ["minecraft:copper_nugget", "minecraft:iron_nugget", "minecraft:gold_nugget"]],
]);

test("a shaped recipe counts each key by its pattern and resolves tags", () => {
  const c = parseRecipe("minecraft:name_tag", {
    type: "minecraft:crafting_shaped",
    key: { "#": "minecraft:paper", X: "#minecraft:metal_nuggets" },
    pattern: [" X", "# "],
    result: { id: "minecraft:name_tag" },
  }, tags);
  assert.ok(!("skipped" in c));
  assert.equal(c.kind, "crafting");
  assert.equal(c.automatic, true);
  assert.deepEqual(c.outputs, { "minecraft:name_tag": 1 });
  assert.deepEqual(c.inputs.map((i) => [i.options.length, i.count]).sort(), [[1, 1], [3, 1]]);
});

test("the same item in two keys becomes one input; buckets come back", () => {
  const c = parseRecipe("minecraft:cake", {
    type: "minecraft:crafting_shaped",
    key: { A: "minecraft:milk_bucket", B: "minecraft:sugar", C: "minecraft:wheat", E: "#minecraft:eggs", D: "minecraft:sugar" },
    pattern: ["AAA", "BEB", "CCD"],
    result: { id: "minecraft:cake" },
  }, new Map([["minecraft:eggs", ["minecraft:egg"]]]));
  assert.ok(!("skipped" in c));
  const sugar = c.inputs.find((i) => i.options[0] === "minecraft:sugar");
  assert.equal(sugar?.count, 3);
  assert.deepEqual(c.outputs, { "minecraft:cake": 1, "minecraft:bucket": 3 });
});

test("smelting needs fuel, campfires need a player, stonecutters too", () => {
  const smelt = parseRecipe("minecraft:iron_ingot_from_smelting_raw_iron", {
    type: "minecraft:smelting", cookingtime: 200, ingredient: "minecraft:raw_iron", result: { id: "minecraft:iron_ingot" },
  }, tags);
  assert.ok(!("skipped" in smelt));
  assert.equal(smelt.smelts, 1);
  assert.equal(smelt.ticks, 200);
  const camp = parseRecipe("minecraft:cooked_beef_from_campfire_cooking", {
    type: "minecraft:campfire_cooking", cookingtime: 600, ingredient: "minecraft:beef", result: { id: "minecraft:cooked_beef" },
  }, tags);
  assert.ok(!("skipped" in camp));
  assert.equal(camp.automatic, false);
  assert.equal(camp.smelts, undefined);
  const cut = parseRecipe("minecraft:stone_bricks_from_stone_stonecutting", {
    type: "minecraft:stonecutting", ingredient: "minecraft:stone", result: { id: "minecraft:stone_bricks", count: 1 },
  }, tags);
  assert.ok(!("skipped" in cut));
  assert.equal(cut.automatic, false);
});

test("recipes whose result only changes components are skipped by type", () => {
  const c = parseRecipe("minecraft:leather_boots_dyed", { type: "minecraft:crafting_dye", dye: "#minecraft:dyes", target: "minecraft:leather_boots", result: { id: "minecraft:leather_boots" } }, tags);
  assert.deepEqual(c, { skipped: "minecraft:crafting_dye" });
});

test("tags resolve through other tags; optional entries of missing tags are left out", () => {
  const t = resolveTags(new Map<string, unknown[]>([
    ["minecraft:logs", ["#minecraft:oak_logs", { id: "#minecraft:missing", required: false }]],
    ["minecraft:oak_logs", ["minecraft:oak_log", "minecraft:oak_wood"]],
  ]));
  assert.deepEqual(t.get("minecraft:logs"), ["minecraft:oak_log", "minecraft:oak_wood"]);
  assert.throws(() => resolveTags(new Map([["minecraft:a", ["#minecraft:b"]]])), /Unknown item tag minecraft:b/);
});

test("game data reads recipes and tags out of a jar", () => {
  const files = new Map([
    ["data/minecraft/tags/item/metal_nuggets.json", JSON.stringify({ values: ["minecraft:iron_nugget"] })],
    ...["leaves", "saplings", "small_flowers", "concrete_powders"].map((t) => [`data/minecraft/tags/item/${t}.json`, JSON.stringify({ values: [] })] as const),
    ["data/minecraft/recipe/name_tag.json", JSON.stringify({ type: "minecraft:crafting_shaped", key: { "#": "minecraft:paper", X: "#minecraft:metal_nuggets" }, pattern: [" X", "# "], result: { id: "minecraft:name_tag" } })],
    ["data/minecraft/recipe/book_cloning.json", JSON.stringify({ type: "minecraft:crafting_special_bookcloning" })],
    ["assets/ignored.txt", "x"],
  ]);
  const read = zipTexts(zipBuild(files), ["data/minecraft/"]);
  assert.equal(read.size, 7);
  const g = gameDataFromFiles("26.3", read);
  const recipes = g.conversions.filter((c) => c.basis === "game-data");
  assert.deepEqual(recipes.map((c) => c.id), ["minecraft:name_tag"]);
  // Mechanics come along: composting, bartering, bone meal on tall flowers
  assert.ok(g.conversions.some((c) => c.id === "mechanic:barter"));
  assert.ok(g.conversions.some((c) => c.id === "mechanic:compost/cactus"));
  assert.equal(g.skipped.get("minecraft:crafting_special_bookcloning"), 1);
});

test("item names come from ids", () => {
  assert.equal(itemName("minecraft:sugar_cane"), "Sugar Cane");
});

test("brewing: three bottles per reagent, blaze powder as fuel, potions by their contents", () => {
  const c = parseRecipe("minecraft:brewing/potion_awkward_sugar", {
    type: "minecraft:brewing",
    input: { item: "minecraft:potion", potion_contents: { potions: "minecraft:awkward" } },
    reagent: { item: "minecraft:sugar" },
    output: { id: "minecraft:potion", components: { "minecraft:potion_contents": { potion: "minecraft:swiftness" } } },
  }, tags);
  assert.ok(!("skipped" in c));
  assert.equal(c.kind, "brewing");
  assert.equal(c.automatic, true);
  assert.deepEqual(c.outputs, { "minecraft:potion{swiftness}": 3 });
  assert.deepEqual(c.inputs, [
    { options: ["minecraft:potion{awkward}"], count: 3 },
    { options: ["minecraft:sugar"], count: 1 },
    { options: ["minecraft:blaze_powder"], count: 1 / 20 },
  ]);
});

test("villager trades: base prices, extra wants, water bottles; random enchantments are left out", () => {
  const c = parseTrade("fletcher/5/arrow_and_emerald_tipped_arrow_x", {
    wants: { id: "minecraft:emerald", count: 2 },
    additional_wants: { id: "minecraft:arrow", count: 5 },
    gives: { id: "minecraft:spectral_arrow", count: 5 },
    max_uses: 12,
    reputation_discount: 0.05,
  });
  assert.ok(!("skipped" in c));
  assert.equal(c.kind, "trading");
  assert.equal(c.automatic, false);
  assert.deepEqual(c.inputs, [{ options: ["minecraft:emerald"], count: 2 }, { options: ["minecraft:arrow"], count: 5 }]);
  assert.match(c.note ?? "", /fletcher, level 5; base price, 12 uses per restock; needs a player/);
  const water = parseTrade("wandering_trader/water_bottle_emerald", {
    wants: { id: "minecraft:potion", components: { "minecraft:potion_contents": { potion: "minecraft:water" } } },
    gives: { id: "minecraft:emerald" },
  });
  assert.ok(!("skipped" in water));
  assert.deepEqual(water.inputs[0]!.options, ["minecraft:potion{water}"]);
  assert.match(water.note ?? "", /wandering trader/);
  assert.deepEqual(parseTrade("armorer/4/emerald_enchanted_diamond_boots", { given_item_modifier: [{}], wants: { id: "minecraft:emerald", count: 8 }, gives: { id: "minecraft:diamond_boots" } }), { skipped: "villager trade (random components)" });
});
