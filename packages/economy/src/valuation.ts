/**
 * Item valuation over conversions: what an item costs at the cheapest
 * (buy it, or make it from cheaper items) and what it brings at the most
 * (sell it, or turn it into something worth more first).
 *
 * Conversions are recipes in the widest sense: crafting, smelting,
 * stonecutting, smithing, any item → item step. They come from game data
 * (@redstack/recipes); markets come from market modules. Both are plain
 * item ids here.
 *
 * Two ways to sell are distinguished, because a farm sells in bulk:
 * - "bulk": only channels that take any amount (a server shop),
 * - "top": the best channel, also when it takes only a limited amount
 *   (the highest buy orders).
 */

import type { ItemRates } from "./index.js";

/** One way to sell an item */
export interface SellTier {
  /** What the seller receives per item */
  readonly price: number;
  /** How many items per hour this channel takes at this price; undefined = any amount */
  readonly perHour?: number;
  readonly channel: string;
}

/** What a market offers for one item */
export interface ItemMarket {
  readonly sell?: readonly SellTier[];
  /** Cheapest price to buy one */
  readonly buy?: number;
  readonly buyChannel?: string;
  /** How many items per hour sellers deliver at that price (measured); undefined = not known */
  readonly buyPerHour?: number;
  /**
   * Orders at `buy` were seen to fill (an operator bought at this price): the seller floor does not raise it.
   * Holders who could get more elsewhere sell anyway, e.g. because crafting and selling the pieces takes their time.
   */
  readonly buyObserved?: boolean;
}

export interface ConversionInput {
  /** Items that can fill this input (an item tag gives several) */
  readonly options: readonly string[];
  readonly count: number;
}

export interface Conversion {
  readonly id: string;
  /** "crafting", "smelting", "stonecutting", … */
  readonly kind: string;
  readonly inputs: readonly ConversionInput[];
  /** Items produced per run, remainders (an empty bucket) included. The first is the product, the others are remainders */
  readonly outputs: ItemRates;
  /** Fuel needed per run, in smelt operations (1 for a furnace recipe) */
  readonly smelts?: number;
  /** A random mix of products (bartering): a way to use the input, not a way to make one of the outputs */
  readonly mixed?: boolean;
  /** Runs without a player (crafter, furnace); false for a stonecutter or smithing table */
  readonly automatic: boolean;
  /** One player's occupied time per run, independent of the yield basis. */
  readonly player?: {
    readonly actions: readonly string[];
    readonly ticks: number;
    readonly basis: "estimate" | "measured" | "game-mechanic";
    readonly ref?: string;
    readonly tool?: string;
    readonly enchantments?: ItemRates;
    readonly xp?: readonly [number, number];
    /** Expected damage before repairs. */
    readonly wear?: number;
  };
  /** Game ticks per run where the station sets the pace (furnaces) */
  readonly ticks?: number;
  /** Sustained limit for this conversion id across all workshop sites and input choices. */
  readonly maxRunsPerHour?: number;
  /** Stock and price rules from a villager trade file. These do not imply an available offer. */
  readonly trade?: { readonly maxUses: number; readonly priceMultiplier: number };
  /** Where the numbers come from: the game's recipe data, a game rule (expected values of random drops), a measurement */
  readonly basis?: "game-data" | "game-mechanic" | "measured" | "estimate";
  readonly note?: string;
}

/** A fuel: how many items one of it smelts */
export interface Fuel {
  readonly item: string;
  readonly smelts: number;
  /** Left over after burning (a lava bucket leaves a bucket) */
  readonly remainder?: string;
}

/** Fast furnaces truncate the halved burn duration to a whole game tick. */
export function smeltsPerFuel(f: Fuel, kind: string): number {
  return kind === "smoking" || kind === "blasting" ? Math.floor(Math.round(f.smelts * 200) / 2) / 100 : f.smelts;
}

function fuelChoices(fuels: readonly Fuel[], price: (item: string) => number | undefined, credit: (item: string) => number | undefined) {
  const best = (kind: string) => {
    let choice: { fuel: Fuel; costPerSmelt: number; units: number } | undefined;
    for (const fuel of fuels) {
      const cost = price(fuel.item);
      const capacity = smeltsPerFuel(fuel, kind);
      if (cost === undefined || capacity <= 0) continue;
      const back = fuel.remainder ? Math.min(cost, credit(fuel.remainder) ?? 0) : 0;
      const costPerSmelt = (cost - back) / capacity;
      if (!choice || costPerSmelt < choice.costPerSmelt) choice = { fuel, costPerSmelt, units: 1 / capacity };
    }
    return choice;
  };
  const regular = best("smelting"), fast = best("smoking");
  return (kind: string) => kind === "smoking" || kind === "blasting" ? fast : regular;
}

