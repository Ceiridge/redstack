import assert from "node:assert/strict";
import { test } from "node:test";
import { type Conversion, type ItemMarket, conversionMargins, valueChain, valueItems } from "./valuation.js";

const nameTag: Conversion = {
  id: "name_tag",
  kind: "crafting",
  inputs: [
    { options: ["paper"], count: 1 },
    { options: ["copper_nugget", "iron_nugget"], count: 1 },
  ],
  outputs: { name_tag: 1 },
  automatic: true,
};
const nuggets: Conversion = { id: "copper_nugget", kind: "crafting", inputs: [{ options: ["copper_ingot"], count: 1 }], outputs: { copper_nugget: 9 }, automatic: true };
const paper: Conversion = { id: "paper", kind: "crafting", inputs: [{ options: ["sugar_cane"], count: 3 }], outputs: { paper: 3 }, automatic: true };
const smeltIron: Conversion = { id: "iron_ingot_from_raw", kind: "smelting", inputs: [{ options: ["raw_iron"], count: 1 }], outputs: { iron_ingot: 1 }, smelts: 1, automatic: true };
const ironBlock: Conversion = { id: "iron_block", kind: "crafting", inputs: [{ options: ["iron_ingot"], count: 9 }], outputs: { iron_block: 1 }, automatic: true };
const ironFromBlock: Conversion = { id: "iron_ingot_from_block", kind: "crafting", inputs: [{ options: ["iron_block"], count: 1 }], outputs: { iron_ingot: 9 }, automatic: true };

const market = new Map<string, ItemMarket>([
  ["name_tag", { sell: [{ price: 600, channel: "shop" }] }],
  ["paper", { buy: 370 }],
  ["copper_ingot", { buy: 800 }],
  ["sugar_cane", { buy: 375, sell: [{ price: 2, channel: "shop" }] }],
]);

test("cost goes through the cheapest route: nuggets from ingots", () => {
  const v = valueItems([nameTag, nuggets, paper], [], market, { mode: "bulk" });
  assert.ok(Math.abs(v.items.get("copper_nugget")!.cost! - 800 / 9) < 1e-9);
  assert.equal(v.items.get("paper")!.costRoute!.kind, "buy");
  // 375 cane per paper is dearer than buying paper
  assert.equal(v.items.get("paper")!.cost, 370);
  assert.ok(Math.abs(v.items.get("name_tag")!.cost! - (370 + 800 / 9)) < 1e-9);
  assert.ok(v.converged);
});

test("value of an input: sell the product and buy the rest", () => {
  const v = valueItems([nameTag, nuggets, paper], [], market, { mode: "bulk" });
  // Paper in a name tag: 600 − one nugget (800/9)
  assert.ok(Math.abs(v.items.get("paper")!.value! - (600 - 800 / 9)) < 1e-9);
  // Sugar cane: 3 cane → 3 paper → 3 name tags, beats selling it for 2
  assert.ok(Math.abs(v.items.get("sugar_cane")!.value! - (600 - 800 / 9)) < 1e-9);
  const chain = valueChain(v, new Map([nameTag, nuggets, paper].map((c) => [c.id, c])), "sugar_cane");
  assert.deepEqual(chain.map((s) => s.split(" ")[0]), ["crafting", "crafting", "sell"]);
});

test("the cheapest fuel can change when a blast furnace drops half a burn tick", () => {
  const fuels = [{ item: "kelp_block", smelts: 20.005 }, { item: "coal", smelts: 8 }];
  const m = new Map<string, ItemMarket>([
    ["raw_iron", { buy: 1 }], ["iron_ingot", { sell: [{ channel: "shop", price: 4 }] }],
    ["kelp_block", { buy: 20.002 }], ["coal", { buy: 8 }],
  ]);
  const fast = { ...smeltIron, kind: "blasting" };
  const v = valueItems([fast], fuels, m, { mode: "bulk" });
  assert.equal(v.fuel?.item, "kelp_block");
  assert.equal(v.items.get("iron_ingot")?.cost, 2);
  assert.equal(conversionMargins([fast], fuels, m, "bulk")[0]?.inputCost, 2);
});

test("bulk ignores limited orders, top takes them", () => {
  const m = new Map<string, ItemMarket>([["cactus", { sell: [{ price: 2, channel: "shop" }, { price: 5, channel: "orders", perHour: 1000 }] }]]);
  assert.equal(valueItems([], [], m, { mode: "bulk" }).items.get("cactus")!.value, 2);
  assert.equal(valueItems([], [], m, { mode: "top" }).items.get("cactus")!.value, 5);
});

