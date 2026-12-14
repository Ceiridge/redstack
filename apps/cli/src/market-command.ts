/**
 * `redstack market <sheet|values|crafts|chains|item>`: what items are worth on a
 * server, through every recipe and game mechanic.
 *
 *   redstack market sheet  [-o out/donut-market.csv]     price sheet to fill in (keeps what is already there)
 *   redstack market values --market out/donut-market.csv  farm products: sell directly or process first?
 *   redstack market crafts --market …                     buy, convert once, sell: profit per hour where the flow is measured, then margin
 *   redstack market chains --market …                     buy, convert in several steps, sell: margin per item, profit per hour
 *   redstack market item <id> --market …                  one item: cost, value, chain, best uses
 *   redstack market import <capture.jsonl…> [--market …]  prices from the market-capture client mod into the sheet
 *
 * --top: sell to limited buy orders too (default: only what takes any amount, the server shop)
 * --automatic: only conversions that run without a player (crafter, furnace, composter, dispenser)
 * --all: every item, not just common farm products
 * --trading: villager trades too (base prices, unlimited: their loops make items cost next to nothing)
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pricedInputs } from "./economy-command.js";
import {
  type Chain,
  type Conversion,
  type ConversionMargin,
  type ItemMarket,
  type Route,
  type SellMode,
  type Valuation,
  conversionMargins,
  sellTier,
  tradeChains,
  valueChain,
  valueItems,
} from "@redstack/economy";
import { type MarketRow, compareOrderScans, formatMarketSheet, loadCaptures, loadMarketSheet, marketFromRows, mergeCaptured, readCaptures } from "@redstack/market-donut";
import { COMMON_FARM_PRODUCTS, FUELS, type GameData, farmSources, findGameJar, itemName, loadGameData } from "@redstack/recipes";

export interface MarketOptions {
  readonly market?: string;
  readonly out?: string;
  readonly top: boolean;
  readonly automatic: boolean;
  readonly all: boolean;
  readonly trading: boolean;
  readonly limit: number;
  readonly json: boolean;
}

const DEFAULT_SHEET = "out/donut-market.csv";

export function money(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  if (a >= 100) return n.toFixed(0);
  return n.toFixed(2);
}

const short = (id: string) => id.replace(/^(minecraft|mechanic|trade):/, "").replace(/^minecraft:/, "");

function route(r: Route | undefined, conversions: ReadonlyMap<string, Conversion>): string {
  if (!r) return "";
  if (r.kind === "sell") return `sell (${r.channel})`;
  if (r.kind === "buy") return `buy (${r.channel})`;
  const c = conversions.get(r.conversion);
  return c ? `${c.kind}: ${short(c.id)}${c.automatic ? "" : " [needs a player]"}` : short(r.conversion);
}

function table(rows: readonly (readonly string[])[]): string {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length)));
  return rows.map((r) => r.map((c, i) => (i === 0 || i === r.length - 1 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join("  ").trimEnd()).join("\n");
}

/** The sheet's rows: common farm products, then what automatic conversions make from them in one step */
function sheetRows(game: GameData, existing: readonly MarketRow[]): (MarketRow & { name: string; why: string })[] {
  const have = new Map(existing.map((r) => [r.item, r]));
  const order = new Map<string, string>();
  for (const i of COMMON_FARM_PRODUCTS) order.set(i, "farm product");
  for (const c of game.conversions) {
    if (!c.automatic || c.inputs.length !== 1) continue;
    const from = c.inputs[0]!.options.find((o) => COMMON_FARM_PRODUCTS.includes(o));
    if (!from) continue;
    for (const out of Object.keys(c.outputs)) if (!order.has(out)) order.set(out, `${c.kind} from ${short(from)}`);
  }
  for (const r of existing) if (!order.has(r.item)) order.set(r.item, "added by hand");
  return [...order].map(([item, why]) => ({ ...(have.get(item) ?? { item }), item, name: itemName(item), why }));
}

