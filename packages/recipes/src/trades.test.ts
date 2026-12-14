import assert from "node:assert/strict";
import { test } from "node:test";
import { optimizePlan, processingSteps, workshopSeconds, type Quote } from "@redstack/economy";
import { loadGameData, parseTrade, tradeDemandAfterRestock, tradeOffers, type TradeOffer } from "./index.js";

function parsed(path: string, data: Record<string, unknown>) {
  const c = parseTrade(path, data);
  assert.ok(!("skipped" in c));
  return c;
}

const emerald = { id: "minecraft:emerald" };
const paper = { id: "minecraft:paper", count: 24 };
const data = { wants: paper, gives: emerald, max_uses: 16, reputation_discount: 0.05, xp: 2 };
const base = parsed("librarian/1/paper_emerald", data);
const neutral = { basis: "estimate", demand: 0, reputation: 0 } as const;
const offer: TradeOffer = { id: "trade:librarian/1/paper_emerald", count: 1, restocksPerDay: 2, price: neutral };
const priced = (changes: Partial<TradeOffer> = {}) => tradeOffers([base], [{ ...offer, ...changes }])[0]!;

test("stock recurs only on restocks, with a separate cap per unlocked offer", () => {
  assert.deepEqual(base.trade, { maxUses: 16, priceMultiplier: 0.05 });
  assert.equal(base.maxRunsPerHour, undefined);
  assert.deepEqual(tradeOffers([base], []), []);
  const trade = priced();
  assert.equal(trade.kind, "trading");
  assert.equal(trade.automatic, false);
  assert.equal(trade.basis, "estimate");
  assert.equal(trade.maxRunsPerHour, 96);
  assert.equal(priced({ count: 2, restocksPerDay: 1.5, ticksPerSecond: 15 }).maxRunsPerHour, 108);
  assert.equal(priced({ restocksPerDay: 0 }).maxRunsPerHour, 0);
  assert.equal(priced({ usesPerRestock: 8 }).maxRunsPerHour, 48);
});

test("a sellout raises the next price, half stock holds it, and unused offers lose demand", () => {
  const price = (demand: number) => priced({ price: { ...neutral, demand } }).inputs[0]!.count;
  let d = 0;
  for (const n of [24, 43, 62, 64]) {
    assert.equal(price(d), n);
    d = tradeDemandAfterRestock(base, d, 16);
  }
  assert.equal(tradeDemandAfterRestock(base, 16, 8), 16);
  assert.equal(tradeDemandAfterRestock(base, 0, 0), -16);
  assert.equal(price(-16), 24);
  assert.throws(() => tradeDemandAfterRestock(base, 0, 17), /uses/);
  assert.equal(base.inputs[0]!.count, 24);
});

test("reputation rounds down before subtraction and Hero discounts the base", () => {
  const price = (reputation: number, heroLevel = 0, demand = 0) =>
    priced({ price: { ...neutral, reputation, heroLevel, demand } }).inputs[0]!.count;
  assert.equal(price(-1), 25);
  assert.equal(price(19), 24);
  assert.equal(price(20), 23);
  assert.equal(price(20, 2, 16), 34);
  const bell = parsed("smith/2/emerald_bell", {
    wants: { ...emerald, count: 36 }, gives: { id: "minecraft:bell" }, max_uses: 12, reputation_discount: 0.2,
  });
  const [cheap] = tradeOffers([bell], [{ ...offer, id: bell.id, price: { ...neutral, reputation: 180 } }]);
  assert.equal(cheap!.inputs[0]!.count, 1);
  assert.equal(cheap!.maxRunsPerHour, 72);
});

test("only the first payment changes, including when a player reports a price", () => {
  const cod = parsed("fisherman/1/raw_cod_and_emerald_cooked_cod", {
    ...data, wants: { id: "minecraft:cod", count: 6 }, additional_wants: emerald, gives: { id: "minecraft:cooked_cod", count: 6 },
  });
  const price = { basis: "measured", count: 5, source: "test observation" } as const;
  const [trade] = tradeOffers([base, cod], [{ ...offer, id: cod.id, price }]);
  assert.equal(trade!.basis, "measured");
  assert.match(trade!.note!, /test observation/);
  assert.deepEqual(trade!.inputs, [{ options: ["minecraft:cod"], count: 5 }, { options: [emerald.id], count: 1 }]);
  assert.deepEqual(trade!.outputs, { "minecraft:cooked_cod": 6 });
  assert.throws(() => priced({ price: { ...price, source: " " } }), /source/);
  assert.throws(() => priced({ price: { ...price, count: 65 } }), /observed price/);
});