export type SellMode = "bulk" | "top";

export type Route =
  | { readonly kind: "sell"; readonly channel: string; readonly price: number; readonly perHour?: number }
  | { readonly kind: "buy"; readonly channel: string; readonly price: number }
  | { readonly kind: "convert"; readonly conversion: string; readonly via?: string };

export interface ItemValue {
  readonly item: string;
  /** Cheapest way to get one; undefined = neither for sale nor makeable from things for sale */
  readonly cost?: number;
  readonly costRoute?: Route;
  /** Most one brings; undefined = no buyer, directly or after converting */
  readonly value?: number;
  readonly valueRoute?: Route;
  /** Best value from another source than valueRoute's */
  readonly alternative?: number;
}

export interface ValuationOptions {
  readonly mode: SellMode;
  /** Leave out conversions that need a player (stonecutter, smithing table) */
  readonly automaticOnly?: boolean;
  /** Leave out these conversion kinds */
  readonly excludeKinds?: readonly string[];
  readonly maxRounds?: number;
  /**
   * Buying needs a seller: nobody sells an item for less than it brings them elsewhere, by selling it
   * (orders included) or by crafting it and selling the results (a block crafted back into nine items).
   * With this on, an item costs at least that much (`sellerFloor`).
   */
  readonly sellerFloor?: boolean;
}

export interface Valuation {
  readonly items: ReadonlyMap<string, ItemValue>;
  readonly fuel?: { readonly item: string; readonly costPerSmelt: number };
  readonly fuelUnitsPerSmelt?: number;
  readonly fuelFor: ReturnType<typeof fuelChoices>;
  /** False if values still changed after maxRounds (a loop that gains every round) */
  readonly converged: boolean;
  readonly rounds: number;
  /** What putting an item into a conversion gives up: its cost, or what it brings elsewhere if more; undefined = cannot be had */
  readonly charge: (item: string, conversion: string) => number | undefined;
  /** What an output brings when `input` went into its conversion: its value, or only its direct sale if that value is built on `input` (a loop) */
  readonly outputValue: (output: string, input: string) => number | undefined;
}

const EPS = 1e-9;

/**
 * What a holder gets for one item elsewhere: its best sell price (any channel), or crafts with one input each
 * (a block back into items, ingots into nuggets) and selling what comes out. A buy order below this does not fill.
 * Smelting does not count: on DonutSMP holders sell raw kelp into orders at 47 although smoking it would bring 80
 * (owner, 2026-12-12) – a furnace takes fuel, time and a build, a craft takes a click.
 */
