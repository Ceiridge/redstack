import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type DesignVariant, assembly, component } from "@redstack/core";
import { DEFAULT_CONVERGE, type TestBackend, commission, evaluateExpectations, ratesFromSamples, reportDiagnostics, scenario, shrink, squeeze, steadyFrom, summarize, worseThan } from "./index.js";

it("presses a first-box button only at startup and toggles only the lever on resume", () => {
  const a = assembly("starter", f => {
    f.group("input", f.block(B.chest()).at([0, 0, 0]));
    f.group("output", f.block(B.chest()).at([3, 0, 0]));
    f.group("pause", f.block(B.of("lever", { powered: true })).at([1, 0, 0]));
    f.group("start", f.block(B.of("stone_button", { powered: false })).at([2, 0, 0]));
    f.contract({ startup: "Release and press once.", full: "unknown", endpoints: {
      input: { role: "supply", item: "minecraft:stone", slots: 27 },
      output: { role: "delivery", item: "minecraft:stone", slots: 27 },
      pause: { role: "control", startPowered: false }, start: { role: "start" },
    } });
  }).resolve();
  const { suite } = commission(a, { durationTicks: 200, minimum: { "minecraft:stone": 1 } });
  assert.deepEqual(suite.resume!().actions.flatMap(a => a.type === "use" ? [a.at[0]] : []), [1, 2, 1, 1]);
  assert.ok(suite.idle!().actions.every(a => a.type !== "use"));
});

describe("measurement maths", () => {
  it("computes hourly rates after the warm-up", () => {
    const samples = [
      { tick: 0, stored: { a: 0 } },
      { tick: 200, stored: { a: 5 } },
      { tick: 7_400, stored: { a: 905 } },
    ];
    // 900 items in 7,200 ticks = 9,000 per hour (72,000 ticks)
    assert.equal(ratesFromSamples(samples, 200)["a"], 9_000);
    assert.deepEqual(ratesFromSamples(samples, 8_000), {});
  });

  it("counts a full box delivered just after warm-up even if no second box follows", () => {
    const samples = [0, 0, 1728, 1728, 1728].map((boxes, i) => ({ tick: i * 12000, stored: { packed: boxes } }));
    assert.equal(ratesFromSamples(samples, 12000)["packed"], 3456);
  });

  it("uses the actual tick of each sample, not the requested one", () => {
    const samples = [
      { tick: 0, stored: { a: 0 } },
      { tick: 7_201, stored: { a: 900 } },
    ];
    assert.ok(Math.abs(ratesFromSamples(samples, 0)["a"]! - 8_998.75) < 0.01);
  });

  it("does not start the window on a dip (items in transit are not counted)", () => {
    const at = (tick: number, a: number) => ({ tick, stored: { a } });
    // 100 per 1,000 ticks; at 2,000 a batch of 50 is on its way between two counted containers
    const samples = [at(0, 0), at(1_000, 100), at(2_000, 150), at(3_000, 300), at(4_000, 400), at(5_000, 500)];
    assert.equal(ratesFromSamples(samples, 2_000)["a"], 7_200);
    // A falling stock keeps its real samples
    const falling = [at(0, 500), at(1_000, 400), at(2_000, 250), at(3_000, 300), at(4_000, 100)];
    assert.equal(ratesFromSamples(falling, 2_000)["a"], -5_400);
  });

  it("summarizes runs with sample standard deviation", () => {
    const run = (x: number) => ({ run: 0, ticks: 1, measuredPerHour: { a: x }, samples: [], events: [], wallClockMs: 0 });
    const s = summarize([run(2), run(4), run(6)]);
    assert.equal(s["a"]!.mean, 4);
    assert.equal(s["a"]!.stdev, 2);
  });
});

