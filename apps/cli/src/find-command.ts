import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { groupCells, type MachineContract } from "@redstack/core";
import { type Footprint, type ItemMarket, type OptimizedPlan, type Preferences, type Process, type Quote, type Workshop,
  cashTimeline, farmChain, investment, optimizePlan, orderThresholds, processingSteps, recommend, sizeWorkshop, workshopSeconds } from "@redstack/economy";
import { MAKER_TAX, assumedOrders, assumedSales, loadCaptures, loadMarketSheet, marketFromRows, orderBook,
  orderScanPair, priceBandFlows, readCaptures } from "@redstack/market-donut";
import { type GameData, FUELS, farmSources, findGameJar, loadGameData, principles } from "@redstack/recipes";
import { buildFigures } from "./compare-command.js";
import { jobTarget } from "./craft-target.js";
import { availableScrap, hypothesis, logistics, marketBalance } from "./discover-command.js";
import { DEFAULT_SHEET, hourlyQuotes, pricedInputs, siteMarket } from "./economy-command.js";
import type { Options } from "./help.js";
import { machineCalibration } from "./machine-calibration.js";
import { checkedFarm, jobs, processors } from "./profit-command.js";
import { playerLots, scanBatches, stacksPerItem } from "./order-batches.js";
import { screenProcesses } from "./process-screen.js";

type Market = ReadonlyMap<string, Quote>;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (s: string) => s.replace(/^minecraft:/, "");

function limits(o: Options) {
  function number(key: keyof Options, fallback: number, max: number, whole = false) {
    const n = Number(o[key] ?? fallback);
    if (!(n > 0 && n <= max) || whole && !Number.isSafeInteger(n)) throw new Error(`Use a positive ${whole ? "integer" : "value"} up to ${max} for --${key}.`);
    return n;
  }
  if (o.recovery !== undefined && o.units === undefined && !o.ideas) throw new Error("Specify --units or --ideas for a harvest study with --recovery.");
  return {
    hours: number("hours", 1, 10000), uptime: number("uptime", 1, 1), share: number("share", 1, 1),
    modules: number("modules", 1, 100, true), units: o.units === undefined ? 0 : number("units", 1, 1e6, true),
    recovery: number("recovery", o.ideas ? 0.9 : 1, 1), capital: o.capital === undefined ? undefined : number("capital", 1, 1e15),
    stacks: o.stacks === undefined ? undefined : number("stacks", 1, 1e9),
    limit: number("limit", 5, 1e4, true),
  };
}

type Limits = ReturnType<typeof limits>;

function preferences(o: Options): Preferences {
  const prefs = { lifetime: Number(o.lifetime ?? 24), blocksPerHour: Number(o["build-speed"] ?? 1200),
    costPerBlock: Number(o["block-cost"] ?? 0), volumeScale: Number(o["space-scale"] ?? 50000),
    stackScale: Number(o["stack-scale"] ?? 1000), minutesPerVisit: Number(o["visit-minutes"] ?? 0) };
  if (prefs.lifetime * prefs.blocksPerHour > 1e8) throw new Error("Choose a lifetime and speed below 100 million placements.");
  return prefs;
}

function footprint(game: GameData, calibration: ReturnType<typeof machineCalibration> | undefined, layouts: Map<string, Footprint>) {
  return (p: Process): Footprint => {
    const known = layouts.get(p.id);
    if (known) return known;
    const target = jobTarget(game, p);
    if (target && calibration) {
      const { blocks, box: [x, y, z], unattendedHours } = calibration.inspect(target);
      return { blocks, volume: x * y * z, area: x * z, basis: target, visitsPerHour: 1 / unattendedHours };
    }
    // Reserve room for the bank and feeds, even when there is no generated machine.
    if (p.recipe && ["smoking", "blasting", "smelting"].includes(p.recipe.station)) {
      return { blocks: 23, volume: 59, area: 5, basis: "estimate: compact 80-smoker bank per lane, rounded up" };
    }
    if (p.recipe) return { blocks: 40, volume: 125, area: 25, basis: "estimate: generic 5x5x5 cell" };
    throw new Error(`Missing build size for ${p.id}.`);
  };
}

