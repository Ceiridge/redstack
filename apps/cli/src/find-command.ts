import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type ItemMarket, type Process, type Quote, type Workshop, farmChain, optimizePlan, processingSteps, sizeWorkshop, workshopSeconds } from "@redstack/economy";
import { assumedOrders, loadCaptures, loadMarketSheet, marketFromRows, orderBook, readCaptures } from "@redstack/market-donut";
import { type GameData, FUELS, farmSources, findGameJar, loadGameData } from "@redstack/recipes";
import { buildFigures } from "./compare-command.js";
import { availableScrap, hypothesis, logistics, marketBalance } from "./discover-command.js";
import { DEFAULT_SHEET, hourlyQuotes, pricedInputs } from "./economy-command.js";
import type { Options } from "./help.js";
import { machineCalibration } from "./machine-calibration.js";
import { checkedFarm, jobs, processors } from "./profit-command.js";
import { scanBatches, stacksPerItem } from "./order-batches.js";

type Market = ReadonlyMap<string, Quote>;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (s: string) => s.replace(/^minecraft:/, "");

function limits(o: Options) {
  function number(key: keyof Options, fallback: number, max: number, whole = false) {
    const n = Number(o[key] ?? fallback);
    if (!(n > 0 && n <= max) || whole && !Number.isSafeInteger(n)) throw new Error(`Use a positive ${whole ? "integer" : "value"} up to ${max} for --${key}.`);
    return n;
  }
  if (o.recovery !== undefined && o.units === undefined) throw new Error("Specify --units for a harvest study with --recovery.");
  return {
    hours: number("hours", 1, 10000), uptime: number("uptime", 1, 1), share: number("share", 1, 1),
    modules: number("modules", 1, 100, true), units: o.units === undefined ? 0 : number("units", 1, 1e6, true),
    recovery: number("recovery", 1, 1), capital: o.capital === undefined ? undefined : number("capital", 1, 1e15),
    stacks: o.stacks === undefined ? undefined : number("stacks", 1, 1e9),
    limit: number("limit", 5, 1e4, true),
  };
}

type Limits = ReturnType<typeof limits>;

const budgets = (l: Limits) => ({
  purchaseBudgetPerHour: l.capital === undefined ? undefined : l.capital / l.hours,
  handling: l.stacks === undefined ? undefined : { limit: l.stacks, perItem: stacksPerItem },
});

export function siteMarket(quotes: Market, share: number, assume?: string) {
  const market = new Map<string, Quote>();
  const cap = (rate?: number) => rate === undefined ? undefined : rate * share;
  for (const [i, q] of quotes) market.set(i, { ...q, maxBuyPerHour: cap(q.maxBuyPerHour), maxSellPerHour: cap(q.maxSellPerHour) });
  if (assume !== undefined) for (const [i, order] of assumedOrders(assume)) {
    const q = market.get(i);
    if (!q) throw new Error(`Add ${i} to the market sheet first.`);
    market.set(i, { ...q, ...order });
  }
  return market;
}

/** A measured flow is market-wide. An own order below the seller floor
 * needs a separate fill test, even when the market carries enough units. */
export function bidTest(base: Market, bids: ReadonlyMap<string, ItemMarket>) {
  const market = new Map(base);
  const discounts = [];
  for (const [item, q] of base) {
    const price = bids.get(item)?.buy;
    if (price === undefined || q.buyPrice === undefined || !q.maxBuyPerHour || price >= q.buyPrice) continue;
    discounts.push({ item, floor: q.buyPrice, taxedBid: price, maxBuyPerHour: q.maxBuyPerHour });
    market.set(item, { ...q, buyPrice: price });
  }
  return { market, discounts };
}

function active(p: Process, uptime: number): Process {
  if (p.recipe) return { ...p, recipe: { ...p.recipe, seconds: p.recipe.seconds / uptime } };
  const scale = (rates: Process["inputsPerHour"]) => Object.fromEntries(Object.entries(rates).map(([i, n]) => [i, n * uptime]));
  return { ...p, inputsPerHour: scale(p.inputsPerHour), outputsPerHour: scale(p.outputsPerHour) };
}

// An operator cannot carve or fight at several machines at once.
const operator = (p: Process) => /^(pumpkin-carving-|raid-farm)/.test(p.id) ? 1 : 0;

/** Match all balances at one account. Isolated comparisons exclude unrelated
 * trades; only the combined site may share a feed or sell a side product. */
