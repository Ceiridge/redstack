/**
 * Logic cells: community-standard redstone gates as components, one bit per signal port.
 *
 * Conventions (all cells):
 * - The signal runs east. Inputs are blocks on the west side that a wire powers (`c.wire` ends in them); several
 *   wires into one input block are a wired OR. Outputs are the cell where a wire starts, next to the cell's torch,
 *   diode or strongly powered block.
 * - Every input → output path declares its delay in game ticks (`c.delay`), from the game tables
 *   (@redstack/mechanics: torch toggle, comparator and repeater delays), and a testbench measures it
 *   (testbench.ts, docs/LOGIC.md). Every cell's bench passes on mc-tick and Fabric 26.3 with measured = declared
 *   (docs/experiments/logic-cells.md).
 * - Redstone sits on `M.support` blocks; input blocks are `M.support` too (they must conduct).
 */

import { B, type BlockSpec, type ComponentBuilder, M, type Vec3, component } from "@redstack/core";
import { timing } from "@redstack/mechanics";

/** Game ticks a redstone torch takes to turn on or off */
export const TORCH_TICKS = timing.redstoneTorch.toggleDelayTicks;
/** Game ticks a comparator takes */
export const COMPARATOR_TICKS = timing.comparator.delayTicks;
/** Game ticks of a repeater at setting 1 to 4 */
export const repeaterTicks = (setting: 1 | 2 | 3 | 4): number => timing.repeater.delayTicksBySetting[setting - 1]!;

const dust = () => B.of("minecraft:redstone_wire", {});
const wallTorch = (towards: "north" | "east" | "south" | "west", lit: boolean) => B.of("minecraft:redstone_wall_torch", { facing: towards, lit });

/** A redstone component on a support block */
function on(c: ComponentBuilder, b: BlockSpec, at: Vec3): void {
  c.block(b).at(at);
  c.block(M.support).at([at[0], at[1] - 1, at[2]]);
}

/**
 * Inverter: a torch on the east face of the input block. Several wires into the block make it a NOR.
 * Outputs: `out` (east of the torch) and `outN`, `outS` beside the torch, for fan-out without a buffer.
 * Delay: one torch toggle.
 */
export const Not = component(
  { name: "Not", description: "Torch inverter; wired-OR inputs make it a NOR. In: in (block). Out: out, outN, outS.", status: "game-tested" },
  (c) => {
    c.block(M.support).at([0, 0, 0]);
    c.block(wallTorch("east", true)).at([1, 0, 0]);
    c.input("in", [0, 0, 0], { kind: "signal", description: "the torch's block; every wire into it is ORed" });
    c.output("out", [2, 0, 0], { kind: "signal", description: "inverted input" });
    c.output("outN", [1, 0, -1], { kind: "signal", optional: true, description: "inverted input, beside the torch" });
    c.output("outS", [1, 0, 1], { kind: "signal", optional: true, description: "inverted input, beside the torch" });
    for (const out of ["out", "outN", "outS"]) c.delay("in", out, TORCH_TICKS, "game-mechanic", "redstone torch toggle");
  },
);

/**
 * Buffer and OR: a repeater reading the input block; every wire into the block is ORed. Delay: one repeater.
 */
export const Or = component(
  { name: "Or", description: "Repeater from a block: a diode, and with several wires into the block an OR. In: in. Out: out.", status: "game-tested" },
  (c) => {
    c.block(M.support).at([0, 0, 0]);
    on(c, B.repeater(1).signalTowards("east"), [1, 0, 0]);
    c.input("in", [0, 0, 0], { kind: "signal", description: "the repeater's block; every wire into it is ORed" });
    c.output("out", [2, 0, 0], { kind: "signal", description: "the input, restored to strength 15" });
    c.delay("in", "out", repeaterTicks(1), "game-mechanic", "repeater at delay 1");
  },
);

/**
 * Fan-out: repeaters on three sides of the input block, so one signal feeds up to three inputs.
 * Delay: one repeater.
 */
export const Fanout = component(
  { name: "Fanout", description: "One block read by repeaters on three sides. In: in. Out: out (east), outN, outS.", status: "game-tested" },
  (c) => {
    c.block(M.support).at([0, 0, 0]);
    on(c, B.repeater(1).signalTowards("east"), [1, 0, 0]);
    on(c, B.repeater(1).signalTowards("north"), [0, 0, -1]);
    on(c, B.repeater(1).signalTowards("south"), [0, 0, 1]);
    c.input("in", [0, 0, 0], { kind: "signal", description: "the block the repeaters read" });
    c.output("out", [2, 0, 0], { kind: "signal" });
    c.output("outN", [0, 0, -2], { kind: "signal", optional: true });
    c.output("outS", [0, 0, 2], { kind: "signal", optional: true });
    for (const out of ["out", "outN", "outS"]) c.delay("in", out, repeaterTicks(1), "game-mechanic", "repeater at delay 1");
  },
);

