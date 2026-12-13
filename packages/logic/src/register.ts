/**
 * A register on the 2-block pitch: n D latches side by side along z (bit i at z = 2i), one write-enable `we`.
 * While `we` is on, q follows d; while it is off, q keeps its level.
 *
 * Every bit stores in a repeater that a second repeater locks from the side (the `Latch` cell). On a 2-block pitch
 * the lock repeater L must point along z into the data repeater R, so L's back lies in the next bit's plane, where
 * that bit has its own R. Bits therefore alternate in height: "low" bits (even i) store at y = 0, "high" bits (odd i)
 * at y = 2. Each L's back is a block in the next bit's plane at the other bit's free height.
 *
 * Geometry (bit frame; x east, y up, z south). A bit owns the planes z = 0 (E) and z = 1 (O); its hold branch lies in
 * the next bit's E plane (z = 2), like the compact adder's generate torch.
 * - Ports: d is the block (0,0,0), q the cell (8,0,0) east of the last repeater; the same for both kinds of bit, so
 *   buses of the register line up with other 2-pitch tiles.
 * - Low bit: R = (1,0,0) reads d; dust (2..6,0,0) and a delay-3 repeater to q. L = (1,0,1) points north into R; its
 *   back is the block (1,0,2), which dust from the bottom hold line (4,-2,z) powers: (3,-1,2) → (2,0,2) → (1,0,2).
 * - High bit: a torch on top of d powers (0,2,0); R = (1,2,0) reads it and stores NOT d. A torch on R's output block
 *   gives d again, and a dust staircase brings it down to a repeater at (7,0,0). L = (1,2,1); its back (1,2,2) is
 *   powered from the top hold line (4,4,z): (3,3,2) → (2,2,2) → (1,2,2).
 * - The hold lines run along z through every plane at (4,-2) and (4,4). `RegisterControl` drives them from `we`
 *   through a torch tower at z = -2: hold = NOT we on both lines (one torch to the bottom line, three to the top).
 *
 * The two planes of a bit touch the planes of both neighbours, so every cell was checked against the rules in
 * docs/LOGIC.md (dust beside dust or a strongly powered block in the other plane at the same (x, y)); the experiment
 * (docs/experiments/logic-cells.md#register-on-the-2-block-pitch) has the details.
 */

import { B, type BlockSpec, type ComponentType, M, type Vec3, component } from "@redstack/core";
import { COMPACT_SLICE } from "./compact.js";
import { TORCH_TICKS, repeaterTicks } from "./cells.js";

type CellKind = "block" | "dust" | "repeater-east" | "repeater-east-3" | "repeater-north" | "repeater-north-locked" | "repeater-east-locked" | "repeater-east-powered-locked" | "repeater-south" | "torch" | "torch-off" | "torch-east-off";
type Cell = readonly [x: number, y: number, z: number, kind: CellKind];

const BLOCKS: Record<CellKind, () => BlockSpec | typeof M.support> = {
  block: () => M.support,
  dust: () => B.of("minecraft:redstone_wire", {}),
  "repeater-east": () => B.repeater(1).signalTowards("east"),
  "repeater-east-3": () => B.repeater(3).signalTowards("east"),
  // Saved in the state of "every input off, we off": the lock repeaters are on and the data repeaters locked
  "repeater-north": () => B.repeater(1).signalTowards("north"),
  "repeater-north-locked": () => B.repeater(1).signalTowards("north").with({ powered: true }),
  "repeater-east-locked": () => B.repeater(1).signalTowards("east").with({ locked: true }),
  "repeater-east-powered-locked": () => B.repeater(1).signalTowards("east").with({ powered: true, locked: true }),
  // Hold-line refresh: the lines carry NOT we, on at rest (saved so: a command-placed repeater keeps its saved state)
  "repeater-south": () => B.repeater(1).signalTowards("south").with({ powered: true }),
  torch: () => B.of("minecraft:redstone_torch", { lit: true }),
  "torch-off": () => B.of("minecraft:redstone_torch", { lit: false }),
  "torch-east-off": () => B.of("minecraft:redstone_wall_torch", { facing: "east", lit: false }),
};

/** Port and line cells, in the bit frame */
export const REGISTER_BIT = {
  d: [0, 0, 0] as Vec3,
  q: [8, 0, 0] as Vec3,
  /** Where a low bit's hold branch leaves the bottom line, and a high bit's the top line (the next bit's plane) */
  holdLow: [3, -1, 2] as Vec3,
  holdHigh: [3, 3, 2] as Vec3,
  /** The hold lines run along z through these (x, y) */
  bottomLine: [4, -2] as const,
  topLine: [4, 4] as const,
  pitch: COMPACT_SLICE.pitch,
} as const;

