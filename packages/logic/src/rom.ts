/**
 * A barrel ROM: one barrel per word, filled so that a comparator reads the word (0–15) as signal strength.
 *
 * Layout (ROM frame; x east, y up, z south). Words lie 2 blocks apart along z (word w at z = 2w), all at y = 0:
 * - Core (`romCore`). Even words: barrel (0,0,2w), a subtracting comparator C (1,0,2w) facing east. Odd words: barrel
 *   (4,0,2w), C (3,0,2w) facing west. Both C power the block K = (2,0,2w); a comparator P = (2,0,2w+1) facing south
 *   reads K and powers the next K, so the chain along x = 2 carries the strongest word that is not killed (one
 *   comparator per word). A repeater S = (1 or 3, 0, 2w+1) points into C's side; its back, the kill port
 *   (1 or 3, 0, 2w+2), lies in the next word's plane, where that word has nothing at that x. On = the word reads 0.
 *   Alternating the barrels between x = 0 and x = 4 is what lets every C have a side of its own on the 2-block pitch.
 * - Decoders (`romDecoder`): west for even words, east for odd words. A word's kill is the OR of the address literals
 *   it does not match. Literal lines run along z at y = 1, 3 blocks apart in x. In a kill plane each line sits on a
 *   block of an OR chain at y = 0 (block, repeater, dust, next block): where the literal is a mismatch the line is
 *   dust and powers the block; elsewhere it is a repeater, which does not power the block under it. The chain ends in
 *   the kill port.
 * - Address head (`romAddress`): every address bit feeds its west and east lines through a dust U; the U's are nested,
 *   bit i at height 1 + 2i, so they never cross. Each bit's input is a block north of its U.
 * - Strength → bits (`AnalogToBinary`, after two copy comparators at the end of the chain): three stages of
 *   "b = r ≥ 2^k, r' = r − 2^k·b", built from comparators and barrels as constants; b0 is the last remainder.
 *
 * Every comparator that reads a block (K, J) has no container behind that block: a comparator reads a container
 * through a block when the block carries less than 15.
 */

import { B, type BlockSpec, type ComponentType, type Dir, M, type Vec3, component } from "@redstack/core";
import { CONTAINER_SLOTS, itemFacts, minItemsForSignal, stacksOf } from "@redstack/mechanics";
import { COMPARATOR_TICKS, TORCH_TICKS, repeaterTicks } from "./cells.js";

const R = repeaterTicks(1);
const C = COMPARATOR_TICKS;
const T = TORCH_TICKS;

/** The item barrels are filled with by default: it stacks to 64, which is what mc-tick assumes for every item */
export const ROM_ITEM = "minecraft:cobblestone";

/** Items in a barrel that reads `value` */
export function barrelFill(value: number, item = ROM_ITEM): number {
  return minItemsForSignal(value, CONTAINER_SLOTS["minecraft:barrel"]!, itemFacts(item).maxStackSize);
}

/** The note that tells a builder what to put into a barrel */
export function barrelNote(value: number, item: string): string {
  const count = barrelFill(value, item);
  return count ? `Fill with ${count} × ${item.replace(/^minecraft:/, "")}: a comparator reads ${value}.` : "Leave empty: a comparator reads 0.";
}

function barrel(value: number, item: string): BlockSpec {
  const stacks = stacksOf(barrelFill(value, item), itemFacts(item).maxStackSize);
  return B.of("minecraft:barrel", { facing: "up", open: false }).withSlots(stacks.map((s, slot) => ({ slot, id: item, count: s.count })));
}

