/**
 * Kelp smoker station for DonutSMP (docs/designs/kelp-smoker-station.md): bought kelp and coal blocks in, full
 * shulker boxes of dried kelp blocks out, beside the pumpkin carving station.
 *
 * Every smoker has its own kelp stock: barrels between the kelp lane and its input hopper (27 + 5 stacks per
 * barrel and the hopper above it). The stock is the buffer: no storage hall, nothing that carries kelp out of it.
 * Kelp is dropped at one spot; a carousel carries it round until a tap hopper with room takes it:
 * drop hole → lift run → inlet pocket → lane over the tap hoppers → overflow → return stream → bubble lift → …
 * A hopper takes a whole stack entity into a free slot (HopperBlockEntity.addItem), then passes one item per 8
 * game ticks into the barrel below, so each smoker's tap absorbs about 16.7 stacks in the 6,000 game ticks before
 * a dropped stack despawns. Drop at most that per smoker at once, the rest in rounds 5 minutes apart.
 *
 * Packing (`packing`):
 * - `stack`: `SmokerStack` layers (an odd number), the lane runs through all layers, fuel trickles down; the
 *   blocks leave at the bottom and a fast shulker loader east of the carousel packs them. A box lift brings the
 *   full boxes up to the operator, empty boxes fall down a shaft to the loader.
 * - `bank`: one flat `SmokerBank`; its blocks leave in two streams at the far end, where the loader and the box
 *   chests stand (a second place to visit).
 * - `compact`: `SmokerPair`s (two mirrored 4-wide modules, barrels in tiers, one lane and one intake hopper per tier
 *   and smoker), each module with its own short carousel; the head holds everything the operator touches.
 *
 * Operator (top of the head end): the kelp drop hole in the lift's run, a double chest of coal blocks over both
 * fuel lines, the chest that receives the full boxes, the hole for empty boxes.
 */

import { B, DIR_VECTORS, type Assembly, type ComponentBuilder, type Dir, type Instance, M, type ResolvedAssembly, type Vec3, add, assembly, component, groupCells, key, mirrored, operatorArea } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";
import { BubbleLift, Chest, DoubleChest, FastShulkerLoader, FlatStream, SMOKERS_PER_LINE, SmokerBank, SmokerPair, SmokerStack, SupplyChest, TorchClock, pairPathCells, pairStacksPerSmoker, stackStacksPerSmoker } from "@redstack/stdlib";

const KELP = "minecraft:kelp";
const COAL = "minecraft:coal_block";
const BLOCK = "minecraft:dried_kelp_block";
const BOX = "minecraft:shulker_box";
/** Smoked items per coal block in a smoker (burn time halved: 16,000 / 2 / 100 game ticks per item) */
const ITEMS_PER_COAL_BLOCK = 80;
/** Kelp a smoker dries per hour: 100 game ticks per item */
export const KELP_PER_SMOKER_HOUR = 720;
/** Stacks a tap hopper absorbs before a dropped stack despawns: 5 slots at once, then one item per 8 game ticks for 6,000 game ticks */
export const STACKS_PER_TAP_IN_5_MIN = 5 + 6_000 / 8 / 64;
/** Where the loader stands, east of the carousel (stack packing) */
const LOADER_X = 10;

export interface StationOptions {
  /** Smokers wanted; the stack rounds up to whole layers */
  readonly smokers?: number;
  /** Hours of kelp each smoker's column holds (barrels: 27 + 5 stacks each) */
  readonly bufferHours?: number;
  readonly packing?: "stack" | "bank" | "compact";
}

/** Barrels per smoker for a stock of `hours` */
export function barrelsFor(hours: number): number {
  const stacks = (hours * KELP_PER_SMOKER_HOUR) / 64;
  return Math.max(0, Math.ceil((stacks - stackStacksPerSmoker(0)) / (27 + 5)));
}

/** Layers and cells of a stack with at least `smokers`: the fewest odd layers of at most 12 cells */
export function stackShape(smokers: number): { layers: number; cells: number } {
  for (let layers = 1; ; layers += 2) {
    const cells = Math.ceil(smokers / (2 * layers));
    if (cells <= 12) return { layers, cells };
  }
}

/** The figures a station is built for */
export interface StationFigures {
  readonly smokers: number;
  readonly barrels: number;
  /** Hours of smoking the full stock lasts */
  readonly stockHours: number;
  readonly stockStacks: number;
  /** Stacks the taps absorb within 5 minutes: the largest single drop */
  readonly dropStacks: number;
}

/** Pairs, cells per module and tiers of a compact station with at least `smokers` and `hours` of stock: at most 12 cells per module, an even number of tiers */
export function compactShape(smokers: number, hours: number): { pairs: number; cells: number; tiers: number } {
  const pairs = Math.ceil(smokers / (4 * SMOKERS_PER_LINE));
  const cells = Math.ceil(smokers / (4 * pairs));
  let tiers = 2;
  while ((pairStacksPerSmoker(tiers) * 64) / KELP_PER_SMOKER_HOUR < hours) tiers += 2;
  return { pairs, cells, tiers };
}

/**
 * Carousel lap of a compact module, measured on Horizon (kelp-station-intake-compact-*-burst: the stock jumps once per
 * lap): about 590 game ticks with 5 cells per module (24 water cells), 680–690 with 10 (34). A fixed part (pockets,
 * joints, the 7-block lift) and a part per water cell, fitted to these two. The `stack` station's lap on Fabric (600
 * game ticks over 33 water cells) has longer streams and fewer joints.
 */
export const COMPACT_LAP_BASE_TICKS = 362;
export const COMPACT_LAP_TICKS_PER_WATER_CELL = 9.5;
/** A dropped stack despawns after this many game ticks */
const DESPAWN_TICKS = 6_000;

/** Carousel lap of a compact module with two tiers, in game ticks: the measured lap model above */
export function compactLapTicks(cells: number, tiers: number): number {
  return COMPACT_LAP_BASE_TICKS + pairPathCells(cells, tiers).water * COMPACT_LAP_TICKS_PER_WATER_CELL;
}

/**
 * Stacks per tap hopper in one round when the operator drops the kelp in loads, one after the other (Horizon,
 * compact-40: 30 stacks per smoker in loads of 10 per hole every 40 game ticks, every stack taken, the taps passing on
 * items at full speed). The hopper's bound is 16.7 (`STACKS_PER_TAP_IN_5_MIN`).
 */
export const LOADS_STACKS_PER_TAP = 15;
/**
 * Stacks per smoker (two tiers) in one round dropped all at once. Stacks spawned at one point move as one clump, and a
 * tap takes one stack per 8 game ticks while the clump is over it: one or two stacks per tap and lap. Horizon:
 * compact-40 and -80 took 18.7 of 20 stacks per smoker, compact-20 all 30 of 30.
 */
export const BURST_STACKS_PER_SMOKER = 18;

