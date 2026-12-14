/** Localise a failed test, then try bounded, independent changes to its resolved build. */
import { isDeepStrictEqual as equal } from "node:util";
import {
  Block, DIR_VECTORS, type CheckOptions, type Diagnostic, type Dir, type ResolvedAssembly, type Vec3,
  add, checkDropPaths, formatBlock, isContainer, key, normalizeRotation, rotateDir, runChecks, sub,
} from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { stressTests, type StressOptions, type StressProbe } from "./stress.js";
import {
  type Expectation, type Scenario, type TestBackend, type TestReport,
  evaluateExpectations, missingCapabilities, ratesFromSamples, reportDiagnostics, storagePositions, summarize,
} from "./index.js";

type Factories = Readonly<Record<string, () => Scenario>>;

export interface RepairOptions {
  /** Group or instance path → focused test. Only run probes for implicated stages. */
  readonly probes?: Factories;
  /** Run bounded, installed-mechanism probes for the failed product or physical path. */
  readonly autoProbes?: false | IsolationOptions;
  /** Scenario key → different layout under the identical test contract. */
  readonly alternatives?: Factories;
  readonly limit?: number;
  readonly checks?: CheckOptions;
}

interface HopperEdit {
  readonly type: "hopper-direction";
  readonly instanceId: string;
  readonly at: Vec3;
  readonly from: string;
  readonly to: Dir;
  readonly target: Vec3;
  readonly localDirection: Dir;
}

export type RepairChange = HopperEdit | { readonly type: "layout"; readonly name: string };

export interface ProbeResult {
  stage: string;
  report: TestReport;
  probe?: StressProbe;
}

interface Trial {
  change: RepairChange;
  probes: ProbeResult[];
  trial?: TestReport;
  confirmation?: TestReport;
  reason?: string;
}

export interface RepairResult {
  status: "passed" | "repaired" | "unresolved";
  baseline: TestReport;
  diagnosis: Diagnostic[];
  stages: string[];
  probes: ProbeResult[];
  trials: Trial[];
  accepted?: RepairChange;
}

function measuredKeys(s: Scenario, e: Expectation): string[] {
  if (e.type === "combined-stock") return [...e.items];
  if (e.type === "matches-flow-model") return Object.keys(analyzeFlow(s.assembly).storedPerHour);
  if (e.type === "full-boxes") return [e.item, e.box];
  return "item" in e ? [e.item] : [];
}

const outputs = (s: Scenario) => s.measure.containers ?? storagePositions(s.assembly);
const items = (s: Scenario) => s.measure.items ?? [...new Set([
  ...Object.keys(analyzeFlow(s.assembly).storedPerHour),
  ...s.actions.flatMap(a => a.type === "insert" ? [a.item] : []),
])];

function measurementKeys(s: Scenario) {
  if (!s.expectations.length) throw new Error(`${s.name}: add expectations before repair.`);
  if (!s.assembly.blocks.size || ![s.repeats, s.durationTicks, s.sampleEveryTicks].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Error(`${s.name}: supply a build, positive repeats, duration and sample interval.`);
  }
  const requested = items(s);
  const keys = new Set(requested);
  const containers = [...outputs(s), ...(s.measure.collect ?? [])];
  for (const [group, cells] of Object.entries(s.measure.groups ?? {})) {
    if (!cells.length) throw new Error(`${s.name}: empty measurement group ${group}.`);
    for (const item of requested) keys.add(`${item}@${group}`);
  }
  for (const e of s.expectations) {
    const required = measuredKeys(s, e);
    if (e.type === "matches-flow-model" && !required.length) throw new Error(`${s.name}: no modelled outputs.`);
    for (const k of required) {
      if (k !== "*" && !keys.has(k)) throw new Error(`${s.name}: missing measurement for ${k}. Check measure.items and groups.`);
      if (!k.includes("@") && !containers.length && !s.measure.player) {
        throw new Error(`${s.name}: specify where to measure ${k}.`);
      }
      keys.add(k);
    }
  }
  // Both backends can return a plausible zero for a measurement cell that is now air.
  const cells = [...containers, ...Object.values(s.measure.groups ?? {}).flat(),
    ...s.actions.flatMap(a => a.type === "insert" ? [a.at] : []),
    ...s.feeds.flatMap(f => f.into === "container" ? [f.at] : [])];
  for (const p of cells) {
    if (!isContainer(s.assembly.blocks.get(key(p))?.block.id ?? "")) throw new Error(`${s.name}: missing inventory at (${key(p)}).`);
  }
  if (!keys.size) keys.add("*");
  return keys;
}