export function sellerFloor(conversions: readonly Conversion[], market: ReadonlyMap<string, ItemMarket>): Map<string, number> {
  const direct = (item: string) => sellTier(market.get(item), "top")?.price;
  const out = new Map<string, number>();
  for (const [item] of market) {
    const d = direct(item);
    if (d !== undefined) out.set(item, d);
  }
  // A holder can go several steps (smelt raw copper, sell the ingots as nuggets): repeat until nothing rises
  const single = conversions.filter((c) => c.kind === "crafting" && c.inputs.length === 1 && !c.mixed);
  for (let round = 0; round < 50; round++) {
    let changed = false;
    for (const c of single) {
      let total = 0;
      let all = true;
      for (const [item, n] of Object.entries(c.outputs)) {
        const d = out.get(item);
        if (d === undefined) {
          all = false;
          break;
        }
        total += d * n;
      }
      if (!all) continue;
      const unit = total / c.inputs[0]!.count;
      for (const item of c.inputs[0]!.options) {
        if (unit > (out.get(item) ?? 0) * (1 + 1e-9) + 1e-9) {
          out.set(item, unit);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * What a conversion makes: its first output. The others are remainders, counted at their cost. Not the largest:
 * a cake gives back three buckets, and a honey block four empty bottles.
 */
export function mainOutput(c: Conversion): readonly [item: string, count: number] {
  const first = Object.entries(c.outputs)[0];
  if (!first) throw new Error(`Conversion ${c.id} has no outputs.`);
  return first;
}

/** The sell tier a mode uses: bulk = best unlimited channel, top = best channel */
export function sellTier(m: ItemMarket | undefined, mode: SellMode): SellTier | undefined {
  let best: SellTier | undefined;
  for (const t of m?.sell ?? []) {
    if (mode === "bulk" && t.perHour !== undefined) continue;
    if (!best || t.price > best.price) best = t;
  }
  return best;
}

export function valueItems(
  conversions: readonly Conversion[],
  fuels: readonly Fuel[],
  market: ReadonlyMap<string, ItemMarket>,
  o: ValuationOptions,
): Valuation {
  const used = conversions.filter((c) => (!o.automaticOnly || c.automatic) && !(o.excludeKinds ?? []).includes(c.kind));
  const cost = new Map<string, number>();
  const costRoute = new Map<string, Route>();
  const value = new Map<string, number>();
  const valueRoute = new Map<string, Route>();
  // Second-best value from another source (another conversion, or selling): what the item
  // brings when the conversion behind its best value is the one being rated
  const alternative = new Map<string, number>();
  const source = (r: Route | undefined) => (r?.kind === "convert" ? r.conversion : "sell");
  // The outputs whose values an item's value is built on. An item's value never builds on itself: a loop
  // (honey bottles → honey block + empty bottles → honey bottles) would add its own gain every round. Kept
  // acyclic, so every value is a finite chain of conversions that ends in sales.
  const uses = new Map<string, readonly string[]>();
  const reaches = (from: string, target: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const item = stack.pop()!;
      if (item === target) return true;
      if (seen.has(item)) continue;
      seen.add(item);
      stack.push(...(uses.get(item) ?? []));
    }
    return false;
  };
  const direct = new Map<string, number>();
  const loops = (output: string, input: string) => output === input || reaches(output, input);
  const outputValue = (output: string, input: string): number | undefined => (loops(output, input) ? direct.get(output) : value.get(output));
  const floor = o.sellerFloor ? sellerFloor(used, market) : undefined;
  for (const [item, m] of market) {
    if (m.buy !== undefined) {
      // An observed fill beats the model: the floor only says which orders should not fill
      const price = m.buyObserved ? m.buy : Math.max(m.buy, floor?.get(item) ?? 0);
      cost.set(item, price);
      const channel = m.buyChannel ?? "market";
      costRoute.set(item, { kind: "buy", channel: price > m.buy ? `${channel}, raised to what sellers get elsewhere` : m.buyObserved ? `${channel}, seen filling` : channel, price });
    }
    const t = sellTier(m, o.mode);
    if (t) {
      direct.set(item, t.price);
      value.set(item, t.price);
      valueRoute.set(item, { kind: "sell", channel: t.channel, price: t.price, ...(t.perHour !== undefined ? { perHour: t.perHour } : {}) });
    }
  }

  // Cheapest input option and fuel, from the current costs
  const slotCost = (s: ConversionInput): { item: string; cost: number } | undefined => {
    let best: { item: string; cost: number } | undefined;
    for (const opt of s.options) {
      const c = cost.get(opt);
      if (c !== undefined && (!best || c < best.cost)) best = { item: opt, cost: c };
    }
    return best;
  };
  const updateFuel = () => fuelChoices(fuels, i => cost.get(i), i => direct.get(i));
  let fuelFor = updateFuel();
  /** What putting this item into a conversion gives up: its price, or more if it brings more elsewhere */
  const charge = (item: string, conversion: string): number | undefined => {
    const c = cost.get(item);
    if (c === undefined) return undefined;
    const elsewhere = source(valueRoute.get(item)) === conversion ? alternative.get(item) : value.get(item);
    return elsewhere !== undefined && elsewhere > c ? elsewhere : c;
  };
  const slotCharge = (s: ConversionInput, conversion: string): number | undefined => {
    let best: number | undefined;
    for (const opt of s.options) {
      const ch = charge(opt, conversion);
      if (ch !== undefined && (best === undefined || ch < best)) best = ch;
    }
    return best;
  };
  /**
   * A remainder (the buckets a cake gives back) saves buying one, but only if one is needed again; otherwise it is
   * sold. So it counts at its cost, but never above what it brings: three buckets at their 6,700 cost (holders fill
   * them for water bucket orders) made cakes free, though in bulk a bucket brings 150.
   */
  const remainderCredit = (item: string) => Math.min(cost.get(item) ?? 0, value.get(item) ?? 0);
  const fuelCost = (c: Conversion): number | undefined => {
    if (!c.smelts) return 0;
    const fuel = fuelFor(c.kind);
    return fuel ? fuel.costPerSmelt * c.smelts : undefined;
  };

  const maxRounds = o.maxRounds ?? 100;
  let rounds = 0;
  let changed = true;
  while (changed && rounds < maxRounds) {
    changed = false;
    rounds++;
    fuelFor = updateFuel();
    for (const c of used) {
      const f = fuelCost(c);
      const slots = c.inputs.map(slotCost);

      // Cost: make the main output from the cheapest inputs; remainders count at what they save or bring
      if (!c.mixed && f !== undefined && slots.every((s) => s !== undefined)) {
        let total = f + slots.reduce((t, s, k) => t + s!.cost * c.inputs[k]!.count, 0);
        const main = mainOutput(c);
        for (const [item, n] of Object.entries(c.outputs)) if (item !== main[0]) total -= remainderCredit(item) * n;
        const unit = Math.max(0, total) / main[1];
        const was = cost.get(main[0]);
        if (was === undefined || unit < was - EPS * Math.max(1, was)) {
          cost.set(main[0], unit);
          costRoute.set(main[0], { kind: "convert", conversion: c.id });
          changed = true;
        }
      }

      // Value: put one input in, add the others, sell what comes out. The others count at
      // what they would bring elsewhere, at least their price: an input gets only what it adds
      if (f === undefined) continue;
      let out = 0;
      let sellable = false;
      for (const [item, n] of Object.entries(c.outputs)) {
        const v = value.get(item);
        if (v !== undefined) {
          out += v * n;
          sellable = true;
        }
      }
      if (!sellable) continue;
      for (let k = 0; k < c.inputs.length; k++) {
        let others = 0;
        let buyable = true;
        for (let j = 0; j < c.inputs.length; j++) {
          if (j === k) continue;
          const charge = slotCharge(c.inputs[j]!, c.id);
          if (charge === undefined) {
            buyable = false;
            break;
          }
          others += charge * c.inputs[j]!.count;
        }
        if (!buyable) continue;
        const upper = (out - others - f) / c.inputs[k]!.count;
        for (const item of c.inputs[k]!.options) {
          const was = value.get(item);
          const alt = alternative.get(item);
          const better = (unit: number) => was === undefined || unit > was + EPS * Math.max(1, Math.abs(was));
          const betterAlt = (unit: number) => source(valueRoute.get(item)) !== c.id && (alt === undefined || unit > alt + EPS * Math.max(1, Math.abs(alt)));
          // `upper` counts every output at its value; only if that would change something, take out the loops
          if (!better(upper) && !betterAlt(upper)) continue;
          // An output whose value is built on this item counts as sold directly (or not at all)
          let own = 0;
          let counted = false;
          const built: string[] = [];
          for (const [o, n] of Object.entries(c.outputs)) {
            const loop = loops(o, item);
            const v = loop ? direct.get(o) : value.get(o);
            if (v === undefined) continue;
            own += v * n;
            counted = true;
            if (!loop) built.push(o);
          }
          if (!counted) continue;
          const unit = (own - others - f) / c.inputs[k]!.count;
          if (!better(unit)) {
            // Not better than the best: maybe better than the second best from another source
            if (betterAlt(unit)) {
              alternative.set(item, unit);
              changed = true;
            }
            continue;
          }
          if (was !== undefined && source(valueRoute.get(item)) !== c.id) alternative.set(item, was);
          value.set(item, unit);
          valueRoute.set(item, { kind: "convert", conversion: c.id, ...(c.inputs.length > 1 ? { via: "the other inputs at what they bring elsewhere" } : {}) });
          uses.set(item, built);
          changed = true;
        }
      }
    }
  }

  const items = new Map<string, ItemValue>();
  for (const item of new Set([...cost.keys(), ...value.keys()])) {
    items.set(item, {
      item,
      ...(cost.has(item) ? { cost: cost.get(item)!, costRoute: costRoute.get(item)! } : {}),
      ...(value.has(item) ? { value: value.get(item)!, valueRoute: valueRoute.get(item)! } : {}),
      ...(alternative.has(item) ? { alternative: alternative.get(item)! } : {}),
    });
  }
  const regular = fuelFor("smelting");
  return { items, fuelFor, ...(regular ? { fuel: { item: regular.fuel.item, costPerSmelt: regular.costPerSmelt }, fuelUnitsPerSmelt: regular.units } : {}), converged: !changed, rounds, charge, outputValue };
}

export interface ConversionMargin {
  readonly conversion: Conversion;
  /** Bought inputs (with the cheapest option) and fuel, per run */
  readonly inputCost: number;
  /** Outputs sold per run */
  readonly revenue: number;
  readonly margin: number;
  /** margin / inputCost */
  readonly returnOnCost: number;
  readonly inputs: readonly { readonly item: string; readonly count: number; readonly price: number }[];
  /**
   * Runs per hour the market carries: the scarcest of the inputs' measured
   * supply and the limited outputs' demand, each divided by its count per run.
   * Infinity: nothing limits it; undefined: an input's supply or an output's
   * demand is not measured. Other buyers and sellers compete for that flow.
   */
  readonly runsPerHour?: number;
}

/**
 * Buy everything, convert once, sell the outputs directly: the margin per run.
 * Only market prices count (no chains), so a positive margin is a trade you
 * can do today with what is for sale.
 */
export function conversionMargins(
  conversions: readonly Conversion[],
  fuels: readonly Fuel[],
  market: ReadonlyMap<string, ItemMarket>,
  mode: SellMode,
): ConversionMargin[] {
  const fuelFor = fuelChoices(fuels, i => market.get(i)?.buy, i => sellTier(market.get(i), mode)?.price);
  const out: ConversionMargin[] = [];
  for (const c of conversions) {
    const inputs: { item: string; count: number; price: number }[] = [];
    let ok = true;
    for (const s of c.inputs) {
      let best: { item: string; price: number } | undefined;
      for (const opt of s.options) {
        const p = market.get(opt)?.buy;
        if (p !== undefined && (!best || p < best.price)) best = { item: opt, price: p };
      }
      if (!best) {
        ok = false;
        break;
      }
      inputs.push({ item: best.item, count: s.count, price: best.price });
    }
    if (!ok) continue;
    const outputs = { ...c.outputs };
    if (c.smelts) {
      const choice = fuelFor(c.kind);
      if (!choice) continue;
      const { fuel } = choice;
      const count = c.smelts * choice.units;
      inputs.push({ item: fuel.item, count, price: market.get(fuel.item)!.buy! });
      if (fuel.remainder) outputs[fuel.remainder] = (outputs[fuel.remainder] ?? 0) + count;
    }
    let revenue = 0;
    let sellable = false;
    for (const [item, n] of Object.entries(outputs)) {
      const t = sellTier(market.get(item), mode);
      if (t) {
        revenue += t.price * n;
        sellable = true;
      }
    }
    if (!sellable) continue;
    let runsPerHour: number | undefined = Number.POSITIVE_INFINITY;
    const quantities = new Map<string, number>();
    for (const i of inputs) quantities.set(i.item, (quantities.get(i.item) ?? 0) + i.count);
    for (const [item, count] of quantities) {
      const supply = market.get(item)?.buyPerHour;
      runsPerHour = supply === undefined || runsPerHour === undefined ? undefined : Math.min(runsPerHour, supply / count);
    }
    for (const [item, n] of Object.entries(outputs)) {
      const t = sellTier(market.get(item), mode);
      if (t?.perHour === undefined || n <= 0) continue;
      // A limited channel without a measured amount (perHour 0) says nothing about the flow
      runsPerHour = t.perHour === 0 || runsPerHour === undefined ? undefined : Math.min(runsPerHour, t.perHour / n);
    }
    const inputCost = inputs.reduce((t, i) => t + i.price * i.count, 0);
    out.push({ conversion: c, inputCost, revenue, margin: revenue - inputCost, returnOnCost: inputCost > 0 ? (revenue - inputCost) / inputCost : Number.POSITIVE_INFINITY, inputs, ...(runsPerHour !== undefined ? { runsPerHour } : {}) });
  }
  return out.sort((a, b) => b.margin - a.margin);
}

/** The chain behind an item's value: which conversions, down to a sale */
export function valueChain(v: Valuation, conversions: ReadonlyMap<string, Conversion>, item: string, maxSteps = 8): string[] {
  const steps: string[] = [];
  let current = item;
  for (let i = 0; i < maxSteps; i++) {
    const r = v.items.get(current)?.valueRoute;
    if (!r) break;
    if (r.kind === "sell") {
      steps.push(`sell ${current} (${r.channel}${r.perHour !== undefined ? `, up to ${Math.round(r.perHour)}/h` : ""})`);
      break;
    }
    if (r.kind !== "convert") break;
    const c = conversions.get(r.conversion);
    if (!c) break;
    const outs = Object.entries(c.outputs);
    // Follow the output that carries most of the value
    const next = outs.reduce((a, b) => ((v.items.get(b[0])?.value ?? 0) * b[1] > (v.items.get(a[0])?.value ?? 0) * a[1] ? b : a));
    steps.push(`${c.kind} ${c.id} → ${outs.map(([o, n]) => `${n} ${o}`).join(" + ")}`);
    current = next[0];
  }
  return steps;
}
