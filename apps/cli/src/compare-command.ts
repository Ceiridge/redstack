/**
 * `redstack compare <a.js> <b.js[#export]> …` – candidates side by side, computed statically in seconds: what each
 * earns per hour, what it costs to build, and how much work it is to build (blocks, hand steps, the box to dig
 * out). The candidates that no other beats on profit, blocks and box at once form the Pareto front (marked *).
 *
 * Prices as for `economy`: --market sheet.csv (default out/donut-market.csv) or --prices file.json; without prices
 * the table shows output, inputs and build effort only.
 */

import { existsSync } from "node:fs";
import { type ResolvedAssembly, extentReport, interfaces, key, manualFields } from "@redstack/core";
import { type Quote, evaluatePlan } from "@redstack/economy";
import { type FlowAnalysis, analyzeFlow } from "@redstack/flow";
import { StaticPriceSource } from "@redstack/market-static";
import { processFromAssembly } from "@redstack/planning";
import { DEFAULT_SHEET, volumeQuotes } from "./economy-command.js";

export interface CompareRow {
  readonly name: string;
  readonly errors?: readonly string[];
  readonly outputs: Readonly<Record<string, number>>;
  readonly profitPerHour?: number;
  readonly profitPerVolume?: number;
  readonly buildCost?: number;
  readonly paybackHours?: number;
  readonly blocks: number;
  /** Containers to fill and block data to set by hand */
  readonly handSteps: number;
  readonly box: readonly [number, number, number];
  readonly volume: number;
  /** Hours to scheduled service, empty supplies or full output, whichever is earliest. */
  readonly unattendedHours: number;
  /** No other candidate is at least as good on profit, blocks and volume and better on one */
  readonly pareto: boolean;
}

export interface CompareOptions {
  readonly json: boolean;
  readonly density?: boolean;
  readonly prices?: string;
  readonly market?: string;
  readonly top?: boolean;
  readonly fee?: number;
}

/**
 * Candidates no other one dominates: more profit and longer unattended runs are better, fewer blocks and a smaller
 * box are better.
 */
export function paretoFront<T extends { readonly profitPerHour?: number; readonly blocks: number; readonly volume: number; readonly unattendedHours?: number }>(rows: readonly T[]): boolean[] {
  const p = (r: T) => r.profitPerHour ?? 0;
  const u = (r: T) => r.unattendedHours ?? 0;
  const atLeast = (o: T, r: T) => p(o) >= p(r) && u(o) >= u(r) && o.blocks <= r.blocks && o.volume <= r.volume;
  const better = (o: T, r: T) => p(o) > p(r) || u(o) > u(r) || o.blocks < r.blocks || o.volume < r.volume;
  return rows.map((r) => !rows.some((o) => o !== r && atLeast(o, r) && better(o, r)));
}

/** What a design delivers and needs per hour (flow model) and how much work it is to build */
export interface BuildFigures {
  readonly outputs: Readonly<Record<string, number>>;
  readonly inputs: Readonly<Record<string, number>>;
  readonly blocks: number;
  /** Containers to fill and block data to set by hand */
  readonly handSteps: number;
  /** The box to dig out: blocks and cells kept clear */
  readonly box: readonly [number, number, number];
  readonly volume: number;
  /** Hours to scheduled service, empty supplies or full output, whichever is earliest. */
  readonly unattendedHours: number;
}

export function buildFigures(assembly: ResolvedAssembly, flow: FlowAnalysis = analyzeFlow(assembly)): BuildFigures & {
  readonly process: ReturnType<typeof processFromAssembly>; readonly outputHours: number; readonly serviceReason?: string;
} {
  const process = processFromAssembly(assembly, { flow });
  const extent = extentReport(assembly);
  const outputHours = Math.min(Infinity, ...flow.sinks.map((x) => x.hoursToFull));
  const service = assembly.instances.get(assembly.name)?.template.contract?.service;
  let unattendedHours = Math.min(outputHours, service?.hours ?? Infinity);
  let serviceReason = service && service.hours <= outputHours ? service.reason : undefined;
  // Steady state, with primed hoppers. Count each declared input bin once
  // even when a parent exposes the same cells as a child.
  const stock = new Map<string, number>();
  const seen = new Set<string>();
  for (const { endpoints } of interfaces(assembly)) for (const { spec, cells } of endpoints) {
    if (!("slots" in spec) || spec.role === "delivery") continue;
    for (const cell of cells) {
      if (seen.has(key(cell))) continue;
      seen.add(key(cell));
      stock.set(spec.item, (stock.get(spec.item) ?? 0) + spec.slots * (spec.stack ?? 64));
    }
  }
  for (const [item, count] of stock) {
    const rate = process.inputsPerHour[item];
    if (rate && count / rate < unattendedHours) {
      unattendedHours = count / rate;
      serviceReason = `Refill ${item} (${count} items in declared bins).`;
    }
  }
  return {
    process,
    outputs: process.outputsPerHour,
    inputs: process.inputsPerHour,
    blocks: assembly.blocks.size,
    handSteps: [...assembly.blocks.values()].filter((b) => b.block.items?.length || manualFields(b.block).length).length,
    box: [0, 1, 2].map((i) => extent.max[i]! - extent.min[i]! + 1) as unknown as [number, number, number],
    volume: extent.volume,
    outputHours, unattendedHours, serviceReason,
  };
}

