import type { Conversion, Fuel, ItemRates, Process, Quote } from "./index.js";
import { smeltsPerFuel } from "./valuation.js";

/** Available processors at one site. Counts are physical stations, not runs. */
export interface Workshop {
  readonly stations: ItemRates;
  /** One shared player budget. Keys are conversion kinds, e.g. stonecutting. */
  readonly handSeconds?: ItemRates;
  readonly playerMinutes?: number;
  /** Optional measured or assumed cycle time per kind. */
  readonly seconds?: ItemRates;
}

export function workshopSeconds(w: Workshop, limits?: ItemRates): ItemRates {
  const capacity: Record<string, number> = {};
  for (const [k, n] of Object.entries(w.stations)) {
    if (!Number.isSafeInteger(n) || n < 0 || k === "player") throw new Error(`Use a whole station count for ${k}.`);
    capacity[k] = n * 3600;
  }
  const minutes = w.playerMinutes ?? 0;
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 60) throw new Error("Specify 0–60 player minutes per hour.");
  capacity.player = minutes * 60;
  for (const [k, seconds] of Object.entries(limits ?? {})) {
    if (!Object.hasOwn(capacity, k) || !Number.isFinite(seconds) || seconds < 0 || seconds > capacity[k]!) {
      throw new Error(`Set processingSeconds.${k} within the installed workshop capacity.`);
    }
    capacity[k] = seconds;
  }
  return capacity;
}

function cycle(c: Conversion, w: Workshop): Process["recipe"] {
  const hand = w.handSeconds?.[c.kind];
  if (hand === undefined && !c.automatic) return;
  const station = hand === undefined ? c.kind : "player";
  const override = hand ?? w.seconds?.[c.kind];
  const inputs = c.inputs.reduce((n, i) => n + i.count, 0);
  const outputs = Object.values(c.outputs).reduce((a, b) => a + b, 0);
  // One hopper on each side, or a composter with a one-second ripening pause.
  const estimate = c.kind === "crafting" ? Math.max(inputs, outputs) * 0.4
    : c.kind === "composting" ? inputs * 0.4 + 1 : undefined;
  const seconds = override ?? (c.ticks ? c.ticks / 20 : estimate);
  if (seconds === undefined) throw new Error(`Specify seconds per run for ${c.kind}.`);
  if (!(seconds > 0) || !Number.isFinite(seconds)) throw new Error(`Invalid cycle time for ${c.kind}.`);
  return { id: c.id, station, seconds, basis: override === undefined && c.ticks ? "game-mechanic" : "estimate", yieldBasis: c.basis };
}

