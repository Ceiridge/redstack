/**
 * Pumpkin carving hub: the carving station of `pumpkin-carving-station.ts` with one control area beside the AFK spot
 * (docs/designs/pumpkin-carving-hub.md). The machine is the same; what changes is how a human runs it:
 *
 * - **Pumpkins:** dropped into a trough in the floor of the control area. A carousel carries them up a bubble lift
 *   and along two lanes over tap hoppers; each tap fills a column of chests, and the chests drain into the feeder.
 *   What no tap took falls back into the trough and rides again, so nothing despawns as long as the taps have room
 *   within 5 minutes (about 15 stacks per tap per round).
 * - **Empty shulker boxes:** dropped onto one hopper in the floor at the AFK entrance. It splits them between the two
 *   loaders (half each while both have room), so dropping back every empty box that /sell returns refills both.
 * - **Full boxes:** both loaders' boxes go into one ejector and a bubble lift that fills the full-box chests in the
 *   control area.
 * - **Shears:** one double chest above the control area, opened from below.
 * - **Pause:** the shears chute's lever (SettleChute `pause`).
 */

import { B, type Assembly, M, type ResolvedAssembly, type Vec3, assembly, component } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";
import { itemFacts, timing } from "@redstack/mechanics";
import { AfkClicker, BubbleLift, CALIBRATED_SENSOR_ACTIVE_TICKS, FastShulkerLoader, MeteredInput, filledShulker, PulseFeeder, SculkPair, SettleChute, ShulkerLoader, StrayCatcher } from "@redstack/stdlib";

const PUMPKIN = "minecraft:pumpkin";
/** Game ticks per pumpkin with right-click held (measured on the carving station) */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;
const SHEARS_USES = itemFacts("shears").maxDamage;
/** Stacks a tap hopper absorbs before a dropped stack despawns: 5 slots at once, then one item per 8 game ticks for 6,000 game ticks */
export const STACKS_PER_TAP_IN_5_MIN = 5 + 6_000 / 8 / 64;

/**
 * Where the operator drops bought items: no block, an outside supply of loose items into the cell it stands for, at the
 * average rate the farm uses (as in the kelp smoker station).
 */
export const DropSpot = component(
  { name: "DropSpot", description: "The operator drops loose items here. Output: out (the cell itself).", status: "draft", params: { item: PUMPKIN, perHour: 4_500 } },
  (c, { item, perHour }) => {
    c.output("out", [0, 0, 0], { item, external: true, rate: { perHour, basis: "estimate", note: "dropped by the operator: what the farm uses on average" } });
    c.viewpoint([0, 0, 0], "operator");
  },
);

/** A stretch of an item path without blocks of its own (the blocks are its parent's): for the flow model */
export const Passage = component(
  {
    name: "Passage",
    description: "Marks where loose items enter and leave a stretch of the parent's blocks. Input: in. Output: out.",
    status: "draft",
    params: { from: [[0, 0, 0]] as readonly Vec3[], to: [0, 0, 1] as Vec3, item: PUMPKIN, perHour: 9_000, what: "a stretch" },
  },
  (c, { from, to, item, perHour, what }) => {
    c.input("in", [...from], { item, description: `Items entering ${what}.` });
    c.output("out", to, { item, description: `Items leaving ${what}.` });
    c.passes("in", "out", perHour, perHour >= 1_000_000 ? "estimate" : "game-mechanic", what);
  },
);

/**
 * Stacks one tap takes in a round (5 minutes) when a whole round is dropped as one clump and the stock already holds
 * pumpkins, so the line to the feeder is backed up: Horizon, 286 of 352 with 24 taps, 363 of 420 with 30 (11.9 and
 * 12.1 per tap). Into an empty stock (the line still takes items) 15 or more: 352 of 352 with 24 taps, 420 of 420
 * with 30.
 */
export const ROUND_STACKS_PER_TAP = 12;

/** Taps of a stock with `cells` cells per lane: the upper lane has cells 0 … cells-2, the lower 1 … cells-1, minus one joint per 8 cells of flow */
export function stockTaps(cells: number): { upper: number[]; lower: number[] } {
  const upper: number[] = [];
  const lower: number[] = [];
  for (let z = 0; z <= cells - 2; z++) if (z % 8 !== 7) upper.push(z);
  for (let z = cells - 1; z >= 1; z--) if ((cells - 1 - z) % 8 !== 7) lower.push(z);
  return { upper, lower };
}

/** Stacks the stock holds: four chest columns of `cells` halves, and every hopper in it (5 stacks each) */
export function stockStacks(cells: number): number {
  const { upper, lower } = stockTaps(cells);
  const hoppers = upper.length + lower.length + cells /* line */ + cells /* upper → lower drains, both sides */ + cells /* west drains and the hoppers under the taps */ + 1;
  return 4 * cells * 27 + 5 * hoppers;
}

