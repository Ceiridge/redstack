import type { Conversion, Fuel, ItemRates, Plan, Process, Quote, Site } from "./index.js";
import { smeltsPerFuel } from "./valuation.js";

type Recipe = NonNullable<Process["recipe"]>;

/** Available processors at one site. Counts are physical stations, not runs. */
export interface Workshop {
  readonly stations: ItemRates;
  /** One shared player budget. Keys are conversion kinds, e.g. stonecutting. */
  readonly handSeconds?: ItemRates;
  readonly playerMinutes?: number;
  /** Estimated seconds per run by kind. */
  readonly seconds?: ItemRates;
  /** Seconds per run by conversion ID. Cite a measurement; bare numbers are estimates. */
  readonly recipeSeconds?: Readonly<Record<string, number | { readonly seconds: number; readonly ref: string }>>;
  /** Timing for automatic stations. Defaults: 20 game ticks/s, 8 ticks per hopper item. */
  readonly ticksPerSecond?: number;
  readonly hopperTicks?: number;
}

export interface WorkshopJob {
  readonly recipeId: string;
  readonly inputsPerRun: ItemRates;
  readonly outputsPerRun: ItemRates;
  readonly runsPerHour: number;
  readonly secondsPerHour: number;
  /** Dedicated machines only. Hand jobs share the site's player. */
  readonly machines?: number;
  readonly basis: Recipe["basis"];
  readonly ref?: string;
  readonly yieldBasis?: Recipe["yieldBasis"];
}

export interface WorkshopSize {
  readonly siteId: string;
  readonly station: string;
  readonly secondsPerHour: number;
  /** Machines under the site's setup policy, or full-hour operators. */
  readonly machines: number;
  readonly shared: boolean;
  readonly utilization: number;
  readonly playerMinutes?: number;
  readonly jobs: readonly WorkshopJob[];
}

const quantities = (rates: ItemRates) => Object.keys(rates).sort().map(item => [item, rates[item]]);

/** Stable across option numbering and item order. Count fuel and returned containers as part of the setup. */
export function stationKey(p: Process): string {
  if (!p.recipe) throw new Error(`${p.id} is not a workshop recipe.`);
  return JSON.stringify([p.recipe.station, p.recipe.id, quantities(p.inputsPerHour), quantities(p.outputsPerHour)]);
}

// Match evaluatePlan's tolerance for solver noise at a full station.
const stationsFor = (seconds: number) => Math.max(1, Math.ceil((seconds - 1e-6) / 3600));

/** Default to fixed setups. A site without machine limits pools the time instead. */
export function sizeWorkshop(processes: readonly Process[], plan: Plan, sites?: ReadonlyMap<string, Site>): WorkshopSize[] {
  const byId = new Map(processes.map(p => [p.id, p]));
  if (byId.size !== processes.length) throw new Error("Use unique process IDs to size the workshop.");
  const groups = new Map<string, { siteId: string; station: string; jobs: Map<string, WorkshopJob> }>();
  for (const { processId, siteId, count } of plan.entries) {
    const p = byId.get(processId);
    if (!p) throw new Error(`Unknown process ${processId}.`);
    if (!Number.isFinite(count) || count < 0) throw new Error(`Invalid run count for ${processId}.`);
    if (!p.recipe || !count) continue;
    const { station, id, basis, seconds, yieldBasis } = p.recipe;
    const group = JSON.stringify([siteId, station]);
    if (!groups.has(group)) groups.set(group, { siteId, station, jobs: new Map() });
    const { jobs } = groups.get(group)!;
    const key = stationKey(p);
    const prev = jobs.get(key);
    const secondsPerHour = (prev?.secondsPerHour ?? 0) + seconds * count;
    if (!(seconds > 0) || !Number.isFinite(secondsPerHour)) throw new Error(`Invalid cycle time for ${id}.`);
    const ref = p.source?.ref;
    const sameTiming = !prev || (prev.basis === basis && prev.ref === ref);
    jobs.set(key, {
      recipeId: id, inputsPerRun: p.inputsPerHour, outputsPerRun: p.outputsPerHour,
      runsPerHour: (prev?.runsPerHour ?? 0) + count, secondsPerHour,
      basis: sameTiming ? basis : "estimate", ref: sameTiming ? ref : undefined, yieldBasis,
    });
  }
  return [...groups.values()].map(({ siteId, station, jobs: grouped }) => {
    const shared = station === "player" || !!sites && !sites.get(siteId)?.machineLimits;
    const jobs = [...grouped.values()].map(j => shared ? j : { ...j, machines: stationsFor(j.secondsPerHour) });
    const secondsPerHour = jobs.reduce((sum, j) => sum + j.secondsPerHour, 0);
    const machines = shared ? stationsFor(secondsPerHour) : jobs.reduce((sum, j) => sum + j.machines!, 0);
    return { siteId, station, secondsPerHour, machines, jobs, shared,
      utilization: Math.min(1, secondsPerHour / (machines * 3600)),
      ...(station === "player" && { playerMinutes: secondsPerHour / 60 }) };
  });
}

