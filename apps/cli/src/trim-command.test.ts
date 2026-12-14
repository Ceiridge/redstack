import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { FabricCarpetBackend } from "@redstack/backend-fabric";
import { McTickBackend, defaultBinary } from "@redstack/backend-mctick";
import { B, M, type ResolvedAssembly, assembly, component, material } from "@redstack/core";
import { schematicComponent } from "@redstack/nucleation";
import {
  DEFAULT_CONVERGE, type Scenario, type TestBackend, type TestReport,
  evaluateExpectations, missingCapabilities, ratesFromSamples, scenario, summarize,
} from "@redstack/testing";
import { toAssembly } from "./assembly-io.js";
import { readReport } from "./compare-reports-command.js";
import { loadScenarios } from "./test-command.js";
import { trimBuild } from "./trim-build.js";
import { trimCommand } from "./trim-command.js";

const item = "minecraft:stone";
const demo = fileURLToPath(new URL("../../../examples/dist/trim-demo.js", import.meta.url));
const plain = assembly("line", c => {
  c.block(B.chest()).at([0, 0, 0]);
  c.line(M.wall, [1, 0, 0], "right", 3);
}).resolve();

function test(a: ResolvedAssembly = plain, name = "delivery"): Scenario {
  return scenario(a, {
    name, durationTicks: 100, repeats: 2, sampleEveryTicks: 100, converge: DEFAULT_CONVERGE,
    expectations: [{ type: "rate-at-least", item, perHour: 1 }],
    measure: { containers: [[0, 0, 0]], items: [item] },
  });
}

function observation(s: Scenario, units = 100): TestReport {
  const runs = Array.from({ length: s.repeats }, (_, run) => {
    const samples = [{ tick: 0, stored: { [item]: 0 } }, { tick: 100, stored: { [item]: units } }];
    return { run, ticks: 100, samples, events: [], wallClockMs: 1, measuredPerHour: ratesFromSamples(samples, 0) };
  });
  const expectations = evaluateExpectations(s, runs);
  return {
    scenario: s.name, backend: "fake", schemaVersion: 1, startedAt: new Date().toISOString(),
    runs, summary: summarize(runs), expectations, passed: expectations.every(e => e.passed),
  };
}

function fake(measure: (s: Scenario) => TestReport = observation): TestBackend {
  return { id: "fake", capabilities: new Set(["items", "block-updates"]), unsupported: () => [], run: async s => measure(s) };
}

