import assert from "node:assert/strict";
import { test } from "node:test";
import { amountsIn, capturedItemId, compareOrderScans, mergeCaptured, orderBook, orderFlows, orderScanPair, pageKind, parseCaptures, priceBandFlows, readCaptures } from "./captures.js";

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

test("the order book counts moving orders once and ignores completed orders and older days", () => {
  const prices = readCaptures(pages).prices;
  const meal = prices.find(p => p.item === "minecraft:bone_meal")!;
  const book = orderBook([...prices, { ...meal, open: 100, at: "Orders (Page 2)#2" },
    { ...meal, price: 99, time: "2026-12-06T15:00:00Z" }]);
  assert.deepEqual([...book.tiers], [["minecraft:bone_meal", [{ price: 64, count: 100 }, { price: 62.61, count: 1505000 }]]]);
  assert.throws(() => orderBook([]), /Capture order/);
});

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
  // An observed fill was at another price: a new order price clears it
  const seen = mergeCaptured([{ item: "minecraft:bone_meal", worth: 63, orderPrice: 60, orderFills: true }], readCaptures(pages).prices);
  assert.equal(seen.rows.find((r) => r.item === "minecraft:bone_meal")!.orderFills, undefined);
  assert.ok(seen.changed.some((c) => /order_fills cleared/.test(c)));
});

test("prices read from a stand-in's name are marked", () => {
  const r = readCaptures(pages);
  assert.deepEqual(r.prices.filter((p) => p.fromName).map((p) => p.item), ["minecraft:straw_bed"]);
});

// One search for sugar cane, captured twice four hours apart (orders as DonutSMP shows them)
const order = (slot: number, price: string, done: string) => ({ slot, id: "minecraft:sugar_cane", count: 1, tooltip: ["Sugar Cane", "", `$ ${price} each`, `${done} Delivered`] });
const caneSearch = (time: string, items: ReturnType<typeof order>[]) => ({ time, title: "Orders (Page 1)", slots: 54, items });
const cane = (pages: object[]) => readCaptures(parseCaptures(pages.map((p) => JSON.stringify(p)).join("\n"))).prices;

test("order names separate 26.3 blocks from their older client stand-ins without repricing renamed auctions", () => {
  const items = [["granite", "Cinnabar"], ["granite", "Granite"], ["granite_wall", "Polished Cinnabar Walls"],
    ["birch_shelf", "Poplar Shelves"], ["sandstone", "Sulfur"], ["granite", "26.3 Cinnabar"]]
    .map(([id, name], slot) => ({ slot, id: `minecraft:${id}`, count: 1, tooltip: [name!, "", "$ 31K each", "0/500 Delivered"] }));
  const p = caneSearch("2026-12-14T23:05:00Z", items);
  const got = cane([p, { ...p, title: "Auction (Page 1)", items: [{ ...items[0], tooltip: ["Cinnabar", "$ 8"] }] }]);
  assert.deepEqual(got.map(i => i.item.slice(10)), ["cinnabar", "granite", "polished_cinnabar_wall", "poplar_shelf", "sulfur", "cinnabar", "granite"]);
});

test("two full scans count new orders on mixed pages, drop stale orders and retain worth", () => {
  const scan = (time: string, last: boolean) => {
    const mixed = (page: number, items: ReturnType<typeof order>[]) => ({
      ...caneSearch(time, items), title: `Orders (Page ${page})`,
      items: [...items, ...[1, 2, 3].map(n => ({ ...order(n, "2", "0/2k"), id: `minecraft:other_${n}` }))],
    });
    const moved = order(0, "390", "1k/5k");
    const second = mixed(2, last ? [moved] : [order(0, "390", "0/5k")]);
    return [caneSearch(time, [order(0, "900", "0/500k")]), mixed(1, last ? [moved, order(4, "400", "2k/4k")] : [order(0, "500", "0/4k")]), second, second];
  };
  const a = scan("2026-12-14T18:00:00Z", false), b = scan("2026-12-14T22:00:00Z", true);
  const old = { item: "minecraft:paper", worth: 10, orderOpen: 9999, orderPrice: 430, orderPerDay: 7000 };
  const result = compareOrderScans([old], a, b);
  const sugar = result.rows.find(r => r.item === "minecraft:sugar_cane")!;
  assert.equal(sugar.orderPerDay, 3000 / 4 * 24);
  assert.equal(sugar.orderPrice, 400);
  const pair = orderScanPair(a, b);
  const flow = (price: number) => priceBandFlows(pair, new Map([[sugar.item, price]])).get(sugar.item)!.low;
  assert.equal(flow(390), 750);
  assert.equal(flow(400), 500);
  assert.equal(flow(401), 0);
  assert.equal(sugar.orderOpen, 6000);
  assert.equal(result.rows[0]!.orderPrice, undefined);
  assert.equal(result.rows[0]!.worth, 10);
  assert.throws(() => compareOrderScans([], a, [...b, { ...b[1]!, title: "Orders (Page 4)" }]), /Expected order page 3/);
  assert.throws(() => compareOrderScans([], b, a), /chronological/);
});

