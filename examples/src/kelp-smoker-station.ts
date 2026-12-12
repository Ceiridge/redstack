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
 *
 * Operator (top of the head end): the kelp drop hole in the lift's run, a double chest of coal blocks over both
 * fuel lines, the chest that receives the full boxes, the hole for empty boxes.
 */

import { B, DIR_VECTORS, type Assembly, type ComponentBuilder, type Dir, type Instance, M, type ResolvedAssembly, type Vec3, add, assembly, component, mirrored } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";
import { BubbleLift, Chest, DoubleChest, FastShulkerLoader, FlatStream, SmokerBank, SmokerStack, SupplyChest, stackStacksPerSmoker } from "@redstack/stdlib";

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
  readonly packing?: "stack" | "bank";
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

export function stationFigures(o: StationOptions = {}): StationFigures {
  const packing = o.packing ?? "stack";
  const want = o.smokers ?? 20;
  const smokers = packing === "stack" ? (({ layers, cells }) => 2 * layers * cells)(stackShape(want)) : 2 * Math.ceil(want / 2);
  const barrels = barrelsFor(o.bufferHours ?? 5);
  const perSmoker = stackStacksPerSmoker(barrels);
  return { smokers, barrels, stockHours: (perSmoker * 64) / KELP_PER_SMOKER_HOUR, stockStacks: smokers * perSmoker, dropStacks: Math.floor(smokers * STACKS_PER_TAP_IN_5_MIN) };
}

/**
 * Where the operator drops bought items: no block, an outside supply of loose items into the cell it stands in
 * (a hole in a roof), at the average rate the station uses.
 */
export const DropSpot = component(
  { name: "DropSpot", description: "The operator drops loose items here. Output: out (the cell itself).", status: "draft", params: { item: KELP, perHour: 14_400 } },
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
  f.add(Chest, { stackSize: 27 * 64 }).attach("in", lift.port("out"));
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

/** A kelp smoker station: `smokers`, `bufferHours` of kelp in each smoker's column, `packing` stack or bank. */
export function kelpSmokerStation(o: StationOptions = {}): Assembly {
  const packing = o.packing ?? "stack";
  const fig = stationFigures(o);
  const b = fig.barrels;
  const t = 2 * b;
  const ly = 2 + t;
  const name = `kelp-smoker-station-${packing}-${fig.smokers}-${o.bufferHours ?? 5}h`;
  const perHour = fig.smokers * KELP_PER_SMOKER_HOUR;
  return assembly(name, (f) => {
    if (packing === "stack") {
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
      f.add(DoubleChest, { stackSize: 27 * 64 }).attach("in", loader.port("out"));
      f.note("Far end: full boxes collect in the double chest under the loader; keep the chest above it stocked with empty boxes.", [0, -5, cells + 3]);
    }
    f.delivers(BLOCK, perHour / 9, "game-mechanic", `${fig.smokers} smokers × 720 kelp/h (100 game ticks per item), 9 per block`);
    f.needs(KELP, perHour, "game-mechanic", "one kelp per dried kelp");
    f.needs(COAL, perHour / ITEMS_PER_COAL_BLOCK, "game-mechanic", "a coal block smokes 80 items in a smoker");
    f.note(`Stock: ${stackStacksPerSmoker(b)} stacks of kelp per smoker (${fig.stockHours.toFixed(1)} h of smoking), ${fig.stockStacks} stacks in all. Drop at most ${fig.dropStacks} stacks within 5 minutes; drop more in rounds 5 minutes apart.`);
    f.note("Switch: the lever on each layer's crafter clock (on top of its torch block). On holds the clock: the crafters stop, the output lines fill and the smokers stop once their output slots are full. The station is saved running; it idles when the kelp runs out.");
  });
}

export const stationStack20 = kelpSmokerStation({ smokers: 20, packing: "stack" });
export const stationStack40 = kelpSmokerStation({ smokers: 40, packing: "stack" });
export const stationStack80 = kelpSmokerStation({ smokers: 80, packing: "stack" });
export const stationBank20 = kelpSmokerStation({ smokers: 20, packing: "bank" });
export const stationBank40 = kelpSmokerStation({ smokers: 40, packing: "bank" });
export const stationBank80 = kelpSmokerStation({ smokers: 80, packing: "bank" });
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
const smokerBlock = (r: ResolvedAssembly) => [...r.instances.values()].find((i) => /^Smoker(Stack|Bank)#\d+$/.test(i.id))!.id;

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
      ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.instanceId.includes("TorchClock")).map((b) => ({ type: "use" as const, at: b.pos })),
    ],
    measure: { containers: [box, ...path], items: [BLOCK] },
    expectations: [{ type: "stock-range", item: BLOCK, min: n * entries.length, max: n * entries.length, at: "end" }],
  });
}