const budgets = (l: Limits) => ({
  purchaseBudgetPerHour: l.capital === undefined ? undefined : l.capital / l.hours,
  handling: l.stacks === undefined ? undefined : { limit: l.stacks, perItem: stacksPerItem },
});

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

// Older farms and raid projections have no operator endpoint.
const staffed = (p: Process): Process => /^(pumpkin-carving-|raid-farm|raid:)/.test(p.id)
  ? { ...p, site: { ...p.site, occupiesPlayer: true } } : p;

/** Match all balances at one account. Isolated comparisons exclude unrelated
 * trades; only the combined site may share a feed or sell a side product. */
export function searchSite(game: GameData, farms: Process[], quotes: Market, workshop: Workshop, l: Limits,
  calibrate: (p: Process) => Process, project?: { size: (p: Process) => Footprint; prefs: Preferences; maxModules?: number },
  switches?: "all" | ReadonlySet<string>) {
  const site = { id: "base", name: "Base", kind: "afk" as const, needsAccount: true,
    processingSeconds: workshopSeconds(workshop), machineLimits: workshop.stations };
  const sites = new Map([[site.id, site]]);
  const screening: { sources: string[]; candidates: number; selected: number }[] = [];
  const expand = (sources: Process[]) => {
    const steps = processingSteps(sources, availableScrap(game.conversions, sources, quotes), FUELS, quotes, workshop, {}, all => {
      const chosen = screenProcesses(all, sources, quotes);
      if (chosen.length < all.length) screening.push({ sources: sources.map(s => s.id), candidates: all.length, selected: chosen.length });
      return chosen;
    });
    return steps.map(p => active(calibrate(p), l.uptime));
  };
  const built = farms.map(p => active(staffed(p), l.uptime));
  const steps = expand(built);
  const screened = screening.length > 0;
  const resources: { name: string; usage: (p: Process) => number; limit: number }[] = [];
  // Another farm can divert the entire raid. Treat the village as an
  // exclusive site until a combined build passes a spawn-surface check.
  const raid = (p: Process) => /^(raid-farm|raid:)/.test(p.id);
  if (built.some(raid)) {
    const limit = project ? Math.max(l.modules, Math.ceil(project.prefs.lifetime * project.prefs.blocksPerHour /
      Math.min(...built.map(p => project.size(p).blocks)))) : l.modules;
    const ids = new Set(built.map(f => f.id));
    resources.push({ name: "raid spawn clearance", usage: p => !ids.has(p.id) ? 0 : raid(p) ? limit : 1, limit });
  }
  const summarize = (plan: OptimizedPlan, processes: Map<string, Process>, market: Market) => {
    const e = plan.evaluation;
    const modules = plan.plan.entries.filter(x => !processes.get(x.processId)!.recipe);
    const balance = marketBalance(e.netItemsPerHour, e.unsoldPerHour, market);
    const stacksPerHour = balance.reduce((n, b) => n + (b.buy + b.premium + b.bulk + b.unsold) * stacksPerItem(b.item), 0);
    const build = project && modules.every(x => farms.some(p => p.id === x.processId)) ?
      investment({ accounts: 1, processes, quotes: market, sites }, plan.plan, project.size, project.prefs, e.profitPerHour, stacksPerHour) : undefined;
    // Keep the installed machines and input prices fixed. If the orders
    // disappear, only the bulk buyer takes the remaining production.
    const premiumPerHour = balance.reduce((sum, b) => sum + (b.maxSellPerHour === undefined ? 0 :
      b.premium * ((b.sellPrice ?? 0) - (b.bulkPrice ?? 0))), 0);
    const fallbackPerHour = e.profitPerHour - premiumPerHour;
    const orderRisk = build && premiumPerHour > 0 ? {
      premiumPerHour, fallbackPerHour,
      windowProfitWithoutOrders: build.runningHours * fallbackPerHour - build.buildCost,
      hoursToRecoverBuildCost: Math.max(0, (build.buildCost - build.runningHours * fallbackPerHour) / premiumPerHour),
    } : undefined;
    return {
      optimal: plan.optimal, modules, jobs: jobs(plan, processes, game), machines: sizeWorkshop([...processes.values()], plan.plan, sites),
      profitPerHour: e.profitPerHour, revenuePerHour: e.revenuePerHour, purchaseCostPerHour: e.purchaseCostPerHour,
      profit: e.profitPerHour * l.hours, capital: e.purchaseCostPerHour * l.hours,
      stacksPerHour, build, orderRisk,
      balance: balance.map(b => ({ ...b, breakEvenBuyPrice: b.buy ? b.buyPrice! + e.profitPerHour / b.buy : undefined })),
      ...logistics(e.netItemsPerHour, l.hours),
    };
  };
  const portfolio = new Map([...built, ...steps].map(p => [p.id, p]));
  const seeds: OptimizedPlan["plan"][] = [];
  const run = (processes: Map<string, Process>, market: Market, max: number, seed = false, screened = false) => {
    const plan = optimizePlan({ accounts: 1, processes, quotes: market, sites }, {
      maxCountPerProcess: max, maxFarms: max, ...budgets(l), resources, maxNodes: screened ? 400 : undefined,
      // Avoid idle trades at the seller floor. Keep the unadjusted cash result.
      handling: { limit: l.stacks, perItem: stacksPerItem, price: 1e-6 },
    });
    // Keep feasible alternatives even when the highest-margin portfolio
    // takes longer than the entire opportunity to build. Isolated chains
    // use restricted quotes; recommend rechecks them at the actual prices.
    if (project && seed && plan.plan.entries.length) seeds.push(plan.plan);
    return summarize(screened ? { ...plan, optimal: false } : plan, processes, market);
  };
  const isolated = (p: Process, pool: Process[], max: number, seed = false) => {
    const chain = farmChain(p, pool, quotes);
    const result = run(chain.processes, chain.quotes, max, seed, screening.some(s => s.sources.includes(p.id)));
    return { id: p.id, ...result, missing: Object.entries(p.inputsPerHour).filter(([item, n]) =>
      (quotes.get(item)?.maxBuyPerHour ?? 0) < n && ![...chain.processes.values()].some(job => job.outputsPerHour[item])) };
  };
  const ranked = (a: { profit: number }, b: { profit: number }) => b.profit - a.profit;
  // A separate reference needs neither co-location nor extra processors.
  // Evaluate one copy even when the portfolio allows more.
  const standalone = built.map(p => ({ id: p.id, ...run(new Map([[p.id, p]]), quotes, 1, true) }))
    .filter(p => p.profit > 0).sort(ranked);
  const standaloneBuild = standalone.filter(p => p.build && p.build.score > 0)
    .sort((a, b) => b.build!.score - a.build!.score)[0];
  const designs = built.map(p => isolated(p, steps, l.modules, true)).sort(ranked);
  const harvests = l.units ? farmSources(game).filter(s => s.playerActionsPerHour === 0).map(s => {
    const p = active(hypothesis(s, l.recovery), l.uptime);
    return { unit: s.unit, evidence: s.evidence, ...isolated(p, expand([p]), l.units) };
  }).sort(ranked) : [];
  const fromScratch = (market: Market) => {
    if (!project) return;
    const { size, prefs, maxModules } = project;
    const { best, certified, iterations } = recommend({ accounts: 1, processes: portfolio, quotes: market, sites }, {
      maxCountPerProcess: 1, maxFarms: maxModules,
      maxCount: id => Math.max(0, Math.floor(prefs.lifetime * prefs.blocksPerHour / size(portfolio.get(id)!).blocks)),
      resources, purchaseBudgetPerHour: budgets(l).purchaseBudgetPerHour, maxNodes: 400,
    }, size, prefs, { limit: l.stacks, perItem: stacksPerItem }, seeds);
    return { ...summarize(best, portfolio, market), optimal: certified && !screened, iterations };
  };
  const combined = run(portfolio, quotes, l.modules, true, screened);
  const recommended = fromScratch(quotes);
  // Sale tiers change, but the same items remain eligible for processing.
  const thresholds = switches && [...quotes.values()].flatMap(q => {
    const item = q.item;
    if (q.maxSellPerHour === undefined || q.sellPrice === undefined || q.sellPrice <= (q.bulkPrice ?? 0)) return [];
    if (switches === "all" ? ![combined, recommended].some(p => p?.balance.some(b => b.item === item && b.premium))
      : !switches.has(item)) return [];
    const compare = (plan: typeof combined, construction: boolean) => {
      const point = (p: typeof combined) => {
        const row = p.balance.find(b => b.item === item);
        const parts = p.build?.parts.map(({ id, count }) => ({ id, count })) ??
          p.modules.map(({ processId: id, count }) => ({ id, count }));
        return { parts, optimal: p.optimal, output: row ? row.premium + row.bulk + row.unsold : 0,
          value: construction ? p.build!.score : p.profitPerHour, slope: construction ? p.build!.scorePerHourlyProfit : 1 };
      };
      const result = orderThresholds(q, point(plan), changed => {
        const market = new Map(quotes).set(item, changed);
        return point(construction ? fromScratch(market)! : run(portfolio, market, l.modules, false, screened));
      });
      const hours = construction ? plan.build!.runningHours : l.hours;
      const orderHours = result.fractionToTie === undefined ? undefined : result.fractionToTie * hours;
      return { ...result, orderHours, hoursFromNow: orderHours === undefined ? undefined :
        orderHours + (orderHours && construction ? plan.build!.buildHours : 0) };
    };
    return [{ item, price: q.sellPrice, volume: q.maxSellPerHour, bulk: q.bulkPrice,
      combined: compare(combined, false), recommended: recommended && compare(recommended, true) }];
  });
  const workshopOnly = built.length ? run(new Map(expand([]).map(p => [p.id, p])), quotes, l.modules, false,
    screening.some(s => !s.sources.length)) : combined;
  return { screening, combined, workshopOnly, designs, standalone, standaloneBuild: standaloneBuild?.id,
    standaloneTimeline: project && cashTimeline(standalone), harvests, recommended, thresholds };
}

