/**
 * DonutSMP market.
 *
 * Three places to trade (user's description, 2026-12-07):
 * - Server shop (/sell, sell axe): every item has a fixed "worth". /sell first
 *   fills buy orders above the worth, then takes any amount at the worth.
 * - Orders (/orders): players' buy orders ("1M cobblestone at 5 each"). Any
 *   item, enchanted tools too (durability does not matter). Limited by the
 *   orders' size.
 * - Auction house (/ah): single listings of a stack or a filled shulker box.
 *   Someone has to buy them.
 * 18 order slots and 18 auction slots per player. A 2 % tax is burnt, and only
 * the maker pays it (user, 2026-12-11): whoever places a buy order pays the
 * price plus 2 %, whoever lists on the AH receives the price less 2 %. Whoever
 * delivers to an order or buys a listing pays or receives the price shown.
 *
 * Price data: there is no public list of worths, and the official API is no
 * longer offered (user, 2026-12-07). The server shows worths (/worth), orders
 * and auction listings as container screens; the market-capture client mod
 * (mods/market-capture) writes those pages down, `readCaptures` reads the
 * prices out of them, and the sheet (`parseMarketSheet`) keeps them.
 */

import { readFileSync } from "node:fs";
import type { ItemMarket, MarketProfile, SellTier } from "@redstack/economy";
import { StaticPriceSource } from "@redstack/market-static";
import { ORDER_DEPTH } from "./captures.js";

/** Tax the maker of an order or AH listing pays on its value; whoever fills it pays nothing (user, 2026-12-11) */
export const MAKER_TAX = 0.02;

/** An explicit what-if replaces both the inferred seller floor and the flow. */
export function assumedOrders(spec: string) {
  const orders = new Map<string, { buyPrice: number; maxBuyPerHour: number }>();
  for (const pair of spec.split(",")) {
    const m = /^(?:minecraft:)?([a-z0-9_]+)=([\d.]+)@([\d.]+)$/.exec(pair);
    const item = `minecraft:${m?.[1]}`;
    const buyPrice = Number(m?.[2]) * (1 + MAKER_TAX);
    const maxBuyPerHour = Number(m?.[3]);
    if (!m || orders.has(item) || ![buyPrice, maxBuyPerHour].every(n => Number.isFinite(n) && n > 0)) {
      throw new Error("Specify each purchase once as item=orderPrice@itemsPerHour, e.g. kelp=47@57600.");
    }
    orders.set(item, { buyPrice, maxBuyPerHour });
  }
  return orders;
}

/** The seller fills someone else's order and pays no maker tax. */
export function assumedSales(spec: string) {
  const orders = new Map<string, { sellPrice: number; maxSellPerHour: number }>();
  for (const pair of spec.split(",")) {
    const m = /^(?:minecraft:)?([a-z0-9_]+)=([\d.]+)@([\d.]+)$/.exec(pair);
    const item = `minecraft:${m?.[1]}`;
    const sellPrice = Number(m?.[2]), maxSellPerHour = Number(m?.[3]);
    if (!m || orders.has(item) || ![sellPrice, maxSellPerHour].every(n => Number.isFinite(n) && n > 0)) {
      throw new Error("Specify each sale once as item=price@itemsPerHour, e.g. totem_of_undying=18500@120.");
    }
    orders.set(item, { sellPrice, maxSellPerHour });
  }
  return orders;
}

export const donutProfile: MarketProfile = {
  id: "donutsmp",
  name: "DonutSMP",
  currency: "$",
  channels: [
    { id: "shop", name: "Server shop (/sell): fixed worth, any amount", feeRate: 0 },
    { id: "orders", name: "Buy orders (/orders): limited by the orders' size", feeRate: 0, notes: "the order's maker pays 2 % on top; the deliverer receives the price shown" },
    { id: "auction", name: "Auction house (/ah): someone has to buy", feeRate: MAKER_TAX, notes: "the listing's maker (seller) pays 2 %; 18 listings per player" },
  ],
  notes: [
    "No API (no longer offered, 2026-12-07): prices come from captured /worth, /orders and /ah screens",
    "18 order slots and 18 auction slots per player",
  ],
};

/** One row of the market sheet */
export interface MarketRow {
  readonly item: string;
  /** Server shop worth: paid for any amount */
  readonly worth?: number;
  /** Highest buy order: what a seller receives */
  readonly orderPrice?: number;
  /** How many items the orders above the worth still take (captured; at least this many) */
  readonly orderOpen?: number;
  /** How many items the orders at that price take per day (estimate) */
  readonly orderPerDay?: number;
  /** Cheapest auction listing, per item: a sell price for a few items */
  readonly ahPrice?: number;
  /**
   * Orders at `orderPrice` were seen to fill (column `order_fills`, "yes"): the operator bought at that price. The
   * seller floor then does not raise the buy price (coal blocks: orders at 925 fill although 9 coal bring 1,080).
   */
  readonly orderFills?: boolean;
  readonly note?: string;
}

export const SHEET_COLUMNS = ["item", "name", "worth", "order_price", "order_open", "order_per_day", "ah_price", "order_fills", "note", "why"] as const;

/**
 * Parses a number as Donut shows it or a person types it: "1.2K", "$3M",
 * "45,000", "2,5" (German decimal comma), "1.5B". Empty → undefined.
 */
export function parseAmount(text: string, where: string): number | undefined {
  let t = text.trim().replace(/^\$/, "").replace(/\s/g, "");
  if (t === "" || t === "-" || t === "?") return undefined;
  const suffix = /([kmb])$/i.exec(t)?.[1]?.toLowerCase();
  if (suffix) t = t.slice(0, -1);
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
  else if (/^\d+,\d+$/.test(t)) t = t.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`${where}: "${text}" is not an amount (examples: 600, 1.2K, $3M, 2,5).`);
  const n = Number(t) * (suffix === "k" ? 1e3 : suffix === "m" ? 1e6 : suffix === "b" ? 1e9 : 1);
  return n;
}

