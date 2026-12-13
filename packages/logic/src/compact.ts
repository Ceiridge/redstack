/**
 * A compact full adder: bit slices 2 blocks apart along z (south), tiled without the router. The carry runs south
 * through one subtracting comparator per bit (2 game ticks per bit); everything else is torch logic in two vertical
 * planes per slice.
 *
 * Idea credited: carry through subtracting comparators whose side input cancels the carry is the core of the
 * Carry-Cancel Adder (CCA) by MagicalGentleman, Open Redstone Engineers, https://forum.openredstone.org/thread-5493.html.
 * The slice itself is our own layout; no schematic is copied.
 *
 * Geometry (slice frame; x east, y up, z south). A slice owns the planes z = 0 ("E") and z = 1 ("O"); the plane
 * z = 2 is the next slice's E plane. Every O cell touches the E cell of its own slice and of the next one, so the
 * slice keeps O dust away from E dust, torches and strongly powered blocks at the same (x, y) (docs/LOGIC.md).
 * - Carry chain: N = E(1,6) is the carry in (a block). C = O(1,6), a subtracting comparator facing south, reads N
 *   and powers the next slice's N = E(1,6) at z = 2. C's side input is kill = NOT(a OR b): no carry passes when
 *   both inputs are 0. The generate G = a AND b is a torch at E(1,5) z = 2 under the next N, hanging on H = O(1,5),
 *   which holds NOT G. So carry out = (carry in AND NOT kill) OR G.
 * - XNOR unit (twice): inputs X = O(0,0), Y = O(0,3) (blocks). Torches on their E faces invert them; the dust
 *   between E(0,1) and the torch at E(0,3) is NOT X OR NOT Y, a torch on top of E(1,2) makes AND into the block
 *   E(1,4). Repeaters copy X and Y in the O plane to two strongly powered blocks with dust between (X OR Y) into
 *   K = O(6,2); a torch on K's E face makes NOR. The dust E(3..6,4) joins AND and NOR: XNOR.
 * - Unit 1 at (0,0) takes a and b: its XNOR is NOT P (P = a XOR b), its AND is G, its NOR is kill.
 * - Unit 2 at (9,5) takes P (a torch on the end of unit 1's net) and carry in (from a torch on N): XNOR(P, cin) is
 *   NOT sum, and a torch at E(17,9) gives the sum.
 */

import { B, type BlockSpec, type ComponentType, M, type Vec3, component } from "@redstack/core";
import { COMPARATOR_TICKS, Or, TORCH_TICKS, repeaterTicks } from "./cells.js";

type Lane = 0 | 1 | 2;
type Cell = readonly [x: number, y: number, z: Lane, kind: CellKind];
type CellKind = "block" | "dust" | "cross" | "repeater-east" | "repeater-west" | "comparator-south" | "torch" | "torch-east" | "torch-north" | "torch-south";

const BLOCKS: Record<CellKind, () => BlockSpec | typeof M.support> = {
  block: () => M.support,
  dust: () => B.of("minecraft:redstone_wire", {}),
  // A dust that connects to nothing: placed as a cross (it powers its four sides); pasted as a dot it would not
  cross: () => B.of("minecraft:redstone_wire", { north: "side", east: "side", south: "side", west: "side", power: 0 }),
  "repeater-east": () => B.repeater(1).signalTowards("east"),
  "repeater-west": () => B.repeater(1).signalTowards("west"),
  "comparator-south": () => B.comparator("subtract").signalTowards("south"),
  torch: () => B.of("minecraft:redstone_torch", { lit: true }),
  "torch-east": () => B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true }),
  // Wall torches whose block is in the other plane (on its z face): "north" hangs on the block at z + 1
  "torch-north": () => B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true }),
  "torch-south": () => B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true }),
};

