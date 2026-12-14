import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { defaultBinary } from "@redstack/backend-mctick";
import { B, assembly, component } from "@redstack/core";
import { type RunResult, type TestBackend, type TestReport, scenario, summarize, variantGrid } from "@redstack/testing";
import { toHtml, toVizModel } from "@redstack/viz";
import { testSummary } from "./assembly-io.js";
import { compareReports, readReport } from "./compare-reports-command.js";
import { searchVariants } from "./search-command.js";

const item = "minecraft:stone";
const feed = component({ name: "Feed" }, (c) => {
  const chest = c.block(B.chest());
  c.output("out", chest.down, { item, external: true, rate: { perHour: 1000, basis: "estimate" } });
});
const line = component({ name: "Line", params: { capacity: 100 } }, (c, { capacity }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.input("in", h);
  c.output("out", h.neighbor("forward"));
  c.passes("in", "out", capacity, "estimate");
});
const store = component({ name: "Store" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 100, "estimate");
});
const variant = (name: string, capacity: number, width = 1) => () => scenario(assembly(name, (c) => {
  c.add(feed).at([0, 1, 0]).to(line({ capacity })).to(store);
  if (width > 1) c.keepClear([width - 1, 3, 0]);
}).resolve(), { durationTicks: 100 });

function run(measuredPerHour: Record<string, number>, msPerTick?: number, ticks = 100): RunResult {
  return { run: 1, ticks, measuredPerHour, msPerTick, samples: [], events: [], wallClockMs: 2000 };
}

function report(runs: RunResult[], passed = true): TestReport {
  return {
    schemaVersion: 1, scenario: "test", backend: "fake", startedAt: "2026-01-01T00:00:00Z",
    runs, summary: summarize(runs), passed,
    expectations: [{ expectation: { type: "no-stuck-hoppers" }, passed, message: passed ? "ok" : "backed up" }],
  };
}

function backend(results: Record<string, TestReport>, calls: string[] = []): TestBackend {
  return {
    id: "fake", capabilities: new Set(["items", "block-updates"]),
    unsupported: (s) => s.name === "unsupported" ? ["cannot simulate"] : [],
    async run(s) {
      calls.push(s.name);
      const result = results[s.name];
      assert.ok(result, `unexpected backend call: ${s.name}`);
      return result;
    },
  };
}