export function searchSite(game: GameData, farms: Process[], quotes: Market, workshop: Workshop, l: Limits,
  calibrate: (p: Process) => Process) {
  const site = { id: "base", name: "Base", kind: "afk" as const, needsAccount: true,
    processingSeconds: workshopSeconds(workshop), machineLimits: workshop.stations };
  const sites = new Map([[site.id, site]]);
  const expand = (sources: Process[]) => processingSteps(sources, availableScrap(game.conversions, sources, quotes), FUELS, quotes, workshop)
    .map(p => active(calibrate(p), l.uptime));
  const built = farms.map(p => active(p, l.uptime));
  const steps = expand(built);
  const run = (processes: Map<string, Process>, market: Market, max: number) => {
    const plan = optimizePlan({ accounts: 1, processes, quotes: market, sites }, {
      maxCountPerProcess: max, maxFarms: max, ...budgets(l),
      resources: [{ name: "operating position", usage: operator, limit: 1 }],
    });
    const e = plan.evaluation;
    const modules = plan.plan.entries.filter(x => !processes.get(x.processId)!.recipe);
    const balance = marketBalance(e.netItemsPerHour, e.unsoldPerHour, market);
    return {
      optimal: plan.optimal, modules, jobs: jobs(plan, processes, game), machines: sizeWorkshop([...processes.values()], plan.plan, sites),
      profitPerHour: e.profitPerHour, revenuePerHour: e.revenuePerHour, purchaseCostPerHour: e.purchaseCostPerHour,
      profit: e.profitPerHour * l.hours, capital: e.purchaseCostPerHour * l.hours,
      stacksPerHour: balance.reduce((n, b) => n + (b.buy + b.premium + b.bulk + b.unsold) * stacksPerItem(b.item), 0),
      balance: balance.map(b => ({ ...b, breakEvenBuyPrice: b.buy ? b.buyPrice! + e.profitPerHour / b.buy : undefined })),
      ...logistics(e.netItemsPerHour, l.hours),
    };
  };
  const joint = (pool: Process[]) => run(new Map(pool.map(p => [p.id, p])), quotes, l.modules);
  const isolated = (p: Process, pool: Process[], max: number) => {
    const chain = farmChain(p, pool, quotes);
    const result = run(chain.processes, chain.quotes, max);
    return { id: p.id, ...result, missing: Object.entries(p.inputsPerHour).filter(([item, n]) =>
      (quotes.get(item)?.maxBuyPerHour ?? 0) < n && ![...chain.processes.values()].some(job => job.outputsPerHour[item])) };
  };
  const ranked = (a: { profit: number }, b: { profit: number }) => b.profit - a.profit;
  const designs = built.map(p => isolated(p, steps, l.modules)).sort(ranked);
  const harvests = l.units ? farmSources(game).filter(s => s.playerActionsPerHour === 0).map(s => {
    const p = active(hypothesis(s, l.recovery), l.uptime);
    return { unit: s.unit, evidence: s.evidence, ...isolated(p, expand([p]), l.units) };
  }).sort(ranked) : [];
  return { combined: joint([...built, ...steps]), workshopOnly: joint(expand([])), designs, harvests };
}

