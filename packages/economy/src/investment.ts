import { evaluatePlan, type EvaluationContext, type Plan, type Process } from "./index.js";
import { installations, optimizePlan, SearchBudgetExceeded, startup, type OptimizeOptions } from "./optimize.js";

export interface Footprint {
  blocks: number;
  volume: number;
  area: number;
  basis: string;
}

export interface Preferences {
  lifetime: number;
  blocksPerHour: number;
  costPerBlock: number;
  volumeScale: number;
  stackScale: number;
}

type Size = (p: Process) => Footprint;

/** Operating figures stay in currency. Only score includes the two soft preferences. */
export function investment(ctx: EvaluationContext, plan: Plan, size: Size, prefs: Preferences, profitPerHour: number, stacksPerHour: number) {
  const parts = installations(ctx, plan).map(({ process, count }) => ({ id: process.id, count, ...size(process) }));
  const sum = (field: "blocks" | "area" | "volume") => parts.reduce((n, p) => n + p.count * p[field], 0);
  const blocks = sum("blocks"), volume = sum("volume"), area = sum("area");
  const buildHours = blocks / prefs.blocksPerHour;
  const buildCost = blocks * prefs.costPerBlock;
  const runningHours = Math.max(0, prefs.lifetime - buildHours);
  const windowProfit = runningHours * profitPerHour - buildCost;
  const effort = volume / prefs.volumeScale + stacksPerHour / prefs.stackScale;
  const weightedHours = prefs.lifetime + runningHours * effort;
  return {
    parts, blocks, volume, area, buildHours, buildCost, runningHours, windowProfit,
    breakEvenHours: profitPerHour > 0 ? buildHours + buildCost / profitPerHour : null,
    profitPerVolume: volume ? profitPerHour / volume : null,
    profitPerArea: area ? profitPerHour / area : null,
    score: windowProfit / weightedHours, scorePerHourlyProfit: runningHours / weightedHours,
  };
}

type Constraints = Omit<OptimizeOptions, "handling" | "installation" | "buildTime" | "horizonHours" | "requireFarm" | "demand">;

/** Find a plan from scratch, including the option to build nothing. For t = build time / lifetime,
 * beating score s requires P - s*effort - (s + hourlyBuildCost)*t/(1-t) > s.
 * Tangents underestimate the convex penalty, so the MILP gives an upper bound on this test.
 * Add a cut at each solution and evaluate the actual window before accepting it. */
