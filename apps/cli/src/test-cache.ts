import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type Scenario, type TestReport, evaluateExpectations, steadyFrom, summarize } from "@redstack/testing";
import { readReport } from "./compare-reports-command.js";
import { scenarioKey, sha256 } from "./test-cache-key.js";

/** Recheck the recorded observations, including the flow model, before accepting a pass. */
export function verifiedPass(s: Scenario, backend: string, r: TestReport): boolean {
  return r.schemaVersion === 1 && r.scenario === s.name && r.backend === backend && r.passed === true
    && Number.isFinite(Date.parse(r.startedAt)) && r.runs.length > 0 && r.runs.length === s.repeats
    && r.runs.every((run, i) => run.run === i && run.ticks > 0 && run.samples[0]?.tick === 0
      && run.samples.at(-1)?.tick === run.ticks && Number.isFinite(run.wallClockMs)
      && (run.ticks >= s.durationTicks || (s.converge && steadyFrom(run.samples, s.warmupTicks, s.converge) !== undefined)))
    && r.expectations.length === s.expectations.length && r.expectations.every(e => e.passed === true)
    && isDeepStrictEqual(r.summary, summarize(r.runs))
    && isDeepStrictEqual(r.expectations, evaluateExpectations(s, r.runs));
}

/** One receipt per report. A fresh run (even without --reuse) replaces the report, so an
 * older pass cannot mask a later failure. Never infer a cache hit from a report alone. */
export function testCache(file: string, scenario: Scenario, backend: string, fingerprint: () => string) {
  const key = scenarioKey(scenario);
  if (!key) {
    console.error(`BYPASS ${scenario.name}: measurement, recovery or inputs that cannot be fingerprinted. Running fresh.`);
    return undefined;
  }
  const receipt = join(dirname(file), ".test-cache", `${basename(file)}.sha256`);
  const runtime = fingerprint();
  const digest = (r: TestReport) => sha256(JSON.stringify([runtime, key, r]));
  return {
    read(): TestReport | undefined {
      try {
        const expected = readFileSync(receipt, "utf8");
        const report = readReport(file);
        if (expected === digest(report) && verifiedPass(scenario, backend, report)) return report;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") console.error(`Ignoring invalid test cache for ${scenario.name}: ${String(e)}`);
      }
      return undefined;
    },
    record(report: TestReport): void {
      if (!verifiedPass(scenario, backend, report)) return;
      mkdirSync(dirname(receipt), { recursive: true });
      writeFileSync(receipt, digest(report));
    },
  };
}
