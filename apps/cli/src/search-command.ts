/** Search a finite set of scenario factories. Check the same resolved build that the backend will run. */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Diagnostic, type RateBasis, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import type { Scenario, TestBackend, TestReport } from "@redstack/testing";
import { checkOptions } from "./assembly-io.js";
import { buildFigures } from "./compare-command.js";
import { reportMetrics } from "./compare-reports-command.js";
import { loadScenarios, makeBackend, reportFileName, runScenario } from "./test-command.js";

interface SearchOptions {
  item: string;
  minRate?: number;
  maxFootprint?: number;
  maxBlocks?: number;
  maxFrames?: number;
  maxMspt?: number;
  limit?: number;
  rank?: string;
}

interface Candidate {
  name: string;
  box: readonly [number, number, number];
  footprint: number;
  blocks: number;
  frames: number;
  hoppers: number;
  modelPerHour: number | null;
  modelSource: "flow" | "datasheet" | null;
  bases: RateBasis[];
  diagnostics: Diagnostic[];
  measurement?: ReturnType<typeof reportMetrics> & {
    perHour: number | null;
    stdev: number | null;
    passed: boolean;
    report: string;
  };
}

function screen(name: string, { assembly }: Scenario, item: string): Candidate {
  if (!assembly.blocks.size) throw new Error("The scenario has no blocks.");
  const flow = analyzeFlow(assembly);
  const { box, blocks, outputs } = buildFigures(assembly, flow);
  // A transport test delivers the supply item unchanged. It counts here even though compare excludes it from profit.
  const stored = flow.storedPerHour[item];
  const modelPerHour = stored ?? outputs[item] ?? null;
  const modelSource = stored !== undefined ? "flow" : modelPerHour !== null ? "datasheet" : null;
  const bases = modelSource === "datasheet"
    ? [...assembly.instances.values()].filter((i) => !i.parent).flatMap((i) => i.template.datasheet ?? [])
      .filter((d) => d.kind === "delivers" && d.item === item).map((d) => d.basis)
    : flow.bases;
  return {
    name, box, blocks, frames: assembly.frames?.length ?? 0,
    hoppers: [...assembly.blocks.values()].filter(b => b.block.id === "minecraft:hopper").length,
    footprint: box[0] * box[2], modelPerHour, modelSource, bases: [...new Set(bases)],
    diagnostics: [...runChecks(assembly, checkOptions(assembly)), ...flow.diagnostics],
  };
}

function order(rank: string) {
  const rate = (r: Candidate) => r.measurement?.perHour ?? r.modelPerHour ?? 0;
  const cost = (r: Candidate) => r.measurement?.msPerTick ?? Number.MAX_VALUE;
  const efficiency = (r: Candidate) => rate(r) / (r.measurement ? cost(r) : r.footprint);
  return (a: Candidate, b: Candidate) => {
    const faster = rate(b) - rate(a);
    const smaller = a.footprint - b.footprint;
    const cheaper = cost(a) - cost(b);
    const first = rank === "footprint" ? smaller : rank === "mspt" ? cheaper
      : rank === "efficiency" ? efficiency(b) - efficiency(a) : faster;
    return first || faster || smaller || cheaper || a.blocks - b.blocks || a.name.localeCompare(b.name);
  };
}

type Exclusion = { name: string; status: "invalid" | "filtered" | "limited" | "skipped" | "failed"; reason: string } & Partial<Candidate>;

