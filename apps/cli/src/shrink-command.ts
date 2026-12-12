/**
 * `redstack shrink <scenarios.js> <name> [--ticks n] [--tolerance x] [--all]` – removes blocks one at a time and
 * keeps each removal while the scenario still passes with the same output (see @redstack/testing shrink). Writes
 * out/reports/<name>.shrink.json and prints the blocks the design does not need.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Scenario, shrink } from "@redstack/testing";
import { formatReport, makeBackend } from "./test-command.js";

export async function shrinkCommand(
  modulePath: string,
  name: string | undefined,
  opts: { outDir: string; backend?: string; ticks?: number; tolerance?: number; all: boolean },
): Promise<boolean> {
  const mod = (await import(pathToFileURL(resolve(modulePath)).href)) as { scenarios?: Record<string, () => Scenario> };
  const make = name ? mod.scenarios?.[name] : undefined;
  if (!make) throw new Error(`Unknown scenario "${name ?? ""}". Available: ${Object.keys(mod.scenarios ?? {}).join(", ")}`);
  const backend = makeBackend(opts.backend ?? "fabric", 0, "", true);
  const scenario = make();
  const result = await shrink(backend, scenario, {
    all: opts.all,
    ...(opts.ticks ? { trialTicks: opts.ticks } : {}),
    ...(opts.tolerance !== undefined ? { tolerance: opts.tolerance } : {}),
    log: (m) => console.error(m),
  });
  mkdirSync(opts.outDir, { recursive: true });
  writeFileSync(resolve(opts.outDir, `${scenario.name}.shrink.json`), JSON.stringify(result, null, 2));
  const at = (p: readonly number[]) => `(${p.join(",")})`;
  console.log(`${scenario.name}: ${result.blocksBefore} → ${result.blocksAfter} blocks (${result.removed.length} not needed, ${result.kept.length} needed, ${result.essential.length} essential by design)`);
  for (const r of result.removed) console.log(`  not needed: ${r.id.replace("minecraft:", "")} at ${at(r.pos)} (${r.instanceId})`);
  for (const e of result.essential) console.log(`  essential:  ${at(e.pos)} – ${e.reason}`);
  console.log("Confirmation on the shrunk design:");
  console.log(formatReport(result.confirmation));
  return result.confirmation.passed;
}