describe("expectations", () => {
  it("distinguishes a missing measurement from zero, including one incomplete repeat", () => {
    const check = { ...s, expectations: [
      { type: "stock-range", item: "a", min: 0, max: 0 },
      { type: "full-boxes", item: "a", box: "b", itemsPerBox: 64 },
      { type: "rate-at-most", item: "a", perHour: 0 },
    ] as const };
    const good = { ...run({ a: 0 }), samples: [{ tick: 0, stored: { a: 0, b: 0 } }] };
    assert.ok(evaluateExpectations(check, [good]).every(e => e.passed));
    assert.ok(evaluateExpectations(check, [good, { ...run({}), samples: [{ tick: 0, stored: {} }] }]).every(e => !e.passed));
  });
  it("requires recovery support even for interruptions inside service actions", () => {
    const s = scenario(assembly("test", () => {}).resolve(), {
      durationTicks: 200, requires: ["items"], actions: [{ type: "chunk-reload" }],
      service: { everyTicks: 100, collect: [], returnBoxesAt: [0, 0, 0], pause: [{ type: "server-restart" }], resume: [] },
    });
    assert.deepEqual(s.requires, ["items", "chunk-reload", "server-restart"]);
  });
  const run = (rates: Record<string, number>) => ({ run: 0, ticks: 1, measuredPerHour: rates, samples: [], events: [], wallClockMs: 0 });
  const s = scenario(assembly("empty", () => {}).resolve(), {
    durationTicks: 1,
    expectations: [
      { type: "rate-at-least", item: "a", perHour: 10 },
      { type: "rate-at-most", item: "dirt", perHour: 0 },
    ],
  });

  it("checks lower and upper bounds", () => {
    assert.deepEqual(
      evaluateExpectations(s, [run({ a: 12, dirt: 0 })]).map((e) => e.passed),
      [true, true],
    );
    assert.deepEqual(
      evaluateExpectations(s, [run({ a: 8, dirt: 3 })]).map((e) => e.passed),
      [false, false],
    );
  });
  it("counts processed and unprocessed items once, requiring both measurements", () => {
    const check = { ...s, expectations: [{ type: "combined-stock", items: ["paper", "cane"], min: 84, max: 84 }] as const };
    const accepted = (stored: Record<string, number>) =>
      evaluateExpectations(check, [{ ...run({}), samples: [{ tick: 1, stored }] }])[0]!.passed;
    assert.ok(accepted({ paper: 81, cane: 3 }));
    assert.ok(!accepted({ paper: 84 }));
    assert.ok(!accepted({ paper: 81, cane: 2 }));
  });
  it("subtracts crafter stock at tick zero and rejects a missing baseline", () => {
    const check = { ...s, expectations: [{ type: "combined-stock", items: ["paper", "cane"], min: 83, max: 84, change: true }] as const };
    const end = { tick: 1201, stored: { paper: 0, cane: 86 } };
    const accepted = (cane?: number) => evaluateExpectations(check, [{ ...run({}), samples: [
      ...(cane === undefined ? [] : [{ tick: 0, stored: { paper: 0, cane } }]), end,
    ] }])[0]!.passed;
    assert.ok(accepted(3));
    assert.ok(!accepted(4));
    assert.ok(!accepted());
  });

  it("detects a missed shift even if later production makes up the loss", () => {
    const service = { everyTicks: 100, collect: [], returnBoxesAt: [0, 0, 0], pause: [], resume: [] } as const;
    const shifts = scenario(s.assembly, { durationTicks: 200, service, expectations: [
      { type: "shift-range", item: "a", min: 10, max: 10 },
    ] });
    const check = (counts: number[]) => evaluateExpectations(shifts, [{ ...run({}),
      samples: counts.map((a, i) => ({ tick: [0, 50, 101, 201][i]!, stored: { a } })),
    }])[0]!.passed;
    assert.ok(check([5, 9, 15, 25]));
    assert.ok(!check([5, 9, 14, 25]));
    assert.ok(!check([5, 9, 15]));
    const stock = scenario(s.assembly, { durationTicks: 200, service, expectations: [
      { type: "shift-stock", item: "a", counts: [10, 11] },
    ] });
    const taken = (a: number) => ({ ...run({}), samples: [
      { tick: 0, stored: { a: 0 } }, { tick: 101, stored: { a } }, { tick: 201, stored: { a: 11 } },
    ] });
    assert.ok(evaluateExpectations(stock, [taken(10)])[0]!.passed);
    assert.ok(!evaluateExpectations(stock, [taken(9)])[0]!.passed);
    assert.throws(() => scenario(s.assembly, { durationTicks: 200, service: { ...service, collect: [[1, 0, 0]] } }), /output/);
  });

  it("measures one pair of separate arrivals in every run", () => {
    const pair = { ...s, expectations: [{ type: "arrival-pair" as const, item: "a", spacingTicks: 8 }] };
    const arrivals = (counts: number[]) => ({ ...run({}), samples: counts.map((a, i) => ({ tick: 8 * i, stored: { a } })) });
    assert.ok(evaluateExpectations(pair, [arrivals([3, 4, 5])])[0]!.passed);
    for (const counts of [[0, 2], [0, 1], [0, 1, 1, 2], [0, 1, 2, 3]]) {
      assert.ok(!evaluateExpectations(pair, [arrivals([0, 1, 2]), arrivals(counts)])[0]!.passed);
    }
  });

  it("rejects a temporary stock shortage even if the reserve recovers by the last sample", () => {
    const reserve = { ...s, expectations: [{ type: "stock-range" as const, item: "a", min: 38, max: 44 }] };
    const counts = (xs: number[]) => ({ ...run({}), samples: xs.map((a, tick) => ({ tick, stored: { a } })) });
    assert.ok(evaluateExpectations(reserve, [counts([42, 41, 42])])[0]!.passed);
    const delivery = { ...s, expectations: [{ ...reserve.expectations[0]!, at: "end" as const }] };
    assert.ok(evaluateExpectations(delivery, [counts([0, 42])])[0]!.passed);
    for (const xs of [[42, 0], []]) assert.ok(!evaluateExpectations(delivery, [counts([42]), counts(xs)])[0]!.passed);
    for (const xs of [[42, 10, 42], [45], []]) {
      assert.equal(evaluateExpectations(reserve, [counts([42]), counts(xs)])[0]!.passed, false);
    }
  });

  it("checks the content of deliveries even when the number of boxes is correct", () => {
    const delivery = { ...s, expectations: [{ type: "full-boxes" as const, box: "b", item: "p", itemsPerBox: 1728 }] };
    const shipment = (p: number) => ({ ...run({}), samples: [{ tick: 0, stored: { b: 0, p: 0 } }, { tick: 1, stored: { b: 2, p } }] });
    assert.ok(evaluateExpectations(delivery, [shipment(3456)])[0]!.passed);
    assert.ok(!evaluateExpectations(delivery, [shipment(3456), shipment(3455)])[0]!.passed);
  });

  it("allows items on the ground only in the cells it names", () => {
    const ground = { ...s, expectations: [{ type: "no-ground-items" as const, except: [[0, 1, 1] as const] }] };
    const lying = (positions: Array<readonly [number, number, number]>, stacks = positions.length) =>
      ({ ...run({}), events: [{ tick: 1, type: "ground-items" as const, at: positions[0] ?? [0, 0, 0], message: "", data: { items: stacks, stacks, positions } }] });
    assert.ok(evaluateExpectations(ground, [lying([[0, 1, 1]])])[0]!.passed);
    assert.ok(!evaluateExpectations(ground, [lying([[0, 1, 1], [2, 0, 0]])])[0]!.passed);
    // A stack whose cell the backend did not list is never taken as allowed
    assert.ok(!evaluateExpectations(ground, [lying([[0, 1, 1]], 2)])[0]!.passed);
    assert.ok(!evaluateExpectations({ ...s, expectations: [{ type: "no-ground-items" }] }, [lying([[0, 1, 1]])])[0]!.passed);
  });

  it("defaults to placement with updates and storage-port measurement", () => {
    assert.equal(s.placement, "with-updates");
    assert.deepEqual(s.measure, {});
  });
});