/** Do not mistake a skipped run, a missing sample or an unchecked backend success for evidence. */
async function measure(backend: TestBackend, scenario: Scenario): Promise<TestReport> {
  const { converge: _earlyStop, ...s } = scenario;
  const why = [...missingCapabilities(backend, s), ...backend.unsupported(s)];
  if (why.length) throw new Error(`${s.name}: ${backend.id} cannot run this test: ${why.join("; ")}.`);
  const keys = measurementKeys(s);
  const r = await backend.run(s);
  if (r.scenario !== s.name || r.backend !== backend.id || r.runs.length !== s.repeats || new Set(r.runs.map(x => x.run)).size !== s.repeats) {
    throw new Error(`${s.name}: wrong report or missing repeats.`);
  }
  for (const run of r.runs) {
    const { samples, ticks } = run;
    // Fabric can overshoot a sprint by a tick. A whole missing interval is not a valid test.
    if (!Number.isSafeInteger(ticks) || ticks < s.durationTicks || samples[0]?.tick !== 0 || samples.at(-1)?.tick !== ticks ||
      samples.some(({ tick }, i) => !Number.isSafeInteger(tick) || i > 0 &&
        (tick <= samples[i - 1]!.tick || tick - samples[i - 1]!.tick > s.sampleEveryTicks + 1))) {
      throw new Error(`${s.name}: incomplete measurement window in run ${run.run}.`);
    }
    const rates = ratesFromSamples(samples, s.warmupTicks);
    for (const k of keys) {
      if (samples.some(x => !Number.isFinite(x.stored[k])) || !Number.isFinite(rates[k]) || run.measuredPerHour[k] !== rates[k]) {
        throw new Error(`${s.name}: missing or inconsistent measurement for ${k} in run ${run.run}.`);
      }
    }
  }
  const results = evaluateExpectations(s, r.runs);
  const summary = summarize(r.runs);
  if ([...keys].some(k => !equal(summary[k], r.summary[k])) || results.length !== r.expectations.length ||
    results.some((x, i) => !equal(x.expectation, r.expectations[i]?.expectation) || x.passed !== r.expectations[i]?.passed) ||
    r.passed !== results.every(x => x.passed)) {
    throw new Error(`${s.name}: report disagrees with the original expectations or samples.`);
  }
  return r;
}

const hopper = "minecraft:hopper";
const directions = ["north", "south", "east", "west", "down"] as const;

/** Walk backwards through actual pushes and pulls. A neighbouring hopper outside that
 * set could bridge the break in one edit; never turn one that already drains here. */