export async function searchVariants(
  factories: Record<string, () => Scenario>,
  opts: SearchOptions,
  backend?: TestBackend,
  save?: (file: string, report: TestReport) => void,
) {
  const { item, minRate, maxFootprint, maxBlocks, maxFrames, maxMspt, limit, rank = "rate" } = opts;
  if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(item)) throw new Error("Specify a single output item with --item minecraft:cobblestone.");
  if (minRate !== undefined && (!Number.isFinite(minRate) || minRate < 0)) throw new Error("--min-rate: use a non-negative hourly rate.");
  for (const [option, value] of [["--max-footprint", maxFootprint], ["--max-blocks", maxBlocks], ["--limit", limit]] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) throw new Error(`${option}: use a positive integer.`);
  }
  if (maxFrames !== undefined && (!Number.isSafeInteger(maxFrames) || maxFrames < 0)) throw new Error("--max-frames: use a nonnegative integer.");
  if (maxMspt !== undefined && (!Number.isFinite(maxMspt) || maxMspt <= 0)) throw new Error("--max-mspt: use a positive number.");
  if (!["rate", "footprint", "mspt", "efficiency"].includes(rank)) throw new Error("--rank: choose rate, footprint, mspt or efficiency.");
  const timed = rank === "mspt" || rank === "efficiency" || maxMspt !== undefined;
  if (timed && !backend) throw new Error("Server timing needs --backend for this search.");

  const shortlist: { row: Candidate; scenario: Scenario }[] = [];
  const excluded: Exclusion[] = [];
  const qualifies = (rate: number) => Number.isFinite(rate) && rate > 0 && rate >= (minRate ?? 0);
  const allowUnknown = backend !== undefined && minRate === undefined;
  for (const [name, make] of Object.entries(factories)) {
    try {
      const scenario = make();
      const row = screen(name, scenario, item);
      const errors = row.diagnostics.filter((d) => d.severity === "error");
      if (errors.length) {
        excluded.push({ ...row, status: "invalid", reason: errors.map((d) => `${d.code}: ${d.message}`).join("; ") });
      } else if (maxFootprint !== undefined && row.footprint > maxFootprint) {
        excluded.push({ ...row, status: "filtered", reason: `footprint ${row.footprint} exceeds ${maxFootprint}` });
      } else if (maxBlocks !== undefined && row.blocks > maxBlocks) {
        excluded.push({ ...row, status: "filtered", reason: `${row.blocks} blocks exceed ${maxBlocks}` });
      } else if (maxFrames !== undefined && row.frames > maxFrames) {
        excluded.push({ ...row, status: "filtered", reason: `${row.frames} frames exceed ${maxFrames}` });
      } else if (row.modelPerHour === null ? !allowUnknown : !qualifies(row.modelPerHour)) {
        excluded.push({ ...row, status: "filtered", reason: `no qualifying model rate for ${item} (${row.modelPerHour ?? "unknown"}/h)` });
      } else if (backend && scenario.measure.items && !scenario.measure.items.includes(item)) {
        excluded.push({ ...row, status: "filtered", reason: `scenario does not measure ${item}` });
      } else {
        shortlist.push({ row, scenario });
      }
    } catch (e) {
      excluded.push({ name, status: "invalid", reason: e instanceof Error ? e.message : String(e) });
    }
  }

  const ranked: Candidate[] = [];
  const compare = order(rank);
  let trials = 0;
  for (const { row, scenario } of shortlist.sort((a, b) => compare(a.row, b.row))) {
    if (limit !== undefined && trials >= limit) {
      excluded.push({ ...row, status: "limited", reason: `outside --limit ${limit}` });
      continue;
    }
    if (backend) {
      const outcome = await runScenario(backend, scenario);
      if (!outcome.report) {
        excluded.push({ ...row, status: "skipped", reason: outcome.why.join("; ") });
        continue;
      }
      trials++;
      const r = outcome.report;
      const file = reportFileName(row.name, backend.id);
      save?.(file, r);
      const rate = r.summary[item];
      row.measurement = { ...reportMetrics(r), perHour: rate?.mean ?? null, stdev: rate?.stdev ?? null, passed: r.passed, report: file };
      if (!r.passed || !r.expectations.length) {
        excluded.push({ ...row, status: "failed", reason: r.expectations.filter((e) => !e.passed).map((e) => e.message).join("; ") || "test failed" });
        continue;
      }
      if (!rate || !qualifies(rate.mean)) {
        excluded.push({ ...row, status: "filtered", reason: `no qualifying measurement for ${item} (${rate?.mean ?? "unknown"}/h)` });
        continue;
      }
      const mspt = row.measurement.msPerTick;
      if (timed && (mspt === null || !Number.isFinite(mspt) || mspt <= 0)) {
        excluded.push({ ...row, status: "filtered", reason: "missing server timing" });
        continue;
      }
      if (maxMspt !== undefined && mspt !== null && mspt > maxMspt) {
        excluded.push({ ...row, status: "filtered", reason: `${mspt} ms/tick exceeds ${maxMspt}` });
        continue;
      }
    } else trials++;
    ranked.push(row);
  }
  ranked.sort(compare);
  const rate = (r: Candidate) => r.measurement?.perHour ?? r.modelPerHour!;
  const timing = ranked.length > 0 && ranked.every(r => (r.measurement?.msPerTick ?? 0) > 0);
  const cost = (r: Candidate) => timing ? r.measurement!.msPerTick! : 0;
  const frontier = ranked.filter(a => !ranked.some(b =>
    rate(b) >= rate(a) && b.footprint <= a.footprint && b.blocks <= a.blocks && cost(b) <= cost(a) &&
    (rate(b) > rate(a) || b.footprint < a.footprint || b.blocks < a.blocks || cost(b) < cost(a)))).map(r => r.name);
  return { schemaVersion: 1, item, rank, minRate, maxFootprint, maxBlocks, maxFrames, maxMspt, limit,
    backend: backend?.id ?? null, ranked, excluded, frontier, timing };
}