export function recommend(ctx: EvaluationContext, constraints: Constraints, size: Size, prefs: Preferences,
  handling: { limit?: number; perItem: (item: string) => number }, seeds: readonly Plan[] = []) {
  for (const [k, n] of Object.entries(prefs)) {
    if (!Number.isFinite(n) || (k === "costPerBlock" ? n < 0 : n <= 0)) throw new Error(`Invalid preference: ${k}.`);
  }
  const sizes = new Map<Process, Footprint>();
  const checkedSize = (p: Process) => {
    const known = sizes.get(p);
    if (known) return known;
    const f = size(p);
    if (!Number.isSafeInteger(f.blocks) || f.blocks < 1 || ![f.volume, f.area].every(n => Number.isFinite(n) && n > 0)) {
      throw new Error(`Invalid footprint for ${p.id}. Specify whole placements and positive area and volume.`);
    }
    sizes.set(p, f);
    return f;
  };
  const fraction = (p: Process) => checkedSize(p).blocks / prefs.blocksPerHour / prefs.lifetime;
  const cuts = new Set([0, 0.5, 0.9]);
  let score = 0;
  const idle: Plan = { entries: [] };
  let best = { plan: idle, evaluation: evaluatePlan(idle, ctx), objective: 0, optimal: true };
  let metrics = investment(ctx, best.plan, size, prefs, 0, 0);
  const hourlyCost = prefs.blocksPerHour * prefs.costPerBlock;
  const consider = (plan: typeof best) => {
    const stacks = Object.entries(plan.evaluation.netItemsPerHour).reduce((n, [id, v]) => n + Math.abs(v) * handling.perItem(id), 0);
    const test = investment(ctx, plan.plan, checkedSize, prefs, plan.evaluation.profitPerHour, stacks);
    if (test.score > score) {
      best = plan;
      metrics = test;
      score = test.score;
    }
    return test;
  };
  // Only accept feasible seeds, even if a caller supplies a plan from another market.
  // An installed site can be more expensive than the whole time budget.
  // Its individual lines may still be profitable as standalone businesses.
  const candidates = seeds.flatMap(plan => plan.entries.length > 1 ?
    [plan, ...plan.entries.map(entry => ({ entries: [entry] }))] : [plan]);
  for (const plan of candidates) {
    const evaluation = evaluatePlan(plan, ctx);
    if (evaluation.diagnostics.some(d => d.severity === "error" || d.code === "mspt-budget" || d.code === "mob-cap-shared")) continue;
    if (plan.entries.some(e => !Number.isFinite(e.count) || e.count <= 0)) continue;
    const farms = plan.entries.filter(e => !ctx.processes.get(e.processId)!.recipe);
    const installed = new Set(plan.entries.map(e => ctx.processes.get(e.processId)!));
    const ready = startup(ctx, installed);
    const counts = new Map<string, number>();
    for (const e of farms) {
      const key = JSON.stringify([e.siteId, e.processId]);
      counts.set(key, (counts.get(key) ?? 0) + e.count);
    }
    if (farms.reduce((n, e) => n + e.count, 0) > (constraints.maxFarms ?? Infinity) ||
      [...installed].some(p => !ready(p)) ||
      farms.some(e => !Number.isSafeInteger(e.count) ||
        counts.get(JSON.stringify([e.siteId, e.processId]))! > (constraints.maxCount?.(e.processId) ?? constraints.maxCountPerProcess)) ||
      plan.entries.some(e => constraints.allowedSites?.(e.processId, e.siteId) === false) ||
      evaluation.purchaseCostPerHour > (constraints.purchaseBudgetPerHour ?? Infinity) ||
      Object.entries(evaluation.netItemsPerHour).reduce((n, [id, v]) => n + Math.abs(v) * handling.perItem(id), 0) > (handling.limit ?? Infinity) ||
      constraints.resources?.some(r => plan.entries.reduce((n, e) => n + e.count * r.usage(ctx.processes.get(e.processId)!, e.siteId), 0) > r.limit)) continue;
    consider({ plan, evaluation, objective: evaluation.profitPerHour, optimal: false });
  }
  const solve = (weight: number) => optimizePlan(ctx, {
    ...constraints,
    buildTime: { hours: p => checkedSize(p).blocks, available: Math.max(0, Math.ceil(prefs.lifetime * prefs.blocksPerHour) - 1) },
    handling: { ...handling, price: weight / prefs.stackScale },
    installation: [...cuts].map(t => {
      const slope = (weight + hourlyCost) / (1 - t) ** 2;
      return { intercept: -slope * t ** 2, cost: p => slope * fraction(p) + weight * checkedSize(p).volume / prefs.volumeScale };
    }),
  });
  for (let i = 0; i < 16; i++) {
    const weight = score;
    let plan;
    try {
      plan = solve(weight);
    } catch (error) {
      if (error instanceof SearchBudgetExceeded) return { best, metrics, certified: false, iterations: i + 1 };
      throw error;
    }
    const test = consider(plan);
    const bound = plan.objective <= weight + 1e-6 * Math.max(1, weight);
    if (bound) return { best, metrics, certified: plan.optimal, iterations: i + 1 };
    const t = test.buildHours / prefs.lifetime;
    cuts.add(t);
  }
  return { best, metrics, certified: false, iterations: 16 };
}