function trace(a: ResolvedAssembly, sinks: readonly Vec3[], events: ReadonlySet<string>, stages: Set<string>) {
  const reached = new Map(sinks.map(p => [key(p), p]));
  const incoming: HopperEdit[] = [];
  for (const target of reached.values()) {
    const receiver = a.blocks.get(key(target));
    if (!receiver || !isContainer(receiver.block.id)) continue;
    stages.add(receiver.instanceId);
    for (const to of directions) {
      const at = sub(target, DIR_VECTORS[to]);
      const b = a.blocks.get(key(at));
      if (!b || !isContainer(b.block.id) || reached.has(key(at))) continue;
      const from = String(b.block.props.facing ?? "down");
      if ((to === "down" && receiver.block.id === hopper) || (b.block.id === hopper && from === to)) {
        reached.set(key(at), at);
      } else if (b.block.id === hopper) {
        const rotation = a.instances.get(b.instanceId)!.rotation;
        incoming.push({ type: "hopper-direction", instanceId: b.instanceId, at, from, to, target,
          localDirection: rotateDir(to, normalizeRotation(-rotation)) });
      }
    }
  }
  // Prefer evidence at the exact cell, then the intended physical connection.
  const score = (edit: HopperEdit) => {
    const ports = a.instances.get(edit.instanceId)!.ports.values();
    const declared = [...ports].some(p => p.kind === "items" && p.direction === "out" && p.absCells.some(c => key(c) === key(edit.target)));
    return Number(events.has(key(edit.at))) * 4 + Number(declared) * 2 + Number(stages.has(edit.instanceId));
  };
  const edits = incoming.filter(e => !reached.has(key(e.at))).sort((x, y) => score(y) - score(x));
  return { reached, edits };
}

/** An overfull bin is evidence of a fault, not a destination to feed even more. */
function shortage(e: Expectation, r: TestReport, item: string, model: Readonly<Record<string, number>>): boolean {
  switch (e.type) {
    case "stock-range":
      return r.runs.some(run => (e.at === "end" ? run.samples.slice(-1) : run.samples).some(x => x.stored[item]! < e.min));
    case "matches-flow-model":
      return (r.summary[item]?.mean ?? NaN) < model[item]! * (1 - e.tolerance);
    case "rate-at-most":
      return false;
    default:
      return true;
  }
}

/** Observations are leads, not proof: a backed-up hopper can be upstream of the fault. */
export function diagnoseFailure(s: Scenario, report: TestReport) {
  const a = s.assembly;
  const flow = analyzeFlow(a);
  const stages = new Set<string>();
  const events = new Set<string>();
  const findings = reportDiagnostics(report);
  for (const d of findings) {
    for (const id of d.instances ?? []) stages.add(id);
    if (!d.at) continue;
    events.add(key(d.at));
    const owner = a.blocks.get(key(d.at)) ?? a.blocks.get(key(add(d.at, DIR_VECTORS.down)));
    if (owner) stages.add(owner.instanceId);
  }
  const main = [...outputs(s), ...(s.measure.collect ?? [])];
  const sinks: Vec3[] = [];
  const failedItems = new Set<string>();
  for (const { expectation, passed } of report.expectations) {
    if (passed) continue;
    for (const item of measuredKeys(s, expectation)) {
      const [product, group] = item.split("@");
      failedItems.add(product!);
      const cells = group ? s.measure.groups?.[group] ?? [] : main;
      if (group) stages.add(group);
      if (shortage(expectation, report, item, flow.storedPerHour)) sinks.push(...cells);
      const counts = report.runs.map(r => r.samples.at(-1)?.stored[item] ?? "missing");
      const instances = [...new Set(cells.flatMap(p => a.blocks.get(key(p))?.instanceId ?? []))];
      for (const id of instances) stages.add(id);
      findings.push({ code: "repair-stock", severity: "warning", at: cells[0], instances,
        message: `${item}: final stock by run: ${counts.join(", ")} across ${cells.length} container(s).` });
    }
  }
  const { reached, edits } = trace(a, failedItems.size ? sinks : main, events, stages);
  for (const edit of edits) {
    stages.add(edit.instanceId);
    events.add(key(edit.at));
    findings.push({ code: "repair-hopper", severity: "warning", at: edit.at, instances: [edit.instanceId],
      message: `${edit.instanceId}: hopper faces ${edit.from}. The inventory ${edit.to} at (${key(edit.target)}) leads to the measured output.` });
  }
  // A checkpoint on the path is useful even if the only acceptance test is at the outlet.
  for (const [group, cells] of Object.entries(s.measure.groups ?? {})) {
    const at = cells.find(p => events.has(key(p)) || reached.has(key(p)));
    if (!at || stages.has(group)) continue;
    stages.add(group);
    for (const item of failedItems) {
      const name = `${item}@${group}`;
      const counts = report.runs.map(r => `${r.samples[0]?.stored[name]} → ${r.samples.at(-1)?.stored[name]}`);
      findings.push({ code: "repair-checkpoint", severity: "info", at,
        message: `${name}: initial → final stock by run: ${counts.join(", ")}.` });
    }
  }
  // Follow item ports as well: a broken physical path can stop before it reaches a converter.
  const incoming = new Map<string, typeof a.connections[number][]>();
  for (const c of a.connections) {
    if (a.instances.get(c.from.instanceId)?.ports.get(c.from.port)?.kind !== "items") continue;
    const links = incoming.get(c.to.instanceId) ?? [];
    links.push(c);
    incoming.set(c.to.instanceId, links);
  }
  for (const id of stages) {
    for (const { from, to } of incoming.get(id) ?? []) {
      stages.add(from.instanceId);
      findings.push({ code: "repair-upstream", severity: "info", instances: [from.instanceId, id],
        at: a.instances.get(id)?.ports.get(to.port)?.absCells[0],
        message: `Check ${from.instanceId}.${from.port} → ${id}.${to.port}.` });
    }
  }
  for (const b of flow.bottlenecks) {
    if (stages.has(b.instanceId)) findings.push({ code: "repair-capacity", severity: "warning", instances: [b.instanceId],
      message: `${b.instanceId}.${b.from} → ${b.to}: model inflow ${b.inflowPerHour}/h exceeds capacity ${b.capacityPerHour}/h.` });
  }
  return { findings, stages: [...stages], edits };
}

