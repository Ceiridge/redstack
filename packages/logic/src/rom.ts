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
 * - Lines (`romLine`): west for even words, east for odd words (the west line mirrored about x = 2, 2 blocks south).
 *   Each side's line carries the address as a signal strength x and loses 2 per word; the word whose line value is
 *   exactly 1 is the one alive. A repeater beside the line kills the words before it (x ≥ 2), a torch under the kill
 *   port the words after it (x = 0). See "Decoder" below.
 * - Address head (`romHead`): a chain of subtracting comparators north of word 0 computes 1 + 2·(address >> 1)
 *   from a redstone block, with composters as the weights; a0 gates it onto the west or the east line. Its inputs
 *   are blocks on the west face.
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

/**
 * The item barrels are filled with by default. The fill depends only on the item's stack size (count / stack size per
 * slot), so an unstackable item needs the fewest: 210 for the 16 strengths 0–15, against 12,967 of a 64-stack item.
 * A wooden shovel is the cheapest unstackable item to craft.
 */
export const ROM_ITEM = "minecraft:wooden_shovel";

/** Items in a barrel that reads `value` */
export function barrelFill(value: number, item = ROM_ITEM): number {
  return minItemsForSignal(value, CONTAINER_SLOTS["minecraft:barrel"]!, itemFacts(item).maxStackSize);
}

/** The note that tells a builder what to put into a barrel */
/** Why a data barrel needs no item frame (see `c.label`) */
const DATA_BARREL = "a data barrel: its count, not its item, is the value, filled once from its note; nobody refills it";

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
  return component({ name: `RomCore${n}`, description: `${n} barrels read by gated comparators, chained along z.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RomCore${n}`);
    for (let w = 0; w < n; w++) {
      const z = 2 * w;
      const even = w % 2 === 0;
      cells.put(ROM_CORE.barrel(w), barrel(words[w]!, item));
      c.note(`Word ${w}. ${barrelNote(words[w]!, item)}`, ROM_CORE.barrel(w));
      c.accept("unlabelled-container", ROM_CORE.barrel(w), DATA_BARREL);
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

// ----- Decoder: the address as a signal strength -----

/**
 * The analog decoder. Each side (west: even words, east: odd words) has one line along z that carries a signal
 * strength x. Word j of a side (j = w >> 1) reads the line at its plane: x_j = max(0, x_0 − 2j). The word is alive
 * only where x_j = 1: a repeater that reads the line one dust later kills it when x_j ≥ 2 (words before the
 * address), and a torch kills it when x_j = 0 (words after the address). The head sets x_0 = 1 + 2·(address >> 1)
 * on the side that a0 selects and 0 on the other, so exactly one word is alive.
 *
 * The head computes U = 15 − 2·¬a1 − 4·¬a2 − 8·¬a3 (= 1 + 2·(address >> 1)) with a chain of subtracting comparators
 * from a redstone block. Each stage subtracts a gate comparator's output: 2^i from a composter of level 2^i, which the
 * address bit cancels from the side. Bits a ROM does not have subtract their weight always. The west line gets
 * U − 15·a0, the east line U − 15·¬a0 (a torch on the a0 port, routed under the head). Composters hold their level
 * as block state: the constants need no items.
 */

/** Words per side, the line's value at word j and whether the word is killed: the decoder's arithmetic */
export function romLineValues(k: number, address: number, side: "west" | "east"): number[] {
  const u = 15 - [1, 2, 3].reduce((s, i) => s + (i < k && (address >> i) & 1 ? 0 : 2 ** i), 0);
  const x0 = (address & 1) === (side === "west" ? 0 : 1) ? u : 0;
  return Array.from({ length: 1 << (k - 1) }, (_, j) => Math.max(0, x0 - 2 * j));
}

/** A word is killed unless its line value is exactly 1 */
export const romKilled = (x: number): boolean => x - 1 >= 1 || x === 0;

type Side = "west" | "east";

/** The east side is the west side mirrored in x (about x = 2) and moved 2 blocks south */
function sideFrame(side: Side) {
  const east = side === "east";
  const at = (x: number, y: number, z: number): Vec3 => (east ? [4 - x, y, z + 2] : [x, y, z]);
  const dir = (d: Dir): Dir => (east && (d === "east" || d === "west") ? (d === "east" ? "west" : "east") : d);
  return { at, dir };
}

/** Where a side's line starts (the cell its first value x_0 reaches) */
export const romLineStart = (side: Side): Vec3 => sideFrame(side).at(-1, 0, 1);

/**
 * One side's line for `m` words (west: even words 0, 2, …; east: odd words). Input `start` (the line's first dust,
 * value x_0), outputs kill<w> at the core's kill ports. Per word j, in the west frame: a comparator Q (j ≥ 1) at
 * (−1,0,4j) keeps the line lossless and the dust after it loses 2 per word; a comparator B at (0,−1,4j+1) reads the
 * line's support block and powers the word's side-repeater support (1,−1,4j+1), on which a torch under the kill
 * port hangs (on: x_j = 0); a repeater at (0,0,4j+2) reads the line one dust later (on: x_j ≥ 2) into the kill port.
 */
export function romLine(m: number, side: Side): ComponentType<Record<string, never>> {
  return component({ name: `RomLine${m}${side === "west" ? "W" : "E"}`, description: `analog word select of a barrel ROM, ${side} side (${m} words).`, status: "game-tested" }, (c) => {
    const { at, dir } = sideFrame(side);
    const cells = new Cells(`RomLine ${side}`);
    for (let j = 0; j < m; j++) {
      const z = 4 * j;
      if (j > 0) cells.comparator(at(-1, 0, z), "south", "compare");
      for (const dz of j === m - 1 ? [1, 2] : [1, 2, 3]) cells.dust(at(-1, 0, z + dz));
      cells.comparator(at(0, -1, z + 1), dir("east"), "compare");
      cells.repeater(at(0, 0, z + 2), dir("east"));
      // Under the kill port, hanging on the side repeater's support (the core's block)
      cells.put(at(1, -1, z + 2), B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true }));
    }
    cells.placeInto(c);
    c.input("start", romLineStart(side), { kind: "signal", description: "analog: x_0, the value of the side's first word" });
    for (let j = 0; j < m; j++) {
      const w = 2 * j + (side === "west" ? 0 : 1);
      c.output(`kill${w}`, ROM_CORE.kill(w), { kind: "signal", description: `kill of word ${w}: the repeater (x ≥ 2) or the torch (x = 0)` });
      c.delay("start", `kill${w}`, { min: C * j + R, max: C * j + C + T }, "game-mechanic", "the line's comparators, then the repeater or the comparator and the torch");
    }
  });
}

