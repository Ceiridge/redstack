import type { ComponentBuilder, ResolvedAssembly, Vec3 } from "@redstack/core";
import { type Action, type Expectation, type ScenarioOptions, type Service, scenario } from "./index.js";

type Link = { label: string; at: Vec3; note: string };
type Step = { title: string; text: string; links: readonly Link[]; actions: readonly Action[] };

/** Keep the stock list, actions, service interval and linked operator guide together.
 * The expected results belong to the test, never to the operating plan. */
export function operation(plan: {
  setup: Step;
  start: Step;
  service: Omit<Step, "actions"> & Omit<Service, "collect">;
  consumption: readonly { item: string; perHour: number; note: string }[];
}) {
  const { setup, start, service, consumption } = plan;
  const { title, text, links, ...cycle } = service;
  const actions = [...setup.actions, ...start.actions];
  const stock: Record<string, number> = {};
  for (const a of actions) {
    if (a.type !== "insert" && a.type !== "drop" && a.type !== "throw") continue;
    if (!Number.isSafeInteger(a.count) || a.count < 1) throw new Error(`Check the initial quantity for ${a.item}.`);
    stock[a.item] = (stock[a.item] ?? 0) + a.count;
  }
  return {
    stock, actions, setup: setup.actions, start: start.actions,
    guide(f: ComponentBuilder) {
      for (const s of [setup, start, { title, text, links }]) f.operate(s.title, s.text, s.links);
      for (const p of consumption) f.needs(p.item, p.perHour, "game-mechanic", p.note);
    },
    service(collect: readonly Vec3[]): Service { return { ...cycle, collect }; },
  };
}

/** Each constraint is checked in every run. A missing item is not a measured zero. */
export function stockChecks(counts: Readonly<Record<string, number>>, at?: "end"): Expectation[] {
  return Object.entries(counts).map(([item, n]) => {
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Specify a whole stock count for ${item}.`);
    return { type: "stock-range", item, min: n, max: n, ...(at ? { at } : {}) };
  });
}

export type Checks = {
  throughout?: Record<string, number>;
  end?: Record<string, number>;
  minimum?: Record<string, number>;
  perShift?: Record<string, number | readonly number[]>;
  clean?: true | readonly Vec3[];
  tolerance?: number;
  extra?: readonly Expectation[];
};

/** Build a standard check from an independent acceptance contract. */
export function verify(a: ResolvedAssembly, o: ScenarioOptions, checks: Checks) {
  const expectations: Expectation[] = [
    ...(o.expectations ?? []),
    ...(checks.extra ?? []),
    ...stockChecks(checks.throughout ?? {}),
    ...stockChecks(checks.end ?? {}, "end"),
  ];
  for (const [item, perHour] of Object.entries(checks.minimum ?? {})) {
    expectations.push({ type: "rate-at-least", item, perHour });
  }
  for (const [item, value] of Object.entries(checks.perShift ?? {})) {
    expectations.push(typeof value === "number" ? { type: "shift-range", item, min: value, max: value }
      : { type: "shift-stock", item, counts: value });
  }
  if (checks.tolerance !== undefined) expectations.push({ type: "matches-flow-model", tolerance: checks.tolerance });
  if (checks.clean) expectations.push(checks.clean === true ? { type: "no-ground-items" } : { type: "no-ground-items", except: checks.clean });
  if (!expectations.length) throw new Error("Specify an acceptance check or use scenario() for a measurement.");
  return scenario(a, { ...o, expectations });
}

/** Generate transition tests from a common startup. The warm-up and measurement start after the transition. */
export function operatingTests(a: ResolvedAssembly, base: ScenarioOptions & { name: string }, plan: {
  stock: readonly Action[];
  start: readonly Action[];
  stop: readonly Action[];
  runTicks: number;
  waitTicks: number;
  /** Let the intake drain before checking that idle and blocked machines keep all stock. */
  settleStockTicks?: number;
  production: Checks;
  idle: Checks;
  /** Run without the missing supply, wait, then replenish it. */
  starvation: { initial: readonly Action[]; refill: readonly Action[] };
  full: { actions: readonly Action[]; checks: Checks };
  contamination: { actions: readonly Action[]; checks: Checks };
  operator: { actions: readonly Action[]; checks: Checks; options?: Pick<ScenarioOptions, "world" | "durationTicks" | "measure" | "sampleEveryTicks" | "repeats"> };
  service: Service;
  shifts: number;
  endurance: Checks;
}) {
  const { stock, start, stop, production, service } = plan;
  const running = [...stock, ...start];
  const settled = plan.settleStockTicks ? [...stock, { type: "wait" as const, ticks: plan.settleStockTicks }] : stock;
  const run = { type: "wait", ticks: plan.runTicks } as const;
  const wait = { type: "wait", ticks: plan.waitTicks } as const;
  const test = (suffix: string, actions: readonly Action[], checks: Checks, options: Partial<ScenarioOptions> = {}) =>
    () => verify(a, { ...base, ...options, name: `${base.name}-${suffix}`, actions: [...(base.actions ?? []), ...actions] }, checks);
  const shifts = (mode: "endurance" | "chunk-reload" | "server-restart") => test(mode, running, plan.endurance, {
    durationTicks: plan.shifts * service.everyTicks,
    service: mode === "endurance" ? service : { ...service, pause: [...service.pause, { type: mode }] },
  });
  return {
    cold: test("cold", running, production),
    production: test("production", [...running, run], production),
    idle: test("idle", settled, plan.idle),
    refill: test("refill", [...plan.starvation.initial, wait, ...plan.starvation.refill], production),
    resume: test("resume", [...running, run, ...stop, wait, ...start], production),
    full: test("full", [...plan.full.actions, ...settled, ...start], plan.full.checks),
    contamination: test("contamination", [...running, ...plan.contamination.actions], plan.contamination.checks),
    operator: test("operator", plan.operator.actions, plan.operator.checks, plan.operator.options),
    endurance: shifts("endurance"),
    "chunk-reload": shifts("chunk-reload"),
    "server-restart": shifts("server-restart"),
  };
}