export interface IsolationOptions extends Omit<StressOptions, "placement"> {
  /** Maximum number of generated scenarios, across all affected stages. Default 6. */
  readonly maxProbes?: number;
}

export interface FailureWindow {
  readonly run: number;
  readonly item: string;
  readonly fromTick: number;
  readonly toTick: number;
  readonly expected: readonly [number, number];
  readonly observed: number;
}

/** Bracket a failed stock observation. An end-only target is not a requirement during startup. */
function stockWindows(s: Scenario, report: TestReport): FailureWindow[] {
  const windows: FailureWindow[] = [];
  for (const { expectation: e, passed } of report.expectations) {
    if (passed || (e.type !== "stock-range" && e.type !== "shift-stock" && e.type !== "shift-range")) continue;
    for (const { run, samples } of report.runs) {
      let previous = samples[0];
      if (!previous) continue;
      const interval = s.service?.everyTicks;
      let shift = 0;
      for (const sample of samples) {
        if (e.type === "stock-range") {
          if (e.at === "end" && sample !== samples.at(-1)) {
            // Only a previously satisfied end target narrows this window.
            if (sample.stored[e.item]! >= e.min && sample.stored[e.item]! <= e.max) previous = sample;
            continue;
          }
        } else if (!interval || sample.tick < (shift + 1) * interval) continue;
        const observed = sample.stored[e.item]! - (e.type === "shift-range" ? previous.stored[e.item]! : 0);
        const [min, max] = e.type === "shift-stock" ? [e.counts[shift]!, e.counts[shift]!] : [e.min, e.max];
        if (Number.isFinite(observed) && (observed < min || observed > max)) {
          windows.push({ run, item: e.item, fromTick: previous.tick, toTick: sample.tick, expected: [min, max], observed });
          break;
        }
        previous = sample;
        shift++;
      }
    }
  }
  return windows;
}

/** Select in-place reproductions from a saved report. A product narrows a shared delivery;
 * a physical event without a named product follows its installed stage instead. */
