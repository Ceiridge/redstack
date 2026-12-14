/**
 * Villager and wandering-trader trades as conversions, read from the game's
 * data (`data/minecraft/villager_trade/<profession>/<level>/<trade>.json` in
 * 26.3; the wandering trader's are directly under `wandering_trader/`).
 *
 * parseTrade reads base prices. tradeOffers prices the selected offers for
 * one player and caps their sustained supply. See docs/TRADING.md for the
 * 26.3 server methods and the limits of a fixed-price workshop plan.
 */

import type { Conversion } from "@redstack/economy";
import { itemFacts } from "@redstack/mechanics";

type Json = Record<string, unknown>;

interface Stack {
  readonly id?: unknown;
  readonly count?: unknown;
  readonly components?: Readonly<Record<string, unknown>>;
}

/** A trade's item as an id: plain, or a potion with its contents (water bottles) */
function stackId(s: Stack): string | undefined {
  if (typeof s.id !== "string") return undefined;
  const keys = Object.keys(s.components ?? {});
  if (!keys.length) return s.id;
  const potion = (s.components?.["minecraft:potion_contents"] as { potion?: unknown } | undefined)?.potion;
  if (keys.length === 1 && typeof potion === "string") return `${s.id}{${potion.replace(/^minecraft:/, "")}}`;
  return undefined;
}

function count(s: Stack): number | undefined {
  if (s.count === undefined) return 1;
  return typeof s.count === "number" && Number.isSafeInteger(s.count) && s.count > 0 ? s.count : undefined;
}

function stackLimit(id: string): number {
  return itemFacts(id.split("{")[0]!).maxStackSize;
}

/** One trade file; `path` is relative to villager_trade/, without ".json" (e.g. "farmer/1/wheat_emerald") */
export function parseTrade(path: string, t: Json): Conversion | { skipped: string } {
  const parts = path.split("/");
  const trader = parts[0]!;
  const level = parts.length > 2 ? Number(parts[1]) : undefined;
  // Items with random enchantments, maps to a structure, dyed armour: other components than the item id says
  if (t.given_item_modifier !== undefined) return { skipped: "villager trade (random components)" };
  const wants = t.wants as Stack | undefined;
  const gives = t.gives as Stack | undefined;
  if (!wants || !gives) throw new Error(`villager trade ${path}: "wants" and "gives" are required.`);
  const inputs: { options: string[]; count: number }[] = [];
  for (const s of [wants, t.additional_wants as Stack | undefined]) {
    if (!s) continue;
    const id = stackId(s);
    if (!id) return { skipped: "villager trade (components)" };
    const n = count(s);
    if (n === undefined) return { skipped: "villager trade (variable count)" };
    // TradeCost.toItemCost clamps even the base cost (two writable books become one).
    inputs.push({ options: [id], count: Math.min(n, stackLimit(id)) });
  }
  const out = stackId(gives);
  if (!out) return { skipped: "villager trade (components)" };
  const quantity = count(gives);
  if (quantity === undefined) return { skipped: "villager trade (variable count)" };
  // VillagerTrade.CODEC defaults apply only to absent fields, not loot providers.
  const maxUses = t.max_uses === undefined ? 4 : t.max_uses;
  const priceMultiplier = t.reputation_discount === undefined ? 0 : t.reputation_discount;
  if (typeof maxUses !== "number" || !Number.isSafeInteger(maxUses) || maxUses < 1 ||
      typeof priceMultiplier !== "number" || !Number.isFinite(priceMultiplier) || priceMultiplier < 0) {
    return { skipped: "villager trade (unknown stock or price)" };
  }
  const villager = trader !== "wandering_trader" && /^[a-z_]+\/[1-5]\/[a-z0-9_]+$/.test(path);
  const where = trader === "wandering_trader" ? "wandering trader (random visits)" : `${trader.replace(/_/g, " ")}, level ${level}`;
  const variant = t.merchant_predicate !== undefined ? "; only some villager types (biome)" : "";
  return {
    id: `trade:${path}`,
    kind: "trading",
    inputs,
    outputs: { [out]: quantity },
    ...(villager && { trade: { maxUses, priceMultiplier } }),
    automatic: false,
    basis: "game-data",
    note: `${where}; base price, ${maxUses} uses${villager ? " per restock" : ""}${variant}; needs a player`,
  };
}

