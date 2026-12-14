import { isDeepStrictEqual as equal } from "node:util";
import { type Diagnostic, type ResolvedAssembly, bounds, formatDiagnostic, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import type { StaticPriceFile } from "@redstack/market-static";
import {
  type Scenario, type TestBackend, type TestReport, evaluateExpectations, ratesFromSamples, summarize,
} from "@redstack/testing";
import { checkOptions } from "./assembly-io.js";
import { buildFigures } from "./compare-command.js";
import { compareReports, reportMetrics } from "./compare-reports-command.js";
import { sha256 } from "./test-cache-key.js";
import { runScenario } from "./test-command.js";
import { type TrimChange, edited, trimCandidates } from "./trim-candidates.js";

interface TrimOptions {
  limit?: number;
  tolerance?: number;
  prices?: StaticPriceFile;
  save?: (file: string, report: TestReport) => void;
  log?: (message: string) => void;
}

/** Freeze the defaults that depend on the bounding box. Losing an outer layer must
 * not lift the ground into a missing support or move the player closer to a farm. */
function fullScenario({ converge: _earlyStop, ...s }: Scenario): Scenario {
  const { min, max } = bounds(s.assembly);
  const world = { ...s.world };
  world.afkSpot ??= [Math.round((min[0] + max[0]) / 2), max[1] + 3, Math.round((min[2] + max[2]) / 2)];
  if (world.terrain === "flat") world.groundY ??= min[1] - 1;
  return { ...s, world };
}

function figures(a: ResolvedAssembly) {
  const { box, blocks, volume, handSteps } = buildFigures(a);
  return {
    blocks, box, volume, handSteps,
    hoppers: [...a.blocks.values()].filter(b => b.block.id === "minecraft:hopper").length,
    buildSha256: sha256(JSON.stringify([[...a.blocks], a.frames ?? []])),
  };
}

type Evidence = {
  scenario: string;
  report: string;
  backendPassed: boolean;
  rates: TestReport["summary"];
  metrics: ReturnType<typeof reportMetrics>;
};

interface Attempt {
  change: TrimChange;
  parent: number;
  figures: ReturnType<typeof figures>;
  status: "accepted" | "proposed" | "rejected" | "incomplete";
  findings: Diagnostic[];
  trial: Evidence[];
  confirmation: Evidence[];
  reason?: string;
}

/** Independently check duration, repeat count, measured rates and the original assertions. */
function verify(s: Scenario, backend: string, r: TestReport, seen: WeakSet<object>) {
  if (r.schemaVersion !== 1 || r.scenario !== s.name || r.backend !== backend || r.runs.length !== s.repeats
    || !Number.isFinite(Date.parse(r.startedAt)) || !r.runs.length) throw new Error("Wrong report or missing repeats.");
  for (const value of [r, r.runs, ...r.runs]) {
    if (seen.has(value)) throw new Error("Backend reused a previous result.");
    seen.add(value);
  }
  const items = s.measure.items ?? [...Object.keys(analyzeFlow(s.assembly).storedPerHour),
    ...s.actions.flatMap(a => a.type === "insert" ? [a.item] : [])];
  const keys = [...items, ...Object.keys(s.measure.groups ?? {}).flatMap(group => items.map(id => `${id}@${group}`))];
  for (const [i, run] of r.runs.entries()) {
    const { ticks, samples } = run;
    if (run.run !== i || !Number.isSafeInteger(ticks) || ticks < s.durationTicks || samples[0]?.tick !== 0
      || samples.at(-1)?.tick !== ticks || samples.some(({ tick }, j) => !Number.isSafeInteger(tick)
        || j > 0 && (tick <= samples[j - 1]!.tick || tick - samples[j - 1]!.tick > s.sampleEveryTicks + 1))) {
      throw new Error(`Incomplete sampling window in run ${i}.`);
    }
    if (!equal(run.measuredPerHour, ratesFromSamples(samples, s.warmupTicks))
      || keys.some(k => !Number.isFinite(run.measuredPerHour[k]) || samples.some(x => !Number.isFinite(x.stored[k])))) {
      throw new Error(`Missing or inconsistent rates in run ${i}.`);
    }
  }
  if (!equal(r.summary, summarize(r.runs)) || Object.values(r.summary).some(v => !Number.isFinite(v.mean) || !Number.isFinite(v.stdev))
    || !equal(r.expectations, evaluateExpectations(s, r.runs))
    || r.passed !== (r.expectations.length > 0 && r.expectations.every(e => e.passed))) {
    throw new Error("Report disagrees with the samples or expectations.");
  }
}

/** A single bounded greedy pass, not an optimality claim. Index zero is the original
 * build. Each later index is an edit on the last fully confirmed incumbent. */
export async function trimBuild(input: readonly Scenario[], opts: TrimOptions = {}, backend?: TestBackend) {
  const { limit = 8, tolerance = 0, prices } = opts;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("--limit: use 1–100 candidates.");
  if (!(tolerance >= 0 && tolerance < 1)) throw new Error("--tolerance: use a fraction from 0 to less than 1.");
  const suite = input.map(fullScenario);
  if (!suite.length || !suite[0]!.assembly.blocks.size) throw new Error("Supply scenarios with a nonempty build.");
  const base = suite[0]!.assembly;
  for (const s of suite) {
    if (!equal([...base.blocks], [...s.assembly.blocks]) || !equal(base.frames, s.assembly.frames)) {
      throw new Error(`${s.name}: use scenarios for the same placed build. Use search to compare different builds.`);
    }
    if (backend && (!s.expectations.length || ![s.repeats, s.durationTicks, s.sampleEveryTicks].every(n => Number.isSafeInteger(n) && n > 0))) {
      throw new Error(`${s.name}: add expectations and positive repeats, duration and sample interval.`);
    }
  }
  const options = suite.map(s => checkOptions(s.assembly));
  const check = ({ assembly }: Scenario, i: number) => [
    ...runChecks(assembly, options[i]), ...analyzeFlow(assembly).diagnostics,
  ].filter(d => d.severity !== "info");
  const findings = suite.map(check);
  const baseline: Evidence[] = [];
  const original: TestReport[] = [];
  const seen = new WeakSet<object>();
  const attempts: Attempt[] = [];
  let incumbent = suite;
  let currentFindings = findings;
  let chosen = 0;
  function result(status: "static" | "complete" | "failed" | "incomplete", reason?: string) {
    return {
      assembly: incumbent[0]!.assembly,
      report: {
        schemaVersion: 1, design: base.name, backend: backend?.id ?? null, status, reason, limit, tolerance,
        prices: prices && { source: prices.source, channel: prices.channel, asOf: prices.asOf },
        scenarios: suite.map((s, i) => ({
          name: s.name, durationTicks: s.durationTicks, repeats: s.repeats, minecraft: s.assembly.env.minecraft,
          mechanics: !!options[i]?.mechanics, findings: findings[i],
        })),
        before: figures(base), baseline, attempts, chosen, after: figures(incumbent[0]!.assembly),
      },
    };
  }
  const error = findings.flat().find(d => d.severity === "error");
  if (error) return result("failed", formatDiagnostic(error));

  async function measure(engine: TestBackend, tests: Scenario[], phase: string, evidence: Evidence[]) {
    for (const [i, s] of tests.entries()) {
      if (engine.id === "mc-tick" && s.measure.collect?.length) throw new Error(`${s.name}: per-sample collection needs Fabric.`);
      opts.log?.(`${phase}: ${s.name} (${s.repeats} × ${s.durationTicks} ticks)`);
      const outcome = await runScenario(engine, s);
      if (!outcome.report) throw new Error(`${s.name}: ${outcome.why.join("; ")}`);
      const r = outcome.report;
      const file = `${phase}-${i + 1}.report.json`;
      opts.save?.(file, r);
      evidence.push({ scenario: s.name, report: file, backendPassed: r.passed, rates: r.summary, metrics: reportMetrics(r) });
      verify(s, engine.id, r, seen);
      if (!r.passed) return `${s.name}: ${r.expectations.filter(e => !e.passed).map(e => e.message).join("; ")}`;
      if (phase === "baseline") original.push(r);
      else {
        const regression = compareReports(original[i]!, r, tolerance).regression;
        if (regression) return `${s.name}: ${regression}`;
      }
    }
    return undefined;
  }

  if (backend) {
    try {
      const failure = await measure(backend, suite, "baseline", baseline);
      if (failure) return result("failed", failure);
    } catch (e) {
      return result("incomplete", String(e));
    }
    if (!original.some(r => Object.entries(r.summary).some(([id, rate]) => id !== "*" && !id.includes("@") && rate.mean > 0))) {
      return result("incomplete", "Include a production scenario with positive measured item output.");
    }
  }
  const candidates = trimCandidates(suite, () => incumbent[0]!.assembly, prices);
  while (attempts.length < limit) {
    const edit = candidates.next();
    if (edit.done) break;
    const change = edit.value;
    const next = incumbent.map(s => ({ ...s, assembly: edited(s.assembly, change) }));
    const checked = next.map(check);
    const added = checked.flatMap((row, i) => row.filter(d => !currentFindings[i]!.some(old => equal(old, d))));
    const attempt: Attempt = {
      parent: chosen, change, figures: figures(next[0]!.assembly), status: "rejected", findings: added, trial: [], confirmation: [],
    };
    attempts.push(attempt);
    if (added.length) {
      attempt.reason = [...new Set(added.map(formatDiagnostic))].join("; ");
    } else if (!backend) {
      attempt.status = "proposed";
    } else {
      try {
        for (const phase of ["trial", "confirmation"] as const) {
          const failure = await measure(backend, next, `${attempts.length}-${phase}`, attempt[phase]);
          if (failure) {
            attempt.reason = `${phase}: ${failure}`;
            break;
          }
        }
      } catch (e) {
        attempt.status = "incomplete";
        attempt.reason = String(e);
        return result("incomplete", attempt.reason);
      }
      if (!attempt.reason) {
        attempt.status = "accepted";
        incumbent = next;
        currentFindings = checked;
        chosen = attempts.length;
      }
    }
  }
  return result(backend ? "complete" : "static");
}
