/**
 * Test interface. Backends (Fabric server, Paper server, redstone simulator)
 * implement TestBackend; scenarios and reports are backend-independent.
 *
 * Stages:
 *   0  static checks (@redstack/core)
 *   1  flow model (@redstack/flow)
 *   2  component test on a backend
 *   3  whole assembly, several runs, statistics
 */

import type { Diagnostic, ResolvedAssembly, Vec3 } from "@redstack/core";
import { type FlowAnalysis, analyzeFlow } from "@redstack/flow";
export * from "./operation.js";
export * from "./commission.js";
export * from "./craft-trials.js";
export * from "./stress.js";
export * from "./repair.js";
export * from "./variants.js";

/** What a backend can simulate. Scenarios require capabilities, backends provide them. */
export type Capability =
  | "composting"
  | "redstone"
  | "block-updates"
  | "items"
  | "random-ticks"
  | "mob-spawning"
  | "villagers"
  | "chunk-reload"
  | "server-restart"
  | "fake-player";

/**
 * The world a test runs in. The game version and server settings come from
 * the assembly's Environment (@redstack/core); this describes the test setup.
 */
export interface TestWorld {
  readonly terrain: "void" | "flat" | "terrain";
  /**
   * For "flat": the y (assembly coordinates) of the ground's top layer. The
   * design's own blocks replace the ground where they overlap, so a farm that
   * is dug into the ground keeps working. Default: just below the design.
   */
  readonly groundY?: number;
  readonly biome?: string;
  /** Position of the AFK player in assembly coordinates. Default: above the centre of the assembly. */
  readonly afkSpot?: Vec3;
  readonly simulationDistance?: number;
  readonly gamerules?: Readonly<Record<string, string | number | boolean>>;
}

/** Preparation actions. Positions in assembly coordinates. */
export type Action =
  /** Stop held use and leave the area until every build chunk unloads. Return without rebuilding. */
  | { readonly type: "chunk-reload" }
  /** Save and restart the managed local test server. Rejoin the same world. */
  | { readonly type: "server-restart" }
  | { readonly type: "resume-use"; readonly lookAt: Vec3; readonly intervalTicks?: number }
  /** Place an empty hopper cart at its exact position, with velocity in blocks per tick. */
  | { readonly type: "hopper-minecart"; readonly at: Vec3; readonly motion: Vec3 }
  /** Fills slots from 0 on, `stack` items per slot (default 64; 1 for shulker boxes, tools …) */
  | { readonly type: "insert"; readonly at: Vec3; readonly item: string; readonly count: number; readonly stack?: number }
  | { readonly type: "wait"; readonly ticks: number }
  /**
   * Replaces a block, with updates to its direct neighbours only. To flip a
   * lever or press a button, use "use": a replaced lever does not update the
   * block it is attached to.
   */
  | { readonly type: "set"; readonly at: Vec3; readonly block: string }
  /**
   * The AFK player right-clicks a block (lever, button, door, repeater …) like
   * a real player, from `from` (default: a free neighbour cell, preferring the
   * side the block faces), then returns to the AFK spot.
   */
  | { readonly type: "use"; readonly at: Vec3; readonly from?: Vec3 }
  /**
   * Spawns loose items (entities) in the middle of a cell, in stacks of 64, at rest – a burst for collectors and
   * streams. A fractional coordinate moves the point: x + 0.5 drops on the boundary to the next cell (a lane's seam).
   */
  | { readonly type: "drop"; readonly at: Vec3; readonly item: string; readonly count: number }
  /** Throw a stack with the player's normal velocity and pickup delay from the AFK cell. */
  | { readonly type: "throw"; readonly lookAt: Vec3; readonly item: string; readonly count: number }
  /** Right-click the chest from the AFK cell and verify that the game recorded an open. */
  | { readonly type: "open-chest"; readonly lookAt: Vec3 }
  /**
   * The AFK player holds right-click from the AFK spot until the run ends, like an AFK player in survival:
   * `mainHand` in the selected hotbar slot, `offHand` in the offhand, every other slot a full stack of `fill`
   * (so the player picks up only what fits the hands), except the last slots, which hold the `partial` stacks
   * in order. The player looks at `lookAt`, a point in assembly coordinates (e.g. [3, 0.5, 0.5] for the middle
   * of the west face of cell (3, 0, 0)). One click every `intervalTicks` (default 4, a held button).
   * `standAt`: where the player's feet are, in assembly coordinates (default: the middle of the AFK cell). A real
   * player stands anywhere the blocks around let them.
   */
  /** The AFK player lets go of right-click (an AFK player who stops for a while); a later hold-use starts again */
  | { readonly type: "stop-use" }
  | {
      readonly type: "hold-use";
      readonly lookAt: Vec3;
      readonly mainHand: string;
      readonly offHand?: { readonly item: string; readonly count: number };
      readonly fill?: string;
      readonly partial?: ReadonlyArray<{ readonly item: string; readonly count: number }>;
      /** Inventory slots left empty (the last ones, before the partial stacks): a player who picks things up */
      readonly empty?: number;
      readonly intervalTicks?: number;
      readonly standAt?: Vec3;
      /** Hold attack as well as use (e.g. a pickaxe and offhand ore). */
      readonly attack?: boolean;
    };

