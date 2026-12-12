/**
 * `redstack economy <module.js>` – the farm as an economic process: what
 * goes in and out per hour (from the flow model or the farm's datasheet),
 * what it costs to build, the break-even price ratio, and the profit per hour:
 *
 * - with --market sheet.csv (or out/donut-market.csv when it exists): outputs
 *   at their best value through every recipe and mechanic, inputs at the
 *   cheapest way to get them (docs/ECONOMY.md); --top counts limited buy orders
 * - with --prices file.json: plain buy/sell prices (@redstack/market-static)
 */

import { existsSync } from "node:fs";
import type { ResolvedAssembly } from "@redstack/core";
import { FUELS, findGameJar, loadGameData } from "@redstack/recipes";
import { type Quote, type Route, evaluatePlan, valueItems } from "@redstack/economy";
import type { FlowAnalysis } from "@redstack/flow";
import { loadMarketSheet, marketFromRows } from "@redstack/market-donut";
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

function routeText(r: Route | undefined): string {
  if (!r) return "";
  if (r.kind === "sell") return `sell (${r.channel})`;
  if (r.kind === "buy") return `buy (${r.channel})`;
  return `via ${r.conversion.replace(/^(minecraft|mechanic|trade):/, "")}`;
}

/** Quotes from the market sheet: what each item brings at best and costs at least */
export function sheetQuotes(path: string, items: readonly string[], top: boolean): { quotes: Map<string, Quote>; routes: string[]; source: string } {
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  // Without villager trades: they need a player and loop at base prices (see market-command.ts)
  const v = valueItems(game.conversions, FUELS, marketFromRows(loadMarketSheet(path)), { mode: top ? "top" : "bulk", excludeKinds: ["trading"], sellerFloor: true });
  if (!v.converged) console.warn(`Values did not settle after ${v.rounds} rounds: a loop gains every round.`);
  const quotes = new Map<string, Quote>();
  const routes: string[] = [];
  const asOf = new Date();
  for (const item of items) {
    const iv = v.items.get(item);
    if (!iv) continue;
    quotes.set(item, {
      item,
      ...(iv.value !== undefined ? { sellPrice: iv.value } : {}),
      ...(iv.cost !== undefined ? { buyPrice: iv.cost } : {}),
      channel: top ? "best incl. orders" : "bulk",
      asOf,
      source: path,
    });
    routes.push(`  ${item.replace(/^minecraft:/, "")}: brings ${iv.value?.toFixed(2) ?? "–"} ${routeText(iv.valueRoute)}, costs ${iv.cost?.toFixed(2) ?? "–"} ${routeText(iv.costRoute)}`);
  }
  return { quotes, routes, source: `${path} (game data ${game.version}, ${top ? "top" : "bulk"})` };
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
  let routes: string[] = [];
  if (sheet) {
    ({ quotes, routes, source } = sheetQuotes(sheet, items, o.top ?? false));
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
  if (o.json) {
    console.log(JSON.stringify({ process: process_, evaluation }, null, 2));
    return;
  }
  const money = (n: number) => (Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "never");
  console.log(formatProcess(process_));
  console.log(`Prices: ${source}`);
  for (const r of routes) console.log(r);
  console.log(`  revenue ${money(evaluation.revenuePerHour)}/h − purchases ${money(evaluation.purchaseCostPerHour)}/h = profit ${money(evaluation.profitPerHour)}/h`);
  console.log(`  build cost ${money(evaluation.buildCostValue)}, paid back after ${Number.isFinite(evaluation.paybackHours) ? `${evaluation.paybackHours.toFixed(1)} h` : "never"}`);
  for (const d of evaluation.diagnostics) if (d.code !== "no-build-price") console.log(`  [${d.severity}] ${d.message}`);
  const noBuild = evaluation.diagnostics.filter((d) => d.code === "no-build-price").length;
  if (noBuild) console.log(`  [info] ${noBuild} building materials have no price: not in the build cost`);
}
