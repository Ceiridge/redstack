import assert from "node:assert/strict";
import { test } from "node:test";
import { tradeChains } from "./chains.js";
import { type Conversion, type ItemMarket, valueItems } from "./valuation.js";

// Cane → paper → name tag (with a bought nugget), and a smelting step: raw iron → ingot → nugget
const paper: Conversion = { id: "paper", kind: "crafting", inputs: [{ options: ["sugar_cane"], count: 3 }], outputs: { paper: 3 }, automatic: true };
const nameTag: Conversion = {
  id: "name_tag",
  kind: "crafting",
  inputs: [
    { options: ["paper"], count: 1 },
    { options: ["iron_nugget", "copper_nugget"], count: 1 },
  ],
  outputs: { name_tag: 1 },
  automatic: true,
};
const smelt: Conversion = { id: "iron_ingot", kind: "smelting", inputs: [{ options: ["raw_iron"], count: 1 }], outputs: { iron_ingot: 1 }, smelts: 1, automatic: true };
const nuggets: Conversion = { id: "iron_nugget", kind: "crafting", inputs: [{ options: ["iron_ingot"], count: 1 }], outputs: { iron_nugget: 9 }, automatic: true };
const all = [paper, nameTag, smelt, nuggets];
const byId = new Map(all.map((c) => [c.id, c]));

const market = new Map<string, ItemMarket>([
  ["sugar_cane", { buy: 300, buyPerHour: 30_000 }],
  ["paper", { buy: 500, sell: [{ price: 320, channel: "shop" }] }],
  ["raw_iron", { buy: 90, buyPerHour: 900 }],
  ["copper_nugget", { buy: 200 }],
  ["coal", { buy: 80, buyPerHour: 120 }],
  ["name_tag", { sell: [{ price: 600, channel: "shop" }, { price: 700, channel: "orders", perHour: 2_000 }] }],
]);
const fuels = [{ item: "coal", smelts: 8 }];

test("chains: buy cane and raw iron, smelt, craft paper and nuggets, craft name tags, sell", () => {
  const v = valueItems(all, fuels, market, { mode: "bulk" });
  const chains = tradeChains(v, byId, market, "bulk");
  const tag = chains.find((c) => c.product === "name_tag")!;
  // Paper made from cane (300) beats buying it (500); a nugget from smelted raw iron: (90 + 10 fuel) / 9
  assert.ok(Math.abs(tag.cost - (300 + 100 / 9)) < 1e-9);
  assert.equal(tag.price, 600);
  assert.ok(Math.abs(tag.margin - (600 - 300 - 100 / 9)) < 1e-9);
  // In crafting order: every step after the steps it needs
  const order = tag.steps.map((s) => s.conversion.id);
  assert.equal(order.at(-1), "name_tag");
  assert.ok(order.indexOf("iron_ingot") < order.indexOf("iron_nugget"));
  assert.deepEqual([...order].sort(), ["iron_ingot", "iron_nugget", "name_tag", "paper"]);
  // Runs per name tag: 1/3 paper craft, 1/9 smelt, 1/9 nugget craft, 1 name tag craft
  const runs = Object.fromEntries(tag.steps.map((s) => [s.conversion.id, s.runs]));
  assert.ok(Math.abs(runs.paper! - 1 / 3) < 1e-9 && Math.abs(runs.iron_ingot! - 1 / 9) < 1e-9 && runs.name_tag === 1);
  assert.ok(Math.abs(tag.runs - (1 / 3 + 2 / 9 + 1)) < 1e-9);
  // Bought: 1 cane, 1/9 raw iron per name tag; the cost at each step
  assert.deepEqual(tag.bought.map((b) => b.item).sort(), ["coal", "raw_iron", "sugar_cane"]);
  assert.ok(Math.abs(tag.steps.find((s) => s.makes === "iron_nugget")!.unitCost - 100 / 9) < 1e-9);
  assert.deepEqual(tag.steps.find((s) => s.makes === "name_tag")!.inputs.map((i) => [i.item, i.price]), [["paper", undefined], ["iron_nugget", undefined]]);
  assert.equal(tag.steps.find((s) => s.makes === "iron_ingot")!.fuel, 10);
  // The scarcest flow: 900 raw iron/h makes 8,100 nuggets, so 8,100 tags (cane would carry 30,000); the shop takes any amount
  assert.ok(Math.abs(tag.perHour! - 8_100) < 1e-6);
  assert.ok(tag.automatic);
});

test("chains: a limited order for returned fuel buckets caps the credited margin", () => {
  const m = new Map(market).set("lava", { buy: 100, buyPerHour: 10 })
    .set("bucket", { sell: [{ price: 50, perHour: 1, channel: "orders" }] });
  const v = valueItems(all, [{ item: "lava", smelts: 100, remainder: "bucket" }], m, { mode: "top" });
  const tag = tradeChains(v, byId, m, "top").find(c => c.product === "name_tag")!;
  assert.deepEqual(tag.steps.find(s => s.makes === "iron_ingot")!.byproducts, [{ item: "bucket", count: 0.01 }]);
  assert.ok(Math.abs(tag.perHour! - 900) < 1e-6);
});

test("chains: the limited order's flow caps the products per hour; single steps are left out by default", () => {
  const v = valueItems(all, fuels, market, { mode: "top" });
  const chains = tradeChains(v, byId, market, "top");
  const tag = chains.find((c) => c.product === "name_tag")!;
  assert.equal(tag.price, 700);
  assert.equal(tag.channel, "orders");
  assert.equal(tag.perHour, 2_000);
  // Paper sells for more than its cane, in one step: listed only with minSteps 1
  assert.ok(!chains.some((c) => c.product === "paper"));
  assert.ok(tradeChains(v, byId, market, "top", 1).some((c) => c.product === "paper"));
});

test("chains: an unmeasured supply leaves the flow unknown; a product dearer to make than it sells is no chain", () => {
  const limited = new Map(market).set("coal", { buy: 80, buyPerHour: 2 });
  assert.equal(tradeChains(valueItems(all, fuels, limited, { mode: "bulk" }), byId, limited, "bulk")[0]!.perHour, 144);
  const m = new Map(market).set("sugar_cane", { buy: 300 });
  const v = valueItems(all, fuels, m, { mode: "bulk" });
  assert.equal(tradeChains(v, byId, m, "bulk").find((c) => c.product === "name_tag")!.perHour, undefined);
  const dear = new Map(market).set("name_tag", { sell: [{ price: 250, channel: "shop" }] });
  assert.ok(!tradeChains(valueItems(all, fuels, dear, { mode: "bulk" }), byId, dear, "bulk").some((c) => c.product === "name_tag"));
});