/** The XNOR unit at (ox, oy): see the module comment. */
function xnorUnit(ox: number, oy: number): Cell[] {
  const O = (x: number, y: number, k: CellKind): Cell => [ox + x, oy + y, 1, k];
  const E = (x: number, y: number, k: CellKind): Cell => [ox + x, oy + y, 0, k];
  return [
    // O plane: X and Y, repeated to two strongly powered blocks O(5,1) and O(5,3); the dust between is X OR Y
    O(0, 0, "block"), O(1, 0, "repeater-east"), O(1, -1, "block"), O(2, 0, "dust"), O(2, -1, "block"), O(3, 0, "block"),
    O(3, 1, "dust"), O(4, 0, "block"), O(4, 1, "repeater-east"), O(5, 1, "block"),
    O(0, 3, "block"), O(1, 3, "repeater-east"), O(1, 2, "block"), O(2, 3, "dust"), O(2, 2, "block"), O(3, 3, "dust"),
    O(3, 2, "block"), O(4, 3, "repeater-east"), O(4, 2, "block"), O(5, 3, "block"),
    O(5, 2, "cross"), O(6, 2, "block"),
    // Covers: the O dust at (2,3) and (3,3) would otherwise join E dust one block higher
    O(2, 4, "block"), O(3, 4, "block"),
    // E plane: NOT X, NOT Y (torches on the O blocks), their OR (dust E(0,2) between E(0,1) and the torch above)
    E(0, 0, "torch-north"), E(0, 1, "block"), E(0, 2, "cross"), E(0, 3, "torch-north"), E(1, 2, "block"),
    // AND: a torch on the NAND block powers E(1,4); a repeater keeps the XNOR net from powering it back
    E(1, 3, "torch"), E(1, 4, "block"), E(2, 4, "repeater-east"), E(2, 3, "block"),
    // NOR: a torch on K's E face powers E(6,3), under the end of the net
    E(6, 2, "torch-north"), E(6, 3, "block"),
    E(3, 4, "dust"), E(4, 4, "dust"), E(5, 4, "dust"), E(6, 4, "dust"), E(3, 3, "block"), E(4, 3, "block"), E(5, 3, "block"),
  ];
}

function sliceCells(): Cell[] {
  const cells: Cell[] = [
    ...xnorUnit(0, 0),
    // Kill: a torch on K, up to C's east side (the last dust ends in a repeater: full strength against the carry)
    [7, 2, 1, "torch-east"], [7, 3, 1, "block"], [7, 4, 1, "dust"], [6, 4, 1, "block"], [6, 5, 1, "dust"],
    [2, 5, 1, "block"], [3, 5, 1, "block"], [4, 5, 1, "block"], [5, 5, 1, "block"],
    [3, 6, 1, "dust"], [4, 6, 1, "dust"], [5, 6, 1, "dust"], [2, 6, 1, "repeater-west"],
    // Carry: C on H; H is powered by a torch on the AND block (NOT G); the generate torch hangs on H in the next slice
    [1, 6, 1, "comparator-south"], [1, 5, 1, "block"], [1, 4, 1, "torch-south"], [1, 6, 0, "block"], [1, 5, 2, "torch-south"],
    // E(6,5) keeps the O dust at (6,5) from joining the net below it
    [6, 5, 0, "block"],
    // P: unit 1's net (NOT P) through a repeater to E(9,4); the torch on its O face powers unit 2's X from below
    [7, 4, 0, "repeater-east"], [7, 3, 0, "block"], [8, 4, 0, "dust"], [8, 3, 0, "block"], [9, 4, 0, "block"], [9, 4, 1, "torch-south"],
    // NOT carry in: a torch on N; its block feeds a line to E(7,8); the torch on that block's O face is carry in
    [1, 7, 0, "torch"], [1, 8, 0, "block"],
    ...[2, 3, 4, 5, 6].flatMap((x): Cell[] => [[x, 8, 0, "dust"], [x, 7, 0, "block"]]),
    [7, 8, 0, "block"], [7, 8, 1, "torch-south"], [8, 8, 1, "dust"], [8, 7, 1, "block"],
    ...xnorUnit(9, 5),
    // Sum: unit 2's net (NOT sum) into E(16,9), a torch on it
    [16, 9, 0, "block"], [17, 9, 0, "torch-east"],
  ];
  const seen = new Map<string, CellKind>();
  for (const [x, y, z, k] of cells) {
    const key = `${x},${y},${z}`;
    if (seen.has(key)) throw new Error(`CompactFullAdder: cell ${key} placed twice.`);
    seen.set(key, k);
  }
  return cells;
}