/** The market can supply a recipe ingredient, but cannot create an unreachable production loop. */
export function processingSteps(farms: readonly Process[], conversions: readonly Conversion[], fuels: readonly Fuel[],
  quotes: ReadonlyMap<string, Quote>, workshop: Workshop, demand: ItemRates = {}): Process[] {
  const capacity = workshopSeconds(workshop);
  const available = new Set<string>();
  const wanted = new Set([...Object.keys(demand), ...farms.flatMap(f => Object.keys(f.inputsPerHour))]);
  for (const [item, q] of quotes) {
    if (q.buyPrice !== undefined && q.maxBuyPerHour !== 0) available.add(item);
    if (q.sellPrice && (q.maxSellPerHour !== 0 || q.bulkPrice)) wanted.add(item);
  }
  const eligible = conversions.filter(c => c.kind !== "trading" &&
    (workshop.handSeconds?.[c.kind] !== undefined ? capacity.player : c.automatic && capacity[c.kind]));
  const kinds = new Set(conversions.map(c => c.kind));
  for (const k of new Set([...Object.keys(workshop.stations), ...Object.keys(workshop.handSeconds ?? {}), ...Object.keys(workshop.seconds ?? {})])) {
    if (!kinds.has(k) || k === "trading") throw new Error(`Unsupported processor: ${k}. Check market coverage.`);
    const manual = workshop.handSeconds?.[k];
    if (capacity[k] && manual === undefined && !conversions.some(c => c.kind === k && c.automatic)) {
      throw new Error(`${k} needs a player. Set handSeconds and playerMinutes instead of an automatic station.`);
    }
    for (const t of [manual, workshop.seconds?.[k]]) {
      if (t !== undefined && (!Number.isFinite(t) || t <= 0)) throw new Error(`Invalid cycle time for ${k}.`);
    }
  }
  const reachable = new Set<Conversion>();
  const close = (items: Set<string>, visit: () => void) => {
    let before;
    do { before = items.size; visit(); } while (items.size !== before);
  };
  close(available, () => {
    for (const farm of farms) {
      if (Object.keys(farm.inputsPerHour).every(i => available.has(i))) {
        for (const i of Object.keys(farm.outputsPerHour)) available.add(i);
      }
    }
    for (const c of eligible) {
      if (!c.inputs.every(s => s.options.some(i => available.has(i)))) continue;
      if (c.smelts && !fuels.some(f => available.has(f.item))) continue;
      reachable.add(c);
      for (const i of Object.keys(c.outputs)) available.add(i);
      if (c.smelts) for (const f of fuels) if (f.remainder && available.has(f.item)) available.add(f.remainder);
    }
  });
  const burnable = fuels.filter(f => available.has(f.item));
  const useful = new Set<Conversion>();
  close(wanted, () => {
    for (const c of reachable) {
      if (useful.has(c) || !(Object.keys(c.outputs).some(i => wanted.has(i))
        || c.smelts && burnable.some(f => f.remainder && wanted.has(f.remainder)))) continue;
      useful.add(c);
      for (const s of c.inputs) for (const i of s.options) if (available.has(i)) wanted.add(i);
      if (c.smelts) for (const f of burnable) wanted.add(f.item);
    }
  });
  const result: Process[] = [];
  for (const c of useful) {
    const recipe = cycle(c, workshop);
    if (!recipe) continue;
    // Alternative inputs compete for the same machine time. Splitting runs
    // between alternatives also permits a partial supply of the cheapest one.
    const expand = (slot: number, inputs: Record<string, number>) => {
      const s = c.inputs[slot];
      if (s) {
        for (const i of s.options) if (available.has(i)) expand(slot + 1, { ...inputs, [i]: (inputs[i] ?? 0) + s.count });
        return;
      }
      for (const fuel of c.smelts ? burnable : [undefined]) {
        const ins = { ...inputs }, outs = { ...c.outputs };
        if (fuel) {
          const smelts = smeltsPerFuel(fuel, c.kind);
          if (smelts <= 0) continue;
          const n = c.smelts! / smelts;
          ins[fuel.item] = (ins[fuel.item] ?? 0) + n;
          if (fuel.remainder) outs[fuel.remainder] = (outs[fuel.remainder] ?? 0) + n;
        }
        if (result.length >= 300) throw new Error("More than 300 processing options. Narrow the price sheet or processor kinds.");
        result.push({
          id: `run:${result.length}:${c.id}`, name: c.id,
          recipe: { ...recipe, ingredients: Object.keys(inputs), products: c.mixed ? Object.keys(c.outputs) : Object.keys(c.outputs).slice(0, 1) },
          inputsPerHour: ins, outputsPerHour: outs, site: { needsPlayerNearby: recipe.station === "player" },
        });
      }
    };
    expand(0, {});
  }
  return result;
}

/** A farm comparison must not credit a separate buy/craft/sell business.
 * Follow the main product, not fuel or returned containers. Permit upstream
 * purchases and processing, but keep the farm's own product line closed. */
export function farmChain(farm: Process, steps: readonly Process[], market: ReadonlyMap<string, Quote>) {
  const products = new Set(Object.keys(farm.outputsPerHour));
  const downstream = new Set<Process>();
  const saleable = new Set(products);
  let before;
  do {
    before = products.size;
    for (const p of steps) {
      if (!p.recipe?.ingredients?.some(i => products.has(i))) continue;
      downstream.add(p);
      for (const i of Object.keys(p.outputsPerHour)) saleable.add(i);
      for (const i of p.recipe.products ?? []) if (!farm.inputsPerHour[i]) products.add(i);
    }
  } while (before !== products.size);
  const quotes = new Map<string, Quote>();
  for (const [i, q] of market) quotes.set(i, { ...q,
    ...(!saleable.has(i) && { sellPrice: undefined, bulkPrice: undefined }),
    ...(products.has(i) && { buyPrice: undefined }),
  });
  const allowed = steps.filter(p => downstream.has(p) || !Object.keys(p.outputsPerHour).some(i => saleable.has(i)));
  return { quotes, products, processes: new Map([farm, ...allowed].map(p => [p.id, p])) };
}