/** Cells of a component under construction: refuses a cell placed twice; diodes and dust get a support below */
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
  /** Something that needs a block under it */
  onSupport(at: Vec3, spec: BlockSpec): void {
    this.put(at, spec);
    const below: Vec3 = [at[0], at[1] - 1, at[2]];
    if (!this.#cells.has(below.join(","))) this.block(below);
  }
  dust(at: Vec3): void {
    this.onSupport(at, B.of("minecraft:redstone_wire", {}));
  }
  repeater(at: Vec3, towards: Dir): void {
    this.onSupport(at, B.repeater(1).signalTowards(towards));
  }
  comparator(at: Vec3, towards: Dir, mode: "compare" | "subtract"): void {
    this.onSupport(at, B.comparator(mode).signalTowards(towards));
  }
  has(at: Vec3): boolean {
    return this.#cells.has(at.join(","));
  }
  placeInto(c: { block(b: BlockSpec | typeof M.support): { at(p: Vec3): unknown } }): void {
    for (const { at, spec } of this.#cells.values()) c.block(spec).at(at);
  }
}

// ----- Core -----

/** Cells of the core in the ROM frame */
export const ROM_CORE = {
  barrel: (w: number): Vec3 => [w % 2 ? 4 : 0, 0, 2 * w],
  kill: (w: number): Vec3 => [w % 2 ? 3 : 1, 0, 2 * w + 2],
  /** The analog output: the cell the copy comparator after the last word powers */
  out: (n: number): Vec3 => [2, 0, 2 * n + 4],
} as const;

/** The core's delay from a word's kill port to the output: S, C, the chain from the word on, the copy comparator */
export const romKillToOut = (n: number, w: number): number => R + C + C * (n - w) + 2 * C;

/**
 * The words, their comparators and the chain: inputs kill0…, output `out` (analog: the strength of the one word not
 * killed; with several words alive, the strongest).
 */
export function romCore(words: readonly number[], item = ROM_ITEM): ComponentType<Record<string, never>> {
  const n = words.length;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`romCore: ${n} words is not a power of 2 (2, 4, 8, 16).`);
  for (const v of words) if (!Number.isInteger(v) || v < 0 || v > 15) throw new Error(`romCore: word ${v} is not 0–15.`);
  return component({ name: `RomCore${n}`, description: `${n} barrels read by gated comparators, chained along z.`, status: "draft" }, (c) => {
    const cells = new Cells(`RomCore${n}`);
    for (let w = 0; w < n; w++) {
      const z = 2 * w;
      const even = w % 2 === 0;
      cells.put(ROM_CORE.barrel(w), barrel(words[w]!, item));
      c.note(`Word ${w}. ${barrelNote(words[w]!, item)}`, ROM_CORE.barrel(w));
      cells.comparator([even ? 1 : 3, 0, z], even ? "east" : "west", "subtract");
      cells.repeater([even ? 1 : 3, 0, z + 1], "north");
      cells.block(ROM_CORE.kill(w));
      cells.block([2, 0, z]);
      cells.comparator([2, 0, z + 1], "south", "compare");
      c.input(`kill${w}`, ROM_CORE.kill(w), { kind: "signal", description: `on: word ${w} reads 0` });
    }
    // Two copy comparators: the strength decoder's first constants then clear the last kill port
    cells.block([2, 0, 2 * n]);
    cells.comparator([2, 0, 2 * n + 1], "south", "compare");
    cells.block([2, 0, 2 * n + 2]);
    cells.comparator([2, 0, 2 * n + 3], "south", "compare");
    cells.placeInto(c);
    c.output("out", ROM_CORE.out(n), { kind: "signal", description: "analog: the word that is not killed, as signal strength" });
    for (let w = 0; w < n; w++) c.delay(`kill${w}`, "out", romKillToOut(n, w), "game-mechanic", "side repeater, the word's comparator, the chain from the word on, two copy comparators");
  });
}

// ----- Decoders -----

/** A literal line of one decoder side: bit, polarity (true = the line carries a_bit) and x */
export interface RomLine {
  readonly bit: number;
  readonly positive: boolean;
  readonly x: number;
}

/**
 * The lines of a side, nearest the core first: west (even words) a0, a1, ¬a1, a2, ¬a2, …; east (odd words) ¬a0, a1,
 * ¬a1, … A word's kill taps the literals it does not match: a0 kills every even word, ¬a0 every odd word.
 */
