import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatDiagnostic } from "@redstack/core";
import { type RepairChange, type RepairResult, type Scenario, repair } from "@redstack/testing";
import { checkOptions } from "./assembly-io.js";
import { loadScenarios, makeBackend } from "./test-command.js";

function describe(change: RepairChange): string {
  if (change.type === "layout") return `use layout "${change.name}"`;
  return `${change.instanceId} hopper at (${change.at.join()}): ${change.from} → ${change.to} ` +
    `(local .outputTo("${change.localDirection}"), target ${change.target.join()})`;
}

function formatRepair(r: RepairResult): string {
  const lines = [`${r.baseline.scenario} (${r.baseline.backend}): baseline ${r.baseline.passed ? "passed" : "failed"}`];
  for (const d of r.diagnosis) lines.push(formatDiagnostic(d));
  for (const { stage, report } of r.probes) {
    lines.push(`Probe ${stage} (${report.scenario}): ${report.passed ? "passed" : "failed"}`);
    for (const x of report.expectations) if (!x.passed) lines.push(`  ${x.message}`);
  }
  for (const t of r.trials) {
    if (t.reason) lines.push(`Rejected: ${describe(t.change)}. ${t.reason}`);
    else if (t.confirmation) {
      for (const [item, after] of Object.entries(t.confirmation.summary)) {
        const before = r.baseline.summary[item];
        if (item !== "*" && before) lines.push(`${item}: ${before.mean.toFixed(1)} → ${after.mean.toFixed(1)}/h in the full retest.`);
      }
    }
  }
  if (r.accepted) lines.push(`Accepted after trial and full retest: ${describe(r.accepted)}.`);
  else lines.push(r.status === "passed" ? "No repair needed." : "No verified repair found.");
  return lines.join("\n");
}

/** repair <module> <failing> [alternative...] [--probe stage=name,...] */
export async function repairCommand(modulePath: string, names: readonly string[], opts: {
  backend?: string; probe?: string; limit?: string; out?: string; json?: boolean;
}): Promise<boolean> {
  const [name, ...variants] = names;
  if (!name) throw new Error("Specify a failing scenario and optional layout alternatives.");
  const file = opts.out && resolve(opts.out, "repair.json");
  if (file && existsSync(file)) throw new Error(`${file} already exists. Use -o with a new directory.`);
  const factories = await loadScenarios(modulePath);
  const lookup = (key: string) => {
    if (!Object.hasOwn(factories, key)) throw new Error(`Unknown scenario "${key}". Available: ${Object.keys(factories).join(", ")}.`);
    return factories[key]!;
  };
  const base = lookup(name)();
  const probes = new Map<string, () => Scenario>();
  for (const pair of opts.probe?.split(",") ?? []) {
    const [stage, probe, extra] = pair.split("=");
    if (!stage || !probe || extra !== undefined || probes.has(stage)) throw new Error("Use --probe stage=scenario,... with distinct stages.");
    if (!base.assembly.instances.has(stage) && !Object.hasOwn(base.measure.groups ?? {}, stage)) {
      throw new Error(`Unknown probe stage "${stage}". Use a measurement group or an instance path.`);
    }
    probes.set(stage, lookup(probe));
  }
  const alternatives = Object.fromEntries(variants.map(v => [v, lookup(v)]));
  const result = await repair(makeBackend(opts.backend ?? "mc-tick"), base, {
    probes: Object.fromEntries(probes), alternatives, checks: checkOptions(base.assembly),
    limit: opts.limit === undefined ? undefined : Number(opts.limit),
  });
  const json = JSON.stringify(result, null, 2);
  if (opts.out && file) {
    mkdirSync(opts.out, { recursive: true });
    writeFileSync(file, json, { flag: "wx" });
  }
  console.log(opts.json ? json : formatRepair(result));
  return result.status !== "unresolved";
}