describe("trim", () => {
  it("replays every full test, rolls back a failed confirmation and continues from the last confirmation", async () => {
    const suite = [test(), test(plain, "restart")];
    const calls: string[] = [];
    const saved: string[] = [];
    const backend = fake(s => {
      assert.equal(s.converge, undefined);
      assert.equal(s.repeats, 2);
      assert.equal(s.durationTicks, 100);
      assert.deepEqual(s.world.afkSpot, [2, 3, 0]);
      calls.push(`${s.name}:${s.assembly.blocks.size}`);
      return observation(s, calls.length === 10 ? 0 : 100);
    });
    const { report, assembly: best } = await trimBuild(suite, { save: file => saved.push(file) }, backend);
    assert.equal(report.status, "complete");
    assert.deepEqual(report.attempts.map(t => [t.parent, t.status]), [[0, "accepted"], [1, "rejected"], [1, "accepted"]]);
    assert.match(report.attempts[1]!.reason!, /confirmation: restart/);
    assert.deepEqual([...best.blocks.keys()], ["0,0,0", "2,0,0"]);
    assert.equal(plain.blocks.size, 4);
    assert.equal(report.chosen, 3);
    assert.equal(report.after.buildSha256, report.attempts[2]!.figures.buildSha256);
    assert.equal(new Set(saved).size, 14);
    assert.deepEqual(calls, [4, 3, 3, 2, 2, 2, 2].flatMap(n => [`delivery:${n}`, `restart:${n}`]));
  });

  it("compares every proposal to the original rate and counts failed trials against the budget", async () => {
    const backend = fake(s => observation(s, 100 - (4 - s.assembly.blocks.size) * 2));
    const { report } = await trimBuild([test()], { limit: 2, tolerance: 0.02 }, backend);
    assert.deepEqual(report.attempts.map(t => t.status), ["accepted", "rejected"]);
    assert.match(report.attempts[1]!.reason!, /trial: delivery: minecraft:stone/);
    assert.deepEqual(report.attempts[1]!.confirmation, []);
    assert.equal(report.after.blocks, 3);
  });

  it("rejects new support findings before testing, then tries a cheaper same-class material", async () => {
    const a = assembly("support", c => {
      c.block(B.chest()).at([0, 0, 0]);
      c.block(M.support).at([1, 0, 0]);
      c.block(B.repeater()).at([1, 1, 0]);
    }).resolve();
    const prices = { source: "manual", asOf: "2026-01-01", channel: "shop", items: {
      [item]: { buy: 4 }, "minecraft:glass": { buy: 0 }, "minecraft:cobblestone": { buy: 1 },
    } };
    const plan = await trimBuild([test(a)], { prices });
    assert.equal(plan.report.status, "static");
    assert.deepEqual(plan.report.attempts.map(t => t.status), ["rejected", "proposed"]);
    assert.equal(plan.report.chosen, 0);
    assert.deepEqual(plan.report.after, plan.report.before);
    const result = await trimBuild([test(a)], { prices }, fake());
    const [remove, swap] = result.report.attempts;
    assert.ok(remove?.findings.some(d => d.code === "unsupported"));
    assert.deepEqual(remove?.trial, []);
    assert.equal(swap?.status, "accepted");
    assert.equal(result.assembly.blocks.get("1,0,0")?.block.id, "minecraft:cobblestone");
    assert.equal(result.report.before.blocks, result.report.after.blocks);
    assert.equal((await trimBuild([test(a)])).report.attempts.length, 1);
    const restricted = assembly("restricted", c => {
      c.block(B.chest()).at([0, 0, 0]);
      c.block(material("wall", [item], item)).at([1, 0, 0]);
    }).resolve();
    const checked = await trimBuild([test(restricted)], { prices });
    assert.ok(checked.report.attempts[1]?.findings.some(d => d.code === "material-not-accepted"));
  });

  it("respects rotated essential cells, every player's floor, data, and scenario setup", async () => {
    const panel = component({ name: "Panel" }, c => {
      c.essential(c.block(M.wall).at([1, 0, 0]), "rare spill");
      c.block(M.floor).at([2, 0, 0]);
      c.block(M.support).at([3, 0, 0]);
      c.block(B.of("stone").withData({ custom: "1" })).at([4, 0, 0]);
    });
    const a = assembly("panel", c => {
      c.block(B.chest()).at([0, 0, 0]);
      c.add(panel).at([1, 0, 0]).rotated(1);
    }).resolve();
    const result = await trimBuild([test(a), {
      ...test(a, "afk"), world: { terrain: "void", afkSpot: [1, 1, 2] },
      actions: [{ type: "set", at: [1, 0, 3], block: "minecraft:stone" }],
    }]);
    assert.equal(result.report.status, "static");
    assert.deepEqual(result.report.attempts, []);
  });

  it("keeps every stone-bricks aisle tile and lever backing without the operator test", async () => {
    const suite = await loadScenarios(fileURLToPath(new URL("../../../examples/dist/stone-bricks.js", import.meta.url)));
    const production = suite.production!();
    const floor = [...production.assembly.blocks.values()].filter(b => b.block.role === M.floor.role);
    assert.equal(floor.length, 4);
    assert.equal(production.world.afkSpot, undefined);
    const { report } = await trimBuild([production, suite.idle!()], { limit: 100 });
    assert.equal(report.status, "static");
    const edits = new Set(report.attempts.map(t => t.change.at.join()));
    for (const tile of floor) assert.ok(!edits.has(tile.pos.join()));
    for (const backing of ["-1,1,-1", "-2,1,-1"]) assert.ok(!edits.has(backing));
  });

  it("keeps a level walk to a rotated operator endpoint but still trims a detached wall", async () => {
    const station = component({ name: "Station" }, c => {
      const tile = c.origin(M.accent);
      c.group("work", tile.up);
      c.contract({ startup: "Stand on the marked block.", full: "hold", endpoints: { work: { role: "operator" } } });
      c.block(M.frame).rightOf(tile);
      c.block(M.window).rightOf(tile, 2);
      c.block(M.wall).rightOf(tile, 4);
    });
    const a = assembly("aisle", c => {
      c.block(B.chest()).at([0, 0, 0]);
      c.add(station).at([2, 0, 0]).rotated(1);
    }).resolve();
    const result = await trimBuild([test(a)], { limit: 1 }, fake());
    assert.equal(result.report.chosen, 1);
    assert.deepEqual(result.report.attempts[0]?.change.at, [2, 0, 4]);
    for (const z of [0, 1, 2]) assert.ok(result.assembly.blocks.has(`2,0,${z}`));
  });

  it("shortens an empty hopper bend but leaves branches and prefilled hoppers alone", async () => {
    const build = (branch = false, filled = false) => assembly("bend", c => {
      c.block(B.chest()).at([0, 0, 0]);
      c.block(B.hopper().outputTo("east")).at([0, 0, 1]);
      const middle = B.hopper().outputTo("north");
      c.block(filled ? middle.containing([item, 1]) : middle).at([1, 0, 1]);
      c.block(B.hopper().outputTo("west")).at([1, 0, 0]);
      if (branch) c.block(B.hopper().outputTo("west")).at([2, 0, 1]);
    }).resolve();
    const result = await trimBuild([test(build())], {}, fake());
    assert.equal(result.report.attempts[0]?.change.kind, "shortcut");
    assert.equal(result.report.after.hoppers, 1);
    assert.equal(result.assembly.blocks.get("0,0,1")?.block.props.facing, "north");
    for (const other of [build(true), build(false, true)]) {
      assert.deepEqual((await trimBuild([test(other)])).report.attempts, []);
    }
    const use: Scenario = { ...test(build()), actions: [{ type: "use", at: [0, 0, 0], from: [1, 1, 1] }] };
    assert.deepEqual((await trimBuild([use])).report.attempts, []);
    const stand: Scenario = { ...test(build()), actions: [
      { type: "hold-use", lookAt: [0, 0, 0], mainHand: item, standAt: [1.5, 0.6875, 1.5] },
    ] };
    assert.deepEqual((await trimBuild([stand])).report.attempts, []);
  });

  it("refuses false evidence, mismatched designs and unbounded options", async () => {
    const s = test();
    for (const limit of [0, 2.5, 101]) await assert.rejects(trimBuild([s], { limit }), /limit/);
    await assert.rejects(trimBuild([s], { tolerance: NaN }), /tolerance/);
    await assert.rejects(trimBuild([s, test(assembly("other", c => c.block(B.chest())).resolve())]), /same placed/);
    await assert.rejects(trimBuild([{ ...s, expectations: [] }], {}, fake()), /expectations/);
    const valid = observation(s);
    const unavailable = { ...fake(), unsupported: () => ["unsupported fixture"] };
    const failed = await trimBuild([s], {}, fake(x => observation(x, 0)));
    assert.equal(failed.report.status, "failed");
    assert.deepEqual(failed.report.attempts, []);
    const idle = await trimBuild([{ ...s, expectations: [{ type: "no-ground-items" }] }], {}, fake(x => observation(x, 0)));
    assert.match(idle.report.reason!, /positive measured item output/);
    const bad = assembly("bad", c => c.block(B.of("missing_block"))).resolve();
    const invalid = await trimBuild([test(bad)], {}, fake());
    assert.match(invalid.report.reason!, /invalid-block-state/);
    assert.equal(invalid.report.baseline.length, 0);
    for (const backend of [unavailable, fake(() => valid), fake(() => ({ ...valid, runs: [] })),
      fake(() => ({ ...valid, summary: {} })), fake(() => ({ ...valid, runs: valid.runs.map(r => ({ ...r, ticks: 99 })) }))]) {
      const { report } = await trimBuild([s], {}, backend);
      assert.equal(report.status, "incomplete");
      assert.equal(report.chosen, 0);
      assert.ok(report.reason);
    }
  });

  it("uses a portable production fixture supported by both backends", async () => {
    const s = (await loadScenarios(demo)).production!();
    for (const backend of [new McTickBackend(), new FabricCarpetBackend({ password: "" })]) {
      assert.deepEqual([...missingCapabilities(backend, s), ...backend.unsupported(s)], []);
    }
  });

  it("runs trim-demo through the CLI and reads back the reports and preview", { skip: !existsSync(defaultBinary()) }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "redstack-trim-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const out = join(dir, "out");
    const cli = fileURLToPath(new URL("./main.js", import.meta.url));
    const result = execFileSync(process.execPath, [
      cli, "trim", "trim-demo", "production", "--backend", "mc-tick", "--limit", "2", "-o", out, "--json",
    ], { encoding: "utf8", timeout: 30_000, stdio: "pipe" });
    const manifest = JSON.parse(result) as Awaited<ReturnType<typeof trimBuild>>["report"];
    assert.deepEqual(manifest.attempts.map(t => [t.change.kind, t.status]), [["shortcut", "accepted"], ["remove", "accepted"]]);
    assert.deepEqual([manifest.before.blocks, manifest.after.blocks, manifest.before.hoppers, manifest.after.hoppers], [6, 3, 3, 1]);
    for (const phase of ["baseline", "1-trial", "1-confirmation", "2-trial", "2-confirmation"]) {
      const report = readReport(join(out, `${phase}-1.report.json`));
      assert.equal(report.passed, true);
      assert.equal(report.runs.length, 2);
      for (const run of report.runs) assert.equal(run.samples.at(-1)?.stored[item], 16);
    }
    const bytes = readFileSync(join(out, "trimmed.litematic"));
    const read = toAssembly(schematicComponent({ name: "trimmed", bytes, format: "litematic" }), "read").resolve();
    assert.equal(read.blocks.size, 3);
    assert.equal([...read.blocks.values()].find(b => b.block.id === "minecraft:hopper")?.block.props.facing, "north");
    await assert.rejects(trimCommand(demo, ["production"], { out, static: true }), /empty directory/);
  });
});
