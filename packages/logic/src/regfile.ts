/**
 * A register file: k registers of n bits (`register(n)` each), one write port (data bus d, write address wa, write
 * enable we) and one read port (read address ra, data bus q). Buses on the 2-block pitch: bit i at z = 2i, like
 * `register(n)` and `compactAdder(n)`, so a bus `connect` joins them.
 *
 * Layout (file frame; x east, y up, z south). Register r stands at (1, P·r, 0), P = 8 (`REGFILE.pitch`): the
 * registers are stacked, each 8 rows tall (its hold lines at -2 and 4 relative).
 * - Write data (`registerFileData`): per bit a torch tower in the bit's plane at x = -1. Its blocks alternate between
 *   d and NOT d every 2 rows, so every 4 rows a block carries d; a repeater at x = 0 copies it into the register's d
 *   block. The bus port d is the tower's bottom block (-1, 0, 2i).
 * - Read (`registerFileRead`): per register and bit, the register's q powers a block Q (9, Yr, 2i); a torch on it
 *   gives NOT q into a dust that powers the block X (12, Yr, 2i). X is also the support under a dust line along z at
 *   (12, Yr + 1) that carries kill_r = NOT (ra = r) through every plane. A torch on X is NOT(NOT q OR kill) = q AND
 *   selected. Per bit, a torch tower at x = 15 ORs the registers: each AND torch powers a d-polarity block of it (every
 *   8 rows), and the tower carries the OR up. A repeater gives q at (17, Ytop, 2i), Ytop = P·(k - 1).
 * - Address decoding (`registerFileWriteDecoder`, `registerFileReadDecoder`), north of the registers: each address bit
 *   climbs two torch towers, one with a_j and one with NOT a_j on the rows where the registers need them. Per register,
 *   an OR chain of blocks and repeaters (like the barrel ROM's decoder) taps the literals that do not match it:
 *   kill_r = OR(the ra literals r does not match) starts its kill line; we_r = NOR(NOT we, the wa literals r does not
 *   match) is a torch on the chain's end, and a dust carries it into register r's we block.
 *
 * Plane rules (docs/LOGIC.md, "Two planes per slice"): the towers are blocks and torches only in the even planes;
 * the odd planes at their x stay empty. The kill line is the only dust that runs through both planes; the cells
 * beside it are air or plain blocks (a block above the NOT q dust keeps it from joining the line by a stair).
 */

import { B, type BlockSpec, type ComponentType, M, type Vec3, component } from "@redstack/core";
import { TORCH_TICKS, repeaterTicks } from "./cells.js";
import { REGISTER_BIT, register } from "./register.js";

const R = repeaterTicks(1);
const T = TORCH_TICKS;

/** Geometry of the register file, in the file frame */
export const REGFILE = {
  /** Rows between two registers; a multiple of 4, so a d-polarity tower block meets every register */
  pitch: 8,
  /** x of register r's d block, and its q cell */
  regD: 1,
  regQ: 1 + REGISTER_BIT.q[0],
  /** x of the data towers, the kill lines and the OR towers */
  dataTower: -1,
  killLine: 12,
  orTower: 15,
  /** x of q */
  q: 17,
} as const;

const rowOf = (r: number) => REGFILE.pitch * r;

function checkSize(k: number, n: number): number {
  const bits = Math.log2(k);
  if (!Number.isInteger(bits) || bits < 1 || bits > 3) throw new Error(`registerFile: ${k} registers; give 2, 4 or 8.`);
  if (!Number.isInteger(n) || n < 1) throw new Error("registerFile: n must be a whole number ≥ 1.");
  return bits;
}