export function isolateFailure(s: Scenario, report: TestReport, options: IsolationOptions = {}) {
  const { maxProbes = 6, ...stress } = options;
  if (!Number.isSafeInteger(maxProbes) || maxProbes < 1 || maxProbes > 100) throw new Error("Specify a probe budget of 1–100.");
  if (report.scenario !== s.name || !report.runs.length || report.runs.length !== s.repeats || !s.expectations.length ||
      !equal(report.expectations.map(r => r.expectation), s.expectations) ||
      evaluateExpectations(s, report.runs).some((r, i) => r.passed !== report.expectations[i]?.passed) ||
      report.passed !== report.expectations.every(r => r.passed)) {
    throw new Error(`${s.name}: use the matching scenario and a complete test report.`);
  }
  const diagnosis = report.passed ? { findings: [], stages: [], edits: [] } : diagnoseFailure(s, report);
  const windows = stockWindows(s, report);
  const probes: StressProbe[] = [];
  const suite: Record<string, () => Scenario> = {};
  const result = { ...diagnosis, windows, probes, suite };
  if (report.passed) return result;
  const { findings, stages } = diagnosis;
  for (const w of windows) {
    findings.push({ code: "failure-window", severity: "warning",
      message: `Run ${w.run}, ticks ${w.fromTick}–${w.toTick}: ${w.item} measured ${w.observed}, expected ${w.expected.join("–")}.` });
  }
  const failed = report.expectations.filter(r => !r.passed).map(r => r.expectation);
  const products = new Set<string>();
  const groups = new Map<string, Set<string>>();
  const model = analyzeFlow(s.assembly).storedPerHour;
  for (const e of failed) for (const k of measuredKeys(s, e)) {
    if (e.type === "matches-flow-model") {
      const mean = report.summary[k]?.mean;
      if (mean !== undefined && Math.abs(mean - model[k]!) <= model[k]! * e.tolerance) continue;
    }
    if (k === "*") continue;
    const [item, group] = k.split("@");
    products.add(item!);
    if (group) {
      const ids = groups.get(item!) ?? new Set<string>();
      for (const cell of s.measure.groups?.[group] ?? []) {
        const owner = s.assembly.blocks.get(key(cell))?.instanceId;
        if (owner) ids.add(owner);
      }
      groups.set(item!, ids);
    }
  }
  const plan = stressTests(s.assembly, { ...stress, placement: s.placement });
  const ground = findings.filter(d => d.code === "test-ground-items" && d.at).map(d => d.at!);
  const hazards = checkDropPaths(s.assembly);
  const near = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]) <= 3 && a[1] <= b[1] + 1;
  // If both the box count and its contents fell short, the named product is stronger evidence
  // than the shared box counter. Restrict parallel lanes further when the group locates one.
  const specific = new Set(plan.probes.filter(p => p.box && products.has(p.item)).map(p => p.box));
  const named = (probe: StressProbe, item: string) => {
    if (!products.has(item) || specific.has(item)) return false;
    const owners = groups.get(item);
    if (!owners?.size || !plan.probes.some(p => (p.item === item || p.box === item) && p.path.some(id => owners.has(id)))) return true;
    return probe.path.some(id => owners.has(id));
  };
  const match = (probe: StressProbe) => {
    if (products.size) return named(probe, probe.item) || !!probe.box && named(probe, probe.box);
    if (ground.length) return ground.some(p => near(p, probe.at) ||
      hazards.some(d => d.instances.includes(probe.stage) && near(p, d.at)));
    return probe.path.some(id => stages.includes(id));
  };
  const selected = plan.probes.filter(match);
  // Keep the downstream control even if only the upstream injection is near the loose item.
  const candidates = plan.probes.filter(p => selected.some(q => q.stage === p.stage && q.item === p.item));
  for (const p of plan.probes) {
    if (p.kind === "supply" && selected.some(q => p.path.includes(q.stage)) && !candidates.includes(p)) candidates.push(p);
  }
  for (const d of plan.missing) if (d.instances?.some(id => stages.includes(id))) findings.push(d);
  for (const p of candidates.slice(0, maxProbes)) {
    probes.push(p);
    suite[p.name] = plan.suite[p.name]!;
    if (!stages.includes(p.stage)) stages.push(p.stage);
  }
  if (candidates.length > maxProbes) findings.push({ severity: "warning", code: "probe-budget",
    message: `Selected ${maxProbes} of ${candidates.length} focused tests. Raise maxProbes to include the rest.` });
  for (const d of hazards) if (d.instances.some(id => probes.some(p => p.stage === id))) findings.push(d);
  if (!probes.length) findings.push({ code: "probe-unavailable", severity: "info",
    message: "No installed stress fixture matches the failure. Supply a focused probe for the affected stage." });
  return result;
}

