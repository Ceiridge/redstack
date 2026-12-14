import {
  type Assembly, type AssemblyOptions, type Environment, type Vec3, VANILLA_26_3, assembly,
  bounds, interfaces, key, operatorSpot, runChecks,
} from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { type Product, planPacking } from "./packing.js";

export interface Supply {
  item: string;
  perHour: number;
  /** Slots available for the first load. One slot holds one stack. */
  slots: number;
  stack?: number;
  /** Round up to convenient batches, for example 16 stacks per trip. */
  batch?: number;
  /** Stock tied up in branches or filters before steady production. */
  reserve?: number;
}

export interface FarmRequest extends AssemblyOptions {
  production: Readonly<Record<string, number>>;
  /** Total run including visits. Only serviceHours must fit without intervention. */
  hours: number;
  serviceHours: number;
  packing: "loose" | "shulker";
  operator?: "single-spot" | "walk";
  limits?: { size?: Vec3; blocks?: number; frames?: number };
  weights?: { footprint?: number; height?: number; blocks?: number; hoppers?: number };
}

export function stockPlan(input: Supply, hours: number, serviceHours: number) {
  const { item, slots, stack = 64, batch = 1, reserve = 0, perHour } = input;
  if (!item || ![1, 16, 64].includes(stack) || ![slots, batch].every(n => Number.isSafeInteger(n) && n > 0) || !Number.isSafeInteger(reserve) || reserve < 0 ||
      ![hours, serviceHours, perHour].every(n => n > 0 && Number.isFinite(n)) || serviceHours > hours) {
    throw new Error(`Check service interval, capacity and demand for ${item}.`);
  }
  const shifts = Math.ceil(hours / serviceHours);
  const round = (count: number) => Math.ceil(count / (stack * batch)) * batch;
  const shift = round(perHour * serviceHours + reserve);
  const first = Math.min(slots, round(perHour * hours + reserve));
  if (shift > slots) throw new Error(`${item}: need ${shift} slots per shift but have ${slots}. Shorten the service interval.`);
  // Spread the deficit over the visits. A short last shift still needs the preceding shifts covered.
  const deficit = (n: number) => n > 1 ? Math.max(0, perHour * Math.min(hours, n * serviceHours) + reserve - first * stack) / (n - 1) : 0;
  const topUp = round(Math.max(deficit(shifts - 1), deficit(shifts)));
  return { ...input, stack, shifts, first, shift, topUp };
}

export interface FarmPlan {
  env: Environment;
  hours: number;
  serviceHours: number;
  stock: Readonly<Record<string, ReturnType<typeof stockPlan>>>;
  products: readonly Product[];
  packing?: ReturnType<typeof planPacking>;
}

export interface MachineLayout {
  name: string;
  products: readonly Product[];
  inputs: readonly Supply[];
  packing: FarmRequest["packing"];
  /** Number of loose stacks or full boxes that fit for each item. */
  outputSlots: Readonly<Record<string, number>>;
  build: (f: Assembly, plan: FarmPlan) => void;
  access?: Parameters<typeof operatorSpot>[1] | { entry: Vec3 };
}

export type FarmMachine = (request: FarmRequest, env: Environment) => Iterable<MachineLayout>;