export function stationFigures(o: StationOptions = {}): StationFigures & { readonly intakeHoppersPerSmoker: number; readonly lapTicks?: number; readonly roundStacksPerSmoker: number; readonly burstStacksPerSmoker?: number; readonly roundsFor5h: number } {
  const packing = o.packing ?? "stack";
  const want = o.smokers ?? 20;
  const hours = o.bufferHours ?? 5;
  const fiveHours = (5 * KELP_PER_SMOKER_HOUR) / 64;
  if (packing === "compact") {
    const { pairs, cells, tiers } = compactShape(want, hours);
    const smokers = 4 * pairs * cells;
    const perSmoker = pairStacksPerSmoker(tiers);
    const lapTicks = compactLapTicks(cells, tiers);
    // In loads, one after the other: the taps pass items on at full speed
    const round = LOADS_STACKS_PER_TAP * tiers;
    const burst = (BURST_STACKS_PER_SMOKER * tiers) / 2;
    return { smokers, barrels: tiers, stockHours: (perSmoker * 64) / KELP_PER_SMOKER_HOUR, stockStacks: smokers * perSmoker, dropStacks: Math.floor(smokers * round), intakeHoppersPerSmoker: tiers, lapTicks, roundStacksPerSmoker: round, burstStacksPerSmoker: burst, roundsFor5h: Math.ceil(fiveHours / round) };
  }
  const smokers = packing === "stack" ? (({ layers, cells }) => 2 * layers * cells)(stackShape(want)) : 2 * Math.ceil(want / 2);
  const barrels = barrelsFor(hours);
  const perSmoker = stackStacksPerSmoker(barrels);
  // Measured on Fabric (stack, 20 smokers): about 600 game ticks per lap, one stack per tap and lap
  const round = DESPAWN_TICKS / 600;
  return { smokers, barrels, stockHours: (perSmoker * 64) / KELP_PER_SMOKER_HOUR, stockStacks: smokers * perSmoker, dropStacks: Math.floor(smokers * STACKS_PER_TAP_IN_5_MIN), intakeHoppersPerSmoker: 1, roundStacksPerSmoker: round, roundsFor5h: Math.ceil(fiveHours / round) };
}

/**
 * Where the operator drops bought items: no block, an outside supply of loose items into the cell it stands in
 * (a hole in a roof), at the average rate the station uses.
 */
export const DropSpot = component(
  { name: "DropSpot", description: "The operator drops loose items here. Output: out (the cell itself).", status: "game-tested", params: { item: KELP, perHour: 14_400 } },
  (c, { item, perHour }) => {
    c.output("out", [0, 0, 0], { item, external: true, rate: { perHour, basis: "estimate", note: "dropped by the operator: what the station uses on average" } });
    c.viewpoint([0, 0, 0], "operator");
  },
);

/** The end of a stream: walls on three sides, a hopper below that catches the items (`out`: below the hopper). */
export const StreamCatch = component(
  { name: "StreamCatch", description: "Walls around a stream's end and a hopper under it. Input: in. Output: out.", status: "draft", params: { item: BLOCK } },
  (c, { item }) => {
    for (const p of [[-1, 0, 0], [1, 0, 0], [0, 0, 1]] as const) c.block(M.wall).at(p);
    c.block(B.hopper().outputTo("down")).at([0, -1, 0]);
    c.input("in", [0, 0, 0], { item, description: "Loose items leaving the stream." });
    c.output("out", [0, -2, 0], { item, description: "Below the catching hopper." });
    c.passes("in", "out", 9_000, "game-mechanic", "One hopper: 2.5 items/s.");
  },
);

/**
 * The inputs at the head, in the smoker block's frame: the coal chest over the two fuel entries and the kelp
 * carousel. `ly` is the lane's row; the inlet pocket's far cell is (4, ly, -1); the fuel entries are hoppers at
 * (-1, ly, fuelWestZ) and (2, ly, 0). The return stream starts under the overflow at (7, bottom, back) and runs
 * along x = 7 towards -z into a bubble lift whose gate drops the kelp into the pocket.
 */
function headInputs(f: ComponentBuilder, smokers: Instance, fuel: ReadonlyArray<readonly [port: string, cell: number]>, ly: number, bottom: number, back: number, kelpPerHour: number): void {
  const wall = () => f.materialBlock(M.wall);
  // Coal: a double chest on top of each fuel entry (108 stacks together: 6,912 coal blocks). The stack's fuel port is the cell
  // above its fuel hopper (items dropped onto it): a hopper there passes the chest's coal down.
  for (const [port, cell] of fuel) {
    const [x, y, z] = smokers.template.portView.get(port)!.cells[cell]!;
    if (port === "fuel") f.block(B.hopper().outputTo("down")).at([x, y, z]);
    const coal = f.add(SupplyChest, { item: COAL, perHour: kelpPerHour / ITEMS_PER_COAL_BLOCK / fuel.length, double: true }).at([x, y + 1, z]);
    f.connect(coal.port("out"), smokers.port(port));
  }

  // Carousel: the return stream along x = 7 ends in a bubble lift whose gate drops the kelp into the pocket
  // (The loop is not joined in the flow model, which takes no cycles: overflow → stream → lift)
  f.add(FlatStream, { length: back, roofFrom: 2, item: KELP }).at([7, bottom, back]).rotated(2);
  const lift = f.add(BubbleLift, { height: ly + 3 - bottom, item: KELP, exit: "gate", entry: "joint", hole: true }).at([7, bottom - 1, -1]).rotated(2);
  f.connect(lift.port("out"), smokers.port("in"));
  // The lift's exit cage covers one cell of the pocket's lid; the other one
  f.block(wall()).at([2, ly + 1, -1]);
  const drop = f.add(DropSpot, { item: KELP, perHour: kelpPerHour }).at([5, ly + 3, -1]);
  f.connect(drop.port("out"), lift.port("drop"));
  f.note("Kelp: drop it into this hole. Each smoker's tap takes about 17 stacks before a dropped stack despawns (5 minutes): drop more in rounds.", [5, ly + 3, -1]);
}

/**
 * Packs blocks into shulker boxes east of the carousel and brings the full boxes up to the operator: the loader
 * drops each full box into a stream that runs into a bubble lift; the lift's hopper fills a chest at the operator's
 * feet. Empty boxes fall down a glass shaft onto a hopper over the chest above the loader's box hopper.
 * `top` is the operator's floor. Returns the loader.
 */
