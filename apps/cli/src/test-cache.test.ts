import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, describe, it } from "node:test";
import { McTickBackend } from "@redstack/backend-mctick";
import { B, type BlockSpec, assembly } from "@redstack/core";
import { DEFAULT_CONVERGE, type Scenario, type TestReport, evaluateExpectations, scenario } from "@redstack/testing";
import { backendFingerprint, scenarioKey } from "./test-cache-key.js";
import { testCache } from "./test-cache.js";
import { reportFileName, runScenario, testCommand } from "./test-command.js";

function temporary(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "redstack-test-cache-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixture(note = "A", capacity = 320) {
  return scenario(assembly("fixture", c => {
    c.block(B.hopper().containing(["stone", 1])).at([0, 0, 0]);
    c.block(B.water()).at([20, 0, 0]);
    c.block(B.repeater()).at([40, 0, 0]);
    c.input("sink", [0, 0, 0]);
    c.stores("sink", capacity, "game-mechanic");
    c.note(note);
    c.note(note, [0, 0, 0]);
  }).resolve(), {
    durationTicks: 40, actions: [{ type: "wait", ticks: 2 }],
    expectations: [{ type: "no-ground-items" }],
  });
}

function report(s: Scenario, passed = true): TestReport {
  const runs = [{
    run: 0, ticks: s.durationTicks, measuredPerHour: {}, wallClockMs: 42,
    samples: [{ tick: 0, stored: {} }, { tick: s.durationTicks, stored: {} }],
    events: passed ? [] : [{ tick: 40, type: "ground-items" as const, message: "lost item" }],
  }];
  return {
    schemaVersion: 1, startedAt: "2026-12-01T00:00:00Z", scenario: s.name, backend: "mc-tick",
    runs, summary: {}, expectations: evaluateExpectations(s, runs), passed,
  };
}

