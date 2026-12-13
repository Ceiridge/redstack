import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeTiming, assembly, component, runChecks } from "@redstack/core";
import { adderVectors, BARREL_ROM_WORDS, carryChains, ROM_WORDS } from "./benches.js";
import { COMPACT_SLICE, CompactFullAdder, compactAdder } from "./compact.js";
import { And, Latch, Not, Or, Xor } from "./cells.js";
import { and, circuit, decoder, fullAdder, halfAdder, nor, not, or, placeCells, rom, xor } from "./netlist.js";
import { REGISTER_DELAYS, lineRepeaters, register } from "./register.js";
import { A2B_DELAYS, barrelFill, barrelRom, romCore, romKilled, romLineValues } from "./rom.js";
import type { SignalSample, SignalTraceRequest, SignalTracer } from "@redstack/testing";
import { runTestbench, testbench } from "./testbench.js";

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

describe("compact adder", () => {
  it("tiles slices on a 2-block pitch with no error and only accepted contacts between slices", () => {
    const a = assembly("t", (x) => void x.add(compactAdder(3))).resolve();
    const findings = runChecks(a);
    assert.deepEqual(findings.filter((d) => d.severity === "error").map((d) => d.message), []);
    assert.deepEqual(findings.filter((d) => d.code === "possible-crosstalk" && d.severity !== "info").map((d) => d.message), []);
    // Each slice spans z = 0..2 (its generate torch hangs in the next slice's plane); bit i starts at z = 2i
    assert.equal(Math.max(...[...a.blocks.values()].map((b) => b.pos[2])), 2 * 3);
    assert.equal(COMPACT_SLICE.pitch, 2);
  });

  it("declares one comparator on the carry and the slower torch paths", () => {
    const delays = CompactFullAdder.instantiate().delays!.map((d) => `${d.from}>${d.to}:${d.minTicks}-${d.maxTicks}`);
    assert.deepEqual(delays.sort(), ["a>cout:8-10", "a>sum:18-18", "b>cout:8-10", "b>sum:18-18", "cin>cout:2-2", "cin>sum:12-12"]);
  });

  it("adds 2 game ticks per bit along the carry in the timing analysis", () => {
    const settle = (n: number) => {
      const a = assembly("t", (x) => {
        const d = x.add(compactAdder(n));
        x.expose("cin", d.port("cin"));
        x.expose(`s${n - 1}`, d.port(`s${n - 1}`));
      }).resolve();
      return analyzeTiming(a).ends.find((e) => e.end.label === `s${n - 1}`)!.maxTicks;
    };
    assert.equal(settle(4) - settle(3), 2);
    // a0 to the carry (10), six comparators, carry in to the top sum (12)
    assert.equal(settle(8), 10 + 2 * 6 + 12);
  });

  it("samples wide adders: edge cases, no zero vector, repeatable", () => {
    const v = adderVectors(8, 50);
    assert.ok(!v.includes(0));
    assert.deepEqual(v, adderVectors(8, 50));
    assert.ok(v.includes(1 << 16), "carry in alone");
    assert.ok(v.includes(255 | (255 << 8) | (1 << 16)), "all ones");
    assert.ok(v.every((x) => x < 1 << 17));
  });

  it("takes a whole operand through its bus port with one connect", () => {
    // One buffer per bit, 2 blocks apart, whose output cells are the adder's b input blocks (row 3, z = 2i + 1)
    const Drivers = component({ name: "Drivers", description: "four buffers on a 2-block pitch", status: "draft" }, (c) => {
      const d = [0, 1, 2, 3].map((i) => c.add(Or, undefined, `d${i}`).at([0, 0, 2 * i]));
      c.bus("out", d.map((b) => b.port("out")));
    });
    const a = assembly("t", (x) => {
      const adder = x.add(compactAdder(4), undefined, "adder").at([0, 0, 0]);
      const row = x.add(Drivers, undefined, "row").at([-2, 3, 1]);
      x.connect(row.port("out"), adder.port("b"));
    }).resolve();
    assert.deepEqual(runChecks(a).filter((d) => d.severity === "error").map((d) => d.message), []);
    const into = a.connections.filter((c) => c.from.instanceId.startsWith("row/")).map((c) => `${c.from.instanceId}>${c.to.instanceId}.${c.to.port}`);
    assert.deepEqual(into, [0, 1, 2, 3].map((i) => `row/d${i}>adder/bit${i}.b`));
  });
});