function packAndLift(f: ComponentBuilder, box: Vec3, top: number) {
  const [bx, by, bz] = box;
  const glass = () => f.materialBlock(M.window);
  const loader = f.add(FastShulkerLoader, { drop: true, boxesReused: true }).at(box);
  // Full boxes fall into a short stream that runs +z into a lift; the lift's hopper, two cells west of its column,
  // fills a chest one row above the operator's floor
  const stream = f.add(FlatStream, { length: 3, item: BOX }).at([bx, by - 3, bz]);
  const liftAt: Vec3 = [bx, by - 4, bz + 4];
  const lift = f.add(mirrored(BubbleLift), { height: top + 3 - liftAt[1], item: BOX, entry: "joint" }).at(liftAt);
  f.connect(loader.port("out"), stream.port("in"));
  f.connect(stream.port("out"), lift.port("in"));
  // A full box counts as the 1,728 blocks in it
  f.add(Chest, { stackSize: 27 * 64, item: BLOCK }).attach("in", lift.port("out")).group("delivered", "in");
  f.note("Full boxes of dried kelp blocks arrive in this chest. /sell takes the boxes and gives them back empty.", [bx - 2, top + 1, bz + 4]);
  // Empty boxes: a hole in the floor, a glass shaft, a hopper over the chest over the loader's box hopper
  f.add(SupplyChest, { item: BOX, perHour: 0 }).attach("out", loader.port("boxes"));
  f.block(B.hopper().outputTo("down")).at([bx, by + 3, bz - 1]);
  for (let y = by + 4; y <= top + 1; y++) {
    f.keepClear([bx, y, bz - 1]);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) f.block(glass()).at([bx + dx, y, bz - 1 + dz]);
  }
  f.note("Empty shulker boxes: drop them into this hole; they fall into the chest over the loader.", [bx, top + 1, bz - 1]);
  f.viewpoint([bx, top + 1, bz - 1], "operator");
  return loader;
}

/**
 * The compact station's head for one pair at x = ox (pair frame: docs of `SmokerPair`): a bubble lift per module from
 * the return stream up over the head inlet, its run open to the operator (the kelp hole), and drop spots for kelp and
 * coal. Returns the lifts.
 */
function compactHead(f: ComponentBuilder, pair: Instance, ox: number, tiers: number, cells: number): void {
  const S0 = -2 * tiers;
  for (const [u, side] of [[3, "West"], [5, "East"]] as const) {
    // Soul sand at S0, the column up to y = 1, the run along +z to the gate over the pocket (z = -1)
    const lift = f.add(BubbleLift, { height: 1 - S0, item: KELP, exit: "gate", entry: "joint", hole: true, entrySide: "front", cage: false }).at([ox + u, S0, -4]).rotated(1);
    f.connect(lift.port("out"), pair.port(`in${side}`));
    // The carousel: kelp no hopper took rides the return stream into the lift (a loop that carries no flow in the model)
    f.connect(pair.port(`exit${side}`), lift.port("in"));
    const kelp = f.add(DropSpot, { item: KELP, perHour: 2 * cells * KELP_PER_SMOKER_HOUR }).at([ox + u, 2, -2]);
    f.connect(kelp.port("out"), lift.port("drop"));
    const coalAt: Vec3 = [ox + (side === "West" ? 0 : 8), 2, -1];
    const coal = f.add(DropSpot, { item: COAL, perHour: (2 * cells * KELP_PER_SMOKER_HOUR) / ITEMS_PER_COAL_BLOCK }).at(coalAt);
    f.connect(coal.port("out"), pair.port(`coal${side}`));
  }
  // Cover of the head inlets: over the chests (the lifts' runs cover the rest)
  for (const x of [1, 7]) f.block(M.wall).at([ox + x, 1, -1]);
}

/**
 * Compact packing: `SmokerPair`s side by side (x pitch 10: a column for the repeater that carries the crafter pulse to
 * the next pair). The head (z < 0) holds the lifts, the loader, the box lift, the empty-box shaft and the clock; the
 * operator stands on the floor at y = 1 over the head: kelp holes in the lifts' runs (y = 2, z = -2), coal hoppers at
 * the pairs' outer columns (z = -1), the empty-box hole (x = 4, z = -5), the full-box chest (x = 7, z = -6), the lever.
 */
function compactStation(f: ComponentBuilder, o: StationOptions): void {
  const { pairs: P, cells, tiers } = compactShape(o.smokers ?? 20, o.bufferHours ?? 5);
  const S2 = -2 * tiers - 2;
  const S3 = S2 - 1;
  const pairs: Instance[] = [];
  for (let p = 0; p < P; p++) {
    const ox = 10 * p;
    const pair = f.add(SmokerPair, { cells, tiers, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK }).at([ox, 0, 0]);
    compactHead(f, pair, ox, tiers, cells);
    pairs.push(pair);
    if (p > 0) {
      // The crafter pulse: from the last dust of the pair before into the next pair's dust
      f.block(M.support).at([ox - 1, S3, -1]);
      f.block(B.repeater(1).signalTowards("east")).at([ox - 1, S2, -1]);
      f.accept("possible-crosstalk", [ox - 1, S2, -1], "this repeater carries the crafter pulse from one pair's dust to the next: both are the same line");
    }
  }

  // Loader under the head (mirrored: its circuit to the west), the box at (4, S3, -4), the pair's blocks into its south hopper
  const by = S3;
  const loader = f.add(mirrored(FastShulkerLoader), { drop: true, boxesReused: true, fallTo: 1 }).at([4, by, -4]);
  f.connect(pairs[0]!.port("out"), loader.port("inSouth"));
  for (const pair of pairs.slice(1)) f.route(pair.port("out"), loader.port("inWest"));
  // Empty boxes: a hole in the floor at (4, 1, -5), a dry shaft between the kelp lifts, a hopper over the loader's chest
  f.add(SupplyChest, { item: BOX, perHour: 0 }).attach("out", loader.port("boxes"));
  f.block(B.hopper().outputTo("down")).at([4, by + 3, -5]);
  for (let y = by + 4; y <= 1; y++) {
    f.keepClear([4, y, -5]);
    f.block(M.window).at([4, y, -6]);
  }
  f.note("Empty shulker boxes: drop them into this hole; they fall into the chest over the loader.", [4, 2, -5]);
  // Full boxes: the loader drops them through its gap into a stream east, a bubble lift at x = 7 brings them up to a run
  // in the floor (y = 1); its hopper passes them west to a chest one row lower at (5, 0, -6), under an opening in the
  // floor: open it from above
  const stream = f.add(FlatStream, { length: 2, item: BOX }).at([4, by - 2, -4]).rotated(3);
  f.connect(loader.port("out"), stream.port("in"));
  const liftAt: Vec3 = [7, by - 3, -4];
  const boxLift = f.add(BubbleLift, { height: 1 - liftAt[1], item: BOX, entry: "joint", into: "north" }).at(liftAt).rotated(3);
  f.connect(stream.port("out"), boxLift.port("in"));
  const boxes = f.add(Chest, { stackSize: 27 * 64, item: BLOCK }).at([5, 0, -6]);
  boxes.group("delivered", "in");
  f.route(boxLift.port("out"), boxes.port("in"));
  f.keepClear([5, 1, -6]);
  f.note("Full boxes of dried kelp blocks arrive in the chest below this opening. /sell takes the boxes and gives them back empty: drop those into the box hole.", [5, 1, -6]);

  // Crafter clock at the operator's floor: a torch clock (32 game ticks), an observer line carries each edge down to the
  // dust on the crafters as a 2-tick pulse. Lever on (saved): the clock holds, nothing fires.
  f.add(TorchClock, { period: 32, on: false }).at([0, 1, -7]).rotated(1);
  f.block(B.observer().watching("north")).at([0, 1, -4]);
  for (let y = 0; y >= S2; y--) f.block(B.observer().watching("up")).at([0, y, -4]);
  for (const z of [-3, -2]) f.block(B.observer().watching("north")).at([0, S2, z]);
  f.note("Main switch: this lever. On (as saved) holds the crafter clock: the crafters stop, the output lines fill and the smokers stop when their output slots are full. Flip it off to run.", [0, 2, -7]);

  // Operator floor over the head (y = 1), around the holes, lifts and clock
  const W = 10 * (P - 1) + 8;
  operatorArea(f).floor([0, 1, -7], [W, -2]);
  f.viewpoint([4, 2, -3], "operator");
}

