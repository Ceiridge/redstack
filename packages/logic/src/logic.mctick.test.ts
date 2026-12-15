import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { McTickBackend, defaultBinary } from "@redstack/backend-mctick";
import { BENCHES, registerFileBench } from "./benches.js";
import { Not } from "./cells.js";
import { formatBenchReport, restStateMismatches, runTestbench, testbench } from "./testbench.js";

/**
 * Every cell's truth table and delays, measured on mc-tick. The 4-bit adder takes half a minute; run it with
 * `redstack test packages/logic/dist/benches/logic-benches.js ripple-adder-4 --backend mc-tick`.
 */
const QUICK = ["not", "or", "fanout", "and", "xor", "latch", "half-adder", "full-adder", "decoder", "rom", "compact-full-adder", "register-4", "dff"];
/** Designs whose declared delays are bounds (the measured range lies inside, but need not touch an end): the ROM */
const BOUNDED = ["barrel-rom-4"];
/** Designs saved in their state at rest (all inputs off). Not yet: the gate decoder and ROM, the compact adder, the barrel ROM */
const AT_REST = ["not", "or", "fanout", "and", "xor", "latch", "dff", "half-adder", "full-adder", "ripple-adder-4", "register-1", "register-4", "register-8", "register-file-2x4", "register-file-4x4"];

describe("logic cells on mc-tick", { skip: !existsSync(defaultBinary()) && "native tool not built (pnpm mctick:build)" }, () => {
  for (const name of QUICK) {
    it(`${name}: outputs match the reference, delays match the timing analysis`, async () => {
      const spec = BENCHES[name]!;
      const report = await runTestbench(spec.make(), new McTickBackend(), spec.run);
      assert.ok(report.passed, formatBenchReport(report));
      assert.ok(report.paths.every((p) => p.measuredMin === undefined || (p.measuredMin === p.declaredMin || p.measuredMax === p.declaredMax)), formatBenchReport(report));
    });
  }

  for (const name of BOUNDED) {
    it(`${name}: outputs match the reference, delays lie within the timing analysis`, async () => {
      const spec = BENCHES[name]!;
      const report = await runTestbench(spec.make(), new McTickBackend(), spec.run);
      assert.ok(report.passed, formatBenchReport(report));
    });
  }

  // A repeater placed by a command keeps its saved state: the register file's decoder chains, saved off, left
  // register 1 selected and write-enabled on Fabric until the address bits first toggled (docs/experiments/logic-cells.md)
  for (const name of AT_REST) {
    it(`${name}: every torch and diode is saved in its state at rest`, async () => {
      assert.deepEqual(await restStateMismatches(BENCHES[name]!.make(), new McTickBackend()), []);
    });
  }
  for (const [k, n] of [[8, 4], [4, 8]] as const) {
    it(`register file ${k} × ${n}: every torch and diode is saved in its state at rest`, async () => {
      assert.deepEqual(await restStateMismatches(registerFileBench(k, n), new McTickBackend()), []);
    });
  }

  it("fails loudly on a wrong reference, with the input change and both levels", async () => {
    // An inverter checked against a buffer's truth table
    const report = await runTestbench(testbench("not-as-buffer", Not, { inputs: ["in"], outputs: ["out"], reference: (x) => ({ out: !!x["in"] }) }), new McTickBackend());
    assert.equal(report.passed, false);
    assert.match(report.failures[0]!, /^out after in=0 → in=1: expected 1, measured 0 \(levels from tick 0: 1100+\)\.$/);
  });
});
