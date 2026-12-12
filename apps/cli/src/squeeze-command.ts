/**
 * `redstack squeeze <scenarios.js> <name> [name...] [--fixed id,id] [--static] [--tolerance x]` – moves whole parts
 * towards the middle while the checks accept it, then confirms the smallest box in the game (see @redstack/testing
 * squeeze). The first scenario builds the design; every named scenario must pass with the same output. The factories
 * must pass their argument on to `resolve()`. Writes out/reports/<name>.squeeze.json and prints the source changes,
 * or what pins each face of the box.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type DesignVariant, type ResolveOptions, boxSize, squeezeBox } from "@redstack/core";
import { type Scenario, type SqueezeResult, squeeze } from "@redstack/testing";
import { formatReport, loadScenarios, makeBackend } from "./test-command.js";

/** The report: parts and what pins them, the steps, who holds each face, the result as source changes */
export function formatSqueeze(name: string, r: SqueezeResult, box: string): string {
  const p = r.plan;
  const lines = [`${name}: box ${box} = ${p.before.volume} cells, ${p.before.blocks} blocks`, "Parts:"];
  const pin = new Map(p.units.parts.map((x) => [x.id, x.pin ?? "movable"]));
  for (const x of p.units.parts) lines.push(`  ${x.id} (${x.how})${x.unit !== undefined ? ` [unit ${x.unit + 1}]` : ""}: ${x.why}`);
  lines.push(`Movable units: ${p.units.units.length}${p.units.searched ? "; the layout search places some parts, so smaller layout boxes are tried too" : ""}`);
  if (p.steps.length) {
    lines.push("Steps the checks accept:");
    for (const s of p.steps) lines.push(`  ${s.change}: box ${s.volume}, ${s.faceCells} cells on its faces, ${s.blocks} blocks`);
  }
  lines.push("Who holds each face at the end:");
  const reason = (part: string) => pin.get(part.replace(/^kept clear by /, "")) ?? "router";
  for (const f of p.faces) {
    lines.push(`  ${f.face} = ${f.at}: ${Object.entries(f.parts).map(([part, n]) => `${part} ${n} (${reason(part)})`).join("; ")}`);
  }
  if (p.refused.length) {
    lines.push("Refused in the last round:");
    for (const x of p.refused) lines.push(`  ${x.change}: ${x.why}`);
  }
  for (const t of r.trials) lines.push(`Game test, box ${t.step.volume}: ${t.passed ? "passed" : `failed – ${t.why}`}`);
  if (r.chosen) {
    lines.push(`Result: box ${p.before.volume} → ${r.chosen.step.volume} cells, ${p.before.blocks} → ${r.chosen.step.blocks} blocks. Change the design source:`);
    for (const e of r.chosen.edits) lines.push(`  ${e}`);
  } else if (!p.checkpoints.length) lines.push("Result: no smaller box passes the checks; the design stays as it is.");
  else if (!r.trials.length) lines.push(`Result (static only): the checks accept a box of ${p.checkpoints.at(-1)!.volume} cells; run without --static to test it.`);
  else lines.push("Result: no smaller box passed the game test; the design stays as it is.");
  return lines.join("\n");
}

export async function squeezeCommand(
  modulePath: string,
  names: readonly string[],
  opts: { outDir: string; backend?: string; tolerance?: number; fixed?: readonly string[]; staticOnly: boolean },
): Promise<boolean> {
  const all = await loadScenarios(modulePath);
  if (!names.length) throw new Error(`Name a scenario. Available: ${Object.keys(all).join(", ")}`);
  const makers = names.map((n) => {
    const make = all[n] as ((v?: ResolveOptions) => Scenario) | undefined;
    if (!make) throw new Error(`Unknown scenario "${n}". Available: ${Object.keys(all).join(", ")}`);
    return (v: DesignVariant) => make(v);
  });
  const backend = opts.staticOnly ? undefined : makeBackend(opts.backend ?? "fabric", 0, "", true);
  const result = await squeeze(backend, makers, {
    ...(opts.tolerance !== undefined ? { tolerance: opts.tolerance } : {}),
    ...(opts.fixed?.length ? { fixed: opts.fixed } : {}),
    staticOnly: opts.staticOnly,
    log: (m) => console.error(m),
  });
  mkdirSync(opts.outDir, { recursive: true });
  writeFileSync(resolve(opts.outDir, `${names[0]}.squeeze.json`), JSON.stringify(result, null, 2));
  console.log(formatSqueeze(names[0]!, result, boxSize(squeezeBox(makers[0]!({}).assembly))));
  for (const t of result.trials) for (const rep of t.reports) console.log(formatReport(rep));
  return opts.staticOnly || result.trials.length === 0 || result.chosen !== undefined;
}