/** The head's subtract chain along x = −1 (north of word 0): R_1 at z = −2 and every 4 blocks north, relays between */
const HEAD_STAGE_Z = (i: number): number => -2 - 4 * (i - 1);
/** Composter levels: the weight 2^i of stage i */
const HEAD_STAGES = [1, 2, 3] as const;

/** The head's input port of address bit i */
export function romAddressPort(i: number): Vec3 {
  return i === 0 ? [-3, 0, 0] : [-2, 0, HEAD_STAGE_Z(i) - 2];
}

/** Comparators from stage i's subtracter down to the chain's end (R_1), relays included */
const chainComparators = (i: number): number => 2 * i - 1;

/** Head delays: a_i → x_0 of each side */
export function romHeadDelay(i: number, side: Side): number {
  // The east value leaves the chain's end through 3 relays, its gate, 2 relays and the line's first comparator
  const tail = side === "west" ? C : 7 * C;
  if (i === 0) return side === "west" ? R + C : T + R + 4 * C;
  return R + C + C * chainComparators(i) + tail;
}

/**
 * The address head of a 2^k-word ROM: inputs a0… (blocks on the west face), outputs west and east (the lines'
 * starts, analog). See the decoder comment above.
 */
export function romHead(k: number): ComponentType<Record<string, never>> {
  return component({ name: `RomHead${k}`, description: `${k} address bits → the two lines' start values of a barrel ROM.`, status: "game-tested" }, (c) => {
    const cells = new Cells(`RomHead${k}`);
    // The chain: redstone block, R_3, dust, relay, dust, R_2, …, R_1, D (the value U), the west gate
    const top = HEAD_STAGE_Z(3) - 1;
    cells.put([-1, 0, top], B.of("minecraft:redstone_block", {}));
    for (let z = top + 1; z <= -1; z++) {
      const stage = HEAD_STAGES.find((i) => HEAD_STAGE_Z(i) === z);
      if (stage) cells.comparator([-1, 0, z], "south", "subtract");
      else if ((z - HEAD_STAGE_Z(1)) % 4 === 2 || (z - HEAD_STAGE_Z(1)) % 4 === -2) cells.comparator([-1, 0, z], "south", "compare");
      else cells.dust([-1, 0, z]);
    }
    for (const i of HEAD_STAGES) {
      const z = HEAD_STAGE_Z(i);
      // The gate: a composter of level 2^i read into the stage's side; the address bit cancels it
      cells.put([-3, 0, z], B.of("minecraft:composter", { level: 2 ** i }));
      cells.comparator([-2, 0, z], "east", "subtract");
      c.note(`Composter at level ${2 ** i} (${2 ** i} layers of compost): the weight of address bit ${i}.`, [-3, 0, z]);
      if (i < k) {
        cells.repeater([-2, 0, z - 1], "south");
        cells.block(romAddressPort(i));
      }
    }
    // West: the gate Q_0 subtracts a0 (a repeater from the a0 port)
    cells.comparator([-1, 0, 0], "south", "subtract");
    cells.block(romAddressPort(0));
    cells.repeater([-2, 0, 0], "east");
    // East: three relays (not dust: dust at (2,0,-1) would take the strength of the chain's first block K south of
    // it), the gate (side: NOT a0), a relay, down to the east line's first comparator
    for (const x of [0, 1, 2]) cells.comparator([x, 0, -1], "east", "compare");
    cells.comparator([3, 0, -1], "east", "subtract");
    cells.comparator([4, 0, -1], "east", "compare");
    cells.dust([5, 0, -1]);
    cells.comparator([5, 0, 0], "south", "compare");
    cells.dust([5, 0, 1]);
    cells.comparator([5, 0, 2], "south", "compare");
    // NOT a0: a torch on the a0 port, dust under the head to a repeater into the east gate's side
    cells.put([-3, 0, -1], B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true }));
    cells.dust([-3, -1, -1]);
    cells.dust([-3, -2, -2]);
    for (let x = -3; x <= 1; x++) cells.dust([x, -2, -3]);
    cells.dust([2, -1, -3]);
    cells.dust([3, 0, -3]);
    cells.repeater([3, 0, -2], "south");
    cells.placeInto(c);
    for (let i = 0; i < k; i++) c.input(`a${i}`, romAddressPort(i), { kind: "signal", description: `address bit ${i}: a block, any power` });
    for (const side of ["west", "east"] as const) {
      c.output(side, romLineStart(side), { kind: "signal", description: `analog: the ${side} line's first value` });
      for (let i = 0; i < k; i++) c.delay(`a${i}`, side, romHeadDelay(i, side), "game-mechanic", i ? "the bit's repeater and gate, the subtract chain, the side's relays and gate" : "the gate's side input (repeater, or torch and repeater)");
    }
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
  return component({ name: "AnalogToBinary", description: "Signal strength (0–15) → 4 bits, from comparators and constant barrels.", status: "game-tested" }, (c) => {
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
      c.accept("unlabelled-container", [x0 - 2, 0, -1], DATA_BARREL);
      cells.comparator([x0 - 1, 0, -1], "east", "compare"); // constant 2^k - 1 into T's side
      cells.comparator([x0, 0, -1], "north", "subtract"); // T
      cells.comparator([x0 + 1, 0, -1], "south", "subtract"); // G into R's side
      cells.comparator([x0 + 2, 0, -1], "west", "compare"); // constant 15 - 2^k into G's side
      cells.put([x0 + 3, 0, -1], barrel(15 - 2 ** k, item));
      c.note(`Constant. ${barrelNote(15 - 2 ** k, item)}`, [x0 + 3, 0, -1]);
      c.accept("unlabelled-container", [x0 + 3, 0, -1], DATA_BARREL);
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
  return component({ name: opts.name ?? `BarrelRom${n}`, description: `${n}-word barrel ROM, 4-bit words, address a0…a${k - 1}.`, status: "game-tested" }, (c) => {
    const core = c.add(romCore(words, item), undefined, "core").at([0, 0, 0]);
    const head = c.add(romHead(k), undefined, "head").at([0, 0, 0]);
    const lines = { west: c.add(romLine(n / 2, "west"), undefined, "west").at([0, 0, 0]), east: c.add(romLine(n / 2, "east"), undefined, "east").at([0, 0, 0]) };
    // The strength decoder: its chain runs south from the core's output (its x is the ROM's z, its north the ROM's east)
    const bits = c.add(analogToBinary(item), undefined, "bits").at(ROM_CORE.out(n)).rotated(1);
    for (const side of ["west", "east"] as const) c.connect(head.port(side), lines[side].port("start"));
    for (let w = 0; w < n; w++) c.connect(lines[w % 2 === 0 ? "west" : "east"].port(`kill${w}`), core.port(`kill${w}`));
    for (let bit = 0; bit < k; bit++) c.expose(`a${bit}`, head.port(`a${bit}`));
    c.connect(core.port("out"), bits.port("s"));
    for (let b = 0; b < 4; b++) c.expose(`b${b}`, bits.port(`b${b}`));
  });
}
