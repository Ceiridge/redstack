import assert from "node:assert/strict";
import { it } from "node:test";
import { type Process, type Quote, conversionMargins } from "@redstack/economy";
import { gameDataFromFiles } from "@redstack/recipes";
import { pricedInputs, siteMarket } from "./economy-command.js";
import { bidTest, searchSite } from "./find-command.js";
import { fillBook, manualLots, playerLots, scanBatches } from "./order-batches.js";

const mc = (id: string) => `minecraft:${id}`;
const game = gameDataFromFiles("26.3", new Map([
  ["data/minecraft/recipe/pumpkin_seeds.json", JSON.stringify({
    type: "minecraft:crafting_shapeless", ingredients: [mc("pumpkin")], result: { id: mc("pumpkin_seeds"), count: 4 },
  })],
  ["data/minecraft/recipe/iron_ingot_from_iron_block.json", JSON.stringify({
    type: "minecraft:crafting_shapeless", ingredients: [mc("iron_block")], result: { id: mc("iron_ingot"), count: 9 },
  })],
  ["data/minecraft/recipe/shears.json", JSON.stringify({
    type: "minecraft:crafting_shaped", key: { X: mc("iron_ingot") }, pattern: [" X", "X "], result: { id: mc("shears") },
  })],
]));
const q = (id: string, values: Partial<Quote> = {}): Quote => ({
  item: mc(id), source: "test", asOf: new Date(0), channel: "shop", ...values,
});
const market = (...quotes: Quote[]) => new Map(quotes.map(v => [v.item, v]));
const limits = { hours: 1, uptime: 1, share: 1, modules: 1, units: 0, recovery: 1, limit: 5, stacks: undefined, capital: undefined };
const keep = (p: Process) => p;
const workshop = { stations: { crafting: 2 } };

it("prices Fortune packs against finite orders and keeps stocked throughput separate from supply", () => {
  const ore = mc("diamond_ore"), gem = mc("diamond"), block = mc("diamond_block");
  const data = { ...game, conversions: [
    { id: "mine", kind: "mining", automatic: false, inputs: [{ options: [ore], count: 1 }], outputs: { [gem]: 2.2 },
      player: { actions: ["place", "break"], ticks: 20, basis: "estimate" as const } },
    { id: "pack", kind: "crafting", automatic: true, inputs: [{ options: [gem], count: 9 }], outputs: { [block]: 1 } },
  ] };
  const quotes = market(q("diamond_ore", { buyPrice: 10, maxBuyPerHour: 5 }), q("diamond", { sellPrice: 6 }),
    q("diamond_block", { sellPrice: 1 }));
  const lots = playerLots(data, limits, quotes, new Map([[block, [{ price: 90, count: 3 }]]]));
  const packed = lots.find(x => x.product === block)!;
  assert.equal(packed.stocked.runs, 13);
  assert.equal(packed.stocked.profit, 140);
  assert.equal(packed.available?.profit, 40);
  assert.equal(packed.stocked.shopOnly, -127);
  const direct = lots.find(x => x.product === gem)!;
  assert.equal(direct.stocked.seconds, 3600);
  assert.equal(direct.available?.profit, 16);
  assert.equal(playerLots(data, { ...limits, capital: 50 }, quotes)[0]?.stocked.runs, 5);
});

it("screens more than 300 routes without losing the last profitable chain or claiming certification", () => {
  const variants = Array.from({ length: 350 }, (_, i) => ({
    ...game.conversions.find(c => c.id === mc("iron_ingot_from_iron_block"))!, id: `variant:${i}`,
    inputs: [{ options: [mc("iron_block")], count: 1 }], outputs: { [mc("iron_ingot")]: i === 349 ? 9 : 1 },
  }));
  const data = { ...game, conversions: [...variants, game.conversions.find(c => c.id === mc("shears"))!] };
  const result = searchSite(data, [], market(q("iron_block", { buyPrice: 200, maxBuyPerHour: 2 }),
    q("shears", { sellPrice: 100 })), workshop, limits, keep);
  assert.equal(result.screening[0]!.candidates, 351);
  assert.equal(result.combined.profitPerHour, 500);
  assert.equal(result.combined.optimal, false);
});