describe("register", () => {
  it("tiles low and high bits on a 2-block pitch with no error and no contact warnings", () => {
    for (const n of [1, 4, 9]) {
      const a = assembly("t", (x) => void x.add(register(n))).resolve();
      const findings = runChecks(a);
      assert.deepEqual(findings.filter((d) => d.severity === "error").map((d) => d.message), [], `${n} bits`);
      // Open ports aside (the test leaves d, q and we unwired)
      assert.deepEqual(findings.filter((d) => d.severity === "warning" && d.code !== "unconnected-port").map((d) => `${d.code}: ${d.message}`), [], `${n} bits`);
    }
  });

  it("has its d and q ports at one height on both kinds of bit, so its buses line up with other tiles", () => {
    const t = register(4).instantiate();
    assert.deepEqual(t.portView.get("d")!.cells, [0, 1, 2, 3].map((i) => [0, 0, 2 * i]));
    assert.deepEqual(t.portView.get("q")!.cells, [0, 1, 2, 3].map((i) => [8, 0, 2 * i]));
    assert.equal(t.portView.get("q")!.kind, "bus");
  });

  it("drives the compact adder's a bus with one connect, without contact warnings", () => {
    const a = assembly("t", (x) => {
      const adder = x.add(compactAdder(4), undefined, "adder").at([0, 0, 0]);
      // q (8, 0, 2i) lands on the adder's a blocks (0, 0, 2i + 1)
      const reg = x.add(register(4), undefined, "reg").at([-8, 0, 1]);
      x.connect(reg.port("q"), adder.port("a"));
    }).resolve();
    const findings = runChecks(a);
    assert.deepEqual(findings.filter((d) => d.severity === "error").map((d) => d.message), []);
    assert.deepEqual(findings.filter((d) => d.code === "possible-crosstalk" && d.severity !== "info").map((d) => d.message), []);
    assert.deepEqual(a.connections.filter((c) => c.from.instanceId.startsWith("reg/bit")).map((c) => c.to.instanceId), [0, 1, 2, 3].map((i) => `adder/bit${i}`));
  });

  it("refreshes a hold line only where a branch would get no power", () => {
    // Bottom line from z = -1: branches at 2, 6, 10 reach (15 - 11 - 2 = 2); 14 needs a repeater in front of it
    assert.deepEqual(lineRepeaters(-1, [2, 6, 10]), []);
    assert.deepEqual(lineRepeaters(-1, [2, 6, 10, 14, 18, 22, 26, 30]), [13, 29]);
    // Top line from z = -2: 4 and 8 reach, 12 does not
    assert.deepEqual(lineRepeaters(-2, [4, 8, 12, 16]), [11]);
  });

  it("declares d → q equal on both kinds of bit and adds the line repeaters to we → q", () => {
    assert.equal(REGISTER_DELAYS.dToQ, REGISTER_DELAYS.dToQHigh);
    const timing = (n: number) => {
      const a = assembly("t", (x) => {
        const r = x.add(register(n));
        x.expose("we", r.port("we"));
        for (let i = 0; i < n; i++) x.expose(`q${i}`, r.port(`q${i}`));
      }).resolve();
      return Object.fromEntries(analyzeTiming(a).ends.map((e) => [e.end.label, e.from.find((f) => f.from.label === "we")!.maxTicks]));
    };
    // Low bits: a torch and the bottom line; high bits: three torches and the top line; bit 5 behind a top repeater
    assert.deepEqual(timing(6), { q0: 12, q1: 14, q2: 12, q3: 14, q4: 12, q5: 16 });
  });
});