export function romLines(k: number, side: "west" | "east"): RomLine[] {
  const x = (m: number) => (side === "west" ? -2 - 3 * m : 6 + 3 * m);
  const out: RomLine[] = [{ bit: 0, positive: side === "west", x: x(0) }];
  for (let i = 1; i < k; i++) out.push({ bit: i, positive: true, x: x(2 * i - 1) }, { bit: i, positive: false, x: x(2 * i) });
  return out;
}

/** x of a bit's feed block (z = -5): between its two lines, or beside the a0 line */
export function romFeedX(bit: number, side: "west" | "east"): number {
  if (bit === 0) return side === "west" ? -1 : 5;
  const a = side === "west" ? -2 - 3 * (2 * bit - 1) : 6 + 3 * (2 * bit - 1);
  return side === "west" ? a - 1 : a + 1;
}

/** Whether a word's kill taps a line: the line's literal is 1 when the address does not match the word */
const taps = (w: number, line: RomLine): boolean => (line.positive ? ((w >> line.bit) & 1) === 0 : ((w >> line.bit) & 1) === 1);

/**
 * One decoder side: inputs feed0… (blocks at z = -5), outputs kill<w> at the core's kill ports of its words. Lines
 * get a repeater in a plane that is not a kill plane where their strength would run out.
 */
export function romDecoder(k: number, side: "west" | "east"): ComponentType<Record<string, never>> {
  const n = 1 << k;
  return component({ name: `RomDecoder${n}${side === "west" ? "W" : "E"}`, description: `address decoder of a ${n}-word barrel ROM, ${side} side.`, status: "draft" }, (c) => {
    const cells = new Cells(`RomDecoder ${side}`);
    const words = Array.from({ length: n }, (_, w) => w).filter((w) => (w % 2 === 0) === (side === "west"));
    const killZ = new Map(words.map((w) => [2 * w + 2, w]));
    const lines = romLines(k, side);
    const east = side === "east" ? -1 : 1; // the chain runs towards the core: +x on the west side, -x on the east
    const zEnd = Math.max(...killZ.keys());
    // Lines: start element at z = -2 on the start block (z = -3), dust from z = -1 (strength 15)
    const lineDelay = new Map<string, number>(); // `${m},${z}` → repeaters passed before z
    lines.forEach((line, m) => {
      cells.block([line.x, 1, -3]);
      if (line.positive) cells.repeater([line.x, 1, -2], "south");
      else cells.put([line.x, 1, -2], B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true }));
      let strength = 15;
      let reps = 0;
      for (let z = -1; z <= zEnd; z++) {
        const w = killZ.get(z);
        lineDelay.set(`${m},${z}`, reps);
        if (w !== undefined) {
          cells.block([line.x, 0, z]); // the chain's block
          if (taps(w, line)) {
            cells.put([line.x, 1, z], B.of("minecraft:redstone_wire", {}));
            strength--;
            if (strength < 1) throw new Error(`romDecoder: line ${m} runs out at z = ${z}.`);
          } else {
            cells.put([line.x, 1, z], B.repeater(1).signalTowards("south"));
            strength = 16;
            reps++;
          }
        } else if (strength <= 3 && z < zEnd) {
          cells.repeater([line.x, 1, z], "south");
          strength = 16;
          reps++;
        } else {
          cells.dust([line.x, 1, z]);
          strength--;
        }
        if (strength === 16) strength = 15;
      }
    });
    // OR chains in the kill planes: block (line), repeater, dust, … into the kill port
    for (const [z] of killZ) {
      lines.forEach((line, m) => {
        cells.repeater([line.x + east, 0, z], side === "west" ? "east" : "west");
        cells.dust([line.x + 2 * east, 0, z]);
        // A cover keeps the chain dust from joining the next line's dust one block higher
        if (m > 0) cells.block([line.x + 2 * east, 1, z]);
      });
    }
    // Feeds: a block at z = -5, a repeater into the support of the dust that powers the start blocks
    for (let bit = 0; bit < k; bit++) {
      const fx = romFeedX(bit, side);
      cells.block([fx, 0, -5]);
      cells.repeater([fx, 0, -4], "south");
      if (bit > 0) {
        cells.dust([fx, 1, -3]);
        cells.dust([fx - east, 1, -3]);
      } else {
        // Alone, it must be a cross to power the start block beside it (pasted as a dot it would not)
        cells.onSupport([fx, 1, -3], B.of("minecraft:redstone_wire", { north: "side", east: "side", south: "side", west: "side", power: 0 }));
      }
      c.input(`feed${bit}`, [fx, 0, -5], { kind: "signal", description: `address bit ${bit}` });
    }
    cells.placeInto(c);
    for (const w of words) {
      const z = 2 * w + 2;
      const at: Vec3 = side === "west" ? [ROM_CORE.kill(w)[0], 0, z] : [ROM_CORE.kill(w)[0], 0, z];
      c.output(`kill${w}`, at, { kind: "signal", description: `kill of word ${w}` });
      for (let bit = 0; bit < k; bit++) {
        const tapped = lines.map((l, m) => ({ l, m })).filter(({ l }) => l.bit === bit && taps(w, l));
        const ticks = tapped.map(({ l, m }) => R + (l.positive ? R : T) + R * lineDelay.get(`${m},${z}`)! + R * (m + 1));
        c.delay(`feed${bit}`, `kill${w}`, { min: Math.min(...ticks), max: Math.max(...ticks) }, "game-mechanic", "feed repeater, line start (repeater or torch), line repeaters, the OR chain's repeaters");
      }
    }
  });
}