/** A kelp smoker station: `smokers`, `bufferHours` of kelp in each smoker's column, `packing` stack, bank or compact. */
export function kelpSmokerStation(o: StationOptions = {}): Assembly {
  const packing = o.packing ?? "stack";
  const fig = stationFigures(o);
  const b = fig.barrels;
  const t = 2 * b;
  const ly = 2 + t;
  const name = `kelp-smoker-station-${packing}-${fig.smokers}-${o.bufferHours ?? 5}h`;
  const perHour = fig.smokers * KELP_PER_SMOKER_HOUR;
  return assembly(name, (f) => {
    if (packing === "compact") {
      compactStation(f, o);
    } else if (packing === "stack") {
      const { layers, cells: L } = stackShape(o.smokers ?? 20);
      const P = 4 + t;
      const bottom = -P * (layers - 1) - 2;
      const stack = f.add(SmokerStack, { layers, cells: L, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK, buffer: b, merge: true, overflowTo: 7, lid: false }).at([0, 0, 0]);
      headInputs(f, stack, [["fuel", 0], ["fuel", 1]], ly, bottom, L, perHour);
      const loader = packAndLift(f, [LOADER_X, bottom - 6, -1], ly + 2);
      // Blocks: from the column outlets at both ends of the stack to the loader's two filling hoppers
      f.route(stack.port("outEnd"), loader.port("inSouth"));
      if (layers > 1) f.route(stack.port("outHead"), loader.port("inWest"));
      // A walkway at the operator's floor from the coal chest to the box chest
      for (let x = -1; x <= LOADER_X - 1; x++) f.block(M.floor).at([x, ly + 2, -3]);
      for (const p of [[0, ly + 2, -1], [1, ly + 2, -1], [0, ly + 2, -2], [1, ly + 2, -2], [2, ly + 2, -2]] as const) f.block(M.floor).at(p);
    } else {
      const cells = fig.smokers / 2;
      const bank = f.add(SmokerBank, { cells, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK, buffer: b, exit: true, exitTo: 7 }).at([0, 0, 0]);
      headInputs(f, bank, [["fuelWest", 0], ["fuelEast", 0]], ly, t - 2, cells, perHour);
      // Blocks leave the two crafter streams at the far end: each falls onto a hopper, the router lays the rest
      const box: Vec3 = [0, -7, cells + 4];
      const loader = f.add(FastShulkerLoader, { boxesReused: true }).at(box);
      for (const [x, port] of [[-1, "inWest"], [2, "inSouth"]] as const) {
        const caught = f.add(StreamCatch, { item: BLOCK }).at([x, -2, cells]);
        f.connect(bank.port("out"), caught.port("in"));
        f.route(caught.port("out"), loader.port(port));
      }
      f.add(SupplyChest, { item: BOX, perHour: 0, double: true }).attach("out", loader.port("boxes"));
      f.add(DoubleChest, { stackSize: 27 * 64, item: BLOCK }).attach("in", loader.port("out")).group("delivered", "in");
      f.note("Far end: full boxes collect in the double chest under the loader; keep the chest above it stocked with empty boxes.", [0, -5, cells + 3]);
    }
    f.delivers(BLOCK, perHour / 9, "game-mechanic", `${fig.smokers} smokers × 720 kelp/h (100 game ticks per item), 9 per block`);
    f.needs(KELP, perHour, "game-mechanic", "one kelp per dried kelp");
    f.needs(COAL, perHour / ITEMS_PER_COAL_BLOCK, "game-mechanic", "a coal block smokes 80 items in a smoker");
    if (packing === "compact") {
      const modules = 2 * compactShape(o.smokers ?? 20, o.bufferHours ?? 5).pairs;
      f.note(`Stock: ${pairStacksPerSmoker(b)} stacks of kelp per smoker (${fig.stockHours.toFixed(1)} h of smoking), ${fig.stockStacks} stacks in all. Kelp: ${modules} holes, one per module; per round drop at most ${Math.floor(fig.dropStacks / modules)} stacks into each, in loads one after the other (all at once: ${Math.floor((fig.burstStacksPerSmoker! * fig.smokers) / modules)}), the next round 5 minutes later: 5 hours in ${fig.roundsFor5h} rounds.`);
    } else {
      f.note(`Stock: ${stackStacksPerSmoker(b)} stacks of kelp per smoker (${fig.stockHours.toFixed(1)} h of smoking), ${fig.stockStacks} stacks in all. Drop at most ${fig.dropStacks} stacks within 5 minutes; drop more in rounds 5 minutes apart.`);
      f.note("Switch: the lever on each layer's crafter clock (on top of its torch block). On holds the clock: the crafters stop, the output lines fill and the smokers stop once their output slots are full. The station is saved running; it idles when the kelp runs out.");
    }
  });
}

export const stationStack20 = kelpSmokerStation({ smokers: 20, packing: "stack" });
export const stationStack40 = kelpSmokerStation({ smokers: 40, packing: "stack" });
export const stationStack80 = kelpSmokerStation({ smokers: 80, packing: "stack" });
export const stationBank20 = kelpSmokerStation({ smokers: 20, packing: "bank" });
export const stationBank40 = kelpSmokerStation({ smokers: 40, packing: "bank" });
export const stationBank80 = kelpSmokerStation({ smokers: 80, packing: "bank" });
export const stationCompact20 = kelpSmokerStation({ smokers: 20, packing: "compact" });
export const stationCompact40 = kelpSmokerStation({ smokers: 40, packing: "compact" });
export const stationCompact80 = kelpSmokerStation({ smokers: 80, packing: "compact" });
export default stationStack20;

// ---------------------------------------------------------------------------------------------------------------
// Deterministic item paths on mc-tick. The engine smelts and crafts nothing, so smokers and crafters are stand-ins:
// a smoker becomes a dropper with eight slots taken by junk (one free slot holds 64, as the smoker's input or fuel
// slot does), a crafter becomes stone. Hoppers, barrels, water, bubble columns and dropped stacks are the game's.

const JUNK = ["stick", "bone", "feather", "string", "flint", "clay_ball", "brick", "paper"].map((id): readonly [string, number] => [`minecraft:${id}`, 1]);