/**
 * AND in torch form: NOT a, NOT b, wired together into a third torch's block (NOR of the inverses). Inputs on a
 * 2-block pitch. Delay: two torch toggles on every path.
 */
export const And = component(
  { name: "And", description: "Torch AND: two inverters into a NOR. In: a, b (2 apart). Out: out, outN, outS.", status: "game-tested" },
  (c) => {
    for (const z of [0, 2]) {
      c.block(M.support).at([0, 0, z]);
      c.block(wallTorch("east", true)).at([1, 0, z]);
    }
    for (const p of [[2, 0, 0], [2, 0, 1], [2, 0, 2], [3, 0, 1]] as const) on(c, dust(), [...p]);
    c.block(M.support).at([4, 0, 1]);
    c.block(wallTorch("east", false)).at([5, 0, 1]);
    c.input("a", [0, 0, 0], { kind: "signal" });
    c.input("b", [0, 0, 2], { kind: "signal" });
    c.output("out", [6, 0, 1], { kind: "signal", description: "a AND b" });
    c.output("outN", [5, 0, 0], { kind: "signal", optional: true });
    c.output("outS", [5, 0, 2], { kind: "signal", optional: true });
    for (const i of ["a", "b"]) for (const o of ["out", "outN", "outS"]) c.delay(i, o, 2 * TORCH_TICKS, "game-mechanic", "two torch toggles");
  },
);

/**
 * XOR in comparator form: two subtracting comparators (a − b and b − a) facing each other into one block, which
 * is then powered for a XOR b. Every comparator input comes through a repeater, so both sides arrive at strength
 * 15 at the same time: every path is one repeater pair (or a delay-2 repeater) plus a comparator, with no glitch
 * from unequal paths. The output is dust on top of the middle block.
 */
export const Xor = component(
  { name: "Xor", description: "Comparator XOR: a − b and b − a into one block. In: a, b (2 apart). Out: out (on top of the middle block).", status: "game-tested" },
  (c) => {
    // a: block, a delay-2 repeater into C1's back, a repeater north to C2's side
    c.block(M.support).at([0, 0, 0]);
    on(c, B.repeater(2).signalTowards("east"), [1, 0, 0]);
    on(c, B.comparator("subtract").signalTowards("east"), [2, 0, 0]);
    on(c, B.repeater(1).signalTowards("north"), [0, 0, -1]);
    for (let x = 0; x <= 4; x++) on(c, dust(), [x, 0, -2]);
    on(c, B.repeater(1).signalTowards("south"), [4, 0, -1]);
    // b: block, a repeater east; one branch north into C1's side, one round to C2's back
    c.block(M.support).at([0, 0, 2]);
    on(c, B.repeater(1).signalTowards("east"), [1, 0, 2]);
    on(c, B.repeater(1).signalTowards("north"), [2, 0, 1]);
    for (let x = 2; x <= 6; x++) on(c, dust(), [x, 0, 2]);
    on(c, dust(), [6, 0, 1]);
    on(c, dust(), [6, 0, 0]);
    on(c, B.repeater(1).signalTowards("west"), [5, 0, 0]);
    on(c, B.comparator("subtract").signalTowards("west"), [4, 0, 0]);
    // Both comparators power the middle block; dust on it is the output
    c.block(M.support).at([3, 0, 0]);
    c.input("a", [0, 0, 0], { kind: "signal" });
    c.input("b", [0, 0, 2], { kind: "signal" });
    c.output("out", [3, 1, 0], { kind: "signal", description: "a XOR b: the block below is powered" });
    const ticks = 2 * repeaterTicks(1) + COMPARATOR_TICKS;
    for (const i of ["a", "b"]) c.delay(i, "out", ticks, "game-mechanic", "two repeater steps and a comparator on every path");
  },
);

/**
 * D latch (one register bit) from a locked repeater: the data repeater follows `d` while `hold` is off; a repeater
 * from `hold` into its side locks it, and it keeps its level while `hold` is on. Inputs on a 2-block pitch, so bits
 * tile side by side with a shared hold line. Delays: d → out one repeater; hold released → out the lock repeater
 * switching off, then the data repeater.
 */