/** Cells of a component under construction: refuses a cell placed twice */
class Cells {
  readonly #cells = new Map<string, { at: Vec3; spec: BlockSpec | typeof M.support }>();
  constructor(readonly name: string) {}
  put(at: Vec3, spec: BlockSpec | typeof M.support): void {
    const key = at.join(",");
    if (this.#cells.has(key)) throw new Error(`${this.name}: cell ${key} placed twice.`);
    this.#cells.set(key, { at, spec });
  }
  block(at: Vec3): void {
    this.put(at, M.support);
  }
  placeInto(c: { block(b: BlockSpec | typeof M.support): { at(p: Vec3): unknown } }): void {
    for (const { at, spec } of this.#cells.values()) c.block(spec).at(at);
  }
}

const torch = (lit: boolean) => B.of("minecraft:redstone_torch", { lit });
const wallTorch = (towards: "east" | "west", lit: boolean) => B.of("minecraft:redstone_wall_torch", { facing: towards, lit });
const dust = () => B.of("minecraft:redstone_wire", {});

/**
 * A torch tower in one plane from row `base` to `top` at x: blocks every 2 rows, torches between. Rows base, base + 4,
 * … carry the bottom block's level, rows base + 2, base + 6, … its inverse. Saved with the bottom block at `baseOn`.
 */
function tower(cells: Cells, x: number, z: number, top: number, base = 0, baseOn = false): void {
  for (let y = base; y <= top; y++) {
    if ((y - base) % 2 === 0) cells.block([x, y, z]);
    else cells.put([x, y, z], torch(((y - base) % 4 === 1) !== baseOn));
  }
}

/** Game ticks a tower takes from row 0 to row y (a multiple of 4): one torch per 2 rows */
export const towerTicks = (rows: number): number => (rows / 2) * T;

/**
 * The write data of a k × n register file: per bit a torch tower at x = -1 and a repeater per register into its d
 * block. Inputs d0… (the towers' bottom blocks); outputs w<r>d<i> at the registers' d blocks.
 */
export function registerFileData(k: number, n: number): ComponentType<Record<string, never>> {
  checkSize(k, n);
  return component({ name: `RegisterFileData${k}x${n}`, description: `write data towers of a ${k} × ${n} register file.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RegisterFileData${k}x${n}`);
    const top = rowOf(k - 1);
    for (let i = 0; i < n; i++) {
      const z = REGISTER_BIT.pitch * i;
      tower(cells, REGFILE.dataTower, z, top);
      for (let r = 0; r < k; r++) {
        const y = rowOf(r);
        cells.put([REGFILE.dataTower + 1, y, z], B.repeater(1).signalTowards("east"));
        // Row 0's support is below the tower; above, the tower's torch stands beside it (a torch powers no block beside it)
        cells.block([REGFILE.dataTower + 1, y - 1, z]);
      }
    }
    cells.placeInto(c);
    for (let i = 0; i < n; i++) {
      const z = REGISTER_BIT.pitch * i;
      c.input(`d${i}`, [REGFILE.dataTower, 0, z], { kind: "signal", description: `write data bit ${i}: the tower's bottom block, any power` });
      for (let r = 0; r < k; r++) {
        c.output(`w${r}d${i}`, [REGFILE.regD, rowOf(r), z], { kind: "signal", description: `bit ${i} into register ${r}'s d block` });
        c.delay(`d${i}`, `w${r}d${i}`, towerTicks(rowOf(r)) + R, "game-mechanic", "torch tower up to the register's row, then a repeater");
      }
    }
  });
}

/** z of the repeaters in a kill line that starts (strength 15) at z = -1 and must power every even plane up to 2(n - 1) */
export function killLineRepeaters(n: number): number[] {
  const reps: number[] = [];
  let level = 15;
  for (let z = 0; z <= 2 * (n - 1); z++) {
    if (z % 2 === 1 && level - 2 < 1) {
      reps.push(z);
      level = 15;
      continue;
    }
    level--;
  }
  return reps;
}

/**
 * The read port of a k × n register file: per register and bit an AND of q and the register's select (a torch on a
 * block that NOT q and the kill line power), per bit a torch tower that ORs the registers, a repeater into q.
 * Inputs w<r>q<i> (the registers' q cells), kill<r> (the block that starts register r's kill line; on = not read);
 * outputs q0… at (17, P·(k - 1), 2i).
 */
export function registerFileRead(k: number, n: number): ComponentType<Record<string, never>> {
  checkSize(k, n);
  return component({ name: `RegisterFileRead${k}x${n}`, description: `read port of a ${k} × ${n} register file.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RegisterFileRead${k}x${n}`);
    const top = rowOf(k - 1);
    const x = REGFILE.killLine;
    const reps = killLineRepeaters(n);
    for (let r = 0; r < k; r++) {
      const y = rowOf(r);
      // Saved at rest (ra = 0): every register but 0 is killed, so its line's repeaters are on
      const killRepeater = () => B.repeater(1).signalTowards("south").with({ powered: r !== 0 });
      // Kill line: port block, a repeater (strength 15), dust (or a repeater in an odd plane) through every plane
      cells.block([x, y + 1, -3]);
      cells.put([x, y + 1, -2], killRepeater());
      cells.block([x, y, -2]);
      for (let z = -1; z <= 2 * (n - 1); z++) {
        cells.put([x, y + 1, z], reps.includes(z) ? killRepeater() : dust());
        // In the even planes from 0 the support is X, placed with the bit's gate
        if (z < 0 || z % 2 === 1) cells.block([x, y, z]);
      }
      for (let i = 0; i < n; i++) {
        const z = REGISTER_BIT.pitch * i;
        cells.block([REGFILE.regQ, y, z]); // Q, which the register's last repeater powers
        cells.put([REGFILE.regQ + 1, y, z], wallTorch("east", true)); // NOT q
        cells.put([REGFILE.regQ + 2, y, z], dust());
        cells.block([REGFILE.regQ + 2, y - 1, z]);
        cells.block([REGFILE.regQ + 2, y + 1, z]); // keeps the NOT q dust from joining the kill line by a stair
        cells.block([x, y, z]); // X
        cells.put([x + 1, y, z], wallTorch("east", false)); // q AND selected
        cells.put([x + 2, y, z], dust());
        cells.block([x + 2, y - 1, z]);
      }
    }
    for (let i = 0; i < n; i++) {
      const z = REGISTER_BIT.pitch * i;
      tower(cells, REGFILE.orTower, z, top);
      cells.put([REGFILE.orTower + 1, top, z], B.repeater(1).signalTowards("east"));
      cells.block([REGFILE.orTower + 1, top - 1, z]);
    }
    cells.placeInto(c);
    for (let r = 0; r < k; r++) c.input(`kill${r}`, [x, rowOf(r) + 1, -3], { kind: "signal", description: `on: register ${r} is not read (its kill line's port block, any power)` });
    for (let i = 0; i < n; i++) {
      const z = REGISTER_BIT.pitch * i;
      c.output(`q${i}`, [REGFILE.q, top, z], { kind: "signal", description: `read data bit ${i}` });
      const repsBefore = reps.filter((p) => p < z).length;
      for (let r = 0; r < k; r++) {
        const tail = T + towerTicks(top - rowOf(r)) + R; // the AND torch, the OR tower, the output repeater
        c.input(`w${r}q${i}`, [REGFILE.regQ, rowOf(r), z], { kind: "signal", description: `register ${r}'s q${i}: the block its last repeater powers` });
        c.delay(`w${r}q${i}`, `q${i}`, T + tail, "game-mechanic", "NOT q torch, AND torch, OR tower, repeater");
        c.delay(`kill${r}`, `q${i}`, R + R * repsBefore + tail, "game-mechanic", "kill line repeaters, AND torch, OR tower, repeater");
      }
    }
  });
}