/** The station with smokers and crafters replaced by stand-ins the engine can run */
export function withStandIns(r: ResolvedAssembly): ResolvedAssembly {
  const blocks = new Map(r.blocks);
  for (const [k, b] of r.blocks) {
    if (b.block.id === "minecraft:smoker") {
      blocks.set(k, { ...b, block: B.of("dropper", { facing: "up", triggered: false }).containing(...JUNK) });
      // The output hopper under a smoker pulls only the result slot; under a dropper it would pull the junk
      const below = `${b.pos[0]},${b.pos[1] - 1},${b.pos[2]}`;
      const out = r.blocks.get(below);
      if (out?.block.id === "minecraft:hopper") blocks.set(below, { ...out, block: B.of("stone") });
    } else if (b.block.id === "minecraft:crafter") blocks.set(k, { ...b, block: B.of("stone") });
  }
  return { ...r, blocks };
}

const inside = (r: ResolvedAssembly, prefix: string, ids: RegExp) =>
  [...r.blocks.values()].filter((b) => (b.instanceId === prefix || b.instanceId.startsWith(`${prefix}/`)) && ids.test(b.block.id)).map((b) => b.pos);
const smokerBlock = (r: ResolvedAssembly) => [...r.instances.values()].find((i) => /^Smoker(Stack|Bank|Pair)#\d+$/.test(i.id))!.id;

/**
 * Intake (for Fabric): `stacks` stacks of kelp dropped at once into the drop hole; after 6,100 game ticks the
 * columns (barrels, hoppers, the smoker stand-ins) hold them all, none despawned. `lastColumn`: only the column
 * farthest along the lane, which shows that the carousel reaches it.
 *
 * mc-tick cannot run the lane: the inlet pocket's trapdoor joint passes no items there (they stop in the pocket's
 * middle cell; on Fabric the same joint passed 76,000 items/h in lift-to-lane), and stacks dropped onto the lane's
 * seam sank into the first two taps.
 */
export function intakeScenario(o: StationOptions, stacks = stationFigures(o).dropStacks, lastColumn = false): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const id = smokerBlock(r);
  let containers = inside(r, id, /^minecraft:(barrel|hopper|dropper)$/);
  // Kelp only reaches the hoppers over the smokers; the fuel and output hoppers stay out of the count
  const smokers = inside(r, id, /^minecraft:dropper$/);
  const above = new Set(smokers.map((p) => `${p[0]},${p[2]}`));
  containers = containers.filter((p) => above.has(`${p[0]},${p[2]}`) && smokers.some((s) => s[0] === p[0] && s[2] === p[2] && p[1] >= s[1] && p[1] - s[1] <= 1 + 2 * stationFigures(o).barrels));
  if (lastColumn) {
    const lowest = Math.min(...smokers.map((p) => p[1]));
    const row = smokers.filter((p) => p[1] === lowest);
    // The lane's last cell: the bottom layer's far end (odd layers run +z, so the largest z), or the bank's end
    const last = row.reduce((a, p) => (p[2] > a[2] ? p : a));
    containers = containers.filter((p) => p[0] === last[0] && p[2] === last[2] && p[1] - last[1] <= 1 + 2 * stationFigures(o).barrels);
  }
  const count = stacks * 64;
  return scenario(r, {
    name: `kelp-station-intake-${o.packing ?? "stack"}-${stationFigures(o).smokers}${lastColumn ? "-last" : ""}-${stacks}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [{ type: "drop", at: [...r.instances.values()].find((i) => i.template.typeName === "DropSpot")!.origin, item: KELP, count }],
    measure: { containers, items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: lastColumn ? 64 : Math.floor(0.99 * Math.min(count, stationFigures(o).dropStacks * 64)), max: count, at: "end" }],
  });
}

/**
 * Fuel: both coal chests full and the fuel entry columns prefilled (a full double chest per side, 3,456 coal blocks,
 * left the last smoker of ten without coal on mc-tick); after `ticks` every smoker stand-in holds coal (its free
 * slot takes 64, as the smoker's fuel slot does). Counts the coal in every stand-in.
 */
export function fuelScenario(o: StationOptions, ticks = 72_000): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const id = smokerBlock(r);
  const chests = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:chest" && /^SupplyChest#/.test(b.instanceId) && r.instances.get(b.instanceId)!.template.params["item"] === COAL).map((b) => b.pos);
  const smokers = inside(r, id, /^minecraft:dropper$/);
  // The hoppers from each coal chest down to its fuel line: straight down from the chest's first half
  const ly = 2 + 2 * stationFigures(o).barrels;
  const columns = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && b.block.props["facing"] === "down" && b.pos[1] >= 2 && b.pos[1] <= ly + 1 && chests.some((c) => c[0] === b.pos[0] && c[2] === b.pos[2])).map((b) => b.pos);
  return scenario(r, {
    name: `kelp-station-fuel-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: ticks,
    warmupTicks: 0,
    sampleEveryTicks: 6_000,
    actions: [...chests, ...columns].map((at) => ({ type: "insert" as const, at, item: COAL, count: columns.some((c) => c === at) ? 5 * 64 : 27 * 64 })),
    measure: { containers: smokers, items: [COAL] },
    expectations: [{ type: "stock-range", item: COAL, min: 64 * smokers.length, max: 64 * smokers.length, at: "end" }],
  });
}

/**
 * Blocks to the loader: dried kelp blocks put into the hopper in front of each crafter (stack) or into the catch
 * hoppers (bank) reach the shulker box being filled (fewer than a box holds: the engine drops a full box without its
 * contents). The crafter clocks are held (their levers switched on): a stand-in crafter is stone, the clock's
 * pulses would lock the hopper beside it, and on mc-tick two of them stayed locked with 80 blocks each.
 */
export function blocksScenario(o: StationOptions, perColumn = 400): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const id = smokerBlock(r);
  // Where the blocks enter the path: the hopper in front of each crafter (stack), or the bank's catch hoppers
  const crafters = [...kelpSmokerStation(o).resolve().blocks.values()].filter((b) => b.block.id === "minecraft:crafter");
  const front = crafters.map((c) => add(c.pos, DIR_VECTORS[String(c.block.props["orientation"]).split("_")[0] as Dir]));
  const crafterHoppers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && front.some((p) => p[0] === b.pos[0] && p[1] === b.pos[1] && p[2] === b.pos[2]));
  const entries = o.packing === "bank" ? [...r.blocks.values()].filter((b) => b.instanceId.startsWith("StreamCatch") && b.block.id === "minecraft:hopper") : crafterHoppers;
  const box = [...r.blocks.values()].find((b) => /shulker_box$/.test(b.block.id) && b.instanceId.startsWith("FastShulkerLoader"))!.pos;
  const path = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && /^(HopperRoute|FastShulkerLoader|StreamCatch)/.test(b.instanceId)).map((b) => b.pos);
  // A hopper holds 5 stacks
  const n = Math.min(perColumn, 5 * 64, Math.floor(1_700 / entries.length));
  return scenario(r, {
    name: `kelp-station-blocks-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 24_000,
    warmupTicks: 0,
    sampleEveryTicks: 2_000,
    actions: [
      ...entries.map((b) => ({ type: "insert" as const, at: b.pos, item: BLOCK, count: n })),
      // The compact station's clock is saved held already
      ...(o.packing === "compact" ? [] : [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.instanceId.includes("TorchClock")).map((b) => ({ type: "use" as const, at: b.pos }))),
    ],
    measure: { containers: [box, ...path], items: [BLOCK] },
    expectations: [{ type: "stock-range", item: BLOCK, min: n * entries.length, max: n * entries.length, at: "end" }],
  });
}

/**
 * Return: kelp falling from the bottom layer's overflow rides the return stream and the lift back up and falls into
 * the inlet pocket. On Fabric every stack must arrive in an intake column. See `intakeScenario` for mc-tick.
 */
export function returnScenario(o: StationOptions, stacks = 20): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const id = smokerBlock(r);
  // Compact: the source cell under the last tier's exit gates at the head
  const overflow: Vec3 = o.packing === "compact" ? [1, -2 * compactShape(o.smokers ?? 20, o.bufferHours ?? 5).tiers + 1, -1] : r.instances.get(id)!.ports.get("overflow")!.absCells[0]!;
  return scenario(r, {
    name: `kelp-station-return-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 1_200,
    warmupTicks: 0,
    sampleEveryTicks: 600,
    actions: [{ type: "drop", at: overflow, item: KELP, count: stacks * 64 }],
    measure: { containers: [...r.blocks.values()].filter(b => /^Smoker(Stack|Bank|Pair)#/.test(b.instanceId)
      && /^minecraft:(barrel|hopper|dropper)$/.test(b.block.id)).map(b => b.pos), items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: 64 * stacks, max: 64 * stacks, at: "end" }, { type: "no-ground-items" }],
  });
}