describe("test findings in place", () => {
  it("turns events and failed expectations into located diagnostics, once per place", () => {
    const report = {
      schemaVersion: 1 as const,
      scenario: "x",
      backend: "fabric-carpet",
      startedAt: "",
      summary: {},
      passed: false,
      expectations: [{ expectation: { type: "no-ground-items" as const }, passed: false, message: "5 items on the ground." }],
      runs: [
        {
          run: 0,
          ticks: 100,
          measuredPerHour: {},
          samples: [],
          wallClockMs: 1,
          events: [
            { tick: 100, type: "stuck-hopper" as const, at: [1, 2, 3] as const, message: "Backed up: 320 items in a hopper of A#1.", data: { items: 320, instance: "A#1" } },
            { tick: 100, type: "stuck-hopper" as const, at: [1, 2, 3] as const, message: "again", data: {} },
            { tick: 100, type: "ground-items" as const, at: [4, 0, 4] as const, message: "5 item(s)", data: { items: 5, positions: [[4, 0, 4], [5, 0, 4]] } },
          ],
        },
      ],
    };
    const d = reportDiagnostics(report);
    assert.deepEqual(d.map((x) => [x.code, x.at?.join(",") ?? ""]), [
      ["test-backed-up", "1,2,3"],
      ["test-ground-items", "4,0,4"],
      ["test-ground-items", "5,0,4"],
      ["test-expectation", ""],
    ]);
    assert.deepEqual(d.map((x) => x.severity), ["warning", "error", "error", "error"]);
    // A passed test only observed them: buffers fill by design, items ride water streams
    assert.deepEqual(reportDiagnostics({ ...report, passed: true, expectations: [] }).map((x) => x.severity), ["info", "info", "info"]);
    assert.deepEqual(d[0]!.instances, ["A#1"]);
  });
});

