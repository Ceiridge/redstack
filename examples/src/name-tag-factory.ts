/**
 * Name tag factory (docs/experiments/name-tag-factory.md): paper and copper ingots in, name tags out, all at one
 * operating floor.
 *
 * Recipe (26.3 data): a metal nugget (copper, iron or gold) top right, paper bottom left → one name tag. A copper
 * ingot crafts into nine nuggets.
 *
 * - Name tags: a CrafterRow of `grids` seeded crafters (8 blocks apart, clock period 16: 4,500 tags/h each) with
 *   the output lock; each grid's tags go down two hoppers into a double chest on the floor.
 * - Paper: dropped at the floor, lifted to a supply lane at y = 6; each grid's tap feeds a hopper column that ends
 *   in a barrel over the grid's paper hopper. A hopper there would sit beside the crafter's cover, which the fire
 *   pulse powers, and lock with each craft.
 * - Nuggets: copper ingots dropped at the floor, lifted to a lane over a second CrafterRow (one crafter per grid,
 *   900 crafts/h = 8,100 nuggets/h, output lock: it makes more than a grid takes). A hopper route takes each
 *   crafter's nuggets to its grid's nugget hopper, from the west.
 */

import { B, type ComponentBuilder, M, type Vec3, assembly, mirrored, withDefault } from "@redstack/core";
import { CrafterRow, TapLane } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";
import { inputLift, meteredHold } from "./kelp-factory-v2.js";
import { nameTagRecipe, nuggetRecipe } from "./name-tag-experiments.js";

/** The operator's floor: smooth stone unless a palette restyles it */
const SMOOTH_FLOOR = withDefault(M.floor, "smooth_stone");
const SMOOTH_SUPPORT = withDefault(M.support, "smooth_stone");

/** Grid pitch of a CrafterRow with several ingredients */
export const GRID_PITCH = 8;
/** The operating floor: the operator stands on it, the output chests stand on it */
const FLOOR = -6;
/** The paper lane: its taps are at y = 5, over the paper columns */
const PAPER_LANE: Vec3 = [0, 6, -1];
/** The nugget crafters' row (crafters at y = 12, z = 1, two blocks apart); the ingot lane is over its feed hoppers */
const NUGGET_ROW: Vec3 = [0, 12, 1];
/** Lane cells before the first tap */
const LANE_LEAD = 4;
/** Name tags per hour of one grid: clock period 16 */
export const TAGS_PER_GRID = 4_500;

export interface NameTagCells {
  /** The first input chest for paper (its droppers' chests follow along the stream) and for ingots */
  readonly paperChests: readonly Vec3[];
  readonly ingotChests: readonly Vec3[];
  /** The output double chests and the hoppers above them */
  readonly outputs: readonly Vec3[];
  /** Paper barrels and the paper and nugget feed paths, for a test's prefill */
  readonly paperBarrels: readonly Vec3[];
}

