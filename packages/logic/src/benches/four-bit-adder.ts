/**
 * A 4-bit ripple-carry adder, written as gates in code and checked by a testbench.
 *
 *   redstack check packages/logic/dist/benches/four-bit-adder.js          timing: when each sum bit settles
 *   redstack test packages/logic/dist/benches/four-bit-adder.js --backend mc-tick
 *                                                           every input against a + b + cin, delays measured
 *   redstack all packages/logic/dist/benches/four-bit-adder.js -o out/four-bit-adder.litematic
 *
 * The full adder is three gates deep (comparator XORs, torch ANDs, a repeater OR); `rippleAdder` routes one slice
 * and tiles it on a staircase so each carry wire is short. Levers on the west side set a, b and cin; the iron
 * trapdoors on the east side open for the sum bits and the carry out.
 */

import { type Bits, type BenchSpec, carryChains, circuit, fullAdder, rippleAdder, testbench, withPins } from "../index.js";

const BITS = 4;
const inputs = [...range(BITS).map((i) => `a${i}`), ...range(BITS).map((i) => `b${i}`), "cin"];
const outputs = [...range(BITS).map((i) => `s${i}`), "cout"];

/** What the adder must compute: the reference for the testbench */
function add(x: Bits): Bits {
  const value = (prefix: string) => range(BITS).reduce((n, i) => n + (x[`${prefix}${i}`] ? 1 << i : 0), 0);
  const total = value("a") + value("b") + (x["cin"] ? 1 : 0);
  return Object.fromEntries([...range(BITS).map((i) => [`s${i}`, ((total >> i) & 1) === 1]), ["cout", total >> BITS === 1]]);
}

/** One bit as gates: the same netlist `rippleAdder` tiles */
export function fullAdderCircuit() {
  const c = circuit("full-adder");
  const [sum, carry] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
  c.output("sum", sum);
  c.output("cout", carry);
  return c;
}

export const FourBitAdder = rippleAdder(BITS, "FourBitAdder");

export default withPins("four-bit-adder", FourBitAdder, inputs, outputs, {
  glitchesHarmless: "the sum bits are read after the carry has rippled through (54 game ticks), not on their edges",
}).assembly;

// Besides every input toggled alone and every sum checked once settled: the longest carry chains (carryChains)
export const benches: Record<string, BenchSpec> = {
  "four-bit-adder": { make: () => testbench("four-bit-adder", FourBitAdder, { inputs, outputs, reference: add }), run: { extra: carryChains(BITS) } },
  "full-adder": {
    make: () => testbench("full-adder", fullAdderCircuit().component(), {
      inputs: ["a", "b", "cin"],
      outputs: ["sum", "cout"],
      reference: (x) => {
        const total = Number(!!x["a"]) + Number(!!x["b"]) + Number(!!x["cin"]);
        return { sum: total % 2 === 1, cout: total >= 2 };
      },
    }),
  },
};

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