describe("steadyFrom", () => {
  const c = { ...DEFAULT_CONVERGE, windowTicks: 400, minTicks: 1_200 };
  // `a` grows slowly for the first 600 ticks, then by 1 per 8 ticks; `box` by one now and then
  const sample = (tick: number) => ({ tick, stored: { a: tick < 600 ? tick / 32 : 18.75 + (tick - 600) / 8, box: Math.floor(tick / 900) } });
  const run = (until: number) => Array.from({ length: until / 200 + 1 }, (_, i) => sample(i * 200));

  it("waits for enough steady windows", () => {
    assert.equal(steadyFrom(run(1_400), 0, c), undefined);
  });

  it("finds the steady part after the start-up, ignoring coarse items", () => {
    assert.equal(steadyFrom(run(1_800), 0, c), 600);
    assert.equal(ratesFromSamples(run(1_800), 600)["a"], 9_000);
  });

  it("is not fooled by the start-up inside its windows", () => {
    assert.equal(steadyFrom(run(1_600), 0, { ...c, minTicks: 1_200 }), undefined);
  });
});

describe("shrink", () => {
  it("removes blocks the test does not need, keeps needed and essential ones, and confirms", async () => {
    const Part = component({ name: "Part" }, (c) => {
      c.block(B.stone()).at([0, 0, 0]); // needed
      c.block(B.stone()).at([1, 0, 0]); // decoration
      c.block(B.glass()).at([2, 0, 0]); // decoration
      c.essential(c.block(B.of("minecraft:cobweb")).at([3, 0, 0]), "rare event");
      c.block(B.hopper().outputTo("down")).at([4, 0, 0]); // not a plain block: never tried
      c.block(B.dropper().outputTo("down")).at([5, 0, 0]); // redstone: never tried
      c.block(B.stone()).below(c.block(B.of("minecraft:redstone_wire")).at([6, 1, 0])); // a support: refused by the checks
    });
    const a = assembly("t", (f) => void f.add(Part).at([0, 0, 0])).resolve();
    const s = scenario(a, { durationTicks: 100, warmupTicks: 0, sampleEveryTicks: 100 });
    let runs = 0;
    const backend: TestBackend = {
      id: "fake",
      capabilities: new Set(),
      unsupported: () => [],
      async run(sc) {
        runs++;
        const ok = sc.assembly.blocks.has("0,0,0");
        return { schemaVersion: 1, scenario: sc.name, backend: "fake", startedAt: "", runs: [], summary: { "minecraft:stone": { mean: ok ? 100 : 10, stdev: 0 } }, expectations: [], passed: true };
      },
    };
    const r = await shrink(backend, s);
    assert.deepEqual(r.removed.map((x) => x.pos.join(",")).sort(), ["1,0,0", "2,0,0"]);
    assert.deepEqual(r.kept.map((x) => x.pos.join(",")).sort(), ["0,0,0", "6,0,0"]);
    assert.deepEqual(r.essential.map((x) => x.pos.join(",")), ["3,0,0"]);
    assert.equal(r.blocksAfter, 6);
    assert.ok(r.kept.some((x) => x.pos.join(",") === "6,0,0" && x.why.startsWith("static check")), "the support stays without a game run");
    assert.equal(runs, 1 + 3 + 1, "baseline, one trial per plain block that passes the checks, confirmation");
  });
});