test("smelting pays for fuel; the bucket of a lava bucket comes back", () => {
  const m = new Map<string, ItemMarket>([
    ["raw_iron", { buy: 100 }],
    ["iron_ingot", { sell: [{ price: 150, channel: "shop" }] }],
    ["lava_bucket", { buy: 300 }],
    ["bucket", { buy: 100, sell: [{ price: 100, channel: "shop" }] }],
    ["coal", { buy: 40 }],
  ]);
  const fuels = [{ item: "lava_bucket", smelts: 100, remainder: "bucket" }, { item: "coal", smelts: 8 }];
  const v = valueItems([smeltIron], fuels, m, { mode: "bulk" });
  assert.deepEqual(v.fuel, { item: "lava_bucket", costPerSmelt: 2 });
  assert.equal(v.items.get("iron_ingot")!.cost, 102);
  assert.equal(v.items.get("raw_iron")!.value, 148);
  m.set("bucket", { buy: 300 });
  m.set("lava_bucket", { buy: 300, buyPerHour: 2 });
  m.set("raw_iron", { buy: 100, buyPerHour: 1000 });
  assert.equal(valueItems([smeltIron], fuels, m, { mode: "bulk" }).fuel?.costPerSmelt, 3);
  const margin = conversionMargins([smeltIron], fuels, m, "bulk")[0]!;
  assert.equal(margin.margin, 47);
  assert.equal(margin.runsPerHour, 200);
});

test("a loop without gain settles (ingots ↔ block)", () => {
  const m = new Map<string, ItemMarket>([["iron_block", { sell: [{ price: 1800, channel: "shop" }] }], ["iron_ingot", { sell: [{ price: 150, channel: "shop" }] }]]);
  const v = valueItems([ironBlock, ironFromBlock], [], m, { mode: "bulk" });
  assert.ok(v.converged);
  assert.equal(v.items.get("iron_ingot")!.value, 200);
  assert.equal(v.items.get("iron_block")!.value, 1800);
});

test("players-only conversions can be left out", () => {
  const cut: Conversion = { id: "cut", kind: "stonecutting", inputs: [{ options: ["stone"], count: 1 }], outputs: { stone_bricks: 1 }, automatic: false };
  const m = new Map<string, ItemMarket>([["stone_bricks", { sell: [{ price: 3, channel: "shop" }] }], ["stone", { sell: [{ price: 1, channel: "shop" }] }]]);
  assert.equal(valueItems([cut], [], m, { mode: "bulk" }).items.get("stone")!.value, 3);
  assert.equal(valueItems([cut], [], m, { mode: "bulk", automaticOnly: true }).items.get("stone")!.value, 1);
});

test("margins: buy everything, convert once, sell", () => {
  const ms = conversionMargins([nameTag, nuggets, paper], [], new Map([...market, ["copper_nugget", { buy: 100 }]]), "bulk");
  assert.equal(ms.length, 1);
  assert.equal(ms[0]!.conversion.id, "name_tag");
  assert.equal(ms[0]!.margin, 600 - 370 - 100);
  // The shop takes any amount, but how much paper and nuggets sellers deliver is not measured
  assert.equal(ms[0]!.runsPerHour, undefined);
});

test("margins: runs per hour from the scarcest measured input supply or limited output demand", () => {
  const craft: Conversion = { id: "paper", kind: "crafting", inputs: [{ options: ["sugar_cane"], count: 3 }], outputs: { paper: 3 }, automatic: true };
  const m = (paperPerHour: number) => new Map<string, ItemMarket>([
    ["sugar_cane", { buy: 385, buyPerHour: 60_000 }],
    ["paper", { sell: [{ price: 409, channel: "orders", perHour: paperPerHour }] }],
  ]);
  assert.equal(conversionMargins([craft], [], m(90_000), "top")[0]!.runsPerHour, 20_000);
  assert.equal(conversionMargins([craft], [], m(30_000), "top")[0]!.runsPerHour, 10_000);
  // A limited channel with no measured amount says nothing
  assert.equal(conversionMargins([craft], [], m(0), "top")[0]!.runsPerHour, undefined);
});