/**
 * The address literals of one decoder side as towers in the plane z, one pair per address bit from x0 on, `step` apart
 * along x (step = +3 or -3): tower A carries a_j (rows base, base + 4, …), tower B, fed from A's bottom block through a
 * wall torch and a dust, carries NOT a_j on the same rows. Each A's bottom block is fed from a port block 2 north
 * through a repeater. Returns the towers' x and each port cell.
 */
function literalTowers(cells: Cells, bits: number, x0: number, step: 3 | -3, z: number, base: number, top: number): { x: (j: number, negative: boolean) => number; ports: Vec3[] } {
  const ports: Vec3[] = [];
  // A is west of B: with step +3 the pair is A, B; with step -3 it is B, A
  const ax = (j: number) => x0 + 2 * step * j + (step < 0 ? step : 0);
  for (let j = 0; j < bits; j++) {
    const a = ax(j);
    tower(cells, a, z, top, base, false);
    tower(cells, a + 3, z, top, base, true);
    cells.put([a + 1, base, z], wallTorch("east", true));
    cells.put([a + 2, base, z], dust());
    cells.block([a + 2, base - 1, z]);
    cells.put([a, base, z - 1], B.repeater(1).signalTowards("south"));
    cells.block([a, base - 1, z - 1]);
    cells.block([a, base, z - 2]);
    ports.push([a, base, z - 2]);
  }
  return { x: (j, negative) => ax(j) + (negative ? 3 : 0), ports };
}