/** Port cells of a slice, in the slice frame */
export const COMPACT_SLICE = {
  a: [0, 0, 1] as Vec3,
  b: [0, 3, 1] as Vec3,
  cin: [1, 6, 0] as Vec3,
  /** The next slice's carry node: 2 blocks south of cin */
  cout: [1, 6, 2] as Vec3,
  sum: [18, 9, 0] as Vec3,
  /** Slices tile on this pitch along z */
  pitch: 2,
} as const;

/** Delays along the slice's paths, from the game tables (torch, repeater, comparator); see the module comment. */
export const COMPACT_DELAYS = (() => {
  const t = TORCH_TICKS;
  const r = repeaterTicks(1);
  const c = COMPARATOR_TICKS;
  // a → NOT a (torch) → AND torch → NOT G torch → G torch; or a → two repeaters → kill torch → feed repeater → C
  const toCout = { min: 4 * t, max: 2 * r + t + r + c };
  // XNOR unit from an input to its net: torch, AND torch, repeater; or two repeaters and the NOR torch
  const unitNet = Math.max(2 * t + r, 2 * r + t);
  // carry in → NOT carry in (torch) → carry in (torch) → unit 2 → sum torch
  const cinToSum = 2 * t + unitNet + t;
  // a → unit 1 net → repeater → P torch → unit 2 → sum torch
  const toSum = unitNet + r + t + unitNet + t;
  return { aToCout: toCout, cinToCout: c, cinToSum, aToSum: toSum };
})();

/**
 * One bit: ports a, b (blocks on the west face, O plane, rows 0 and 3), cin (the carry block) and cout (the next
 * slice's carry cell, 2 blocks south), sum (east face). Tile along z on a 2-block pitch and connect cout to the next
 * cin; the last carry out needs a block at its cell (`compactAdder` adds one).
 */
export const CompactFullAdder: ComponentType<Record<string, never>> = component(
  {
    name: "CompactFullAdder",
    description: "Full-adder bit slice on a 2-block pitch: comparator carry (2 game ticks per bit), torch XNORs. In: a, b, cin. Out: sum, cout.",
    // compact-full-adder, compact-adder-4 and compact-adder-8 pass on Fabric 26.3 with the same reports as on mc-tick
    status: "game-tested",
  },
  (c) => {
    for (const [x, y, z, k] of sliceCells()) c.block(BLOCKS[k]()).at([x, y, z]);
    c.input("a", COMPACT_SLICE.a, { kind: "signal", description: "block on the west face; any power" });
    c.input("b", COMPACT_SLICE.b, { kind: "signal", description: "block on the west face; any power" });
    c.input("cin", COMPACT_SLICE.cin, { kind: "signal", description: "the carry node: the previous slice's comparator and generate torch power it" });
    c.output("cout", COMPACT_SLICE.cout, { kind: "signal", description: "the next slice's carry node (2 blocks south)" });
    c.output("sum", COMPACT_SLICE.sum, { kind: "signal", description: "beside the sum torch" });
    const d = COMPACT_DELAYS;
    for (const i of ["a", "b"]) {
      c.delay(i, "cout", d.aToCout, "game-mechanic", "torches and repeaters to the generate torch or the kill input of the carry comparator");
      c.delay(i, "sum", d.aToSum, "game-mechanic", "two XNOR units");
    }
    c.delay("cin", "cout", d.cinToCout, "game-mechanic", "one subtracting comparator");
    c.delay("cin", "sum", d.cinToSum, "game-mechanic", "two torches and the second XNOR unit");
  },
);