it("prefers a more expensive ingredient when the cheap one cannot fill the order", () => {
  const recipe = game.conversions.find(c => c.id === mc("pumpkin_seeds"))!;
  const data = { ...game, conversions: [{ ...recipe, inputs: [{ options: [mc("pumpkin"), mc("carved_pumpkin")], count: 1 }] }] };
  const result = scanBatches(data, workshop, limits, new Map([[mc("pumpkin_seeds"), [{ price: 10, count: 80 }]]]),
    market(q("pumpkin", { buyPrice: 1, maxBuyPerHour: 1 }), q("carved_pumpkin", { buyPrice: 10, maxBuyPerHour: 20 })), new Map(), keep);
  assert.equal(result.batches[0]!.profit, 600);
  assert.equal(result.batches[0]!.inputs[0]!.item, mc("carved_pumpkin"));
});

it("pools dyed boxes without reusing the buyer, spending unmeasured stock or ignoring two-way handling", () => {
  const data = { ...game, conversions: [{ id: "wash", kind: "washing", automatic: false, basis: "game-mechanic" as const,
    inputs: [{ options: ["blue", "green", "red"].map(c => mc(`${c}_shulker_box`)), count: 1 }], outputs: { [mc("shulker_box")]: 1 } }] };
  const quotes = market(q("red_shulker_box", { buyPrice: 1 }), q("blue_shulker_box", { buyPrice: 5, maxBuyPerHour: 9 }),
    q("green_shulker_box", { buyPrice: 2, maxBuyPerHour: 2 }));
  const scan = (capital: number, stacks: number) => manualLots(data, { ...limits, capital, stacks },
    new Map([[mc("shulker_box"), [{ price: 10, count: 5 }, { price: 4, count: 80 }]]]), quotes)[0]!;
  assert.equal(scan(100, 100).profit, 31);
  assert.equal(scan(100, 100).withoutTopTier, 1);
  assert.equal(scan(10, 100).sold, 3);
  assert.equal(scan(100, 5).sold, 2);
});

it("re-optimizes order thresholds when a smaller site wins before the full-size one", () => {
  const farm = (id: string, units: number, cash: number, cost: number): Process => ({
    id, name: id, site: { needsPlayerNearby: true }, inputsPerHour: { [mc("coal")]: cost },
    outputsPerHour: { [mc("paper")]: units, [mc("kelp")]: cash },
  });
  const farms = [farm("other", 0, 100, 0), farm("small", 10, 50, 0), farm("large", 70, 0, 70)];
  const prices = market(q("paper", { sellPrice: 21, bulkPrice: 1, maxSellPerHour: 50 }),
    q("kelp", { sellPrice: 1 }), q("coal", { buyPrice: 1 }));
  const study = searchSite(game, farms, prices, workshop, limits, keep, undefined, "all");
  assert.equal(study.combined.profitPerHour, 1000);
  const r = study.thresholds![0]!.combined;
  assert.equal(r.status, "gain");
  assert.equal(r.fallback.value, 100);
  assert.equal(r.priceToTie.value, 3);
  assert.equal(r.salesPerHourToTie.value, 2);
  assert.equal(r.priceToTie.parts[0]!.id, "large");
  assert.equal(r.salesPerHourToTie.parts[0]!.id, "small");
  assert.ok(r.priceToTie.certified && r.salesPerHourToTie.certified);
  assert.ok(Math.abs(r.orderHours! - 0.1) < 1e-8);
});

it("includes construction, time, volume and unsold handling in the order crossover", () => {
  const p = { id: "paper", name: "paper", site: { needsPlayerNearby: true }, inputsPerHour: {}, outputsPerHour: { [mc("paper")]: 64 } };
  const alt = { ...p, id: "other", outputsPerHour: { [mc("kelp")]: 64 } };
  const project = { size: (f: Process) => ({ area: 1, volume: f.id === p.id ? 200 : 100,
    blocks: f.id === p.id ? 50 : 10, basis: "test" }), maxModules: 1,
    prefs: { lifetime: 10, blocksPerHour: 10, costPerBlock: 2, volumeScale: 100, stackScale: 1 } };
  const study = (price: number) => searchSite(game, [p, alt], market(q("paper", { sellPrice: price, maxSellPerHour: 32 }),
    q("kelp", { sellPrice: 1 })), workshop, limits, keep, project, new Set([mc("paper")])).thresholds![0]!;
  const { combined, recommended } = study(10);
  assert.equal(combined.priceToTie!.value, 2);
  const score = (9 * 64 - 20) / (10 + 9 * 2);
  const needed = (score * (10 + 5 * 3) + 100) / 5;
  assert.ok(Math.abs(recommended!.priceToTie!.value - needed / 32) < 1e-8);
  assert.ok(Math.abs(recommended!.salesPerHourToTie!.value - needed / 10) < 1e-8);
  assert.ok(Math.abs(recommended!.hoursFromNow! - (5 + 5 * needed / 320)) < 1e-8);
  const weaker = study(3).recommended!;
  assert.equal(weaker.status, "no-gain");
  assert.ok(Math.abs(weaker.priceToTie!.value - needed / 32) < 1e-8);
  assert.ok(Math.abs(weaker.salesPerHourToTie!.value - needed / 3) < 1e-8);
  const low = study(1).recommended!;
  assert.equal(low.volumeAloneInsufficient, true);
  assert.equal(low.salesPerHourToTie, undefined);
});