/** Rows, lanes, columns and routes: everything but the lifts and the floor. */
function placeCore(f: ComponentBuilder, grids: number) {
  // Saved off: with the clocks running while the blocks were placed, a pulse came before the gate stood, used up
  // the seed, and paper took both slots of the empty grid (name-tag-factory-1, first run). Seed, then switch on.
  f.add(CrafterRow, { recipe: nameTagRecipe, crafters: grids, outputLock: true }).at([0, 0, 0]);
  const nuggets = f.add(CrafterRow, { recipe: nuggetRecipe, crafters: grids, outputLock: true }).at(NUGGET_ROW);
  const outputs: Vec3[] = [];
  const paperBarrels: Vec3[] = [];
  for (let k = 0; k < grids; k++) {
    const X = GRID_PITCH * k;
    // Paper: the tap's column down at x = X+1, then west into a barrel over the grid's paper hopper (X, 0, -1)
    for (let y = 4; y >= 2; y--) f.block(B.hopper().outputTo("down")).at([X + 1, y, -1]);
    f.block(B.hopper().outputTo("west")).at([X + 1, 1, -1]);
    f.block(B.of("minecraft:barrel", { facing: "up" })).at([X, 1, -1]);
    paperBarrels.push([X, 1, -1]);
    // Nuggets: down at x = X-3 beside the lanes, under the paper lane to z = -1 (z = 0 and 1 would touch the
    // drive's line at y = 3 or the blocks it powers), then east into the nugget hopper (X-1, 0, 0)
    f.block(B.hopper().outputTo("north")).at([X - 3, 4, 1]);
    f.block(B.hopper().outputTo("north")).at([X - 3, 4, 0]);
    for (let y = 4; y >= 2; y--) f.block(B.hopper().outputTo("down")).at([X - 3, y, -1]);
    f.block(B.hopper().outputTo("south")).at([X - 3, 1, -1]);
    f.block(B.hopper().outputTo("east")).at([X - 3, 1, 0]);
    f.block(B.hopper().outputTo("down")).at([X - 2, 1, 0]);
    f.block(B.hopper().outputTo("east")).at([X - 2, 0, 0]);
    // The column's top, fed by the route from nugget crafter k
    const top = f.block(B.hopper().outputTo("down")).at([X - 3, 5, 1]);
    f.route(nuggets.port(`out${k}`), top.pos);
    // Output: two hoppers down into a double chest on the floor
    f.block(B.hopper().outputTo("down")).at([X, -3, 0]);
    f.block(B.hopper().outputTo("down")).at([X, -4, 0]);
    f.block(B.of("minecraft:chest", { facing: "south", type: "right", waterlogged: false })).at([X, FLOOR + 1, 0]);
    f.block(B.of("minecraft:chest", { facing: "south", type: "left", waterlogged: false })).at([X + 1, FLOOR + 1, 0]);
    outputs.push([X, FLOOR + 1, 0], [X + 1, FLOOR + 1, 0], [X, -3, 0], [X, -4, 0], [X, -2, 0]);
  }
  // Paper lane: rotated(3) runs its +z along world +x; its tap column lies at the origin's z
  const paperTaps = Array.from({ length: grids }, (_, k) => GRID_PITCH * k + 1);
  const pStart = paperTaps[0]! - LANE_LEAD;
  f.add(TapLane, { length: paperTaps.at(-1)! + 2 - pStart, taps: paperTaps.map((x) => x - pStart), tapFacing: "down", item: "minecraft:paper", perTap: TAGS_PER_GRID * 1.2 })
    .at([pStart, PAPER_LANE[1], PAPER_LANE[2]]).rotated(3);
  // Ingot lane over the nugget crafters' feed hoppers (x = 2k): mirrored, so that its far wall clears the clock's lever
  const ingotTaps = Array.from({ length: grids }, (_, k) => NUGGET_ROW[0] + 2 * k);
  const iStart = ingotTaps[0]! - LANE_LEAD;
  const [, ny, nz] = NUGGET_ROW;
  f.add(mirrored(TapLane), { length: ingotTaps.at(-1)! + 2 - iStart, taps: ingotTaps.map((x) => x - iStart), tapFacing: "down", item: "minecraft:copper_ingot", perTap: 1_000 })
    .at([iStart, ny + 3, nz]).rotated(3);
  return { outputs, paperBarrels, pStart, iStart };
}