/** Boxes: empty boxes dropped at the loader's drop cell ride the box lift into the operator's chest (stack packing). */
export function boxLiftScenario(o: StationOptions, boxes = 6): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const loader = [...r.instances.values()].find((i) => i.template.typeName.startsWith("FastShulkerLoader"))!;
  const fall = loader.ports.get("out")!.absCells[0]!;
  return scenario(r, {
    name: `kelp-station-box-lift-${o.packing === "compact" ? "compact-" : ""}${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 3_000,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    actions: Array.from({ length: boxes }, () => ({ type: "drop" as const, at: fall, item: BOX, count: 1 })),
    measure: { containers: groupCells(r, "delivered"), items: [BOX] },
    expectations: [{ type: "stock-range", item: BOX, min: boxes, max: boxes, at: "end" }],
  });
}

export const scenarios: Record<string, () => Scenario> = {};
for (const [packing, smokers] of [["stack", 20], ["stack", 40], ["stack", 80], ["bank", 20], ["bank", 80]] as const) {
  const o = { packing, smokers };
  const tag = `${packing}-${smokers}`;
  scenarios[`kelp-station-intake-${tag}`] = () => intakeScenario(o);
  scenarios[`kelp-station-intake-${tag}-last`] = () => intakeScenario(o, undefined, true);
  scenarios[`kelp-station-intake-${tag}-over`] = () => intakeScenario(o, Math.round(1.5 * stationFigures(o).dropStacks));
  // Fuel for one line per side of ten smokers; larger stations hold more than a double chest before the last smoker
  // gets coal (see the buffer check)
  if (smokers === 20) scenarios[`kelp-station-fuel-${tag}`] = () => fuelScenario(o);
  scenarios[`kelp-station-blocks-${tag}`] = () => blocksScenario(o);
  scenarios[`kelp-station-return-${tag}`] = () => returnScenario(o);
  if (packing === "stack") scenarios[`kelp-station-box-lift-${tag}`] = () => boxLiftScenario(o);
}

/**
 * The hoppers that put fuel into a smoker's side: facing east or west straight into a smoker. Any station, every
 * pair (the compact station's pair blocks belong to the pair instance itself, not to a child).
 */
export function fuelBranches(r: ResolvedAssembly): Vec3[] {
  return [...r.blocks.values()]
    .filter((b) => b.block.id === "minecraft:hopper" && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west"))
    .filter((b) => r.blocks.get(key(add(b.pos, DIR_VECTORS[b.block.props["facing"] as Dir])))?.block.id === "minecraft:smoker")
    .map((b) => b.pos);
}

/**
 * Production (Fabric): real smokers and crafters, the barrels prefilled with kelp (4.8 h), 64 coal blocks in every
 * fuel branch (7 h), empty boxes in the loader's chest. Counts dried kelp blocks everywhere after the crafters: the
 * column and route hoppers, the box being filled, the box lift and the operator's chest (blocks inside boxes count).
 */
export function productionScenario(o: StationOptions, hours = 2): Scenario {
  const r = kelpSmokerStation(o).resolve();
  const blocks = [...r.blocks.values()];
  const id = smokerBlock(r);
  const barrels = blocks.filter((b) => b.block.id === "minecraft:barrel").map((b) => b.pos);
  const branches = fuelBranches(r);
  const boxChest = blocks.find((b) => b.block.id === "minecraft:chest" && /^SupplyChest#/.test(b.instanceId) && r.instances.get(b.instanceId)!.template.params["item"] === BOX)!.pos;
  const out = blocks.filter((b) => /^minecraft:(hopper|chest|shulker_box)$/.test(b.block.id) && !b.instanceId.startsWith(`${id}/SmokerStackLayer`) && !b.instanceId.startsWith(`${id}/`) || (b.block.id === "minecraft:hopper" && b.instanceId === id)).map((b) => b.pos);
  const capacity = stationFigures(o).smokers * KELP_PER_SMOKER_HOUR / 9;
  const boxes = capacity * hours / 1728;
  return scenario(r, {
    name: `kelp-station-production-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates", "redstone"],
    durationTicks: hours * 72_000,
    warmupTicks: 36_000,
    sampleEveryTicks: 6_000,
    actions: [
      ...barrels.map((at) => ({ type: "insert" as const, at, item: KELP, count: 27 * 64 })),
      ...branches.map((at) => ({ type: "insert" as const, at, item: COAL, count: 64 })),
      { type: "insert" as const, at: boxChest, item: BOX, count: 27, stack: 1 },
      // The compact station is saved with its clock held: switch it on
      ...(o.packing === "compact" ? [{ type: "use" as const, at: compactLever(r) }] : []),
    ],
    measure: { containers: out, items: [BLOCK, BOX], groups: { delivered: groupCells(r, "delivered") } },
    expectations: [
      { type: "rate-at-least", item: BLOCK, perHour: 0.95 * capacity },
      { type: "full-boxes", item: `${BLOCK}@delivered`, box: `${BOX}@delivered`, itemsPerBox: 1728 },
      { type: "stock-range", item: `${BOX}@delivered`, min: Math.floor(0.95 * boxes), max: Math.floor(boxes), at: "end" },
    ],
  });
}

