/**
 * Plan optimizer: how many of each process to run at which site, for the
 * highest profit per hour – as a mixed-integer linear program.
 *
 * Variables: count per process and site (integer), sold and bought amount per
 * item, whether an item is sold or bought (0/1), whether an AFK site is used (0/1).
 * Constraints: inputs are produced by other processes or bought; sales stay
 * within what the market absorbs; mob cap per site (hard: ≤ 100 %, so mob
 * farms do not starve each other); load budget per site; AFK sites ≤ accounts.
 * Objective: revenue − purchases − build cost spread over `horizonHours`.
 *
 * The result is re-checked with evaluatePlan, the same function that rates
 * hand-made plans, so the two cannot drift apart unnoticed.
 */

import { type EvaluationContext, type Optimizer, type Plan, type PlanEvaluation, type Process, evaluatePlan } from "./index.js";
import { solveMilp } from "./milp.js";
import { stationKey } from "./processing.js";

export interface OptimizeOptions {
  /** Upper bound per process and site */
  readonly maxCountPerProcess: number;
  /** Per-process upper bound, overriding maxCountPerProcess */
  readonly maxCount?: (processId: string) => number | undefined;
  /** Spread build cost over this many hours of running (default: ignore build cost) */
  readonly horizonHours?: number;
  /** Which sites a process may run at (default: all) */
  readonly allowedSites?: (processId: string, siteId: string) => boolean;
  /** Branch-and-bound budget */
  readonly maxNodes?: number;
  /** Minimum net output per hour, after internal demand, before sales. */
  readonly demand?: Readonly<Record<string, number>>;
  readonly maxFarms?: number;
  readonly requireFarm?: boolean;
  /** Cash available for net inputs before selling the output. */
  readonly purchaseBudgetPerHour?: number;
  /** Charge handling on external inputs and final outputs, even unsold stock. */
  readonly handling?: { limit?: number; perItem: (item: string) => number; price?: number };
  /** Charge once per farm or dedicated machine, never per recipe run.
   * Each line is a lower bound on the same convex installation penalty. */
  readonly installation?: readonly { intercept: number; cost: (p: Process) => number }[];
  readonly buildTime?: { hours: (p: Process) => number; available: number };
  /** Shared resources consumed per installed farm or recipe run. */
  readonly resources?: readonly { name: string; limit: number; usage: (process: Process, siteId: string) => number }[];
}

export interface OptimizedPlan {
  readonly plan: Plan;
  readonly evaluation: PlanEvaluation;
  /** Objective value of the program (profit per hour minus build cost per hour) */
  readonly objective: number;
  /** False if the search budget ran out before optimality was proven */
  readonly optimal: boolean;
}

export class InfeasiblePlan extends Error {}
export class SearchBudgetExceeded extends Error {}

/** Reconstruct dedicated machine counts from the executed jobs, independently of solver variables. */
export function installations(ctx: EvaluationContext, plan: Plan) {
  const grouped = new Map<string, { process: Process; seconds: number }>();
  const units: { process: Process; count: number }[] = [];
  for (const e of plan.entries) {
    const process = ctx.processes.get(e.processId)!;
    if (!process.recipe) units.push({ process, count: e.count });
    else if (process.recipe.station !== "player" && ctx.sites.get(e.siteId)!.machineLimits) {
      const key = JSON.stringify([e.siteId, process.recipe.station, stationKey(process)]);
      const group = grouped.get(key) ?? { process, seconds: 0 };
      group.seconds += e.count * process.recipe.seconds;
      grouped.set(key, group);
    }
  }
  for (const { process, seconds } of grouped.values()) units.push({ process, count: Math.max(1, Math.ceil((seconds - 1e-6) / 3600)) });
  return units;
}

/** Startup can use installed equipment and a one-off purchase, but not an unbuilt farm. */
export function startup(ctx: EvaluationContext, installed: Set<Process>) {
  const stock = new Set<string>();
  for (const [i, q] of ctx.quotes) if (q.buyPrice !== undefined && q.maxBuyPerHour !== 0) stock.add(i);
  const ready = (p: Process) => Object.entries(p.inputsPerHour).every(([i, n]) => !n || stock.has(i));
  let size;
  do {
    size = stock.size;
    for (const p of installed) if (ready(p)) {
      for (const [i, n] of Object.entries(p.outputsPerHour)) if (n > 0) stock.add(i);
    }
  } while (stock.size !== size);
  return ready;
}