/**
 * An n-bit ripple-carry adder from compact slices: bit i at z = 2i, carries connected slice to slice (no router),
 * a block for the last carry and a cell on top of it for the carry-out wire. Ports a0…, b0…, cin, s0…, cout, and
 * the bus ports a, b, s over the same cells.
 */
export function compactAdder(n: number, name = `CompactAdder${n}`): ComponentType<Record<string, never>> {
  if (!Number.isInteger(n) || n < 1) throw new Error("compactAdder: n must be a whole number ≥ 1.");
  return component({ name, description: `${n}-bit adder from compact slices on a ${COMPACT_SLICE.pitch}-block pitch.`, status: "game-tested" }, (c) => {
    const bits = Array.from({ length: n }, (_, i) => c.add(CompactFullAdder, undefined, `bit${i}`).at([0, 0, COMPACT_SLICE.pitch * i]));
    bits.forEach((b, i) => {
      c.expose(`a${i}`, b.port("a"));
      c.expose(`b${i}`, b.port("b"));
      c.expose(`s${i}`, b.port("sum"));
      if (i > 0) {
        c.connect(bits[i - 1]!.port("cout"), b.port("cin"));
        // The copy repeaters of slice i - 1 sit beside the torches on slice i's input blocks, which they do not read
        for (const at of [[1, 3, 1], [10, 8, 1]] as const) c.accept("possible-crosstalk", [at[0], at[1], COMPACT_SLICE.pitch * (i - 1) + at[2]], "a repeater beside a torch of the next slice: repeaters read only their back");
      }
    });
    // The same ports as buses, bit 0 first: tiles on the 2-block pitch connect to them with one `connect`
    c.bus("a", bits.map((b) => b.port("a")), { description: "a, bit 0 first (west face, row 0, z = 2i + 1)" });
    c.bus("b", bits.map((b) => b.port("b")), { description: "b, bit 0 first (west face, row 3, z = 2i + 1)" });
    c.bus("s", bits.map((b) => b.port("sum")), { description: "sum, bit 0 first (east face, z = 2i)" });
    c.expose("cin", bits[0]!.port("cin"));
    const end: Vec3 = [COMPACT_SLICE.cout[0], COMPACT_SLICE.cout[1], COMPACT_SLICE.pitch * (n - 1) + COMPACT_SLICE.cout[2]];
    c.block(M.support).at(end);
    c.input("carry", end, { kind: "signal", description: "the last carry node" });
    c.output("cout", [end[0], end[1] + 1, end[2]], { kind: "signal", description: "on top of the last carry node" });
    c.delay("carry", "cout", 0, "game-mechanic", "dust on the carry block");
    c.connect(bits[n - 1]!.port("cout"), c.port("carry"));
  });
}

/**
 * n repeater buffers (`Or` cells) on the 2-block pitch with bus ports `in` and `out` (bit 0 first) and per-bit ports
 * in0…, out0…: a tile that drives a bus, e.g. the compact adder's `b` when placed at (-2, 3, 1) beside it.
 */
export function bufferRow(n: number, name = `BufferRow${n}`): ComponentType<Record<string, never>> {
  return component({ name, description: `${n} buffers on a ${COMPACT_SLICE.pitch}-block pitch, bus ports in and out.`, status: "game-tested" }, (c) => {
    const cells = Array.from({ length: n }, (_, i) => c.add(Or, undefined, `buf${i}`).at([0, 0, COMPACT_SLICE.pitch * i]));
    c.bus("in", cells.map((x) => x.port("in")));
    c.bus("out", cells.map((x) => x.port("out")));
    cells.forEach((x, i) => {
      c.expose(`in${i}`, x.port("in"));
      c.expose(`out${i}`, x.port("out"));
    });
  });
}
