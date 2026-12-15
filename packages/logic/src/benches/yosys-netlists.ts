/**
 * Verilog through Yosys onto redstone cells: `importYosys` turns a `write_json` netlist into a gate circuit, which
 * places and wires itself. The fixtures in packages/logic/yosys/ (Verilog source and JSON netlist each):
 * - mux2: y = s ? b : a, z = ~(a | b) ($_MUX_ and $_NOR_)
 * - counter4: a 4-bit counter ($_NOT_, $_XOR_, $_AND_, $_NAND_, $_XNOR_ and four $_DFF_P_)
 *
 *   redstack check packages/logic/dist/benches/yosys-netlists.js
 *   redstack test packages/logic/dist/benches/yosys-netlists.js --backend mc-tick
 *   redstack all packages/logic/dist/benches/yosys-netlists.js -o out/yosys-counter4.litematic
 *
 * Levers on the west side drive the inputs (the counter's clk: flip it on and off to count), iron trapdoors on the
 * east side show the outputs.
 *
 * The designs are placed and wired on first use (the counter takes seconds), not when the module is imported: a
 * test run that picks other benches does not wait for them.
 */

import { readFileSync } from "node:fs";
import type { ComponentType } from "@redstack/core";
import { type BenchSpec, type Bits, type YosysJson, importYosys, testbench, withPins } from "../index.js";

const fixture = (name: string): YosysJson => JSON.parse(readFileSync(new URL(`../../yosys/${name}.json`, import.meta.url), "utf8")) as YosysJson;

/** A netlist's component, imported, placed and wired once, on the first call */
const lazily = (name: string) => {
  let type: ComponentType<Record<string, never>> | undefined;
  return () => (type ??= importYosys(fixture(name)).component());
};

export const Mux2 = lazily("mux2");
export const Counter4 = lazily("counter4");

const q = ["q0", "q1", "q2", "q3"];
const value = (x: Bits) => q.reduce((n, b, i) => n + (x[b] ? 1 << i : 0), 0);

export default () => withPins("yosys-counter4", Counter4(), ["clk"], q).assembly;

/** clk on and off 18 times: 0 … 15, then the wrap to 0, 1 */
const CLOCK = Array.from({ length: 36 }, (_, i) => (i % 2 === 0 ? 1 : 0));

export const benches: Record<string, BenchSpec> = {
  "yosys-mux2": {
    make: () =>
      testbench("yosys-mux2", Mux2(), {
        inputs: ["a", "b", "s"],
        outputs: ["y", "z"],
        reference: (x) => ({ y: x["s"] ? !!x["b"] : !!x["a"], z: !(x["a"] || x["b"]) }),
      }),
  },
  "yosys-counter4": {
    make: () =>
      testbench("yosys-counter4", Counter4(), {
        inputs: ["clk"],
        outputs: q,
        // The sequence alternates clk on and off from off, so clk on is a rising edge: count up
        reference: (x, prev) => {
          const n = x["clk"] ? (value(prev) + 1) % 16 : value(prev);
          return Object.fromEntries(q.map((b, i) => [b, ((n >> i) & 1) === 1]));
        },
      }),
    // The next state settles through the logic after q changes; clk changes only after that
    run: { sequence: CLOCK, margin: 40 },
  },
};