/** Delays from the game tables */
export const REGISTER_DELAYS = (() => {
  const t = TORCH_TICKS;
  const r = repeaterTicks(1);
  return {
    /** d → q while we is on: low R and a delay-3 repeater; high torch, R, torch and a repeater (equal on purpose) */
    dToQ: r + repeaterTicks(3),
    dToQHigh: t + r + t + r,
    /** hold released → q: L turns off, R follows its input, then the bit's output path */
    holdToQLow: r + r + repeaterTicks(3),
    holdToQHigh: r + r + t + r,
    /** we → bottom line (one torch) and → top line (three torches) */
    weToBottom: t,
    weToTop: 3 * t,
    lineRepeater: r,
  };
})();

function lowBitCells(): Cell[] {
  return [
    [0, 0, 0, "block"],
    [1, 0, 0, "repeater-east-locked"], [1, -1, 0, "block"],
    ...[2, 3, 4, 5, 6].flatMap((x): Cell[] => [[x, 0, 0, "dust"], [x, -1, 0, "block"]]),
    [7, 0, 0, "repeater-east-3"], [7, -1, 0, "block"],
    [1, 0, 1, "repeater-north-locked"], [1, -1, 1, "block"],
    // Hold branch in the next bit's plane: from the bottom line up to L's back
    [1, 0, 2, "block"], [2, 0, 2, "dust"], [2, -1, 2, "block"], [3, -1, 2, "dust"], [3, -2, 2, "block"],
  ];
}

function highBitCells(): Cell[] {
  return [
    [0, 0, 0, "block"], [0, 1, 0, "torch"], [0, 2, 0, "block"],
    [1, 2, 0, "repeater-east-powered-locked"], [1, 1, 0, "block"],
    [2, 2, 0, "block"], [3, 2, 0, "torch-east-off"],
    [4, 2, 0, "dust"], [4, 1, 0, "block"], [5, 1, 0, "dust"], [5, 0, 0, "block"], [6, 0, 0, "dust"], [6, -1, 0, "block"],
    [7, 0, 0, "repeater-east"], [7, -1, 0, "block"],
    [1, 2, 1, "repeater-north-locked"], [1, 1, 1, "block"],
    // Hold branch in the next bit's plane: from the top line down to L's back
    [1, 2, 2, "block"], [2, 2, 2, "dust"], [2, 1, 2, "block"], [3, 3, 2, "dust"], [3, 2, 2, "block"],
  ];
}

function place(c: { block(b: BlockSpec | typeof M.support): { at(p: Vec3): unknown } }, cells: readonly Cell[], name: string): void {
  const seen = new Set<string>();
  for (const [x, y, z, k] of cells) {
    const key = `${x},${y},${z}`;
    if (seen.has(key)) throw new Error(`${name}: cell ${key} placed twice.`);
    seen.add(key);
    c.block(BLOCKS[k]()).at([x, y, z]);
  }
}

/**
 * One register bit: in d (block), out q (east), in hold (the branch cell its hold line connects to, in the next
 * bit's plane). `high` bits store 2 blocks higher; a register alternates them (`register`).
 */
export const RegisterBit: ComponentType<{ high: boolean }> = component(
  {
    name: "RegisterBit",
    description: "D latch on a 2-block pitch: q follows d while hold is off. Low and high bits alternate. In: d, hold. Out: q.",
    status: "game-tested",
    params: { high: false as boolean },
  },
  (c, p) => {
    place(c, p.high ? highBitCells() : lowBitCells(), "RegisterBit");
    const d = REGISTER_DELAYS;
    c.input("d", REGISTER_BIT.d, { kind: "signal", description: "block on the west face; any power" });
    c.input("hold", p.high ? REGISTER_BIT.holdHigh : REGISTER_BIT.holdLow, { kind: "signal", description: "dust the hold line powers (in the next bit's plane): on = keep q" });
    c.output("q", REGISTER_BIT.q, { kind: "signal", description: "east of the bit's last repeater" });
    c.delay("d", "q", p.high ? d.dToQHigh : d.dToQ, "game-mechanic", p.high ? "torch, data repeater, torch, repeater (while hold is off)" : "data repeater and a delay-3 repeater (while hold is off)");
    c.delay("hold", "q", p.high ? d.holdToQHigh : d.holdToQLow, "game-mechanic", "on release: the lock repeater turns off, the data repeater follows d, then the output path (taking hold does not change q)");
  },
);

/**
 * z of the repeaters a hold line needs: a line starts at strength 15 at `start`, loses 1 per dust, and each branch
 * (2 more dust) must still power its block. A repeater goes into the plane before a branch that would get nothing
 * (branches are 4 apart, so that plane is never a branch).
 */
export function lineRepeaters(start: number, branches: readonly number[]): number[] {
  const out: number[] = [];
  let from = start;
  for (const z of [...branches].sort((a, b) => a - b)) {
    if (15 - (z - from) - 2 >= 1) continue;
    out.push(z - 1);
    from = z;
  }
  return out;
}

