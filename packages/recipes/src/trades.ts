/**
 * Villager and wandering-trader trades as conversions, read from the game's
 * data (`data/minecraft/villager_trade/<profession>/<level>/<trade>.json` in
 * 26.3; the wandering trader's are directly under `wandering_trader/`).
 *
 * The prices are the base prices. In game they move: demand raises them after
 * a trade is used up, reputation (curing a zombie villager, Hero of the
 * Village) lowers them, by `reputation_discount` per point. A trade can be
 * used `max_uses` times per restock; a villager restocks at its workstation
 * up to twice a day. Trading needs a player at the villager, so it is never
 * "automatic" (not AFK).
 */

import type { Conversion } from "@redstack/economy";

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

const count = (s: Stack) => (typeof s.count === "number" ? s.count : 1);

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
    inputs.push({ options: [id], count: count(s) });
  }
  const out = stackId(gives);
  if (!out) return { skipped: "villager trade (components)" };
  const maxUses = typeof t.max_uses === "number" ? t.max_uses : undefined;
  const where = trader === "wandering_trader" ? "wandering trader (random visits)" : `${trader.replace(/_/g, " ")}, level ${level}`;
  const variant = t.merchant_predicate !== undefined ? "; only some villager types (biome)" : "";
  return {
    id: `trade:${path}`,
    kind: "trading",
    inputs,
    outputs: { [out]: count(gives) },
    automatic: false,
    basis: "game-data",
    note: `${where}; base price${maxUses !== undefined ? `, ${maxUses} uses per restock` : ""}${variant}; needs a player`,
  };
}