/**
 * An OR chain along x in plane z at row y, flowing to `end`: a block at every tapped x (a repeater from the tower 2
 * north points into it), repeaters facing the end everywhere else. Returns the game ticks from each tapped tower block
 * to the end block (the tap repeater and the chain's repeaters).
 *
 * `onAtRest`: the taps whose tower block is on with every input off. The repeaters are saved in that state: a repeater
 * placed by a command keeps its saved state until a neighbour changes, and a tap's tower block that never changes
 * would leave its chain off on the Fabric server (and in a pasted schematic) until the address bit first toggles.
 */
function orChain(cells: Cells, end: number, taps: readonly number[], y: number, z: number, placeEnd: boolean, onAtRest: readonly number[]): Map<number, number> {
  const other = taps.find((t) => t !== end);
  const dir = other === undefined ? 1 : Math.sign(other - end);
  const far = dir > 0 ? Math.max(end, ...taps) : Math.min(end, ...taps);
  const ticks = new Map<number, number>();
  // A chain repeater is on at rest when a tap farther from the end is
  const fedAtRest = (x: number) => onAtRest.some((t) => taps.includes(t) && (t - x) * dir > 0);
  let reps = 0;
  for (let x = end; x !== far + dir; x += dir) {
    const tapped = taps.includes(x);
    if (x === end) {
      if (placeEnd) cells.block([x, y, z]);
    } else if (tapped) cells.block([x, y, z]);
    else {
      cells.put([x, y, z], B.repeater(1).signalTowards(dir > 0 ? "west" : "east").with({ powered: fedAtRest(x) }));
      cells.block([x, y - 1, z]);
    }
    if (tapped) {
      cells.put([x, y, z - 1], B.repeater(1).signalTowards("south").with({ powered: onAtRest.includes(x) }));
      cells.block([x, y - 1, z - 1]);
      ticks.set(x, R + R * reps);
    }
    if (!tapped && x !== end) reps++;
  }
  return ticks;
}

/** Whether register r's address matches literal (bit j, polarity): the literal that is on when the address is not r */
const missNegative = (r: number, j: number): boolean => ((r >> j) & 1) === 1;

/**
 * The read decoder of a k-register file: towers for ra_j and NOT ra_j in the plane z = -5 (x = 12, 15, …), and per
 * register an OR chain at z = -3, row P·r + 1, into the block that starts its kill line (x = 12): kill_r = OR of the ra
 * literals that r does not match. Inputs ra0… (port blocks at z = -7); outputs kill<r>.
 */
