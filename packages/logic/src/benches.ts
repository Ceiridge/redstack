/**
 * The testbench of every cell and of the composed circuits: what `redstack test <module> --backend mc-tick` runs
 * from a module's `benches` export, and the measured delays in docs/LOGIC.md come from.
 */

import { component } from "@redstack/core";
import { rippleAdder } from "./adders.js";
import { bufferRow, compactAdder } from "./compact.js";
import { And, Dff, Fanout, Latch, Not, Or, Xor } from "./cells.js";
import { circuit, decoder, fullAdder, halfAdder, rom } from "./netlist.js";
import { register } from "./register.js";
import { registerFile, registerFileModel } from "./regfile.js";
import { barrelRom } from "./rom.js";
import { type Bits, type RunOptions, type Testbench, pseudoRandom, testbench } from "./testbench.js";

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

export function adderBench(n: number, kind: "gates" | "compact" = "gates"): Testbench {
  const inputs = [...Array.from({ length: n }, (_, i) => `a${i}`), ...Array.from({ length: n }, (_, i) => `b${i}`), "cin"];
  const outputs = [...Array.from({ length: n }, (_, i) => `s${i}`), "cout"];
  return testbench(kind === "gates" ? `ripple-adder-${n}` : `compact-adder-${n}`, kind === "gates" ? rippleAdder(n) : compactAdder(n), {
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

/**
 * A sample of an n-bit adder's input vectors (a bits, then b bits, then cin) for adders too wide to enumerate:
 * the edge cases (all zero but one input, all one, alternating bits, the longest carry chains' end vectors) and
 * `count` fixed pseudo-random vectors.
 */
export function adderVectors(n: number, count: number): number[] {
  const ones = (1 << n) - 1;
  const alt = Array.from({ length: n }, (_, i) => (i % 2) << i).reduce((x, y) => x | y, 0);
  const v = (a: number, b: number, cin: number) => a | (b << n) | (cin << (2 * n));
  const edges = [
    v(0, 0, 1), v(ones, 0, 0), v(0, ones, 0), v(ones, 0, 1), v(0, ones, 1), v(ones, ones, 0), v(ones, ones, 1),
    v(ones, 1, 0), v(1, ones, 0), v(alt, ones & ~alt, 0), v(alt, ones & ~alt, 1), v(alt, alt, 0), v(alt, alt, 1),
    ...carryChains(n).map(([, to]) => to),
  ];
  return [...new Set([...edges, ...pseudoRandom(2 * n + 1, count)])].filter((x) => x !== 0);
}

/**
 * Input vectors (d0…, then we) that drive an n-bit register through writes and holds, one input group at a time:
 * every value is set with we off, written (we on), held (we off), then the data change under hold; then, with we on,
 * every d bit toggled alone (q follows) and we taken again. d never changes in the same step as a falling we (the
 * latch's hold time: see REGISTER_DELAYS).
 */
export function registerSequence(n: number): number[] {
  const we = 1 << n;
  const ones = (1 << n) - 1;
  const alt = Array.from({ length: n }, (_, i) => (i % 2) << i).reduce((x, y) => x | y, 0);
  const values = [...new Set([ones, alt, ones & ~alt, 0, ...pseudoRandom(n, 3)])];
  const out: number[] = [];
  for (const v of values) out.push(v, v | we, v, ~v & ones);
  // Transparent: every bit toggled alone while we is on, then hold the last value and change d under it
  let v = 0;
  out.push(we);
  for (let i = 0; i < n; i++) out.push((v ^= 1 << i) | we);
  for (let i = 0; i < n; i++) out.push((v ^= 1 << i) | we);
  out.push(alt | we, alt, ones);
  return out;
}

/** An n-bit register's bench: q follows d while we is on, keeps its level while we is off */
export function registerBench(n: number): Testbench {
  const inputs = [...Array.from({ length: n }, (_, i) => `d${i}`), "we"];
  const outputs = Array.from({ length: n }, (_, i) => `q${i}`);
  return testbench(`register-${n}`, register(n), {
    inputs,
    outputs,
    reference: (x, prev) => Object.fromEntries(outputs.map((q, i) => [q, x["we"] ? !!x[`d${i}`] : !!prev[q]])),
  });
}

/** Input names of a k × n register file, bit 0 of the vectors first: d0…, wa0…, we, ra0… */
export function registerFileInputs(k: number, n: number): string[] {
  const bits = Math.log2(k);
  return [...Array.from({ length: n }, (_, i) => `d${i}`), ...Array.from({ length: bits }, (_, j) => `wa${j}`), "we", ...Array.from({ length: bits }, (_, j) => `ra${j}`)];
}

/**
 * Input vectors that drive a k × n register file through writes and reads: every register written with its own word
 * (all ones, alternating bits, their complement, zero, pseudo-random), every register read back; d and wa changed with
 * we off (nothing is written); one register rewritten and the others read unchanged; a register read while it is
 * written (q follows d, every d bit toggled alone). d and wa change only while we is off, never in the step in which we rises or falls.
 */
export function registerFileSequence(k: number, n: number): number[] {
  const bits = Math.log2(k);
  const ones = (1 << n) - 1;
  const alt = Array.from({ length: n }, (_, i) => (i % 2) << i).reduce((x, y) => x | y, 0);
  const pool = [ones, alt, ones & ~alt, 0, ...pseudoRandom(n, k)];
  const v = (d: number, wa: number, we: boolean, ra: number) => d | (wa << n) | ((we ? 1 : 0) << (n + bits)) | (ra << (n + bits + 1));
  const out: number[] = [];
  let ra = 0;
  const write = (r: number, d: number) => out.push(v(d, r, false, ra), v(d, r, true, ra), v(d, r, false, ra));
  // Write every register (read register 0 meanwhile: q changes only when register 0 is written)
  for (let r = 0; r < k; r++) write(r, pool[r % pool.length]!);
  // Read every register; d and wa change with we off: nothing is written
  for (let r = 0; r < k; r++) {
    ra = r;
    out.push(v(pool[(r + 4) % pool.length]!, (r + 1) % k, false, ra));
  }
  // Rewrite register 1 (with zero, then all ones), read every register after each
  for (const d of [0, ones]) {
    write(1, d);
    for (let r = 0; r < k; r++) {
      ra = r;
      out.push(v(d, 1, false, ra));
    }
  }
  // Read the register being written: q follows d while we is on
  ra = k - 1;
  out.push(v(alt, k - 1, false, ra), v(alt, k - 1, true, ra));
  let d = alt;
  for (let i = 0; i < n; i++) out.push(v((d ^= 1 << i), k - 1, true, ra));
  out.push(v(d, k - 1, false, ra));
  // Address change with we off, then read back the last register
  out.push(v(0, 0, false, ra), v(ones, 0, false, ra));
  return out;
}

/** A k × n register file's bench: q equals the word of register ra in `registerFileModel` */
export function registerFileBench(k: number, n: number): Testbench {
  const outputs = Array.from({ length: n }, (_, i) => `q${i}`);
  return testbench(`register-file-${k}x${n}`, registerFile(k, n), {
    inputs: registerFileInputs(k, n),
    outputs,
    reference: (x, _prev, history) => {
      const { q } = registerFileModel(k, n, [...history, x]);
      return Object.fromEntries(outputs.map((o, i) => [o, ((q >> i) & 1) === 1]));
    },
  });
}

/** Words of the example barrel ROMs: every strength 0–15 once (16 words), and the first 4 of them */
export const BARREL_ROM_WORDS: readonly number[] = [5, 12, 0, 15, 9, 3, 14, 6, 1, 10, 7, 13, 2, 8, 11, 4];

/** A barrel ROM's bench: every address, b0…b3 equal the word's bits */
export function barrelRomBench(words: readonly number[]): Testbench {
  const k = Math.log2(words.length);
  return testbench(`barrel-rom-${words.length}`, barrelRom(words), {
    inputs: Array.from({ length: k }, (_, i) => `a${i}`),
    outputs: ["b0", "b1", "b2", "b3"],
    reference: (x) => {
      const v = words[word(x, "a", k)]!;
      return Object.fromEntries([0, 1, 2, 3].map((b) => [`b${b}`, ((v >> b) & 1) === 1]));
    },
  });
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
  dff: {
    // d only changes while clk is off, so every step with clk on is a rising edge: q takes d
    make: () => testbench("dff", Dff, { inputs: ["d", "clk"], outputs: ["out"], reference: (x, prev) => ({ out: x["clk"] ? !!x["d"] : !!prev["out"] }) }),
    // d = bit 0, clk = bit 1: take 1, take 0, change d without an edge, take 1 again
    run: { sequence: [0b01, 0b11, 0b01, 0b00, 0b10, 0b00, 0b01, 0b00, 0b10, 0b00, 0b01, 0b11, 0b01, 0b00] },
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
  // One slice with the block for its carry out: compactAdder(1)
  "compact-full-adder": { make: () => adderBench(1, "compact") },
  "compact-adder-4": { make: () => adderBench(4, "compact"), run: { extra: carryChains(4) } },
  // b reaches the adder through a row of buffers joined by one bus connect: the bus works in game
  "bus-adder-4": {
    make: () => {
      const n = 4;
      const design = component({ name: "BusAdder4", description: "buffer row on the adder's b bus", status: "draft" }, (c) => {
        const adder = c.add(compactAdder(n), undefined, "adder").at([0, 0, 0]);
        const row = c.add(bufferRow(n), undefined, "row").at([-2, 3, 1]);
        c.connect(row.port("out"), adder.port("b"));
        for (let i = 0; i < n; i++) {
          c.expose(`a${i}`, adder.port(`a${i}`));
          c.expose(`b${i}`, row.port(`in${i}`));
          c.expose(`s${i}`, adder.port(`s${i}`));
        }
        c.expose("cin", adder.port("cin"));
        c.expose("cout", adder.port("cout"));
      });
      const inputs = [...Array.from({ length: n }, (_, i) => `a${i}`), ...Array.from({ length: n }, (_, i) => `b${i}`), "cin"];
      const outputs = [...Array.from({ length: n }, (_, i) => `s${i}`), "cout"];
      return testbench("bus-adder-4", design, {
        inputs,
        outputs,
        reference: (x) => {
          const t = word(x, "a", n) + word(x, "b", n) + bit(x, "cin");
          return Object.fromEntries([...Array.from({ length: n }, (_, i) => [`s${i}`, ((t >> i) & 1) === 1]), ["cout", t >> n === 1]]);
        },
      });
    },
  },
  // The register drives the compact adder's a bus with one connect (b = 0, cin = 0): s shows the stored value
  "register-adder-4": {
    make: () => {
      const n = 4;
      const design = component({ name: "RegisterAdder4", description: "register on the adder's a bus", status: "draft" }, (c) => {
        const adder = c.add(compactAdder(n), undefined, "adder").at([0, 0, 0]);
        const reg = c.add(register(n), undefined, "reg").at([-8, 0, 1]);
        c.connect(reg.port("q"), adder.port("a"));
        for (let i = 0; i < n; i++) {
          c.expose(`d${i}`, reg.port(`d${i}`));
          c.expose(`s${i}`, adder.port(`s${i}`));
        }
        c.expose("we", reg.port("we"));
      });
      const outputs = Array.from({ length: n }, (_, i) => `s${i}`);
      return testbench("register-adder-4", design, {
        inputs: [...Array.from({ length: n }, (_, i) => `d${i}`), "we"],
        outputs,
        reference: (x, prev) => Object.fromEntries(outputs.map((o, i) => [o, x["we"] ? !!x[`d${i}`] : !!prev[o]])),
      });
    },
    run: { sequence: registerSequence(4) },
  },
  "barrel-rom-4": { make: () => barrelRomBench(BARREL_ROM_WORDS.slice(0, 4)) },
  "barrel-rom-16": { make: () => barrelRomBench(BARREL_ROM_WORDS) },
  "register-1": { make: () => registerBench(1), run: { sequence: registerSequence(1) } },
  "register-4": { make: () => registerBench(4), run: { sequence: registerSequence(4) } },
  // Long enough for a repeater in each hold line
  "register-8": { make: () => registerBench(8), run: { sequence: registerSequence(8) } },
  "register-file-2x4": { make: () => registerFileBench(2, 4), run: { sequence: registerFileSequence(2, 4) } },
  "register-file-4x4": { make: () => registerFileBench(4, 4), run: { sequence: registerFileSequence(4, 4) } },
  // The register file's read bus drives the compact adder's a bus with one connect (b = 0, cin = 0): s shows q
  "register-file-adder": {
    make: () => {
      const k = 2;
      const n = 4;
      const design = component({ name: "RegisterFileAdder", description: "register file on the adder's a bus", status: "draft" }, (c) => {
        const file = c.add(registerFile(k, n), undefined, "file").at([0, 0, 0]);
        const q0 = file.template.portView.get("q")!.cells[0]!;
        const adder = c.add(compactAdder(n), undefined, "adder").at([q0[0], q0[1], q0[2] - 1]);
        c.connect(file.port("q"), adder.port("a"));
        for (const p of registerFileInputs(k, n)) c.expose(p, file.port(p));
        for (let i = 0; i < n; i++) c.expose(`s${i}`, adder.port(`s${i}`));
      });
      const outputs = Array.from({ length: n }, (_, i) => `s${i}`);
      return testbench("register-file-adder", design, {
        inputs: registerFileInputs(k, n),
        outputs,
        reference: (x, _prev, history) => {
          const { q } = registerFileModel(k, n, [...history, x]);
          return Object.fromEntries(outputs.map((o, i) => [o, ((q >> i) & 1) === 1]));
        },
      });
    },
    run: { sequence: registerFileSequence(2, 4) },
  },
  "compact-adder-8": { make: () => adderBench(8, "compact"), run: { transitions: "toggles", vectors: adderVectors(8, 200), extra: carryChains(8) } },
};