/**
 * The pumpkin stock with its carousel, in its own frame: the lanes run along +z at x = 0, chest columns at x = ±1, the
 * line to the feeder at x = -1, y = 2 (leaving at z = 0 towards -x). `cells` (even) chest halves per column.
 *
 *   y = 7   roof of the upper lane (the lift's gate at z = 0 drops into it)
 *   y = 6   upper lane, +z, cells 0 … cells-2, gate at cells-1           walls
 *   y = 5   upper taps (→ west on even z, → east on odd z)               upper chests at x = ±1
 *   y = 4   lower lane, -z, cells cells-1 … 1, gate at 0 over the shaft   drains (odd z) from the upper chests
 *   y = 3   lower taps                                                   lower chests at x = ±1
 *   y = 2   hoppers under the taps (odd z) and the line at x = -1        drains at x = +1 (odd z) → west
 *   y = 0,1 the control area: the shaft at z = 0 behind glass
 *   y = -1  drop holes over the trough (z = 2 … 6)
 *   y = -2  trough, -z from its source at z = 6 to the lift's joint at z = -2; the lift's column at z = -3
 *
 * The upper lane's gate drops the pumpkins into the lower lane's first cell; the lower lane's gate drops them down the
 * shaft into the trough, which carries them into the lift. A tap takes one stack per 8 game ticks while a clump of
 * stacks passes over it, and passes one item per 8 game ticks on: about 16.7 stacks within the 5 minutes a dropped
 * stack lives.
 */
export const PumpkinStock = component(
  {
    name: "PumpkinStock",
    description: "Carousel of tap hoppers over chest columns: pumpkins dropped into the trough fill the chests, which drain into a hopper line. Input: drop. Output: out.",
    status: "draft",
    params: { cells: 8, item: PUMPKIN },
  },
  (c, { cells: L, item }) => {
    if (!Number.isSafeInteger(L) || L < 4 || L % 2 !== 0) throw new Error("PumpkinStock: cells must be an even number, at least 4 (the chests pair along z).");
    const wall = () => c.materialBlock(M.wall);
    const glass = () => c.materialBlock(M.window);
    const gate = (facing: string) => B.of("oak_fence_gate", { facing, open: true, in_wall: false, powered: false });
    const sign = () => B.of(c.material(M.streamSign), { facing: "east" });
    const { upper, lower } = stockTaps(L);
    const tapFacing = (z: number) => (z % 2 === 0 ? "west" : "east");

    // Chest columns, both tiers: facing east, a left half joins the half south of it
    for (const x of [-1, 1]) {
      for (const y of [3, 5]) for (let z = 0; z < L; z++) c.block(B.chest().with({ facing: "east", type: z % 2 === 0 ? "left" : "right" })).at([x, y, z]);
      // Between the tiers: a drain under each upper double chest (its south half), glass elsewhere (the lower lane's
      // walls; a chest under a conductor does not open)
      for (let z = 0; z < L; z++) c.block(z % 2 === 1 ? B.hopper().outputTo("down") : glass()).at([x, 4, z]);
    }
    // Upper lane: a source every 8 cells, the cell before it a joint (a wall sign over packed ice)
    for (let z = 0; z <= L - 2; z++) {
      if (z % 8 === 7) c.block(sign()).at([0, 6, z]);
      else if (z % 8 === 0) c.block(B.water()).at([0, 6, z]);
      else c.keepClear([0, 6, z]);
      c.block(upper.includes(z) ? B.hopper().outputTo(tapFacing(z)) : B.of("packed_ice")).at([0, 5, z]);
    }
    for (let z = 0; z < L; z++) for (const x of [-1, 1]) c.block(glass()).at([x, 6, z]);
    // The drains beside the lower lane: the pumpkins float at the water's surface, above the hoppers' rims, and fall
    // into the lane's source cell straight from the gate above
    c.accept("hopper-wall", Array.from({ length: L / 2 }, (_, k) => [[-1, 4, 2 * k + 1], [1, 4, 2 * k + 1]] as Vec3[]).flat(), "the pumpkins float at the water's surface, above the drains' rims; they fall into the lane's first cell straight from the gate above");
    // The roof; over cell 1 the lift's glass that ends its run
    for (let z = 2; z < L; z++) c.block(wall()).at([0, 7, z]);
    c.block(gate("south")).at([0, 6, L - 1]);
    c.block(wall()).at([0, 6, L]);
    // The fall from the upper gate into the lower lane's first cell
    c.keepClear([0, 5, L - 1]);
    c.block(wall()).at([0, 5, L]);
    // Lower lane: flows -z from its source at cells-1
    for (let z = L - 1; z >= 1; z--) {
      const i = L - 1 - z;
      if (i % 8 === 7) c.block(sign()).at([0, 4, z]);
      else if (i % 8 === 0) c.block(B.water()).at([0, 4, z]);
      else c.keepClear([0, 4, z]);
      c.block(lower.includes(z) ? B.hopper().outputTo(tapFacing(z)) : B.of("packed_ice")).at([0, 3, z]);
    }
    c.block(wall()).at([0, 4, L]);
    c.block(gate("north")).at([0, 4, 0]);
    c.block(wall()).at([0, 4, -1]);

    // y = 2: the line under the chests at x = -1 runs -z and leaves west at z = 0 into a hopper that passes the
    // pumpkins on (`out`); under each tap of an odd cell a hopper that takes from it and from the drain beside it
    for (let z = 0; z < L; z++) c.block(B.hopper().outputTo(z === 0 ? "west" : "north")).at([-1, 2, z]);
    const exit = c.block(B.hopper().outputTo("west")).at([-2, 2, 0]);
    for (let z = 1; z < L; z += 2) {
      c.block(B.hopper().outputTo("west")).at([0, 2, z]);
      c.block(B.hopper().outputTo("west")).at([1, 2, z]);
    }
    for (let z = 2; z < L; z += 2) c.block(wall()).at([0, 2, z]);

    // The shaft from the lower gate down into the trough, glass where it passes the control area
    for (let y = -1; y <= 3; y++) c.keepClear([0, y, 0]);
    for (const p of [[0, 3, -1], [0, 2, -1], [1, 2, 0]] as const) c.block(wall()).at(p);
    for (let y = -1; y <= 1; y++) for (const p of [[1, y, 0], [-1, y, 0], [0, y, 1], [0, y, -1]] as const) c.block(glass()).at(p);

    // Trough: source at z = 6, flowing -z into the lift's joint at z = -2; drop holes above z = 2 … 6
    for (let z = -1; z <= 6; z++) {
      if (z === 6) c.block(B.water()).at([0, -2, z]);
      else c.keepClear([0, -2, z]);
      if (z >= 2) c.keepClear([0, -1, z]);
    }
    for (let z = -1; z <= 7; z++) {
      c.block(wall()).at([0, -3, z]);
      // Glass on the control area's side: a conductor there cut the dust stair of the seed loader below it, and the
      // loader never broke a full box (Fabric, 2026-12-14)
      c.block(glass()).at([-1, -2, z]);
      c.block(wall()).at([1, -2, z]);
    }
    c.block(wall()).at([0, -2, 7]);
    c.block(wall()).at([0, -1, 7]);
    // The control area's floor beside the drop holes (x = -1), the wall behind them (x = +1)
    for (let z = 1; z <= 7; z++) c.block(M.floor).at([-1, -1, z]);
    for (let z = 2; z <= 7; z++) c.block(wall()).at([1, -1, z]);

    // The lift: soul sand at z = -3, its column up to y = 7, the run along +z to the gate over the upper lane's first cell
    const lift = c.add(BubbleLift, { height: 10, item, exit: "gate", entry: "joint", entrySide: "front", cage: false }).at([0, -3, -3]).rotated(1);
    // Under the run's second cell (the lift leaves it open when its cage is off)
    c.block(glass()).at([0, 6, -1]);
    // The flow: drop holes → trough → lift → lanes and taps → line. What no tap took falls back into the trough and
    // rides again (a loop that carries no flow in the model, which takes no cycles).
    const trough = c.add(Passage, { from: Array.from({ length: 5 }, (_, i): Vec3 => [0, -1, 2 + i]), to: [0, -2, -2], item, perHour: 1_000_000, what: "the trough" }).at([0, 0, 0]);
    c.connect(trough.port("out"), lift.port("in"));
    const lanes = c.add(Passage, { from: [[0, 6, 0]], to: [-3, 2, 0], item, perHour: 72_000 / 8, what: "the lanes, taps, chests and the line into the feeder (one hopper)" }).at([0, 0, 0]);
    c.connect(lift.port("out"), lanes.port("in"));
    c.expose("drop", trough.port("in"));
    c.expose("out", lanes.port("out"));

    void exit;
    const taps = upper.length + lower.length;
    c.label(Array.from({ length: 5 }, (_, i): Vec3 => [0, -1, 2 + i]), item);
    const round = Math.floor(ROUND_STACKS_PER_TAP * taps);
    c.note(`Pumpkins: drop up to ${round} stacks (${((round * 64) / PUMPKINS_PER_HOUR).toFixed(1)} hours) at once into the holes over the trough, then step away. More: wait 5 minutes and drop the next ${round}. The stock holds ${Math.floor((stockStacks(L) * 64) / PUMPKINS_PER_HOUR)} hours.`, [0, -1, 4]);
  },
);

