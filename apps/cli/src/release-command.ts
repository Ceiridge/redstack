/**
 * `redstack release <module.js[#export]> [scenario...] -o <dir>` – is this farm ready to publish?
 *
 *   1. Static checks for the default build, every palette and (with --decor) every palette with decoration.
 *      Errors fail the release; warnings are listed.
 *   2. Export and read back the file. With --settle use the settled file for all scenarios and the viewer.
 *   3. The module's in-game scenarios on the chosen backend (--backend, default fabric). A scenario the backend
 *      cannot run (mc-tick has no players, …) is "skipped", never "passed": the release is then incomplete.
 *      Scenarios come from the module's own `scenarios` export or from scenarios.js beside it (--scenarios file.js);
 *      without names, those whose name is the design's name or starts with it and that test this very build.
 *      --ticks n runs each for n game ticks (a long confirmation run, e.g. after `shrink`).
 *   4. The viewer (HTML) of the published look (--palette, --decor) with the first test result in its headline.
 *
 * Writes <dir>/release.json and the scenario reports to <dir>/reports. Exit code 0: ready; 1: a step failed;
 * 3: nothing failed but a scenario was skipped (run it on Fabric before publishing).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { type Assembly, type Diagnostic, PALETTES, type ResolveOptions, type ResolvedAssembly, formatDiagnostic, manualFields, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { nativeDataVersion, nucleationWriter, readSnapshot, registry, schematicComponent } from "@redstack/nucleation";
import { type Scenario, type TestReport, reportDiagnostics } from "@redstack/testing";
import { toVizModel } from "@redstack/viz";
import { checkOptions, loadAssembly, testSummary, toAssembly, viewer } from "./assembly-io.js";
import { type BuildFigures, buildFigures } from "./compare-command.js";
import { type ScenarioOutcome, loadScenarios, makeBackend, reportFileName, runScenario } from "./test-command.js";
import { schematicDescription, settled } from "./settle.js";

export type StepStatus = "pass" | "fail" | "skip" | "measured";
export type ReleaseStatus = "pass" | "fail" | "incomplete";

export interface ReleaseStep {
  readonly kind: "check" | "scenario" | "export" | "render";
  readonly name: string;
  readonly status: StepStatus;
  /** One line: what was found or measured */
  readonly detail: string;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface ReleaseReport {
  readonly schemaVersion: 1;
  readonly target: string;
  readonly design: string;
  readonly look: { readonly palette?: string; readonly decor: boolean };
  readonly backend: string;
  readonly dataVersion: number;
  readonly replay?: { readonly placement: "strict"; readonly sha256: string };
  readonly status: ReleaseStatus;
  readonly steps: readonly ReleaseStep[];
  /** Flow model and build effort of the published look, plus the mean measured rates of the scenarios that ran */
  readonly figures: BuildFigures & { readonly measuredPerHour: Readonly<Record<string, Readonly<Record<string, number>>>> };
  readonly files: { readonly report: string; readonly schematic?: string; readonly viewer?: string; readonly testReports: readonly string[] };
}

export interface ReleaseOptions {
  readonly outDir: string;
  readonly backend?: string;
  readonly settle?: boolean;
  readonly dataVersion?: number;
  readonly palette?: string;
  readonly decor: boolean;
  readonly scenarios?: string;
  readonly ticks?: number;
  readonly with3d: boolean;
  readonly json: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Pure parts: one step from its evidence, the overall status, the printed report

const BACKEND_FABRIC = "fabric-carpet";

/** Errors fail the step; warnings are listed; info findings are left out */
export function checkStep(name: string, diags: readonly Diagnostic[]): ReleaseStep {
  const errors = diags.filter((d) => d.severity === "error").map(formatDiagnostic);
  const warnings = diags.filter((d) => d.severity === "warning").map(formatDiagnostic);
  return { kind: "check", name, status: errors.length ? "fail" : "pass", detail: `${errors.length} error(s), ${warnings.length} warning(s)`, errors, warnings };
}

/** A scenario the backend refuses is skipped (with why), never passed */
export function scenarioStep(o: ScenarioOutcome, warnings: readonly string[] = []): ReleaseStep {
  if (!o.report) {
    const where = o.backend === BACKEND_FABRIC ? `skipped on ${o.backend}` : "skipped, needs fabric";
    return { kind: "scenario", name: o.scenario, status: "skip", detail: `${where} (${o.why.join("; ")})`, errors: [], warnings };
  }
  const r = o.report;
  const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });
  const measured = Object.entries(r.summary).filter(([item]) => item !== "*").map(([item, s]) => `${n(s.mean)} ${short(item)}/h`);
  const ticks = r.runs.reduce((a, run) => a + run.ticks, 0);
  const errors = r.expectations.filter((e) => !e.passed).map((e) => `${e.expectation.type}: ${e.message}`);
  return {
    kind: "scenario",
    name: o.scenario,
    status: !r.expectations.length ? "measured" : r.passed && !errors.length ? "pass" : "fail",
    detail: `${r.backend}, ${r.runs.length} run(s), ${n(ticks)} ticks${measured.length ? `: ${measured.join(", ")}` : ""}`,
    errors,
    warnings,
  };
}