test("order flow: growth of orders seen twice, new orders in full, vanished orders only in the upper bound", () => {
  const prices = cane([
    caneSearch("2026-12-07T12:00:00Z", [order(0, "380", "1k/10k"), order(1, "378", "0/5k"), order(2, "378", "2k/5k"), order(3, "370", "4k/6k"), order(4, "50", "0/1m")]),
    caneSearch("2026-12-07T16:00:00Z", [order(0, "390", "3k/20k"), order(1, "380", "9k/10k"), order(2, "378", "1k/5k"), order(3, "378", "2.5k/5k"), order(4, "50", "900k/1m")]),
  ]);
  const f = orderFlows(prices, () => 60).get("minecraft:sugar_cane")!;
  // 380: +8k; the two look-alike 378 orders paired smallest first: +1k, +0.5k; new 390: 3k. The order at 50 is below the worth.
  assert.equal(f.low, 12_500 / 4);
  // The 370 order is gone with 2k still open: filled or cancelled
  assert.equal(f.high, 14_500 / 4);
  assert.equal(f.hours, 4);
});

test("order flow: in the general order list a missing order may be on a page not opened, so only growth counts", () => {
  const mixed = (time: string, items: ReturnType<typeof order>[]) => ({ time, title: "Orders (Page 3)", slots: 54, items: [...items, ...["a", "b", "c"].map((x, n) => ({ slot: 40 + n, id: `minecraft:stone_${x}`, count: 1, tooltip: ["Stone", "", "$ 5 each", "0/1k Delivered"] }))] });
  const f = orderFlows(cane([mixed("2026-12-07T12:00:00Z", [order(0, "380", "1k/10k")]), mixed("2026-12-07T15:00:00Z", [order(0, "380", "4k/10k"), order(1, "390", "6k/9k")])])).get("minecraft:sugar_cane")!;
  assert.equal(f.low, 1000);
  assert.equal(f.high, 1000);
  assert.equal(f.complete, false);
  // Too low to stand for the flow: not written to the sheet
  assert.equal(mergeCaptured([], cane([mixed("2026-12-07T12:00:00Z", [order(0, "380", "1k/10k")]), mixed("2026-12-07T15:00:00Z", [order(0, "380", "4k/10k")])])).rows[0]!.orderPerDay, undefined);
});

test("into the sheet: the measured flow per day, and a depth of a quarter hour of it", () => {
  const prices = cane([
    caneSearch("2026-12-07T12:00:00Z", [order(0, "409", "0/1k"), order(1, "378", "0/100k")]),
    caneSearch("2026-12-07T14:00:00Z", [order(0, "409", "0/1k"), order(1, "378", "40k/100k")]),
  ]);
  const r = mergeCaptured([{ item: "minecraft:sugar_cane", worth: 60 }], prices).rows[0]!;
  assert.equal(r.orderPerDay, 20_000 * 24);
  // 1k at 409 fills in three minutes of a 20k/h flow: a buyer of volume pays 378
  assert.equal(r.orderPrice, 378);
  assert.match(r.note!, /flow 20k–20k\/h over 2 h/);
  // Captures closer than two hours give no flow
  const close = cane([caneSearch("2026-12-07T12:00:00Z", [order(1, "378", "0/100k")]), caneSearch("2026-12-07T12:30:00Z", [order(1, "378", "40k/100k")])]);
  assert.equal(mergeCaptured([], close).rows[0]!.orderPerDay, undefined);
});

test("into the sheet: an order that moved to the next page while the pages were turned counts once", () => {
  const prices = cane([
    { time: "2026-12-11T16:22:44Z", title: "Orders (Page 7)", slots: 54, items: [order(44, "408", "5k/3.3m")] },
    { time: "2026-12-11T16:22:45Z", title: "Orders (Page 8)", slots: 54, items: [order(0, "408", "5k/3.3m"), order(1, "407", "0/2k")] },
  ]);
  assert.equal(mergeCaptured([], prices).rows[0]!.orderOpen, 3_295_000 + 2_000);
});
