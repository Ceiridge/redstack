import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, component, key, type Vec3 } from "@redstack/core";
import {
  evaluateExpectations, isolateFailure, ratesFromSamples, repair, runFailureProbes, scenario, stressTests, summarize,
  type Scenario, type TestBackend, type TestEvent, type TestReport,
} from "./index.js";

const box = "minecraft:blue_shulker_box";
const product = "minecraft:egg";
const other = "minecraft:stone";
const center: Vec3 = [5, 2, 4];

/** Contract and geometry only. The observations below are fixtures, not a simulator. */
function bench(mark = true, supply = false, filter = false) {
  const module = component({ name: "Rotated" }, c => {
    c.group("inUse", c.block(B.of(box)).at([0, 0, 0]));
    c.block(B.piston().pushing("down")).at([0, 1, 0]);
    const spare = c.block(B.hopper().outputTo("down")).at([0, 1, -1]);
    c.group("spares", spare);
    c.input("boxes", spare, { item: box });
    c.input("contents", [-1, 0, 0], { item: filter ? other : product });
    c.group("place", c.block(B.of("dispenser", { facing: "south" })).at([0, 0, -1]));
    c.block(B.hopper().outputTo("east")).at([-1, 0, 0]);
    c.block(B.hopper().outputTo("north")).at([0, 0, 1]);
    c.block(B.stone()).at([-1, -1, 0]);
    c.block(B.hopper().outputTo("south")).at([0, -2, 0]);
    c.contract({ mechanisms: ["loader"], full: "unknown", startup: "Stock spares.", endpoints: {
      inUse: { role: "probe", item: mark ? product : undefined }, spares: { role: "intake" }, place: { role: "buffer" },
    } });
    c.output("out", [0, -2, 1], { item: box });
  });
  const line = component({ name: "Return" }, c => {
    c.input("in", c.block(B.hopper().outputTo("down")).at([0, 0, 0]), { item: box });
    c.output("out", [0, -1, 0], { item: box });
  });
  const store = component({ name: "Sink" }, c => {
    c.input("in", c.block(B.chest()).at([0, 0, 0]));
    c.contract({ full: "hold", startup: "Empty.", endpoints: {
      in: { role: "delivery", packed: true, item: other, shared: filter ? [] : [product], stack: filter ? 64 : 16, slots: 27 },
    } });
  });
  return assembly("stand", c => {
    const loader = c.add(module).at(center).rotated(1);
    loader.to(line).to(store);
    if (supply) {
      const returnLine = component({ name: "Supply" }, f => {
        f.group("inlet", [0, 1, 0]);
        f.block(B.hopper().outputTo("down")).at([0, 0, 0]);
        f.output("out", [0, -1, 0], { item: box });
        f.contract({ startup: "Return boxes.", full: "hold", endpoints: { inlet: { role: "intake", item: box } } });
      });
      c.add(returnLine).attach("out", loader.port("boxes"));
    }
    if (filter) {
      const whitelist = component({ name: "Whitelist" }, f => {
        f.group("stock", f.block(B.hopper().outputTo("south")).at([0, 2, 0]));
        f.block(B.hopper().outputTo("down")).at([0, 1, 0]);
        f.block(B.comparator("subtract").signalTowards("west")).at([1, 1, 1]);
        f.block(B.of("cake")).at([2, 1, 1]);
        f.output("out", [0, 0, 0], { item: other });
        f.contract({ startup: "Prime.", full: "overflow", mechanisms: ["filter"], endpoints: { stock: { role: "buffer", item: other } } });
      });
      c.add(whitelist).attach("out", loader.port("contents"));
    }
  }).resolve();
}

function record(s: Scenario, counts: Record<string, number>[], events: TestEvent[] = []): TestReport {
  const runs = Array.from({ length: s.repeats }, (_, run) => {
    const samples = counts.map((stored, i) => ({ tick: i * s.durationTicks / (counts.length - 1), stored }));
    return { run, ticks: s.durationTicks, wallClockMs: 1, samples, events, measuredPerHour: ratesFromSamples(samples, s.warmupTicks) };
  });
  const expectations = evaluateExpectations(s, runs);
  return { schemaVersion: 1, scenario: s.name, backend: "fixture", startedAt: "", runs, expectations,
    passed: expectations.every(e => e.passed), summary: summarize(runs) };
}

function failed() {
  const a = bench();
  const s = scenario(a, { placement: "strict", durationTicks: 200, sampleEveryTicks: 100,
    measure: { containers: [a.instances.get("Sink#1")!.origin], items: [product] },
    expectations: [{ type: "stock-range", item: product, min: 432, max: 432, at: "end" }] });
  return { s, report: record(s, [0, 432, 0].map(n => ({ [product]: n }))) };
}