/** What a schematic holds, to compare the design with the file read back */
export interface SchematicSummary {
  readonly blocks: number;
  readonly size: readonly [number, number, number];
  readonly ids: Readonly<Record<string, number>>;
  /** Blocks with contents or data set by hand (filled containers, crafter slots, …) */
  readonly handSteps: number;
}

const AIR = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);

export function schematicSummary(a: ResolvedAssembly): SchematicSummary {
  const blocks = [...a.blocks.values()].filter((b) => !AIR.has(b.block.id));
  const min = [0, 1, 2].map((i) => Math.min(...blocks.map((b) => b.pos[i]!)));
  const max = [0, 1, 2].map((i) => Math.max(...blocks.map((b) => b.pos[i]!)));
  const ids: Record<string, number> = {};
  for (const b of blocks) ids[b.block.id] = (ids[b.block.id] ?? 0) + 1;
  return {
    blocks: blocks.length,
    size: [0, 1, 2].map((i) => (blocks.length ? max[i]! - min[i]! + 1 : 0)) as unknown as [number, number, number],
    ids,
    handSteps: blocks.filter((b) => b.block.items?.length || manualFields(b.block).length).length,
  };
}

/** The round trip passes when the file read back holds what the design placed and the conversion lost nothing */
export function roundTripStep(file: string, dataVersion: number, design: SchematicSummary, read: SchematicSummary, losses: readonly string[]): ReleaseStep {
  const errors: string[] = [];
  if (read.blocks !== design.blocks) errors.push(`${read.blocks} blocks read back, the design has ${design.blocks}`);
  if (read.size.join() !== design.size.join()) errors.push(`box ${read.size.join(" × ")} read back, the design's is ${design.size.join(" × ")}`);
  for (const id of [...new Set([...Object.keys(design.ids), ...Object.keys(read.ids)])].sort()) {
    const want = design.ids[id] ?? 0;
    const got = read.ids[id] ?? 0;
    if (want !== got) errors.push(`${short(id)}: ${got} read back, ${want} designed`);
  }
  if (read.handSteps !== design.handSteps) errors.push(`${read.handSteps} filled containers or set block data read back, ${design.handSteps} designed`);
  for (const l of losses) errors.push(`lost in conversion: ${l}`);
  return {
    kind: "export",
    name: file,
    status: errors.length ? "fail" : "pass",
    detail: `data version ${dataVersion}: ${read.blocks} blocks, ${read.size.join(" × ")}, ${read.handSteps} hand step(s)${errors.length ? "" : ", round trip matches"}`,
    errors,
    warnings: [],
  };
}

/** Any failed step fails the release; a skipped one leaves it incomplete */
export function releaseStatus(steps: readonly ReleaseStep[]): ReleaseStatus {
  if (steps.some((s) => s.status === "fail")) return "fail";
  if (steps.some((s) => s.status === "skip")) return "incomplete";
  if (steps.some((s) => s.status === "measured") && !steps.some((s) => s.kind === "scenario" && s.status === "pass")) return "incomplete";
  return "pass";
}

export function exitCode(status: ReleaseStatus): number {
  return status === "pass" ? 0 : status === "fail" ? 1 : 3;
}

/**
 * The scenarios to run: the names given, or else those named like the design (`name` or `name-…`) that test this
 * very build (see `sameBuild`). Names that do not exist are an error.
 */
export function selectScenarioNames(available: readonly string[], design: string, names: readonly string[]): string[] {
  for (const n of names) if (!available.includes(n)) throw new Error(`Unknown scenario "${n}". Available: ${available.join(", ")}`);
  return names.length ? [...names] : available.filter((n) => n === design || n.startsWith(`${design}-`));
}

