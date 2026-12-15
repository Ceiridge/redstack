/**
 * A register file: 4 registers of 4 bits, one write port and one read port, buses on the 2-block pitch.
 *
 *   redstack check packages/logic/dist/benches/register-file.js         timing: d → q, we → q, ra → q
 *   redstack test packages/logic/dist/benches/register-file.js --backend mc-tick
 *   redstack all packages/logic/dist/benches/register-file.js -o out/register-file.litematic
 *
 * Levers on the west side set d0…d3 (at the bottom), we, wa0, wa1 (north-west) and ra0, ra1 (north-east); the iron
 * trapdoors on the east side, at the top, show q0…q3: the register that ra selects. Write: set d and wa, switch we on
 * and off again. Change d and wa only while we is off, and wait until q has settled before the next change.
 */

import { type BenchSpec, registerFile, registerFileInputs, registerFileModel, registerFileSequence, testbench, withPins } from "../index.js";

const K = 4;
const N = 4;
const inputs = registerFileInputs(K, N);
const outputs = Array.from({ length: N }, (_, i) => `q${i}`);

export const RegisterFile = registerFile(K, N, { name: "RegisterFile" });

export default withPins("register-file", RegisterFile, inputs, outputs, { glitchesHarmless: "q is read after it settles; a read address change passes through no selection or two" }).assembly;

export const benches: Record<string, BenchSpec> = {
  "register-file": {
    make: () =>
      testbench("register-file", RegisterFile, {
        inputs,
        outputs,
        // q is the word of register ra after every write so far (registerFileModel replays the steps)
        reference: (x, _prev, history) => {
          const { q } = registerFileModel(K, N, [...history, x]);
          return Object.fromEntries(outputs.map((o, i) => [o, ((q >> i) & 1) === 1]));
        },
      }),
    run: { sequence: registerFileSequence(K, N) },
  },
};
