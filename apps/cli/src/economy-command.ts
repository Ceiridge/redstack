/**
 * `redstack economy <module.js>` – the farm as an economic process: what
 * goes in and out per hour (from the flow model or the farm's datasheet),
 * what it costs to build, the break-even price ratio, and the profit per hour:
 *
 * - with --market sheet.csv: direct sales and measured purchase volumes
 * - with --prices file.json: plain buy/sell prices (@redstack/market-static)
 */

import { existsSync } from "node:fs";
import type { ResolvedAssembly } from "@redstack/core";
import { type GameData, findGameJar, loadGameData } from "@redstack/recipes";
import { type ItemMarket, type Quote, evaluatePlan, sellerFloor, sellTier } from "@redstack/economy";
import type { FlowAnalysis } from "@redstack/flow";
import { assumedOrders, assumedSales, loadMarketSheet, marketFromRows } from "@redstack/market-donut";
import { StaticPriceSource } from "@redstack/market-static";
import { formatProcess, processFromAssembly } from "@redstack/planning";

export interface EconomyOptions {
  readonly json: boolean;
  /** Price file in the @redstack/market-static format */
  readonly prices?: string;
  /** Market sheet (CSV) for the valuation through recipes */
  readonly market?: string;
  readonly top?: boolean;
  /** Share deducted when selling */
  readonly fee?: number;
  readonly msPerTick?: number;
}

export const DEFAULT_SHEET = "out/donut-market.csv";

export function siteMarket(quotes: ReadonlyMap<string, Quote>, share: number, assume?: string, sales?: string) {
  const market = new Map<string, Quote>();
  const cap = (rate?: number) => rate === undefined ? undefined : rate * share;
  for (const [i, q] of quotes) market.set(i, { ...q, maxBuyPerHour: cap(q.maxBuyPerHour), maxSellPerHour: cap(q.maxSellPerHour) });
  if (assume !== undefined) for (const [i, order] of assumedOrders(assume)) {
    const q = market.get(i);
    if (!q) throw new Error(`Add ${i} to the market sheet first.`);
    market.set(i, { ...q, ...order });
  }
  if (sales !== undefined) for (const [i, order] of assumedSales(sales)) {
    const q = market.get(i);
    if (!q) throw new Error(`Add ${i} to the market sheet first.`);
    const bulkPrice = q.maxSellPerHour === undefined ? q.sellPrice : q.bulkPrice;
    if (bulkPrice !== undefined && order.sellPrice < bulkPrice) throw new Error(`Use a sale price at least as high as bulk for ${i}.`);
    market.set(i, { ...q, ...order, channel: "orders", bulkPrice });
  }
  return market;
}

/** Thin orders do not set a sustained seller floor. Keep unmeasured bids
 * available for lead generation only, never as an hourly supply. */
export function pricedInputs(market: ReadonlyMap<string, ItemMarket>, game: GameData) {
  const liquid = new Map([...market].map(([i, m]) => [i, { ...m, sell: m.sell?.filter(t => t.perHour !== 0) }]));
  const floor = sellerFloor(game.conversions, liquid);
  return new Map([...market].map(([i, m]) => [i, m.buy === undefined || m.buyObserved ? m :
    { ...m, buy: Math.max(m.buy, floor.get(i) ?? 0) }]));
}

/** Never extrapolate an auction listing or an order with unknown flow to an hourly rate. */
export function volumeQuotes(path: string, top: boolean, game: GameData = loadGameData(findGameJar(process.env, process.cwd()))) {
  return hourlyQuotes(pricedInputs(marketFromRows(loadMarketSheet(path)), game), path, top);
}

export function hourlyQuotes(market: ReadonlyMap<string, ItemMarket>, path: string, top: boolean) {
  const quotes = new Map<string, Quote>();
  const asOf = new Date();
  for (const [item, row] of market) {
    const bulk = sellTier(row, "bulk");
    const best = top ? sellTier({ sell: row.sell?.filter(t => t.perHour !== 0) }, "top") : bulk;
    quotes.set(item, {
      item, channel: best?.channel ?? "orders", source: path, asOf,
      sellPrice: best?.price, maxSellPerHour: best?.perHour, bulkPrice: best?.perHour ? bulk?.price : undefined,
      buyPrice: row.buyPerHour ? row.buy : undefined,
      maxBuyPerHour: row.buyPerHour,
    });
  }
  return quotes;
}

export async function economyCommand(a: ResolvedAssembly, flow: FlowAnalysis, o: EconomyOptions): Promise<void> {
  const process_ = processFromAssembly(a, { flow, ...(o.msPerTick !== undefined ? { msPerTick: o.msPerTick } : {}) });
  const sheet = o.market ?? (!o.prices && existsSync(DEFAULT_SHEET) ? DEFAULT_SHEET : undefined);
  if (!o.prices && !sheet) {
    console.log(o.json ? JSON.stringify(process_, null, 2) : formatProcess(process_));
    return;
  }
  const items = [...new Set([...Object.keys(process_.inputsPerHour), ...Object.keys(process_.outputsPerHour), ...Object.keys(process_.buildCost ?? {})])];
  let quotes: ReadonlyMap<string, Quote>;
  let source: string;
  if (sheet) {
    quotes = volumeQuotes(sheet, !!o.top);
    source = `${sheet} (direct, ${o.top ? "orders and bulk" : "bulk"})`;
  } else {
    const s = StaticPriceSource.fromPath(o.prices!, o.fee ?? 0);
    quotes = await s.quotes(items);
    source = s.id;
  }
  const evaluation = evaluatePlan(
    { entries: [{ processId: process_.id, siteId: "here", count: 1 }] },
    {
      processes: new Map([[process_.id, process_]]),
      sites: new Map([["here", { id: "here", name: "AFK spot", kind: "afk", needsAccount: true }]]),
      quotes,
      accounts: 1,
    },
  );
  const feasible = !evaluation.diagnostics.some(d => d.severity === "error");
  const complete = !evaluation.diagnostics.some(d => d.code === "no-build-price");
  if (o.json) {
    console.log(JSON.stringify({ process: process_, evaluation: { ...evaluation, feasible,
      ...(!feasible && { profitPerHour: null }), ...(!complete && { buildCostValue: null }),
      ...(!feasible || !complete ? { paybackHours: null } : {}) } }, null, 2));
    return;
  }
  const money = (n: number) => (Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "never");
  console.log(formatProcess(process_));
  console.log(`Prices: ${source}`);
  if (feasible) console.log(`  revenue ${money(evaluation.revenuePerHour)}/h − purchases ${money(evaluation.purchaseCostPerHour)}/h = profit ${money(evaluation.profitPerHour)}/h`);
  else console.log("  Profit unavailable: missing or insufficient supply.");
  if (complete && feasible) console.log(`  build cost ${money(evaluation.buildCostValue)}, paid back after ${Number.isFinite(evaluation.paybackHours) ? `${evaluation.paybackHours.toFixed(1)} h` : "never"}`);
  for (const d of evaluation.diagnostics) if (d.code !== "no-build-price") console.log(`  [${d.severity}] ${d.message}`);
  const noBuild = evaluation.diagnostics.filter((d) => d.code === "no-build-price").length;
  if (noBuild) console.log(`  [info] ${noBuild} building materials have no price: not in the build cost`);
}