export async function findCommand(paths: string[], o: Options) {
  const l = limits(o);
  if (o.previous && !o.capture) throw new Error("Supply --capture with --previous for a price-level comparison.");
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  const workshop = processors(o.stations ?? "auto");
  const calibration = machineCalibration(game, workshop);
  const source = o.market ?? DEFAULT_SHEET;
  const rows = loadMarketSheet(source);
  const raw = marketFromRows(rows);
  const bids = pricedInputs(raw, game);
  const quotes = hourlyQuotes(bids, source, true);
  const pages = o.capture && loadCaptures(o.capture);
  const pair = o.previous && pages ? orderScanPair(loadCaptures(o.previous), pages) : undefined;
  const book = pages ? orderBook(pair ? pair.b.prices : readCaptures(pages).prices) : undefined;
  const bands = pair && priceBandFlows(pair, new Map(rows.flatMap(r =>
    r.orderPrice === undefined ? [] : [[r.item, r.orderPrice] as const])));
  if (bands) for (const [item, q] of quotes) {
    const cap = bands.get(item)?.low ?? 0;
    if (q.maxSellPerHour === undefined && q.maxBuyPerHour === undefined) continue;
    quotes.set(item, { ...q,
      maxSellPerHour: q.maxSellPerHour === undefined ? undefined : Math.min(cap, q.maxSellPerHour),
      maxBuyPerHour: q.maxBuyPerHour === undefined ? undefined : Math.min(cap, q.maxBuyPerHour) });
  }
  const farms: Process[] = [];
  const ideas = o.ideas ? principles(game) : [];
  const layouts: (Footprint & { id: string; box?: readonly number[]; outputHours?: number; serviceHours?: number;
    serviceReason?: string; measuredPickup?: NonNullable<MachineContract["service"]>["measuredPickup"]; setupPlacements?: number })[] = [];
  for (const idea of ideas) {
    farms.push(hypothesis(idea.source, l.recovery));
    layouts.push({ id: idea.source.id, ...idea.size });
  }
  for (const path of paths.filter(Boolean)) {
    const { process, design } = await checkedFarm(path);
    if (farms.some(f => f.id === process.id)) throw new Error(`Duplicate design ${process.id}.`);
    farms.push(process);
    const { blocks, box, volume, unattendedHours, outputHours, serviceReason } = buildFigures(design);
    // Some builds need planting after the water has settled. Charge those
    // placements once even when they are absent from the schematic.
    const setupPlacements = [...design.instances.values()].some(i => i.template.groups?.has("setupPlacements"))
      ? groupCells(design, "setupPlacements").filter(p => !design.blocks.has(p.join(","))).length : 0;
    const service = design.instances.get(design.name)?.template.contract?.service;
    const serviceHours = unattendedHours / l.uptime;
    layouts.push({ id: process.id, blocks: blocks + setupPlacements, setupPlacements, box, volume, area: box[0] * box[2],
      basis: "assembly", outputHours: outputHours / l.uptime, serviceHours, visitsPerHour: 1 / serviceHours,
      measuredPickup: service?.measuredPickup, serviceReason });
  }
  const base = siteMarket(quotes, l.share);
  const project = { size: footprint(game, o.ideas ? undefined : calibration, new Map(layouts.map(x => [x.id, x]))), prefs: preferences(o),
    maxModules: o.modules === undefined ? undefined : l.modules };
  const calibrate = o.ideas ? (p: Process) => p : calibration.apply;
  const estimate = (market: Market, switches?: "all" | ReadonlySet<string>) =>
    searchSite(game, farms, market, workshop, l, calibrate, project, switches);
  const market = o.assume === undefined && o.sell === undefined ? base : siteMarket(quotes, l.share, o.assume, o.sell);
  const switches = o.switches ? "all" : o.sell === undefined ? undefined : new Set(assumedSales(o.sell).keys());
  const baseline = estimate(base, market === base ? switches : undefined);
  const testBids = bidTest(base, raw);
  const atBid = testBids.discounts.length ? estimate(testBids.market) : undefined;
  const bidScenario = atBid && atBid.combined.profit > baseline.combined.profit + 1e-6 ?
    { discounts: testBids.discounts, ...atBid } : undefined;
  const scenario = market === base ? undefined : estimate(market, switches);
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
  // A thin but high competing bid can erase the entire apparent spread.
  // Price finite purchases at least at the front of the captured queue.
  const assumed = o.assume && assumedOrders(o.assume);
  const finite = new Map(market);
  const offers = new Map(bids);
  const front = new Map<string, number>();
  if (book) for (const [item, levels] of book.tiers) {
    if (assumed && assumed.has(item)) continue;
    const bid = levels[0]!.price;
    const price = (bid + 0.01) * (1 + MAKER_TAX);
    const q = finite.get(item), m = offers.get(item);
    if (q?.buyPrice !== undefined) finite.set(item, { ...q, buyPrice: Math.max(price, q.buyPrice) });
    if (m?.buy !== undefined) offers.set(item, { ...m, buy: Math.max(price, m.buy) });
    front.set(item, bid);
  }
  const atFront = pair && priceBandFlows(pair, front);
  if (atFront) for (const [item, q] of finite) {
    if (q.buyPrice === undefined || assumed && assumed.has(item)) continue;
    finite.set(item, { ...q, maxBuyPerHour: Math.min(q.maxBuyPerHour ?? Infinity, (atFront.get(item)?.low ?? 0) * l.share) });
  }
  const snapshot = book && { source: o.capture, from: book.from, to: book.to, items: book.tiers.size,
    previous: o.previous, elapsedHours: pair?.hours,
    ...scanBatches(game, workshop, l, book.tiers, finite, offers, calibrate, o.ideas ? undefined : calibration.inspect) };
  const player = playerLots(game, l, finite, book?.tiers);
  const report = { game: game.version, basis: "operating estimate", source, limits: l, preferences: project.prefs, player,
    recommendationModules: project.maxModules ?? "auto", workshop, layouts, ideas, baseline,
    assumptions: o.assume, assumedSales: o.sell, scenario, bidScenario, leads, snapshot };
  const json = JSON.stringify(report, null, 2);
  if (o.out) {
    if (!o.out.endsWith(".json")) throw new Error("Write the search to a new .json file.");
    mkdirSync(dirname(o.out), { recursive: true });
    writeFileSync(o.out, `${json}\n`, { flag: "wx" });
  }
  if (o.json) return console.log(json);
  console.log(`One account, ${l.hours} h, uptime ${fmt(l.uptime * 100)}%, ${fmt(l.share * 100)}% of measured flow. Operating estimates before construction and service labor.`);
  if (pair) console.log(`Price check over ${fmt(pair.hours)} h: cap order flow at deliveries at or above the sheet price; finite purchases use the highest open bid. Market-wide, not own fills.`);
  if (o.ideas) console.log(`${ideas.length} design hypotheses, ${fmt(l.recovery * 100)}% recovery. Estimated sizes and machine cycles. Check AFK coverage, lanes and storage.`);
  console.log(`Operating comparison: up to ${l.modules} built modules plus ${JSON.stringify(workshop.stations)}. Combined layouts and storage need verification.`);
  console.log(`New builds: ${report.recommendationModules} modules, ${JSON.stringify(project.prefs)}. The score weights space, handling and visits.`);
  const show = (name: string, r: typeof baseline) => {
    const p = r.combined;
    const choice = r.recommended!, b = choice.build!;
    if (r.screening.length) console.log(`Screened processing routes: ${r.screening.map(s => `${s.selected} of ${fmt(s.candidates)}`).join(", ")}. Shortlist only; no global optimum.`);
    const list = (parts: readonly { count: number; id: string }[]) =>
      parts.map(x => `${x.count} × ${x.id.replace(/^run:\d+:minecraft:/, "")}`).join(", ");
    const parts = list(b.parts);
    console.log(`\n${name}. New build: ${parts || "skip construction"}.${choice.optimal ? "" : " Search limit reached."}`);
    if (parts) console.log(`  ${fmt(choice.profitPerHour)}/h, ${fmt(b.windowProfit)} over the opportunity, score ${fmt(b.score)}. Estimated ${fmt(b.buildHours)} h to build, ${fmt(b.volume)} m³, ${fmt(b.profitPerVolume!)}/h/m³, ${fmt(choice.stacksPerHour)} stacks/h.`);
    const single = r.standalone.find(x => x.id === r.standaloneBuild);
    if (single && (b.parts.length !== 1 || b.parts[0]!.count !== 1 || b.parts[0]!.id !== single.id)) {
      const build = single.build!;
      console.log(`  One design alone: ${single.id}, ${fmt(single.profitPerHour)}/h, ${fmt(build.windowProfit)} over the opportunity, score ${fmt(build.score)}. Estimated ${fmt(build.buildHours)} h to build.`);
    }
    if (choice.orderRisk) console.log(`  If limited buyers leave: ${fmt(choice.orderRisk.fallbackPerHour)}/h with the same inputs. ${fmt(choice.orderRisk.windowProfitWithoutOrders)} over the opportunity.`);
    for (const x of choice.balance) if (x.buy) console.log(`  Supply ${fmt(x.buy)}/h ${short(x.item)} at ${fmt(x.buyPrice!)} each.`);
    for (const x of choice.modules) {
      const idea = ideas.find(i => i.source.id === x.processId);
      if (idea) {
        const n = x.count * idea.units;
        const method = idea.tile ? `${idea.tile.rows.join("/")} ${idea.source.requirements[0]}` : idea.source.requirements.join(" ");
        console.log(`  ${x.processId}: ${n} ${n === 1 ? "unit" : "units"}. ${method}`);
      }
      const layout = layouts.find(a => a.id === x.processId);
      if (layout?.serviceHours !== undefined && layout.serviceHours < b.runningHours) {
        console.log(`  Service ${x.processId} every ${fmt(layout.serviceHours)} h. ${layout.serviceReason ?? "Output storage limit."}`);
      }
    }
    console.log(`Operating comparison: ${fmt(p.profitPerHour)}/h (${fmt(p.profit)} total), inputs ${fmt(p.capital)}, handling ${fmt(p.stacksPerHour)} stacks/h.${p.optimal ? "" : " Search limit reached."}`);
    for (const x of p.modules) {
      const { serviceHours, serviceReason, measuredPickup } = report.layouts.find(a => a.id === x.processId)!;
      console.log(`  ${x.count} × ${x.processId}${serviceHours !== undefined && serviceHours <= l.hours ? `: visit after ${fmt(serviceHours)} h. ${serviceReason ?? "Output storage limit."}` : ""}`);
      if (measuredPickup) console.log(`    Per visit per module: ${Object.entries(measuredPickup.counts)
        .map(([item, n]) => `${fmt(n)} ${short(item)}`).join(", ")}. ${measuredPickup.source}`);
    }
    for (const m of p.machines) console.log(`  ${m.machines} × ${m.station}: ${m.jobs.map(j => short(j.recipeId)).join(", ")}`);
    for (const x of p.balance) console.log(x.buy ? `  Buy ${fmt(x.buy)}/h ${short(x.item)} at ${fmt(x.buyPrice!)}` :
      `  Sell ${fmt(x.premium + x.bulk)}/h ${short(x.item)}, unsold ${fmt(x.unsold)}/h`);
    const direct = r.standalone[0];
    if (direct) console.log(`  One design alone: ${direct.id}, ${fmt(direct.profitPerHour)}/h.`);
    if (r.standaloneTimeline?.length) console.log(`  New standalone cash leaders by window length at fixed prices: ${
      r.standaloneTimeline.map(x => `${x.id} from ${fmt(x.fromHours)} h`).join(", ")}.`);
    console.log(`  Workshop alone: ${fmt(r.workshopOnly.profitPerHour)}/h. Designs with processing:`);
    for (const d of r.designs.filter(d => d.profit > 0).slice(0, l.limit)) console.log(`    ${d.modules[0]!.count} × ${d.id}: ${fmt(d.profitPerHour)}/h`);
    for (const t of r.thresholds ?? []) {
      console.log(`  ${short(t.item)}: vary price or demand separately. Keep other market terms fixed.`);
      for (const [label, result] of [["Operating", t.combined], ["New build", t.recommended!]] as const) {
        const alternative = list(result.fallback.parts) || "idle";
        const prefix = `    ${label} vs ${alternative} without this order`;
        const describe = (v: { value: number; certified: boolean; lower?: number }) => v.lower === undefined ?
          `${v.certified ? "tie at" : "uncertified estimate"} ${fmt(v.value)}` : `estimate ${fmt(v.lower)}–${fmt(v.value)}`;
        const price = result.priceToTie ? `${describe(result.priceToTie)} each (cap ${fmt(t.volume)}/h)` : "price threshold not found";
        const sales = result.salesPerHourToTie ? `${describe(result.salesPerHourToTie)}/h at ${fmt(t.price)}` :
          result.volumeAloneInsufficient ? "more demand alone cannot win" : "volume threshold not found";
        const status = result.status === "gain" ? "" : result.status === "no-gain" ? "no current gain; " : "search inconclusive; ";
        console.log(`${prefix}: ${status}${price}; ${sales}.`);
        if (label === "New build" && result.hoursFromNow !== undefined) {
          console.log(`      Keep the selected plan: need ${fmt(result.orderHours!)} h of sales after construction (${fmt(result.hoursFromNow)} h from now) to match that score.`);
        }
      }
    }
    if (l.units) console.log(`  Separate growth projections, up to ${l.units} units, ${fmt(100 * l.recovery)}% recovery:`);
    for (const d of r.harvests.filter(d => d.profit > 0).slice(0, l.limit)) console.log(`    ${d.modules[0]!.count} × ${d.id}: ${fmt(d.profitPerHour)}/h`);
  };
  show("Measured market flows", baseline);
  if (player.length) console.log(`\nOne player for ${l.hours} h. Alternative batches before equipment, repairs and packing. Expected yields:`);
  const ranked = [...player].sort((a, b) => (b.available?.profit ?? 0) - (a.available?.profit ?? 0));
  const picks = ranked.filter((p, i) => ranked.findIndex(other => other.id === p.id) === i);
  for (const p of picks.slice(0, l.limit)) console.log(`  ${short(p.input)} → ${short(p.product)} (${p.player.basis} cycle): ${fmt(p.stocked.profit)} profit with ${fmt(p.stocked.runs)} stocked, ` +
    `${fmt(p.stocked.cost)} capital, ${fmt(p.stocked.shopOnly)} at shop prices. ` +
    (p.supplyPerHour === undefined ? "Unknown supply." : `${fmt(p.available?.profit ?? 0)} profit at ${fmt(p.supplyPerHour)}/h input limit.`) + ` ${p.note}`);
  if (scenario) show(`Assuming purchases ${o.assume ?? "as listed"}, sales ${o.sell ?? "as listed"}`, scenario);
  if (bidScenario) show("What if own orders fill below the seller floor? Verify prices and rates first", bidScenario);
  if (leads.length) console.log("\nCheck supply first (one module, unmeasured rates):");
  for (const d of leads.slice(0, l.limit)) console.log(`  ${d.id}: ${fmt(d.profitPerHour)}/h if ${d.balance.filter(b => b.buy).map(b =>
    `${fmt(b.buy)}/h ${short(b.item)} at ${fmt(b.buyPrice!)}${d.gainVsBaseline > 0 ? ` (tie baseline at ${fmt(b.maxPriceToTieBaseline!)})` : ""}`).join(", ")}`);
  if (snapshot) {
    console.log(`\nOne-off orders seen ${snapshot.from} to ${snapshot.to}. Buy above competing bids plus tax unless assumed. Recheck open amounts. Alternatives, not hourly income.`);
    const resilient = [...snapshot.batches, ...snapshot.manual].sort((a, b) => b.withoutTopTier - a.withoutTopTier)[0];
    if (resilient && resilient.withoutTopTier > 0) console.log(`  Best after losing the highest price: ${resilient.sold} ${short(resilient.product)}, ${fmt(resilient.withoutTopTier)} remaining profit on the same batch.`);
    if (snapshot.manual.length) console.log("Manual conversions before labor and tool wear. Verify server acceptance:");
    for (const b of snapshot.manual.slice(0, l.limit)) console.log(`  ${b.id}: ${b.sold} for ${fmt(b.profit)} profit, ${fmt(b.withoutTopTier)} without the top price, ${fmt(b.cost)} capital, ${fmt(b.requiredUsesPerActiveHour)} uses/h needed. ${b.note}`);
    for (const [label, list] of [[scenario ? "With scenario input flow" : "With measured input flow", snapshot.batches], ["Unverified supply", snapshot.leads]] as const) {
      console.log(`${label}: ${list.length}`);
      for (const b of list.slice(0, l.limit)) {
        const layout = b.volume ? `${fmt(b.volume)} m³ across machines, ${fmt(b.windowProfitPerHourPerVolume!)} per window hour/m³` : "layout unverified";
        console.log(`  ${b.sold} ${short(b.product)}: ${fmt(b.profit)} total, ${fmt(b.withoutTopTier)} without the top price; buy ${b.inputs.map(i => `${i.count} ${short(i.item)} at ${fmt(i.price)}`).join(", ")}; sell at ${fmt(b.revenue / b.sold)} avg; ${fmt(b.stacks)} stacks; ${layout}`);
      }
    }
  }
}