function formatSearch(r: Awaited<ReturnType<typeof searchVariants>>): string {
  const number = (v: number | null) => v === null ? "n/a" : String(Number(v.toPrecision(6)));
  const lines = [`${r.item} (${r.backend ?? "static"}, ranked by ${r.rank})`];
  for (const [i, row] of r.ranked.entries()) {
    const m = row.measurement;
    const rate = m ? `measured ${number(m.perHour)}${m.runs > 1 ? ` ± ${number(m.stdev)}` : ""}/h, ${number(m.msPerTick)} ms/tick; ` : "";
    const model = row.modelSource ? `${row.modelSource} ${number(row.modelPerHour)}/h (${row.bases.join(", ")})` : "no model rate";
    lines.push(`${i + 1}. ${row.name}: ${rate}${model}; footprint ${row.footprint}, box ${row.box.join("×")}, ${row.blocks} blocks, ${row.hoppers} hoppers, ${row.frames} frames${r.frontier.includes(row.name) ? " [Pareto]" : ""}`);
  }
  for (const row of r.excluded) lines.push(`${row.status} ${row.name}: ${row.reason}`);
  if (!r.ranked.length) lines.push("No variant qualified.");
  return lines.join("\n");
}

export async function searchCommand(modulePath: string, names: readonly string[], opts: {
  item?: string; "min-rate"?: string; "max-footprint"?: string; limit?: string; rank?: string;
  "max-blocks"?: string; "max-frames"?: string; "max-mspt"?: string;
  backend?: string; static?: boolean; all?: boolean; out?: string; json?: boolean;
}): Promise<boolean> {
  if (opts.static && opts.backend) throw new Error("Choose --static or --backend, not both.");
  const all = await loadScenarios(modulePath);
  if (opts.all && names.length) throw new Error("Choose scenario names or --all.");
  const selected = opts.all ? Object.keys(all) : names;
  if (!selected.length) throw new Error("Name the variants or use --all to search the whole scenarios module.");
  for (const key of selected) {
    if (!Object.hasOwn(all, key)) throw new Error(`Unknown scenario "${key}". Available: ${Object.keys(all).join(", ")}`);
    if (!/^[\w.-]+$/.test(key)) throw new Error(`Use a file-safe scenario key instead of "${key}".`);
  }
  const dir = opts.out ?? "out/search";
  const save = (file: string, data: unknown) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, file), JSON.stringify(data, null, 2));
  };
  const result = await searchVariants(Object.fromEntries(selected.map((key) => [key, all[key]!])), {
    item: opts.item?.includes(":") ? opts.item : opts.item ? `minecraft:${opts.item}` : "",
    minRate: opts["min-rate"] === undefined ? undefined : Number(opts["min-rate"]),
    maxFootprint: opts["max-footprint"] === undefined ? undefined : Number(opts["max-footprint"]),
    maxBlocks: opts["max-blocks"] === undefined ? undefined : Number(opts["max-blocks"]),
    maxFrames: opts["max-frames"] === undefined ? undefined : Number(opts["max-frames"]),
    maxMspt: opts["max-mspt"] === undefined ? undefined : Number(opts["max-mspt"]),
    limit: opts.limit === undefined ? undefined : Number(opts.limit),
    rank: opts.rank,
  }, opts.backend ? makeBackend(opts.backend) : undefined, save);
  save("search.json", result);
  console.log(opts.json ? JSON.stringify(result, null, 2) : formatSearch(result));
  return result.ranked.length > 0;
}