test("the parser clamps base costs, applies codec defaults and skips unresolved providers", () => {
  const book = parsed("librarian/4/writable_book_emerald", {
    ...data, wants: { id: "minecraft:writable_book", count: 2 }, max_uses: 12,
  });
  assert.equal(book.inputs[0]!.count, 1);
  const [trade] = tradeOffers([book], [{ ...offer, id: book.id, price: { ...neutral, demand: 100 } }]);
  assert.equal(trade!.inputs[0]!.count, 1);
  assert.deepEqual(parsed("farmer/1/test", { wants: paper, gives: emerald }).trade, { maxUses: 4, priceMultiplier: 0 });
  for (const field of [{ max_uses: {} }, { reputation_discount: {} }, { wants: { ...paper, count: {} } }]) {
    assert.ok("skipped" in parseTrade("farmer/1/test", { ...data, ...field }));
  }
});

test("unknown, wandering, duplicate and unpriced offers cannot supply a workshop", () => {
  const visitor = parsed("wandering_trader/water_bottle_emerald", {
    wants: { id: "minecraft:potion", components: { "minecraft:potion_contents": { potion: "minecraft:water" } } },
    gives: emerald, max_uses: 2, reputation_discount: 0.05,
  });
  assert.throws(() => tradeOffers([visitor], [{ ...offer, id: visitor.id }]), /Wandering/);
  assert.throws(() => priced({ id: "trade:unknown" }), /known villager/);
  assert.throws(() => tradeOffers([base], [offer, offer]), /combine/);
  assert.throws(() => priced({ price: undefined }), /price/);
  assert.throws(() => priced({ price: { ...neutral, demand: NaN } }), /demand/);
  assert.throws(() => priced({ price: { ...neutral, reputation: 1.5 } }), /reputation/);
  assert.throws(() => priced({ price: { ...neutral, heroLevel: -1 } }), /heroLevel/);
  for (const count of [0, -1, 0.5, Infinity]) assert.throws(() => priced({ count }), /count/);
  for (const restocksPerDay of [NaN, -1, 2.01]) assert.throws(() => priced({ restocksPerDay }), /restocksPerDay/);
  assert.throws(() => priced({ ticksPerSecond: 0 }), /ticksPerSecond/);
  assert.throws(() => priced({ usesPerRestock: 17 }), /usesPerRestock/);
});

test("the workshop charges player time as well as stock and ignores base trades", () => {
  const market = { channel: "test", source: "test", asOf: new Date(0) };
  const quotes = new Map<string, Quote>([
    [paper.id, { ...market, item: paper.id, buyPrice: 1 }],
    [emerald.id, { ...market, item: emerald.id, sellPrice: 30 }],
  ]);
  function plan(playerMinutes: number) {
    const workshop = { stations: {}, handSeconds: { trading: 2 }, playerMinutes };
    const steps = processingSteps([], [base, priced({ usesPerRestock: 8 })], [], quotes, workshop);
    assert.equal(steps.length, playerMinutes ? 1 : 0);
    return optimizePlan({
      accounts: 1, quotes, processes: new Map(steps.map(p => [p.id, p])),
      sites: new Map([["hall", { id: "hall", name: "hall", kind: "afk", needsAccount: true, processingSeconds: workshopSeconds(workshop) }]]),
    }, { maxCountPerProcess: 1 }).objective;
  }
  assert.equal(plan(0), 0);
  assert.equal(plan(1), 30 * 6);
  assert.equal(plan(2), 48 * 6);
});

test("the 26.3 JAR exposes fixed villager stock separately from random visitors", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, () => {
  const { conversions } = loadGameData(process.env.REDSTACK_GAME_JAR!);
  const trades = conversions.filter(c => c.kind === "trading");
  assert.equal(trades.filter(c => c.trade).length, 252);
  assert.equal(trades.filter(c => !c.trade && c.id.startsWith("trade:wandering_trader/")).length, 98);
  assert.deepEqual(trades.find(c => c.id === offer.id), base);
  const [paperTrade] = tradeOffers(conversions, [{ ...offer, price: { ...neutral, demand: 16 } }]);
  assert.equal(paperTrade!.inputs[0]!.count, 43);
  assert.equal(paperTrade!.maxRunsPerHour, 96);
});