const BOX = "minecraft:shulker_box";

/**
 * Empty shulker boxes for both loaders from one drop hopper (hub frame: the AFK player at the origin). The hopper B0
 * in the floor at (-1,-1,0) passes boxes north into a hopper line along z = -1 to the carved loader's box hopper at
 * (5,-2,0); the hopper under B0 pulls them east into the seed loader's double chest (0,-2,0)/(0,-2,1). B0 takes one
 * box per 8 game ticks from the ground, and the hopper under it pulls each one out before B0 may push again: the seed
 * side fills first, and the boxes go north to the carved side once it is full (Horizon: 110 boxes → 73 and 37). The
 * seed side uses four boxes for each carved one; dropping back every empty box /sell returns refills both sides.
 * Capacity: seeds 73 boxes (double chest, B0's puller, the loader's hopper and dispenser), carved 54 (the line's
 * 8 hoppers, the loader's hopper and dispenser).
 */
export const BoxSplitter = component(
  {
    name: "BoxSplitter",
    description: "Drop hopper that splits empty shulker boxes between two loaders. Input: in. Outputs: seeds, carved.",
    status: "draft",
    params: {},
  },
  (c) => {
    const b0 = c.block(B.hopper().outputTo("north")).at([-1, -1, 0]);
    c.block(B.hopper().outputTo("east")).at([-1, -2, 0]);
    // Facing west, a left half joins the half north of it
    const supply = [c.block(B.chest().with({ facing: "west", type: "right" })).at([0, -2, 0]), c.block(B.chest().with({ facing: "west", type: "left" })).at([0, -2, 1])];
    for (let x = -1; x <= 4; x++) c.block(B.hopper().outputTo("east")).at([x, -1, -1]);
    c.block(B.hopper().outputTo("south")).at([5, -1, -1]);
    c.block(B.hopper().outputTo("down")).at([5, -1, 0]);
    c.label(b0, BOX);
    c.note("Empty shulker boxes: drop them onto this hopper in the floor, then step back. The seed loader's side fills first (73 boxes, 7 hours), the rest goes to the carved pumpkins' loader (up to 54, 21 hours). Drop back every empty box /sell returns. First fill: about 100 boxes.", b0);
    c.input("in", [-1, 0, 0], { item: BOX, description: "Empty boxes dropped onto the hopper in the floor." });
    c.output("seeds", [0, -3, 0], { item: BOX, description: "Below the seed loader's supply chest: its box hopper." });
    c.output("carved", [5, -2, 0], { item: BOX, description: "Into the carved loader's box hopper." });
    c.passes("in", "seeds", 9_000, "game-mechanic", "one hopper");
    c.passes("in", "carved", 9_000, "game-mechanic", "one hopper");
    void supply;
  },
);

