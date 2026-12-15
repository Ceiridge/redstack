/**
 * An 8-bit adder from compact bit slices: 2 blocks per bit, the carry through one comparator per bit.
 *
 *   redstack check packages/logic/dist/benches/eight-bit-adder.js         timing: when each sum bit settles
 *   redstack test packages/logic/dist/benches/eight-bit-adder.js --backend mc-tick
 *   redstack all packages/logic/dist/benches/eight-bit-adder.js -o out/eight-bit-adder.litematic
 *
 * Levers on the west side set a (lower row) and b (upper row) of every bit and the carry in; the iron trapdoors on
 * the east side open for the sum bits, the one on top of the last carry block for the carry out. 17 inputs are too
 * many to try every vector: the bench toggles every input alone and checks the edge cases, the longest carry chains
 * and 200 fixed pseudo-random vectors (`adderVectors`).
 */

import { type BenchSpec, type Bits, adderVectors, carryChains, compactAdder, testbench, withPins } from "../index.js";

const BITS = 8;
const inputs = [...range(BITS).map((i) => `a${i}`), ...range(BITS).map((i) => `b${i}`), "cin"];
const outputs = [...range(BITS).map((i) => `s${i}`), "cout"];

/** What the adder must compute: the reference for the testbench */
function add(x: Bits): Bits {
  const value = (prefix: string) => range(BITS).reduce((n, i) => n + (x[`${prefix}${i}`] ? 1 << i : 0), 0);
  const total = value("a") + value("b") + (x["cin"] ? 1 : 0);
  return Object.fromEntries([...range(BITS).map((i) => [`s${i}`, ((total >> i) & 1) === 1]), ["cout", total >> BITS === 1]]);
}

export const EightBitAdder = compactAdder(BITS, "EightBitAdder");

export default withPins("eight-bit-adder", EightBitAdder, inputs, outputs, {
  glitchesHarmless: "the sum bits are read after the carry has rippled through (34 game ticks), not on their edges",
}).assembly;

export const benches: Record<string, BenchSpec> = {
  "eight-bit-adder": {
    make: () => testbench("eight-bit-adder", EightBitAdder, { inputs, outputs, reference: add }),
    run: { transitions: "toggles", vectors: adderVectors(BITS, 200), extra: carryChains(BITS) },
  },
};

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