it("compares one standalone build with a working site and a processing chain under the same budgets", () => {
  const field = { id: "field", name: "field", site: { needsPlayerNearby: true },
    inputsPerHour: {}, outputsPerHour: { [mc("pumpkin")]: 100 } };
  const other = { ...field, id: "other", inputsPerHour: { [mc("coal")]: 10 }, outputsPerHour: { [mc("paper")]: 80 } };
  const prices = market(q("pumpkin", { sellPrice: 1 }), q("pumpkin_seeds", { sellPrice: 1 }),
    q("coal", { buyPrice: 1 }), q("paper", { sellPrice: 1 }));
  const study = (capital: number) => searchSite(game, [field, other], prices, workshop, { ...limits, capital, modules: 2 },
    keep, { size: p => ({ blocks: p.id === "field" ? 9 : 1, volume: 1, area: 1, basis: "test" }),
      prefs: { lifetime: 1, blocksPerHour: 10, costPerBlock: 0, volumeScale: 100, stackScale: 100 } });
  const r = study(10);
  assert.equal(r.standalone[0]!.profitPerHour, 100);
  assert.equal(r.standaloneBuild, "other");
  assert.deepEqual(r.standaloneTimeline!.map(p => p.id), ["other", "field"]);
  assert.ok(Math.abs(r.standaloneTimeline![1]!.fromHours - 83 / 30) < 1e-8);
  assert.ok(r.combined.profitPerHour > 400);
  assert.equal(study(9).standaloneBuild, "field");
});

it("uses an explicit buyer only up to the assumed flow and keeps the shop for the rest", () => {
  const original = market(q("totem_of_undying", { sellPrice: 750 }));
  const prices = siteMarket(original, 0.1, undefined, "totem_of_undying=18500@100");
  const farm = { id: "raid-farm", name: "raid", site: { needsPlayerNearby: true }, inputsPerHour: {},
    outputsPerHour: { [mc("totem_of_undying")]: 110 } };
  const project = { size: () => ({ area: 100, volume: 1000, blocks: 800, basis: "fixture" }),
    prefs: { lifetime: 10, blocksPerHour: 800, volumeScale: 10000, stackScale: 1000, costPerBlock: 1000 } };
  const study = searchSite(game, [farm], prices, workshop, { ...limits, modules: 5 }, keep, project);
  assert.equal(study.combined.profitPerHour, 1857500);
  const risk = study.recommended!.orderRisk!;
  assert.equal(risk.fallbackPerHour, 82500);
  assert.equal(risk.windowProfitWithoutOrders, -57500);
  assert.equal(risk.hoursToRecoverBuildCost, 57500 / 1775000);
  assert.equal(original.get(mc("totem_of_undying"))!.sellPrice, 750);
  assert.throws(() => siteMarket(original, 1, undefined, "totem_of_undying=10@100"), /bulk/);
  assert.throws(() => siteMarket(original, 1, undefined, "totem_of_undying=18500@0"), /sale/);
});

it("uses the sustained seller floor for craft margins but honors observed fills", () => {
  for (const observed of [false, true]) {
    const m = pricedInputs(new Map([
      [mc("pumpkin"), { buy: 82.62, buyPerHour: 10, buyObserved: observed }],
      [mc("pumpkin_seeds"), { sell: [{ price: 24, channel: "shop" }, { price: 200, channel: "orders", perHour: 0 }] }],
    ]), game);
    const [craft] = conversionMargins(game.conversions, [], m, "bulk");
    assert.equal(craft!.inputCost, observed ? 82.62 : 96);
  }
});

it("tests low bids only where measured supply exists and keeps the original caps", () => {
  const base = market(q("pumpkin", { buyPrice: 96, maxBuyPerHour: 31 }), q("pumpkin_seeds", { sellPrice: 24 }), q("iron_ingot"));
  const variant = bidTest(base, new Map([[mc("pumpkin"), { buy: 82.62 }], [mc("iron_ingot"), { buy: 50 }]]));
  assert.equal(variant.discounts.length, 1);
  assert.equal(variant.market.get(mc("iron_ingot"))!.buyPrice, undefined);
  assert.equal(base.get(mc("pumpkin"))!.buyPrice, 96);
  const plan = searchSite(game, [], variant.market, workshop, limits, keep).combined;
  assert.equal(plan.purchases[mc("pumpkin")], 31);
  assert.ok(Math.abs(plan.profitPerHour - 31 * 13.38) < 1e-6);
});