describe("squeeze", () => {
  const Source = component({ name: "Source" }, (c) => {
    const chest = c.block(B.chest());
    c.output("out", chest.down, { item: "minecraft:cobblestone", rate: { perHour: 9_000, basis: "estimate" } });
  });
  const Store = component({ name: "Store" }, (c) => {
    c.input("in", c.block(B.chest()));
    c.stores("in", 27 * 64, "game-mechanic");
  });
  const design = assembly("far", (f) => {
    const src = f.add(Source, {}, "src").at([0, 3, 0]);
    f.route(src.port("out"), f.add(Store, {}, "dst").at([6, 0, 0]).port("in"));
  });
  const make = (name: string) => (v: DesignVariant) => ({ ...scenario(design.resolve(v), { durationTicks: 100, warmupTicks: 0, sampleEveryTicks: 100 }), name });
  /** Delivers 100/h unless the store is closer than `minX` */
  const backend = (minX: number): TestBackend & { runs: string[] } => {
    const runs: string[] = [];
    return {
      id: "fake",
      capabilities: new Set(),
      unsupported: () => [],
      runs,
      async run(sc) {
        const x = sc.assembly.instances.get("dst")!.origin[0];
        runs.push(`${sc.name}@${x}`);
        return { schemaVersion: 1, scenario: sc.name, backend: "fake", startedAt: "", runs: [], summary: { "minecraft:cobblestone": { mean: x >= minX ? 100 : 50, stdev: 0 } }, expectations: [], passed: true };
      },
    };
  };

  it("tests the smallest box first and falls back to a larger one that keeps the output", async () => {
    const b = backend(3);
    const r = await squeeze(b, [make("main"), make("confirm")]);
    assert.ok(r.plan.checkpoints.length >= 2);
    assert.ok(r.chosen, "a larger checkpoint passes");
    assert.equal(r.trials[0]!.passed, false, "the smallest box delivered less");
    assert.match(r.trials[0]!.why!, /^main: minecraft:cobblestone: 50\/h instead of 100\/h/);
    assert.equal(r.chosen.step, r.trials.at(-1)!.step);
    assert.match(r.chosen.edits[0]!, /^dst: \.at\(\[6, 0, 0\]\) → \.at\(\[[3-5], /);
    assert.deepEqual(b.runs.slice(0, 2), ["main@6", "confirm@6"], "the baseline runs every scenario on the design as written");
  });

  it("plans without game runs when asked, and refuses a factory that ignores the variant", async () => {
    const r = await squeeze(undefined, [make("main")], { staticOnly: true });
    assert.equal(r.trials.length, 0);
    assert.ok(r.plan.checkpoints.length > 0);
    const fixed = () => scenario(design.resolve(), { durationTicks: 100, warmupTicks: 0, sampleEveryTicks: 100 });
    await assert.rejects(squeeze(backend(0), [fixed]), /ignores its argument/);
  });

  it("compares outputs with the baseline within the tolerance", () => {
    const rep = (mean: number, passed = true) => ({ schemaVersion: 1 as const, scenario: "s", backend: "fake", startedAt: "", runs: [], summary: { a: { mean, stdev: 0 } }, expectations: [], passed });
    assert.equal(worseThan(rep(100), rep(98.5), 0.02), undefined);
    assert.match(worseThan(rep(100), rep(97), 0.02)!, /a: 97\/h instead of 100\/h/);
    assert.equal(worseThan(rep(100), rep(100, false), 0.02), "failed");
  });
});
