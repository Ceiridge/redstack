import assert from "node:assert/strict";
import { test } from "node:test";
import { amountsIn, capturedItemId, mergeCaptured, pageKind, parseCaptures, readCaptures } from "./captures.js";

// Tooltips as captured on DonutSMP, 2026-12-07 (shortened)
const nav = { slot: 53, id: "minecraft:arrow", count: 1, tooltip: ["Next page", "Click to view next page"] };
const pages = parseCaptures(
  [
    { time: "2026-12-07T16:35:48Z", title: "Item Prices (Page 1)", slots: 54, items: [
      { slot: 1, id: "minecraft:netherite_block", count: 1, tooltip: ["Block of Netherite", "$ 675K"] },
      { slot: 4, id: "minecraft:trident", count: 1, tooltip: ["Trident", "$ 30K", "", "When in Main Hand:", " 9 Attack Damage"] },
      { slot: 42, id: "minecraft:enchanted_book", count: 1, enchanted: true, tooltip: ["Enchanted Book", "Protection IV", "$ 800"] },
      nav,
    ] },
    { time: "2026-12-07T16:35:52Z", title: "Item Prices (Page 6)", slots: 54, items: [
      { slot: 0, id: "minecraft:yellow_bed", count: 1, tooltip: ["26.3 Straw Bed", "$ 382.5"] },
      { slot: 1, id: "minecraft:yellow_bed", count: 1, tooltip: ["Yellow Bed", "$ 135"] },
      { slot: 2, id: "minecraft:splash_potion", count: 1, potion: "minecraft:leaping", tooltip: ["Splash Potion of Leaping", "Jump Boost (03:00)", "", "When Applied:", "+1 Safe Fall Distance", "$ 39"] },
      { slot: 3, id: "minecraft:white_shulker_box", count: 1, contents: [], tooltip: ["White Shulker Box", "$ 225", "Empty"] },
    ] },
    { time: "2026-12-07T16:36:23Z", title: "Orders (Page 1)", slots: 54, items: [
      { slot: 0, id: "minecraft:bone_meal", count: 1, tooltip: ["Bone Meal", "", "$ 64 each", "114/1.9k Delivered", "", "Click to deliver items"] },
      { slot: 3, id: "minecraft:bone_meal", count: 1, tooltip: ["Bone Meal", "", "$ 62.61 each", "895k/2.4m Delivered", "", "Click to deliver items"] },
      { slot: 5, id: "minecraft:bone_block", count: 1, tooltip: ["Bone Blocks", "", "$ 1.5K each", "2k/2k Delivered", "", "Click to deliver items"] },
      { slot: 6, id: "minecraft:carved_pumpkin", count: 1, enchanted: true, tooltip: ["Carved Pumpkins", "Curse of Binding", "", "$ 23.2K each", "0/9 Delivered"] },
    ] },
    // The same search opened again: the same orders, not new ones
    { time: "2026-12-07T16:36:40Z", title: "Orders (Page 1)", slots: 54, items: [
      { slot: 0, id: "minecraft:bone_meal", count: 1, tooltip: ["Bone Meal", "", "$ 64 each", "114/1.9k Delivered"] },
    ] },
    { time: "2026-12-07T16:36:50Z", title: "Auction (Page 2)", slots: 54, items: [
      { slot: 0, id: "minecraft:obsidian", count: 1, tooltip: ["Obsidian", "$ 25.4K"] },
      { slot: 1, id: "minecraft:obsidian", count: 64, tooltip: ["Obsidian", "$ 80.5K"] },
      { slot: 2, id: "minecraft:white_shulker_box", count: 1, contents: [{ id: "minecraft:obsidian", count: 1728 }], tooltip: ["White Shulker Box", "$ 1.9M"] },
    ] },
  ].map((p) => JSON.stringify(p)).join("\n"),
);

test("pages are told apart by their title", () => {
  assert.equal(pageKind("Item Prices (Page 12)"), "worth");
  assert.equal(pageKind("Orders (Page 1)"), "orders");
  // The player's own orders are not the market
  assert.equal(pageKind("Orders -> Your Orders"), "other");
  assert.equal(pageKind("Orders -> Collect Items"), "other");
  assert.equal(pageKind("Auction (Page 2)"), "auction");
  assert.equal(pageKind("Chest"), "other");
});