it("keeps taxed what-if purchases apart from measured supply and shares the market across modules", () => {
  const quotes = market(q("kelp"), q("coal_block"), q("dried_kelp_block", { sellPrice: 750 }),
    q("paper", { sellPrice: 430, maxSellPerHour: 5292 }));
  const base = siteMarket(quotes, 0.5);
  const scenario = siteMarket(quotes, 0.5, "kelp=47@57600,coal_block=925@720");
  assert.equal(base.get(mc("kelp"))!.buyPrice, undefined);
  assert.equal(scenario.get(mc("coal_block"))!.buyPrice, 943.5);
  assert.throws(() => siteMarket(quotes, 1, "kelp=47@1,kelp=47@2"), /once/);
  assert.throws(() => siteMarket(quotes, 1, "coal=47@2"), /market sheet/);
  const smoker = { id: "smoker", name: "smoker", site: { needsPlayerNearby: true },
    inputsPerHour: { [mc("kelp")]: 57600, [mc("coal_block")]: 720 }, outputsPerHour: { [mc("dried_kelp_block")]: 6400 } };
  const paper = { ...smoker, id: "paper", inputsPerHour: {}, outputsPerHour: { [mc("paper")]: 2646 } };
  const search = (quotes: Map<string, Quote>, options = {}) => searchSite(game, [smoker, paper], quotes, workshop,
    { ...limits, modules: 3, hours: 5, ...options }, keep).combined;
  assert.equal(search(base).profitPerHour, 1137780);
  const joint = search(scenario);
  assert.equal(joint.profitPerHour, 2497116);
  assert.equal(joint.capital, 17203320);
  assert.equal(joint.stacksPerHour, (57600 + 720 + 6400 + 2646) / 64);
  assert.equal(search(scenario, { capital: 17203319 }).profitPerHour, 1137780);
  assert.equal(search(scenario, { stacks: 100 }).profitPerHour, 1137780);
  assert.equal(search(scenario, { modules: 1, uptime: 0.5 }).profitPerHour, 679668);
});

it("limits the whole workshop by input cash and handling including nonstackable output", () => {
  const prices = market(q("iron_ingot", { buyPrice: 1530, maxBuyPerHour: 684 }), q("shears", { sellPrice: 10200 }));
  const find = (options = {}) => searchSite(game, [], prices, workshop, { ...limits, ...options }, keep).workshopOnly;
  assert.equal(find().profitPerHour, 2441880);
  assert.equal(find({ hours: 2, capital: 6120 }).profitPerHour, 7140);
  assert.equal(find({ stacks: 33 }).profitPerHour, 32 * 7140);
});

it("counts a tiny high bid once and values surplus only at the shop", () => {
  const tiers = [{ count: 1, price: 100 }, { count: 4, price: 9 }, { count: 100, price: 1 }];
  assert.equal(fillBook(tiers, 10, 4).revenue, 156);
  assert.equal(fillBook(tiers.slice(0, 2), 10, 0).sold, 5);
  const result = scanBatches(game, workshop, limits, new Map([[mc("pumpkin_seeds"), tiers]]),
    market(q("pumpkin", { buyPrice: 30, maxBuyPerHour: 50 }), q("pumpkin_seeds", { sellPrice: 4 })), new Map(), keep);
  assert.equal(result.batches[0]!.profit, 97);
  assert.equal(result.batches[0]!.withoutTopTier, 6);
  assert.equal(result.batches[0]!.made, 4);
});

it("rounds intermediate crafts up, respects fixed setups and separates bids without a supply rate", () => {
  const scan = (lanes: number, measured: boolean) => scanBatches(game, { stations: { crafting: lanes } }, limits,
    new Map([[mc("shears"), [{ count: 5, price: 100 }]]]),
    market(q("iron_block", measured ? { buyPrice: 150, maxBuyPerHour: 2 } : {})),
    new Map([[mc("iron_block"), { buy: 150 }]]), keep);
  assert.deepEqual(scan(1, true).batches, []);
  const report = scan(2, false);
  assert.deepEqual(report.batches, []);
  // Four shears use one block. The fifth needs a second block and loses 50.
  assert.equal(report.leads[0]!.profit, 250);
  assert.deepEqual(scan(2, true).batches[0]!.jobs.map(j => j.runs), [1, 4]);
});
