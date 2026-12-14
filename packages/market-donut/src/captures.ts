/**
 * Pages written by the redstack market-capture client mod
 * (mods/market-capture): one JSON line per container page the player opened,
 * with every item's id, count and tooltip.
 *
 * DonutSMP's screens, as captured on 2026-12-07 (client 26.1.2, server 26.3):
 * - "Item Prices (Page n)" (/worth): one line "$ 6.4B" per item: the worth of one.
 * - "Orders (Page n)": "$ 62.61 each" and "895k/2.4m Delivered" per order.
 * - "Auction (Page n)": "$ 80.5K" per listing: the price of the whole stack
 *   (64 obsidian for 80.5K), sorted by that total, not per item.
 * Items the 26.1 client does not know (26.3 blocks) arrive as a stand-in item
 * named "26.3 Poplar Log"; the name says which item it is.
 * Lines with an amount that match no rule are reported, not guessed.
 */

import { readFileSync } from "node:fs";
import { type MarketRow, parseAmount } from "./index.js";

export interface CapturedItem {
  readonly slot: number;
  readonly id: string;
  readonly count: number;
  readonly tooltip: readonly string[];
  readonly contents?: readonly { readonly id: string; readonly count: number }[];
  /** Potion type, for potions */
  readonly potion?: string;
  readonly enchanted?: boolean;
}

export interface CapturedPage {
  readonly time: string;
  readonly title: string;
  readonly slots: number;
  readonly server?: string;
  readonly items: readonly CapturedItem[];
}

export type PageKind = "worth" | "orders" | "auction" | "other";

/** An order price counts for this many items at least: the sheet's order_price is where the orders reach this depth */
export const ORDER_DEPTH = 1_000;

export function parseCaptures(text: string, where = "capture"): CapturedPage[] {
  const pages: CapturedPage[] = [];
  for (const [n, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let p: CapturedPage;
    try {
      p = JSON.parse(line) as CapturedPage;
    } catch {
      throw new Error(`${where}, line ${n + 1}: not JSON.`);
    }
    if (typeof p.title !== "string" || !Array.isArray(p.items)) throw new Error(`${where}, line ${n + 1}: "title" and "items" are required.`);
    pages.push(p);
  }
  return pages;
}

export function loadCaptures(path: string): CapturedPage[] {
  return parseCaptures(readFileSync(path, "utf8"), path);
}

/** Which screen a page is from, by its title */
export function pageKind(title: string): PageKind {
  const t = title.toLowerCase();
  if (/item prices|worth/.test(t)) return "worth";
  // Only the market list: "Orders -> Your Orders", "Edit Order" and "Collect Items" are the player's own orders
  if (/^orders( \(page \d+\))?$/.test(t)) return "orders";
  if (/auction|\bah\b/.test(t)) return "auction";
  return "other";
}

const AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?\s?[kmb]?/gi;
const NUM = String.raw`\d[\d,]*(?:\.\d+)?[kmb]?`;
const PRICE_LINE = new RegExp(String.raw`^\$\s?(${NUM})$`, "i");
const EACH_LINE = new RegExp(String.raw`^\$\s?(${NUM}) each$`, "i");
const DELIVERED_LINE = new RegExp(String.raw`^(${NUM})/(${NUM}) Delivered$`, "i");

/** "$…" amounts in a tooltip line */
export function amountsIn(line: string): number[] {
  return [...line.matchAll(AMOUNT)].map((m) => parseAmount(m[0], line)).filter((n): n is number => n !== undefined);
}

/** A stand-in for an item the client's version does not have: "26.3 Poplar Log" */
const STAND_IN = /^\d+\.\d+(?:\.\d+)? (.+)$/;

const ROMAN: Readonly<Record<string, number>> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };
const snake = (name: string) => name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Orders omit the version prefix and pluralize names. Restrict these aliases
 * to known replacement families: ordinary item names do not identify an ID. */
