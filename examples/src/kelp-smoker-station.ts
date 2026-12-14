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

import { B, type Assembly, type ComponentBuilder, M, type ResolvedAssembly, type Vec3, add, assembly, groupCells, key, operatorArea, steps } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";
import {
  BulkIntake, SMOKERS_PER_LINE, SmokerBank, SmokerPair, SmokerStack, TorchClock, atPorts, carouselIntake,
  packingLine, pairPathCells, pairStacksPerSmoker, stackStacksPerSmoker, stockLevels, supplyHeaders,
} from "@redstack/stdlib";
export { BulkIntake as DropSpot, StreamCatch } from "@redstack/stdlib";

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
  /** Time between visits to empty the packed output. */
  readonly serviceHours?: number;
  readonly packing?: "stack" | "bank" | "compact";
}

/** Barrels per smoker for a stock of `hours` */
export function barrelsFor(hours: number): number {
  return stockLevels({ hours, perHour: KELP_PER_SMOKER_HOUR, baseSlots: stackStacksPerSmoker(0),
    slotsPerLevel: stackStacksPerSmoker(1) - stackStacksPerSmoker(0) });
}

/** Layers and cells of a stack with at least `smokers`: the fewest odd layers of at most 12 cells */
export function stackShape(smokers: number): { layers: number; cells: number } {
  for (let layers = 1; ; layers += 2) {
    const cells = Math.ceil(smokers / (2 * layers));
    if (cells <= SMOKERS_PER_LINE) return { layers, cells };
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
  const tiers = stockLevels({ hours, perHour: KELP_PER_SMOKER_HOUR, baseSlots: pairStacksPerSmoker(0),
    slotsPerLevel: pairStacksPerSmoker(1) - pairStacksPerSmoker(0), minimum: 2, multiple: 2 });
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
  if (!Number.isSafeInteger(want) || want < 1) throw new Error("Specify a positive whole number of smokers.");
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

/** The stack takes fuel above its headers; the flat bank exposes the hoppers themselves. */
function headInputs(f: ComponentBuilder, unit: ReturnType<typeof atPorts>, perHour: number, transfer: boolean) {
  const fuel = transfer ? [unit.port("fuel"), unit.port("fuel", 1)] : [unit.port("fuelWest"), unit.port("fuelEast")];
  supplyHeaders(f, fuel, { item: COAL, perHour: perHour / ITEMS_PER_COAL_BLOCK, double: true, group: "coalChests",
    transferGroups: transfer ? ["fuelPrefill", "smokerTransport"] : undefined });
  unit.instance.group("kelpOverflow", "overflow");
  // Without a barrel the bank's gate drops from the lane itself. Keep the stream below its side walls.
  const dropHeight = !transfer && unit.port("in").at[1] === 2 ? 2 : 1;
  const hole = carouselIntake(f, { item: KELP, perHour, group: "kelpDrops", entry: "fall", rotation: 2,
    inlet: unit.port("in", 3), overflow: unit.port("overflow"), dropHeight });
  f.block(M.wall).above(unit.port("in").at);
  f.note("Kelp: drop it into this hole. Each smoker's tap takes about 17 stacks before a dropped stack despawns (5 minutes): drop more in rounds.", hole);
}

const returnNote = "Empty shulker boxes: drop them into this hole; they fall into the chest over the loader.";

/**
 * Compact packing: `SmokerPair`s side by side (x pitch 10: a column for the repeater that carries the crafter pulse to
 * the next pair). The head (z < 0) holds the lifts, the loader, the box lift, the empty-box shaft and the clock; the
 * operator stands on the floor at y = 1 over the head: kelp holes in the lifts' runs (y = 2, z = -2), coal hoppers at
 * the pairs' outer columns (z = -1), the empty-box hole (x = 4, z = -5), the full-box chest (x = 5, z = -6), the lever.
 */
function compactStation(f: ComponentBuilder, o: StationOptions): void {
  const { pairs: P, cells, tiers } = compactShape(o.smokers ?? 20, o.bufferHours ?? 5);
  const S2 = -2 * tiers - 2;
  const S3 = S2 - 1;
  const feeds = [];
  const perSide = 2 * cells * KELP_PER_SMOKER_HOUR;
  for (let p = 0; p < P; p++) {
    const ox = 10 * p;
    const pair = atPorts(f.add(SmokerPair, { cells, tiers, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK }), [ox, 0, 0]);
    for (const side of ["West", "East"]) {
      carouselIntake(f, { item: KELP, perHour: perSide, group: "kelpDrops", entry: "flow", rotation: 1,
        inlet: pair.port(`in${side}`), overflow: pair.port(`exit${side}`) });
      f.add(BulkIntake, { item: COAL, perHour: perSide / ITEMS_PER_COAL_BLOCK }).attach("out", pair.port(`coal${side}`)).group("coalDrops", "out");
    }
    for (const x of [1, 7]) f.block(M.wall).at([ox + x, 1, -1]);
    feeds.push({ from: pair.port("out"), perHour: 2 * perSide / 9 });
    if (p > 0) {
      // The crafter pulse: from the last dust of the pair before into the next pair's dust
      f.block(M.support).at([ox - 1, S3, -1]);
      f.block(B.repeater(1).signalTowards("east")).at([ox - 1, S2, -1]);
      f.accept("possible-crosstalk", [ox - 1, S2, -1], "this repeater carries the crafter pulse from one pair's dust to the next: both are the same line");
    }
  }

  // The neighbouring kelp lifts enclose three sides of the shaft.
  const chest: Vec3 = [5, 0, -6];
  const { hole } = packingLine(f, { at: add(feeds[0]!.from.at, steps("forward")), item: BLOCK, feeds, mirror: true,
    hours: o.serviceHours ?? 5, delivery: { column: [7, -4], chest, recessed: true, fall: 1, walls: ["north"] } });
  f.note(returnNote, add(hole!, steps("up")));
  f.note("Full boxes of dried kelp blocks arrive in the chest below this opening. /sell takes the boxes and gives them back empty: drop those into the box hole.", add(chest, steps("up")));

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
  const hours = o.serviceHours ?? 5;
  const name = `kelp-smoker-station-${packing}-${fig.smokers}-${o.bufferHours ?? 5}h`;
  const perHour = fig.smokers * KELP_PER_SMOKER_HOUR;
  return assembly(name, (f) => {
    if (packing === "compact") {
      compactStation(f, o);
    } else if (packing === "stack") {
      const { layers, cells: L } = stackShape(o.smokers ?? 20);
      const stack = atPorts(f.add(SmokerStack, { layers, cells: L, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK, buffer: b, merge: true, overflowTo: 7, lid: false }), [0, 0, 0]);
      headInputs(f, stack, perHour, true);
      const ly = stack.port("in").at[1];
      const perLayer = perHour / 9 / layers;
      const feeds = [{ from: stack.port("outEnd"), perHour: Math.ceil(layers / 2) * perLayer }];
      if (layers > 1) feeds.push({ from: stack.port("outHead"), perHour: Math.floor(layers / 2) * perLayer });
      const chest: Vec3 = [LOADER_X - 2, ly + 3, 3];
      const { hole } = packingLine(f, { at: [LOADER_X, feeds[0]!.from.at[1] - 5, -1], item: BLOCK, feeds, hours,
        delivery: { column: [LOADER_X, 3], chest } });
      f.note("Full boxes of dried kelp blocks arrive in this chest. /sell takes the boxes and gives them back empty.", chest);
      f.note(returnNote, hole);
      f.viewpoint(hole!, "operator");
      // A walkway at the operator's floor from the coal chest to the box chest
      for (let x = -1; x <= LOADER_X - 1; x++) f.block(M.floor).at([x, ly + 2, -3]);
      for (const p of [[0, ly + 2, -1], [1, ly + 2, -1], [0, ly + 2, -2], [1, ly + 2, -2], [2, ly + 2, -2]] as const) f.block(M.floor).at(p);
    } else {
      const cells = fig.smokers / 2;
      const bank = atPorts(f.add(SmokerBank, { cells, fuel: COAL, itemsPerFuel: ITEMS_PER_COAL_BLOCK, buffer: b, exit: true, exitTo: 7 }), [0, 0, 0]);
      headInputs(f, bank, perHour, false);
      const feeds = [0, 1].map(i => ({ from: bank.port("out", i), stream: true, perHour: perHour / 18 }));
      const { supply } = packingLine(f, { at: [0, -7, cells + 4], item: BLOCK, feeds, hours, delivery: "local", minimumSlots: 54 });
      f.note("Far end: full boxes collect in the double chest under the loader; keep the chest above it stocked with empty boxes.", add(supply.at, steps("up")));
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
  for (const p of groupCells(r, "smokers")) {
    blocks.set(key(p), { ...blocks.get(key(p))!, block: B.of("dropper", { facing: "up", triggered: false }).containing(...JUNK) });
  }
  // The output hopper under a smoker pulls only the result slot; under a dropper it would pull the junk.
  for (const p of [...groupCells(r, "smokerOutputs"), ...groupCells(r, "blockCrafters")]) {
    blocks.set(key(p), { ...blocks.get(key(p))!, block: B.of("stone") });
  }
  return { ...r, blocks };
}

/** Count all module inventories except hoppers replaced with stone. Coal tests omit the kelp barrels. */
function standInStock(r: ResolvedAssembly, coal = false) {
  const omit = new Set([...groupCells(r, "smokerOutputs"), ...(coal ? groupCells(r, "smokerBarrels") : [])].map(key));
  return groupCells(r, "smokerInventory").filter(p => !omit.has(key(p)));
}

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
  const containers = groupCells(r, lastColumn ? "lastColumn" : "smokerColumns");
  const count = stacks * 64;
  return scenario(r, {
    name: `kelp-station-intake-${o.packing ?? "stack"}-${stationFigures(o).smokers}${lastColumn ? "-last" : ""}-${stacks}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [{ type: "drop", at: groupCells(r, "kelpDrops")[0]!, item: KELP, count }],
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
  const smokers = groupCells(r, "smokers");
  return scenario(r, {
    name: `kelp-station-fuel-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: ticks,
    warmupTicks: 0,
    sampleEveryTicks: 6_000,
    actions: [
      ...groupCells(r, "coalChests").map(at => ({ type: "insert" as const, at, item: COAL, count: 27 * 64 })),
      ...groupCells(r, "fuelPrefill").map(at => ({ type: "insert" as const, at, item: COAL, count: 5 * 64 })),
    ],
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
  const entries = groupCells(r, "blockEntries");
  // A hopper holds 5 stacks
  const n = Math.min(perColumn, 5 * 64, Math.floor(1_700 / entries.length));
  return scenario(r, {
    name: `kelp-station-blocks-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 24_000,
    warmupTicks: 0,
    sampleEveryTicks: 2_000,
    actions: [
      ...entries.map(at => ({ type: "insert" as const, at, item: BLOCK, count: n })),
      // The compact station's clock is saved held already
      ...(o.packing === "compact" ? [] : groupCells(r, "clockLever").map(at => ({ type: "use" as const, at }))),
    ],
    measure: { containers: packingPath(r, o), items: [BLOCK] },
    expectations: [{ type: "stock-range", item: BLOCK, min: n * entries.length, max: n * entries.length, at: "end" }],
  });
}

/**
 * Return: kelp falling from the bottom layer's overflow rides the return stream and the lift back up and falls into
 * the inlet pocket. On Fabric every stack must arrive in an intake column. See `intakeScenario` for mc-tick.
 */
export function returnScenario(o: StationOptions, stacks = 20): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const overflow = groupCells(r, "kelpOverflow")[0]!;
  return scenario(r, {
    name: `kelp-station-return-${o.packing ?? "stack"}-${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 1_200,
    warmupTicks: 0,
    sampleEveryTicks: 600,
    actions: [{ type: "drop", at: overflow, item: KELP, count: stacks * 64 }],
    measure: { containers: standInStock(r), items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: 64 * stacks, max: 64 * stacks, at: "end" }, { type: "no-ground-items" }],
  });
}

/** Boxes: empty boxes dropped at the loader's drop cell ride the box lift into the operator's chest (stack packing). */
export function boxLiftScenario(o: StationOptions, boxes = 6): Scenario {
  const r = withStandIns(kelpSmokerStation(o).resolve());
  const fall = groupCells(r, "boxExit")[0]!;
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

/** One side feed per smoker, including every mirrored layer and pair. */
export function fuelBranches(r: ResolvedAssembly): Vec3[] {
  return groupCells(r, "fuelBranches");
}

/** The block transport test counts the loader and routes, plus the bank's stream catch hoppers. */
function packingPath(r: ResolvedAssembly, o: StationOptions): Vec3[] {
  return [
    ...groupCells(r, "filling"), ...groupCells(r, "loaderHoppers"),
    ...(o.packing === "bank" ? groupCells(r, "blockEntries") : []),
    ...groupCells(r, "routeInventory"),
  ];
}

/**
 * Production (Fabric): real smokers and crafters, the barrels prefilled with kelp (4.8 h), 64 coal blocks in every
 * fuel branch (7 h), empty boxes in the loader's chest. Counts dried kelp blocks everywhere after the crafters: the
 * column and route hoppers, the box being filled, the box lift and the operator's chest (blocks inside boxes count).
 */
export function productionScenario(o: StationOptions, hours = 2): Scenario {
  const r = kelpSmokerStation(o).resolve();
  const barrels = stationFigures(o).barrels ? groupCells(r, "smokerBarrels") : [];
  const branches = fuelBranches(r);
  const boxChest = groupCells(r, "boxChests")[0]!;
  const out = [
    ...groupCells(r, "smokerTransport"), ...packingPath(r, o), ...groupCells(r, "supplyBins"), ...groupCells(r, "delivered"),
    ...(o.packing === "bank" ? [] : [...groupCells(r, "shaftHopper"), ...groupCells(r, "liftHopper")]),
  ];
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
      ...(o.packing === "compact" ? [{ type: "use" as const, at: groupCells(r, "clockLever")[0]! }] : []),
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
  const shaftTop = groupCells(r, "shaftTop")[0]!;
  return scenario(r, {
    name: `kelp-station-box-shaft-${o.packing === "compact" ? "compact-" : ""}${stationFigures(o).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 2_000,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    // One entity per box: shulker boxes do not stack
    actions: Array.from({ length: boxes }, () => ({ type: "drop" as const, at: shaftTop, item: BOX, count: 1 })),
    measure: { containers: [...groupCells(r, "boxChests"), ...groupCells(r, "boxDispenser"), ...groupCells(r, "loaderHoppers"), ...groupCells(r, "shaftHopper")], items: [BOX] },
    expectations: [{ type: "stock-range", item: BOX, min: boxes, max: boxes, at: "end" }],
  });
}
scenarios["kelp-station-production-stack-20"] = () => productionScenario({ packing: "stack", smokers: 20 });
scenarios["kelp-station-box-shaft-stack-20"] = () => boxShaftScenario({ packing: "stack", smokers: 20 });

// ---------------------------------------------------------------------------------------------------------------
// Compact packing

/**
 * One round of kelp: `perSmoker` stacks per smoker, split over the modules' kelp holes. `loads`: dropped in loads of
 * `stacks` per hole every `ticks` game ticks, as an operator empties inventories one after the other; without it all
 * at once (one clump: every stack spawned at the same point moves the same way). 6,100 game ticks after the last drop
 * every stack is in a smoker column (barrels, hoppers, the smoker stand-ins), none despawned. All at once, the samples
 * (every 50 game ticks at N = 20, 100 at 40, 200 at 80) show a step per carousel lap.
 */
export function compactIntakeScenario(o: StationOptions, perSmoker = stationFigures({ ...o, packing: "compact" }).roundStacksPerSmoker, loads?: { readonly stacks: number; readonly ticks: number }): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const holes = groupCells(r, "kelpDrops");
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
    measure: { containers: standInStock(r), items: [KELP] },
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
  const targets = groupCells(r, "lastBarrels");
  const barrels = new Set(groupCells(r, "smokerBarrels").map(key));
  const full = groupCells(r, "tapPrefill");
  const holes = groupCells(r, "kelpDrops");
  return scenario(r, {
    name: `kelp-station-intake-compact-${stationFigures({ ...o, packing: "compact" }).smokers}-last`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    actions: [
      ...full.map(at => ({ type: "insert" as const, at, item: KELP, count: (barrels.has(key(at)) ? 27 : 5) * 64 })),
      ...holes.map((at) => ({ type: "drop" as const, at, item: KELP, count: stacks * 64 })),
    ],
    measure: { containers: [...groupCells(r, "lastTaps"), ...targets], items: [KELP] },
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
  return scenario(r, {
    name: `kelp-station-pocket-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 100,
    // The stream's second cell, beside the source under the gates
    actions: [{ type: "drop", at: groupCells(r, "firstTransition")[0]!, item: KELP, count: stacks * 64 }],
    measure: { containers: standInStock(r), items: [KELP] },
    expectations: [{ type: "stock-range", item: KELP, min: Math.floor(0.99 * stacks * 64), max: stacks * 64, at: "end" }, { type: "no-ground-items" }],
  });
}

/**
 * Fuel from the coal holes: `rounds` rounds of `perRound` stacks dropped onto every coal hopper, 6,000 game ticks apart,
 * then time for the U lines to hand the coal on; every smoker stand-in ends with a full fuel slot (64 coal blocks).
 */
export function compactFuelScenario(o: StationOptions, rounds = 10, perRound = 16): Scenario {
  const r = withStandIns(kelpSmokerStation({ ...o, packing: "compact" }).resolve());
  const holes = groupCells(r, "coalDrops");
  const smokers = groupCells(r, "smokers");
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
  const holes = groupCells(r, "coalDrops");
  const count = perHole * 64 * holes.length;
  return scenario(r, {
    name: `kelp-station-coal-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    requires: ["items", "block-updates"],
    durationTicks: 6_100,
    warmupTicks: 0,
    sampleEveryTicks: 500,
    actions: holes.map((at) => ({ type: "drop" as const, at, item: COAL, count: perHole * 64 })),
    measure: { containers: standInStock(r, true), items: [COAL] },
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
  const crafters = groupCells(station, "blockCrafters");
  for (const at of crafters) blocks.set(key(at), { ...blocks.get(key(at))!, block: B.of("dropper", { facing: "north", triggered: false }).containing(["minecraft:stick", 512]) });
  const r = { ...r0, blocks };
  const perHour = (72_000 / 16) * crafters.length;
  return scenario(r, {
    name: `kelp-station-clock-compact-${stationFigures({ ...o, packing: "compact" }).smokers}${held ? "-held" : ""}`,
    requires: ["items", "block-updates", "redstone"],
    durationTicks: 3_600,
    warmupTicks: 200,
    sampleEveryTicks: 200,
    actions: held ? [] : [{ type: "use", at: groupCells(r, "clockLever")[0]! }],
    measure: { containers: crafters, items: ["minecraft:stick"] },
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
  return {
    ...base,
    name: `kelp-station-stop-compact-${stationFigures({ ...o, packing: "compact" }).smokers}`,
    warmupTicks: 0,
    actions: [...base.actions, { type: "wait", ticks: 72_000 }, { type: "use", at: groupCells(base.assembly, "clockLever")[0]! }, { type: "wait", ticks: 2_000 }],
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