/**
 * How the design is placed. "with-updates" places block by block with normal
 * block updates, like a player building it. "strict" places every block
 * exactly as given without updates – right for schematics saved from a
 * working world, where updates during placement would set off redstone
 * (a TNT duper can blow itself up while it is half built).
 */
export type Placement =
  | "with-updates"
  | "strict"
  /** Strict for the instances the predicate selects (placed first), with updates for the rest */
  | { readonly strict: (instanceId: string) => boolean };

/** What is counted at each sample. Rates are the change of these counts over time. */
export interface Measurement {
  /** Non-destructive probes: mined, offhand, tool, damage, food and item@inventory. */
  readonly mining?: { readonly block: string; readonly tool: string };
  /** Containers to count, in assembly coordinates. Default: all storage ports (`stores` declarations). */
  readonly containers?: readonly Vec3[];
  /**
   * Count the items the AFK player picked up (the inventory is emptied at
   * every sample). For farms that deliver into the player, e.g. kelp or XP farms.
   */
  readonly player?: boolean;
  /** Items to count. Default: the flow model's stored items plus inserted items. */
  readonly items?: readonly string[];
  /**
   * Containers an operator empties: counted and emptied at every sample, what they held adds to the count.
   * For outputs that would fill up within the run and stop the farm (a full chest pauses a locked row).
   */
  readonly collect?: readonly Vec3[];
  /**
   * Named groups of containers counted on their own, as `item@group` (e.g. `minecraft:carved_pumpkin@seeds`):
   * which item ends up in which path. Check them with `stock-range`.
   */
  readonly groups?: Readonly<Record<string, readonly Vec3[]>>;
}

export type Expectation =
  /** Count interchangeable stages of a 1:1 process together, after transport settles. */
  | { readonly type: "combined-stock"; readonly items: readonly string[]; readonly min: number; readonly max: number; readonly change?: boolean }
  /** Change in cumulative stock between successive service boundaries, including the final shift. */
  | { readonly type: "shift-range"; readonly item: string; readonly min: number; readonly max: number }
  /** Exact stock at each shift end, before the operator empties the output. */
  | { readonly type: "shift-stock"; readonly item: string; readonly counts: readonly number[] }
  /** Inclusive bounds in every run. Default: check every sample, including warm-up. */
  | { readonly type: "stock-range"; readonly item: string; readonly min: number; readonly max: number; readonly at?: "end" }
  /** The delivery measurement contains only full boxes of this product, including the initial stock of a warm run. */
  | { readonly type: "full-boxes"; readonly box: string; readonly item: string; readonly itemsPerBox: number }
  /** Exactly two single-item arrivals. Use tick samples to measure the time between their edges. */
  | { readonly type: "arrival-pair"; readonly item: string; readonly spacingTicks: number }
  | { readonly type: "rate-at-least"; readonly item: string; readonly perHour: number }
  /** E.g. 0 for an item that must not arrive (crosstalk from a neighbouring container) */
  | { readonly type: "rate-at-most"; readonly item: string; readonly perHour: number }
  /** `except`: cells where items may lie at the end (a spare tool on a plate, drops on their way into a hopper) */
  | { readonly type: "no-ground-items"; readonly except?: readonly Vec3[] }
  | { readonly type: "no-stuck-hoppers" }
  | { readonly type: "matches-flow-model"; readonly tolerance: number };