export function optimizePlan(ctx: EvaluationContext, o: OptimizeOptions): OptimizedPlan {
  const processes = [...ctx.processes.values()];
  const sites = [...ctx.sites.values()];
  const items = [...new Set([...Object.keys(o.demand ?? {}), ...processes.flatMap((p) => [...Object.keys(p.inputsPerHour), ...Object.keys(p.outputsPerHour)])])];
  if (!Number.isSafeInteger(ctx.accounts) || ctx.accounts < 0 || o.horizonHours !== undefined && !(o.horizonHours > 0 && Number.isFinite(o.horizonHours))) {
    throw new Error("Specify a nonnegative account count and positive build horizon.");
  }

  // Variable layout
  const counts: Array<{ p: (typeof processes)[number]; s: (typeof sites)[number]; j: number; max: number }> = [];
  let n = 0;
  for (const p of processes) for (const s of sites) {
    if (p.site.needsPlayerNearby && !s.needsAccount || s.needsAccount && !ctx.accounts || o.allowedSites?.(p.id, s.id) === false) continue;
    const max = p.recipe ? (s.processingSeconds?.[p.recipe.station] ?? 0) / p.recipe.seconds : o.maxCount?.(p.id) ?? o.maxCountPerProcess;
    if (max < 0 || !Number.isFinite(max) || (!p.recipe && !Number.isSafeInteger(max))) throw new Error(`Invalid limit for ${p.id}.`);
    if (max) counts.push({ p, s, j: n++, max });
  }
  const setups = new Map<string, { p: Process; site: string; station: string; j: number; work: [number, number][]; materials?: Process["buildCost"] }>();
  for (const s of sites) {
    if (s.machineMaterials && !s.machineLimits) throw new Error(`Set machineLimits for machine materials at ${s.id}.`);
    for (const [kind, limit] of Object.entries(s.machineLimits ?? {})) {
      if (kind === "player" || !Number.isSafeInteger(limit) || limit < 0) throw new Error(`Invalid machine count for ${kind}.`);
    }
  }
  for (const { p, s, j } of counts) {
    if (!p.recipe || !s.machineLimits || p.recipe.station === "player") continue;
    const { station, seconds } = p.recipe;
    const key = JSON.stringify([s.id, station, stationKey(p)]);
    const setup = setups.get(key) ?? { p, site: s.id, station, j: n++, work: [], materials: s.machineMaterials?.[station] ?? p.recipe.machineMaterials };
    setup.work.push([j, seconds]);
    setups.set(key, setup);
  }
  const sell = new Map(items.filter(i => ctx.quotes.get(i)?.sellPrice).map(i => [i, n++]));
  const bulk = new Map(items.filter(i => ctx.quotes.get(i)?.bulkPrice).map(i => [i, n++]));
  const buy = new Map(items.filter(i => ctx.quotes.get(i)?.buyPrice !== undefined).map(i => [i, n++]));
  const used = new Map(sites.filter((s) => s.needsAccount).map((s) => [s.id, n++]));
  // Per item: 1 = sell surplus, 0 = buy shortfall. Without it the program would
  // buy cheap and resell dear – an arbitrage the plan evaluation does not do.
  const sells = new Map(items.filter(i => (ctx.quotes.get(i)?.sellPrice ?? 0) > (ctx.quotes.get(i)?.buyPrice ?? Infinity)).map(i => [i, n++]));

  const penalty = o.installation?.length ? n++ : undefined;
  const c = new Array<number>(n).fill(0);
  const A: number[][] = [];
  const b: number[] = [];
  const row = (coefs: ReadonlyArray<readonly [number, number]>, rhs: number) => {
    const r = new Array<number>(n).fill(0);
    for (const [j, v] of coefs) r[j]! += v;
    A.push(r);
    b.push(rhs);
  };

  // Objective
  if (penalty !== undefined || o.buildTime) {
    const units = [...counts.filter(x => !x.p.recipe), ...setups.values()];
    if (o.buildTime) {
      const { hours, available } = o.buildTime;
      const terms = units.map(({ p, j }) => [j, hours(p)] as const);
      if (![available, ...terms.map(t => t[1])].every(v => v >= 0 && Number.isFinite(v))) throw new Error("Invalid build time.");
      row(terms, available);
    }
    if (penalty !== undefined) {
      c[penalty] = -1;
      for (const line of o.installation!) {
        const terms = units.map(({ p, j }) => [j, line.cost(p)] as const);
        if (!Number.isFinite(line.intercept) || terms.some(([, v]) => !Number.isFinite(v) || v < 0)) {
          throw new Error("Specify a finite intercept and nonnegative installation costs.");
        }
        row([...terms, [penalty, -1]], -line.intercept);
      }
    }
  }
  for (const i of items) {
    const q = ctx.quotes.get(i);
    if (q?.sellPrice) c[sell.get(i)!] = q.sellPrice;
    if (q?.bulkPrice) c[bulk.get(i)!] = q.bulkPrice;
    if (q?.buyPrice !== undefined) c[buy.get(i)!] = -q.buyPrice;
  }
  if (o.horizonHours) {
    for (const { p, j } of counts) {
      let value = 0;
      for (const [item, k] of Object.entries(p.buildCost ?? {})) value += k * (ctx.quotes.get(item)?.buyPrice ?? 0);
      c[j]! -= value / o.horizonHours;
    }
  }

  for (const { j, work, materials } of setups.values()) {
    row([...work, [j, -3600]], 0);
    for (const [item, count] of Object.entries(materials ?? {})) {
      if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Invalid material count for ${item}.`);
      if (o.horizonHours) c[j]! -= count * (ctx.quotes.get(item)?.buyPrice ?? 0) / o.horizonHours;
    }
  }

  // Share each available item between all recipes, farms and sale channels.
  if (o.purchaseBudgetPerHour !== undefined) {
    if (!Number.isFinite(o.purchaseBudgetPerHour) || o.purchaseBudgetPerHour < 0) throw new Error("Specify a nonnegative purchase budget.");
    row([...buy].map(([i, j]) => [j, ctx.quotes.get(i)!.buyPrice!] as const), o.purchaseBudgetPerHour);
  }
  for (const resource of o.resources ?? []) {
    const terms = counts.map(({ p, j, s }) => [j, resource.usage(p, s.id)] as const);
    if ([resource.limit, ...terms.map(t => t[1])].some(x => !Number.isFinite(x) || x < 0)) {
      throw new Error(`Use finite nonnegative quantities for ${resource.name}.`);
    }
    row(terms, resource.limit);
  }
  if (o.requireFarm) row(counts.filter(x => !x.p.recipe).map(x => [x.j, -1] as const), -1);
  if (o.maxFarms !== undefined) {
    if (!Number.isSafeInteger(o.maxFarms) || o.maxFarms < 0) throw new Error("Specify a nonnegative farm count.");
    row(counts.filter(x => !x.p.recipe).map(x => [x.j, 1] as const), o.maxFarms);
  }
  const handling: [number, number][] = [];
  for (const i of items) {
    const needed = counts.map(({ p, j }) => [j, (p.inputsPerHour[i] ?? 0) - (p.outputsPerHour[i] ?? 0)] as const);
    const target = o.demand?.[i] ?? 0;
    if (!Number.isFinite(target) || target < 0) throw new Error(`Invalid production target for ${i}.`);
    if (target) row(needed, -target);
    const q = ctx.quotes.get(i);
    const sale = sell.get(i), surplus = bulk.get(i), purchase = buy.get(i), side = sells.get(i);
    if (o.handling) {
      const cost = o.handling.perItem(i);
      if (!Number.isFinite(cost) || cost < 0) throw new Error(`Invalid handling cost for ${i}.`);
      // |net| = net + 2 * shortfall. In the program purchases are at
      // least the shortfall, with no incentive to buy more.
      for (const [j, need] of needed) if (need) handling.push([j, -need * cost]);
      if (purchase !== undefined) handling.push([purchase, 2 * cost]);
    }
    const sales = [sale, surplus].filter((j): j is number => j !== undefined).map(j => [j, 1] as const);
    if ((q?.bulkPrice ?? 0) > (q?.sellPrice ?? 0)) throw new Error(`Bulk price exceeds top price for ${i}.`);
    const balance = [...needed, ...sales];
    if (purchase !== undefined) balance.push([purchase, -1]);
    row(balance, 0);
    if (sale !== undefined && q?.maxSellPerHour !== undefined) row([[sale, 1]], q.maxSellPerHour);
    if (purchase !== undefined && q?.maxBuyPerHour !== undefined) row([[purchase, 1]], q.maxBuyPerHour);
    if (side !== undefined) {
      const big = 1 + counts.reduce((t, { p, max }) => t + max * ((p.outputsPerHour[i] ?? 0) + (p.inputsPerHour[i] ?? 0)), 0);
      row([...sales, [side, -big]], 0);
      row([[purchase!, 1], [side, big]], big);
      row([[side, 1]], 1);
    }
  }

  if (o.handling?.limit !== undefined) {
    if (!Number.isFinite(o.handling.limit) || o.handling.limit < 0) throw new Error("Specify a nonnegative handling budget.");
    row(handling, o.handling.limit);
  }
  const price = o.handling?.price ?? 0;
  if (!Number.isFinite(price) || price < 0) throw new Error("Specify a nonnegative handling price.");
  for (const [j, amount] of handling) c[j]! -= amount * price;
  // A hall of villagers is a fixed resource even if two sites or input
  // variants can use it. Charge the total against the same restock limit.
  const offers = new Map<string, { limit: number; jobs: [number, number][] }>();
  for (const { p, j } of counts) if (p.recipe?.maxRunsPerHour !== undefined) {
    const { id, maxRunsPerHour: limit } = p.recipe;
    const offer = offers.get(id) ?? { limit, jobs: [] };
    if (!Number.isFinite(limit) || limit < 0 || offer.limit !== limit) throw new Error(`Invalid offer limit for ${id}.`);
    offer.jobs.push([j, 1]);
    offers.set(id, offer);
  }
  for (const { jobs, limit } of offers.values()) row(jobs, limit);

  for (const s of sites) {
    const here = counts.filter((x) => x.s.id === s.id);
    const operators = here.filter(x => x.p.site.occupiesPlayer).map(x => [x.j, 3600] as const);
    const hands = here.filter(x => x.p.recipe?.station === "player").map(x => [x.j, x.p.recipe!.seconds] as const);
    if (operators.length || hands.length) row([...operators, ...hands], 3600);
    // Mob caps
    for (const share of ["hostileMobCapShare", "passiveMobCapShare"] as const) {
      const coefs = here.filter((x) => (x.p.site[share] ?? 0) > 0).map((x) => [x.j, x.p.site[share]!] as const);
      if (coefs.length) row(coefs, 1);
    }
    // Load budget
    if (s.msptBudget !== undefined) {
      const coefs = here.filter((x) => (x.p.site.msptCost ?? 0) > 0).map((x) => [x.j, x.p.site.msptCost!] as const);
      if (coefs.length) row(coefs, s.msptBudget);
    }
    // A process runs at an AFK site only if the site is used by an account
    const u = used.get(s.id);
    for (const x of here) {
      if (x.p.recipe) continue;
      if (u === undefined) row([[x.j, 1]], x.max);
      else row([[x.j, 1], [u, -x.max]], 0);
    }
    for (const [station, seconds] of Object.entries(s.processingSeconds ?? {})) {
      const jobs = here.filter(x => x.p.recipe?.station === station).map(x => [x.j, x.p.recipe!.seconds] as const);
      if (!jobs.length) continue;
      if (s.machineLimits && station !== "player") {
        const fixed = [...setups.values()].filter(x => x.site === s.id && x.station === station);
        row(fixed.map(x => [x.j, 1] as const), s.machineLimits[station] ?? 0);
      }
      if (u === undefined) row(jobs, seconds);
      else row([...jobs, [u, -seconds]], 0);
    }
    if (u !== undefined) row([[u, 1]], 1);
  }
  if (used.size) row([...used.values()].map((j) => [j, 1] as const), ctx.accounts);

  const integers = new Set([...counts.filter(x => !x.p.recipe).map((x) => x.j), ...used.values(), ...sells.values()]);
  for (const x of setups.values()) integers.add(x.j);
  // Net flow alone admits closed loops with no first input. If the best plan
  // contains one, it must add at least one currently absent, startable farm
  // or drop the blocked jobs. Re-solve without excluding valid alternatives.
  let remaining = o.maxNodes ?? 20_000;
  let r;
  for (;;) {
    r = solveMilp({ c, A, b, integers }, { maxNodes: remaining });
    remaining -= r.nodes;
    if (r.status === "infeasible") throw new InfeasiblePlan("Plan optimisation: infeasible.");
    if (r.status === "unbounded") throw new Error("Plan optimisation: unbounded.");
    if (!("x" in r) || !r.x) throw new SearchBudgetExceeded("Plan optimisation: no plan found within the search budget.");
    const solution = r.x;
    const installed = new Set(counts.filter(({ p, j }) => p.recipe || solution[j]! > 1e-9).map(x => x.p));
    const ready = startup(ctx, installed);
    const blocked = counts.filter(({ p, j }) => solution[j]! > 1e-9 && !ready(p));
    if (!blocked.length) break;
    const sources = counts.filter(({ p }) => !installed.has(p) && ready(p));
    for (const job of blocked) row([[job.j, 1], ...sources.map(x => [x.j, -job.max] as const)], 0);
  }
  const x = r.x;
  // Undo last-bit noise from rescaling, not genuine partial recipe runs.
  const count = (v: number, p: Process) => !p.recipe || Math.abs(v - Math.round(v)) <= 16 * Number.EPSILON * v ? Math.round(v) : v;
  const plan: Plan = {
    entries: counts.filter(({ j }) => x[j]! > 1e-9).map(({ p, s, j }) => ({ processId: p.id, siteId: s.id, count: count(x[j]!, p) })),
  };
  const evaluation = evaluatePlan(plan, ctx);
  let friction = 0;
  // A branch can force a machine on, then exclude the farm feeding it.
  // At the node limit the incumbent may still include that idle hardware.
  // Check its full price against the solver, but return the lean installation.
  let idleCost = 0;
  if (r.status === "limit") {
    for (const { j, work } of setups.values()) {
      const seconds = work.reduce((s, [k, t]) => s + x[k]! * t, 0);
      const required = seconds > 0 ? Math.max(1, Math.ceil((seconds - 1e-6) / 3600)) : 0;
      idleCost -= Math.max(0, x[j]! - required) * c[j]!;
    }
  }
  if (o.buildTime) {
    const { hours, available } = o.buildTime;
    if (installations(ctx, plan).reduce((sum, u) => sum + u.count * hours(u.process), 0) > available + 1e-6) {
      throw new Error("Plan exceeds available construction time.");
    }
  }
  if (o.installation?.length) {
    const units = installations(ctx, plan);
    friction = Math.max(0, ...o.installation.map(line => units.reduce((s, u) => s + line.cost(u.process) * u.count, line.intercept)));
    if (r.status === "limit") {
      const installed = [...counts.filter(x => !x.p.recipe), ...setups.values()];
      const charged = Math.max(0, ...o.installation.map(line =>
        installed.reduce((sum, { p, j }) => sum + line.cost(p) * x[j]!, line.intercept)));
      idleCost += Math.max(0, charged - friction);
    }
  }
  if (o.handling) {
    const amount = Object.entries(evaluation.netItemsPerHour).reduce((n, [i, v]) => n + Math.abs(v) * o.handling!.perItem(i), 0);
    if (amount > (o.handling.limit ?? Infinity) + 1e-6) throw new Error("Plan exceeds handling budget.");
    friction += amount * price;
  }
  if (evaluation.purchaseCostPerHour > (o.purchaseBudgetPerHour ?? Infinity) + 1e-6) throw new Error("Plan exceeds purchase budget.");
  for (const resource of o.resources ?? []) {
    const amount = plan.entries.reduce((n, e) => n + e.count * resource.usage(ctx.processes.get(e.processId)!, e.siteId), 0);
    if (amount > resource.limit + 1e-6) throw new Error(`Plan exceeds ${resource.name}.`);
  }
  const objective = evaluation.profitPerHour - evaluation.buildCostValue / (o.horizonHours ?? Infinity) - friction;
  const error = evaluation.diagnostics.find(d => d.severity === "error");
  for (const [i, target] of Object.entries(o.demand ?? {})) {
    if ((evaluation.netItemsPerHour[i] ?? 0) + 1e-6 < target) throw new Error(`Plan verification failed: unmet target for ${i}.`);
  }
  const expected = r.value! + idleCost;
  if (error || Math.abs(objective - expected) > 1e-6 * Math.max(1, Math.abs(objective))) {
    throw new Error(`Plan verification failed: ${error?.message ?? `the item balance (${objective}) differs from the solver objective (${expected})`}.`);
  }
  return { plan, evaluation, objective, optimal: r.status === "optimal" };
}

export const milpOptimizer: Optimizer = {
  id: "milp",
  optimize: (ctx, options) => optimizePlan(ctx, options).plan,
};
