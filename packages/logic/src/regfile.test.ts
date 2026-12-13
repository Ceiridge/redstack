import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runChecks } from "@redstack/core";
import { registerFileBench, registerFileInputs, registerFileSequence } from "./benches.js";
import { REGFILE, killLineRepeaters, registerFile, registerFileModel } from "./regfile.js";
import type { Bits } from "./testbench.js";

const bitsOf = (names: readonly string[], v: number): Bits => Object.fromEntries(names.map((n, i) => [n, ((v >> i) & 1) === 1]));

describe("register file", () => {
  it("model: writes while we is on, reads register ra (the new word while it is written)", () => {
    const s = (d: number, wa: number, we: boolean, ra: number) => ({ d0: !!(d & 1), d1: !!(d & 2), wa0: wa === 1, we, ra0: ra === 1 });
    assert.deepEqual(registerFileModel(2, 2, [s(3, 1, false, 1)]), { words: [0, 0], q: 0 });
    assert.deepEqual(registerFileModel(2, 2, [s(3, 1, false, 1), s(3, 1, true, 1)]), { words: [0, 3], q: 3 });
    assert.deepEqual(registerFileModel(2, 2, [s(3, 1, true, 0), s(2, 0, false, 0), s(2, 0, true, 1)]), { words: [2, 3], q: 3 });
  });

  it("sequence: d and wa never change as we rises or falls, wa never while we is on; every register written and read", () => {
    for (const [k, n] of [[2, 4], [4, 4], [8, 3]] as const) {
      const names = registerFileInputs(k, n);
      const seq = registerFileSequence(k, n).map((v) => bitsOf(names, v));
      const pick = (b: Bits, re: RegExp) => names.filter((x) => re.test(x)).map((x) => b[x]).join();
      seq.forEach((b, i) => {
        const prev = seq[i - 1] ?? bitsOf(names, 0);
        if (b["we"] !== prev["we"]) assert.equal(pick(b, /^(d|wa)\d/), pick(prev, /^(d|wa)\d/), `step ${i}: d or wa changes as we ${b["we"] ? "rises" : "falls"}`);
        if (b["we"] && prev["we"]) assert.equal(pick(b, /^wa\d/), pick(prev, /^wa\d/), `step ${i}: wa changes while we is on`);
      });
      const num = (b: Bits, p: string) => names.filter((x) => x.startsWith(p)).reduce((s, x, j) => s + (b[x] ? 1 << j : 0), 0);
      const written = new Set(seq.filter((b) => b["we"]).map((b) => num(b, "wa")));
      const read = new Set(seq.map((b) => num(b, "ra")));
      assert.equal(written.size, k);
      assert.equal(read.size, k);
    }
  });

  it("kill lines get a repeater only where an even plane would get no power", () => {
    assert.deepEqual(killLineRepeaters(4), []);
    assert.deepEqual(killLineRepeaters(7), []);
    const reps = killLineRepeaters(16);
    assert.ok(reps.length >= 1 && reps.every((z) => z % 2 === 1), String(reps));
  });

  it("builds without errors; d and q are buses on the 2-block pitch, one row each", () => {
    for (const [k, n] of [[2, 1], [4, 4], [8, 2]] as const) {
      const t = registerFile(k, n).instantiate();
      assert.deepEqual(t.diagnostics.filter((d) => d.severity === "error"), [], `${k}x${n}`);
      for (const bus of ["d", "q"]) {
        const cells = t.portView.get(bus)!.cells;
        assert.equal(cells.length, n);
        cells.forEach((c, i) => assert.deepEqual(c, [bus === "d" ? REGFILE.dataTower : REGFILE.q, bus === "d" ? 0 : REGFILE.pitch * (k - 1), 2 * i]));
      }
      for (const p of ["we", ...Array.from({ length: Math.log2(k) }, (_, j) => [`wa${j}`, `ra${j}`]).flat()]) assert.ok(t.portView.has(p), p);
    }
  });

  it("bench: builds, and its timing analysis bounds every read", () => {
    const tb = registerFileBench(2, 2);
    assert.deepEqual(runChecks(tb.assembly).filter((d) => d.severity === "error"), []);
    assert.ok(tb.settleTicks > 0);
  });

});