/** Search real placements. Screen by demand before building and by delivered flow after routing. */
export function farm(name: string, request: FarmRequest & { machine: FarmMachine }) {
  const { hours, serviceHours, packing, limits, production, env = VANILLA_26_3, weights = {} } = request;
  const targets = Object.entries(production);
  if (!targets.length || ![hours, serviceHours, ...Object.values(production)].every(n => n > 0 && Number.isFinite(n))
    || hours < serviceHours || !Object.values(weights).every(n => Number.isFinite(n) && n >= 0)) {
    throw new Error("Specify positive rates and hours, a service interval within the run and nonnegative weights.");
  }
  const rejected: { layout: string; reason: string }[] = [];
  const evaluate = (layout: MachineLayout) => {
    if (layout.packing !== packing) throw new Error(`Requires ${packing} delivery.`);
    const { products, inputs } = layout;
    for (const [item, rate] of targets) {
      if (!products.some(p => p.item === item && p.perHour >= rate)) throw new Error(`${item}: need ${rate}/h.`);
    }
    if (new Set(inputs.map(s => s.item)).size !== inputs.length || new Set(products.map(p => p.item)).size !== products.length) {
      throw new Error("Combine repeated lanes into one demand per item.");
    }
    const plan: FarmPlan = {
      env, hours, serviceHours, products,
      stock: Object.fromEntries(inputs.map(s => [s.item, stockPlan(s, hours, serviceHours)])),
      ...(packing === "shulker" ? { packing: planPacking(env, products, serviceHours) } : {}),
    };
    const needed = new Map<string, number>();
    for (const [i, p] of products.entries()) {
      const need = plan.packing?.lanes[i]?.boxes ?? Math.ceil(p.perHour * serviceHours / (p.stackSize ?? 64));
      if (!(need > 0 && need <= (layout.outputSlots[p.item] ?? 0))) throw new Error(`${p.item}: need ${need} output slots per shift.`);
      needed.set(p.item, need);
    }
    const design = assembly(name, f => {
      f.layout({ maxSize: limits?.size, maxBlocks: limits?.blocks, maxFrames: limits?.frames });
      layout.build(f, plan);
    }, { env, palette: request.palette, materials: request.materials });
    const built = design.resolve();
    const flow = analyzeFlow(built);
    const diagnostics = [...runChecks(built), ...flow.diagnostics];
    const errors = diagnostics.filter(d => d.severity === "error");
    if (errors.length) throw new Error(errors.map(e => e.message).slice(0, 3).join(" "));
    for (const { item, perHour: rate } of products) {
      if (!((flow.storedPerHour[item] ?? 0) >= rate - 1e-8)) throw new Error(`${item}: routes deliver ${flow.storedPerHour[item] ?? 0}/h, need ${rate}/h.`);
    }
    const endpoints = interfaces(built).flatMap(i => i.endpoints);
    // Use dedicated bins first. Shared storage can absorb only the remaining demand.
    endpoints.sort((a, b) => Number(a.spec.role === "delivery" && !!a.spec.shared) - Number(b.spec.role === "delivery" && !!b.spec.shared));
    const occupied = new Set<string>();
    const remaining = new Map(needed);
    for (const { spec, cells } of endpoints) {
      if (!("slots" in spec)) continue;
      for (const p of cells) {
        if (occupied.has(key(p))) throw new Error(`Count storage at ${key(p)} only once.`);
        occupied.add(key(p));
      }
      if (spec.role !== "delivery" || !!spec.packed !== (packing === "shulker")) continue;
      const pool = [spec.item, ...spec.shared ?? []];
      let slots = spec.slots * cells.length;
      for (const item of pool) {
        const product = products.find(p => p.item === item);
        if (!product || (product.stackSize ?? 64) !== (spec.stack ?? 64)) continue;
        const count = remaining.get(item)!;
        const used = Math.min(slots, count);
        slots -= used;
        remaining.set(item, count - used);
      }
    }
    for (const [item, count] of remaining) if (count > 0) throw new Error(`Install ${count} more output slots for ${item}.`);
    for (const s of inputs) {
      const actual = endpoints.reduce((n, e) => n + ("slots" in e.spec && e.spec.role !== "delivery" && e.spec.item === s.item
        ? e.cells.length * e.spec.slots * (e.spec.stack ?? 64) : 0), 0);
      if (actual < plan.stock[s.item]!.first * (s.stack ?? 64)) throw new Error(`Not enough installed storage for ${s.item}.`);
    }
    let operator: Vec3 | undefined;
    if (request.operator === "single-spot") {
      if (!layout.access) throw new Error("Declare the operator entrance.");
      const targets = "targets" in layout.access ? layout.access.targets :
        endpoints.flatMap(e => e.spec.role === "control" || e.spec.role === "start" ||
          ("slots" in e.spec && e.spec.role !== "reserve" && e.spec.role !== "bulk") ? e.cells : []);
      if (!targets.length) throw new Error("Declare click targets.");
      operator = operatorSpot(built, { ...layout.access, targets });
    }
    const { min, max } = bounds(built);
    const footprint = (max[0] - min[0] + 1) * (max[2] - min[2] + 1);
    const height = max[1] - min[1] + 1;
    const hoppers = [...built.blocks.values()].filter(b => b.block.id === "minecraft:hopper").length;
    const blocks = built.blocks.size;
    const score = footprint * (weights.footprint ?? 1) + height * (weights.height ?? 1) +
      blocks * (weights.blocks ?? 1) + hoppers * (weights.hoppers ?? 5);
    return { design, plan, operator, layout: layout.name, footprint, height, blocks, hoppers, score,
      rates: flow.storedPerHour, bases: [...flow.bases], warnings: diagnostics.filter(d => d.severity === "warning") };
  };
  const ranked: ReturnType<typeof evaluate>[] = [];
  const seen = new Set<string>();
  for (const layout of request.machine(request, env)) {
    if (seen.has(layout.name) || seen.size >= 256) throw new Error("Give at most 256 distinct layout names.");
    seen.add(layout.name);
    try { ranked.push(evaluate(layout)); }
    catch (e) { rejected.push({ layout: layout.name, reason: e instanceof Error ? e.message : String(e) }); }
  }
  ranked.sort((a, b) => a.score - b.score || a.blocks - b.blocks || a.layout.localeCompare(b.layout));
  if (!ranked.length) throw new Error(`${name}: no feasible layout. ${rejected.slice(0, 4).map(r => `${r.layout}: ${r.reason}`).join(" ")}`);
  return { ...ranked[0]!, ranked, rejected };
}