/**
 * Full boxes from both loaders into the ejector's chest at (2,-7,-3) (hub frame): from the seed loader's output at
 * (0,-6,-3) and the carved loader's at (5,-6,-2). Hoppers move one box per 8 game ticks; the flow model counts the
 * 1,728 items inside each.
 */
export const BoxCollector = component(
  {
    name: "BoxCollector",
    description: "Hopper paths for full shulker boxes from two loaders into one chest. Inputs: seeds, carved. Output: out.",
    status: "draft",
    params: {},
  },
  (c) => {
    for (const [p, d] of [[[0, -6, -3], "east"], [[1, -6, -3], "down"], [[1, -7, -3], "east"], [[5, -6, -2], "west"], [[4, -6, -2], "west"], [[3, -6, -2], "down"], [[3, -7, -2], "north"], [[3, -7, -3], "west"]] as const) {
      c.block(B.hopper().outputTo(d)).at(p);
    }
    c.input("seeds", [0, -6, -3], { item: BOX, description: "Full boxes from the seed loader." });
    c.input("carved", [5, -6, -2], { item: BOX, description: "Full boxes from the carved pumpkins' loader." });
    c.output("out", [2, -7, -3], { item: BOX, description: "Into the ejector's chest." });
    for (const port of ["seeds", "carved"]) c.passes(port, "out", 9_000 * 27 * 64, "game-mechanic", "one box per 8 game ticks, 1,728 items in each");
  },
);

/**
 * The full-box chests on the east wall of the control area: a double chest at eye level (y = 1) that the box lift
 * fills from the north, a hopper under it, and a double chest in the floor (y = -1) that fills first. 108 boxes plus
 * the hopper: about 8.6 hours at 13 boxes an hour.
 */
export const FullBoxChests = component(
  {
    name: "FullBoxChests",
    description: "Two double chests for full shulker boxes, the lower one filling first. Input: in (the upper chest).",
    status: "draft",
    params: {},
  },
  (c) => {
    const upper = [c.block(B.chest().with({ facing: "west", type: "right" })).at([0, 1, 0]), c.block(B.chest().with({ facing: "west", type: "left" })).at([0, 1, 1])];
    c.block(B.hopper().outputTo("down")).at([0, 0, 0]);
    const lower = [c.block(B.chest().with({ facing: "west", type: "right" })).at([0, -1, 0]), c.block(B.chest().with({ facing: "west", type: "left" })).at([0, -1, 1])];
    c.keepClear([0, 0, 1]);
    c.label(upper, BOX);
    c.label(lower, BOX);
    c.note("Full shulker boxes: take them out of this chest and the one in the floor below it (it fills first). /sell sells them and gives the boxes back empty.", upper[0]);
    c.input("in", upper, { item: BOX, description: "Full boxes from the lift." });
    c.stores("in", 108 * 27 * 64, "game-mechanic", "two double chests of full boxes");
  },
);

/**
 * Cells per lane of the default stock: 30 taps. Horizon: 352 stacks (5 hours) dropped as one clump all went in, also
 * with the stock holding 352 already (its line backed up); 24 taps (14 cells) took 352 into an empty stock but only
 * 286 into a stock that held pumpkins (docs/designs/pumpkin-carving-hub.md).
 */
export const DEFAULT_CELLS = 18;

export interface HubOptions {
  /** Chest halves per column of the pumpkin stock (even): 8 → 14 taps, 14 → 24, 18 → 30 */
  readonly cells?: number;
}

