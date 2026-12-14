import { add, interfaces, key, type ResolvedAssembly, type Vec3 } from "@redstack/core";
import { scenario, type Action, type Capability, type Expectation, type Feed, type Scenario, type ScenarioOptions } from "./index.js";

type Trial = Pick<ScenarioOptions, "name" | "durationTicks" | "sampleEveryTicks" | "warmupTicks" | "world" | "placement" | "requires"> & {
  /** Acceptance floor, independent of the model and of the amount supplied. */
  minimum: Readonly<Record<string, number>>;
  /** Require delivery in the final chest even when the working box fills normally. */
  fullBoxes?: Readonly<Record<string, number>>;
  replenish?: Readonly<Record<string, number>>;
  feedEveryTicks?: number;
  startupTicks?: number;
  collect?: boolean;
  clean?: boolean;
  tolerance?: number;
  operator?: { at: Vec3; aims?: readonly Vec3[] };
  /** Site-specific tests for mechanisms that need a player's inventory or a controlled injection. */
  probes?: Partial<Record<"filter" | "water" | "player" | "loader", () => Scenario>>;
};

/** Generate tests from the installed modules. Inventory counts refer to individual chest halves. */
export function commission(a: ResolvedAssembly, trial: Trial) {
  const parts = interfaces(a);
  const endpoints = parts.flatMap(p => p.endpoints);
  const installed = new Set(parts.flatMap(p => p.mechanisms));
  const bins: Extract<Action, { type: "insert" }>[] = [];
  const controls: Action[] = [];
  const buttons: Action[] = [];
  const deliveries = new Map<string, { cells: Vec3[]; slots: number; stack: number; packed: boolean }>();
  const occupied = new Set<string>();
  for (const { cells, spec } of endpoints) {
    if (spec.role === "control" || spec.role === "start") for (const at of cells) {
      (spec.role === "control" ? controls : buttons).push({ type: "use", at, ...(trial.operator && { from: trial.operator.at }) });
    }
    if (!("slots" in spec) || spec.role === "reserve") continue;
    if (spec.role === "bulk" || (spec.role === "delivery" && spec.shared)) {
      throw new Error("Use operatingTests for bulk loading or shared packed outputs.");
    }
    for (const at of cells) {
      if (occupied.has(key(at))) throw new Error(`Count the inventory at ${key(at)} only once.`);
      occupied.add(key(at));
    }
    const stack = spec.stack ?? 64;
    if (spec.role !== "delivery") {
      for (const at of cells) bins.push({ type: "insert", at, item: spec.item, count: spec.slots * stack, ...(stack === 64 ? {} : { stack }) });
      continue;
    }
    const d = deliveries.get(spec.item) ?? { cells: [], slots: 0, stack, packed: !!spec.packed };
    if (d.stack !== stack || d.packed !== !!spec.packed) throw new Error(`Use one delivery format for ${spec.item}.`);
    d.cells.push(...cells);
    d.slots += spec.slots * cells.length;
    deliveries.set(spec.item, d);
  }
  const { minimum, fullBoxes = {}, replenish = {}, startupTicks = 0, feedEveryTicks, collect, clean, operator, probes, tolerance, ...options } = trial;
  if (![trial.durationTicks, trial.sampleEveryTicks ?? 1, feedEveryTicks ?? 1].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(startupTicks) || startupTicks < 0 || (trial.warmupTicks ?? 0) >= trial.durationTicks) {
    throw new Error("Check the run duration, warm-up, sampling and feed intervals.");
  }
  if (!bins.length || !deliveries.size) throw new Error("Declare supply and delivery inventories. Use a custom scenario for player-operated inputs.");
  for (const item of Object.keys(minimum)) if (!deliveries.has(item)) throw new Error(`Declare a delivery for ${item}.`);
  for (const item of Object.keys(fullBoxes)) if (!deliveries.get(item)?.packed) throw new Error(`Declare packed delivery for ${item}.`);
  const feeds: Feed[] = [];
  for (const [item, rate] of Object.entries(replenish)) {
    const targets = bins.filter(b => b.item === item);
    if (!targets.length || !Number.isFinite(rate) || rate <= 0) throw new Error(`Check the supply and rate for ${item}.`);
    for (const { at } of targets) feeds.push({ at, item, perHour: rate / targets.length, into: "container", everyTicks: feedEveryTicks });
  }
  const out = [...deliveries.values()].flatMap(d => d.cells);
  const working = parts.filter(p => p.mechanisms.includes("loader"))
    .flatMap(p => p.endpoints.filter(e => e.spec.role === "probe").flatMap(e => e.cells));
  const items = [...deliveries.keys()];
  const checks: Expectation[] = [];
  const groups: Record<string, Vec3[]> = {};
  const box = "minecraft:shulker_box";
  for (const [item, d] of deliveries) {
    const rate = minimum[item];
    if (!rate || !Number.isFinite(rate) || rate < 0) throw new Error(`Specify a positive minimum for ${item}.`);
    checks.push({ type: "rate-at-least", item, perHour: rate });
    if (d.packed) {
      if (collect) throw new Error("Measure packed deliveries in the output chests without emptying them.");
      const count = fullBoxes[item];
      if (!count || !Number.isSafeInteger(count) || count < 1 || count > d.slots) throw new Error(`Specify fullBoxes for ${item} within storage capacity.`);
      const label = `packed${Object.keys(groups).length}`;
      groups[label] = d.cells;
      if (!items.includes(box)) items.push(box);
      checks.push({ type: "full-boxes", item: `${item}@${label}`, box: `${box}@${label}`, itemsPerBox: 27 * d.stack },
        { type: "combined-stock", items: [`${box}@${label}`], min: count, max: d.slots, change: true });
    }
  }
  const noSpill = { type: "no-ground-items" } as const;
  if (tolerance !== undefined) checks.push({ type: "matches-flow-model", tolerance });
  if (clean) checks.push(noSpill);
  const startup: Action[] = [...(startupTicks ? [{ type: "wait" as const, ticks: startupTicks }] : []), ...controls, ...buttons];
  const name = trial.name ?? a.name;
  const make = (suffix: string, actions: readonly Action[], expectations: readonly Expectation[], override: Partial<ScenarioOptions> = {}) =>
    () => {
      const requires = new Set<Capability>(options.requires ?? ["items", "redstone", "block-updates"]);
      // A direct block toggle on a simulator cannot establish that the operator can reach it.
      if (actions.some(action => action.type === "use" && action.from)) requires.add("fake-player");
      return scenario(a, { ...options, requires: [...requires], name: suffix ? `${name}-${suffix}` : name,
        actions, feeds, measure: { containers: collect ? [] : [...out, ...working], ...(collect && { collect: out }), items,
          ...(Object.keys(groups).length && { groups }) }, expectations, ...override });
    };
  const run = [...bins, ...startup];
  const wait = { type: "wait", ticks: Math.max(100, startupTicks) } as const;
  const quiet: Expectation[] = [...deliveries.keys()].map(item => ({ type: "stock-range", item, min: 0, max: 0 }));
  const suite: Record<string, () => Scenario> = {
    production: make("", run, checks),
    idle: make("idle", controls.length || buttons.length ? bins : [], [...quiet, noSpill], { feeds: [], warmupTicks: 0 }),
  };
  if (controls.length) suite.resume = make("resume", [...run, wait, ...controls, wait, ...controls], checks);
  for (const type of ["chunk-reload", "server-restart"] as const) {
    suite[type] = make(type, [...run, wait, { type }], checks);
  }
  for (const item of new Set(bins.map(b => b.item))) {
    const missing = bins.filter(b => b.item === item);
    const rest = bins.filter(b => b.item !== item);
    if (item === box) continue; // A loader already contains the first empty box.
    const id = item.replace(/^minecraft:/, "");
    suite[`refill-${id}`] = make(`refill-${id}`, [...rest, ...startup, wait, ...missing], checks);
    if (deliveries.size === 1) suite[`without-${id}`] = make(`without-${id}`, [...rest, ...startup], quiet,
      { feeds: feeds.filter(f => f.item !== item), warmupTicks: 0 });
  }
  if (a.instances.get(a.name)?.template.contract?.full === "hold" && [...deliveries.values()].every(d => !d.packed)) {
    const full: Expectation[] = [...deliveries].map(([item, d]) => ({
      type: "stock-range", item, min: d.slots * d.stack, max: d.slots * d.stack, at: "end",
    }));
    suite.full = make("full", run, [...full, noSpill], { measure: { containers: out, items } });
  }
  if (operator) {
    const aims = operator.aims ?? [...bins.map(b => b.at), ...out].map(p => add(p, [0.5, 0.5, 0.5]));
    if (!aims.length) throw new Error("Give at least one chest to open.");
    suite.operator = make("operator", aims.map(lookAt => ({ type: "open-chest", lookAt })), [...quiet, noSpill], {
      world: { ...trial.world, afkSpot: operator.at }, requires: ["items", "block-updates", "fake-player"],
      durationTicks: 200, sampleEveryTicks: 100, warmupTicks: 0, feeds: [],
    });
  }
  const missing: string[] = [];
  for (const kind of ["filter", "player", "water", "loader"] as const) {
    if (!installed.has(kind)) continue;
    const probe = probes?.[kind];
    if (probe) suite[kind] = () => {
      const s = probe();
      if (s.assembly !== a || !s.expectations.length) throw new Error(`Use the same assembly and explicit checks for ${kind}.`);
      return s;
    };
    else if (kind !== "loader" || !Object.keys(fullBoxes).length) missing.push(kind);
  }
  return { suite, missing, controls, bins, out };
}

