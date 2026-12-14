import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type Diagnostic, assembly } from "@redstack/core";
import { type TestReport, scenario } from "@redstack/testing";
import {
  type ReleaseReport,
  type ReleaseStep,
  checkStep,
  exitCode,
  formatRelease,
  releaseStatus,
  replayScenario,
  roundTripStep,
  sameBuild,
  scenarioStep,
  schematicSummary,
  selectScenarioNames,
  withTicks,
} from "./release-command.js";

const step = (status: ReleaseStep["status"]): ReleaseStep => ({ kind: "check", name: status, status, detail: "", errors: [], warnings: [] });

function report(passed: boolean): TestReport {
  return {
    schemaVersion: 1,
    scenario: "station",
    backend: "mc-tick",
    startedAt: "2026-12-12T00:00:00Z",
    runs: [{ run: 1, ticks: 6_000, measuredPerHour: { "minecraft:carved_pumpkin": 4_480 }, samples: [], events: [], wallClockMs: 10 }],
    summary: { "minecraft:carved_pumpkin": { mean: 4_480, stdev: 0 }, "*": { mean: 4_480, stdev: 0 } },
    expectations: [{ expectation: { type: "rate-at-least", item: "minecraft:carved_pumpkin", perHour: 4_275 }, passed, message: passed ? "ok" : "4,000/h is below 4,275/h" }],
    passed,
  };
}