/** Loose items spawned during the measurement, like a farm's drops: every `everyTicks` (default 20) the share of `perHour` */
export interface Feed {
  readonly at: Vec3;
  readonly item: string;
  readonly perHour: number;
  readonly everyTicks?: number;
  /**
   * `container`: put the items into the container at `at` (filling up stacks, then empty slots), as an operator
   * fills an input chest. Default: loose items appear at `at`.
   */
  readonly into?: "container";
}

/** Keep the player's inventory and top up only vacant slots between shifts. */
export type ServiceAction =
  | Extract<Action, { type: "stop-use" | "use" | "wait" | "drop" | "resume-use" | "chunk-reload" | "server-restart" }>
  | { readonly type: "refill"; readonly at: Vec3; readonly item: string; readonly slots: number };

export interface Service {
  readonly everyTicks: number;
  readonly pause: readonly ServiceAction[];
  /** Count the contents before emptying these containers. Returned boxes are counted only once. */
  readonly collect: readonly Vec3[];
  readonly returnBoxesAt: Vec3;
  readonly resume: readonly ServiceAction[];
}

export interface Scenario {
  readonly name: string;
  readonly assembly: ResolvedAssembly;
  readonly world: TestWorld;
  readonly requires: readonly Capability[];
  readonly durationTicks: number;
  /** Ticks at the start that do not count towards the rate (warm-up) */
  readonly warmupTicks: number;
  /** Interval between samples */
  readonly sampleEveryTicks: number;
  /** Number of independent runs, for statistics on random mechanics */
  readonly repeats: number;
  /** Actions before the start (filling containers etc.) */
  readonly placement: Placement;
  readonly actions: readonly Action[];
  /** Items spawned while measuring */
  readonly feeds: readonly Feed[];
  /** Production time excludes the service breaks. */
  readonly service?: Service;
  readonly measure: Measurement;
  readonly expectations: readonly Expectation[];
  /** Stop early once the measured rates are steady (see `steady`) */
  readonly converge?: Converge;
}

/**
 * When a run may stop before `durationTicks`: after the warm-up, the last `windows` windows of at least
 * `windowTicks` each show the same rate within `tolerance` of their mean, for every item that grew by
 * `minUnits` or more in them, and they span `minTicks` or more. The run then reports the rate over these
 * windows only, not over the start-up before them. Coarse items (a few full boxes) do not count: their rate
 * jumps with each unit.
 */
export interface Converge {
  readonly tolerance: number;
  readonly windows: number;
  readonly windowTicks: number;
  readonly minTicks: number;
  readonly minUnits: number;
}

export const DEFAULT_CONVERGE: Converge = { tolerance: 0.03, windows: 3, windowTicks: 1_200, minTicks: 3_600, minUnits: 50 };