describe("barrel ROM", () => {
  it("fills each word's barrel with the fewest items for its strength", () => {
    // Unstackable wooden shovels by default: 1 item per slot, 27 for a full barrel; 210 for every strength once
    assert.deepEqual([0, 1, 2, 8, 15].map((v) => barrelFill(v)), [0, 1, 2, 14, 27]);
    assert.equal(Array.from({ length: 16 }, (_, v) => barrelFill(v)).reduce((a, b) => a + b, 0), 210);
    assert.deepEqual([0, 1, 2, 8, 15].map((v) => barrelFill(v, "minecraft:cobblestone")), [0, 1, 124, 864, 1728]);
    assert.throws(() => romCore([1, 2, 3]), /not a power of 2/);
    assert.throws(() => romCore([1, 16]), /not 0–15/);
  });

  it("decodes the address as a signal strength: exactly the addressed word is alive", () => {
    // 16 words, address 6 (a0 = 0, a1 = 1, a2 = 1): x_0 = 15 - 8 = 7 on the west line, 0 on the east line
    assert.deepEqual(romLineValues(4, 6, "west"), [7, 5, 3, 1, 0, 0, 0, 0]);
    assert.deepEqual(romLineValues(4, 6, "east"), [0, 0, 0, 0, 0, 0, 0, 0]);
    for (const k of [1, 2, 3, 4]) {
      for (let a = 0; a < 1 << k; a++) {
        const alive = ["west", "east"].flatMap((side, s) => romLineValues(k, a, side as "west" | "east").flatMap((x, j) => (romKilled(x) ? [] : [2 * j + s])));
        assert.deepEqual(alive, [a], `k = ${k}, address ${a}`);
      }
    }
  });

  it("builds 4 and 16 words without errors or warnings, every barrel with a fill note", () => {
    for (const words of [BARREL_ROM_WORDS.slice(0, 4), BARREL_ROM_WORDS]) {
      const a = assembly("t", (x) => void x.add(barrelRom(words))).resolve();
      const findings = runChecks(a).filter((d) => d.severity !== "info" && d.code !== "unconnected-port");
      assert.deepEqual(findings.map((d) => `${d.code}: ${d.message}`), [], `${words.length} words`);
    }
  });

  it("declares the slowest read: address head, line, the word chain and three decoder stages", () => {
    const a = assembly("t", (x) => {
      const r = x.add(barrelRom(BARREL_ROM_WORDS));
      for (let i = 0; i < 4; i++) x.expose(`a${i}`, r.port(`a${i}`));
      for (let b = 0; b < 4; b++) x.expose(`b${b}`, r.port(`b${b}`));
    }).resolve();
    const settle = Object.fromEntries(analyzeTiming(a).ends.map((e) => [e.end.label, e.maxTicks]));
    // b0 is last: three stages of at most A2B_DELAYS.passMax after the word chain
    assert.equal(settle["b0"]! - settle["b3"]!, 3 * A2B_DELAYS.passMax + 2 - A2B_DELAYS.toBit);
    assert.equal(settle["b0"], 114);
  });
});

describe("testbench", () => {
  it("the reference gets the inputs of every step before, oldest first", async () => {
    const seen: string[] = [];
    // A tracer that reports every probe off: only the reference's arguments matter here
    const tracer: SignalTracer = {
      id: "fake",
      traceSignals: async (reqs: readonly SignalTraceRequest[]) => reqs.map((r) => r.ticks.map((tick): SignalSample => ({ tick, powered: r.probes.map(() => false) }))),
    };
    const tb = testbench("history", Not, {
      inputs: ["in"],
      outputs: ["out"],
      reference: (x, _prev, history) => {
        seen.push(`${history.map((h) => Number(h["in"])).join("")}>${Number(x["in"])}`);
        return { out: false };
      },
    });
    await runTestbench(tb, tracer, { sequence: [1, 0, 1] });
    // Case 3 (step 1, 0, then 1) replays the history: the start, then the steps before with their own histories
    assert.ok(seen.includes(">0") && seen.includes(">1") && seen.includes("1>0") && seen.includes("10>1"), seen.join(" "));
  });

  it("asks for a fresh placement per case only in a sequence (a counter must not count earlier cases' edges)", async () => {
    const fresh: Array<boolean | undefined> = [];
    const tracer: SignalTracer = {
      id: "fake",
      traceSignals: async (reqs: readonly SignalTraceRequest[]) => {
        fresh.push(...reqs.map((r) => r.fresh));
        return reqs.map((r) => r.ticks.map((tick): SignalSample => ({ tick, powered: r.probes.map(() => false) })));
      },
    };
    const tb = testbench("fresh", Not, { inputs: ["in"], outputs: ["out"], reference: () => ({ out: false }) });
    await runTestbench(tb, tracer, { sequence: [1, 0, 1] });
    assert.deepEqual(fresh, [true, true, true]);
    fresh.length = 0;
    await runTestbench(tb, tracer);
    assert.deepEqual(fresh, [undefined, undefined]);
  });
});
