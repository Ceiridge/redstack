/**
 * The testbench of every cell and of the composed circuits: what `redstack test <module> --backend mc-tick` runs
 * from a module's `benches` export, and the measured delays in docs/LOGIC.md come from.
 */

import { rippleAdder } from "./adders.js";
import { And, Fanout, Latch, Not, Or, Xor } from "./cells.js";
import { circuit, decoder, fullAdder, halfAdder, rom } from "./netlist.js";
import { type Bits, type RunOptions, type Testbench, testbench } from "./testbench.js";

/** A bench and how to run it */
export interface BenchSpec {
  readonly make: () => Testbench;
  readonly run?: RunOptions;
}

const bit = (b: Bits, name: string) => (b[name] ? 1 : 0);
/** The number formed by `prefix0`, `prefix1`, … */
const word = (b: Bits, prefix: string, n: number) => Array.from({ length: n }, (_, i) => bit(b, `${prefix}${i}`) << i).reduce((x, y) => x + y, 0);

/** Words of the example ROM, address 0 first, bit 0 first */
export const ROM_WORDS: readonly number[] = [0b10, 0b01, 0b11, 0b10];

export function adderBench(n: number): Testbench {
  const inputs = [...Array.from({ length: n }, (_, i) => `a${i}`), ...Array.from({ length: n }, (_, i) => `b${i}`), "cin"];
  const outputs = [...Array.from({ length: n }, (_, i) => `s${i}`), "cout"];
  return testbench(`ripple-adder-${n}`, rippleAdder(n), {
    inputs,
    outputs,
    reference: (x) => {
      const t = word(x, "a", n) + word(x, "b", n) + bit(x, "cin");
      return Object.fromEntries([...Array.from({ length: n }, (_, i) => [`s${i}`, ((t >> i) & 1) === 1]), ["cout", t >> n === 1]]);
    },
  });
}

/**
 * The longest carry chains of an n-bit adder, as [from, to] vectors (a bits, then b bits, then cin): cin rising
 * with a = 1…1, b = 0 (it ripples through every bit); a0 rising with b0 = 1 (bit 0 generates); a0 rising with
 * b0 = 0 and cin = 1 (bit 0 starts to propagate the carry in: the slowest path, through a0 ⊕ b0).
 */
export function carryChains(n: number): Array<readonly [number, number]> {
  const a = (1 << n) - 1;
  const cin = 1 << (2 * n);
  const generate = (a & ~1) | (1 << n);
  const propagate = (a & ~1) | cin;
  return [
    [a, a | cin],
    [generate, generate | 1],
    [propagate, propagate | 1],
  ];
}

export const BENCHES: Readonly<Record<string, BenchSpec>> = {
  not: { make: () => testbench("not", Not, { inputs: ["in"], outputs: ["out"], reference: (x) => ({ out: !x["in"] }) }) },
  // Two wires into the one input block: the wired OR
  or: { make: () => testbench("or", Or, { inputs: [{ name: "a", port: "in" }, { name: "b", port: "in" }], outputs: ["out"], reference: (x) => ({ out: !!(x["a"] || x["b"]) }) }) },
  fanout: {
    make: () => testbench("fanout", Fanout, { inputs: ["in"], outputs: ["out", "outN", "outS"], reference: (x) => ({ out: !!x["in"], outN: !!x["in"], outS: !!x["in"] }) }),
  },
  and: { make: () => testbench("and", And, { inputs: ["a", "b"], outputs: ["out"], reference: (x) => ({ out: !!x["a"] && !!x["b"] }) }) },
  xor: { make: () => testbench("xor", Xor, { inputs: ["a", "b"], outputs: ["out"], reference: (x) => ({ out: x["a"] !== x["b"] }) }) },
  latch: {
    make: () => testbench("latch", Latch, { inputs: ["d", "hold"], outputs: ["out"], reference: (x, prev) => ({ out: x["hold"] ? !!prev["out"] : !!x["d"] }) }),
    // d = bit 0, hold = bit 1: follow, hold 1, change d under hold, release, follow, hold 0, change d, release
    run: { sequence: [0b01, 0b11, 0b10, 0b00, 0b01, 0b00, 0b10, 0b11, 0b01, 0b00, 0b10, 0b00] },
  },
  "half-adder": {
    make: () => {
      const c = circuit("half-adder");
      const [s, k] = halfAdder(c.input("a"), c.input("b"));
      c.output("sum", s);
      c.output("carry", k);
      return testbench("half-adder", c.component(), { inputs: ["a", "b"], outputs: ["sum", "carry"], reference: (x) => ({ sum: x["a"] !== x["b"], carry: !!x["a"] && !!x["b"] }) });
    },
  },
  "full-adder": {
    make: () => {
      const c = circuit("full-adder");
      const [s, k] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
      c.output("sum", s);
      c.output("cout", k);
      return testbench("full-adder", c.component(), {
        inputs: ["a", "b", "cin"],
        outputs: ["sum", "cout"],
        reference: (x) => {
          const t = bit(x, "a") + bit(x, "b") + bit(x, "cin");
          return { sum: t % 2 === 1, cout: t >= 2 };
        },
      });
    },
  },
  decoder: {
    make: () => {
      const c = circuit("decoder-2-4");
      decoder([c.input("a0"), c.input("a1")]).forEach((y, i) => c.output(`y${i}`, y));
      return testbench("decoder", c.component(), {
        inputs: ["a0", "a1"],
        outputs: ["y0", "y1", "y2", "y3"],
        reference: (x) => Object.fromEntries([0, 1, 2, 3].map((i) => [`y${i}`, word(x, "a", 2) === i])),
      });
    },
  },
  rom: {
    make: () => {
      const c = circuit("rom-4x2");
      rom([c.input("a0"), c.input("a1")], ROM_WORDS, 2).forEach((d, j) => c.output(`d${j}`, d));
      return testbench("rom", c.component(), {
        inputs: ["a0", "a1"],
        outputs: ["d0", "d1"],
        reference: (x) => {
          const w = ROM_WORDS[word(x, "a", 2)]!;
          return { d0: (w & 1) === 1, d1: (w & 2) === 2 };
        },
      });
    },
  },
  "ripple-adder-4": { make: () => adderBench(4), run: { extra: carryChains(4) } },
};
