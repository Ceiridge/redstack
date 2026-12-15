/**
 * A 4-bit register on the 2-block pitch: q follows d while we is on and keeps its level while we is off.
 *
 *   redstack check packages/logic/dist/benches/four-bit-register.js         timing: d → q and we → q per bit
 *   redstack test packages/logic/dist/benches/four-bit-register.js --backend mc-tick
 *   redstack all packages/logic/dist/benches/four-bit-register.js -o out/four-bit-register.litematic
 *
 * Levers on the west side set d0…d3 and we (the lever under the north end); the iron trapdoors on the east side show
 * q0…q3. Write: set d, switch we on and off again. Keep d unchanged for 8 game ticks after we goes off (the hold
 * time: the lock reaches the high bits through three torches).
 */

import { type BenchSpec, register, registerSequence, testbench, withPins } from "../index.js";

const BITS = 4;
const inputs = [...range(BITS).map((i) => `d${i}`), "we"];
const outputs = range(BITS).map((i) => `q${i}`);

export const FourBitRegister = register(BITS, "FourBitRegister");

export default withPins("four-bit-register", FourBitRegister, inputs, outputs).assembly;

export const benches: Record<string, BenchSpec> = {
  "four-bit-register": {
    make: () =>
      testbench("four-bit-register", FourBitRegister, {
        inputs,
        outputs,
        // q follows d while we is on; otherwise it keeps the level it had
        reference: (x, prev) => Object.fromEntries(outputs.map((q, i) => [q, x["we"] ? !!x[`d${i}`] : !!prev[q]])),
      }),
    run: { sequence: registerSequence(BITS) },
  },
};

function range(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}