export function placeNameTagFactory(f: ComponentBuilder, grids: number): NameTagCells {
  const probe = assembly("probe", (p) => void placeCore(p, grids)).resolve();
  const taken = new Set([...probe.blocks.keys(), ...probe.clear.keys()]);
  const { outputs, paperBarrels, pStart, iStart } = placeCore(f, grids);
  const place = (p: Vec3, block: ReturnType<typeof B.glass>) => {
    if (taken.has(p.join(","))) return;
    taken.add(p.join(","));
    f.block(block).at(p);
  };
  const occupy = (build: (p: ComponentBuilder) => void) => {
    const a = assembly("probe", (p) => void build(p)).resolve();
    for (const k of [...a.blocks.keys(), ...a.clear.keys()]) taken.add(k);
    build(f);
  };
  // Inputs: chests at the floor, metered by droppers into a stream and a lift up to each lane's inlet pocket
  // (non-mirrored lane: pocket 4 north, mirrored: 4 south). Dropped straight onto a lane, an inventory passed the
  // taps into the overflow (name-tag-factory-2-startup). One dropper passes 6,000 items/h.
  const paperDroppers = Math.ceil((1.2 * TAGS_PER_GRID * grids) / 6_000);
  const paperChest = inputLift(f, occupy, place, [pStart - 1, PAPER_LANE[1], PAPER_LANE[2] - 4], "minecraft:paper", "north", FLOOR, paperDroppers);
  const ingotChest = inputLift(f, occupy, place, [iStart - 1, NUGGET_ROW[1] + 3, NUGGET_ROW[2] + 4], "minecraft:copper_ingot", "south", FLOOR, 1);
  const along = (first: Vec3, n: number, dz: number) => Array.from({ length: n }, (_, i): Vec3 => [first[0], first[1], first[2] + dz * i]);
  const paperChests = along(paperChest, paperDroppers, 1);
  const ingotChests = along(ingotChest, 1, -1);
  // Overflow: what the lanes' taps do not take falls into a hopper and goes back down into the input chests
  // (a single chest under the paper lane filled up and the rest fell out, name-tag-factory-4). One hopper chain
  // takes 9,000 items/h. The ingot input's one dropper (6,000/h) never sends more; the paper input's droppers
  // do while the grids stand (output full, no nuggets), so a comparator reads the paper overflow hopper and,
  // while paper overflows, holds the paper droppers.
  const paperHold = meteredHold([pStart - 1, PAPER_LANE[1], PAPER_LANE[2] - 4], "north", FLOOR, paperDroppers);
  for (const i of [...probe.instances.values()].filter((x) => x.id.startsWith("TapLane"))) {
    const [x, y, z] = i.ports.get("overflow")!.absCells[0]!;
    const ingot = i.id.includes("Mirrored");
    place([x, y - 1, z], B.hopper().outputTo("down"));
    f.route([x, y - 2, z], ingot ? ingotChests[0]! : paperChests[0]!);
    if (ingot || paperDroppers * 6_000 <= 9_000) continue;
    // East of the hopper: comparator, repeater (back to full strength), then the wire to the input's hold
    f.block(B.comparator("compare").signalTowards("east")).at([x + 1, y - 1, z]);
    f.block(SMOOTH_SUPPORT).at([x + 1, y - 2, z]);
    f.block(B.repeater(1).signalTowards("east")).at([x + 2, y - 1, z]);
    f.block(SMOOTH_SUPPORT).at([x + 2, y - 2, z]);
    f.accept("possible-crosstalk", [x + 2, y - 1, z], "the repeater starts the wire to the paper input's hold");
    f.wire([x + 3, y - 1, z], paperHold);
  }
  const east = GRID_PITCH * (grids - 1) + 4;
  for (let x = pStart - 9; x <= east; x++) for (let z = -9; z <= 9; z++) place([x, FLOOR, z], f.materialBlock(SMOOTH_FLOOR));
  f.note(`Paper into these chests: ${(TAGS_PER_GRID * grids).toLocaleString("en-US")} per hour. The first fill is ${(FIRST_FILL.paper * grids).toLocaleString("en-US")} (the first grids keep theirs before the next get any, and the row waits for its last grid); keep the chests topped up. Each grid then holds about 3,700 (about 50 minutes).`, paperChest);
  f.note(`Copper ingots into this chest: ${((TAGS_PER_GRID * grids) / 9).toLocaleString("en-US")} per hour (9 nuggets each). First fill ${(FIRST_FILL.ingots * grids).toLocaleString("en-US")}.`, ingotChest);
  f.note("Name tags arrive in these double chests, one per grid (3,456 each, about 45 minutes). A full chest only pauses the factory; nothing is lost.", outputs[0]);
  f.note("Paper or ingots that found every buffer full go back into their input chests.");
  f.note("Before the first start, seed every crafter by hand: name tag crafters one paper bottom left and one copper nugget top middle, nugget crafters one copper ingot top left; disable all other slots. Then switch on the two crafter clocks and the two inputs (their levers are marked). Each row waits until all its feed hoppers are backed up.");
  f.note("Name tag crafters' clock: switch this lever on once, after seeding.", [-4, -1, -7]);
  f.note("Nugget crafters' clock: switch this lever on once, after seeding.", [NUGGET_ROW[0] - 4, NUGGET_ROW[1] + 2, NUGGET_ROW[2] - 1]);
  f.delivers("minecraft:name_tag", TAGS_PER_GRID * grids, "measured", "4,500 per grid: name-tag-factory-2 on Fabric 9,000/h; 1 and 4 grids on Horizon 4,500 and 18,000/h");
  f.needs("minecraft:paper", TAGS_PER_GRID * grids, "game-mechanic", "one per name tag");
  f.needs("minecraft:copper_ingot", (TAGS_PER_GRID * grids) / 9, "game-mechanic", "nine nuggets each, one nugget per name tag");
  return { paperChests, ingotChests, outputs, paperBarrels };
}

