import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Dff } from "./cells.js";
import { circuit, dff, not } from "./netlist.js";
import { type YosysCell, type YosysJson, YOSYS_CELLS, evaluateCircuit, importYosys } from "./yosys.js";

/** A module with inputs a, b, s, one cell of `type` on them and output y */
function oneCell(type: string, pins: Record<string, number>): YosysJson {
  const cell: YosysCell = { type, connections: Object.fromEntries(Object.entries(pins).map(([p, n]) => [p, [n]])) };
  return {
    modules: {
      m: {
        ports: { a: { direction: "input", bits: [2] }, b: { direction: "input", bits: [3] }, s: { direction: "input", bits: [4] }, y: { direction: "output", bits: [5] } },
        cells: { c: cell },
      },
    },
  };
}

const truth = (json: YosysJson) => {
  const c = importYosys(json);
  return Array.from({ length: 8 }, (_, v) => Number(evaluateCircuit(c, { a: !!(v & 1), b: !!(v & 2), s: !!(v & 4) }).outputs["y"]));
};

describe("Yosys import", () => {
  it("maps every supported single-bit cell to gates with the same truth table", () => {
    // Inputs (a, b, s) count up from 000: a is bit 0
    const ab = { A: 2, B: 3, Y: 5 };
    assert.deepEqual(truth(oneCell("$_NOT_", { A: 2, Y: 5 })), [1, 0, 1, 0, 1, 0, 1, 0]);
    assert.deepEqual(truth(oneCell("$_BUF_", { A: 2, Y: 5 })), [0, 1, 0, 1, 0, 1, 0, 1]);
    assert.deepEqual(truth(oneCell("$_AND_", ab)), [0, 0, 0, 1, 0, 0, 0, 1]);
    assert.deepEqual(truth(oneCell("$_OR_", ab)), [0, 1, 1, 1, 0, 1, 1, 1]);
    assert.deepEqual(truth(oneCell("$_XOR_", ab)), [0, 1, 1, 0, 0, 1, 1, 0]);
    assert.deepEqual(truth(oneCell("$_NAND_", ab)), [1, 1, 1, 0, 1, 1, 1, 0]);
    assert.deepEqual(truth(oneCell("$_NOR_", ab)), [1, 0, 0, 0, 1, 0, 0, 0]);
    assert.deepEqual(truth(oneCell("$_XNOR_", ab)), [1, 0, 0, 1, 1, 0, 0, 1]);
    // Y = S ? B : A
    assert.deepEqual(truth(oneCell("$_MUX_", { A: 2, B: 3, S: 4, Y: 5 })), [0, 1, 0, 1, 0, 0, 1, 1]);
    assert.deepEqual(YOSYS_CELLS.length, 10);
  });

  it("maps $_NOR_ to one torch cell and $_MUX_ to two ANDs, an inverter and an OR", () => {
    assert.deepEqual(importYosys(oneCell("$_NOR_", { A: 2, B: 3, Y: 5 })).gates.map((g) => g.kind), ["not"]);
    assert.deepEqual(importYosys(oneCell("$_MUX_", { A: 2, B: 3, S: 4, Y: 5 })).gates.map((g) => g.kind).sort(), ["and", "and", "not", "or"]);
  });

  it("turns $_DFF_P_ into flip-flops whose next state comes from the logic behind them (a 2-bit counter)", () => {
    const json: YosysJson = {
      modules: {
        counter2: {
          ports: { clk: { direction: "input", bits: [2] }, q: { direction: "output", bits: [3, 4] } },
          cells: {
            n0: { type: "$_NOT_", connections: { A: [3], Y: [5] } },
            n1: { type: "$_XOR_", connections: { A: [4], B: [3], Y: [6] } },
            f0: { type: "$_DFF_P_", connections: { C: [2], D: [5], Q: [3] } },
            f1: { type: "$_DFF_P_", connections: { C: [2], D: [6], Q: [4] } },
          },
        },
      },
    };
    const c = importYosys(json);
    assert.deepEqual(c.gates.filter((g) => g.kind === "dff").map((g) => g.inputs.map((i) => i.port)), [["d", "clk"], ["d", "clk"]]);
    let state: Record<string, boolean> = {};
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = evaluateCircuit(c, { clk: false }, state);
      seen.push(Number(r.outputs["q0"]) + 2 * Number(r.outputs["q1"]));
      state = { ...r.next };
    }
    assert.deepEqual(seen, [0, 1, 2, 3, 0]);
    // Flip-flops are level 1: the logic after them starts again, so the feedback is no loop
    assert.ok([...c.withFanout().levels().values()].every((l) => l >= 1));
  });

  it("fails loudly on constants, unknown cells, loops without a flip-flop and undriven nets", () => {
    assert.throws(() => importYosys({ modules: { m: { ports: { y: { direction: "output", bits: ["1"] } }, cells: {} } } }), /constant "1"/);
    assert.throws(() => importYosys(oneCell("$_DFF_N_", { C: 2, D: 3, Q: 5 })), /\$_DFF_N_ is not supported.*abc -g/);
    const loop: YosysJson = {
      modules: { m: { ports: { y: { direction: "output", bits: [5] } }, cells: { x: { type: "$_NOT_", connections: { A: [5], Y: [5] } } } } },
    };
    assert.throws(() => importYosys(loop), /loop without a flip-flop/);
    assert.throws(() => importYosys(oneCell("$_NOT_", { A: 9, Y: 5 })), /net 9, which nothing drives/);
    assert.throws(() => importYosys({ modules: { a: { ports: {}, cells: {} }, b: { ports: {}, cells: {} } } }), /name the top one/);
  });
});

describe("circuits with flip-flops", () => {
  it("place the logic as its own circuit, flip-flops east of it, the clock through a fan-out chain", () => {
    const c = circuit("toggle");
    const clk = c.input("clk");
    const ff = c.flipFlop("q");
    ff.connect(not(ff.q), clk);
    c.output("q", ff.q);
    const t = c.component().instantiate();
    assert.deepEqual(t.diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []);
    const ids = t.children.map((ch) => ch.id).filter((id) => !id.startsWith("Wire"));
    assert.deepEqual(ids.sort(), ["clk0", "ff0", "ff0-q", "logic"]);
    assert.deepEqual([...t.portView.keys()].sort(), ["clk", "q"]);
  });

  it("refuse two clocks, a clock that also feeds logic and an unconnected flip-flop", () => {
    const two = circuit("two");
    const [a, b, d] = [two.input("a"), two.input("b"), two.input("d")];
    two.output("x", dff(d, a));
    two.output("y", dff(d, b));
    assert.throws(() => two.component(), /share one clock/);
    const mixed = circuit("mixed");
    const k = mixed.input("clk");
    mixed.output("x", dff(not(k), k));
    assert.throws(() => mixed.component(), /also feeds logic/);
    const open = circuit("open");
    open.input("clk");
    open.output("q", open.flipFlop("q").q);
    assert.throws(() => open.withFanout(), /not connected/);
  });

  it("declare clk → out of the Dff cell from the game tables: repeater, torch, lock off, data repeater", () => {
    assert.deepEqual(Dff.instantiate().delays!.map((x) => `${x.from}>${x.to}:${x.maxTicks}`), ["clk>out:8"]);
  });
});