export function registerFileReadDecoder(k: number): ComponentType<Record<string, never>> {
  const bits = checkSize(k, 1);
  return component({ name: `RegisterFileReadDecoder${k}`, description: `read address decoder of a ${k}-register file.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RegisterFileReadDecoder${k}`);
    const base = 1;
    const top = rowOf(k - 1) + 1;
    const lit = literalTowers(cells, bits, REGFILE.killLine, 3, -5, base, top);
    const delays: Array<{ r: number; j: number; ticks: number }> = [];
    for (let r = 0; r < k; r++) {
      const y = rowOf(r) + 1;
      const taps = Array.from({ length: bits }, (_, j) => lit.x(j, missNegative(r, j)));
      // At rest (ra = 0) the NOT ra literals are on
      const chain = orChain(cells, REGFILE.killLine, taps, y, -3, false, Array.from({ length: bits }, (_, j) => j).filter((j) => missNegative(r, j)).map((j) => lit.x(j, true)));
      for (let j = 0; j < bits; j++) {
        const neg = missNegative(r, j);
        delays.push({ r, j, ticks: R + towerTicks(y - base) + (neg ? T : 0) + chain.get(lit.x(j, neg))! });
      }
    }
    cells.placeInto(c);
    for (let j = 0; j < bits; j++) c.input(`ra${j}`, lit.ports[j]!, { kind: "signal", description: `read address bit ${j}: a block, any power` });
    for (let r = 0; r < k; r++) c.output(`kill${r}`, [REGFILE.killLine, rowOf(r) + 1, -3], { kind: "signal", description: `on: ra is not ${r}` });
    for (const d of delays) c.delay(`ra${d.j}`, `kill${d.r}`, d.ticks, "game-mechanic", "port repeater, literal tower (and the torch into NOT ra), tap repeater, the OR chain's repeaters");
  });
}

/**
 * The write decoder of a k-register file, west of the read decoder: towers for NOT we (x = 5) and for wa_j and NOT wa_j
 * (x = 2, -1, …) in the plane z = -7; per register an OR chain at z = -5, row P·r - 3, into the block W (5, P·r - 3, -5).
 * A torch on W's south face is we_r = NOR(NOT we, the wa literals r does not match); a dust carries it into register r's
 * we block (5, P·r - 3, -2) – weakly, so that the block does not power the hold line of the register below. Inputs we,
 * wa0… (port blocks at z = -9); outputs we<r> at the we blocks.
 */
export function registerFileWriteDecoder(k: number): ComponentType<Record<string, never>> {
  const bits = checkSize(k, 1);
  return component({ name: `RegisterFileWriteDecoder${k}`, description: `write address decoder of a ${k}-register file.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RegisterFileWriteDecoder${k}`);
    const wx = REGFILE.regD + REGISTER_BIT.bottomLine[0];
    const base = -3;
    const top = rowOf(k - 1) - 3;
    // NOT we: a tower from row -5 (the we block), so rows -3, 5, 13, … carry NOT we
    tower(cells, wx, -7, top, base - 2, false);
    cells.put([wx, base - 2, -8], B.repeater(1).signalTowards("south"));
    cells.block([wx, base - 3, -8]);
    cells.block([wx, base - 2, -9]);
    const lit = literalTowers(cells, bits, wx - 3, -3, -7, base, top);
    const delays: Array<{ from: string; r: number; ticks: number }> = [];
    for (let r = 0; r < k; r++) {
      const y = rowOf(r) - 3;
      const taps = [wx, ...Array.from({ length: bits }, (_, j) => lit.x(j, missNegative(r, j)))];
      // At rest (we = 0, wa = 0) NOT we and the NOT wa literals are on
      const chain = orChain(cells, wx, taps, y, -5, true, [wx, ...Array.from({ length: bits }, (_, j) => j).filter((j) => missNegative(r, j)).map((j) => lit.x(j, true))]);
      // we_r: a torch on W's south face, a dust into the we block
      cells.put([wx, y, -4], B.of("minecraft:redstone_wall_torch", { facing: "south", lit: false }));
      cells.put([wx, y, -3], dust());
      cells.block([wx, y - 1, -3]);
      delays.push({ from: "we", r, ticks: R + towerTicks(y - (base - 2)) + chain.get(wx)! + T });
      for (let j = 0; j < bits; j++) {
        const neg = missNegative(r, j);
        delays.push({ from: `wa${j}`, r, ticks: R + towerTicks(y - base) + (neg ? T : 0) + chain.get(lit.x(j, neg))! + T });
      }
    }
    cells.placeInto(c);
    c.input("we", [wx, base - 2, -9], { kind: "signal", description: "write enable: a block, any power" });
    for (let j = 0; j < bits; j++) c.input(`wa${j}`, lit.ports[j]!, { kind: "signal", description: `write address bit ${j}: a block, any power` });
    for (let r = 0; r < k; r++) c.output(`we${r}`, [wx, rowOf(r) - 3, -2], { kind: "signal", description: `register ${r}'s we block: on while we is on and wa = ${r}` });
    for (const d of delays) c.delay(d.from, `we${d.r}`, d.ticks, "game-mechanic", "port repeater, tower, tap repeater, the OR chain's repeaters, the we_r torch");
  });
}

