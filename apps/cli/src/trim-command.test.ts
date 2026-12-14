import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { defaultBinary } from "@redstack/backend-mctick";
import { B, M, type ResolvedAssembly, assembly, component, material } from "@redstack/core";
import { schematicComponent } from "@redstack/nucleation";
import {
  DEFAULT_CONVERGE, type Scenario, type TestBackend, type TestReport,
  evaluateExpectations, ratesFromSamples, scenario, summarize,
} from "@redstack/testing";
import { toAssembly } from "./assembly-io.js";
import { readReport } from "./compare-reports-command.js";
import { trimBuild } from "./trim-build.js";
import { trimCommand } from "./trim-command.js";

const item = "minecraft:stone";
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

  it("writes independent reports and a readable preview from a local mc-tick run", { skip: !existsSync(defaultBinary()) }, async t => {
    const dir = mkdtempSync(join(tmpdir(), "redstack-trim-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, "suite.mjs");
    const out = join(dir, "out");
    writeFileSync(path, `
      import { assembly, B, M } from "${import.meta.resolve("@redstack/core")}";
      import { scenario } from "${import.meta.resolve("@redstack/testing")}";
      const a = assembly("trim-example", c => {
        c.block(B.chest()).at([0,0,0]);
        c.block(B.chest()).at([0,1,1]);
        c.block(B.hopper().outputTo("east")).at([0,0,1]);
        c.block(B.hopper().outputTo("north")).at([1,0,1]);
        c.block(B.hopper().outputTo("west")).at([1,0,0]);
        c.block(M.wall).at([2,0,0]);
      }).resolve();
      export const scenarios = { delivery: () => scenario(a, {
        durationTicks: 200, repeats: 2,
        actions: [{type:"insert",at:[0,1,1],item:"${item}",count:16}],
        measure: {containers:[[0,0,0]],items:["${item}"]},
        expectations: [{type:"stock-range",item:"${item}",min:16,max:16,at:"end"}]
      }) };
    `);
    assert.equal(await trimCommand(path, ["delivery"], { out, backend: "mc-tick" }), true);
    for (const phase of ["baseline", "1-trial", "1-confirmation", "2-trial", "2-confirmation"]) {
      const report = readReport(join(out, `${phase}-1.report.json`));
      assert.equal(report.passed, true);
      assert.equal(report.runs.length, 2);
    }
    const bytes = readFileSync(join(out, "trimmed.litematic"));
    const read = toAssembly(schematicComponent({ name: "trimmed", bytes, format: "litematic" }), "read").resolve();
    assert.equal(read.blocks.size, 3);
    assert.equal([...read.blocks.values()].find(b => b.block.id === "minecraft:hopper")?.block.props.facing, "north");
    await assert.rejects(trimCommand(path, ["delivery"], { out, static: true }), /empty directory/);
  });
});