export async function compareCommand(candidates: ReadonlyArray<{ readonly name: string; readonly assembly: ResolvedAssembly }>, o: CompareOptions): Promise<CompareRow[]> {
  const evaluated = candidates.map((c) => ({ ...c, ...buildFigures(c.assembly) }));
  const items = [...new Set(evaluated.flatMap((e) => [...Object.keys(e.process.inputsPerHour), ...Object.keys(e.process.outputsPerHour), ...Object.keys(e.process.buildCost ?? {})]))];
  const sheet = o.market ?? (!o.prices && existsSync(DEFAULT_SHEET) ? DEFAULT_SHEET : undefined);
  let quotes: ReadonlyMap<string, Quote> | undefined;
  if (sheet) quotes = volumeQuotes(sheet, !!o.top);
  else if (o.prices) quotes = await StaticPriceSource.fromPath(o.prices, o.fee ?? 0).quotes(items);

  if (o.density && !quotes) throw new Error("Supply --market or --prices to compare profit per cubic block.");
  const rows = evaluated.map((e): Omit<CompareRow, "pareto"> => {
    const money = quotes
      ? evaluatePlan(
          { entries: [{ processId: e.process.id, siteId: "here", count: 1 }] },
          { processes: new Map([[e.process.id, e.process]]), sites: new Map([["here", { id: "here", name: "AFK spot", kind: "afk", needsAccount: true }]]), quotes, accounts: 1 },
        )
      : undefined;
    const errors = money?.diagnostics.filter(d => d.severity === "error").map(d => d.message);
    const complete = !money?.diagnostics.some(d => d.code === "no-build-price");
    return {
      name: e.name,
      outputs: e.outputs,
      ...(errors?.length ? { errors } : money ? { profitPerHour: money.profitPerHour,
        ...(e.volume > 0 && { profitPerVolume: money.profitPerHour / e.volume }),
        ...(complete && { buildCost: money.buildCostValue, paybackHours: money.paybackHours }) } : {}),
      blocks: e.blocks,
      handSteps: e.handSteps,
      box: e.box,
      volume: e.volume,
      unattendedHours: e.unattendedHours,
    };
  });
  const valid = rows.filter(r => !r.errors);
  const front = paretoFront(valid);
  const result: CompareRow[] = rows.map(r => ({ ...r, pareto: front[valid.indexOf(r)] ?? false }));
  if (o.density) result.sort((a, b) => (b.profitPerVolume ?? -Infinity) - (a.profitPerVolume ?? -Infinity));
  if (o.json) {
    console.log(JSON.stringify(result, null, 2));
    return result;
  }
  const n = (x: number) => (Number.isFinite(x) ? x.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "never");
  const head = ["", "candidate", ...(o.density ? ["profit/h/m³"] : []), "output per hour", ...(quotes ? ["profit/h", "build cost", "payback"] : []), "service by", "blocks", "by hand", "box"];
  const lines = result.map((r) => [
    r.pareto ? "*" : "",
    r.name,
    ...(o.density ? [r.profitPerVolume?.toFixed(2) ?? "unavailable"] : []),
    Object.entries(r.outputs).map(([item, v]) => `${n(v)} ${item.replace(/^minecraft:/, "")}`).join(", "),
    ...(quotes ? [r.profitPerHour === undefined ? "unavailable" : n(r.profitPerHour), r.buildCost === undefined ? "unknown" : n(r.buildCost),
      r.paybackHours === undefined ? "unknown" : Number.isFinite(r.paybackHours) ? `${r.paybackHours.toFixed(1)} h` : "never"] : []),
    r.unattendedHours < 0.1 ? `${n(3600 * r.unattendedHours)} s` : Number.isFinite(r.unattendedHours) ? `${Number(r.unattendedHours.toFixed(2))} h` : "never",
    n(r.blocks),
    String(r.handSteps),
    `${r.box.join(" × ")} = ${n(r.volume)}`,
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...lines.map((l) => l[i]!.length)));
  const fmt = (cells: readonly string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd();
  console.log(fmt(head));
  for (const l of lines) console.log(fmt(l));
  for (const r of result) for (const error of r.errors ?? []) console.log(`${r.name}: ${error}`);
  console.log("* Pareto front: no other candidate earns as much, runs as long, with as few blocks and as small a box.");
  if (!quotes) console.log("No prices (--market sheet.csv or --prices file.json): profit not shown.");
  return result;
}
