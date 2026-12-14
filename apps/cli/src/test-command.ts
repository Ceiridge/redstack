/**
 * `redstack test <module.js> [name...]` – runs in-game scenarios on a test backend.
 *
 * The module exports `scenarios: Record<string, () => Scenario>` and/or logic testbenches,
 * `benches: Record<string, BenchSpec>` (@redstack/logic); benches need a backend that reads levels tick by tick
 * (mc-tick) and are skipped elsewhere.
 * Connection settings come from the environment (see .env.example):
 *   REDSTACK_RCON_HOST, REDSTACK_RCON_PORT, REDSTACK_RCON_PASSWORD
 *   --backend horizon: REDSTACK_HORIZON_RCON_HOST, REDSTACK_HORIZON_RCON_PORT, REDSTACK_HORIZON_RCON_PASSWORD
 *   --parallel n (horizon): n servers of the pool (scripts/horizon-pool.mjs), RCON ports PORT … PORT+n-1
 *   --converge: stop each run once its rates are steady (testing's DEFAULT_CONVERGE)
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { FabricCarpetBackend } from "@redstack/backend-fabric";
import { McTickBackend } from "@redstack/backend-mctick";
import { type BenchSpec, formatBenchReport, runTestbench } from "@redstack/logic";
import { DEFAULT_CONVERGE, type Scenario, type SignalTracer, type TestBackend, type TestReport, missingCapabilities } from "@redstack/testing";

export async function testCommand(
  modulePath: string,
  names: readonly string[],
  opts: { json: boolean; outDir: string; backend?: string; parallel?: number; converge?: boolean },
): Promise<boolean> {
  const { scenarios: all, benches } = await loadTests(modulePath);
  const selectedBenches = names.length ? names.filter((n) => benches[n]) : Object.keys(benches);
  const selected = names.length ? names.filter((n) => !benches[n]) : Object.keys(all);
  for (const n of selected) if (!all[n]) throw new Error(`Unknown scenario "${n}". Available: ${[...Object.keys(all), ...Object.keys(benches)].join(", ")}`);

  // `--parallel n`: one backend per server of the Horizon pool (scripts/horizon-pool.mjs), each taking the next scenario
  const id = opts.backend ?? "fabric";
  const parallel = opts.parallel ?? 1;
  if (!Number.isInteger(parallel) || parallel < 1) throw new Error("--parallel: a positive integer.");
  if (parallel > 1 && id !== "horizon") throw new Error("--parallel needs --backend horizon (one Fabric server only).");
  const backends = Array.from({ length: Math.min(parallel, selected.length) }, (_, i) => makeBackend(id, i, parallel > 1 ? `[h${i}] ` : ""));

  mkdirSync(opts.outDir, { recursive: true });
  let allPassed = true;
  const queue = [...selected];
  const worker = async (backend: TestBackend) => {
    for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
      const base = all[n]!();
      const outcome = await runScenario(backend, opts.converge && !base.converge ? { ...base, converge: DEFAULT_CONVERGE } : base);
      if (!outcome.report) {
        console.log(`SKIP ${n} (${backend.id}): ${outcome.why.join("; ")}`);
        continue;
      }
      writeFileSync(resolve(opts.outDir, reportFileName(n, backend.id)), JSON.stringify(outcome.report, null, 2));
      console.log(opts.json ? JSON.stringify(outcome.report, null, 2) : formatReport(outcome.report));
      allPassed &&= !outcome.report.expectations.length || outcome.report.passed;
    }
  };
  await Promise.all(backends.map(worker));
  for (const n of selectedBenches) {
    const backend = backends[0] ?? makeBackend(id);
    if (!isTracer(backend)) {
      console.log(`SKIP ${n} (${backend.id}): logic testbenches need a backend that reads levels tick by tick (--backend mc-tick)`);
      continue;
    }
    const spec = benches[n]!;
    const report = await runTestbench(spec.make(), backend, spec.run);
    writeFileSync(resolve(opts.outDir, `${n}.${backend.id}.bench.json`), JSON.stringify(report, null, 2));
    console.log(opts.json ? JSON.stringify(report, null, 2) : formatBenchReport(report));
    allPassed &&= report.passed;
  }
  return allPassed;
}

function isTracer(b: TestBackend): b is TestBackend & SignalTracer {
  return typeof (b as Partial<SignalTracer>).traceSignals === "function";
}

/** The module's scenarios and logic testbenches; at least one of the two */
async function loadTests(modulePath: string): Promise<{ scenarios: Record<string, () => Scenario>; benches: Record<string, BenchSpec> }> {
  const mod = (await import(pathToFileURL(resolve(modulePath)).href)) as { scenarios?: Record<string, () => Scenario>; benches?: Record<string, BenchSpec> };
  if (!mod.scenarios && !mod.benches) throw new Error(`${modulePath} exports neither "scenarios" nor "benches".`);
  return { scenarios: mod.scenarios ?? {}, benches: mod.benches ?? {} };
}