/** Only undo recorded palette substitutions. Identical footprints can be different machines. */
export function sameBuild(a: ResolvedAssembly, b: ResolvedAssembly): boolean {
  const cells = (x: ResolvedAssembly) => new Map([...x.blocks].filter(([, p]) => p.instanceId !== "decor")
    .map(([k, p]) => [k, { ...p.block, id: p.restyledFrom ?? p.block.id }]));
  return isDeepStrictEqual(cells(a), cells(b)) && isDeepStrictEqual(a.frames ?? [], b.frames ?? []);
}

const short = (id: string) => id.replace(/^minecraft:/, "");

export function formatRelease(r: ReleaseReport): string {
  const n = (x: number) => (Number.isFinite(x) ? x.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "never");
  const look = r.look.palette ? `${r.look.palette}${r.look.decor ? " + decor" : ""}` : "default";
  const lines = [`Release check: ${r.design} (look ${look}, client data version ${r.dataVersion}, backend ${r.backend})`];
  if (r.replay) lines.push(`Strict replay of settled file (SHA-256 ${r.replay.sha256})`);
  // A warning shows once: palettes usually repeat the default build's
  const shown = new Set<string>();
  for (const s of r.steps) {
    lines.push(`  ${s.status.toUpperCase().padEnd(4)}  ${s.kind} ${s.name}: ${s.detail}`);
    for (const e of s.errors) lines.push(`          ${e}`);
    const fresh = s.warnings.filter((w) => !shown.has(w));
    for (const w of fresh) {
      shown.add(w);
      lines.push(`          ${w}`);
    }
  }
  const f = r.figures;
  const rates = (m: Readonly<Record<string, number>>) => Object.entries(m).map(([item, v]) => `${n(v)} ${short(item)}/h`).join(", ") || "none";
  lines.push(`Figures (flow model): out ${rates(f.outputs)}; in ${rates(f.inputs)}`);
  const time = f.unattendedHours < 0.1 ? `${n(f.unattendedHours * 3600)} s` : Number.isFinite(f.unattendedHours) ? `${f.unattendedHours.toFixed(1)} h` : "never";
  lines.push(`  ${n(f.blocks)} blocks, ${f.handSteps} hand step(s), box ${f.box.join(" × ")} = ${n(f.volume)}, storage full after ${time}`);
  for (const [scenario, m] of Object.entries(f.measuredPerHour)) lines.push(`  measured in ${scenario}: ${rates(m)}`);
  const skipped = r.steps.filter((s) => s.status === "skip").length;
  const failed = r.steps.filter((s) => s.status === "fail").length;
  const fabric = r.backend === "fabric" || r.backend === BACKEND_FABRIC;
  lines.push(
    r.status === "pass"
      ? `READY to publish.${fabric ? "" : ` The game tests ran on ${r.backend}: confirm them on Fabric (--backend fabric).`}`
      : r.status === "fail"
        ? `NOT READY: ${failed} step(s) failed.`
        : skipped ? `INCOMPLETE: nothing failed, but ${skipped} step(s) were skipped. Run the skipped scenarios on Fabric before publishing.`
          : "INCOMPLETE: measurements only. Add a scenario with expectations before publishing.",
  );
  lines.push(`Report: ${displayPath(r.files.report)}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------
// The command: gathers the evidence (checks, game runs, files) and writes the report

function staticChecks(design: Assembly, decor: boolean): ReleaseStep[] {
  const variants: Array<{ name: string; look: ResolveOptions }> = [
    { name: "default", look: {} },
    ...Object.keys(PALETTES).map((p) => ({ name: p, look: { palette: p } })),
    ...(decor ? Object.keys(PALETTES).map((p) => ({ name: `${p} + decor`, look: { palette: p, decor: true } })) : []),
  ];
  return variants.map(({ name, look }) => {
    try {
      const a = design.resolve(look);
      return checkStep(name, [...runChecks(a, checkOptions(a)), ...analyzeFlow(a).diagnostics]);
    } catch (e) {
      return { kind: "check" as const, name, status: "fail" as const, detail: "does not resolve", errors: [e instanceof Error ? e.message : String(e)], warnings: [] };
    }
  });
}

/** The scenarios module: the design module's own `scenarios` export, else scenarios.js beside it */
async function scenariosModule(target: string, given: string | undefined): Promise<string | undefined> {
  if (given) return given;
  if (target.startsWith("craft:")) return target;
  const path = target.split("#")[0]!;
  const mod = (await import(pathToFileURL(resolve(path)).href)) as { scenarios?: unknown };
  if (mod.scenarios) return path;
  const beside = join(dirname(path), "scenarios.js");
  return existsSync(beside) ? beside : undefined;
}

export function replayScenario(base: Scenario, reference: ResolvedAssembly, snapshot: ResolvedAssembly): Scenario {
  if (!sameBuild(base.assembly, reference)) throw new Error("Cannot replay a scenario for a different build. Choose a matching scenario.");
  return { ...base, assembly: snapshot, placement: "strict" };
}

async function scenarioSteps(target: string, names: readonly string[], design: Assembly, o: ReleaseOptions, reportsDir: string, snapshot?: ResolvedAssembly): Promise<{ steps: ReleaseStep[]; reports: TestReport[]; files: string[] }> {
  const fail = (name: string, message: string): ReleaseStep => ({ kind: "scenario", name, status: "fail", detail: message, errors: [], warnings: [] });
  const path = await scenariosModule(target, o.scenarios);
  if (!path) return { steps: [fail("(none)", "no scenarios module: export `scenarios` from the module, put scenarios.js beside it, or pass --scenarios file.js")], reports: [], files: [] };
  const all = await loadScenarios(path);
  if (!names.length && !o.scenarios && target.startsWith("craft:")) names = Object.keys(all);
  if (!names.length && !o.scenarios && !target.includes("#")) {
    const mod = (await import(pathToFileURL(resolve(target)).href)) as { releaseScenarios?: readonly string[] };
    names = mod.releaseScenarios ?? [];
  }
  const reference = design.resolve();
  const candidates = selectScenarioNames(Object.keys(all), design.name, names).map((name) => ({ name, scenario: all[name]!() }));
  // Without names: only those that test this build (a named variant such as `#carvingStationChests` has its own)
  const chosen = names.length ? candidates : candidates.filter((c) => sameBuild(c.scenario.assembly, reference));
  if (!chosen.length) return { steps: [fail("(none)", `no scenario in ${displayPath(path)} tests this build: name one, or add one named "${design.name}" or "${design.name}-…"`)], reports: [], files: [] };

  const steps: ReleaseStep[] = [];
  const reports: TestReport[] = [];
  const files: string[] = [];
  const id = o.backend ?? "fabric";
  let backend;
  try {
    backend = makeBackend(id, 0, "", false);
  } catch (e) {
    return { steps: chosen.map((c) => fail(c.name, `backend ${id}: ${e instanceof Error ? e.message : String(e)}`)), reports: [], files: [] };
  }
  mkdirSync(reportsDir, { recursive: true });
  for (const { name, scenario: base } of chosen) {
    if (!sameBuild(base.assembly, reference)) {
      steps.push(fail(name, "This scenario tests a different build. Choose a matching scenario."));
      continue;
    }
    try {
      const source = snapshot ? replayScenario(base, reference, snapshot) : base;
      const scenario = o.ticks ? withTicks(source, o.ticks) : source;
      const outcome = await runScenario(backend, scenario);
      steps.push(scenarioStep({ ...outcome, scenario: name }));
      if (outcome.report) {
        reports.push(outcome.report);
        const file = resolve(reportsDir, reportFileName(name, backend.id));
        writeFileSync(file, JSON.stringify(outcome.report, null, 2));
        files.push(file);
      }
    } catch (e) {
      steps.push(fail(name, `${backend.id}: ${e instanceof Error ? e.message : String(e)}`));
    }
  }
  return { steps, reports, files };
}

/** A long confirmation run: n game ticks, no early stop */
export function withTicks(s: Scenario, ticks: number): Scenario {
  if (s.service && ticks !== s.durationTicks) throw new Error(`Keep the specified shifts for ${s.name}. Omit --ticks.`);
  if (!Number.isInteger(ticks) || ticks <= s.warmupTicks) throw new Error(`--ticks: a whole number above the warm-up of ${s.name} (${s.warmupTicks} ticks).`);
  const { converge: _converge, ...rest } = s;
  return { ...rest, durationTicks: ticks };
}

/** A path as the report prints it: relative to the working directory */
const displayPath = (file: string) => relative(process.cwd(), file).replace(/\\/g, "/");

export async function releaseCommand(target: string, names: readonly string[], o: ReleaseOptions): Promise<ReleaseReport> {
  if (o.settle && o.backend && o.backend !== "fabric") throw new Error("release --settle requires --backend fabric.");
  const design = await loadAssembly(target);
  const outDir = resolve(o.outDir);
  mkdirSync(outDir, { recursive: true });
  const look: ResolveOptions = { ...(o.palette ? { palette: o.palette } : {}), ...(o.decor ? { decor: true } : {}) };
  const published = design.resolve(look);
  const exportName = target.split("#")[1];
  const base = `${[design.name, ...(exportName ? [exportName] : [])].join("-").replace(/[^A-Za-z0-9_.-]+/g, "-")}${o.palette ? `-${o.palette}` : ""}${o.decor ? "-decor" : ""}`;

  // 1. Static checks
  const checks = staticChecks(design, o.decor);

  // 2. Schematic for the target client, read back
  const dataVersion = o.dataVersion ?? nativeDataVersion();
  const flow = analyzeFlow(published);
  const diags = [...runChecks(published, checkOptions(published)), ...flow.diagnostics];
  const schematic = join(outDir, `${base}.litematic`);
  let snapshot: ResolvedAssembly | undefined;
  let replay: ReleaseReport["replay"];
  let written = published;
  let saved = false;
  let exported: ReleaseStep;
  if (diags.some((d) => d.severity === "error")) {
    exported = { kind: "export", name: displayPath(schematic), status: "skip", detail: "not written: the checks of the published look found errors", errors: [], warnings: [] };
  } else {
    try {
      if (o.settle) written = await settled(published, target);
      const res = nucleationWriter.write(written, { format: "litematic", targetDataVersion: dataVersion, author: "redstack", description: schematicDescription(written) });
      writeFileSync(schematic, res.bytes);
      saved = true;
      const bytes = readFileSync(schematic);
      // Check against the original too: a block lost while settling must fail the release.
      if (o.settle) snapshot = readSnapshot(published, bytes);
      const read = snapshot ?? toAssembly(schematicComponent({ name: design.name, bytes, format: "litematic" }), design.name).resolve();
      exported = roundTripStep(displayPath(schematic), dataVersion, schematicSummary(written), schematicSummary(read), res.losses);
      if (snapshot && exported.status === "pass") replay = { placement: "strict", sha256: createHash("sha256").update(bytes).digest("hex") };
    } catch (e) {
      exported = { kind: "export", name: displayPath(schematic), status: "fail", detail: "export or read-back failed", errors: [e instanceof Error ? e.message : String(e)], warnings: [] };
    }
  }

  // 3. Never claim replay evidence from a fallback to the source build.
  const games = o.settle && !replay
    ? { steps: [], reports: [], files: [] }
    : await scenarioSteps(target, names, design, o, join(outDir, "reports"), snapshot);

  // 4. Viewer of the published look, with the first game result
  const report = games.reports[0];
  const viewerFile = join(outDir, `${base}.html`);
  const view = snapshot ?? written;
  const model = toVizModel(view, flow, [...diags, ...(report ? reportDiagnostics(report) : [])], { registry, buildSource: published, ...(report ? { test: testSummary(report) } : {}) });
  writeFileSync(viewerFile, viewer(view, model, o.with3d));
  writeFileSync(join(outDir, `${base}.viz.json`), JSON.stringify(model, null, 2));
  const rendered: ReleaseStep = { kind: "render", name: displayPath(viewerFile), status: "pass", detail: report ? `viewer with ${report.scenario} (${report.backend})` : "viewer, no test result", errors: [], warnings: [] };

  const steps = [...checks, exported, ...games.steps, rendered];
  const { process: _process, ...figures } = buildFigures(published, flow);
  const reportFile = join(outDir, "release.json");
  const result: ReleaseReport = {
    schemaVersion: 1,
    target,
    design: design.name,
    look: { ...(o.palette ? { palette: o.palette } : {}), decor: o.decor },
    backend: o.backend ?? "fabric",
    dataVersion,
    ...(replay ? { replay } : {}),
    status: releaseStatus(steps),
    steps,
    figures: { ...figures, measuredPerHour: Object.fromEntries(games.reports.map((r) => [r.scenario, Object.fromEntries(Object.entries(r.summary).filter(([item]) => item !== "*").map(([item, s]) => [item, s.mean]))])) },
    files: { report: reportFile, ...(saved ? { schematic } : {}), viewer: viewerFile, testReports: games.files },
  };
  writeFileSync(reportFile, JSON.stringify(result, null, 2));
  console.log(o.json ? JSON.stringify(result, null, 2) : formatRelease(result));
  return result;
}