function orderAlias(name: string): string | undefined {
  if (STAND_IN.test(name)) return;
  if (/^Buckets? of Sulfur Cube$/.test(name)) return "minecraft:sulfur_cube_bucket";
  if (!/\b(Cinnabar|Sulfur|Poplar|Straw Beds?|Shelf Mushrooms?|Red Shrubs?|Cushions?|(?:Concrete|Wool) (?:Slabs?|Stairs))\b/.test(name)) return;
  const id = snake(name).replace(/_shelves$/, "_shelf")
    .replace(/_(slab|wall|log|sign|sapling|bed|mushroom|shrub|cushion|spike)s$/, "_$1");
  return `minecraft:${id}`;
}

/**
 * The item a captured stack stands for, as the sheet writes it:
 * - a stand-in for a newer item ("26.3 Poplar Log") → that item,
 * - a potion → "minecraft:potion{swiftness}",
 * - an enchanted book with one enchantment → "minecraft:enchanted_book{sharpness_5}",
 * - a shulker box holding one kind of item → that item,
 * - other enchanted items, mixed boxes → undefined (not a plain item's price).
 */
export function capturedItemId(i: CapturedItem): string | undefined {
  const name = i.tooltip[0] ?? "";
  const standIn = STAND_IN.exec(name);
  if (standIn) return `minecraft:${snake(standIn[1]!)}`;
  if (i.potion) return `${i.id}{${i.potion.replace(/^minecraft:/, "")}}`;
  if (i.id === "minecraft:enchanted_book") {
    const m = /^(.+?) (I|II|III|IV|V|VI|VII|VIII|IX|X)$/.exec(i.tooltip[1] ?? "");
    const next = i.tooltip[2] ?? "";
    if (!m || /^[A-Z][a-z' ]+ (I|II|III|IV|V|VI|VII|VIII|IX|X)$/.test(next)) return undefined;
    return `minecraft:enchanted_book{${snake(m[1]!)}_${ROMAN[m[2]!]}}`;
  }
  if (i.enchanted) return undefined;
  if (i.contents?.length) {
    const kinds = new Set(i.contents.map((c) => c.id));
    return kinds.size === 1 ? [...kinds][0]! : undefined;
  }
  return i.id;
}

export interface CapturedPrice {
  readonly item: string;
  readonly kind: Exclude<PageKind, "other">;
  /** Per item */
  readonly price: number;
  /** Orders: how many items the order still takes */
  readonly open?: number;
  /** Orders: how many items it took so far, and its size ("895k/2.4m Delivered"): tell one order from another between captures */
  readonly delivered?: number;
  readonly size?: number;
  readonly time: string;
  /** Page title and slot: the same order seen on a page opened twice is one order */
  readonly at: string;
  /** The id was read from a stand-in's name ("26.3 Poplar Log"), not from the item */
  readonly fromName?: boolean;
}

/** Finite sell opportunities. A moving or reopened order is not new demand.
 * The UI has no order ID. Collapse indistinguishable orders conservatively. */
export function orderBook(prices: readonly CapturedPrice[]) {
  const orders = prices.filter(p => p.kind === "orders" && p.size !== undefined && p.open !== undefined);
  if (!orders.length) throw new Error("Capture order pages with prices and remaining quantities.");
  const latest = new Map<string, CapturedPrice>();
  const times = orders.map(p => p.time).sort();
  const day = times.at(-1)!.slice(0, 10);
  for (const p of orders) {
    if (!p.time.startsWith(day)) continue;
    const key = `${p.item}|${p.price}|${p.size}`;
    const prev = latest.get(key);
    if (!prev || p.open! < prev.open!) latest.set(key, p);
  }
  const byItem = new Map<string, Map<number, number>>();
  for (const p of latest.values()) {
    const open = Math.floor(p.open!);
    if (open <= 0 || p.price <= 0) continue;
    const tiers = byItem.get(p.item) ?? new Map<number, number>();
    tiers.set(p.price, (tiers.get(p.price) ?? 0) + open);
    byItem.set(p.item, tiers);
  }
  const tiers = new Map([...byItem].map(([item, levels]) =>
    [item, [...levels].sort(([a], [b]) => b - a).map(([price, count]) => ({ price, count }))]));
  return { from: times.find(t => t.startsWith(day))!, to: times.at(-1)!, tiers };
}

export interface CaptureReading {
  readonly prices: readonly CapturedPrice[];
  /** Tooltip lines with an amount that no rule read, per page title */
  readonly unread: ReadonlyMap<string, readonly string[]>;
  readonly pages: ReadonlyMap<string, { readonly kind: PageKind; readonly count: number }>;
  /** Stacks with a price that stand for no plain item (enchanted gear, mixed boxes), per kind */
  readonly skipped: ReadonlyMap<PageKind, number>;
}

function priceOf(kind: Exclude<PageKind, "other">, i: CapturedItem): { price: number; open?: number; delivered?: number; size?: number } | undefined {
  const lines = i.tooltip.slice(1);
  if (kind === "orders") {
    const each = lines.map((l) => EACH_LINE.exec(l)).find(Boolean);
    const done = lines.map((l) => DELIVERED_LINE.exec(l)).find(Boolean);
    if (!each) return undefined;
    const price = parseAmount(each[1]!, "order price")!;
    if (!done) return { price };
    const size = parseAmount(done[2]!, "order size")!;
    const delivered = parseAmount(done[1]!, "delivered")!;
    return { price, open: Math.max(0, size - delivered), delivered, size };
  }
  const m = lines.map((l) => PRICE_LINE.exec(l)).find(Boolean);
  if (!m) return undefined;
  const total = parseAmount(m[1]!, "price")!;
  if (kind === "worth") return { price: total };
  const inside = i.contents?.length ? i.contents.reduce((t, c) => t + c.count, 0) : i.count;
  return { price: total / inside };
}

export function readCaptures(pages: readonly CapturedPage[]): CaptureReading {
  const prices: CapturedPrice[] = [];
  const unread = new Map<string, string[]>();
  const kinds = new Map<string, { kind: PageKind; count: number }>();
  const skipped = new Map<PageKind, number>();
  for (const p of pages) {
    const kind = pageKind(p.title);
    const k = kinds.get(p.title) ?? { kind, count: 0 };
    k.count++;
    kinds.set(p.title, k);
    if (kind === "other") continue;
    for (const i of p.items) {
      const found = priceOf(kind, i);
      if (!found) {
        const lines = i.tooltip.filter((l) => amountsIn(l).length > 0);
        if (lines.length) unread.set(p.title, [...(unread.get(p.title) ?? []), ...lines].slice(0, 12));
        continue;
      }
      const alias = kind === "orders" && !i.enchanted ? orderAlias(i.tooltip[0] ?? "") : undefined;
      const item = alias ?? capturedItemId(i);
      if (!item) {
        skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
        continue;
      }
      const fromName = !!alias || STAND_IN.test(i.tooltip[0] ?? "");
      prices.push({ item, kind, price: found.price, ...(found.open !== undefined ? { open: found.open } : {}), ...(found.delivered !== undefined ? { delivered: found.delivered, size: found.size! } : {}), time: p.time, at: `${p.title}#${i.slot}`, ...(fromName ? { fromName } : {}) });
    }
  }
  return { prices, unread, pages: kinds, skipped };
}

/** Items delivered into an item's buy orders per hour, measured between captures */
export interface OrderFlow {
  /** Delivered to orders seen in both captures, plus all an order new since the first capture took */
  readonly low: number;
  /** Plus what orders that vanished still took: filled (counts) or cancelled (does not); the capture cannot tell */
  readonly high: number;
  /** Hours between the first and last capture */
  readonly hours: number;
  readonly captures: number;
  /** Two captures in a row were searches for the item, so new and vanished orders count. Otherwise only growth is seen: far too low */
  readonly complete: boolean;
}

/** Captures of one item's orders more than this apart are separate snapshots */
const SNAPSHOT_GAP_MS = 10 * 60_000;
/** A flow over a shorter span is mostly rounding ("1.5m Delivered" hides 100k): not written to the sheet */
export const MIN_FLOW_HOURS = 2;

/**
 * How fast sellers fill an item's buy orders, from two or more captures of its
 * order list. An order is known by price and size ("$ 377 each", "…/1m");
 * orders that look the same are paired by what they took, smallest first:
 * - seen both times: what "Delivered" grew by;
 * - new: all it took, but only when both captures were a search for this item
 *   (most orders on their pages are for it) and the order is priced where the
 *   first capture's pages reached. In the general order list an order missing
 *   from one capture may just be on a page that was not opened;
 * - gone: likewise, and what it still took counts only in `high`, because a
 *   cancelled order looks the same as a filled one.
 * Orders at or below the worth are left out: /sell pays the worth, so they
 * fill only by accident.
 */
export function orderFlows(prices: readonly CapturedPrice[], worth: (item: string) => number | undefined = () => undefined,
  fullScans = false): Map<string, OrderFlow> {
  type Snapshot = { time: number; orders: Map<string, Map<string, number>>; lowest: number; pages: Set<string> };
  const page = (p: CapturedPrice) => `${p.time} ${p.at.split("#")[0]}`;
  // Order entries per page and item: was a page a search for the item?
  const onPage = new Map<string, Map<string, number>>();
  const byItem = new Map<string, CapturedPrice[]>();
  for (const p of prices) {
    if (p.kind !== "orders") continue;
    const m = onPage.get(page(p)) ?? new Map<string, number>();
    m.set(p.item, (m.get(p.item) ?? 0) + 1);
    onPage.set(page(p), m);
    if (p.delivered !== undefined) byItem.set(p.item, [...(byItem.get(p.item) ?? []), p]);
  }
  const searched = (s: Snapshot, item: string) => {
    let mine = 0;
    let all = 0;
    for (const pg of s.pages) for (const [i, n] of onPage.get(pg) ?? []) (all += n), i === item && (mine += n);
    return mine * 2 >= all;
  };
  const out = new Map<string, OrderFlow>();
  for (const [item, list] of byItem) {
    const w = worth(item) ?? Number.NEGATIVE_INFINITY;
    list.sort((x, y) => Date.parse(x.time) - Date.parse(y.time));
    const snaps: Snapshot[] = [];
    let last = Number.NEGATIVE_INFINITY;
    for (const p of list) {
      const t = Date.parse(p.time);
      if (t - last > SNAPSHOT_GAP_MS) snaps.push({ time: t, orders: new Map(), lowest: Number.POSITIVE_INFINITY, pages: new Set() });
      last = t;
      const s = snaps[snaps.length - 1]!;
      s.lowest = Math.min(s.lowest, p.price);
      s.pages.add(page(p));
      if (p.price <= w) continue;
      // The same slot of the same page seen again is the same order
      const same = s.orders.get(`${p.price}|${p.size}`) ?? new Map<string, number>();
      same.set(p.at, Math.max(same.get(p.at) ?? 0, p.delivered!));
      s.orders.set(`${p.price}|${p.size}`, same);
    }
    if (snaps.length < 2) continue;
    let low = 0;
    let gone = 0;
    let anyComplete = false;
    for (let n = 1; n < snaps.length; n++) {
      const a = snaps[n - 1]!;
      const b = snaps[n]!;
      const complete = fullScans || (searched(a, item) && searched(b, item));
      anyComplete ||= complete;
      for (const key of new Set([...a.orders.keys(), ...b.orders.keys()])) {
        const price = Number(key.split("|")[0]);
        const size = Number(key.split("|")[1]);
        const before = [...(a.orders.get(key)?.values() ?? [])].sort((x, y) => x - y);
        const after = [...(b.orders.get(key)?.values() ?? [])].sort((x, y) => x - y);
        const paired = Math.min(before.length, after.length);
        for (let i = 0; i < paired; i++) low += Math.max(0, after[i]! - before[i]!);
        if (!complete) continue;
        if (price >= a.lowest) for (const d of after.slice(paired)) low += d;
        if (price >= b.lowest) for (const d of before.slice(paired)) gone += size - d;
      }
    }
    const hours = (snaps[snaps.length - 1]!.time - snaps[0]!.time) / 3_600_000;
    out.set(item, { low: low / hours, high: (low + gone) / hours, hours, captures: snaps.length, complete: anyComplete });
  }
  return out;
}

/**
 * Captured prices into sheet rows, from the newest capture day of each kind:
 * - worth as listed,
 * - orders: the price at which the orders take ORDER_DEPTH items, or a quarter
 *   hour of the measured flow when that is more (or the
 *   lowest when they take fewer), and how many items the orders above the
 *   worth take together (a lower bound when not every order page was opened),
 * - auction: the cheapest listing per item,
 * - order_per_day: the measured flow into the orders (`orderFlows`, its lower
 *   bound) when the captures show the order list at least MIN_FLOW_HOURS apart.
 * Other columns are kept.
 */
export function mergeCaptured(rows: readonly MarketRow[], prices: readonly CapturedPrice[], fullScans = false): { rows: MarketRow[]; changed: string[] } {
  type Row = { -readonly [K in keyof MarketRow]: MarketRow[K] };
  const by = new Map<string, Row>(rows.map((r) => [r.item, { ...r }]));
  const changed: string[] = [];
  const day = new Map<string, string>();
  for (const p of prices) {
    const d = fullScans ? p.time : p.time.slice(0, 10);
    if ((day.get(`${p.kind} ${p.item}`) ?? "") < d) day.set(`${p.kind} ${p.item}`, d);
  }
  const current = prices.filter((p) => (fullScans ? p.time : p.time.slice(0, 10)) === day.get(`${p.kind} ${p.item}`));
  const set = (item: string, field: "worth" | "orderPrice" | "orderOpen" | "ahPrice", value: number, d: string) => {
    const r = by.get(item) ?? { item };
    if (r[field] !== value) changed.push(`${item.replace(/^minecraft:/, "")}: ${field} ${r[field] ?? "–"} → ${value}`);
    // An observed fill was at the old price: it says nothing about the new one
    if (field === "orderPrice" && r.orderPrice !== value && r.orderFills) {
      delete r.orderFills;
      changed.push(`${item.replace(/^minecraft:/, "")}: order_fills cleared (seen at ${r.orderPrice}, not at ${value})`);
    }
    r[field] = value;
    r.note = `capture ${d}`;
    by.set(item, r);
  };
  // Worth first: the orders' open amount counts only orders above it
  for (const p of current) if (p.kind === "worth") set(p.item, "worth", p.price, p.time.slice(0, 10));
  const orders = new Map<string, CapturedPrice[]>();
  const auction = new Map<string, CapturedPrice>();
  for (const p of current) {
    if (p.kind === "orders") orders.set(p.item, [...(orders.get(p.item) ?? []), p]);
    if (p.kind === "auction" && (!auction.has(p.item) || p.price < auction.get(p.item)!.price)) auction.set(p.item, p);
  }
  // Measured flows (worths are set): where they are known, the depth is a quarter hour of flow, because orders
  // ahead of an own order that fill within minutes do not set what it pays
  const flows = new Map([...orderFlows(prices, (i) => by.get(i)?.worth, fullScans)].filter(([, f]) => f.hours >= MIN_FLOW_HOURS && f.complete));
  for (const [item, list] of orders) {
    const depth = Math.max(ORDER_DEPTH, (flows.get(item)?.low ?? 0) / 4);
    // A page opened twice shows the same orders again, and in the general list an order can move to the next page
    // while the player turns pages: one per price, size and delivered amount (or per page slot without those)
    const unique = [...new Map(list.map((o) => [o.size !== undefined ? `${o.price} ${o.size} ${o.delivered}` : `${o.at} ${o.price} ${o.open}`, o])).values()];
    const taking = unique.filter((o) => o.open === undefined || o.open > 0);
    if (!taking.length) continue;
    const worth = by.get(item)?.worth;
    const d = taking[0]!.time.slice(0, 10);
    // The price at which the orders take at least ORDER_DEPTH items: a single order for 1 stone pressure plate at
    // 2,000 is not what stone sells for (it raised stone's seller floor to 2,000 and a farm's build cost to 13.8 M)
    taking.sort((x, y) => y.price - x.price);
    let cumulative = 0;
    let depthPrice = taking[taking.length - 1]!.price;
    for (const o of taking) {
      cumulative += o.open ?? 0;
      if (cumulative >= depth) {
        depthPrice = o.price;
        break;
      }
    }
    set(item, "orderPrice", depthPrice, d);
    set(item, "orderOpen", taking.filter((o) => worth === undefined || o.price > worth).reduce((t, o) => t + (o.open ?? 0), 0), d);
  }
  for (const [item, p] of auction) set(item, "ahPrice", Math.round(p.price * 100) / 100, p.time.slice(0, 10));
  for (const [item, f] of flows) {
    const r = by.get(item);
    if (!r) continue;
    const perDay = Math.round(f.low * 24);
    if (r.orderPerDay !== perDay) changed.push(`${item.replace(/^minecraft:/, "")}: orderPerDay ${r.orderPerDay ?? "–"} → ${perDay}`);
    r.orderPerDay = perDay;
    const k = (n: number) => (n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
    r.note = `${(r.note ?? "").replace(/; flow .*$/, "")}; flow ${k(f.low)}–${k(f.high)}/h over ${Math.round(f.hours)} h`.replace(/^; /, "");
  }
  return { rows: [...by.values()], changed };
}

/** Explicit full-market mode. Take the last page-1 run from each file so
 * earlier searches do not count as additional orders. Contiguous pages are
 * necessary but only the caller knows whether they reached the end. */
export function orderScanPair(before: readonly CapturedPage[], after: readonly CapturedPage[]) {
  function scan(pages: readonly CapturedPage[]) {
    const orders = pages.filter(p => pageKind(p.title) === "orders");
    const start = orders.map(p => p.title).lastIndexOf("Orders (Page 1)");
    if (start < 0) throw new Error("Supply a full order scan starting on page 1.");
    const run = new Map<number, CapturedPage>();
    for (const p of orders.slice(start)) {
      const n = Number(p.title.match(/\d+/)?.[0]);
      if (n !== run.size && n !== run.size + 1) throw new Error(`Expected order page ${run.size + 1}, got ${p.title}.`);
      run.set(n, p);
    }
    if (run.size < 2) throw new Error("Supply the entire order list, not a single page.");
    const time = new Date(run.get(1)!.time).toISOString();
    const reading = readCaptures([...run.values()]);
    if (reading.unread.size || !reading.prices.length || reading.prices.some(p => p.delivered === undefined)) {
      throw new Error("Check the order tooltips: each scan needs readable prices and delivery counts.");
    }
    const unique = new Map(reading.prices.map(p => [`${p.item}|${p.price}|${p.size}|${p.delivered}`, { ...p, time }]));
    return { time, pages: run.size, prices: [...unique.values()] };
  }
  const a = scan(before), b = scan(after);
  const hours = (Date.parse(b.time) - Date.parse(a.time)) / 3_600_000;
  if (hours < MIN_FLOW_HOURS) throw new Error(`Supply scans in chronological order at least ${MIN_FLOW_HOURS} hours apart.`);
  return { a, b, hours };
}

/** Lower-bound delivery rate into orders at or above the specified bid.
 * Keep lower orders in both snapshots to establish coverage and elapsed time. */
export function priceBandFlows(pair: ReturnType<typeof orderScanPair>, bids: ReadonlyMap<string, number>) {
  return orderFlows([...pair.a.prices, ...pair.b.prices], i => (bids.get(i) ?? Infinity) - 1e-8, true);
}

export function compareOrderScans(rows: readonly MarketRow[], before: readonly CapturedPage[], after: readonly CapturedPage[]) {
  const { a, b, hours } = orderScanPair(before, after);
  const active = new Set(b.prices.filter(p => p.open! > 0).map(p => p.item));
  const base = rows.map(({ item, worth, ahPrice }) => ({ item, worth, ahPrice }));
  const prices = [...a.prices, ...b.prices].filter(p => active.has(p.item));
  const result = mergeCaptured(base, prices, true);
  return { rows: result.rows, pages: [a.pages, b.pages], hours, active: active.size };
}