/** Empty boxes dropped into the operator's box hole fall into the chest over the loader (stack and compact packing). */
export function boxShaftScenario(o: StationOptions, boxes = 10): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const blocks = [...r.blocks.values()];
  const shaftTop = [...r.clear.values()].map((c) => c.pos).filter((p) => blocks.some((b) => b.block.id === "minecraft:hopper" && b.pos[0] === p[0] && b.pos[2] === p[2] && b.pos[1] < p[1] && /^kelp-smoker-station/.test(b.instanceId))).reduce((a, p) => (p[1] > a[1] ? p : a));
  const boxChest = blocks.find((b) => b.block.id === "minecraft:chest" && /^SupplyChest#/.test(b.instanceId) && r.instances.get(b.instanceId)!.template.params["item"] === BOX)!.pos;
  const loader = blocks.filter((b) => b.instanceId.startsWith("FastShulkerLoader") && /^minecraft:(hopper|dispenser)$/.test(b.block.id)).map((b) => b.pos);
  return scenario(r, {
    name: `kelp-station-box-shaft-${o.packing === "compact" ? "compact-" : ""}${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 2_000,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    // One entity per box: shulker boxes do not stack
    actions: Array.from({ length: boxes }, () => ({ type: "drop" as const, at: shaftTop, item: BOX, count: 1 })),
    measure: { containers: [boxChest, ...loader, ...blocks.filter((b) => b.block.id === "minecraft:hopper" && b.pos[0] === shaftTop[0] && b.pos[2] === shaftTop[2] && /^kelp-smoker-station/.test(b.instanceId)).map((b) => b.pos)], items: [BOX] },
    expectations: [{ type: "stock-range", item: BOX, min: boxes, max: boxes, at: "end" }],
  });
}
scenarios["kelp-station-production-stack-20"] = () => productionScenario({ packing: "stack", smokers: 20 });
scenarios["kelp-station-box-shaft-stack-20"] = () => boxShaftScenario({ packing: "stack", smokers: 20 });

// ---------------------------------------------------------------------------------------------------------------
// Compact packing

/** The compact station's main lever (on the torch clock at the operator's floor) */
function compactLever(r: ResolvedAssembly): Vec3 {
  return [...r.blocks.values()].find((b) => b.block.id === "minecraft:lever" && b.instanceId.startsWith("TorchClock"))!.pos;
}

/** Containers in the compact station's pairs that kelp reaches: barrels, hoppers, smoker stand-ins (fuel and output hoppers hold none) */
function pairContainers(r: ResolvedAssembly): Vec3[] {
  return [...r.blocks.values()].filter((b) => /^SmokerPair#/.test(b.instanceId) && /^minecraft:(barrel|hopper|dropper|smoker)$/.test(b.block.id)).map((b) => b.pos);
}

const dropSpots = (r: ResolvedAssembly, item: string) => [...r.instances.values()].filter((i) => i.template.typeName === "DropSpot" && i.template.params["item"] === item).map((i) => i.origin);

/**
 * One round of kelp: `perSmoker` stacks per smoker, split over the modules' kelp holes. `loads`: dropped in loads of
 * `stacks` per hole every `ticks` game ticks, as an operator empties inventories one after the other; without it all
 * at once (one clump: every stack spawned at the same point moves the same way). 6,100 game ticks after the last drop
 * every stack is in a smoker column (barrels, hoppers, the smoker stand-ins), none despawned. All at once, the samples
 * (every 50 game ticks at N = 20, 100 at 40, 200 at 80) show a step per carousel lap.
 */
export function compactIntakeScenario(o: StationOptions, perSmoker = stationFigures({ ...o, packing: "compact" }).roundStacksPerSmoker, loads?: { readonly stacks: number; readonly ticks: number }): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const holes = dropSpots(r, KELP);
  const f = stationFigures({ ...o, packing: "compact" });
  const perHole = Math.round((perSmoker * f.smokers) / holes.length);
  const count = perHole * 64 * holes.length;
  return scenario(r, {
    name: `kelp-station-intake-compact-${f.smokers}-${perSmoker}${loads ? `-loads${loads.stacks}x${loads.ticks}` : "-burst"}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    // One RCON command per container and sample; Horizon holds a local port for each command for minutes (TIME_WAIT),
    // and the N = 40 and N = 80 runs side by side (52,000 + 104,000 commands) ran out of ports (os error 10048).
    // About 27,000 commands per run at every size.
    sampleEveryTicks: 50 * Math.ceil(f.smokers / 20),
    actions: loads
      ? Array.from({ length: Math.ceil(perHole / loads.stacks) }, (_, i) => [
          ...(i > 0 ? [{ type: "wait" as const, ticks: loads.ticks }] : []),
          ...holes.map((at) => ({ type: "drop" as const, at, item: KELP, count: Math.min(loads.stacks, perHole - i * loads.stacks) * 64 })),
        ]).flat()
      : holes.map((at) => ({ type: "drop" as const, at, item: KELP, count: perHole * 64 })),
    measure: { containers: pairContainers(r), items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: Math.floor(0.99 * count), max: count, at: "end" }, { type: "no-ground-items" }],
  });
}

/**
 * The farthest taps (Fabric): every smoker column full except the last tier's intake hoppers at z = 0 (the last taps on
 * each lap) and the barrels under them; `stacks` per module dropped at the holes must pass every full hopper, cross the
 * tier transition's pocket and reach them. The drain hoppers above those barrels are full too: they add 320 each.
 */
export function compactLastScenario(o: StationOptions, stacks = 40): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const { tiers } = compactShape(o.smokers ?? 20, o.bufferHours ?? 5);
  const yLast = -2 * tiers + 1;
  const pair = [...r.blocks.values()].filter((b) => /^SmokerPair#/.test(b.instanceId));
  const intake = pair.filter((b) => b.block.id === "minecraft:hopper" && b.pos[1] === yLast && b.pos[2] === 0 && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west"));
  const targets = intake.map((h) => add(h.pos, DIR_VECTORS[h.block.props["facing"] as Dir]));
  const empty = new Set([...intake, ...targets.map((pos) => ({ pos }))].map((b) => b.pos.join(",")));
  const full = pair.filter((b) => /^minecraft:(barrel|hopper)$/.test(b.block.id) && !empty.has(b.pos.join(",")) && b.pos[1] >= yLast - 2 && b.pos[1] <= 0 && b.pos[2] >= 0);
  const holes = dropSpots(r, KELP);
  return scenario(r, {
    name: `kelp-station-intake-compact-${stationFigures({ ...o, packing: "compact" }).smokers}-last`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [
      ...full.map((b) => ({ type: "insert" as const, at: b.pos, item: KELP, count: (b.block.id === "minecraft:barrel" ? 27 : 5) * 64 })),
      ...holes.map((at) => ({ type: "drop" as const, at, item: KELP, count: stacks * 64 })),
    ],
    measure: { containers: [...intake.map((b) => b.pos), ...targets], items: [KELP] },
    // Each of the last taps' barrels gets 320 from the drain above it and at least one stack from the drop
    expectations: [{ type: "stock-range", item: KELP, min: targets.length * (5 * 64 + 64), max: 1_000_000, at: "end" }],
  });
}

/**
 * The tier transition (Fabric): `stacks` stacks dropped into the stream under the first tier's exit gates (one module)
 * fall through the gate into the one-cell pocket, whose current comes from the source beside it, and slide onto the
 * next lane's seam. After 6,100 game ticks all are in the smoker columns.
 */
export function compactPocketScenario(o: StationOptions, stacks = 100): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const { cells } = compactShape(o.smokers ?? 20, o.bufferHours ?? 5);
  return scenario(r, {
    name: `kelp-station-pocket-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    // The stream's second cell, beside the source under the gates
    actions: [{ type: "drop", at: [2, -1, cells], item: KELP, count: stacks * 64 }],
    measure: { containers: pairContainers(r), items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: Math.floor(0.99 * stacks * 64), max: stacks * 64, at: "end" }, { type: "no-ground-items" }],
  });
}

/**
 * Fuel from the coal holes: `rounds` rounds of `perRound` stacks dropped onto every coal hopper, 6,000 game ticks apart,
 * then time for the U lines to hand the coal on; every smoker stand-in ends with a full fuel slot (64 coal blocks).
 */
export function compactFuelScenario(o: StationOptions, rounds = 10, perRound = 16): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const holes = dropSpots(r, COAL);
  const smokers = [...r.blocks.values()].filter((b) => /^SmokerPair#/.test(b.instanceId) && b.block.id === "minecraft:dropper").map((b) => b.pos);
  const actions = Array.from({ length: rounds }, (_, i) => [
    ...(i > 0 ? [{ type: "wait" as const, ticks: 6_000 }] : []),
    ...holes.map((at) => ({ type: "drop" as const, at, item: COAL, count: perRound * 64 })),
  ]).flat();
  return scenario(r, {
    name: `kelp-station-fuel-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 60_000,
    warmupTicks: 0,
    sampleEveryTicks: 6_000,
    actions,
    measure: { containers: smokers, items: [COAL] },
    expectations: [{ type: "stock-range", item: COAL, min: 64 * smokers.length, max: 64 * smokers.length, at: "end" }],
  });
}

