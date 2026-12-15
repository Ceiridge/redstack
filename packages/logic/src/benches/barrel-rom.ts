/**
 * A 16-word barrel ROM: one barrel per 4-bit word, filled so that a comparator reads the word as signal strength.
 *
 *   redstack check packages/logic/dist/benches/barrel-rom.js            timing: when each output bit settles after an address change
 *   redstack test packages/logic/dist/benches/barrel-rom.js --backend mc-tick
 *   redstack all packages/logic/dist/benches/barrel-rom.js -o out/barrel-rom.litematic
 *
 * Levers on the west side set a0…a3 (a0 beside the first barrel, a3 at the north end); the iron trapdoors east of
 * the strength decoder show b0…b3. Every barrel carries a note with the number of items it needs (unstackable
 * wooden shovels: 210 for all 16 words).
 * The words: every strength 0–15 once, so the bench checks every step of the strength decoder too.
 */

import { BARREL_ROM_WORDS, type BenchSpec, type Bits, barrelRom, testbench, withPins } from "../index.js";

const WORDS = BARREL_ROM_WORDS;
const inputs = ["a0", "a1", "a2", "a3"];
const outputs = ["b0", "b1", "b2", "b3"];

/** What the ROM must give: the bits of the word at the address */
function read(x: Bits): Bits {
  const address = inputs.reduce((n, a, i) => n + (x[a] ? 1 << i : 0), 0);
  const word = WORDS[address]!;
  return Object.fromEntries(outputs.map((b, i) => [b, ((word >> i) & 1) === 1]));
}

export const BarrelRom = barrelRom(WORDS, { name: "BarrelRom" });

export default withPins("barrel-rom", BarrelRom, inputs, outputs, {
  glitchesHarmless: "a read is valid once the outputs have settled (114 game ticks); while the old word fades and the new one arrives, bits may flicker",
}).assembly;

export const benches: Record<string, BenchSpec> = {
  "barrel-rom": { make: () => testbench("barrel-rom", BarrelRom, { inputs, outputs, reference: read }) },
};