describe("development test cache", () => {
  it("uses the ordered physical build, even outside the measured path and after palette or snapshot changes", () => {
    const s = fixture();
    const a = s.assembly;
    const key = scenarioKey(s);
    assert.ok(key);
    assert.equal(scenarioKey(fixture("Reworded guide")), key);
    // A linked package can supply another copy of the fluent Block builder.
    const linked = new class Block {
      id = "minecraft:water";
      props = { level: 0 };
      items = undefined;
      data = undefined;
      role = undefined;
    }();
    const blocks = new Map(a.blocks).set("20,0,0", { ...a.blocks.get("20,0,0")!, block: linked });
    assert.equal(scenarioKey({ ...s, assembly: { ...a, blocks } }), key);
    assert.equal(scenarioKey({ ...s, assembly: { ...a, env: { ...a.env, notes: ["New note"] } } }), key);
    const changed = (change: Partial<typeof a>) => assert.notEqual(scenarioKey({ ...s, assembly: { ...a, ...change } }), key);
    const replace = (cell: string, block: BlockSpec) => {
      const old = a.blocks.get(cell)!;
      changed({ blocks: new Map(a.blocks).set(cell, { ...old, block }) });
    };
    replace("0,0,0", B.hopper().containing(["stone", 2]));
    replace("0,0,0", B.hopper().withSlots([{ id: "stone", count: 1, slot: 1 }]));
    replace("0,0,0", B.hopper().containing(["stone", 1]).withData({ TransferCooldown: "7", notes: "1" }));
    replace("20,0,0", B.water().with({ level: 1 }));
    replace("40,0,0", B.repeater(2));
    replace("40,0,0", B.repeater().signalTowards("east"));
    changed({ blocks: new Map([...a.blocks].reverse()) });
    changed({ blocks: new Map(a.blocks).set("70,0,0", { instanceId: "decor", pos: [70, 0, 0], block: B.stone() }) });
    changed({ frames: [{ at: [1, 0, 0], facing: "east", on: [0, 0, 0], labels: [[0, 0, 0]], instanceId: "fixture", item: "minecraft:stone" }] });
    changed({ clear: new Map([["80,0,0", { pos: [80, 0, 0], instances: ["fixture"] }]]) });
    changed({ env: { ...a.env, dataVersion: 1 } });
    changed({ env: { ...a.env, randomTickSpeed: 6 } });
    assert.notEqual(scenarioKey(fixture("A", 640)), key);
  });

  it("includes the effective scenario, service and acceptance criteria", () => {
    const s = fixture();
    const service = { everyTicks: 20, pause: [], resume: [], collect: [], returnBoxesAt: [0, 0, 0] } as const;
    const changes: Partial<Scenario>[] = [
      { placement: "strict" }, { actions: [{ type: "wait", ticks: 3 }] },
      { world: { ...s.world, gamerules: { doWeatherCycle: false } } },
      { durationTicks: 80 }, { warmupTicks: 4 }, { repeats: 2 }, { sampleEveryTicks: 5 },
      { converge: DEFAULT_CONVERGE }, { measure: { containers: [[1, 0, 0]] } },
      { feeds: [{ at: [0, 0, 0], perHour: 120, item: "minecraft:stone" }] },
      { expectations: [{ type: "no-stuck-hoppers" }] }, { requires: ["redstone"] }, { service },
    ];
    for (const change of changes) assert.notEqual(scenarioKey({ ...s, ...change }), scenarioKey(s), JSON.stringify(change));
    const shifts = { ...s, service };
    assert.ok(scenarioKey(shifts));
    assert.notEqual(scenarioKey(shifts), scenarioKey({ ...s, service: { ...service, resume: [{ type: "wait", ticks: 2 }] } }));
  });

  it("never reuses measurements, recovery, closure-based placement or opaque inputs", () => {
    const s = fixture();
    const service = { everyTicks: 20, pause: [], resume: [], collect: [], returnBoxesAt: [0, 0, 0] } as const;
    for (const type of ["chunk-reload", "server-restart"] as const) {
      assert.equal(scenarioKey({ ...s, requires: [type] }), undefined);
      assert.equal(scenarioKey({ ...s, actions: [{ type }] }), undefined);
      assert.equal(scenarioKey({ ...s, service: { ...service, pause: [{ type }] } }), undefined);
      assert.equal(scenarioKey({ ...s, service: { ...service, resume: [{ type }] } }), undefined);
    }
    assert.equal(scenarioKey({ ...s, expectations: [] }), undefined);
    assert.equal(scenarioKey({ ...s, placement: { strict: () => false } }), undefined);
    assert.equal(scenarioKey({ ...s, get world() { return s.world; } }), undefined);
    assert.equal(scenarioKey({ ...s, durationTicks: NaN }), undefined);
  });

  it("requires a server identity and distinguishes backend, pool member, settings and binary contents", t => {
    const config = { host: "localhost", port: 25700 };
    const server = { id: "horizon", capabilities: new McTickBackend().capabilities, unsupported: () => [], run: async (s: Scenario) => report(s) };
    assert.throws(() => backendFingerprint(server, config), /--cache-env/);
    assert.throws(() => backendFingerprint(server, config, "  "), /--cache-env/);
    const key = backendFingerprint(server, config, "lab1");
    assert.notEqual(key, backendFingerprint(server, config, "lab2"));
    assert.notEqual(key, backendFingerprint(server, config, "lab1", 2));
    assert.notEqual(key, backendFingerprint(server, { ...config, port: 25701 }, "lab1"));
    assert.notEqual(key, backendFingerprint({ ...server, id: "fabric-carpet" }, config, "lab1"));
    const binary = join(temporary(t), "binary");
    writeFileSync(binary, "one");
    const first = backendFingerprint(new McTickBackend(), { binary });
    writeFileSync(binary, "two");
    assert.notEqual(first, backendFingerprint(new McTickBackend(), { binary }));
  });

  it("requires a matching receipt and complete evidence for a pass", t => {
    const s = fixture();
    const file = join(temporary(t), "fixture.report.json");
    const cache = testCache(file, s, "mc-tick", () => "v1")!;
    const r = report(s);
    for (const invalid of [report(s, false), { ...report(s, false), passed: true }, { ...r, runs: [] },
      { ...r, expectations: [] }, { ...r, backend: "horizon" }, { ...r, scenario: "other" },
      { ...r, runs: [{ ...r.runs[0]!, ticks: 1 }] }, { ...r, runs: report(s, false).runs }]) {
      writeFileSync(file, JSON.stringify(invalid));
      cache.record(invalid);
      assert.ok(!existsSync(join(dirname(file), ".test-cache")));
      assert.equal(cache.read(), undefined);
    }
    writeFileSync(file, JSON.stringify(r));
    assert.equal(cache.read(), undefined);
    cache.record(r);
    assert.deepEqual(cache.read(), r);
    assert.equal(testCache(file, s, "mc-tick", () => "v2")!.read(), undefined);
    writeFileSync(file, JSON.stringify({ ...r, startedAt: "2026-12-02T00:00:00Z" }));
    assert.equal(cache.read(), undefined);
    t.mock.method(console, "error", () => {});
    writeFileSync(file, "{");
    assert.equal(cache.read(), undefined);
    rmSync(file);
    assert.equal(cache.read(), undefined);
  });

  it("opts in per test command, marks hits, preserves reports and never hides a fresh failure", async t => {
    const outDir = temporary(t);
    const module = join(outDir, "scenarios.mjs");
    writeFileSync(module, `
      import { assembly, B } from ${JSON.stringify(import.meta.resolve("@redstack/core"))};
      import { scenario } from ${JSON.stringify(import.meta.resolve("@redstack/testing"))};
      export const scenarios = { check: () => scenario(assembly("test", c => c.block(B.stone()).at([0,0,0])).resolve(),
        { durationTicks: 40, expectations: [{ type: "no-ground-items" }] }) };
    `);
    const old = process.env["REDSTACK_MCTICK"];
    process.env["REDSTACK_MCTICK"] = module; // fingerprint a local file, never start the simulator
    t.after(() => { if (old === undefined) delete process.env["REDSTACK_MCTICK"]; else process.env["REDSTACK_MCTICK"] = old; });
    const output: string[] = [];
    t.mock.method(console, "log", (line: string) => output.push(line));
    let pass = true;
    const run = t.mock.method(McTickBackend.prototype, "run", async (s: Scenario) => report(s, pass));
    const fresh = { json: false, outDir, backend: "mc-tick" };
    const reuse = { ...fresh, reuse: true };
    const file = join(outDir, reportFileName("check", fresh.backend));
    assert.ok(await testCommand(module, [], fresh));
    assert.ok(!existsSync(join(outDir, ".test-cache")));
    assert.ok(await testCommand(module, [], reuse));
    const original = readFileSync(file, "utf8");
    assert.ok(await testCommand(module, [], reuse));
    assert.match(output.at(-1)!, /^REUSED .*PASS test/);
    assert.ok(await testCommand(module, [], { ...reuse, json: true }));
    assert.deepEqual(JSON.parse(output.at(-1)!), { ...JSON.parse(original), reused: true });
    assert.equal(readFileSync(file, "utf8"), original);
    assert.equal(run.mock.callCount(), 2);
    const unsupported = t.mock.method(McTickBackend.prototype, "unsupported", () => ["unsupported fixture"]);
    assert.ok(await testCommand(module, [], reuse));
    assert.match(output.at(-1)!, /^SKIP check/);
    unsupported.mock.restore();
    assert.ok(await testCommand(module, [], { ...reuse, converge: true }));
    assert.equal(run.mock.callCount(), 3);
    pass = false;
    assert.equal(await testCommand(module, [], fresh), false);
    assert.equal(await testCommand(module, [], { ...reuse, converge: true }), false);
    assert.equal(await testCommand(module, [], { ...reuse, converge: true }), false);
    assert.equal(run.mock.callCount(), 6);
    assert.equal((await runScenario(new McTickBackend(), fixture())).report?.passed, false);
    assert.equal(run.mock.callCount(), 7);
  });
});