test("amounts as written in tooltips", () => {
  assert.deepEqual(amountsIn("$ 6.4B"), [6.4e9]);
  assert.deepEqual(amountsIn("$ 62.61 each"), [62.61]);
  assert.deepEqual(amountsIn("Next page"), []);
});

test("which item a stack stands for: stand-ins for 26.3 items, potions, enchanted books", () => {
  assert.equal(capturedItemId({ slot: 0, id: "minecraft:birch_log", count: 1, tooltip: ["26.3 Poplar Log", "$ 48"] }), "minecraft:poplar_log");
  assert.equal(capturedItemId({ slot: 0, id: "minecraft:potion", count: 1, potion: "minecraft:long_swiftness", tooltip: ["Potion of Swiftness"] }), "minecraft:potion{long_swiftness}");
  assert.equal(capturedItemId({ slot: 0, id: "minecraft:enchanted_book", count: 1, enchanted: true, tooltip: ["Enchanted Book", "Blast Protection IV", "$ 800"] }), "minecraft:enchanted_book{blast_protection_4}");
  assert.equal(capturedItemId({ slot: 0, id: "minecraft:enchanted_book", count: 1, enchanted: true, tooltip: ["Enchanted Book", "Mending", "Unbreaking III", "$ 1K"] }), undefined);
  assert.equal(capturedItemId({ slot: 0, id: "minecraft:diamond_pickaxe", count: 1, enchanted: true, tooltip: ["Diamond Pickaxe", "Efficiency V"] }), undefined);
});

test("prices per item: worth as listed, orders with what they still take, auction totals divided by the stack", () => {
  const r = readCaptures(pages);
  const of = (kind: string, item: string) => r.prices.filter((p) => p.kind === kind && p.item === item).map((p) => [p.price, p.open]);
  assert.deepEqual(of("worth", "minecraft:netherite_block"), [[675000, undefined]]);
  assert.deepEqual(of("worth", "minecraft:trident"), [[30000, undefined]]);
  assert.deepEqual(of("worth", "minecraft:straw_bed"), [[382.5, undefined]]);
  assert.deepEqual(of("worth", "minecraft:yellow_bed"), [[135, undefined]]);
  assert.deepEqual(of("worth", "minecraft:splash_potion{leaping}"), [[39, undefined]]);
  assert.deepEqual(of("worth", "minecraft:enchanted_book{protection_4}"), [[800, undefined]]);
  assert.deepEqual(of("worth", "minecraft:white_shulker_box"), [[225, undefined]]);
  assert.deepEqual(of("orders", "minecraft:bone_meal"), [[64, 1786], [62.61, 1505000], [64, 1786]]);
  assert.deepEqual(of("auction", "minecraft:obsidian"), [[25400, undefined], [80500 / 64, undefined], [1.9e6 / 1728, undefined]]);
  assert.equal(r.skipped.get("orders"), 1);
  assert.equal(r.unread.size, 0);
});

test("into the sheet: best order still taking items, open amount above the worth, cheapest listing", () => {
  const { rows } = mergeCaptured([{ item: "minecraft:bone_meal", worth: 63, orderPerDay: 24000 }], readCaptures(pages).prices);
  const get = (item: string) => rows.find((r) => r.item === item)!;
  // 64 still takes 1,786 items, more than the depth of 1,000
  assert.equal(get("minecraft:bone_meal").orderPrice, 64);
  // Only the order above the worth of 63 counts, and the page opened twice counts once
  assert.equal(get("minecraft:bone_meal").orderOpen, 1786);
  assert.equal(get("minecraft:bone_meal").orderPerDay, 24000);
  // Fully delivered orders take nothing
  assert.equal(get("minecraft:bone_block"), undefined);
  assert.equal(get("minecraft:obsidian").ahPrice, 1099.54);
  assert.equal(get("minecraft:netherite_block").worth, 675000);
});

test("prices read from a stand-in's name are marked", () => {
  const r = readCaptures(pages);
  assert.deepEqual(r.prices.filter((p) => p.fromName).map((p) => p.item), ["minecraft:straw_bed"]);
});