/** Run just the selected tests; compare paired injections without claiming a passing sample proves absence. */
export async function runFailureProbes(backend: TestBackend, s: Scenario, report: TestReport, options: IsolationOptions = {}) {
  const { probes, suite, ...result } = isolateFailure(s, report, options);
  const runs: ProbeResult[] = [];
  for (const probe of probes) {
    const test = suite[probe.name]!();
    const why = [...missingCapabilities(backend, test), ...backend.unsupported(test)];
    if (why.length) {
      result.findings.push({ severity: "warning", code: "probe-unsupported", instances: [probe.stage], at: probe.at,
        message: `${test.name}: ${backend.id} cannot run this probe: ${why.join("; ")}.` });
      continue;
    }
    const measured = await measure(backend, test);
    runs.push({ stage: probe.stage, report: measured, probe });
    result.findings.push({ code: measured.passed ? "probe-passed" : "probe-failed", severity: measured.passed ? "info" : "warning",
      at: probe.at, instances: [probe.stage], message: `${test.name}: ${measured.passed ? "passed" : failure(measured)} ${probe.evidence.source}` });
    if (!measured.passed) result.findings.push(...reportDiagnostics(measured));
  }
  for (const { probe, report: test } of runs) {
    if (!probe || (probe.kind !== "swaps" && probe.kind !== "intake")) continue;
    const bypass = runs.find(r => r.stage === probe.stage && r.probe?.kind === (probe.kind === "swaps" ? "transport" : "drain"));
    if (!bypass || test.passed && bypass.report.passed) continue;
    const suspect = bypass.report.passed ? probe : bypass.probe!;
    result.findings.push({ severity: "warning", code: "probe-isolation", instances: [probe.stage], at: suspect.at,
      message: `${test.scenario} ${test.passed ? "passed" : "failed"}; ${bypass.report.scenario} ${bypass.report.passed ? "passed" : "failed"}. Inspect the ${suspect.kind} path first.` });
  }
  return { ...result, probes: runs, suite };
}

function redirect(a: ResolvedAssembly, edit: HopperEdit): ResolvedAssembly {
  const blocks = new Map(a.blocks);
  const cell = blocks.get(key(edit.at))!;
  const { id, props, items, data, role } = cell.block;
  blocks.set(key(edit.at), { ...cell, block: new Block(id, props, items, data, role).outputTo(edit.to) });
  return { ...a, blocks };
}

/** Defaults can move with the layout. Compare their resolved values as well as the options. */
function contract(s: Scenario) {
  const { name, assembly, ...fixture } = s;
  const stock = new Map([...assembly.blocks].filter(([, b]) => b.block.items?.length || b.block.data)
    .map(([k, { block: b }]) => [k, [b.id, b.items, b.data]]));
  const model = s.expectations.some(e => e.type === "matches-flow-model") ? analyzeFlow(assembly).storedPerHour : undefined;
  return { ...fixture, env: assembly.env, stock, model, containers: outputs(s), items: items(s) };
}