/**
 * A register file: k registers (2, 4 or 8) of n bits. Ports: the buses d (write data) and q (read data) and their bits
 * d0…, q0…, the write enable we, the write address wa0… and the read address ra0… (bit 0 first). While we is on,
 * register wa follows d; q shows register ra (while it is written, the new word). Hold rule: set wa (and d) while we
 * is off, never in the step in which we rises or falls, and keep both unchanged after we falls for the we → register
 * path (the we tower; the timing analysis of we → q gives it) plus the register's 8 game ticks.
 */
export function registerFile(k: number, n: number, opts: { readonly name?: string } = {}): ComponentType<Record<string, never>> {
  const bits = checkSize(k, n);
  const name = opts.name ?? `RegisterFile${k}x${n}`;
  const reg = register(n, `Register${n}`);
  return component({ name, description: `${k} registers of ${n} bits: write port d/wa/we, read port ra/q, buses on a ${REGISTER_BIT.pitch}-block pitch.`, status: "game-tested" }, (c) => {
    const data = c.add(registerFileData(k, n), undefined, "data").at([0, 0, 0]);
    const read = c.add(registerFileRead(k, n), undefined, "read").at([0, 0, 0]);
    const regs = Array.from({ length: k }, (_, r) => c.add(reg, undefined, `reg${r}`).at([REGFILE.regD, rowOf(r), 0]));
    regs.forEach((g, r) => {
      for (let i = 0; i < n; i++) {
        c.connect(data.port(`w${r}d${i}`), g.port(`d${i}`));
        c.connect(g.port(`q${i}`), read.port(`w${r}q${i}`));
      }
    });
    const wr = c.add(registerFileWriteDecoder(k), undefined, "write").at([0, 0, 0]);
    const rdec = c.add(registerFileReadDecoder(k), undefined, "read-decoder").at([0, 0, 0]);
    for (let r = 0; r < k; r++) {
      c.connect(wr.port(`we${r}`), regs[r]!.port("we"));
      c.connect(rdec.port(`kill${r}`), read.port(`kill${r}`));
    }
    for (let i = 0; i < n; i++) {
      c.expose(`d${i}`, data.port(`d${i}`));
      c.expose(`q${i}`, read.port(`q${i}`));
    }
    c.bus("d", Array.from({ length: n }, (_, i) => data.port(`d${i}`)), { description: "write data, bit 0 first (west face, y = 0, z = 2i)" });
    c.bus("q", Array.from({ length: n }, (_, i) => read.port(`q${i}`)), { description: "read data, bit 0 first (east face, top row, z = 2i)" });
    c.expose("we", wr.port("we"));
    for (let j = 0; j < bits; j++) {
      c.expose(`wa${j}`, wr.port(`wa${j}`));
      c.expose(`ra${j}`, rdec.port(`ra${j}`));
    }
  });
}

/** What a register file holds and reads after a sequence of input steps (the model its benches check against) */
export function registerFileModel(k: number, n: number, steps: ReadonlyArray<Readonly<Record<string, boolean>>>): { words: number[]; q: number } {
  const bits = Math.log2(k);
  const num = (s: Readonly<Record<string, boolean>>, prefix: string, w: number) => Array.from({ length: w }, (_, j) => (s[`${prefix}${j}`] ? 1 << j : 0)).reduce((a, b) => a + b, 0);
  const words = Array.from({ length: k }, () => 0);
  for (const s of steps) if (s["we"]) words[num(s, "wa", bits)] = num(s, "d", n);
  const last = steps[steps.length - 1] ?? {};
  return { words, q: words[num(last, "ra", bits)]! };
}