/** Splits one CSV line; fields may be quoted ("a, b") */
function csvFields(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === ";") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

const csvQuote = (s: string) => (/[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Reads the market sheet (CSV, comma or semicolon). Columns by header name; unknown columns are kept out. */
export function parseMarketSheet(text: string, where = "market sheet"): MarketRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "" && !l.trimStart().startsWith("#"));
  if (!lines.length) return [];
  const header = csvFields(lines[0]!).map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  if (col("item") < 0) throw new Error(`${where}: the first line must be a header with an "item" column (${SHEET_COLUMNS.join(",")}).`);
  const rows: MarketRow[] = [];
  const seen = new Set<string>();
  for (let n = 1; n < lines.length; n++) {
    const f = csvFields(lines[n]!);
    const get = (name: string) => (col(name) >= 0 ? (f[col(name)] ?? "").trim() : "");
    const raw = get("item");
    if (!raw) continue;
    const item = raw.includes(":") ? raw : `minecraft:${raw}`;
    if (seen.has(item)) throw new Error(`${where}, line ${n + 1}: ${item} appears twice.`);
    seen.add(item);
    const at = `${where}, line ${n + 1} (${item})`;
    const num = (name: string) => parseAmount(get(name), `${at}, ${name}`);
    const worth = num("worth");
    const orderPrice = num("order_price");
    const orderOpen = num("order_open");
    const orderPerDay = num("order_per_day");
    const ahPrice = num("ah_price");
    const fills = get("order_fills").toLowerCase();
    if (!["", "yes", "no"].includes(fills)) throw new Error(`${at}, order_fills: write "yes" (orders at order_price were seen to fill) or leave it empty, not "${get("order_fills")}".`);
    if (fills === "yes" && orderPrice === undefined) throw new Error(`${at}: order_fills is "yes" but order_price is empty; write the price the orders filled at.`);
    const note = get("note");
    rows.push({
      item,
      ...(worth !== undefined ? { worth } : {}),
      ...(orderPrice !== undefined ? { orderPrice } : {}),
      ...(orderOpen !== undefined ? { orderOpen } : {}),
      ...(orderPerDay !== undefined ? { orderPerDay } : {}),
      ...(ahPrice !== undefined ? { ahPrice } : {}),
      ...(fills === "yes" ? { orderFills: true } : {}),
      ...(note ? { note } : {}),
    });
  }
  return rows;
}

export function formatMarketSheet(rows: readonly (MarketRow & { name?: string; why?: string })[]): string {
  const cell = (v: number | string | undefined) => (v === undefined ? "" : csvQuote(String(v)));
  const lines = [SHEET_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push([r.item.replace(/^minecraft:/, ""), r.name, r.worth, r.orderPrice, r.orderOpen, r.orderPerDay, r.ahPrice, r.orderFills ? "yes" : undefined, r.note, r.why].map(cell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Sheet rows → markets for the valuation (user, 2026-12-07):
 * - Selling: the worth (server shop, any amount); other players' top order if
 *   it pays more (limited to its daily amount; no tax for the deliverer); the
 *   cheapest auction listing less the maker's 2 % (a few items: 18 listings
 *   per player).
 * - Buying: an own buy order at the top order's price, plus the maker's 2 %
 *   tax: others' orders show
 *   that sellers fill orders at that price. Never below the worth: /sell pays
 *   the worth, so nobody fills a lower order. Without a captured order there is
 *   no buy price: whether anyone sells the item in bulk is not known (an order
 *   just above the worth would only fill if someone /sells the item).
 * - `order_fills`: the operator saw own orders at that price fill; the seller
 *   floor of the valuation does not raise it (`buyObserved`).
 */
export function marketFromRows(rows: readonly MarketRow[]): Map<string, ItemMarket> {
  const out = new Map<string, ItemMarket>();
  for (const r of rows) {
    const sell: SellTier[] = [];
    if (r.worth !== undefined) sell.push({ price: r.worth, channel: "shop" });
    // Orders that take fewer than ORDER_DEPTH items above the worth are too thin to sell or buy a farm's volume
    const deep = r.orderOpen === undefined || r.orderOpen >= ORDER_DEPTH;
    if (deep && r.orderPrice !== undefined && (r.worth === undefined || r.orderPrice > r.worth)) {
      sell.push({ price: r.orderPrice, channel: "orders", perHour: (r.orderPerDay ?? 0) / 24 });
    }
    if (r.ahPrice !== undefined) sell.push({ price: r.ahPrice * (1 - MAKER_TAX), channel: "auction", perHour: 0 });
    const buy = deep && r.orderPrice !== undefined ? Math.max(r.orderPrice, r.worth ?? 0) * (1 + MAKER_TAX) : undefined;
    out.set(r.item, {
      ...(sell.length ? { sell } : {}),
      ...(buy !== undefined ? { buy, buyChannel: "own buy order" } : {}),
      // What sellers deliver into the orders: what an own order at the top could take at most
      ...(buy !== undefined && r.orderPerDay ? { buyPerHour: r.orderPerDay / 24 } : {}),
      ...(buy !== undefined && r.orderFills ? { buyObserved: true } : {}),
    });
  }
  return out;
}

export function loadMarketSheet(path: string): MarketRow[] {
  return parseMarketSheet(readFileSync(path, "utf8"), path);
}

/** Loads Donut prices from a locally maintained file in the static format. */
export function donutPricesFromFile(path: string, feeRate = 0): StaticPriceSource {
  return StaticPriceSource.fromPath(path, feeRate);
}
export * from "./captures.js";