export function nameTagFactory(grids = 2) {
  return assembly(`name-tag-factory-${grids}`, (f) => void placeNameTagFactory(f, grids));
}

/** The rows' switches: their levers, saved powered (clock held) */
const levers = (r: ReturnType<ReturnType<typeof assembly>["resolve"]>) =>
  [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);

/**
 * What fills before the last grid runs: the lanes' first taps take everything while they have room. Measured in
 * name-tag-factory-4 (Horizon): per grid 3,712 paper (tap 320, column 1,280, barrel 1,728, feed hopper 320, grid
 * 64) and per nugget crafter 704 ingots (tap 320, feed hopper 320, grid 64). Both rows wait for their last feed.
 */
export const FIRST_FILL = { paper: 3_800, ingots: 750 } as const;

/**
 * The operator's first fill dropped at once, then paper and ingots as an operator would keep dropping them (5 and
 * 10 % more than the grids take); measures the name tags of one game hour after the start-up.
 */
export function nameTagScenario(grids: number, hours = 1): Scenario {
  let cells: NameTagCells | undefined;
  const r = assembly(`name-tag-factory-${grids}-test`, (f) => void (cells = placeNameTagFactory(f, grids))).resolve();
  const c = cells!;
  const perHour = TAGS_PER_GRID * grids;
  return scenario(r, {
    name: `name-tag-factory-${grids}`,
    requires: ["items", "redstone", "block-updates"],
    world: { afkSpot: [(GRID_PITCH * (grids - 1)) / 2, FLOOR + 1, 6] },
    // The lift takes the first fill up in about 13 minutes for four grids; the rows start once the last feed is full
    durationTicks: 24_000 + 72_000 * hours,
    warmupTicks: 24_000,
    sampleEveryTicks: 2_400,
    // The operator fills the input chests and keeps them topped up (the halves of a double chest take turns)
    actions: [
      { type: "wait", ticks: 20 },
      ...levers(r).map((at) => ({ type: "use" as const, at })),
      ...c.paperChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:paper", count: 27 * 64 })),
      ...c.ingotChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:copper_ingot", count: 27 * 64 })),
    ],
    feeds: [
      ...c.paperChests.map((at) => ({ at, item: "minecraft:paper", perHour: (perHour * 1.1) / c.paperChests.length, everyTicks: 1_200, into: "container" as const })),
      ...c.ingotChests.map((at) => ({ at, item: "minecraft:copper_ingot", perHour: (perHour / 9) * 1.1, everyTicks: 1_200, into: "container" as const })),
    ],
    // The output chests (3,456 each) would fill in 46 minutes and pause the row: emptied at every sample
    measure: { containers: c.outputs.filter((_, i) => i % 5 >= 2), collect: c.outputs.filter((_, i) => i % 5 < 2), items: ["minecraft:name_tag"] },
    // About 20 items are always on their way in the lanes and lifts: no "no-ground-items"
    expectations: [{ type: "rate-at-least", item: "minecraft:name_tag", perHour: perHour * 0.95 }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "name-tag-factory-1": () => nameTagScenario(1),
  "name-tag-factory-2": () => nameTagScenario(2),
  "name-tag-factory-4": () => nameTagScenario(4),
  // Nobody empties the output: after about 46 minutes the grids pause; the operator keeps filling the input chests.
  // The paper overflow must hold the droppers instead of backing up and spilling (look at the ground items).
  "name-tag-factory-2-paused": () => {
    const base = nameTagScenario(2, 2);
    const outputs = [...(base.measure.containers ?? []), ...(base.measure.collect ?? [])];
    return {
      ...base,
      name: "name-tag-factory-2-paused",
      measure: { ...base.measure, containers: outputs, collect: [] },
      feeds: base.feeds.map((f) => ({ ...f, perHour: f.perHour * 1.5 })),
      expectations: [],
    };
  },
  // Debugging the start-up: ten minutes, then look at the world
  "name-tag-factory-2-startup": () => ({ ...nameTagScenario(2), name: "name-tag-factory-2-startup", durationTicks: 12_000, warmupTicks: 0, expectations: [] }),
};

export default nameTagFactory(2);