export async function findCommand(paths: string[], o: Options) {
  const l = limits(o);
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  const workshop = processors(o.stations ?? "auto");
  const calibration = machineCalibration(game, workshop);
  const source = o.market ?? DEFAULT_SHEET;
  const rows = loadMarketSheet(source);
  const raw = marketFromRows(rows);
  const bids = pricedInputs(raw, game);
  const quotes = hourlyQuotes(bids, source, true);
  const farms: Process[] = [];
  const layouts = [];
  for (const path of paths) {
    const { process, design } = await checkedFarm(path);
    if (farms.some(f => f.id === process.id)) throw new Error(`Duplicate design ${process.id}.`);
    farms.push(process);
    const { blocks, box, unattendedHours } = buildFigures(design);
    layouts.push({ id: process.id, blocks, box, outputHours: unattendedHours / l.uptime });
  }
  const base = siteMarket(quotes, l.share);
  const estimate = (market: Market) => searchSite(game, farms, market, workshop, l, calibration.apply);
  const baseline = estimate(base);
  const testBids = bidTest(base, raw);
  const atBid = testBids.discounts.length ? estimate(testBids.market) : undefined;
  const bidScenario = atBid && atBid.combined.profit > baseline.combined.profit + 1e-6 ?
    { discounts: testBids.discounts, ...atBid } : undefined;
  const market = o.assume === undefined ? base : siteMarket(quotes, l.share, o.assume);
  const scenario = market === base ? undefined : estimate(market);
  // Price missing supplies without changing the eligible market. Report the
  // quantities that would have to be observed for one complete assembly.
  const leads = farms.flatMap(farm => {
    const p = active(farm, l.uptime);
    const missing = Object.keys(p.inputsPerHour).filter(i => market.get(i)?.buyPrice === undefined);
    if (!missing.length || missing.some(i => bids.get(i)?.buy === undefined)) return [];
    const test = new Map(market);
    for (const i of missing) test.set(i, { ...market.get(i)!, buyPrice: bids.get(i)!.buy!, maxBuyPerHour: p.inputsPerHour[i] });
    const plan = optimizePlan({ accounts: 1, quotes: test, processes: new Map([[p.id, p]]),
      sites: new Map([["base", { id: "base", name: "Base", kind: "afk", needsAccount: true }]]) },
    { maxCountPerProcess: 1, ...budgets(l) });
    if (plan.objective <= 0) return [];
    const e = plan.evaluation;
    const gain = plan.objective - baseline.combined.profitPerHour;
    return [{ id: p.id, profitPerHour: plan.objective, missing, capital: e.purchaseCostPerHour * l.hours, gainVsBaseline: gain,
      balance: marketBalance(e.netItemsPerHour, e.unsoldPerHour, test).map(b => ({ ...b,
        maxPriceToTieBaseline: b.buy ? b.buyPrice! + gain / b.buy : undefined })) }];
  }).sort((a, b) => b.profitPerHour - a.profitPerHour);
  const book = o.capture ? orderBook(readCaptures(loadCaptures(o.capture)).prices) : undefined;
  const snapshot = book && { source: o.capture, from: book.from, to: book.to, items: book.tiers.size,
    ...scanBatches(game, workshop, l, book.tiers, market, bids, calibration.apply) };
  const report = { game: game.version, basis: "operating estimate", source, limits: l, workshop, layouts, baseline,
    assumptions: o.assume, scenario, bidScenario, leads, snapshot };
  const json = JSON.stringify(report, null, 2);
  if (o.out) {
    if (!o.out.endsWith(".json")) throw new Error("Write the search to a new .json file.");
    mkdirSync(dirname(o.out), { recursive: true });
    writeFileSync(o.out, `${json}\n`, { flag: "wx" });
  }
  if (o.json) return console.log(json);
  console.log(`One account, ${l.hours} h, uptime ${fmt(l.uptime * 100)}%, ${fmt(l.share * 100)}% of measured flow. Operating estimates before construction and service labor.`);
  console.log(`Up to ${l.modules} built modules plus ${JSON.stringify(workshop.stations)}. Combined layouts and storage need verification.`);
  const show = (name: string, r: typeof baseline) => {
    const p = r.combined;
    console.log(`\n${name}: ${fmt(p.profitPerHour)}/h (${fmt(p.profit)} total), inputs ${fmt(p.capital)}, handling ${fmt(p.stacksPerHour)} stacks/h.${p.optimal ? "" : " Search limit reached."}`);
    for (const x of p.modules) {
      const { outputHours } = report.layouts.find(a => a.id === x.processId)!;
      console.log(`  ${x.count} × ${x.processId}${outputHours < l.hours ? `: service output after ${fmt(outputHours)} h or expand storage` : ""}`);
    }
    for (const m of p.machines) console.log(`  ${m.machines} × ${m.station}: ${m.jobs.map(j => short(j.recipeId)).join(", ")}`);
    for (const x of p.balance) console.log(x.buy ? `  Buy ${fmt(x.buy)}/h ${short(x.item)} at ${fmt(x.buyPrice!)}` :
      `  Sell ${fmt(x.premium + x.bulk)}/h ${short(x.item)}, unsold ${fmt(x.unsold)}/h`);
    console.log(`  Workshop alone: ${fmt(r.workshopOnly.profitPerHour)}/h. Independent designs:`);
    for (const d of r.designs.filter(d => d.profit > 0).slice(0, l.limit)) console.log(`    ${d.modules[0]!.count} × ${d.id}: ${fmt(d.profitPerHour)}/h`);
    if (l.units) console.log(`  Separate growth projections, up to ${l.units} units, ${fmt(100 * l.recovery)}% recovery:`);
    for (const d of r.harvests.filter(d => d.profit > 0).slice(0, l.limit)) console.log(`    ${d.modules[0]!.count} × ${d.id}: ${fmt(d.profitPerHour)}/h`);
  };
  show("Measured market flows", baseline);
  if (scenario) show(`Assuming ${o.assume}`, scenario);
  if (bidScenario) show("What if own orders fill below the seller floor? Verify prices and rates first", bidScenario);
  if (leads.length) console.log("\nCheck supply first (one module, unmeasured rates):");
  for (const d of leads.slice(0, l.limit)) console.log(`  ${d.id}: ${fmt(d.profitPerHour)}/h if ${d.balance.filter(b => b.buy).map(b =>
    `${fmt(b.buy)}/h ${short(b.item)} at ${fmt(b.buyPrice!)}${d.gainVsBaseline > 0 ? ` (tie baseline at ${fmt(b.maxPriceToTieBaseline!)})` : ""}`).join(", ")}`);
  if (snapshot) {
    console.log(`\nOne-off crafting, orders seen ${snapshot.from} to ${snapshot.to}. Recheck open amounts. Alternatives, not hourly income.`);
    for (const [label, list] of [[scenario ? "With scenario input flow" : "With measured input flow", snapshot.batches], ["Unverified supply", snapshot.leads]] as const) {
      console.log(`${label}: ${list.length}`);
      for (const b of list.slice(0, l.limit)) console.log(`  ${b.sold} ${short(b.product)}: ${fmt(b.profit)} total; buy ${b.inputs.map(i => `${i.count} ${short(i.item)} at ${fmt(i.price)}`).join(", ")}; sell at ${fmt(b.revenue / b.sold)} avg; ${fmt(b.stacks)} stacks`);
    }
  }
}