/** The tick from which the samples show steady rates (see `Converge`), or undefined while they do not. */
export function steadyFrom(samples: readonly Sample[], warmupTicks: number, c: Converge): number | undefined {
  const after = samples.filter((x) => x.tick >= warmupTicks);
  const end = after[after.length - 1];
  if (!end) return undefined;
  // Window edges, walking back from the end: each window spans at least windowTicks
  const edges = [end];
  for (let i = after.length - 2; i >= 0 && edges.length <= c.windows; i--) {
    if (edges[edges.length - 1]!.tick - after[i]!.tick >= c.windowTicks) edges.push(after[i]!);
  }
  if (edges.length <= c.windows) return undefined;
  edges.reverse();
  const first = edges[0]!;
  if (end.tick - first.tick < c.minTicks) return undefined;
  let judged = 0;
  for (const item of Object.keys(end.stored)) {
    if ((end.stored[item] ?? 0) - (first.stored[item] ?? 0) < c.minUnits) continue;
    const rates = edges.slice(1).map((x, i) => ((x.stored[item] ?? 0) - (edges[i]!.stored[item] ?? 0)) / (x.tick - edges[i]!.tick));
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    if (rates.some((r) => Math.abs(r - mean) > c.tolerance * Math.abs(mean))) return undefined;
    judged++;
  }
  return judged > 0 ? first.tick : undefined;
}

export interface ScenarioOptions {
  readonly name?: string;
  readonly world?: Partial<TestWorld>;
  readonly requires?: readonly Capability[];
  readonly durationTicks: number;
  readonly warmupTicks?: number;
  readonly sampleEveryTicks?: number;
  readonly repeats?: number;
  readonly placement?: Placement;
  readonly actions?: readonly Action[];
  readonly feeds?: readonly Feed[];
  readonly service?: Service;
  readonly measure?: Measurement;
  readonly expectations?: readonly Expectation[];
  readonly converge?: Converge;
}

/** Scenario with sensible defaults: empty world, default game rules, one run. */
export function scenario(assembly: ResolvedAssembly, o: ScenarioOptions): Scenario {
  for (const e of o.expectations ?? []) {
    if (e.type === "combined-stock" && (!e.items.length || new Set(e.items).size !== e.items.length)) {
      throw new Error("Specify distinct items for combined-stock.");
    }
    if (e.type !== "shift-range" && e.type !== "shift-stock") continue;
    if (!o.service) throw new Error(`Specify a service interval for ${e.type}.`);
    if (e.type === "shift-stock" && e.counts.length * o.service.everyTicks !== o.durationTicks) {
      throw new Error(`Give one stock count per shift for ${e.item}.`);
    }
  }
  if (o.service) {
    if (!Number.isSafeInteger(o.service.everyTicks) || o.service.everyTicks <= 0) throw new Error("Use a positive number of ticks between services.");
    if (o.measure?.collect?.length || o.converge || o.durationTicks % o.service.everyTicks) throw new Error("A service run needs whole shifts without per-sample collection or early stopping.");
    const sinks = new Set((o.measure?.containers ?? storagePositions(assembly)).map((p) => p.join()));
    for (const p of o.service.collect) {
      if (!sinks.delete(p.join())) throw new Error(`Count each service output once in the measurement: (${p.join()}).`);
    }
  }
  const requires = new Set<Capability>(o.requires ?? ["items", "block-updates"]);
  for (const action of [...(o.actions ?? []), ...(o.service?.pause ?? []), ...(o.service?.resume ?? [])]) {
    if (action.type === "chunk-reload" || action.type === "server-restart") requires.add(action.type);
  }
  return {
    name: o.name ?? assembly.name,
    assembly,
    world: { terrain: "void", ...o.world },
    requires: [...requires],
    durationTicks: o.durationTicks,
    warmupTicks: o.warmupTicks ?? 0,
    sampleEveryTicks: o.sampleEveryTicks ?? Math.max(20, Math.floor(o.durationTicks / 20)),
    repeats: o.repeats ?? 1,
    placement: o.placement ?? "with-updates",
    actions: o.actions ?? [],
    feeds: o.feeds ?? [],
    ...(o.service ? { service: o.service } : {}),
    measure: o.measure ?? {},
    expectations: o.expectations ?? [],
    ...(o.converge ? { converge: o.converge } : {}),
  };
}

