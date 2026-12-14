/**
 * Trade chains: buy the inputs, convert in one or more steps, sell the end
 * product (buy cane, craft paper, craft name tags, sell the name tags).
 *
 * The chain behind a product is its cost route from the valuation: every
 * input is bought or made, whichever is cheaper, down to bought items. So
 * the chain for a product is the cheapest way to make it, and its margin is
 * the product's sale price less that cost. Nothing here prices items again.
 */

import { type Conversion, type ItemMarket, type SellMode, type Valuation, mainOutput, sellTier } from "./valuation.js";

/** One conversion in a chain */
export interface ChainStep {
  readonly conversion: Conversion;
  /** The item this step makes (the conversion's main output) */
  readonly makes: string;
  /** Runs per end product */
  readonly runs: number;
  /** Per run: each input, bought (at `price`) or made in an earlier step (no `price`) */
  readonly inputs: readonly { readonly item: string; readonly count: number; readonly price?: number }[];
  /** Per run: other outputs, counted at their cost (an empty bottle that would otherwise be bought) */
  readonly byproducts: readonly { readonly item: string; readonly count: number }[];
  /** Fuel per run */
  readonly fuel: number;
  /** What one item made here costs, with every step before it */
  readonly unitCost: number;
}

export interface Chain {
  readonly product: string;
  /** In crafting order; the last step makes the product */
  readonly steps: readonly ChainStep[];
  /** Bought items per end product */
  readonly bought: readonly { readonly item: string; readonly count: number; readonly price: number }[];
  /** Per end product: bought items, fuel, less byproducts */
  readonly cost: number;
  readonly price: number;
  readonly channel: string;
  readonly margin: number;
  /** Conversion runs per end product, over all steps: the work, as crafting operations */
  readonly runs: number;
  /** Every step runs without a player (crafter, furnace) */
  readonly automatic: boolean;
  /**
   * End products per hour the measured market flows carry: the scarcest bought item's supply and the
   * demand for the product and credited returns. Undefined: a flow is not measured.
   */
  readonly perHour?: number;
}

/**
 * The chains behind every product that sells for more than it costs to make, with at least `minSteps`
 * different conversions. `conversions` must hold the conversions the valuation used.
 */
export function tradeChains(
  v: Valuation,
  conversions: ReadonlyMap<string, Conversion>,
  market: ReadonlyMap<string, ItemMarket>,
  mode: SellMode,
  minSteps = 2,
): Chain[] {
  const cost = (item: string) => v.items.get(item)?.cost;
  const out: Chain[] = [];
  for (const [product, iv] of v.items) {
    if (iv.costRoute?.kind !== "convert" || iv.cost === undefined) continue;
    const tier = sellTier(market.get(product), mode);
    if (!tier || tier.price <= iv.cost) continue;
    const steps = new Map<string, { conversion: Conversion; makes: string; runs: number; inputs: ChainStep["inputs"]; byproducts: ChainStep["byproducts"]; fuel: number }>();
    const bought = new Map<string, number>();
    let ok = true;
    const expand = (item: string, count: number, path: ReadonlySet<string>) => {
      const r = v.items.get(item)?.costRoute;
      if (r?.kind !== "convert") {
        bought.set(item, (bought.get(item) ?? 0) + count);
        return;
      }
      const c = conversions.get(r.conversion);
      if (!c || path.has(item)) {
        ok = false;
        return;
      }
      const [makes, perRun] = mainOutput(c);
      const runs = count / perRun;
      const inputs = c.inputs.map((s) => {
        // The option the valuation took: the cheapest one
        const item = s.options.reduce((a, b) => ((cost(b) ?? Number.POSITIVE_INFINITY) < (cost(a) ?? Number.POSITIVE_INFINITY) ? b : a));
        const made = v.items.get(item)?.costRoute?.kind === "convert";
        return { item, count: s.count, ...(made ? {} : { price: cost(item)! }) };
      });
      const inner = new Set(path).add(item);
      for (const i of inputs) expand(i.item, i.count * runs, inner);
      const fuel = v.fuelFor(c.kind);
      const returns = { ...c.outputs };
      delete returns[makes];
      if (c.smelts && fuel) {
        const units = c.smelts * fuel.units;
        expand(fuel.fuel.item, runs * units, inner);
        const back = fuel.fuel.remainder;
        if (back) returns[back] = (returns[back] ?? 0) + units;
      }
      // After its inputs: a step appears behind every step it needs
      const was = steps.get(c.id);
      steps.set(c.id, {
        conversion: c,
        makes,
        runs: (was?.runs ?? 0) + runs,
        inputs,
        byproducts: Object.entries(returns).map(([o, n]) => ({ item: o, count: n })),
        fuel: (c.smelts ?? 0) * (fuel?.costPerSmelt ?? 0),
      });
    };
    expand(product, 1, new Set());
    if (!ok || steps.size < minSteps) continue;
    let perHour: number | undefined = Number.POSITIVE_INFINITY;
    for (const [item, n] of bought) {
      const supply = market.get(item)?.buyPerHour;
      perHour = supply === undefined || perHour === undefined ? undefined : Math.min(perHour, supply / n);
    }
    const sales = new Map([[product, 1]]);
    for (const step of steps.values()) for (const { item, count } of step.byproducts) {
      const credited = step.conversion.smelts && v.fuelFor(step.conversion.kind)?.fuel.remainder === item ||
        (cost(item) ?? 0) > 0 && (v.items.get(item)?.value ?? 0) > 0;
      if (credited) sales.set(item, (sales.get(item) ?? 0) + count * step.runs);
    }
    for (const [item, amount] of sales) {
      const demand = sellTier(market.get(item), mode)?.perHour;
      if (demand !== undefined) perHour = !demand || perHour === undefined ? undefined : Math.min(perHour, demand / amount);
    }
    const list = [...steps.values()].map((s) => ({ ...s, unitCost: cost(s.makes)! }));
    out.push({
      product,
      steps: list,
      bought: [...bought].map(([item, count]) => ({ item, count, price: cost(item)! })),
      cost: iv.cost,
      price: tier.price,
      channel: tier.channel,
      margin: tier.price - iv.cost,
      runs: list.reduce((t, s) => t + s.runs, 0),
      automatic: list.every((s) => s.conversion.automatic),
      ...(perHour !== undefined ? { perHour } : {}),
    });
  }
  return out.sort((a, b) => b.margin - a.margin);
}