describe("installed stress fixtures", () => {
  it("finds the rotated input and both feeds, uses the declared stack size and checks the next box", () => {
    const a = bench();
    const plan = stressTests(a, { swaps: 2 });
    assert.deepEqual(plan.missing, []);
    assert.deepEqual(plan.probes.map(p => p.kind), ["transport", "swaps"]);
    const s = plan.suite["stress-swaps-1"]!();
    assert.equal(s.assembly, a);
    assert.equal(s.repeats, 3);
    assert.deepEqual(s.measure.containers, [[4, -1, 4]]);
    const writes = s.actions.flatMap(x => x.type === "insert" ? [[key(x.at), x.item, x.count, x.stack]] : []);
    assert.deepEqual(writes.slice(0, 2), [["6,3,4", box, 1, 1], ["5,2,4", product, 431, 16]]);
    assert.deepEqual(new Set(writes.filter(x => x[1] === product && x[2] === 1).map(x => x[0])), new Set(["5,2,3", "4,2,4"]));
    const stock = { [box]: 2, [product]: 864, [`${product}@working`]: 1, [`${box}@dispenser`]: 0, [`${product}@feed`]: 0 };
    assert.ok(record(s, [stock, stock]).passed);
    for (const change of [{ [box]: 1, [product]: 432 }, { [product]: 863 }, { [`${product}@working`]: 0 }]) {
      assert.equal(record(s, [stock, { ...stock, ...change }]).passed, false);
    }
    assert.equal(record(s, [stock, stock], [{ tick: 20, type: "ground-items", message: "Leak." }]).passed, false);
    const bypass = plan.suite["stress-transport-1"]!();
    assert.deepEqual(bypass.actions.at(-1), { type: "insert", at: [4, 0, 4], item: box, stack: 1, count: 5 });
  });
  it("does not guess between shared products, overwrite stock or exceed storage", () => {
    assert.match(stressTests(bench(false)).missing[0]!.message, /unique product/);
    const a = bench();
    assert.match(stressTests(a, { swaps: 28 }).missing[0]!.message, /27 delivery/);
    assert.throws(() => stressTests(a, { swaps: -1 }), /counts/);
    const blocks = new Map(a.blocks);
    blocks.set(key(center), { ...blocks.get(key(center))!, block: B.of(box).containing([product, 1]) });
    assert.equal(stressTests({ ...a, blocks }).probes.length, 0);
    assert.equal(stressTests({ ...a, connections: [] }).probes.length, 0);
  });
  it("drops non-stackable spares one at a time and requires both conservation and dispenser fill", () => {
    const a = bench(true, true);
    const s = stressTests(a, { boxStock: 14 }).suite["stress-supply-1"]!();
    const drops = s.actions.filter(x => x.type === "drop");
    assert.equal(drops.length, 14);
    assert.ok(drops.every(d => d.item === box && d.count === 1 && key(d.at) === "6,5,4"));
    const stock = { [box]: 14, [`${box}@dispensers`]: 9 };
    assert.ok(record(s, [stock, stock]).passed);
    assert.ok(!record(s, [stock, { ...stock, [box]: 13 }]).passed);
    assert.ok(!record(s, [stock, { ...stock, [`${box}@dispensers`]: 8 }]).passed);
    assert.match(stressTests(a, { boxStock: 20 }).missing[0]!.message, /return inventories/);
  });
  it("uses a real final arrival at an empty whitelist before testing spare delivery", () => {
    const s = stressTests(bench(false, true, true)).suite["stress-supply-1"]!();
    assert.deepEqual(s.actions.slice(1, 3), [
      { type: "insert", item: other, count: 318, stack: 64, at: [5, 4, 3] },
      { type: "drop", item: other, count: 1, at: [5, 5, 3] },
    ]);
    assert.ok(s.expectations.some(e => e.type === "stock-range" && e.item === `${other}@filter1` && e.min === 319));
  });
  it("separates inlet loss from a locked tap with identical destination cells", () => {
    const tank = component({ name: "Tank" }, c => {
      c.group("source", [0, 1, 0]);
      c.group("taps", c.line(B.hopper().outputTo("east"), [0, 0, 0], "east", 3));
      c.group("bins", c.block(B.chest()).at([1, -1, 0]));
      c.contract({ startup: "Settle.", full: "spill", mechanisms: ["water"], endpoints: {
        source: { role: "intake", item: other }, taps: { role: "buffer", item: other },
        bins: { role: "bulk", item: other, slots: 27 },
      } });
      c.output("out", [3, 0, 0], { item: other });
    });
    const receiver = component({ name: "Receiver" }, c => {
      c.input("in", c.block(B.chest()).at([0, 0, 0]));
      c.contract({ startup: "Empty.", full: "hold", endpoints: { in: { role: "buffer", item: other } } });
    });
    const a = assembly("intake", c => { c.add(tank).at(center).to(receiver); }).resolve();
    const { suite } = stressTests(a);
    const intake = suite["stress-intake-1"]!();
    const drain = suite["stress-drain-1"]!();
    assert.deepEqual(intake.measure.containers, [[8, 2, 4]]);
    assert.deepEqual(intake.measure, drain.measure);
    assert.deepEqual(drain.actions.flatMap(x => x.type === "insert" ? [x.at] : []), [[5, 2, 4], [6, 2, 4], [7, 2, 4]]);
    const stock = { [other]: 12, [`${other}@taps`]: 0 };
    assert.ok(record(drain, [stock, stock]).passed);
    assert.ok(!record(intake, [stock, stock]).passed);
    assert.ok(!record(drain, [stock, { [other]: 8, [`${other}@taps`]: 4 }]).passed);
  });
});

