import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, component } from "@redstack/core";
import {
  type Scenario, type TestBackend, type TestReport, evaluateExpectations, ratesFromSamples, scenario, summarize,
} from "./index.js";
import { diagnoseFailure, repair } from "./repair.js";

const item = "minecraft:cobblestone";
const outlet = [0, 0, 2] as const;
const entry = [0, 0, 0] as const;

/** The broken hopper is one cell before the connected outlet, in a rotated component. */
function line(fault: "direction" | "lock" | "none" = "direction", rate = 7200): Scenario {
  const Transfer = component({ name: "Transfer" }, c => {
    const first = c.block(B.hopper().outputTo(fault === "direction" ? "north" : "east")).at(entry);
    if (fault === "lock") c.block(B.of("redstone_block")).above(first);
    const last = c.block(B.hopper().outputTo("east")).nextTo(first, "right");
    c.output("out", last.neighbor("right"), { item, rate: { perHour: rate, basis: "estimate" } });
  });
  const Store = component({ name: "Store" }, c => {
    c.input("in", c.block(B.chest()).at(entry));
    c.stores("in", 1728, "game-mechanic");
  });
  const a = assembly("line", f => f.add(Transfer, {}, "transfer").rotated(1).at(entry).to(Store)).resolve();
  return scenario(a, {
    durationTicks: 100, sampleEveryTicks: 50, repeats: 2,
    actions: [{ type: "insert", item, count: 10, at: entry }],
    measure: { items: [item], groups: { delivery: [outlet] } },
    expectations: [
      { type: "stock-range", item: `${item}@delivery`, at: "end", min: 10, max: 10 },
      { type: "matches-flow-model", tolerance: 0 },
      { type: "no-stuck-hoppers" },
    ],
  });
}

/** The fixture models only the two faults above. Recompute real expectations from its observations. */
function observations(s: Scenario, drop = false): TestReport {
  const delivers = !drop && s.assembly.blocks.get("0,0,0")?.block.props.facing === "south" && !s.assembly.blocks.has("0,1,0");
  const runs = Array.from({ length: s.repeats }, (_, run) => {
    const samples = [0, 0.5, 1].map(f => {
      const count = delivers ? 10 * f : 0;
      return { tick: f * s.durationTicks, stored: { [item]: count, [`${item}@delivery`]: count } };
    });
    const events = delivers ? [] : [{ tick: 20, type: "stuck-hopper" as const, at: entry, message: "Backed up." }];
    return { run, samples, ticks: s.durationTicks, events, wallClockMs: 1, measuredPerHour: ratesFromSamples(samples, s.warmupTicks) };
  });
  const expectations = evaluateExpectations(s, runs);
  return { schemaVersion: 1, scenario: s.name, backend: "fixture", startedAt: "", runs, expectations,
    summary: summarize(runs), passed: expectations.every(e => e.passed) };
}

function fixture(run: (s: Scenario) => TestReport): TestBackend {
  return { id: "fixture", capabilities: new Set(["items", "block-updates"]), unsupported: () => [], run: async s => run(s) };
}

