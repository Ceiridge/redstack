import { readFileSync } from "node:fs";
import { type RunResult, type TestReport, worseThan } from "@redstack/testing";

/** Weight the server time by ticks. A run without timing cannot count as a free run. */
export function reportMetrics(report: TestReport) {
  const { runs } = report;
  const ticks = runs.reduce((n, r) => n + r.ticks, 0);
  const msPerTick = ticks > 0 && runs.every((r) => Number.isFinite(r.msPerTick))
    ? runs.reduce((n, r) => n + r.ticks * r.msPerTick!, 0) / ticks
    : null;
  let items = 0;
  for (const run of runs) {
    for (const event of run.events) {
      if (event.type !== "ground-items") continue;
      const count = event.data?.["items"];
      items += typeof count === "number" ? count : NaN;
    }
  }
  return {
    runs: runs.length, ticks, msPerTick,
    groundItemsPerRun: runs.length && Number.isFinite(items) ? items / runs.length : null,
  };
}

function headline(r: TestReport) {
  return {
    scenario: r.scenario, backend: r.backend, startedAt: r.startedAt, passed: r.passed && !!r.expectations.length, measuredOnly: !r.expectations.length,
    failures: r.expectations.filter((e) => !e.passed).map((e) => e.message),
    ...reportMetrics(r),
  };
}

function delta(before: number | null, after: number | null) {
  return before === null || after === null ? null : after - before;
}

export function compareReports(before: TestReport, after: TestReport, tolerance?: number) {
  const a = headline(before);
  const b = headline(after);
  const items = new Set([...Object.keys(before.summary), ...Object.keys(after.summary)]);
  items.delete("*");
  const rates = [...items].sort().map((item) => {
    const from = before.summary[item] ?? null;
    const to = after.summary[item] ?? null;
    const change = delta(from?.mean ?? null, to?.mean ?? null);
    return {
      item, before: from, after: to, deltaPerHour: change,
      percent: change !== null && from?.mean ? 100 * change / Math.abs(from.mean) : null,
    };
  });
  if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance < 0 || tolerance >= 1)) {
    throw new Error("--tolerance: use a fraction from 0 to less than 1, for example 0.02.");
  }
  const regression = tolerance === undefined ? undefined
    : !a.passed ? "The baseline failed or has no checks. Choose a passing report."
    : !b.passed ? "The candidate failed or has no checks."
    : worseThan(before, after, tolerance) ?? null;
  return {
    schemaVersion: 1, before: a, after: b, rates,
    deltaMsPerTick: delta(a.msPerTick, b.msPerTick),
    deltaGroundItemsPerRun: delta(a.groundItemsPerRun, b.groundItemsPerRun),
    tolerance, regression,
  };
}

function formatComparison(c: ReturnType<typeof compareReports>): string {
  const number = (x: number | null) => x === null ? "n/a" : String(Number(x.toPrecision(6)));
  const signed = (x: number | null) => (x !== null && x > 0 ? "+" : "") + number(x);
  const rate = (s: TestReport["summary"][string] | null, runs: number) =>
    s ? number(s.mean) + (runs > 1 ? ` ± ${number(s.stdev)}` : "") : "n/a";
  const lines = [c.before, c.after].flatMap((r, i) => [
    `${i ? "After" : "Before"}: ${r.measuredOnly ? "MEASURED" : r.passed ? "PASS" : "FAIL"} ${r.scenario} (${r.backend}, ${r.runs} run${r.runs === 1 ? "" : "s"}, ${r.ticks} ticks)`,
    ...r.failures.map((m) => `  ${m}`),
  ]);
  for (const r of c.rates) {
    const percent = r.percent === null ? "" : `, ${signed(r.percent)}%`;
    lines.push(`${r.item}/h: ${rate(r.before, c.before.runs)} → ${rate(r.after, c.after.runs)} (${signed(r.deltaPerHour)}${percent})`);
  }
  lines.push(`ms/tick: ${number(c.before.msPerTick)} → ${number(c.after.msPerTick)} (${signed(c.deltaMsPerTick)})`);
  lines.push(`Ground items/run: ${number(c.before.groundItemsPerRun)} → ${number(c.after.groundItemsPerRun)} (${signed(c.deltaGroundItemsPerRun)})`);
  if (c.tolerance !== undefined) lines.push(c.regression ? `FAIL: ${c.regression}` : `PASS: rates within tolerance (${c.tolerance}).`);
  return lines.join("\n");
}

/** Check the fields that the comparison reads. A release manifest or bench report is not a scenario report. */
export function readReport(file: string): TestReport {
  const r = JSON.parse(readFileSync(file, "utf8")) as TestReport;
  const validRun = (run: RunResult) => Number.isFinite(run?.ticks) && run.ticks >= 0
    && Array.isArray(run.events) && run.events.every((e) => typeof e?.type === "string")
    && (run.msPerTick === undefined || (Number.isFinite(run.msPerTick) && run.msPerTick >= 0));
  if (r?.schemaVersion !== 1 || typeof r.scenario !== "string" || typeof r.backend !== "string" || typeof r.passed !== "boolean"
    || !Array.isArray(r.runs) || !r.runs.length || !r.runs.every(validRun)
    || !Array.isArray(r.expectations) || r.expectations.some((e) => typeof e?.passed !== "boolean" || typeof e.message !== "string")
    || !r.summary || typeof r.summary !== "object" || Array.isArray(r.summary)
    || Object.values(r.summary).some((s) => !Number.isFinite(s?.mean) || !Number.isFinite(s.stdev))) {
    throw new Error(`${file}: expected a version 1 scenario report from redstack test (*.report.json).`);
  }
  return r;
}

export function compareReportsCommand(files: readonly string[], opts: { json?: boolean; tolerance?: string }): boolean {
  if (files.length !== 2) throw new Error("Usage: redstack compare-reports before.report.json after.report.json [--tolerance 0.02] [--json]");
  const result = compareReports(readReport(files[0]!), readReport(files[1]!), opts.tolerance === undefined ? undefined : Number(opts.tolerance));
  console.log(opts.json ? JSON.stringify(result, null, 2) : formatComparison(result));
  return !result.regression;
}