/**
 * Coal drop: `perHole` stacks dropped at once onto each coal hopper (N = 80: 4 × 15 = 60 stacks, the 57 a 5-hour refill
 * needs); after 6,100 game ticks all are in the fuel columns and lines, none despawned.
 */
export function compactCoalScenario(o: StationOptions, perHole = 15): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const holes = dropSpots(r, COAL);
  const count = perHole * 64 * holes.length;
  return scenario(r, {
    name: `kelp-station-coal-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    actions: holes.map((at) => ({ type: "drop" as const, at, item: COAL, count: perHole * 64 })),
    measure: { containers: [...r.blocks.values()].filter((b) => /^SmokerPair#/.test(b.instanceId) && /^minecraft:(hopper|dropper)$/.test(b.block.id)).map((b) => b.pos), items: [COAL] },
    expectations: [{ type: "stock-range", item: COAL, min: count, max: count, at: "end" }, { type: "no-ground-items" }],
  });
}

/**
 * The crafter clock: crafters replaced by droppers facing their collection hoppers, 512 sticks each. The lever switched
 * on, every pulse (one per clock edge, 16 game ticks apart) makes each dropper put one stick into the hopper in front
 * of it: 4,500 an hour per dropper. Measures the droppers' stock; `held` leaves the lever as saved (on: the clock
 * holds) and expects nothing to move.
 */
export function compactClockScenario(o: StationOptions, held = false): Scenario {
  const station = kelpSmokerStation({ ...o, packing: "compact" }).resolve();
  const r0 = withStandIns(station);
  const blocks = new Map(r0.blocks);
  const crafters = [...station.blocks.values()].filter((b) => b.block.id === "minecraft:crafter");
  for (const c of crafters) blocks.set(c.pos.join(","), { ...c, block: B.of("dropper", { facing: "north", triggered: false }).containing(["minecraft:stick", 512]) });
  const r = { ...r0, blocks };
  const perHour = (72_000 / 16) * crafters.length;
  return scenario(r, {
    name: `kelp-station-clock-compact-${stationFigures({ ...o, packing: "compact" }).smokers}${held ? "-held" : ""}`,
    requires: ["items", "block-updates", "redstone"],
    durationTicks: 3_600,
    warmupTicks: 200,
    sampleEveryTicks: 200,
    actions: held ? [] : [{ type: "use", at: compactLever(r) }],
    measure: { containers: crafters.map((c) => c.pos), items: ["minecraft:stick"] },
    expectations: held
      ? [{ type: "rate-at-least", item: "minecraft:stick", perHour: 0 }]
      : [{ type: "rate-at-most", item: "minecraft:stick", perHour: -0.95 * perHour }, { type: "rate-at-least", item: "minecraft:stick", perHour: -1.05 * perHour }],
  });
}

/**
 * Lever stop (Fabric): the production setup, an hour running, then the lever back on (the clock holds); over the next
 * hour no block reaches the boxes once the lines have settled, and nothing spills.
 */
export function compactStopScenario(o: StationOptions): Scenario {
  const base = productionScenario({ ...o, packing: "compact" }, 1);
  const r = kelpSmokerStation({ ...o, packing: "compact" }).resolve();
  return {
    ...base,
    name: `kelp-station-stop-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    warmupTicks: 0,
    actions: [...base.actions, { type: "wait", ticks: 72_000 }, { type: "use", at: compactLever(r) }, { type: "wait", ticks: 2_000 }],
    expectations: [{ type: "rate-at-most", item: BLOCK, perHour: 10 }, { type: "no-ground-items" }],
  };
}

for (const smokers of [20, 40, 80]) {
  const o = { packing: "compact" as const, smokers };
  const tag = `compact-${smokers}`;
  // A round as the station's note says (loads of 10 stacks per hole every 2 seconds), and the worst case: all at once
  scenarios[`kelp-station-intake-${tag}`] = () => compactIntakeScenario(o, undefined, { stacks: 10, ticks: 40 });
  scenarios[`kelp-station-intake-${tag}-burst`] = () => compactIntakeScenario(o, BURST_STACKS_PER_SMOKER);
  scenarios[`kelp-station-intake-${tag}-last`] = () => compactLastScenario(o);
  scenarios[`kelp-station-blocks-${tag}`] = () => blocksScenario(o);
  scenarios[`kelp-station-return-${tag}`] = () => returnScenario(o);
  scenarios[`kelp-station-coal-${tag}`] = () => compactCoalScenario(o);
  scenarios[`kelp-station-clock-${tag}`] = () => compactClockScenario(o);
  scenarios[`kelp-station-production-${tag}`] = () => productionScenario(o, smokers === 20 ? 2 : 1);
}
scenarios["kelp-station-pocket-compact-20"] = () => compactPocketScenario({ smokers: 20 });
scenarios["kelp-station-fuel-compact-20"] = () => compactFuelScenario({ smokers: 20 });
scenarios["kelp-station-clock-compact-20-held"] = () => compactClockScenario({ smokers: 20 }, true);
scenarios["kelp-station-box-lift-compact-20"] = () => boxLiftScenario({ packing: "compact", smokers: 20 });
scenarios["kelp-station-box-shaft-compact-20"] = () => boxShaftScenario({ packing: "compact", smokers: 20 });
scenarios["kelp-station-stop-compact-20"] = () => compactStopScenario({ smokers: 20 });