describe("variant search", () => {
  it("screens a parameter grid before building and ranks passing output per measured server cost", async () => {
    let built = 0;
    const grid = variantGrid("test", { style: ["single", "double"], speed: [1, 2, 3] }, p => {
      built++;
      return variant("test", 100 * p.speed, p.style === "single" ? 1 : 2)();
    }, p => p.style === "single" || p.speed === 3);
    assert.equal(built, 0);
    const result = await searchVariants(grid, { item, maxFrames: 0, maxBlocks: 3, maxMspt: 2, rank: "efficiency" }, backend({
      "test-style-single-speed-1": report([run({ [item]: 100 }, 0.1)]),
      "test-style-single-speed-2": report([run({ [item]: 200 }, 1)]),
      "test-style-single-speed-3": report([run({ [item]: 300 }, 3)]),
      "test-style-double-speed-3": report([run({ [item]: 195 }, 1.1)]),
    }));
    assert.equal(built, 4);
    assert.equal(result.ranked[0]?.name, "test-style-single-speed-1");
    assert.deepEqual(result.frontier, ["test-style-single-speed-1", "test-style-single-speed-2"]);
    assert.match(result.excluded[0]!.reason, /ms\/tick/);
    assert.throws(() => variantGrid("test", { n: [1, 1] }, variant("test", 1)), /Duplicate/);
  });
  it("waits for the local simulator and writes a reusable report before the CLI exits", { skip: !existsSync(defaultBinary()) }, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "redstack-search-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const cli = fileURLToPath(new URL("./main.js", import.meta.url));
    const scenarios = fileURLToPath(new URL("../../../examples/dist/scenarios.js", import.meta.url));
    const stdout = execFileSync(process.execPath, [
      cli, "search", scenarios, "hopper-line-throughput", "--item", "cobblestone", "--backend", "mc-tick", "--json", "-o", dir,
    ], { encoding: "utf8", timeout: 30_000, stdio: "pipe" });
    const result = JSON.parse(stdout) as Awaited<ReturnType<typeof searchVariants>>;
    const m = result.ranked[0]?.measurement;
    assert.ok(m);
    assert.equal(m.perHour, 9000);
    assert.equal(readReport(join(dir, m.report)).passed, true);
    const test = execFileSync(process.execPath, [
      cli, "test", scenarios, "hopper-line-throughput", "--backend", "mc-tick", "--json", "-o", dir,
    ], { encoding: "utf8", timeout: 30_000, stdio: "pipe" });
    assert.equal(JSON.parse(test).passed, true);
  });

  it("uses delivered flow, includes reserved cells and rejects static errors before spending the budget", async () => {
    const calls: string[] = [];
    const result = await searchVariants({
      broken: () => { throw new Error("no layout"); },
      invalid: () => scenario(assembly("invalid", (c) => c.block(B.of("minecraft:not_a_block"))).resolve(), { durationTicks: 1 }),
      wide: variant("wide", 600, 4), slow: variant("slow", 49), unsupported: variant("unsupported", 500),
      small: variant("small", 50), best: variant("best", 100, 2),
    }, { item, minRate: 50, maxFootprint: 4, limit: 1 }, backend({ best: report([run({ [item]: 95 })]) }, calls));
    assert.deepEqual(calls, ["best"]);
    assert.equal(result.ranked[0]?.modelPerHour, 100);
    assert.equal(result.ranked[0]?.footprint, 4);
    assert.deepEqual(Object.fromEntries(result.excluded.map((r) => [r.name, r.status])), {
      broken: "invalid", invalid: "invalid", wide: "filtered", slow: "filtered", unsupported: "skipped", small: "limited",
    });
    assert.ok(result.excluded.find((r) => r.name === "invalid")?.diagnostics?.some((d) => d.code === "invalid-block-state"));
  });

  it("ranks only positive, passing measurements of the requested item and saves failed reports too", async () => {
    const candidates = {
      a: variant("a", 100), b: variant("b", 200), failed: variant("failed", 300),
      low: variant("low", 400), other: variant("other", 500),
    };
    const saved: string[] = [];
    const result = await searchVariants(candidates, { item, minRate: 50 }, backend({
      a: report([run({ [item]: 90 }, 3), run({ [item]: 110 }, 1)]),
      b: report([run({ [item]: 80, "*": 900 }, 1)]),
      failed: report([run({ [item]: 300 })], false),
      low: report([run({ [item]: 49 })]), other: report([run({ "*": 500 })]),
    }), (file) => saved.push(file));
    assert.deepEqual(result.ranked.map((r) => r.name), ["a", "b"]);
    assert.equal(result.ranked[0]?.measurement?.perHour, 100);
    assert.equal(result.ranked[0]?.measurement?.msPerTick, 2);
    assert.equal(result.excluded.find((r) => r.name === "failed")?.reason, "backed up");
    assert.ok(saved.includes("failed.fake.report.json"));
  });

  it("can prefer the smallest build or the cheapest measured tick", async () => {
    const variants = { wide: variant("wide", 200, 3), small: variant("small", 100), untimed: variant("untimed", 300, 2) };
    const model = await searchVariants(variants, { item, rank: "footprint" });
    assert.deepEqual(model.ranked.map((r) => r.name), ["small", "untimed", "wide"]);
    assert.equal(model.ranked[0]?.measurement, undefined);
    const measured = await searchVariants(variants, { item, rank: "mspt" }, backend({
      wide: report([run({ [item]: 80 }, 0.1)]), small: report([run({ [item]: 100 }, 0.2)]), untimed: report([run({ [item]: 300 })]),
    }));
    assert.deepEqual(measured.ranked.map((r) => r.name), ["wide", "small"]);
    await assert.rejects(searchVariants(variants, { item, rank: "mspt" }), /needs --backend/);
    await assert.rejects(searchVariants(variants, { item, limit: 0 }), /--limit/);
  });

  it("allows unknown flow only for measurement without a model threshold", async () => {
    const variants = { plain: () => scenario(assembly("plain", (c) => c.block(B.chest())).resolve(), { durationTicks: 1, measure: { items: [item] } }) };
    const sim = backend({ plain: report([run({ [item]: 75 })]) });
    assert.equal((await searchVariants(variants, { item })).ranked.length, 0);
    assert.equal((await searchVariants(variants, { item, minRate: 10 }, sim)).ranked.length, 0);
    assert.equal((await searchVariants(variants, { item }, sim)).ranked[0]?.measurement?.perHour, 75);
  });
});

