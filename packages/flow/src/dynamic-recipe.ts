import type { DynamicRecipe, RecipeAmount } from "./dynamic.js";

interface Inventory {
  readonly b: { readonly id: string; readonly storage?: boolean };
  readonly admitted: ReadonlyMap<string, number>;
  available(item: string): number;
  fits(delta: ReadonlyMap<string, number>): boolean;
}

/** Avoid an extra fuel item (or a missing product) at a floating-point boundary. */
export function snap(n: number) {
  const nearest = Math.round(n);
  return Math.abs(n - nearest) <= 2 * Number.EPSILON * n ? nearest : n;
}

function cumulative(amount: number, runs: number, round: (n: number) => number) {
  const total = round(snap(amount * runs));
  if (!Number.isSafeInteger(total)) throw new Error("Recipe total exceeds the safe integer range.");
  return total;
}

/** Prepare one run without mutating inventory. A failed attempt uses no fuel or clock credit. */
export function compileRecipe<Q extends Inventory>(recipe: DynamicRecipe, get: (id: string) => Q) {
  const { id, share = 1 } = recipe;
  if (!(share > 0 && share <= 1)) throw new Error(`${id}: use a share in (0, 1].`);
  if (!recipe.inputs.length || !recipe.outputs.length) throw new Error(`${id}: declare recipe inputs and outputs.`);
  function resolve(part: RecipeAmount) {
    if (!part.item || !(part.amount > 0 && Number.isFinite(part.amount))) {
      throw new Error(`${id}: specify the item and a positive finite amount per run.`);
    }
    return { ...part, q: get(part.buffer) };
  }
  const inputs = new Map<string, { amount: number; sources: Set<Q> }>();
  for (const { q, item, amount } of recipe.inputs.map(resolve)) {
    if (q.b.storage) throw new Error(`${id}: use a drain to empty terminal storage.`);
    const pool = inputs.get(item) ?? { amount: 0, sources: new Set<Q>() };
    pool.sources.add(q);
    pool.amount += amount;
    inputs.set(item, pool);
  }
  const outputs = recipe.outputs.map(resolve);
  type Move = { q: Q; item: string; n: number };
  return (runs: number) => {
    const take: Move[] = [], put: Move[] = [];
    for (const [item, pool] of inputs) {
      // Buy the first whole fuel item before its first use, then spend the credit.
      const paid = cumulative(pool.amount, runs, Math.ceil);
      const cost = cumulative(pool.amount, runs + 1, Math.ceil);
      if (share < 1) {
        let total = 0;
        for (const q of pool.sources) total += q.admitted.get(item) ?? 0;
        if (cost > Math.floor(snap(total * share))) return "starvedTicks";
      }
      let need = cost - paid;
      for (const q of pool.sources) {
        const n = Math.min(need, q.available(item));
        if (n) take.push({ q, item, n });
        need -= n;
        if (!need) break;
      }
      if (need) return "starvedTicks";
    }
    for (const { q, item, amount } of outputs) {
      const n = cumulative(amount, runs + 1, Math.floor) - cumulative(amount, runs, Math.floor);
      if (n) put.push({ q, item, n });
    }
    if (recipe.onFull !== "spill") {
      // Byproducts can compete for the same last slot. Feedback can reuse
      // space freed by this run, but cannot spend its own future output.
      const deltas = new Map<Q, Map<string, number>>();
      for (const { q, item, n } of put) {
        const delta = deltas.get(q) ?? new Map<string, number>();
        delta.set(item, (delta.get(item) ?? 0) + n);
        deltas.set(q, delta);
      }
      for (const { q, item, n } of take) {
        const delta = deltas.get(q);
        if (delta) delta.set(item, (delta.get(item) ?? 0) - n);
      }
      for (const [q, delta] of deltas) if (!q.fits(delta)) return "blockedTicks";
    }
    return { take, put };
  };
}