/** The carving hub (docs/designs/pumpkin-carving-hub.md) */
export function pumpkinCarvingHub(o: HubOptions = {}): Assembly {
  const cells = o.cells ?? DEFAULT_CELLS;
  return assembly(cells === DEFAULT_CELLS ? "pumpkin-carving-hub" : `pumpkin-carving-hub-${cells}`, (f) => {
    // The carving core, as in the compact station (docs/experiments/pumpkin-carving.md)
    const player = f.add(AfkClicker, { clearTicks: CALIBRATED_SENSOR_ACTIVE_TICKS + timing.piston.extendTicks }).at([0, 0, 0]);
    const ears = f.add(SculkPair, { hears: "shear" }).attach("out", player.port("trigger"));
    const pumpkins = f.add(PulseFeeder, { item: PUMPKIN, chest: false }).attach("out", player.port("offhand"));
    f.wire(ears.port("pulse"), pumpkins.port("fire"), { margin: 6 });
    f.add(SettleChute, { item: "minecraft:shears", perHour: PUMPKINS_PER_HOUR / SHEARS_USES, double: true, north: false }).attach("out", player.port("mainhand"));
    f.layout({ maxNodes: 20_000, weights: { volume: 1, hoppers: 5 }, routeRadius: 6 });
    const seeds = f.add(FastShulkerLoader, { boxesReused: true }).rotated(2).at([0, -4, -1]);
    const catchers = [[1, -5, 0], [1, -4, -2]] as const;
    f.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "east" }).at(catchers[0]);
    f.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "north" }).at(catchers[1]);
    f.route(player.port("dropsWest"), seeds.port("inWest"), { drains: [catchers[0]] });
    f.route(player.port("dropsDown"), seeds.port("inSouth"), { drains: [catchers[1]] });
    const carved = f.add(ShulkerLoader, { boxesReused: true }).rotated(2).at([5, -4, 0]);
    f.route(player.port("product"), carved.port("in"));

    // Pumpkins: the stock west of the control area, its line into the feeder's hopper
    const stock = f.add(PumpkinStock, { cells }).rotated(2).at([-4, 0, 0]);
    f.connect(stock.port("out"), pumpkins.port("stock"));
    const drop = f.add(DropSpot, { item: PUMPKIN, perHour: PUMPKINS_PER_HOUR }).at([-4, -1, -4]);
    f.connect(drop.port("out"), stock.port("drop"));

    // Shears: a second double chest beside the chute's, on a hopper into the chute's hopper; opened from below
    const shears = [f.block(B.chest().with({ facing: "east", type: "left" })).at([-2, 3, 1]), f.block(B.chest().with({ facing: "east", type: "right" })).at([-2, 3, 2])];
    f.block(B.hopper().outputTo("east")).at([-2, 2, 2]);
    f.label(shears, "minecraft:shears");
    f.note("Shears: fill this double chest (look up from the control area); together with the chute's chest east of it 127 shears, 6.7 hours.", [-2, 3, 1]);

    // Empty boxes: one hopper in the floor at the AFK entrance. It passes them north into a line to the carved loader,
    // and the hopper under it pulls them into the seed loader's double chest: half each while both have room
    const boxes = f.add(BoxSplitter, {}).at([0, 0, 0]);
    f.connect(boxes.port("seeds"), seeds.port("boxes"));
    f.connect(boxes.port("carved"), carved.port("boxes"));
    const boxDrop = f.add(DropSpot, { item: BOX, perHour: 0 }).at([-1, 0, 0]);
    f.connect(boxDrop.port("out"), boxes.port("in"));

    // Full boxes: both loaders' boxes into one metered dropper, up a bubble lift into the full-box chests on the east
    // wall of the control area (eye level and floor)
    const lift = f.add(BubbleLift, { height: 12, item: BOX, exit: "hopper", entry: "joint", into: "north", contents: 27 * 64 }).rotated(2).at([1, -10, -5]);
    const ejector = f.add(MeteredInput, { droppers: 1, item: BOX, contents: 27 * 64, operator: false }).rotated(2).at([1, -9, -2]);
    f.connect(ejector.port("out"), lift.port("in"));
    // The two hopper paths from the loaders' outputs into the ejector's chest (as the router laid them), declared with
    // the items inside the boxes they carry
    const collect = f.add(BoxCollector, {}).at([0, 0, 0]);
    f.connect(seeds.port("out"), collect.port("seeds"));
    f.connect(carved.port("out"), collect.port("carved"));
    f.connect(collect.port("out"), ejector.port("in"));
    const full = f.add(FullBoxChests, {}).at([-1, 0, -4]);
    f.connect(lift.port("out"), full.port("in"));

    // The control area's floor (the stock lays it beside its drop holes)
    for (let z = -7; z <= 2; z++) for (const x of [-3, -2, -1]) {
      const p: Vec3 = [x, -1, z];
      if (x === -3 && z <= 0) continue;
      if (x === -1 && (z === 0 || z === -3 || z === -4 || z === -1)) continue;
      if ((x === -2 || x === -1) && z >= 1) continue;
      f.block(M.floor).at(p);
    }

    const { upper, lower } = stockTaps(cells);
    const round = Math.floor(ROUND_STACKS_PER_TAP * (upper.length + lower.length));
    f.note("Step 1 – Dig: the room the schematic needs (see the size). The pumpkin stock stands west of the control area and above it; the shulker loaders, the box ejector and the box lift go up to 10 blocks below the floor.");
    f.note("Step 2 – Build with Litematica. Fill the two marked barrels, the loaders' reference droppers and the two catcher hoppers exactly as their notes say. Switch the box ejector's clock lever (under the station) on once. The copper bulb may be lit or not.");
    f.note("Step 3 – Inventory: shears in hotbar slot 1 (selected); about 32 pumpkins in the offhand; one slot with a few pumpkin seeds and one with a few carved pumpkins; every other slot a FULL stack of anything.");
    f.note("Step 4 – Stand in the marked cell, look at the middle of the front face of the pumpkin spot and hold right-click. Do not sneak. Stopping for a while: switch the shears pause lever at your feet (south-east) on, and off again before you carve.");
    f.note(`Step 5 – Every few hours, at the control area west of the AFK spot: drop the pumpkins into the holes over the trough on the west side (up to ${round} stacks at once, about ${((round * 64) / PUMPKINS_PER_HOUR).toFixed(0)} hours; more 5 minutes later); drop the empty boxes /sell returned onto the hopper in the floor at the AFK entrance; take the full boxes out of the two chests on the east side (eye level and floor; 8 hours of room); look up and top up the shears chest (6.7 hours).`);
    void seeds;
    void carved;
    f.delivers("minecraft:carved_pumpkin", PUMPKINS_PER_HOUR, "measured", "the carving station's core: 4,500/h (docs/experiments/pumpkin-carving.md)");
    f.delivers("minecraft:pumpkin_seeds", 4 * PUMPKINS_PER_HOUR, "game-mechanic", "4 per carving");
    f.needs(PUMPKIN, PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
    f.needs("minecraft:shears", PUMPKINS_PER_HOUR / SHEARS_USES, "game-mechanic", "238 carvings per pair");
  });
}