/**
 * Return: kelp falling from the bottom layer's overflow rides the return stream and the lift back up and falls into
 * the inlet pocket (where mc-tick leaves it lying, see `intakeScenario`). Counts nothing; the report's ground items
 * show where the kelp ended.
 */
export function returnScenario(o: StationOptions, stacks = 20): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const id = smokerBlock(r);
  const overflow = r.instances.get(id)!.ports.get("overflow")!.absCells[0]!;
  return scenario(r, {
    name: `kelp-station-return-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 1_200,
    warmupTicks: 0,
    sampleEveryTicks: 600,
    actions: [{ type: "drop", at: overflow, item: KELP, count: stacks * 64 }],
    measure: { containers: [], items: [KELP] },
    expectations: [],
  });
}

/** Boxes: empty boxes dropped at the loader's drop cell ride the box lift into the operator's chest (stack packing). */
export function boxLiftScenario(o: StationOptions, boxes = 6): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const loader = [...r.instances.values()].find((i) => i.template.typeName === "FastShulkerLoader")!;
  const fall = loader.ports.get("out")!.absCells[0]!;
  const chest = [...r.blocks.values()].find((b) => b.block.id === "minecraft:chest" && /^Chest#/.test(b.instanceId))!.pos;
  return scenario(r, {
    name: `kelp-station-box-lift-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 3_000,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    actions: Array.from({ length: boxes }, () => ({ type: "drop" as const, at: fall, item: BOX, count: 1 })),
    measure: { containers: [chest], items: [BOX] },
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
 * Production (Fabric): real smokers and crafters, the barrels prefilled with kelp (4.8 h), 64 coal blocks in every
 * fuel branch (7 h), empty boxes in the loader's chest. Counts dried kelp blocks everywhere after the crafters: the
 * column and route hoppers, the box being filled, the box lift and the operator's chest (blocks inside boxes count).
 */
export function productionScenario(o: StationOptions, hours = 2): Scenario {
  const r = kelpSmokerStation(o).resolve();
  const blocks = [...r.blocks.values()];
  const id = smokerBlock(r);
  const barrels = blocks.filter((b) => b.block.id === "minecraft:barrel").map((b) => b.pos);
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.startsWith(`${id}/`) && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west") && blocks.some((s) => s.block.id === "minecraft:smoker" && s.pos[1] === b.pos[1] && s.pos[2] === b.pos[2] && Math.abs(s.pos[0] - b.pos[0]) === 1)).map((b) => b.pos);
  const boxChest = blocks.find((b) => b.block.id === "minecraft:chest" && /^SupplyChest#/.test(b.instanceId) && r.instances.get(b.instanceId)!.template.params["item"] === BOX)!.pos;
  const out = blocks.filter((b) => /^minecraft:(hopper|chest|shulker_box)$/.test(b.block.id) && !b.instanceId.startsWith(`${id}/SmokerStackLayer`) && !b.instanceId.startsWith(`${id}/`) || (b.block.id === "minecraft:hopper" && b.instanceId === id)).map((b) => b.pos);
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
    ],
    measure: { containers: out, items: [BLOCK] },
    expectations: [{ type: "rate-at-least", item: BLOCK, perHour: 0.95 * (stationFigures(o).smokers * KELP_PER_SMOKER_HOUR) / 9 }],
  });
}

/** Empty boxes dropped into the operator's box hole fall into the chest over the loader (stack packing). */
export function boxShaftScenario(o: StationOptions, boxes = 10): Scenario {
  const r = kelpSmokerStation(o).resolve();
  const blocks = [...r.blocks.values()];
  const shaftTop = [...r.clear.values()].map((c) => c.pos).filter((p) => blocks.some((b) => b.block.id === "minecraft:hopper" && b.pos[0] === p[0] && b.pos[2] === p[2] && b.pos[1] < p[1] && /^kelp-smoker-station/.test(b.instanceId))).reduce((a, p) => (p[1] > a[1] ? p : a));
  const boxChest = blocks.find((b) => b.block.id === "minecraft:chest" && /^SupplyChest#/.test(b.instanceId) && r.instances.get(b.instanceId)!.template.params["item"] === BOX)!.pos;
  const loader = blocks.filter((b) => b.instanceId.startsWith("FastShulkerLoader") && /^minecraft:(hopper|dispenser)$/.test(b.block.id)).map((b) => b.pos);
  return scenario(r, {
    name: `kelp-station-box-shaft-${stationFigures(o).smokers}`,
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