/**
 * The write-enable driver and the two hold lines of an n-bit register: `we` is a block at (4,-3,-2); a torch tower
 * above it drives the bottom line (NOT we, one torch) and the top line (NOT we, three torches). Outputs hold0… at
 * the bits' branch cells. A line gets a repeater where its strength would not reach a branch (`lineRepeaters`).
 */
export function registerControl(n: number): ComponentType<Record<string, never>> {
  return component({ name: `RegisterControl${n}`, description: `we driver and hold lines of a ${n}-bit register.`, status: "game-tested" }, (c) => {
    const pitch = REGISTER_BIT.pitch;
    const [bx, by] = REGISTER_BIT.bottomLine;
    const [tx, ty] = REGISTER_BIT.topLine;
    // Tower: we block, torch (hold) → block → torch (we) → block → torch (hold) → block → dust (top line)
    const tower: Cell[] = [
      [bx, by - 1, -2, "block"], [bx, by, -2, "torch"], [bx, by + 1, -2, "block"], [bx, by + 2, -2, "torch-off"],
      [bx, by + 3, -2, "block"], [bx, by + 4, -2, "torch"], [bx, by + 5, -2, "block"],
    ];
    if (by + 6 !== ty || bx !== tx) throw new Error("registerControl: the tower must reach the top line.");
    const cells: Cell[] = [...tower];
    const branchZ = (i: number) => pitch * i + 2;
    const bits = Array.from({ length: n }, (_, i) => i);
    const lowBranches = bits.filter((i) => i % 2 === 0).map(branchZ);
    const highBranches = bits.filter((i) => i % 2 === 1).map(branchZ);
    const lowEnd = Math.max(...lowBranches);
    const highEnd = Math.max(0, ...highBranches);
    // The bottom line starts beside the tower's first torch (z = -1), the top line on its last block (z = -2)
    const bottomReps = lineRepeaters(-1, lowBranches);
    const topReps = lineRepeaters(-2, highBranches);
    for (let z = -1; z <= lowEnd; z++) cells.push([bx, by, z, bottomReps.includes(z) ? "repeater-south" : "dust"], [bx, by - 1, z, "block"]);
    if (n > 1) for (let z = -2; z <= highEnd; z++) cells.push([tx, ty, z, topReps.includes(z) ? "repeater-south" : "dust"], ...(z === -2 ? [] : [[tx, ty - 1, z, "block"] as Cell]));
    place(c, cells, `RegisterControl${n}`);
    c.input("we", [bx, by - 1, -2], { kind: "signal", description: "write enable: the block under the torch tower; on = q follows d" });
    const d = REGISTER_DELAYS;
    for (let i = 0; i < n; i++) {
      const z = branchZ(i);
      const high = i % 2 === 1;
      const at: Vec3 = high ? [REGISTER_BIT.holdHigh[0], REGISTER_BIT.holdHigh[1], z] : [REGISTER_BIT.holdLow[0], REGISTER_BIT.holdLow[1], z];
      c.output(`hold${i}`, at, { kind: "signal", description: `hold of bit ${i}: NOT we` });
      const reps = (high ? topReps : bottomReps).filter((r) => r < z).length;
      c.delay("we", `hold${i}`, (high ? d.weToTop : d.weToBottom) + reps * d.lineRepeater, "game-mechanic", high ? "three torches up the tower, then the top line" : "one torch, then the bottom line");
    }
  });
}

/**
 * An n-bit register on the 2-block pitch: bit i at z = 2i, bits alternating low and high, `RegisterControl` at the
 * north end. Ports d0…, q0…, we, and the bus ports d and q over the same cells (bit 0 first).
 */
export function register(n: number, name = `Register${n}`): ComponentType<Record<string, never>> {
  if (!Number.isInteger(n) || n < 1) throw new Error("register: n must be a whole number ≥ 1.");
  return component({ name, description: `${n}-bit register with write enable on a ${REGISTER_BIT.pitch}-block pitch.`, status: "game-tested" }, (c) => {
    const control = c.add(registerControl(n), undefined, "control").at([0, 0, 0]);
    const bits = Array.from({ length: n }, (_, i) => c.add(RegisterBit, { high: i % 2 === 1 }, `bit${i}`).at([0, 0, REGISTER_BIT.pitch * i]));
    bits.forEach((b, i) => {
      c.connect(control.port(`hold${i}`), b.port("hold"));
      c.expose(`d${i}`, b.port("d"));
      c.expose(`q${i}`, b.port("q"));
    });
    c.expose("we", control.port("we"));
    c.bus("d", bits.map((b) => b.port("d")), { description: "d, bit 0 first (west face, y = 0, z = 2i)" });
    c.bus("q", bits.map((b) => b.port("q")), { description: "q, bit 0 first (east face, y = 0, z = 2i)" });
  });
}