describe("saved test reports", () => {
  it("weights tick time by run length and compares ground items per run, not stacks or event counts", () => {
    const before = report([
      { ...run({ [item]: 90, "*": 90 }, 1), events: [{ type: "ground-items", tick: 100, message: "", data: { items: 12, stacks: 2 } }] },
      run({ [item]: 110 }, 3, 300),
    ]);
    const after = report([run({ [item]: 98 }, 2)]);
    const diff = compareReports(before, after, 0.02);
    assert.equal(diff.deltaMsPerTick, -0.5);
    assert.equal(diff.deltaGroundItemsPerRun, -6);
    assert.equal(diff.rates.length, 1);
    assert.equal(diff.rates[0]?.percent, -2);
    assert.equal(diff.regression, null);
    assert.match(compareReports(before, after, 0.01).regression!, /minecraft:stone/);
  });

  it("preserves absent metrics and gates missing products and failed expectations", () => {
    const before = report([run({ [item]: 10, empty: 0 })]);
    const after = report([run({ new: 11, empty: 1 }, 1)]);
    const diff = compareReports(before, after, 0);
    assert.equal(diff.deltaMsPerTick, null);
    assert.equal(diff.rates.find((r) => r.item === "new")?.deltaPerHour, null);
    assert.equal(diff.rates.find((r) => r.item === "empty")?.percent, null);
    assert.match(diff.regression!, /minecraft:stone/);
    assert.match(compareReports(before, { ...after, passed: false, expectations: [] }, 0.1).regression!, /failed/);
    assert.throws(() => compareReports(before, after, NaN), /tolerance/);
  });

  it("shows differences and missing measurements in the viewer even without findings", () => {
    const before = { ...report([run({ [item]: 100 })]), scenario: "old <line>" };
    const after = report([run({ [item]: 115 }, 0.255)]);
    const html = toHtml(toVizModel(variant("current", 115)().assembly, undefined, [], { test: testSummary(after, before) }));
    assert.match(html, /data-tab="findings">Compare runs/);
    assert.match(html, /Before: old &lt;line>/);
    assert.match(html, /stone\/h.*>\+15<\/td>/);
    assert.match(html, /ms\/tick<\/td><td class="num">—<\/td><td class="num">0.255/);
    assert.match(html, /Ground items\/run/);
  });

  it("accepts a saved scenario report and rejects a manifest or corrupt rates", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "redstack-comparison-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "test.report.json");
    const original = report([run({ [item]: 120 }, 1)]);
    writeFileSync(path, JSON.stringify(original));
    assert.deepEqual(readReport(path), original);
    for (const data of [{ schemaVersion: 1, steps: [] }, { ...original, summary: { stone: { mean: null, stdev: 0 } } }]) {
      writeFileSync(path, JSON.stringify(data));
      assert.throws(() => readReport(path), /expected a version 1 scenario report/);
    }
  });
});