// ----- Address head -----

interface PathCell {
  readonly at: Vec3;
}

/**
 * The dust U of one address bit: from its input (north of the crossbar, at x = 2) along the crossbar at height
 * 1 + 2·bit to both feed columns, down a staircase and south to dust on top of the feed blocks. Repeaters go on flat
 * cells where the strength would run out. Returns the repeater count on the longer side.
 */
function addressU(cells: Cells, bit: number): { reps: number; port: Vec3 } {
  const h = 1 + 2 * bit;
  const zc = -6 - 3 * bit;
  const mid = 2;
  cells.block([mid, h, zc - 2]);
  cells.repeater([mid, h, zc - 1], "south");
  let worst = 0;
  for (const side of ["west", "east"] as const) {
    const fx = romFeedX(bit, side);
    const dir = side === "west" ? -1 : 1;
    // The path from the crossbar's middle: along x, then down the staircase, then flat south to the feed
    const path: PathCell[] = [];
    for (let x = mid; x !== fx + dir; x += dir) path.push({ at: [x, h, zc] });
    for (let s = 1; s <= h - 1; s++) path.push({ at: [fx, h - s, zc + s] });
    for (let z = zc + h; z <= -5; z++) path.push({ at: [fx, 1, z] });
    // A repeater may stand where the path runs straight on one level; the level of each dust falls by 1
    const capable = path.map((p, i) => {
      const prev = path[i - 1]?.at;
      const next = path[i + 1]?.at;
      return !!prev && !!next && prev[1] === p.at[1] && next[1] === p.at[1] && next[0] - p.at[0] === p.at[0] - prev[0] && next[2] - p.at[2] === p.at[2] - prev[2];
    });
    const nextStop = (i: number) => {
      for (let j = i + 1; j < path.length; j++) if (capable[j]) return j;
      return path.length - 1;
    };
    let level = 16; // the input repeater's dust gets 15
    let reps = 0;
    path.forEach((p, i) => {
      const last = i === path.length - 1;
      if (capable[i] && level - 1 - (nextStop(i) - i) < 1) {
        const next = path[i + 1]!.at;
        const towards: Dir = next[0] !== p.at[0] ? (next[0] > p.at[0] ? "east" : "west") : next[2] > p.at[2] ? "south" : "north";
        cells.repeater(p.at, towards);
        level = 16;
        reps++;
        return;
      }
      level--;
      if (level < 1) throw new Error(`romAddress: bit ${bit} runs out of strength at ${p.at.join(",")}.`);
      if (side === "east" && i === 0) return; // the middle cell is shared with the west side
      // The last dust lies on the decoder's feed block
      if (last) cells.put(p.at, B.of("minecraft:redstone_wire", {}));
      else cells.dust(p.at);
    });
    worst = Math.max(worst, reps);
  }
  return { reps: worst, port: [mid, h, zc - 2] };
}