describe("automatic failure isolation", () => {
  it("brackets the missing stock, carries strict placement into bounded probes and reports geometry", () => {
    const { s, report } = failed();
    const plan = isolateFailure(s, report, { maxProbes: 1 });
    assert.deepEqual(plan.windows, [{ run: 0, item: product, fromTick: 100, toTick: 200, expected: [432, 432], observed: 0 }]);
    assert.equal(plan.probes.length, 1);
    assert.equal(plan.suite[plan.probes[0]!.name]!().placement, "strict");
    assert.ok(plan.findings.some(d => d.code === "shulker-corner"));
    assert.ok(plan.findings.some(d => d.code === "probe-budget"));
    assert.throws(() => isolateFailure(s, { ...report, scenario: "elsewhere" }), /matching/);
    assert.throws(() => isolateFailure(s, report, { maxProbes: 0 }), /budget/);
    assert.deepEqual(isolateFailure(s, record(s, [0, 0, 432].map(n => ({ [product]: n })))).probes, []);
  });
  it("uses ground locations without a named product and skips unrelated failed items", () => {
    const { s } = failed();
    const ground: Scenario = { ...s, expectations: [{ type: "no-ground-items" }] };
    const r = (at: Vec3) => record(ground, [{}, {}], [{ tick: 200, type: "ground-items", at, message: "Box." }]);
    assert.equal(isolateFailure(ground, r([5, -2, 5])).probes.length, 2);
    assert.equal(isolateFailure(ground, r([30, 0, 1])).probes.length, 0);
    const unrelated = { ...s, expectations: [{ type: "rate-at-least" as const, item: other, perHour: 1 }] };
    assert.equal(isolateFailure(unrelated, record(unrelated, [{ [other]: 0 }, { [other]: 0 }])).probes.length, 0);
  });
  it("brackets a reload failure by service boundaries rather than a partial intermediate count", () => {
    const { s } = failed();
    const shifts = scenario(s.assembly, { durationTicks: 200, sampleEveryTicks: 50, measure: s.measure,
      service: { everyTicks: 100, collect: [], returnBoxesAt: center, pause: [{ type: "chunk-reload" }], resume: [] },
      expectations: [{ type: "shift-stock", item: product, counts: [432, 864] }] });
    const r = record(shifts, [0, 0, 432, 432, 432].map(n => ({ [product]: n })));
    assert.deepEqual(isolateFailure(shifts, r).windows, [
      { run: 0, item: product, fromTick: 100, toTick: 200, expected: [864, 864], observed: 432 },
    ]);
  });
  it("runs the bypass and stress case through repair and identifies which failed", async () => {
    const { s, report } = failed();
    const calls: string[] = [];
    const backend: TestBackend = {
      id: "fixture", capabilities: new Set(["items", "block-updates", "redstone"]), unsupported: () => [],
      async run(test) {
        calls.push(test.name);
        if (test.name === s.name) return report;
        const stock: Record<string, number> = {};
        for (const item of test.measure.items!) {
          stock[item] = test.name.includes("transport") ? 5 : 0;
          for (const group of Object.keys(test.measure.groups!)) stock[`${item}@${group}`] = 0;
        }
        return record(test, [stock, stock]);
      },
    };
    const result = await repair(backend, s, { autoProbes: { swaps: 1 }, limit: 1 });
    assert.deepEqual(calls.slice(0, 3), [s.name, "stress-transport-1", "stress-swaps-1"]);
    assert.equal(result.status, "unresolved");
    assert.deepEqual(result.probes.map(p => p.report.passed), [true, false]);
    assert.match(result.diagnosis.find(d => d.code === "probe-isolation")!.message, /Inspect the swaps/);
    const skipped = await runFailureProbes({ ...backend, unsupported: () => ["groups"] }, s, report);
    assert.equal(skipped.probes.length, 0);
    assert.ok(skipped.findings.some(d => d.code === "probe-unsupported"));
  });
});
