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
  readonly time: string;
  /** Page title and slot: the same order seen on a page opened twice is one order */
  readonly at: string;
  /** The id was read from a stand-in's name ("26.3 Poplar Log"), not from the item */
  readonly fromName?: boolean;
}

export interface CaptureReading {
  readonly prices: readonly CapturedPrice[];
  /** Tooltip lines with an amount that no rule read, per page title */
  readonly unread: ReadonlyMap<string, readonly string[]>;
  readonly pages: ReadonlyMap<string, { readonly kind: PageKind; readonly count: number }>;
  /** Stacks with a price that stand for no plain item (enchanted gear, mixed boxes), per kind */
  readonly skipped: ReadonlyMap<PageKind, number>;
}

function priceOf(kind: Exclude<PageKind, "other">, i: CapturedItem): { price: number; open?: number } | undefined {
  const lines = i.tooltip.slice(1);
  if (kind === "orders") {
    const each = lines.map((l) => EACH_LINE.exec(l)).find(Boolean);
    const done = lines.map((l) => DELIVERED_LINE.exec(l)).find(Boolean);
    if (!each) return undefined;
    const price = parseAmount(each[1]!, "order price")!;
    if (!done) return { price };
    const open = parseAmount(done[2]!, "order size")! - parseAmount(done[1]!, "delivered")!;
    return { price, open: Math.max(0, open) };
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
      const item = capturedItemId(i);
      if (!item) {
        skipped.set(kind, (skipped.get(kind) ?? 0) + 1);
        continue;
      }
      const fromName = STAND_IN.test(i.tooltip[0] ?? "");
      prices.push({ item, kind, price: found.price, ...(found.open !== undefined ? { open: found.open } : {}), time: p.time, at: `${p.title}#${i.slot}`, ...(fromName ? { fromName } : {}) });
    }
  }
  return { prices, unread, pages: kinds, skipped };
}

/**
 * Captured prices into sheet rows, from the newest capture day of each kind:
 * - worth as listed,
 * - orders: the price at which the orders take ORDER_DEPTH items (or the
 *   lowest when they take fewer), and how many items the orders above the
 *   worth take together (a lower bound when not every order page was opened),
 * - auction: the cheapest listing per item.
 * Other columns are kept.
 */
export function mergeCaptured(rows: readonly MarketRow[], prices: readonly CapturedPrice[]): { rows: MarketRow[]; changed: string[] } {
  type Row = { -readonly [K in keyof MarketRow]: MarketRow[K] };
  const by = new Map<string, Row>(rows.map((r) => [r.item, { ...r }]));
  const changed: string[] = [];
  const day = new Map<string, string>();
  for (const p of prices) {
    const d = p.time.slice(0, 10);
    if ((day.get(`${p.kind} ${p.item}`) ?? "") < d) day.set(`${p.kind} ${p.item}`, d);
  }
  const current = prices.filter((p) => p.time.slice(0, 10) === day.get(`${p.kind} ${p.item}`));
  const set = (item: string, field: "worth" | "orderPrice" | "orderOpen" | "ahPrice", value: number, d: string) => {
    const r = by.get(item) ?? { item };
    if (r[field] !== value) changed.push(`${item.replace(/^minecraft:/, "")}: ${field} ${r[field] ?? "–"} → ${value}`);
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
  for (const [item, list] of orders) {
    // A page opened twice shows the same orders again: one per page slot, price and amount
    const unique = [...new Map(list.map((o) => [`${o.at} ${o.price} ${o.open}`, o])).values()];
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
      if (cumulative >= ORDER_DEPTH) {
        depthPrice = o.price;
        break;
      }
    }
    set(item, "orderPrice", depthPrice, d);
    set(item, "orderOpen", taking.filter((o) => worth === undefined || o.price > worth).reduce((t, o) => t + (o.open ?? 0), 0), d);
  }
  for (const [item, p] of auction) set(item, "ahPrice", Math.round(p.price * 100) / 100, p.time.slice(0, 10));
  return { rows: [...by.values()], changed };
}