function layout(base: Scenario, variant: Scenario): ResolvedAssembly {
  const original = contract(base);
  const other = contract(variant);
  for (const k of Object.keys({ ...original, ...other }) as (keyof typeof original)[]) {
    if (!equal(original[k], other[k])) throw new Error(`The variant changes ${k}. Keep the original test contract.`);
  }
  if (base.assembly.blocks.size === variant.assembly.blocks.size &&
    [...base.assembly.blocks].every(([k, b]) => {
      const other = variant.assembly.blocks.get(k);
      return other && formatBlock(other.block) === formatBlock(b.block);
    })) {
    throw new Error("The layout changes no blocks.");
  }
  return variant.assembly;
}

function failure(r: TestReport): string {
  return r.expectations.filter(x => !x.passed).map(x => x.message).join("; ");
}

/** Every candidate starts from the original build. Even a successful trial needs a fresh full run. */
export async function repair(backend: TestBackend, base: Scenario, opts: RepairOptions = {}): Promise<RepairResult> {
  const limit = opts.limit ?? 4;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Use a repair limit of 1–100.");
  const check = (a: ResolvedAssembly) => [...runChecks(a, opts.checks), ...analyzeFlow(a).diagnostics];
  const baseline = await measure(backend, base);
  const result: RepairResult = { status: "unresolved", baseline, diagnosis: check(base.assembly), stages: [], probes: [], trials: [] };
  if (baseline.passed) {
    if (!result.diagnosis.some(d => d.severity === "error")) result.status = "passed";
    return result;
  }
  const auto = opts.autoProbes === false ? undefined : await runFailureProbes(backend, base, baseline, opts.autoProbes);
  const { findings, stages, edits } = auto ?? diagnoseFailure(base, baseline);
  // runChecks already included the physical findings and applied local acceptance notes.
  result.diagnosis.push(...findings.filter(d => !("evidence" in d)));
  result.stages = stages;
  const replay: [string, Scenario][] = [];
  if (auto) for (const run of auto.probes) {
    result.probes.push(run);
    replay.push([run.stage, auto.suite[run.report.scenario]!()]);
  }
  for (const [stage, make] of Object.entries(opts.probes ?? {})) {
    if (!stages.some(id => id === stage || id.startsWith(`${stage}/`))) continue;
    const probe = make();
    const report = await measure(backend, probe);
    result.probes.push({ stage, report });
    // A standalone reproduction may use different coordinates. Only replay in-place probes.
    if (equal(base.assembly.blocks, probe.assembly.blocks)) replay.push([stage, probe]);
  }
  const alternatives = opts.alternatives ?? {};
  const changes: RepairChange[] = [...edits, ...Object.keys(alternatives).map(name => ({ type: "layout" as const, name }))];
  for (const change of changes.slice(0, limit)) {
    const attempt: Trial = { change, probes: [] };
    result.trials.push(attempt);
    try {
      const assembly = change.type === "layout" ? layout(base, alternatives[change.name]!()) : redirect(base.assembly, change);
      const errors = check(assembly).filter(d => d.severity === "error");
      if (errors.length) throw new Error(errors.map(d => `${d.code}: ${d.message}`).join("; "));
      for (const [stage, probe] of replay) {
        const report = await measure(backend, { ...probe, assembly });
        attempt.probes.push({ stage, report });
        if (!report.passed) throw new Error(`Probe ${stage}: ${failure(report)}`);
      }
      attempt.trial = await measure(backend, { ...base, assembly });
      if (!attempt.trial.passed) throw new Error(`Trial: ${failure(attempt.trial)}`);
      attempt.confirmation = await measure(backend, { ...base, assembly });
      if (attempt.confirmation === attempt.trial || attempt.confirmation.runs === attempt.trial.runs) {
        throw new Error("The backend reused trial results for confirmation.");
      }
      if (!attempt.confirmation.passed) throw new Error(`Confirmation: ${failure(attempt.confirmation)}`);
      return { ...result, status: "repaired", accepted: change };
    } catch (e) {
      attempt.reason = e instanceof Error ? e.message : String(e);
    }
  }
  return result;
}