/** The address head: inputs a0… (blocks north of the U's), outputs west<i> and east<i> on the feed blocks */
export function romAddress(k: number): ComponentType<Record<string, never>> {
  return component({ name: `RomAddress${k}`, description: `${k} address bits, each fed to both decoder sides.`, status: "draft" }, (c) => {
    const cells = new Cells(`RomAddress${k}`);
    const us = Array.from({ length: k }, (_, bit) => addressU(cells, bit));
    cells.placeInto(c);
    us.forEach((u, bit) => {
      c.input(`a${bit}`, u.port, { kind: "signal", description: `address bit ${bit}: a block, any power` });
      for (const side of ["west", "east"] as const) {
        c.output(`${side}${bit}`, [romFeedX(bit, side), 0, -5], { kind: "signal", description: `bit ${bit} into the ${side} decoder's feed block` });
        c.delay(`a${bit}`, `${side}${bit}`, { min: R, max: R * (1 + u.reps) }, "game-mechanic", "input repeater and the U's repeaters");
      }
    });
  });
}

// ----- Strength → bits -----

/** Delays of one stage of the strength → bits decoder */
export const A2B_DELAYS = {
  /** J → b: the threshold comparator and the repeater after it */
  toBit: C + R,
  /** J → next J, fastest: the remainder comparator and two copy comparators */
  passMin: 3 * C,
  /** J → next J through the bit: threshold, repeater, repeater into Z, gate comparator, remainder, two copies */
  passMax: C + R + R + C + C + 2 * C,
} as const;

/** Stage pitch of the strength → bits decoder along x */
export const A2B_PITCH = 6;

/**
 * Signal strength → 4 bits. Input s: the block J at (0,0,0), powered from the west. Stage k = 3, 2, 1 at x = 0, 6, 12,
 * everything but the chain north of it: T = J − (2^k − 1) gives b_k; a gate comparator G gives 2^k while b_k is on
 * (it reads 15 from a block the bit powers and subtracts the constant 15 − 2^k); R = J − G is the remainder, copied
 * twice into the next stage's J. b0 is the last remainder. Outputs b3 (0,0,-5), b2 (6,0,-5), b1 (12,0,-5),
 * b0 (20,0,0). The cells south of the chain stay empty: a comparator reading J would read a container there.
 */