describe("bounded scenario repair", () => {
  it("uses group cells, events, physical paths and ports, then replays only the affected probe and the entire test twice", async () => {
    const s = line();
    const calls: Scenario[] = [];
    const backend = fixture(x => { calls.push(x); return observations(x); });
    const result = await repair(backend, s, { probes: {
      delivery: () => ({ ...s, name: "short", durationTicks: 20, sampleEveryTicks: 10, repeats: 1, expectations: s.expectations.slice(0, 1) }),
      other: () => assert.fail("Unrelated probe ran."),
    } });
    assert.deepEqual(result.accepted, { type: "hopper-direction", at: entry, instanceId: "transfer", from: "east",
      to: "south", target: [0, 0, 1], localDirection: "east" });
    assert.equal(result.status, "repaired");
    assert.ok(result.diagnosis.some(d => d.code === "test-backed-up"));
    assert.ok(result.diagnosis.some(d => d.code === "repair-upstream" && d.instances?.includes("transfer")));
    assert.ok(result.diagnosis.some(d => d.code === "repair-stock" && d.at?.join() === outlet.join()));
    assert.equal(result.probes[0]?.report.passed, false);
    assert.equal(result.trials[0]?.probes[0]?.report.passed, true);
    assert.deepEqual(calls.map(x => x.name), ["line", "short", "short", "line", "line"]);
    for (const full of calls.slice(-2)) assert.deepEqual(full, { ...s, assembly: full.assembly });
    assert.equal(s.assembly.blocks.get(entry.join())!.block.props.facing, "east");
  });

  it("finds the missing link from the measured group alone, excluding the unrelated aggregate outlet", () => {
    const s = line();
    const grouped = { ...s, expectations: s.expectations.slice(0, 1), measure: { ...s.measure, containers: [[9, 0, 0] as const] } };
    const r = observations(grouped);
    const d = diagnoseFailure(grouped, { ...r, runs: r.runs.map(run => ({ ...run, events: [] })) });
    assert.deepEqual(d.edits.map(x => x.at), [entry]);
    assert.ok(d.stages.includes("delivery"));
  });

  it("redirects a hopper out of a surplus bin and uses checkpoints even without a checkpoint expectation", () => {
    const s = line();
    const wrong = [1, 0, 0] as const;
    const blocks = new Map(s.assembly.blocks);
    blocks.set(wrong.join(), { pos: wrong, block: B.chest(), instanceId: "line" });
    const split: Scenario = { ...s, assembly: { ...s.assembly, blocks },
      measure: { ...s.measure, groups: { ...s.measure.groups, rejects: [wrong], transit: [[0, 0, 1]] } },
      expectations: [
        { type: "stock-range", item: `${item}@rejects`, min: 0, max: 0 },
        s.expectations[0]!,
      ] };
    const r = observations(split);
    const runs = r.runs.map(run => ({ ...run, events: [], samples: run.samples.map(sample => ({
      ...sample, stored: { ...sample.stored, [`${item}@rejects`]: sample.tick / 10, [`${item}@transit`]: 0 },
    })) }));
    const d = diagnoseFailure(split, { ...r, runs, expectations: evaluateExpectations(split, runs) });
    assert.deepEqual(d.edits.map(e => e.to), ["south"]);
    assert.ok(d.stages.includes("transit"));
    assert.ok(d.findings.some(f => f.code === "repair-checkpoint" && f.message.includes("@transit")));
  });

  it("rejects a change that fails its in-place probe without running a full trial", async () => {
    const s = line();
    const result = await repair(fixture(x => observations(x, x.name === "drain")), s, {
      probes: { transfer: () => ({ ...s, name: "drain" }) },
    });
    assert.equal(result.status, "unresolved");
    assert.match(result.trials[0]!.reason!, /Probe transfer/);
    assert.equal(result.trials[0]!.trial, undefined);
  });

  it("does not accept an intermittent fix, a cached confirmation or an unsupported test", async () => {
    let n = 0;
    const intermittent = await repair(fixture(x => observations(x, ++n === 3)), line());
    assert.equal(intermittent.accepted, undefined);
    assert.match(intermittent.trials[0]!.reason!, /Confirmation/);
    const cached = observations(line("none"));
    const reused = await repair(fixture(x => x.assembly.blocks.get(entry.join())!.block.props.facing === "south" ? cached : observations(x)), line());
    assert.equal(reused.status, "unresolved");
    assert.match(reused.trials[0]!.reason!, /reused/);
    await assert.rejects(repair({ ...fixture(observations), unsupported: () => ["groups"] }, line()), /cannot run/);
  });

  it("rejects incomplete or inconsistent evidence even when the backend says pass", async () => {
    for (const corrupt of [
      (r: TestReport) => ({ ...r, summary: {} }),
      (r: TestReport) => ({ ...r, expectations: [] }),
      (r: TestReport) => ({ ...r, runs: r.runs.slice(0, 1) }),
      (r: TestReport) => ({ ...r, runs: r.runs.map(run => ({ ...run, samples: run.samples.slice(0, 2) })) }),
      (r: TestReport) => ({ ...r, runs: r.runs.map(run => ({ ...run, samples: run.samples.filter(x => x.tick !== 50) })) }),
      (r: TestReport) => ({ ...r, runs: r.runs.map(run => ({ ...run, samples: run.samples.map(sample =>
        sample.tick === 50 ? { ...sample, stored: { [item]: 5 } } : sample) })) }),
    ]) {
      let n = 0;
      const result = await repair(fixture(s => ++n === 3 ? corrupt(observations(s)) : observations(s)), line());
      assert.equal(result.status, "unresolved");
      assert.ok(result.trials[0]?.reason);
    }
    await assert.rejects(repair(fixture(observations), { ...line(), expectations: [] }), /expectations/);
    await assert.rejects(repair(fixture(observations), { ...line(), measure: { items: [item] } }), /missing measurement/);
  });

  it("rejects easier tests, changed implicit model targets and no-ops before spending a backend run", async () => {
    const locked = line("lock");
    const good = line("none");
    const calls: Scenario[] = [];
    const result = await repair(fixture(x => { calls.push(x); return observations(x); }), locked, {
      limit: 9, alternatives: {
        noOp: () => locked,
        expectations: () => ({ ...good, expectations: [] }),
        actions: () => ({ ...good, actions: [] }),
        feeds: () => ({ ...good, feeds: [{ at: entry, item, perHour: 1 }] }),
        measure: () => ({ ...good, measure: { ...good.measure, containers: [entry] } }),
        repeats: () => ({ ...good, repeats: 1 }),
        model: () => line("none", 0),
        unlocked: () => ({ ...good, name: "unlocked" }),
      },
    });
    assert.deepEqual(result.accepted, { type: "layout", name: "unlocked" });
    assert.deepEqual(calls.map(c => c.name), ["line", "line", "line"]);
    for (const [i, field] of ["no blocks", "expectations", "actions", "feeds", "measure", "repeats", "model"].entries()) {
      assert.ok(result.trials[i]!.reason?.includes(field), result.trials[i]!.reason);
    }
  });

  it("limits even rejected candidates, stops on a passing baseline and refuses invalid budgets", async () => {
    const backend = fixture(observations);
    const alternatives = { same: () => line("lock"), beyond: () => assert.fail("Exceeded budget.") };
    const opts = { alternatives, limit: 1 };
    assert.equal((await repair(backend, line("lock"), opts)).status, "unresolved");
    assert.equal((await repair(backend, line("none"), opts)).status, "passed");
    await assert.rejects(repair(backend, line(), { limit: Infinity }), /limit/);
  });

  it("refuses a missing output, a prefilled chest and a build with static errors", async () => {
    const good = line("none");
    const variant = (block?: ReturnType<typeof B.chest>) => {
      const blocks = new Map(good.assembly.blocks);
      if (block) blocks.set(outlet.join(), { ...blocks.get(outlet.join())!, block });
      else blocks.delete(outlet.join());
      return { ...good, assembly: { ...good.assembly, blocks } };
    };
    let runs = 0;
    const result = await repair(fixture(s => { runs++; return observations(s); }), line("lock"), {
      alternatives: {
        missing: () => variant(),
        prefilled: () => variant(B.chest().containing([item, 10])),
        unpaired: () => variant(B.chest().with({ type: "left" })),
      },
    });
    assert.equal(runs, 1);
    assert.equal(result.status, "unresolved");
    assert.match(result.trials[0]!.reason!, /missing inventory/);
    assert.match(result.trials[1]!.reason!, /stock/);
    assert.match(result.trials[2]!.reason!, /chest-pair/);
  });
});