/** Test segregation from both ends. Totals come from the acceptance case, not the injection actions. */
export function separationTest(a: ResolvedAssembly, options: Pick<ScenarioOptions, "name" | "durationTicks" | "sampleEveryTicks" | "actions">,
  expected: { product: string; count: number; rejects: Readonly<Record<string, number>>; minimum?: number }) {
  const endpoints = interfaces(a).flatMap(i => i.endpoints);
  const { product, count, rejects, minimum } = expected;
  const out = endpoints.filter(e => (e.spec.role === "delivery" || e.spec.role === "probe") && e.spec.item === product).flatMap(e => e.cells);
  const junk = endpoints.filter(e => e.spec.role === "rejects").flatMap(e => e.cells);
  if (!out.length || !junk.length || new Set([...out, ...junk].map(key)).size !== out.length + junk.length) {
    throw new Error("Declare distinct product and reject inventories.");
  }
  if (!Object.keys(rejects).length || Object.hasOwn(rejects, product) ||
      ![count, ...Object.values(rejects)].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Specify positive product and reject counts.");
  const items = [product, ...Object.keys(rejects)];
  const checks: Expectation[] = [{ type: "no-ground-items" }];
  for (const item of items) {
    const n = item === product ? count : rejects[item]!;
    checks.push({ type: "stock-range", item: `${item}@${item === product ? "junk" : "out"}`, min: 0, max: 0 },
      { type: "stock-range", item: `${item}@${item === product ? "out" : "junk"}`, min: n, max: n, at: "end" });
  }
  if (minimum !== undefined) checks.push({ type: "rate-at-least", item: "*", perHour: minimum });
  return scenario(a, { ...options, measure: { containers: [...out, ...junk], groups: { out, junk }, items }, expectations: checks });
}
