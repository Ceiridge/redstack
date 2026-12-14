import type { Conversion } from "@redstack/economy";

interface Entry {
  type: string;
  name: string;
  weight?: number;
  modifier?: { type: string; id?: string; count?: number | { type: string; min: number; max: number } };
  conditions?: unknown;
  functions?: unknown;
}

/** Expected yield per gold ingot. Keep unpriced enchantments in the denominator. */
export function piglinBarter(text: string): Conversion {
  const { pools } = JSON.parse(text) as { pools: { rolls: number; entries: Entry[]; conditions?: unknown }[] };
  const pool = pools[0];
  if (pools.length !== 1 || pool?.rolls !== 1 || pool.conditions || !pool.entries.length) {
    throw new Error("Check the piglin table: expected one unconditional roll.");
  }
  const total = pool.entries.reduce((n, e) => n + (e.weight ?? 1), 0);
  const outputs: Record<string, number> = {};
  let omitted = 0;
  for (const e of pool.entries) {
    const w = e.weight ?? 1;
    const m = e.modifier;
    let item = e.name, count = 1;
    if (e.type !== "minecraft:item" || !item || e.conditions || e.functions || !Number.isSafeInteger(w) || w < 1) {
      throw new Error(`Unsupported piglin entry: ${JSON.stringify(e)}`);
    }
    if (m?.type === "minecraft:enchant_randomly") {
      omitted += w;
      continue;
    }
    if (m?.type === "minecraft:set_potion" && m.id) item += `{${m.id.replace(/^minecraft:/, "")}}`;
    else if (m?.type === "minecraft:set_count") {
      const n = m.count;
      if (typeof n === "number") count = n;
      else if (n?.type === "minecraft:uniform") count = (n.min + n.max) / 2;
      else throw new Error(`Unsupported piglin count for ${item}.`);
    } else if (m) throw new Error(`Unsupported piglin modifier: ${m.type}.`);
    if (!Number.isFinite(count) || count <= 0) throw new Error(`Invalid piglin count for ${item}.`);
    outputs[item] = (outputs[item] ?? 0) + w * count / total;
  }
  return {
    id: "mechanic:barter", kind: "bartering", inputs: [{ options: ["minecraft:gold_ingot"], count: 1 }],
    outputs, automatic: true, mixed: true, basis: "game-data",
    note: `Expected drops per ingot. Random enchantments omitted: ${omitted}/${total} weight.`,
  };
}
