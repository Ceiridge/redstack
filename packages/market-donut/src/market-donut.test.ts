import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMarketSheet, marketFromRows, parseAmount, parseMarketSheet } from "./index.js";

test("amounts as Donut shows them or a person types them", () => {
  assert.equal(parseAmount("600", "t"), 600);
  assert.equal(parseAmount("1.2K", "t"), 1200);
  assert.equal(parseAmount("$3M", "t"), 3e6);
  assert.equal(parseAmount("45,000", "t"), 45000);
  assert.equal(parseAmount("2,5", "t"), 2.5);
  assert.equal(parseAmount("1.5b", "t"), 1.5e9);
  assert.equal(parseAmount("", "t"), undefined);
  assert.throws(() => parseAmount("viel", "row 3"), /row 3: "viel" is not an amount/);
});

test("the sheet: header names, short ids, comments, semicolons", () => {
  const rows = parseMarketSheet(["# prices", "item;worth;order_price;order_per_day;ah_price", "cactus;2.5;5;24K;", "minecraft:paper;;;;370", ""].join("\n"));
  assert.deepEqual(rows, [
    { item: "minecraft:cactus", worth: 2.5, orderPrice: 5, orderPerDay: 24000 },
    { item: "minecraft:paper", ahPrice: 370 },
  ]);
  assert.throws(() => parseMarketSheet(["item,worth", "cactus,1", "cactus,2"].join("\n")), /appears twice/);
  assert.deepEqual(parseMarketSheet(formatMarketSheet(rows)), rows);
});

test("selling: worth for any amount, orders and auction for a few; buying: an own order at max(top order, worth); the maker pays 2 %", () => {
  const m = marketFromRows([
    { item: "minecraft:cactus", worth: 2.5, orderPrice: 5, orderPerDay: 24000, ahPrice: 7 },
    { item: "minecraft:stone", worth: 1, orderPrice: 0.5, orderPerDay: 1e6 },
    { item: "minecraft:dirt", worth: 4 },
    { item: "minecraft:elytra", ahPrice: 500000 },
  ]);
  assert.deepEqual(m.get("minecraft:cactus")!.sell, [
    { price: 2.5, channel: "shop" },
    { price: 5, channel: "orders", perHour: 1000 },
    { price: 7 * 0.98, channel: "auction", perHour: 0 },
  ]);
  assert.equal(m.get("minecraft:cactus")!.buy, 5 * 1.02);
  // /sell fills orders only above the worth: a lower order neither sells nor buys
  assert.deepEqual(m.get("minecraft:stone")!.sell, [{ price: 1, channel: "shop" }]);
  assert.equal(m.get("minecraft:stone")!.buy, 1 * 1.02);
  // No order captured: nobody is known to sell it in bulk
  assert.equal(m.get("minecraft:dirt")!.buy, undefined);
  // The auction is not a place to buy in bulk
  assert.equal(m.get("minecraft:elytra")!.buy, undefined);
  // Thin orders (fewer than 1,000 items above the worth) neither sell nor set a buy price
  const thin = marketFromRows([{ item: "minecraft:stone_pressure_plate", worth: 24, orderPrice: 2000, orderOpen: 1 }]).get("minecraft:stone_pressure_plate")!;
  assert.deepEqual(thin.sell, [{ price: 24, channel: "shop" }]);
  assert.equal(thin.buy, undefined);
});

test("order_fills: an observed fill marks the buy price, and the sheet keeps it", () => {
  const rows = parseMarketSheet(["item,worth,order_price,order_open,order_fills,note", "coal_block,330,925,773094,yes,user 2026-12-12", "coal,36,120,17025348,,"].join("\n"));
  assert.equal(rows[0]!.orderFills, true);
  assert.equal(rows[1]!.orderFills, undefined);
  assert.deepEqual(parseMarketSheet(formatMarketSheet(rows)), rows);
  const m = marketFromRows(rows);
  assert.equal(m.get("minecraft:coal_block")!.buy, 925 * 1.02);
  assert.equal(m.get("minecraft:coal_block")!.buyObserved, true);
  assert.equal(m.get("minecraft:coal")!.buyObserved, undefined);
  assert.throws(() => parseMarketSheet(["item,order_fills", "coal_block,yes"].join("\n")), /order_price is empty/);
  assert.throws(() => parseMarketSheet(["item,order_price,order_fills", "coal_block,925,maybe"].join("\n")), /write "yes"/);
});