/** A scenario run, or why the backend cannot run it (a capability it lacks, a mechanism it does not model) */
export type ScenarioOutcome =
  | { readonly scenario: string; readonly backend: string; readonly report: TestReport }
  | { readonly scenario: string; readonly backend: string; readonly report?: undefined; readonly why: readonly string[] };

export async function runScenario(backend: TestBackend, scenario: Scenario): Promise<ScenarioOutcome> {
  const lacking = missingCapabilities(backend, scenario);
  const why = [...(lacking.length ? [`needs ${lacking.join(", ")}`] : []), ...backend.unsupported(scenario)];
  if (why.length) return { scenario: scenario.name, backend: backend.id, why };
  return { scenario: scenario.name, backend: backend.id, report: await backend.run(scenario) };
}

/** Fabric reports keep the plain name (the viewer's --report default), other backends add theirs */
export function reportFileName(scenario: string, backendId: string): string {
  return `${scenario}${backendId === "fabric-carpet" ? "" : `.${backendId}`}.report.json`;
}

/** The module's `scenarios` export: factories by name */
export async function loadScenarios(modulePath: string): Promise<Record<string, () => Scenario>> {
  const mod = (await import(pathToFileURL(resolve(modulePath)).href)) as { scenarios?: Record<string, () => Scenario> };
  if (!mod.scenarios) throw new Error(`${modulePath} does not export "scenarios".`);
  return mod.scenarios;
}

export function makeBackend(id: string, index = 0, prefix = "", quiet = false): TestBackend {
  const log = (m: string) => { if (!quiet) console.error(prefix + m); };
  if (id === "mc-tick") return new McTickBackend({ log });
  if (id === "horizon") {
    // Horizon (a Rust rewrite of the 26.3 server) over RCON: vanilla commands, no Carpet. Server i of the pool
    // listens on REDSTACK_HORIZON_RCON_PORT + i.
    const password = process.env["REDSTACK_HORIZON_RCON_PASSWORD"];
    if (!password) throw new Error("REDSTACK_HORIZON_RCON_PASSWORD is not set.");
    return new FabricCarpetBackend({
      host: process.env["REDSTACK_HORIZON_RCON_HOST"] ?? "127.0.0.1",
      port: Number(process.env["REDSTACK_HORIZON_RCON_PORT"] ?? 25700) + index,
      password,
      log,
      noFakePlayer: true,
      id: "horizon",
    });
  }
  if (id !== "fabric") throw new Error(`Unknown backend "${id}" (fabric, horizon, mc-tick).`);
  const password = process.env["REDSTACK_RCON_PASSWORD"];
  if (!password) throw new Error("REDSTACK_RCON_PASSWORD is not set.");
  return new FabricCarpetBackend({
    host: process.env["REDSTACK_RCON_HOST"] ?? "127.0.0.1",
    port: Number(process.env["REDSTACK_RCON_PORT"] ?? 25575),
    ...(process.env["REDSTACK_SERVER_DIR"] ? { serverDir: resolve(process.env["REDSTACK_SERVER_DIR"]) } : {}),
    password,
    log,
  });
}

export function formatReport(r: TestReport): string {
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  const lines = [`${!r.expectations.length ? "MEASURED" : r.passed ? "PASS" : "FAIL"} ${r.scenario} (${r.backend}, ${r.runs.length} run(s))`];
  for (const [item, s] of Object.entries(r.summary)) {
    if (item === "*") continue;
    lines.push(`  measured ${item}: ${fmt(s.mean)}/h${r.runs.length > 1 ? ` ± ${fmt(s.stdev)}` : ""}`);
  }
  for (const e of r.expectations) lines.push(`  ${e.passed ? "ok  " : "FAIL"} ${e.expectation.type}: ${e.message}`);
  for (const run of r.runs) {
    for (const ev of run.events) lines.push(`  event run ${run.run} @${ev.at ? ev.at.join(",") : "-"}: ${ev.message}`);
    lines.push(`  run ${run.run}: ${fmt(run.ticks)} ticks in ${fmt(run.wallClockMs / 1000)} s${run.msPerTick !== undefined ? `, ${run.msPerTick.toFixed(3)} ms server time per tick` : ""}`);
  }
  return lines.join("\n");
}
