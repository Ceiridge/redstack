import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeTiming, assembly, runChecks } from "@redstack/core";
import { carryChains, ROM_WORDS } from "./benches.js";
import { And, Latch, Not, Xor } from "./cells.js";
import { and, circuit, decoder, fullAdder, halfAdder, nor, not, or, placeCells, rom, xor } from "./netlist.js";
import { testbench } from "./testbench.js";

describe("netlists", () => {
  it("record one gate per call, nets wired into a port are ORed", () => {
    const c = circuit("n");
    const [a, b, d] = [c.input("a"), c.input("b"), c.input("d")];
    c.output("x", nor(a, b, d));
    c.output("y", and(a, b, d));
    assert.deepEqual(c.gates.map((g) => g.kind), ["not", "and", "and"]);
    assert.equal(c.gates[0]!.inputs[0]!.nets.length, 3);
  });

  it("add fan-out cells where a net has more readers than its driver has outputs", () => {
    const c = circuit("half");
    const [s, k] = halfAdder(c.input("a"), c.input("b"));
    c.output("sum", s);
    c.output("carry", k);
    const net = c.withFanout();
    // a and b each feed the XOR and the AND: one fanout cell each
    assert.equal(net.gates.filter((g) => g.kind === "fanout").length, 2);
    assert.equal(net.gates.filter((g) => g.kind !== "fanout").length, 2);
  });

  it("buffer an output that a cell before the last column drives", () => {
    const c = circuit("early");
    const a = c.input("a");
    const n = not(a);
    c.output("early", n);
    c.output("late", not(not(n)));
    const net = c.withFanout();
    const buffer = net.gates.find((g) => g.output.name === "early-buffer");
    assert.ok(buffer?.last, "the early output gets a buffer in the last column");
  });

  it("refuse loops, signals of another circuit and unread inputs", () => {
    const c1 = circuit("one");
    const c2 = circuit("two");
    assert.throws(() => xor(c1.input("a"), c2.input("b")), /different circuits/);
    const c3 = circuit("three");
    c3.input("unused");
    c3.output("y", not(c3.input("x")));
    assert.throws(() => c3.component().instantiate(), /"unused" is read by nothing/);
  });

  it("build a ROM from data: a decoder and one wired OR per data bit", () => {
    const c = circuit("rom");
    const a = [c.input("a0"), c.input("a1")];
    const d = rom(a, ROM_WORDS, 2);
    assert.equal(d.length, 2);
    // 2 inverters, 4 word lines, 2 data ORs
    assert.deepEqual(c.gates.map((g) => g.kind).sort(), ["not", "not", "not", "not", "not", "not", "or", "or"]);
    assert.throws(() => rom(a, [0, 0, 0, 1], 2), /data bit 1 is 0 in every word/);
    assert.throws(() => rom(a, [1, 2], 2), /need 4 words/);
    assert.equal(decoder(a).length, 4);
  });
});

describe("placement", () => {
  it("puts one logic level per column, in order, without overlaps", () => {
    const c = circuit("fa");
    const [s, k] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
    c.output("sum", s);
    c.output("cout", k);
    const net = c.withFanout();
    const placed = placeCells(net, { columnGap: 5, rowGap: 2 });
    assert.equal(placed.length, net.gates.length);
    const levels = net.levels();
    for (const p of placed) for (const q of placed) {
      if ((levels.get(p.gate.id) ?? 0) < (levels.get(q.gate.id) ?? 0) && !q.gate.last) assert.ok(p.at[0] < q.at[0], `${p.id} before ${q.id}`);
    }
    // Deterministic
    assert.deepEqual(placeCells(net, { columnGap: 5, rowGap: 2 }).map((p) => p.at), placed.map((p) => p.at));
  });

  it("routes a full adder without findings", () => {
    const c = circuit("fa");
    const [s, k] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
    c.output("sum", s);
    c.output("cout", k);
    const a = assembly("fa", (x) => void x.add(c.component())).resolve();
    assert.deepEqual(runChecks(a).filter((d) => d.severity === "error").map((d) => d.message), []);
  });
});

describe("cells and timing", () => {
  it("declare their delays from the game tables", () => {
    const delays = (t: typeof Not) => t.instantiate().delays!.map((d) => `${d.from}→${d.to}:${d.minTicks}`);
    assert.deepEqual(delays(Not), ["in→out:2", "in→outN:2", "in→outS:2"]);
    assert.deepEqual(delays(And).filter((d) => d.includes("→out:")), ["a→out:4", "b→out:4"]);
    assert.deepEqual(delays(Xor), ["a→out:6", "b→out:6"]);
    assert.deepEqual(delays(Latch), ["d→out:2", "hold→out:4"]);
  });

  it("a bench's settle time is the cell's delay plus its wires'", () => {
    const tb = testbench("xor", Xor, { inputs: ["a", "b"], outputs: ["out"], reference: (x) => ({ out: x["a"] !== x["b"] }) });
    const wire = (id: string) => tb.assembly.instances.get(id)!.template.params["delayTicks"] as number;
    assert.equal(tb.settleTicks, Math.max(wire("wire-a"), wire("wire-b")) + 6 + wire("wire-out"));
    assert.equal(analyzeTiming(tb.assembly).ends.length, 1);
  });

  it("a full adder's carry reaches cout along paths of different delay: a glitch warning", () => {
    const c = circuit("fa");
    const [s, k] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
    c.output("sum", s);
    c.output("cout", k);
    const a = assembly("fa", (x) => {
      const fa = x.add(c.component());
      for (const p of ["a", "b", "cin", "sum", "cout"]) x.expose(p, fa.port(p));
    }).resolve();
    const glitches = runChecks(a).filter((d) => d.code === "timing-glitch");
    assert.ok(glitches.some((d) => /^cout: .*a \(\d+, \d+\).* along paths of different delay/.test(d.message)), glitches.map((d) => d.message).join("\n"));
    assert.ok(runChecks(a).some((d) => d.code === "timing" && /sum settles after \d+ game ticks/.test(d.message)));
  });

  it("names the adder's slowest carry chains", () => {
    // a = 1111, b = 0000, cin rises: bits 0–3 are a, 4–7 b, 8 cin
    assert.deepEqual(carryChains(4)[0], [0b1111, 0b1_0000_1111]);
    void or;
  });
});