test("an input gets only what it adds: honeycomb on a copper block that is worth as much without it", () => {
  const block: Conversion = { id: "copper_block", kind: "crafting", inputs: [{ options: ["copper_ingot"], count: 9 }], outputs: { copper_block: 1 }, automatic: true };
  const unblock: Conversion = { id: "copper_from_block", kind: "crafting", inputs: [{ options: ["copper_block"], count: 1 }], outputs: { copper_ingot: 9 }, automatic: true };
  const wax: Conversion = { id: "wax", kind: "crafting", inputs: [{ options: ["copper_block"], count: 1 }, { options: ["honeycomb"], count: 1 }], outputs: { waxed_copper_block: 1 }, automatic: true };
  const unwax: Conversion = { id: "copper_from_waxed", kind: "crafting", inputs: [{ options: ["waxed_copper_block"], count: 1 }], outputs: { copper_ingot: 9 }, automatic: true };
  const m = new Map<string, ItemMarket>([["copper_ingot", { buy: 800, sell: [{ price: 1000, channel: "shop" }] }]]);
  const v = valueItems([block, unblock, wax, unwax], [], m, { mode: "bulk" });
  assert.equal(v.items.get("copper_block")!.value, 9000);
  // Waxing and unwaxing gives back the same ingots: the honeycomb adds nothing
  assert.ok((v.items.get("honeycomb")?.value ?? 0) <= 1e-6);
  // With a buyer for waxed blocks, the honeycomb is worth the difference
  const m2 = new Map(m).set("waxed_copper_block", { sell: [{ price: 9500, channel: "shop" }] });
  assert.ok(Math.abs(valueItems([block, unblock, wax, unwax], [], m2, { mode: "bulk" }).items.get("honeycomb")!.value! - 500) < 1e-6);
});

test("seller floor: a compressed item is not sold for less than its parts bring", () => {
  const unpack: Conversion = { id: "raw_copper", kind: "crafting", inputs: [{ options: ["raw_copper_block"], count: 1 }], outputs: { raw_copper: 9 }, automatic: true };
  const m = new Map<string, ItemMarket>([
    ["raw_copper_block", { buy: 2000 }],
    ["raw_copper", { buy: 503, sell: [{ price: 120, channel: "shop" }, { price: 503, channel: "orders", perHour: 0 }] }],
  ]);
  // Without the floor the block looks like 222 per raw copper
  assert.ok(Math.abs(valueItems([unpack], [], m, { mode: "bulk" }).items.get("raw_copper")!.cost! - 2000 / 9) < 1e-9);
  // Holders get 9 × 503 for a block, so nobody fills an order at 2,000
  const v = valueItems([unpack], [], m, { mode: "bulk", sellerFloor: true });
  assert.equal(v.items.get("raw_copper_block")!.cost, 9 * 503);
  assert.equal(v.items.get("raw_copper")!.cost, 503);
  // Smelting raises no floor: holders sell raw items into orders rather than run furnaces (kelp at 47 on DonutSMP)
  const smelt: Conversion = { id: "smelt", kind: "smelting", inputs: [{ options: ["raw_copper"], count: 1 }], outputs: { copper_ingot: 1 }, smelts: 1, automatic: true };
  const m2 = new Map(m).set("copper_ingot", { sell: [{ price: 750, channel: "orders", perHour: 0 }] }).set("coal", { buy: 80 });
  const v2 = valueItems([unpack, smelt], [{ item: "coal", smelts: 8 }], m2, { mode: "bulk", sellerFloor: true });
  assert.equal(v2.items.get("raw_copper")!.cost, 503);
  assert.equal(v2.items.get("raw_copper_block")!.cost, 9 * 503);
});

test("seller floor: an observed fill is not raised (coal blocks bought at 925 although 9 coal bring 1,080)", () => {
  const unpack: Conversion = { id: "coal", kind: "crafting", inputs: [{ options: ["coal_block"], count: 1 }], outputs: { coal: 9 }, automatic: true };
  const coal = { buy: 122.4, sell: [{ price: 36, channel: "shop" }, { price: 120, channel: "orders", perHour: 0 }] };
  const m = new Map<string, ItemMarket>([["coal", coal], ["coal_block", { buy: 943.5, buyChannel: "own buy order" }]]);
  assert.equal(valueItems([unpack], [], m, { mode: "bulk", sellerFloor: true }).items.get("coal_block")!.cost, 9 * 120);
  const seen = new Map(m).set("coal_block", { buy: 943.5, buyChannel: "own buy order", buyObserved: true });
  const v = valueItems([unpack], [], seen, { mode: "bulk", sellerFloor: true }).items.get("coal_block")!;
  assert.equal(v.cost, 943.5);
  assert.deepEqual(v.costRoute, { kind: "buy", channel: "own buy order, seen filling", price: 943.5 });
});