export function workshopSeconds(w: Workshop, limits?: ItemRates): ItemRates {
  for (const [field, n] of [["ticksPerSecond", w.ticksPerSecond], ["hopperTicks", w.hopperTicks]] as const) {
    if (n !== undefined && (!Number.isFinite(n) || n <= 0)) throw new Error(`Use a positive ${field}.`);
  }
  for (const [id, timing] of Object.entries(w.recipeSeconds ?? {})) {
    const seconds = typeof timing === "number" ? timing : timing?.seconds;
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(`Invalid cycle time for ${id}.`);
    if (typeof timing !== "number" && (typeof timing.ref !== "string" || !timing.ref.trim())) {
      throw new Error(`Cite a measurement in recipeSeconds.${id}.ref or supply a numeric estimate.`);
    }
  }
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

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Standalone estimates for the feed arrangements in stdlib. Use the actual ingredient choice, before fuel. */
export function processingCycle(c: Conversion, w: Workshop, inputs: ItemRates, outputs: ItemRates, fuel: number): Pick<Recipe, "seconds" | "basis"> {
  const override = w.recipeSeconds?.[c.id] ?? w.handSeconds?.[c.kind] ?? w.seconds?.[c.kind];
  if (typeof override === "number") return { seconds: override, basis: "estimate" };
  if (override) return { seconds: override.seconds, basis: "measured" };
  if (c.player) {
    if (!Number.isFinite(c.player.ticks) || c.player.ticks <= 0) throw new Error(`Invalid player cycle for ${c.id}.`);
    return { seconds: c.player.ticks / (w.ticksPerSecond ?? 20), basis: c.player.basis };
  }

  const hopper = w.hopperTicks ?? 8;
  const feeds = Object.values(inputs);
  const items = sum(feeds), out = sum(Object.values(outputs));
  let transport = 0;
  if (c.kind === "crafting") {
    if (feeds.length === 1 && Object.keys(outputs).length === 1 && out <= items) {
      // One-hopper craftLine, with an eight-tick clock for a single occupied slot.
      transport = Math.max(items * hopper, 8);
    } else {
      // CrafterRow: one feed per ingredient up to four, one drain including returns.
      // For more ingredients assume serialized insertion. Allow clock margin and rounding.
      const busiest = feeds.length <= 4 ? Math.max(...feeds) : items;
      const period = 1.1 * Math.max(12, hopper * busiest, hopper * out);
      transport = 4 * Math.ceil(period / 4);
    }
  } else if (c.kind === "composting") {
    // CompostCell: the last insertion's cooldown overlaps maturation.
    transport = (items - 1) * hopper + Math.max(hopper, 20);
  } else if (c.smelts) {
    // Cooking, independent ingredient and fuel feeds, and one shared drain run concurrently.
    transport = hopper * Math.max(items, fuel, out);
  }
  if (c.ticks === undefined && c.kind !== "crafting" && c.kind !== "composting") {
    throw new Error(`Specify seconds per run for ${c.kind}.`);
  }
  if (c.ticks !== undefined && (!Number.isFinite(c.ticks) || c.ticks <= 0)) throw new Error(`Invalid cycle time for ${c.id}.`);
  const ticks = Math.max(c.ticks ?? 0, transport);
  const seconds = ticks / (w.ticksPerSecond ?? 20);
  if (!(seconds > 0) || !Number.isFinite(seconds)) throw new Error(`Invalid cycle time for ${c.id}.`);
  return { seconds, basis: ticks === c.ticks ? "game-mechanic" : "estimate" };
}

/** The market can supply a recipe ingredient, but cannot create an unreachable production loop. */
export function processingSteps(farms: readonly Process[], conversions: readonly Conversion[], fuels: readonly Fuel[],
  quotes: ReadonlyMap<string, Quote>, workshop: Workshop, demand: ItemRates = {},
  screen?: (steps: Process[]) => Process[]): Process[] {
  const capacity = workshopSeconds(workshop);
  const available = new Set<string>();
  const wanted = new Set([...Object.keys(demand), ...farms.flatMap(f => Object.keys(f.inputsPerHour))]);
  for (const [item, q] of quotes) {
    if (q.buyPrice !== undefined && q.maxBuyPerHour !== 0) available.add(item);
    if (q.sellPrice && (q.maxSellPerHour !== 0 || q.bulkPrice)) wanted.add(item);
  }
  const eligible = conversions.filter(c => {
    const hand = !!c.player || workshop.handSeconds?.[c.kind] !== undefined;
    if (c.kind === "trading") return hand && capacity.player && Number.isFinite(c.maxRunsPerHour) && (c.maxRunsPerHour ?? 0) > 0;
    return hand ? capacity.player : c.automatic && capacity[c.kind];
  });
  for (const id of Object.keys(workshop.recipeSeconds ?? {})) {
    if (!conversions.some(c => c.id === id)) throw new Error(`Unknown recipeSeconds conversion: ${id}.`);
  }
  const kinds = new Set(conversions.map(c => c.kind));
  for (const k of new Set([...Object.keys(workshop.stations), ...Object.keys(workshop.handSeconds ?? {}), ...Object.keys(workshop.seconds ?? {})])) {
    if (!kinds.has(k)) throw new Error(`Unsupported processor: ${k}. Check market coverage.`);
    const manual = workshop.handSeconds?.[k];
    if (capacity[k] && manual === undefined && (k === "trading" || !conversions.some(c => c.kind === k && c.automatic))) {
      throw new Error(`${k} needs a player. Set handSeconds and playerMinutes instead of an automatic station.`);
    }
    for (const t of [manual, workshop.seconds?.[k]]) {
      if (t !== undefined && (!Number.isFinite(t) || t <= 0)) throw new Error(`Invalid cycle time for ${k}.`);
    }
  }
  const reachable = new Set<Conversion>();
  const validFuel = (f: Fuel, c: Conversion) => available.has(f.item) && smeltsPerFuel(f, c.kind) > 0;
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
      if (c.smelts && !fuels.some(f => validFuel(f, c))) continue;
      reachable.add(c);
      for (const i of Object.keys(c.outputs)) available.add(i);
      if (c.smelts) for (const f of fuels) if (f.remainder && validFuel(f, c)) available.add(f.remainder);
    }
  });
  const burnable = new Map<string, Fuel[]>();
  for (const c of reachable) if (c.smelts && !burnable.has(c.kind)) {
    const distinct = new Map<string, Fuel>();
    for (const f of fuels) if (validFuel(f, c)) {
      distinct.set(JSON.stringify([f.item, smeltsPerFuel(f, c.kind), f.remainder]), f);
    }
    burnable.set(c.kind, [...distinct.values()]);
  }
  const useful = new Set<Conversion>();
  close(wanted, () => {
    for (const c of reachable) {
      const options = c.smelts ? burnable.get(c.kind)! : [];
      if (useful.has(c) || !(Object.keys(c.outputs).some(i => wanted.has(i))
        || options.some(f => f.remainder && wanted.has(f.remainder)))) continue;
      useful.add(c);
      for (const s of c.inputs) for (const i of s.options) if (available.has(i)) wanted.add(i);
      for (const f of options) wanted.add(f.item);
    }
  });
  const result: Process[] = [];
  for (const c of useful) {
    const station = c.player || workshop.handSeconds?.[c.kind] !== undefined ? "player" : c.kind;
    const measurement = workshop.recipeSeconds?.[c.id];
    // Merge equivalent partial bills before expanding the next slot. A+B and
    // B+A are interchangeable; A+A and B+B still compete for limited supplies.
    const seen = c.inputs.map(() => new Set<string>());
    const choices = c.inputs.map(s => [...new Set(s.options.filter(i => available.has(i)))]);
    const expand = (slot: number, inputs: Record<string, number>) => {
      const s = c.inputs[slot];
      if (s) {
        for (const i of choices[slot]!) {
          const next = { ...inputs, [i]: (inputs[i] ?? 0) + s.count };
          const key = JSON.stringify(quantities(next));
          if (seen[slot]!.has(key)) continue;
          seen[slot]!.add(key);
          expand(slot + 1, next);
        }
        return;
      }
      for (const fuel of c.smelts ? burnable.get(c.kind)! : [undefined]) {
        const ins = { ...inputs }, outs = { ...c.outputs };
        const n = fuel ? c.smelts! / smeltsPerFuel(fuel, c.kind) : 0;
        if (fuel) {
          ins[fuel.item] = (ins[fuel.item] ?? 0) + n;
          if (fuel.remainder) outs[fuel.remainder] = (outs[fuel.remainder] ?? 0) + n;
        }
        if (!screen && result.length >= 300) throw new Error(`More than 300 processing options at ${c.id}. Narrow the price sheet or processor kinds.`);
        const cycle = processingCycle(c, workshop, inputs, outs, n);
        const ref = typeof measurement === "object" ? measurement.ref : c.player?.ref;
        result.push({
          id: `run:${result.length}:${c.id}`, name: c.id,
          recipe: { id: c.id, station, ...cycle, yieldBasis: c.basis,
            ...(c.maxRunsPerHour !== undefined && { maxRunsPerHour: c.maxRunsPerHour }),
            ingredients: Object.keys(inputs), products: c.mixed ? Object.keys(c.outputs) : Object.keys(c.outputs).slice(0, 1) },
          ...(cycle.basis === "measured" && ref && { source: { kind: "measured", ref } }),
          inputsPerHour: ins, outputsPerHour: outs, site: { needsPlayerNearby: station === "player" },
        });
      }
    };
    expand(0, {});
  }
  return screen ? screen(result) : result;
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
  // The workshop can also make many things that neither use a crop nor feed
  // its production. Keep only the upstream closure of the candidate chain.
  const allowed = steps.filter(p => downstream.has(p) || !Object.keys(p.outputsPerHour).some(i => saleable.has(i)));
  const required = new Set([farm, ...downstream]);
  const needs = new Set([...required].flatMap(p => Object.keys(p.inputsPerHour)));
  do {
    before = needs.size;
    for (const p of allowed) {
      if (required.has(p) || !Object.keys(p.outputsPerHour).some(i => needs.has(i))) continue;
      required.add(p);
      for (const i of Object.keys(p.inputsPerHour)) needs.add(i);
    }
  } while (needs.size !== before);
  return { quotes, products, processes: new Map([farm, ...allowed.filter(p => required.has(p))].map(p => [p.id, p])) };
}