export function analogToBinary(item = ROM_ITEM): ComponentType<Record<string, never>> {
  return component({ name: "AnalogToBinary", description: "Signal strength (0–15) → 4 bits, from comparators and constant barrels.", status: "draft" }, (c) => {
    const cells = new Cells("AnalogToBinary");
    const outs: Array<{ name: string; at: Vec3 }> = [];
    [3, 2, 1].forEach((k, i) => {
      const x0 = A2B_PITCH * i;
      cells.block([x0, 0, 0]); // J
      cells.comparator([x0 + 1, 0, 0], "east", "subtract"); // R
      cells.block([x0 + 2, 0, 0]); // K
      cells.comparator([x0 + 3, 0, 0], "east", "compare"); // copy
      cells.block([x0 + 4, 0, 0]);
      cells.comparator([x0 + 5, 0, 0], "east", "compare"); // copy into the next J
      cells.put([x0 - 2, 0, -1], barrel(2 ** k - 1, item));
      c.note(`Constant. ${barrelNote(2 ** k - 1, item)}`, [x0 - 2, 0, -1]);
      cells.comparator([x0 - 1, 0, -1], "east", "compare"); // constant 2^k - 1 into T's side
      cells.comparator([x0, 0, -1], "north", "subtract"); // T
      cells.comparator([x0 + 1, 0, -1], "south", "subtract"); // G into R's side
      cells.comparator([x0 + 2, 0, -1], "west", "compare"); // constant 15 - 2^k into G's side
      cells.put([x0 + 3, 0, -1], barrel(15 - 2 ** k, item));
      c.note(`Constant. ${barrelNote(15 - 2 ** k, item)}`, [x0 + 3, 0, -1]);
      cells.block([x0, 0, -2]); // T's output
      cells.block([x0 + 1, 0, -2]); // Z: G reads 15 from it while b is on
      cells.repeater([x0, 0, -3], "north"); // b
      cells.repeater([x0 + 1, 0, -3], "south"); // into Z
      cells.block([x0, 0, -4]);
      cells.dust([x0 + 1, 0, -4]);
      outs.push({ name: `b${k}`, at: [x0, 0, -5] });
    });
    const last = 3 * A2B_PITCH;
    cells.block([last, 0, 0]);
    cells.repeater([last + 1, 0, 0], "east");
    outs.push({ name: "b0", at: [last + 2, 0, 0] });
    cells.placeInto(c);
    c.input("s", [0, 0, 0], { kind: "signal", description: "analog: the block J of the first stage, powered from the west" });
    const a = A2B_DELAYS;
    outs.forEach((o, i) => {
      c.output(o.name, o.at, { kind: "signal", description: `bit ${3 - i} of the strength` });
      // Stage i's J is reached after i stages; b0 after three and its repeater
      const own = i < 3 ? a.toBit : R;
      c.delay("s", o.name, { min: i * a.passMin + own, max: i * a.passMax + own }, "game-mechanic", "threshold and bit repeater; earlier stages pass the remainder");
    });
  });
}

// ----- The ROM -----

/**
 * A barrel ROM with 2^k words of 4 bits (k = 1…4): `words[a]` is the value at address a. Inputs a0… (bit 0 first),
 * outputs `s` (the analog word, before the bit decoder) and b0…b3.
 */
export function barrelRom(words: readonly number[], opts: { readonly name?: string; readonly item?: string } = {}): ComponentType<Record<string, never>> {
  const n = words.length;
  const k = Math.log2(n);
  if (!Number.isInteger(k) || k < 1 || k > 4) throw new Error(`rom: ${n} words; give 2, 4, 8 or 16.`);
  const item = opts.item ?? ROM_ITEM;
  return component({ name: opts.name ?? `BarrelRom${n}`, description: `${n}-word barrel ROM, 4-bit words, address a0…a${k - 1}.`, status: "draft" }, (c) => {
    const core = c.add(romCore(words, item), undefined, "core").at([0, 0, 0]);
    const west = c.add(romDecoder(k, "west"), undefined, "west").at([0, 0, 0]);
    const east = c.add(romDecoder(k, "east"), undefined, "east").at([0, 0, 0]);
    const head = c.add(romAddress(k), undefined, "address").at([0, 0, 0]);
    // The strength decoder: its chain runs south from the core's output (its x is the ROM's z, its north the ROM's east)
    const bits = c.add(analogToBinary(item), undefined, "bits").at(ROM_CORE.out(n)).rotated(1);
    for (let w = 0; w < n; w++) c.connect((w % 2 === 0 ? west : east).port(`kill${w}`), core.port(`kill${w}`));
    for (let bit = 0; bit < k; bit++) {
      c.connect(head.port(`west${bit}`), west.port(`feed${bit}`));
      c.connect(head.port(`east${bit}`), east.port(`feed${bit}`));
      c.expose(`a${bit}`, head.port(`a${bit}`));
    }
    c.connect(core.port("out"), bits.port("s"));
    for (let b = 0; b < 4; b++) c.expose(`b${b}`, bits.port(`b${b}`));
  });
}