export interface TradeOffer {
  /** Full conversion id, e.g. trade:librarian/1/paper_emerald. */
  readonly id: string;
  /** Villagers with this unlocked offer at the same price. */
  readonly count: number;
  /** Average successful workstation restocks per villager per game day, from 0 to 2. */
  readonly restocksPerDay: number;
  /** Limit purchases to control demand. Defaults to the offer's max_uses. */
  readonly usesPerRestock?: number;
  /** Average game ticks per second, up to the vanilla default of 20. */
  readonly ticksPerSecond?: number;
  /** Count in the first payment slot, or the state used to estimate it. Hero I = 1. */
  readonly price:
    | { readonly basis: "measured"; readonly count: number; readonly source: string }
    | { readonly basis: "estimate"; readonly demand: number; readonly reputation: number; readonly heroLevel?: number };
}

function integer(name: string, value: number, min = -2147483648, max = 2147483647): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Set ${name} to a whole number from ${min} to ${max}.`);
  }
}

/** MerchantOffer.updateDemand runs before Villager.restock resets the use counter. */
export function tradeDemandAfterRestock(trade: Conversion, demand: number, uses: number): number {
  if (!trade.trade) throw new Error(`${trade.id}: use a villager trade with known stock.`);
  integer("demand", demand);
  integer("uses", uses, 0, trade.trade.maxUses);
  return (demand + 2 * uses - trade.trade.maxUses) | 0;
}

function quote(trade: Conversion, offer: TradeOffer, uses: number) {
  const first = trade.inputs[0]!;
  const limit = stackLimit(first.options[0]!);
  const p = offer.price;
  if (p?.basis === "measured") {
    integer("observed price", p.count, 1, limit);
    if (typeof p.source !== "string" || !p.source.trim()) throw new Error(`${trade.id}: cite the observed price in price.source.`);
    return { count: p.count, note: `observed ${p.count} (${p.source})` };
  }
  if (p?.basis !== "estimate") throw new Error(`${trade.id}: specify a measured price or estimate demand and reputation.`);
  const next = tradeDemandAfterRestock(trade, p.demand, uses);
  integer("reputation", p.reputation);
  const hero = p.heroLevel ?? 0;
  integer("heroLevel", hero, 0, 256);

  // MerchantOffer.getModifiedCostCount and Villager.updateSpecialPrices use Java floats.
  const f = Math.fround;
  const multiplier = f(trade.trade!.priceMultiplier);
  const scaled = (n: number) => Math.floor(f(f(n) * multiplier));
  const surcharge = Math.max(0, scaled(Math.imul(first.count, p.demand)));
  const discount = hero ? Math.max(1, Math.floor(first.count * f(f(0.3) + 0.0625 * (hero - 1)))) : 0;
  const count = Math.min(limit, Math.max(1, first.count + surcharge - scaled(p.reputation) - discount));
  return { count, note: `estimated ${count} (demand ${p.demand}, reputation ${p.reputation}, Hero ${hero}); demand after ${uses} uses and restock: ${next}` };
}

/** Only selected offers. Stock limits are shared across sites. The workshop budgets player time separately. */
export function tradeOffers(conversions: readonly Conversion[], offers: readonly TradeOffer[]): Conversion[] {
  const catalog = new Map(conversions.filter(c => c.kind === "trading" && c.trade && c.maxRunsPerHour === undefined)
    .map(c => [c.id, c]));
  const seen = new Set<string>();
  return offers.map(offer => {
    const { id, count, restocksPerDay } = offer;
    const trade = catalog.get(id);
    if (!trade || !trade.trade) throw new Error(`${id}: select a known villager trade. Wandering traders cannot restock.`);
    if (seen.has(id)) throw new Error(`${id}: combine villagers in one offer count.`);
    seen.add(id);
    integer(`${id} count`, count, 1);
    const uses = offer.usesPerRestock ?? trade.trade.maxUses;
    integer(`${id} usesPerRestock`, uses, 1, trade.trade.maxUses);
    if (!Number.isFinite(restocksPerDay) || restocksPerDay < 0 || restocksPerDay > 2) {
      throw new Error(`${id}: set restocksPerDay from 0 to 2.`);
    }
    const tps = offer.ticksPerSecond ?? 20;
    if (!Number.isFinite(tps) || tps <= 0 || tps > 20) throw new Error(`${id}: set ticksPerSecond above 0 and at most 20.`);
    const price = quote(trade, offer, uses);
    // SharedConstants.TICKS_PER_GAME_DAY. Initial stock does not recur.
    const daysPerHour = tps * 3600 / 24000;
    return {
      ...trade,
      automatic: false,
      inputs: [{ ...trade.inputs[0]!, count: price.count }, ...trade.inputs.slice(1)],
      maxRunsPerHour: count * uses * restocksPerDay * daysPerHour,
      basis: offer.price.basis,
      note: `${price.note}; villagers: ${count}, uses per restock: ${uses}, restocks/day: ${restocksPerDay} at ${tps} TPS; needs a player`,
    };
  });
}