export const Latch = component(
  { name: "Latch", description: "Repeater-lock D latch: out follows d while hold is off, keeps its level while hold is on. In: d, hold. Out: out.", status: "game-tested" },
  (c) => {
    c.block(M.support).at([0, 0, 0]);
    on(c, B.repeater(1).signalTowards("east"), [1, 0, 0]);
    c.block(M.support).at([1, 0, 2]);
    on(c, B.repeater(1).signalTowards("north"), [1, 0, 1]);
    c.input("d", [0, 0, 0], { kind: "signal", description: "data" });
    c.input("hold", [1, 0, 2], { kind: "signal", description: "on: the output keeps its level (the data repeater is locked)" });
    c.output("out", [2, 0, 0], { kind: "signal", description: "the latched bit" });
    c.delay("d", "out", repeaterTicks(1), "game-mechanic", "data repeater, while not held");
    c.delay("hold", "out", 2 * repeaterTicks(1), "game-mechanic", "on release: the lock repeater turns off, then the data repeater follows d (taking hold does not change the output)");
  },
);

/**
 * D flip-flop on the rising edge: two `Latch`es in a row. The master follows d while clk is off; the slave follows the
 * master while clk is on. clk reaches the master's lock through a repeater (2 game ticks) and the slave's lock through
 * a torch on that lock's block, so on a rising edge the master locks before the slave opens, and on a falling edge
 * the slave locks while the master opens (the slave's data repeater is locked before its delayed tick runs).
 * Saved with clk off: the slave locked and off (q = 0). Delay clk rising → out: repeater, torch, the slave's lock
 * releasing, its data repeater. d → out is not a combinational path; d must be stable from 2 game ticks
 * before clk rises until 4 after (the master locks 4 game ticks after clk rises).
 */
export const Dff = component(
  { name: "Dff", description: "Rising-edge D flip-flop from two repeater-lock latches. In: d, clk. Out: out.", status: "game-tested" },
  (c) => {
    c.block(M.support).at([0, 0, 0]);
    on(c, B.repeater(1).signalTowards("east"), [1, 0, 0]); // master
    on(c, B.repeater(1).signalTowards("east").with({ locked: true }), [2, 0, 0]); // slave, saved locked
    on(c, B.repeater(1).signalTowards("north"), [1, 0, 1]); // master lock
    on(c, B.repeater(1).signalTowards("north").with({ powered: true }), [2, 0, 1]); // slave lock, on while clk is off
    c.block(M.support).at([1, 0, 2]); // the master lock's block: clk
    c.block(wallTorch("east", true)).at([2, 0, 2]); // NOT clk into the slave lock
    c.block(M.support).at([-1, 0, 2]);
    on(c, B.repeater(1).signalTowards("east"), [0, 0, 2]);
    c.input("d", [0, 0, 0], { kind: "signal", description: "data, taken on the rising edge of clk" });
    c.input("clk", [-1, 0, 2], { kind: "signal", description: "clock" });
    c.output("out", [3, 0, 0], { kind: "signal", description: "q" });
    const r = repeaterTicks(1);
    c.delay("clk", "out", r + TORCH_TICKS + r + r, "game-mechanic", "on the rising edge: repeater, torch, slave lock off, slave data repeater (the falling edge does not change out)");
  },
);

/**
 * Input pin: a lever on a block. The block is strongly powered, so dust beside it carries the level; outputs on
 * three sides for fan-out. Saved off. No delay.
 */
export const InputPin = component(
  { name: "InputPin", description: "A lever on a block: a primary input. Out: out (east), outN, outS.", status: "game-tested" },
  (c) => {
    c.block(M.accent).at([0, 0, 0]);
    c.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([0, 1, 0]);
    c.output("out", [1, 0, 0], { kind: "signal", description: "the lever's level" });
    c.output("outN", [0, 0, -1], { kind: "signal", optional: true });
    c.output("outS", [0, 0, 1], { kind: "signal", optional: true });
    c.note("Lever on top: on = 1.", [0, 1, 0]);
  },
);

/**
 * Probe: an iron trapdoor that shows whether a wire powers it (its `powered` state changes in the same tick).
 * Testbenches read it; in a build it shows the bit (open = 1).
 */
export const Probe = component({ name: "Probe", description: "Iron trapdoor showing a bit. In: in.", status: "game-tested" }, (c) => {
  c.block(B.of("minecraft:iron_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([0, 0, 0]);
  c.input("in", [0, 0, 0], { kind: "signal", description: "open while powered" });
});