describe("release", () => {
  it("fails a check with errors and lists its warnings", () => {
    const diags: Diagnostic[] = [
      { severity: "error", code: "invalid-state", message: "bad" },
      { severity: "warning", code: "leaky-water", message: "leaks" },
      { severity: "info", code: "layout", message: "placed" },
    ];
    const s = checkStep("deepslate", diags);
    assert.equal(s.status, "fail");
    assert.equal(s.errors.length, 1);
    assert.equal(s.warnings.length, 1);
    assert.equal(checkStep("default", diags.slice(1)).status, "pass");
  });

  it("reports a scenario the backend refuses as skipped, never as passed", () => {
    const skipped = scenarioStep({ scenario: "station", backend: "mc-tick", why: ["needs fake-player"] });
    assert.equal(skipped.status, "skip");
    assert.match(skipped.detail, /skipped, needs fabric \(needs fake-player\)/);
    assert.match(scenarioStep({ scenario: "station", backend: "fabric-carpet", why: ["needs villagers"] }).detail, /skipped on fabric-carpet/);
  });

  it("passes or fails a scenario by its report and names the failed expectations", () => {
    const ok = scenarioStep({ scenario: "station", backend: "mc-tick", report: report(true) });
    assert.equal(ok.status, "pass");
    assert.match(ok.detail, /4,480 carved_pumpkin\/h/);
    assert.doesNotMatch(ok.detail, /\*/);
    const bad = scenarioStep({ scenario: "station", backend: "mc-tick", report: report(false) });
    assert.equal(bad.status, "fail");
    assert.deepEqual(bad.errors, ["rate-at-least: 4,000/h is below 4,275/h"]);
  });

  it("aggregates the steps: a failure fails, a skip leaves the release incomplete", () => {
    assert.equal(releaseStatus([step("pass"), step("pass")]), "pass");
    assert.equal(releaseStatus([step("pass"), step("skip")]), "incomplete");
    assert.equal(releaseStatus([step("skip"), step("fail")]), "fail");
    assert.deepEqual([exitCode("pass"), exitCode("fail"), exitCode("incomplete")], [0, 1, 3]);
  });

  it("compares the schematic read back with the design", () => {
    const a = assembly("t", (c) => {
      c.block(B.stone()).at([0, 0, 0]);
      c.block(B.hopper().containing(["minecraft:cobblestone", 18])).at([2, 1, 0]);
    }).resolve();
    const design = schematicSummary(a);
    assert.deepEqual(design, { blocks: 2, size: [3, 2, 1], ids: { "minecraft:stone": 1, "minecraft:hopper": 1 }, handSteps: 1 });
    assert.equal(roundTripStep("x.litematic", 4790, design, design, []).status, "pass");
    const emptied = { ...design, handSteps: 0, ids: { "minecraft:stone": 1, "minecraft:dirt": 1 } };
    const bad = roundTripStep("x.litematic", 4790, design, emptied, ['{"block":"minecraft:copper_bulb"}']);
    assert.equal(bad.status, "fail");
    assert.deepEqual(bad.errors, [
      "dirt: 1 read back, 0 designed",
      "hopper: 0 read back, 1 designed",
      "0 filled containers or set block data read back, 1 designed",
      'lost in conversion: {"block":"minecraft:copper_bulb"}',
    ]);
  });

  it("selects the scenarios named like the design unless names are given", () => {
    const available = ["kelp-farm", "kelp-farm-mirrored", "kelp-farmer", "pumpkin-carving-station"];
    assert.deepEqual(selectScenarioNames(available, "kelp-farm", []), ["kelp-farm", "kelp-farm-mirrored"]);
    assert.deepEqual(selectScenarioNames(available, "kelp-farm", ["kelp-farmer"]), ["kelp-farmer"]);
    assert.throws(() => selectScenarioNames(available, "kelp-farm", ["nope"]), /Unknown scenario "nope"/);
  });

  it("tells the same build apart from another one, whatever the palette", () => {
    const build = (blocks: number) => assembly("b", (c) => { for (let x = 0; x < blocks; x++) c.block(B.stone()).at([x, 0, 0]); }).resolve();
    const restyled = assembly("b", (c) => { c.block(B.of("minecraft:deepslate_bricks")).at([0, 0, 0]); c.block(B.of("minecraft:deepslate_bricks")).at([1, 0, 0]); }).resolve();
    assert.equal(sameBuild(build(2), restyled), false);
    const painted = { ...restyled, blocks: new Map([...restyled.blocks].map(([k, v]) => [k, { ...v, restyledFrom: "minecraft:stone" }])) };
    assert.equal(sameBuild(build(2), painted), true);
    assert.equal(sameBuild(build(2), build(3)), false);
  });

  it("runs a long confirmation for the given ticks without stopping early", () => {
    const base = { ...scenario(assembly("s", (c) => c.block(B.stone()).at([0, 0, 0])).resolve(), { durationTicks: 2_400, warmupTicks: 200 }), converge: { tolerance: 0.03, windows: 3, windowTicks: 1_200, minTicks: 3_600, minUnits: 50 } };
    const long = withTicks(base, 72_000);
    assert.equal(long.durationTicks, 72_000);
    assert.equal(long.converge, undefined);
    assert.throws(() => withTicks(base, 100), /above the warm-up/);
  });

  it("rejects substitute machines, rewired or refilled fixtures and release by measurement alone", () => {
    const build = (block: ReturnType<typeof B.hopper>) => assembly("fixture", c => c.block(block).at([0, 0, 0])).resolve();
    for (const b of [B.of("smoker"), B.hopper().outputTo("north"), B.hopper().containing(["minecraft:stone", 1])]) {
      assert.equal(sameBuild(build(B.hopper()), build(b)), false);
    }
    const measured = scenarioStep({ scenario: "probe", backend: "fabric", report: { ...report(true), expectations: [] } });
    assert.equal(measured.status, "measured");
    assert.equal(releaseStatus([step("pass"), measured]), "incomplete");
  });

  it("uses the exported blocks, keeps the test actions and refuses an unrelated fixture", () => {
    const design = assembly("line", (c) => c.block(B.hopper()).at([-1, 0, 0])).resolve();
    const file = assembly("line", (c) => c.block(B.hopper().with({ enabled: false })).at([-1, 0, 0])).resolve();
    const s = scenario(design, { durationTicks: 30, actions: [{ type: "wait", ticks: 10 }] });
    const replay = replayScenario(s, design, file);
    assert.equal(replay.placement, "strict");
    assert.equal(replay.assembly.blocks.get("-1,0,0")!.block.props.enabled, false);
    assert.deepEqual(replay.actions, s.actions);
    assert.throws(() => replayScenario(s, assembly("empty", () => {}).resolve(), file), /different build/);
  });

  it("prints a warning once, the verdict and the figures", () => {
    const warn = "[warning] leaky-water: leaks";
    const r: ReleaseReport = {
      schemaVersion: 1,
      target: "station.js",
      design: "station",
      look: { decor: false },
      backend: "mc-tick",
      dataVersion: 4790,
      status: "incomplete",
      steps: [
        { ...step("pass"), name: "default", warnings: [warn] },
        { ...step("pass"), name: "deepslate", warnings: [warn] },
        { kind: "scenario", name: "station", status: "skip", detail: "skipped, needs fabric (needs fake-player)", errors: [], warnings: [] },
      ],
      figures: { outputs: { "minecraft:carved_pumpkin": 4_500 }, inputs: { "minecraft:pumpkin": 4_500 }, blocks: 178, handSteps: 4, box: [10, 10, 6], volume: 600, unattendedHours: 5.2, measuredPerHour: {} },
      files: { report: "release.json", testReports: [] },
    };
    const text = formatRelease(r);
    assert.equal(text.split(warn).length - 1, 1);
    assert.match(text, /SKIP  scenario station: skipped, needs fabric/);
    assert.match(text, /out 4,500 carved_pumpkin\/h; in 4,500 pumpkin\/h/);
    assert.match(text, /178 blocks, 4 hand step\(s\), box 10 × 10 × 6 = 600, storage full after 5.2 h/);
    assert.match(text, /^INCOMPLETE: nothing failed, but 1 step\(s\) were skipped/m);
  });
});