/** An event with a location – what an AI needs to repair a design. */
export interface TestEvent {
  readonly tick: number;
  readonly type: "stuck-hopper" | "ground-items" | "item-destroyed" | "entity-escaped" | "custom";
  readonly at?: Vec3;
  readonly message: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface Sample {
  readonly tick: number;
  /** Item → count across all storage */
  readonly stored: Readonly<Record<string, number>>;
}

export interface RunResult {
  readonly run: number;
  readonly ticks: number;
  /** Measured rate per item, scaled to one hour (excluding warm-up) */
  readonly measuredPerHour: Readonly<Record<string, number>>;
  readonly samples: readonly Sample[];
  readonly events: readonly TestEvent[];
  readonly wallClockMs: number;
  /** Milliseconds of server time per game tick while fast-forwarding the farm (lag indicator) */
  readonly msPerTick?: number;
}

export interface ExpectationResult {
  readonly expectation: Expectation;
  readonly passed: boolean;
  readonly message: string;
}

export interface TestReport {
  readonly schemaVersion: 1;
  readonly scenario: string;
  readonly backend: string;
  readonly startedAt: string;
  readonly runs: readonly RunResult[];
  /** Mean and standard deviation across runs */
  readonly summary: Readonly<Record<string, { readonly mean: number; readonly stdev: number }>>;
  readonly expectations: readonly ExpectationResult[];
  readonly passed: boolean;
}

/**
 * Findings from a test report, placed where they happened – for the viewer
 * and the checks' output: backed-up hoppers, where lost items lay, failed
 * expectations. Positions are in the tested design's coordinates.
 */
export function reportDiagnostics(report: TestReport): Diagnostic[] {
  const out: Diagnostic[] = [];
  // In a passed test, full hoppers and items on the ground are observations: buffers fill by design and items
  // ride water streams. In a failed one they point at the cause.
  const observed = (severity: "warning" | "error") => (report.passed ? "info" : severity);
  const seen = new Set<string>();
  for (const run of report.runs) {
    for (const e of run.events) {
      if (e.type === "stuck-hopper" && e.at) {
        const k = `stuck|${e.at.join(",")}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const instance = typeof e.data?.["instance"] === "string" ? [e.data["instance"] as string] : [];
        out.push({ severity: observed("warning"), code: "test-backed-up", message: `In the test (${report.backend}): ${e.message}`, at: e.at, instances: instance });
      } else if (e.type === "ground-items") {
        const positions = (Array.isArray(e.data?.["positions"]) ? (e.data["positions"] as Vec3[]) : e.at ? [e.at] : []).slice(0, 10);
        for (const p of positions) {
          const k = `ground|${p.join(",")}`;
          if (seen.has(k)) continue;
          seen.add(k);
          const total = typeof e.data?.["items"] === "number" ? ` (${e.data["items"]} lost in total)` : "";
          out.push({ severity: observed("error"), code: "test-ground-items", message: `In the test (${report.backend}): items on the ground here${total}.`, at: p });
        }
      } else if (e.at) {
        out.push({ severity: observed("warning"), code: `test-${e.type}`, message: `In the test (${report.backend}): ${e.message}`, at: e.at });
      }
    }
  }
  for (const x of report.expectations) if (!x.passed) out.push({ severity: "error", code: "test-expectation", message: `In the test (${report.backend}): ${x.message}` });
  return out;
}

export interface TestBackend {
  readonly id: string;
  readonly capabilities: ReadonlySet<Capability>;
  /** Reasons why this backend cannot reproduce the scenario's environment (empty = fine) */
  unsupported(scenario: Scenario): string[];
  run(scenario: Scenario): Promise<TestReport>;
}

/**
 * One input change on a redstone design and the levels it causes: the `before` steps flip levers and let the design
 * run (the history: a start state, or the earlier steps of a sequence), then the `flip` levers are flipped together
 * (tick 0) and each probe cell is read at each of `ticks`. Positions in assembly coordinates. For logic
 * testbenches (@redstack/logic).
 */
export interface SignalTraceRequest {
  readonly assembly: ResolvedAssembly;
  readonly before: ReadonlyArray<{ readonly flip: readonly Vec3[]; readonly waitTicks: number }>;
  readonly flip: readonly Vec3[];
  readonly ticks: readonly number[];
  /** Cells whose block shows a powered state: an iron trapdoor, a note block, a lamp (`powered` or `lit`) */
  readonly probes: readonly Vec3[];
  /**
   * Start from the design as placed. Required when the design keeps state that its inputs do not set (a counter
   * counts every rising edge of every earlier request). Without it a backend may reuse the placement of the request
   * before and only return the levers to off.
   */
  readonly fresh?: boolean;
}

/** The probes' levels (true = powered) at one tick after the flip */
export interface SignalSample {
  readonly tick: number;
  readonly powered: readonly boolean[];
}

/** A backend that can read block states tick by tick (mc-tick). */
export interface SignalTracer {
  readonly id: string;
  /** One result per request, in order: the samples at the requested ticks */
  traceSignals(requests: readonly SignalTraceRequest[]): Promise<SignalSample[][]>;
}

export function missingCapabilities(backend: TestBackend, scenario: Scenario): Capability[] {
  return scenario.requires.filter((c) => !backend.capabilities.has(c));
}

export function summarize(runs: readonly RunResult[]): Record<string, { mean: number; stdev: number }> {
  const items = new Set(runs.flatMap((r) => Object.keys(r.measuredPerHour)));
  const out: Record<string, { mean: number; stdev: number }> = {};
  for (const item of items) {
    const xs = runs.map((r) => r.measuredPerHour[item]!);
    if (!xs.every(Number.isFinite)) continue;
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const variance = xs.length > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1) : 0;
    out[item] = { mean, stdev: Math.sqrt(variance) };
  }
  return out;
}

/**
 * Rate per hour from samples, starting after the warm-up. Negative rates mean
 * consumption (e.g. bone meal draining from the supply containers).
 */
export function ratesFromSamples(samples: readonly Sample[], warmupTicks: number): Record<string, number> {
  const i0 = samples.findIndex((s) => s.tick >= warmupTicks);
  const i1 = samples.length - 1;
  const start = samples[i0];
  const end = samples[i1];
  if (!start || !end || end.tick <= start.tick) return {};
  const items = new Set([...Object.keys(start.stored), ...Object.keys(end.stored)]);
  const out: Record<string, number> = {};
  for (const item of items) {
    if (samples.some((s) => s.tick >= start.tick && !Number.isFinite(s.stored[item]))) continue;
    const v = (i: number) => samples[i]!.stored[item]!;
    let a = v(i0);
    let b = v(i1);
    // Items in transit (a full box in a stream between two counted containers) are not counted, so a sample
    // can only read too low. At the window's start that moves the rate by a whole batch: a 3-hour kelp factory
    // run read 24,692/h, every sample of its window 22,960/h, as a box was on its way at the first one. For a
    // growing stock, the start counts at least what the window's next two samples extend back to (only samples
    // inside the window: the start-up before it grows slower), the end at least its predecessor.
    if (b > a) {
      // A batch followed by a plateau is a real delivery, not evidence of a steady slope.
      if (i0 + 2 <= i1 && v(i0 + 2) > v(i0 + 1)) {
        const [p, n] = [samples[i0 + 1]!, samples[i0 + 2]!];
        const back = v(i0 + 1) - ((v(i0 + 2) - v(i0 + 1)) * (p.tick - start.tick)) / (n.tick - p.tick);
        a = Math.max(a, Math.min(back, v(i0 + 1)));
      }
      if (i1 - 1 > i0) b = Math.max(b, v(i1 - 1));
    }
    out[item] = ((b - a) / (end.tick - start.tick)) * 72_000;
  }
  return out;
}

/**
 * Cells of the stacks a ground-items event reports. Stacks a backend did not list get no cell, so an unlisted
 * stack is never taken as allowed.
 */
function groundCells(e: TestEvent): Vec3[] {
  const positions = Array.isArray(e.data?.["positions"]) ? (e.data["positions"] as Vec3[]) : [];
  const stacks = typeof e.data?.["stacks"] === "number" ? (e.data["stacks"] as number) : positions.length || 1;
  if (positions.length >= stacks) return positions;
  return [...positions, ...Array.from({ length: stacks - positions.length }, (): Vec3 => [NaN, NaN, NaN])];
}

/** Evaluates a scenario's expectations against its runs. */
export function evaluateExpectations(s: Scenario, runs: readonly RunResult[], flow: FlowAnalysis = analyzeFlow(s.assembly)): ExpectationResult[] {
  const summary = summarize(runs);
  const events = runs.flatMap((r) => r.events);
  return s.expectations.map((e): ExpectationResult => {
      if (!runs.length) return { expectation: e, passed: false, message: "No runs recorded." };
      if ("item" in e) {
        const keys = e.type === "full-boxes" ? [e.item, e.box] : [e.item];
        const missing = keys.find((k) => e.type === "rate-at-most" || e.type === "rate-at-least"
          ? !Number.isFinite(summary[k]?.mean)
          : runs.some(({ samples }) => !samples.length || samples.some(({ stored }) => !Number.isFinite(stored[k]))));
        if (missing !== undefined) return { expectation: e, passed: false, message: `Missing measurement for ${missing}. Check the item and container group.` };
      }
      switch (e.type) {
      case "combined-stock": {
        const totals = runs.map(({ samples }) => {
          const sum = (sample?: Sample) => e.items.reduce((n, item) => n + (sample?.stored[item] ?? NaN), 0);
          if (e.change && (samples.length < 2 || samples[0]!.tick !== 0)) return NaN;
          return sum(samples.at(-1)) - (e.change ? sum(samples[0]) : 0);
        });
        return { expectation: e, passed: totals.every(n => Number.isFinite(n) && n >= e.min && n <= e.max),
          message: `${e.items.join(" + ")}: expected ${e.min}–${e.max} ${e.change ? "net gain" : "at the end"}; measured ${totals.map(n => Number.isFinite(n) ? n : "missing").join(", ")}.` };
      }
      case "shift-stock":
      case "shift-range": {
        const interval = s.service!.everyTicks;
        const values = runs.map(({ samples }) => {
          let previous = samples[0]?.stored[e.item];
          const counts: number[] = [];
          for (let t = interval; t <= s.durationTicks; t += interval) {
            const end = samples.find((sample) => sample.tick >= t)?.stored[e.item];
            if (previous === undefined || end === undefined) break;
            counts.push(e.type === "shift-stock" ? end : end - previous);
            previous = end;
          }
          return counts;
        });
        const passed = values.length > 0 && values.every((xs) => xs.length === s.durationTicks / interval &&
          xs.every((n, i) => e.type === "shift-stock" ? n === e.counts[i] : n >= e.min && n <= e.max));
        const target = e.type === "shift-stock" ? e.counts.join(", ") : `${e.min}–${e.max} per shift`;
        return { expectation: e, passed, message: `${e.item}: expected ${target}; measured ${values.map((xs) => xs.join(", ")).join("; ")}.` };
      }
      case "stock-range": {
        const passed = runs.length > 0 && runs.every((run) => {
          const samples = e.at === "end" ? run.samples.slice(-1) : run.samples;
          return samples.length > 0 && samples.every(({ stored }) => {
            const stock = stored[e.item]!;
            return stock >= e.min && stock <= e.max;
          });
        });
        const when = e.at === "end" ? "at the end" : "in every sample";
        return { expectation: e, passed, message: `${e.item}: expected ${e.min}–${e.max} ${when} of every run.` };
      }
      case "full-boxes": {
        const passed = runs.length > 0 && runs.every(({ samples }) => samples.length > 0 && samples.every(({ stored }) =>
          stored[e.item] === stored[e.box]! * e.itemsPerBox));
        return { expectation: e, passed, message: `Expected ${e.itemsPerBox} ${e.item} per delivered ${e.box} in every sample.` };
      }
      case "arrival-pair": {
        const gaps = runs.map(({ samples }) => {
          const arrivals: number[] = [];
          for (let i = 1; i < samples.length; i++) {
            const sample = samples[i]!;
            const n = sample.stored[e.item]! - samples[i - 1]!.stored[e.item]!;
            if (n === 1) arrivals.push(sample.tick);
            else if (n !== 0) return undefined;
          }
          return arrivals.length === 2 ? arrivals[1]! - arrivals[0]! : undefined;
        });
        return { expectation: e, passed: gaps.length > 0 && gaps.every((gap) => gap === e.spacingTicks),
          message: `Two arrivals ${e.spacingTicks} ticks apart expected; measured: ${gaps.map((gap) => gap ?? "no separate pair").join(", ")}.` };
      }
      case "rate-at-least": {
        const m = summary[e.item]!.mean;
        return { expectation: e, passed: m >= e.perHour, message: `${e.item}: ${m.toFixed(1)}/h measured, at least ${e.perHour}/h expected.` };
      }
      case "rate-at-most": {
        const m = summary[e.item]!.mean;
        return { expectation: e, passed: m <= e.perHour, message: `${e.item}: ${m.toFixed(1)}/h measured, at most ${e.perHour}/h allowed.` };
      }
      case "no-ground-items": {
        const allowed = new Set((e.except ?? []).map((p) => p.join(",")));
        const lying = events.filter((x) => x.type === "ground-items").flatMap((x) => groundCells(x).filter((p) => !allowed.has(p.join(","))));
        const where = [...new Set(lying.map((p) => `(${p.join(",")})`))].slice(0, 10).join(" ");
        return { expectation: e, passed: lying.length === 0, message: lying.length ? `Items on the ground at ${where}.` : allowed.size ? "No items on the ground outside the allowed cells." : "No items on the ground." };
      }
      case "no-stuck-hoppers": {
        const n = events.filter((x) => x.type === "stuck-hopper").length;
        return { expectation: e, passed: n === 0, message: n ? `${n} hopper(s) backed up.` : "No hoppers backed up." };
      }
      case "matches-flow-model":
        return compareWithModel(summary, flow, e.tolerance);
    }
  });
}

/**
 * Compares measurement with the flow model. If an item deviates by more than
 * the (relative) tolerance, either a component's rate model is wrong or the
 * farm is broken – both need fixing.
 */
export function compareWithModel(
  summary: TestReport["summary"],
  model: FlowAnalysis,
  tolerance: number,
): ExpectationResult {
  const problems: string[] = [];
  if (!Object.keys(model.storedPerHour).length) problems.push("No modelled outputs. Connect a storage port.");
  for (const [item, predicted] of Object.entries(model.storedPerHour)) {
    const measured = summary[item]?.mean;
    if (measured === undefined || !Number.isFinite(measured)) {
      problems.push(`Missing rate for ${item}.`);
      continue;
    }
    const rel = predicted === 0 ? (measured === 0 ? 0 : Infinity) : Math.abs(measured - predicted) / predicted;
    if (rel > tolerance) {
      problems.push(`${item}: model ${predicted.toFixed(1)}/h, measured ${measured.toFixed(1)}/h (${(rel * 100).toFixed(0)}% off)`);
    }
  }
  return {
    expectation: { type: "matches-flow-model", tolerance },
    passed: problems.length === 0,
    message: problems.length ? problems.join("; ") : "Measurement matches the model.",
  };
}

/** Positions of all storage (ports with a stores declaration). */
export function storagePositions(a: ResolvedAssembly): Vec3[] {
  const out = new Map<string, Vec3>();
  for (const inst of a.instances.values()) {
    for (const r of inst.template.rates) {
      if (r.type !== "stores") continue;
      for (const cell of inst.ports.get(r.port)?.absCells ?? []) out.set(cell.join(), cell);
    }
  }
  return [...out.values()];
}

export * from "./shrink.js";
export * from "./squeeze.js";