export const carvingHub = pumpkinCarvingHub();
export default carvingHub;

/** Every container of the stock a pumpkin can be in once a tap took it */
export function stockContainers(r: ResolvedAssembly): Vec3[] {
  return [...r.blocks.values()].filter((b) => b.instanceId.startsWith("PumpkinStock") && /^minecraft:(chest|hopper)$/.test(b.block.id)).map((b) => b.pos);
}

/** The cell an operator drops pumpkins into: the middle drop hole over the trough */
export function dropCell(r: ResolvedAssembly): Vec3 {
  // The pumpkin drop spot hangs over the middle drop hole
  return [...r.instances.values()].find((i) => i.template.typeName === "DropSpot" && i.template.params["item"] === PUMPKIN)!.origin;
}

/**
 * Intake: `stacks` stacks of pumpkins dropped into a drop hole, all at once (at rest in one point: one clump, the
 * worst case), or in `loads` of that many stacks every `everyTicks` game ticks (an operator who throws inventory after
 * inventory). After 6,100 game ticks from the last load, the stock and the feeder hold every one: none despawned.
 * `atLeast`: for a drop larger than a round, the stacks that must be in (the rest despawns).
 */
export function intakeScenario(o: HubOptions, stacks: number, loads?: { readonly stacks: number; readonly everyTicks: number }, atLeast = stacks): Scenario {
  const r = pumpkinCarvingHub(o).resolve();
  const at = dropCell(r);
  const feeder = [...r.blocks.values()].filter((b) => b.instanceId.startsWith("PulseFeeder") && /^minecraft:(hopper|dropper)$/.test(b.block.id)).map((b) => b.pos);
  const drops = loads
    ? Array.from({ length: Math.ceil(stacks / loads.stacks) }, (_, i) => [
      ...(i > 0 ? [{ type: "wait" as const, ticks: loads.everyTicks }] : []),
      { type: "drop" as const, at, item: PUMPKIN, count: 64 * Math.min(loads.stacks, stacks - i * loads.stacks) },
    ]).flat()
    : [{ type: "drop" as const, at, item: PUMPKIN, count: 64 * stacks }];
  return scenario(r, {
    name: `pumpkin-hub-intake-${o.cells ?? 8}-${stacks}${loads ? `-loads-${loads.stacks}` : ""}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 300,
    actions: drops,
    measure: { containers: [...stockContainers(r), ...feeder], items: [PUMPKIN] },
    expectations: [{ type: "stock-range", item: PUMPKIN, min: 64 * atLeast, max: 64 * stacks, at: "end" }, { type: "no-ground-items" }],
  });
}

const of = (r: ResolvedAssembly, type: string, ids: RegExp = /./) =>
  [...r.blocks.values()].filter((b) => (b.instanceId === type || b.instanceId.startsWith(`${type}#`) || b.instanceId.includes(`/${type}#`)) && ids.test(b.block.id)).map((b) => b.pos);
const CONTAINER = /^minecraft:(hopper|chest|dropper|dispenser|barrel)$|shulker_box$/;

/**
 * Empty boxes: `boxes` single boxes dropped onto the box hopper in the floor (one item entity each, as a player throws
 * them). Within `ticks` every one is in a container: the seed side fills first (up to 73), the carved side takes the
 * rest (up to 54).
 */
export function boxesScenario(boxes = 110, ticks = 3_000): Scenario {
  const r = pumpkinCarvingHub().resolve();
  const splitter = of(r, "BoxSplitter", CONTAINER);
  const b0: Vec3 = [-1, -1, 0];
  const seedSide = [...splitter.filter((p) => p[1] === -2), ...of(r, "FastShulkerLoader", /^minecraft:(hopper|dispenser)$/).filter((p) => p[1] >= -4 && p[0] === 0 && p[2] === 0)];
  const carvedSide = [...splitter.filter((p) => p[1] === -1 && p.join() !== b0.join()), ...of(r, "ShulkerLoader", /^minecraft:(hopper|dispenser)$/).filter((p) => p[1] >= -3 && p[0] === 5 && p[2] === 0)];
  return scenario(r, {
    name: `pumpkin-hub-boxes-${boxes}`,
    requires: ["items", "block-updates"],
    durationTicks: ticks,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    actions: Array.from({ length: boxes }, () => ({ type: "drop" as const, at: [-1, 0, 0] as Vec3, item: BOX, count: 1 })),
    measure: { containers: [b0, ...seedSide, ...carvedSide], items: [BOX], groups: { seeds: seedSide, carved: carvedSide } },
    expectations: [
      { type: "stock-range", item: BOX, min: boxes, max: boxes, at: "end" },
      // Measured on Horizon: the seed side fills first (73), the rest goes to the carved side
      { type: "stock-range", item: `${BOX}@seeds`, min: Math.min(73, boxes), max: 73, at: "end" },
      { type: "stock-range", item: `${BOX}@carved`, min: Math.max(0, boxes - 73), max: 54, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

/**
 * Full boxes: `boxes` full shulker boxes put into the ejector's chest (where both loaders' boxes arrive); the clock's
 * lever switched on once. All arrive in the full-box chests of the control area.
 */
export function fullBoxesScenario(boxes = 20): Scenario {
  const r = pumpkinCarvingHub().resolve();
  const chest = of(r, "MeteredInput", /^minecraft:chest$/)[0]!;
  const lever = of(r, "TorchClock", /^minecraft:lever$/)[0]!;
  const full = of(r, "FullBoxChests", /^minecraft:(chest|hopper)$/);
  return scenario(r, {
    name: `pumpkin-hub-full-boxes-${boxes}`,
    requires: ["items", "block-updates", "redstone"],
    durationTicks: 2_000,
    warmupTicks: 0,
    sampleEveryTicks: 200,
    actions: [{ type: "insert", at: chest, item: filledShulker("minecraft:pumpkin_seeds"), count: boxes, stack: 1 }, { type: "use", at: lever }],
    measure: { containers: full, items: [BOX] },
    expectations: [{ type: "stock-range", item: BOX, min: boxes, max: boxes, at: "end" }, { type: "no-ground-items" }],
  });
}

/** Extra conditions for the whole hub on Fabric */
export interface HubRun {
  /** Stacks of pumpkins dropped into the trough at the start (the stock then feeds the player) */
  readonly pumpkinStacks?: number;
  /** The shears pause lever switched on before anything, nobody carves: no pair may drop */
  readonly paused?: boolean;
}

/**
 * The whole hub with a Carpet fake player that holds right-click, filled the way an operator fills it: pumpkins dropped
 * into the trough, empty boxes dropped onto the box hopper (one by one), shears put into the shears chest by hand, the
 * ejector's clock switched on. Measures carved pumpkins and seeds on their way and in the full-box chests (inside the
 * boxes), and checks that every item stays in its own path and nothing is left on the ground.
 */
export function hubScenario(durationTicks = 6_000, run: HubRun = {}): Scenario {
  const r = pumpkinCarvingHub().resolve();
  const carved = "minecraft:carved_pumpkin", seeds = "minecraft:pumpkin_seeds";
  const chute = [...r.instances.values()].find((i) => i.template.typeName === "SettleChute")!.origin;
  const guard: Vec3 = [2, 0, 0];
  const shearsChests = [...of(r, "SettleChute", /^minecraft:chest$/), ...[...r.blocks.values()].filter((b) => b.instanceId === r.name && b.block.id === "minecraft:chest").map((b) => b.pos)];
  const pause = of(r, "SettleChute", /^minecraft:lever$/)[0]!;
  const lever = of(r, "TorchClock", /^minecraft:lever$/)[0]!;
  const full = of(r, "FullBoxChests", /^minecraft:(chest|hopper)$/);
  const inFlight = [...r.blocks.values()].filter((b) => !b.instanceId.startsWith("PumpkinStock") && (b.block.id === "minecraft:hopper" || /shulker_box$/.test(b.block.id) || b.instanceId.startsWith("MeteredInput") && CONTAINER.test(b.block.id))).map((b) => b.pos);
  // The seed path: the routes into the seed loader and the loader's box; carved pumpkins must never be there
  const seedPath = [...r.blocks.values()].filter((b) => /^HopperRoute#[12]$/.test(b.instanceId) || (b.instanceId.startsWith("FastShulkerLoader") && /^minecraft:(hopper|shulker_box)$/.test(b.block.id) && b.pos[1] === -4)).map((b) => b.pos);
  const shearsStock = [...shearsChests, ...of(r, "SettleChute", /^minecraft:(hopper|dropper)$/), [-2, 2, 2] as Vec3];
  const stacks = run.pumpkinStacks ?? 90;
  return scenario(r, {
    name: run.paused ? "pumpkin-hub-paused" : `pumpkin-hub-${durationTicks}`,
    requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks,
    warmupTicks: run.paused ? 0 : 400,
    sampleEveryTicks: Math.max(1_000, durationTicks / 24),
    repeats: 1,
    placement: "with-updates",
    actions: [
      ...shearsChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:shears", count: 27, stack: 1 })),
      // Paused: the first pair lands on the plate, then the operator switches the lever on from the AFK cell's east side
      ...(run.paused ? [{ type: "wait" as const, ticks: 200 }, { type: "use" as const, at: pause, from: [pause[0], pause[1], pause[2] - 1] as Vec3 }] : []),
      { type: "use" as const, at: lever },
      ...(run.paused ? [] : [
        { type: "drop" as const, at: dropCell(r), item: PUMPKIN, count: 64 * stacks },
        { type: "wait" as const, ticks: 200 },
        { type: "hold-use" as const, lookAt: [3, 0.5, 0.5] as Vec3, mainHand: "minecraft:shears", offHand: { item: PUMPKIN, count: 32 }, partial: [{ item: seeds, count: 1 }, { item: carved, count: 1 }] },
      ]),
      // The box hopper is beside the AFK cell: a player with free slots there picks the boxes up before the hopper
      // takes them (a fake player with an empty inventory took most of them in one run). Dropped while the AFK player
      // holds a full inventory, as an operator does who then steps into the AFK cell.
      ...Array.from({ length: 110 }, () => ({ type: "drop" as const, at: [-1, 0, 0] as Vec3, item: BOX, count: 1 })),
    ],
    measure: run.paused
      ? { containers: shearsStock, items: ["minecraft:shears"] }
      : { containers: [...full, ...inFlight], items: [carved, seeds, BOX], groups: { seedPath, full } },
    expectations: run.paused
      // One pair on the plate; the one on the plate despawns after 6,000 game ticks and none follows
      ? [{ type: "stock-range", item: "minecraft:shears", min: 27 * shearsChests.length - 1, max: 27 * shearsChests.length - 1 }]
      : [
        { type: "rate-at-least", item: carved, perHour: 0.95 * PUMPKINS_PER_HOUR },
        { type: "rate-at-least", item: seeds, perHour: 0.95 * 4 * PUMPKINS_PER_HOUR },
        { type: "stock-range", item: `${carved}@seedPath`, min: 0, max: 0 },
        { type: "no-ground-items", except: [chute, guard] },
        // An hour fills about 10 seed boxes and 2 or 3 of carved pumpkins; they must arrive in the full-box chests
        ...(durationTicks >= 72_000 ? [{ type: "stock-range" as const, item: `${BOX}@full`, min: Math.floor((durationTicks / 72_000) * 10), max: 108, at: "end" as const }] : []),
      ],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  // One clump at rest (the worst case: stacks spawned in one point move as one)
  "pumpkin-hub-intake-14-352": () => intakeScenario({ cells: 14 }, 352),
  // More than a round: Horizon took 380 of 420 (the rest despawned)
  "pumpkin-hub-intake-14-420": () => intakeScenario({ cells: 14 }, 420, undefined, 370),
  // 5 hours twice, 5 minutes apart: the second round finds the line backed up; Horizon took 286 of the second 352
  "pumpkin-hub-intake-14-704-rounds": () => intakeScenario({ cells: 14 }, 704, { stacks: 352, everyTicks: 6_000 }, 352 + 280),
  // 30 taps: 5 hours in one round while the stock still holds pumpkins (the line backed up)
  "pumpkin-hub-intake-18-704-rounds": () => intakeScenario({ cells: 18 }, 704, { stacks: 352, everyTicks: 6_000 }),
  // Rounds of 420: the first all in, the second (the line backed up) 363 of 420 on Horizon
  "pumpkin-hub-intake-18-840-rounds": () => intakeScenario({ cells: 18 }, 840, { stacks: 420, everyTicks: 6_000 }, 420 + 352),
  // The smaller stock (14 taps): one clump, and inventories thrown one after the other
  // One clump: Horizon took 172 of 210 (a tap that passes items on looks for new ones once per 8 game ticks, and a
  // clump crosses a lane cell in about 3); thrown inventory by inventory, all 210
  "pumpkin-hub-intake-8-210": () => intakeScenario({ cells: 8 }, 210, undefined, 165),
  "pumpkin-hub-intake-8-210-loads": () => intakeScenario({ cells: 8 }, 210, { stacks: 36, everyTicks: 100 }),
  "pumpkin-hub-boxes": () => boxesScenario(),
  "pumpkin-hub-full-boxes": () => fullBoxesScenario(),
  "pumpkin-hub": () => hubScenario(6_000),
  "pumpkin-hub-12000": () => hubScenario(12_000),
  "pumpkin-hub-hour": () => hubScenario(72_000),
  "pumpkin-hub-paused": () => hubScenario(12_000, { paused: true }),
};

/** The two smaller stocks, for `redstack compare` */
export const carvingHub8 = pumpkinCarvingHub({ cells: 8 });
export const carvingHub14 = pumpkinCarvingHub({ cells: 14 });