test("a loop through remainders creates no value (honey bottle ↔ honey block, --top prices)", () => {
  // As in the game data: the block gives its four bottles back, and taking it apart needs them again
  const block: Conversion = { id: "honey_block", kind: "crafting", inputs: [{ options: ["honey_bottle"], count: 4 }], outputs: { honey_block: 1, glass_bottle: 4 }, automatic: true };
  const unblock: Conversion = { id: "honey_bottle", kind: "crafting", inputs: [{ options: ["honey_block"], count: 1 }, { options: ["glass_bottle"], count: 4 }], outputs: { honey_bottle: 4 }, automatic: true };
  const m = new Map<string, ItemMarket>([
    ["honey_bottle", { buy: 979, sell: [{ price: 960, channel: "orders", perHour: 47_000 }] }],
    ["honey_block", { buy: 3060, sell: [{ price: 60, channel: "shop" }, { price: 3000, channel: "orders", perHour: 58_000 }] }],
    ["glass_bottle", { buy: 153, sell: [{ price: 150, channel: "orders", perHour: 110_000 }] }],
  ]);
  const v = valueItems([block, unblock], [], m, { mode: "top" });
  assert.ok(v.converged, `still changing after ${v.rounds} rounds`);
  const value = (item: string) => v.items.get(item)!.value!;
  // Only what leaves the loop counts. A bottle: sold at 960 beats a block at 3,000 plus 4 empty bottles at 150
  assert.ok(Math.abs(value("honey_bottle") - 960) < 1e-6, `honey bottle ${value("honey_bottle")}`);
  // A block: taken apart with 4 bought empty bottles, sold as 4 honey bottles
  assert.ok(Math.abs(value("honey_block") - (4 * 960 - 4 * 153)) < 1e-6, `honey block ${value("honey_block")}`);
  // An empty bottle: filled from a bought block
  assert.ok(Math.abs(value("glass_bottle") - (4 * 960 - 3060) / 4) < 1e-6, `glass bottle ${value("glass_bottle")}`);
});

test("outputValue: an output built on the input counts only as sold directly", () => {
  const block: Conversion = { id: "honey_block", kind: "crafting", inputs: [{ options: ["honey_bottle"], count: 4 }], outputs: { honey_block: 1, glass_bottle: 4 }, automatic: true };
  const unblock: Conversion = { id: "honey_bottle", kind: "crafting", inputs: [{ options: ["honey_block"], count: 1 }, { options: ["glass_bottle"], count: 4 }], outputs: { honey_bottle: 4 }, automatic: true };
  const m = new Map<string, ItemMarket>([
    ["honey_bottle", { buy: 979, sell: [{ price: 960, channel: "orders", perHour: 47_000 }] }],
    ["honey_block", { buy: 3060, sell: [{ price: 3000, channel: "orders", perHour: 58_000 }] }],
    ["glass_bottle", { buy: 153, sell: [{ price: 150, channel: "orders", perHour: 110_000 }] }],
  ]);
  const v = valueItems([block, unblock], [], m, { mode: "top" });
  // The block's value comes from taking it apart into honey bottles: for a honey bottle it is only its sale
  assert.equal(v.outputValue("honey_block", "honey_bottle"), 3000);
  assert.ok(Math.abs(v.outputValue("honey_block", "glass_bottle")! - (4 * 960 - 4 * 153)) < 1e-6);
  assert.equal(v.outputValue("honey_bottle", "honey_bottle"), 960);
});

test("a conversion makes its first output, also when a remainder comes back in larger numbers (cake)", () => {
  const cake: Conversion = {
    id: "cake",
    kind: "crafting",
    inputs: [{ options: ["milk_bucket"], count: 3 }, { options: ["sugar"], count: 2 }, { options: ["egg"], count: 1 }, { options: ["wheat"], count: 3 }],
    outputs: { cake: 1, bucket: 3 },
    automatic: true,
  };
  const bucket: Conversion = { id: "bucket", kind: "crafting", inputs: [{ options: ["iron_ingot"], count: 3 }], outputs: { bucket: 1 }, automatic: true };
  const m = new Map<string, ItemMarket>([
    ["milk_bucket", { buy: 400 }],
    ["sugar", { buy: 10 }],
    ["egg", { buy: 20 }],
    ["wheat", { buy: 30 }],
    ["iron_ingot", { buy: 100 }],
    ["bucket", { sell: [{ price: 500, channel: "shop" }] }],
  ]);
  const v = valueItems([cake, bucket], [], m, { mode: "bulk" });
  // A bucket is made from iron, not by baking a cake
  assert.deepEqual(v.items.get("bucket")!.costRoute, { kind: "convert", conversion: "bucket" });
  assert.equal(v.items.get("bucket")!.cost, 300);
  // The cake gets the three buckets back at their cost
  assert.equal(v.items.get("cake")!.cost, 3 * 400 + 2 * 10 + 20 + 3 * 30 - 3 * 300);
  // …but never above what they bring: a bucket that sells for 50 saves only 50 when none is needed
  const cheap = new Map(m).set("bucket", { sell: [{ price: 50, channel: "shop" }] });
  assert.equal(valueItems([cake, bucket], [], cheap, { mode: "bulk" }).items.get("cake")!.cost, 3 * 400 + 2 * 10 + 20 + 3 * 30 - 3 * 50);
});