export async function marketCommand(sub: string, rest: readonly string[], o: MarketOptions): Promise<void> {
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  const conversions = new Map(game.conversions.map((c) => [c.id, c]));

  if (sub === "coverage") {
    const kinds: Record<string, number> = {};
    for (const c of game.conversions) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
    const lines = o.all ? (await import("./craft-target.js")).auditCraftLines(game) : undefined;
    if (lines?.failed.length) process.exitCode = 1;
    const report = { version: game.version, conversions: game.conversions.length, fuels: FUELS.length, kinds,
      grids: game.grids.size, ingredientGrids: game.ingredientGrids.size, lines,
      sources: farmSources(game).length, environmentalDrops: game.entityLoot.drops.length, skippedLoot: game.entityLoot.skipped,
      skippedFiles: Object.fromEntries(game.skipped),
      limits: ["Counts are conversion variants, not verified farms.", "Growth, world generation and mob rates need a farm model.",
        "Random enchantments, observed restocks, server plugins and transport losses need separate evidence."] };
    if (o.json) return console.log(JSON.stringify(report, null, 2));
    console.log(`Minecraft ${game.version}: ${report.conversions} conversions, ${report.fuels} fuels`);
    for (const [k, n] of Object.entries(kinds)) console.log(`  ${k}: ${n}`);
    console.log(`Harvest sources: ${report.sources}. Environmental loot tables with yields: ${report.environmentalDrops}.`);
    console.log(`Craft grids: ${report.ingredientGrids}, including ${game.grids.size} single-ingredient grids.`);
    if (lines) {
      console.log(`Generated lines (static checks): ${lines.checked.length} passed, ${lines.failed.length} failed.`);
      for (const f of lines.failed) console.log(`  ${f.target}: ${f.reason}`);
    }
    console.log("Skipped files:");
    for (const [k, n] of game.skipped) console.log(`  ${k}: ${n}`);
    console.log(report.limits.join("\n"));
    return;
  }

  if (sub === "snapshots") {
    if (rest.length !== 2 || !o.out) throw new Error("Use market snapshots <older.jsonl> <newer.jsonl> --market <worth.csv> -o <new.csv>.");
    const scan = compareOrderScans(loadMarketSheet(o.market ?? DEFAULT_SHEET), loadCaptures(rest[0]!), loadCaptures(rest[1]!));
    mkdirSync(dirname(o.out), { recursive: true });
    writeFileSync(o.out, formatMarketSheet(sheetRows(game, scan.rows)));
    const flows = [...marketFromRows(scan.rows).values()].filter(m => m.buyPerHour).length;
    console.log(`${scan.pages.join(" → ")} pages over ${scan.hours.toFixed(2)} h. ${scan.active} items with open orders, ${flows} with estimated supply. Written: ${o.out}`);
    return;
  }

  if (sub === "import") {
    if (!rest.length) throw new Error("usage: redstack market import <capture.jsonl…> [--market sheet.csv]  (files from .minecraft/redstack/captures)");
    const path = o.market ?? DEFAULT_SHEET;
    const reading = readCaptures(rest.flatMap((f) => loadCaptures(f)));
    console.log("Pages by title:");
    for (const [title, p] of reading.pages) console.log(`  ${p.kind.padEnd(7)} ${String(p.count).padStart(4)}×  ${title}`);
    const existing = existsSync(path) ? loadMarketSheet(path) : [];
    const { rows, changed } = mergeCaptured(existing, reading.prices);
    // Ids read from a stand-in's name ("26.3 Poplar Log") that the game data does not know: the name was read wrongly
    const named = [...new Set(reading.prices.filter((p) => p.fromName).map((p) => p.item))];
    const unknown = named.filter((i) => !game.items.has(i));
    console.log(`${named.length} items of a newer version than the client, read from their names${unknown.length ? `; not in the game data ${game.version}, check: ${unknown.map(short).join(", ")}` : ", all known to the game data"}`);
    for (const [kind, n] of reading.skipped) console.log(`${n} ${kind} entries are enchanted gear or mixed boxes: not a plain item's price, left out`);
    console.log(`${reading.prices.length} prices read, ${changed.length} sheet values changed${changed.length ? ":" : "."}`);
    for (const c of changed.slice(0, o.limit)) console.log(`  ${c}`);
    if (changed.length > o.limit) console.log(`  … and ${changed.length - o.limit} more`);
    if (reading.unread.size) {
      console.log("Lines with an amount that no rule read (send these to adjust the rules in market-donut/src/captures.ts):");
      for (const [title, lines] of reading.unread) for (const l of lines) console.log(`  [${title}] ${l}`);
    }
    if (changed.length) {
      writeFileSync(path, formatMarketSheet(sheetRows(game, rows)));
      console.log(`Written: ${path}`);
    }
    return;
  }

  if (sub === "sheet") {
    const path = o.out ?? o.market ?? DEFAULT_SHEET;
    const existing = existsSync(path) ? loadMarketSheet(path) : [];
    const rows = sheetRows(game, existing);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, formatMarketSheet(rows));
    console.log(`${path}: ${rows.length} items, ${existing.length} with values kept. Fill in worth (server shop), order_price and order_per_day (top buy order), ah_price (cheapest listing, per item). Amounts like 1.2K, 3M, $45,000 work.`);
    return;
  }

  const path = o.market ?? DEFAULT_SHEET;
  if (!existsSync(path)) throw new Error(`No market sheet at ${path}. Create one with "redstack market sheet" and fill in prices.`);
  const rows = loadMarketSheet(path);
  const trades = sub === "crafts" || sub === "chains";
  const rawMarket = marketFromRows(rows);
  const market: Map<string, ItemMarket> = trades ? pricedInputs(rawMarket, game) : rawMarket;
  const mode: SellMode = o.top ? "top" : "bulk";
  // Trades need a player, run out after max_uses and get dearer: as unlimited conversions at base price they loop
  const used = game.conversions.filter((c) => (!o.automatic || c.automatic) && (o.trading || c.kind !== "trading"));
  const v: Valuation = valueItems(used, FUELS, market, { mode, sellerFloor: !trades });
  const header = `Game data ${game.version} (${used.length} conversions), prices ${path} (${rows.length} items), selling: ${mode === "bulk" ? "server shop only (any amount)" : "top buy orders too (limited amounts)"}${o.automatic ? ", automatic conversions only" : o.trading ? ", villager trades at base price" : ", no villager trades"}`;
  if (!v.converged) console.warn(`Values still changed after ${v.rounds} rounds: a loop gains every round (check the prices of ${[...market.keys()].slice(0, 3).join(", ")}…).`);

  if (sub === "values") {
    const items = o.all ? [...v.items.keys()] : COMMON_FARM_PRODUCTS.filter((i) => v.items.has(i) || market.has(i));
    const list = items
      .map((item) => ({ item, iv: v.items.get(item), direct: sellTier(market.get(item), mode)?.price }))
      .filter((x) => (x.iv?.value ?? 0) > 0.005 || x.direct !== undefined)
      .sort((a, b) => (b.iv?.value ?? 0) - (a.iv?.value ?? 0))
      .slice(0, o.all ? o.limit : undefined);
    if (o.json) {
      console.log(JSON.stringify(list, null, 2));
      return;
    }
    console.log(header);
    if (v.fuel) console.log(`Fuel: ${short(v.fuel.item)}, ${money(v.fuel.costPerSmelt)} per item smelted`);
    console.log("");
    const out: string[][] = [["item", "sell directly", "best value", "×", "best use"]];
    for (const { item, iv, direct } of list) {
      const gain = direct && iv?.value ? iv.value / direct : undefined;
      out.push([short(item), money(direct), money(iv?.value), gain && gain > 1.005 ? `${gain.toFixed(2)}` : "", iv?.valueRoute?.kind === "sell" ? "sell" : route(iv?.valueRoute, conversions)]);
    }
    console.log(table(out));
    const missing = COMMON_FARM_PRODUCTS.filter((i) => !market.has(i));
    if (!o.all && missing.length) console.log(`\nNo prices yet for ${missing.length} farm products (${missing.slice(0, 8).map(short).join(", ")}…): add them to the sheet.`);
    return;
  }

  if (sub === "crafts") {
    // Measured flow first, by profit per hour; then the rest by margin per run
    const perHour = (m: ConversionMargin) => (m.runsPerHour === undefined ? undefined : m.margin * m.runsPerHour);
    const ms = conversionMargins(used, FUELS, market, mode)
      .filter((m) => m.margin > 0)
      .sort((a, b) => {
        const pa = perHour(a);
        const pb = perHour(b);
        if (pa !== undefined && pb !== undefined) return pb - pa;
        if (pa !== undefined || pb !== undefined) return pa !== undefined ? -1 : 1;
        return b.margin - a.margin;
      })
      .slice(0, o.limit);
    if (o.json) {
      console.log(JSON.stringify(ms.map((m) => ({ id: m.conversion.id, kind: m.conversion.kind, automatic: m.conversion.automatic, inputCost: m.inputCost, revenue: m.revenue, margin: m.margin, inputs: m.inputs, runsPerHour: m.runsPerHour, profitPerHour: perHour(m) })), null, 2));
      return;
    }
    console.log(header);
    console.log("Buy at the taxed bid or sustained seller floor unless observed filling. Convert once and sell. See find for machine limits.");
    console.log("runs/h: what the measured order flow carries (the scarcest input or limited output), shared with every other trader; – = not measured: capture the item's orders twice, hours apart.\n");
    const out: string[][] = [["conversion", "inputs", "cost", "sells for", "margin", "return", "runs/h", "profit/h", "station"]];
    for (const m of ms) {
      out.push([
        short(m.conversion.id),
        m.inputs.map((i) => `${Number.isInteger(i.count) ? i.count : i.count.toFixed(1)} ${short(i.item)}`).join(" + "),
        money(m.inputCost),
        money(m.revenue),
        money(m.margin),
        Number.isFinite(m.returnOnCost) ? `${(m.returnOnCost * 100).toFixed(0)} %` : "∞",
        m.runsPerHour === undefined ? "–" : Number.isFinite(m.runsPerHour) ? money(m.runsPerHour) : "∞",
        perHour(m) === undefined ? "–" : money(perHour(m)),
        `${m.conversion.kind}${m.conversion.automatic ? "" : " (needs a player)"}`,
      ]);
    }
    console.log(ms.length ? table(out) : "No conversion pays with the prices in the sheet.");
    return;
  }

  if (sub === "chains") {
    const chains = tradeChains(v, new Map(used.map((c) => [c.id, c])), market, mode);
    const perHour = (c: Chain) => (c.perHour === undefined ? undefined : c.margin * c.perHour);
    if (o.json) {
      console.log(JSON.stringify(chains.slice(0, o.limit).map((c) => ({ ...c, steps: c.steps.map((s) => ({ ...s, conversion: s.conversion.id })), profitPerHour: perHour(c) })), null, 2));
      return;
    }
    console.log(header);
    console.log("Buy at the taxed bid or sustained seller floor unless observed filling. Make cheaper intermediates and sell the product.");
    console.log("runs: conversion runs per item sold, over all steps (the work; hand crafting time is not modelled). items/h: what the measured order flows carry (scarcest bought input or limited sale), shared with every other trader; – = not measured.\n");
    const row = (c: Chain) => [
      short(c.product),
      String(c.steps.length),
      c.runs.toFixed(2),
      money(c.cost),
      `${money(c.price)} ${c.channel}`,
      money(c.margin),
      c.cost > 0 ? `${((c.margin / c.cost) * 100).toFixed(0)} %` : "∞",
      c.perHour === undefined ? "–" : Number.isFinite(c.perHour) ? money(c.perHour) : "∞",
      perHour(c) === undefined ? "–" : Number.isFinite(perHour(c)!) ? money(perHour(c)) : "∞",
      c.automatic ? "automatic" : "needs a player",
    ];
    const head = ["product", "steps", "runs", "cost", "sells for", "margin", "return", "items/h", "profit/h", "stations"];
    const best = chains.slice(0, o.limit);
    if (!best.length) {
      console.log("No chain of two or more steps pays with the prices in the sheet.");
      return;
    }
    console.log("By margin per item:");
    console.log(table([head, ...best.map(row)]));
    const measured = chains.filter((c) => perHour(c) !== undefined).sort((a, b) => perHour(b)! - perHour(a)!).slice(0, o.limit);
    if (measured.length) {
      console.log("\nBy profit per hour (measured flows only):");
      console.log(table([head, ...measured.map(row)]));
    }
    const shown = [...new Set([...best.slice(0, 5), ...measured.slice(0, 5)])];
    console.log("\nSteps, with the cost per item made so far:");
    for (const c of shown) {
      console.log(`  ${short(c.product)}: sells for ${money(c.price)} (${c.channel}), costs ${money(c.cost)}, margin ${money(c.margin)}`);
      for (const s of c.steps) {
        const ins = s.inputs.map((i) => `${i.count} ${short(i.item)}${i.price === undefined ? "" : ` (buy ${money(i.price)})`}`).join(" + ");
        const back = s.byproducts.length ? `, gives back ${s.byproducts.map((b) => `${b.count} ${short(b.item)}`).join(" + ")}` : "";
        const fuel = s.fuel ? ` + fuel ${money(s.fuel)}` : "";
        const made = s.conversion.outputs[s.makes]!;
        console.log(`    ${s.conversion.kind} ${short(s.conversion.id)}: ${ins}${fuel} → ${made} ${short(s.makes)}${back}; ${money(s.unitCost)} each, ${s.runs < 0.995 ? s.runs.toFixed(2) : money(s.runs)} runs per item${s.conversion.automatic ? "" : " [needs a player]"}`);
      }
    }
    return;
  }

  if (sub === "item") {
    const raw = rest[0];
    if (!raw) throw new Error('usage: redstack market item <item id> [--market sheet.csv]');
    const item = raw.includes(":") ? raw : `minecraft:${raw}`;
    const iv = v.items.get(item);
    console.log(header);
    console.log(`\n${itemName(item)} (${item})`);
    console.log(`  costs at the cheapest: ${money(iv?.cost)}  ${route(iv?.costRoute, conversions)}`);
    console.log(`  brings at the most:    ${money(iv?.value)}  ${route(iv?.valueRoute, conversions)}`);
    const chain = valueChain(v, conversions, item);
    if (chain.length > 1) for (const [n, s] of chain.entries()) console.log(`    ${n + 1}. ${s}`);
    // Best uses: what each conversion that takes this item pays per item put in
    const uses: { c: Conversion; perItem: number }[] = [];
    for (const c of used) {
      const k = c.inputs.findIndex((i) => i.options.includes(item));
      if (k < 0) continue;
      let out = 0;
      let others = 0;
      // An output whose value is built on this item (a loop) counts only as sold directly
      let ok = Object.keys(c.outputs).some((x) => v.outputValue(x, item) !== undefined);
      for (const [x, n] of Object.entries(c.outputs)) out += (v.outputValue(x, item) ?? 0) * n;
      for (const [j, s] of c.inputs.entries()) {
        if (j === k) continue;
        // The other inputs at what they would bring elsewhere, at least their price
        const best = Math.min(...s.options.map((x) => v.charge(x, c.id) ?? Number.POSITIVE_INFINITY));
        if (!Number.isFinite(best)) ok = false;
        others += best * s.count;
      }
      if (c.smelts) others += (v.fuel?.costPerSmelt ?? Number.NaN) * c.smelts;
      if (ok && Number.isFinite(others)) uses.push({ c, perItem: (out - others) / c.inputs[k]!.count });
    }
    uses.sort((a, b) => b.perItem - a.perItem);
    if (uses.length) {
      console.log(`  uses (value per ${short(item)} put in; other inputs at their price or what they bring elsewhere):`);
      for (const u of uses.slice(0, o.limit)) console.log(`    ${money(u.perItem).padStart(8)}  ${u.c.kind}: ${short(u.c.id)} → ${Object.entries(u.c.outputs).map(([x, n]) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${short(x)}`).join(" + ")}${u.c.automatic ? "" : " [needs a player]"}`);
    }
    const makers = used.filter((c) => item in c.outputs).length;
    console.log(`  made by ${makers} conversion(s), used in ${used.filter((c) => c.inputs.some((i) => i.options.includes(item))).length}`);
    return;
  }

  throw new Error(`Unknown market command "${sub}". Use coverage, sheet, import, values, crafts, chains or item.`);
}
