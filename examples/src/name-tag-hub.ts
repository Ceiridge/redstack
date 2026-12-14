/**
 * Name tag factory with one operating area (docs/experiments/name-tag-factory.md): paper and copper nuggets go into
 * chests at the floor of the hub, name tags come out into double chests there. Cells line up eastwards, 8 apart
 * (one section of the water streams), so one more cell is the same 8-block slice again.
 *
 * Per cell (crafter C at (0,0,0) facing down), the core of NameTagCell: paper hopper over C, nugget hopper west of
 * C, barrel and hopper under C, the gate behind (z < 0) that locks the cell's two fire repeaters while paper or
 * nuggets are not ready. New here:
 * - paper comes from a tap of the paper stream (y = 3, z = 0) straight into the paper hopper; nuggets from a tap of
 *   the nugget stream (y = 3, z = 3) down a short hopper chain into the nugget hopper from the south;
 * - the name tags go from the hopper under C along a chain into a dropper at (1,-2,-5). The clock line's block above
 *   it fires it with every pulse: one name tag out per craft, into the output stream (y = -4, z = -5) that flows west
 *   to the hub.
 *
 * Hub (west of the cells, floor at y = -7): the output stream ends over double chests; paper and nuggets are metered
 * from chests by droppers into two bubble lifts that drop them into the streams' first cells.
 *
 * Nothing overflows: both supply streams end at a wall after the last cell's tap, which takes what reaches it. A
 * comparator reads that last tap: once it backs up (every tap before it is full), a line along the cells holds the
 * metering droppers in the hub. The last (westernmost) output tap does the same for the cells' clock when the
 * output chests are full.
 */

import { B, type ComponentBuilder, M, type Vec3, assembly, component, groupCells, hopperItemsPerHour, operatorArea, withDefault } from "@redstack/core";
import { FlatStream, TorchClock, crafterSetup, farm, inputLift, meteredHold, torchClockPeriod } from "@redstack/stdlib";
import { type Scenario, commission, scenario } from "@redstack/testing";

/** The operator's floor: smooth stone unless a palette restyles it */
const SMOOTH_FLOOR = withDefault(M.floor, "smooth_stone");

export const PITCH = 8;
const PERIOD = 16;
export const TAGS_PER_CELL = 72_000 / PERIOD;
/** Operating floor (blocks); the operator stands at y = FLOOR + 1 */
const FLOOR = -7;
/** The supply streams start here (their first cell, the lifts' drop) */
const XS = -4;
/** The cells' clock: its output feeds the clock line from x = CLOCK_X + 3 */
const CLOCK_X = -8;
/** Output stream: its last taps put the name tags into double chests at the floor */
const OUTPUT_CHESTS = 4;
/** Where the player stands: on the operating floor, away from every loose item */
const AFK: Vec3 = [1, FLOOR + 1, 1];

const stone = () => M.support;

export const HubCell = component(
  {
    name: "HubCell",
    description: "A seeded name tag crafter fed from two supply streams above, with its own gate and a dropper into the output stream below.",
    status: "draft",
  },
  (c) => {
    const dust = (p: Vec3) => {
      c.block(B.of("minecraft:redstone_wire")).at(p);
      c.block(stone()).at([p[0], p[1] - 1, p[2]]);
    };
    const seed = [{ slot: 1, id: "minecraft:copper_nugget", count: 1 }, { slot: 3, id: "minecraft:paper", count: 1 }];
    const locked = [0, 2, 4, 5, 6, 7, 8];
    c.block(B.of("minecraft:crafter", { orientation: "down_north" }).withSlots(seed).withData({ disabled_slots: `[I;${locked.join(",")}]` })).at([0, 0, 0]);
    c.note(crafterSetup(seed, locked, "Do it before paper or nuggets arrive: an empty unlocked slot can take paper into the nugget's place."), [0, 0, 0]);
    // Feeds: the paper stream's tap at (0,2,0) drops into this hopper; the nugget stream's tap at (-1,2,3) into the chain
    c.block(B.hopper().outputTo("down")).at([0, 1, 0]);
    c.block(B.hopper().outputTo("east")).at([-1, 0, 0]);
    c.block(B.hopper().outputTo("down")).at([-1, 1, 3]);
    c.block(B.hopper().outputTo("north")).at([-1, 0, 3]);
    c.block(B.hopper().outputTo("north")).at([-1, 0, 2]);
    c.block(B.hopper().outputTo("north")).at([-1, 0, 1]);
    // Output: barrel, hopper, chain to the dropper under the clock line's block at (1,-1,-5)
    c.block(B.of("minecraft:barrel", { facing: "up" })).at([0, -1, 0]);
    for (const [p, d] of [[[0, -2, 0], "north"], [[0, -2, -1], "north"], [[0, -2, -2], "north"], [[0, -2, -3], "east"], [[1, -2, -3], "north"], [[1, -2, -4], "north"]] as const) {
      c.block(B.hopper().outputTo(d)).at(p as Vec3);
    }
    c.block(B.of("minecraft:dropper", { facing: "down", triggered: false })).at([1, -2, -5]);
    // Fire path: branch from the clock line, R0, R1, the block beside the crafter
    dust([0, 0, -4]);
    c.block(B.repeater(1).signalTowards("south")).at([0, 0, -3]);
    c.block(stone()).at([0, -1, -3]);
    c.block(B.repeater(1).signalTowards("south")).at([0, 0, -2]);
    c.block(stone()).at([0, -1, -2]);
    c.block(stone()).at([0, 0, -1]);
    // Paper ready (≥ 23 in its hopper): comparator, two dust, block K1, torch T1 north of it → D → locks R0
    c.block(B.comparator("compare").signalTowards("east")).at([1, 1, 0]);
    c.block(stone()).at([1, 0, 0]);
    dust([2, 1, 0]);
    c.block(B.of("minecraft:redstone_wire")).at([2, 1, -1]);
    c.block(stone()).at([2, 0, -1]);
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true })).at([2, 0, -2]);
    dust([2, 0, -3]);
    c.block(B.repeater(1).signalTowards("west")).at([1, 0, -3]);
    c.block(stone()).at([1, -1, -3]);
    // Nuggets ready: comparator, two dust, block K2, torch T2 east of it → locks R1
    c.block(B.comparator("compare").signalTowards("west")).at([-2, 0, 0]);
    c.block(stone()).at([-2, -1, 0]);
    dust([-3, 0, 0]);
    dust([-3, 0, -1]);
    c.block(stone()).at([-3, 1, 0]);
    c.block(stone()).at([-3, 1, -1]);
    c.block(stone()).at([-3, 0, -2]);
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true })).at([-2, 0, -2]);
    c.block(B.repeater(1).signalTowards("east")).at([-1, 0, -2]);
    c.block(stone()).at([-1, -1, -2]);
    c.input("fire", [0, 0, -5], { kind: "signal", description: "The clock line under the branch." });
    c.input("paper", [0, 1, 0], { item: "minecraft:paper" });
    c.input("nugget", [-1, 1, 3], { item: "minecraft:copper_nugget" });
    c.output("tags", [1, -3, -5], { item: "minecraft:name_tag" });
    c.contract({ startup: "Seed both slots before supplying the feeds.", full: "unknown", mechanisms: ["crafter"],
      endpoints: { paper: { role: "buffer" }, nugget: { role: "buffer" }, tags: { role: "pickup", item: "minecraft:name_tag" } } });
    c.crafts([{ from: "paper", item: "minecraft:paper", perCraft: 1 }, { from: "nugget", item: "minecraft:copper_nugget", perCraft: 1 }],
      "tags", { output: "minecraft:name_tag", maxCraftsPerHour: 72_000 / PERIOD }, "game-mechanic", "One tag per pulse.");
  },
);

function placeCore(f: ComponentBuilder, cells: number) {
  const last = PITCH * (cells - 1);
  const row = f.row(HubCell, cells, [PITCH, 0, 0]);
  row[0]!.at([0, 0, 0]);
  // The cells' clock and its line at z = -5, a repeater every 8 between the cells
  f.add(TorchClock, { period: PERIOD }).at([CLOCK_X, 0, -5]);
  for (let x = CLOCK_X + 3; x <= last + 1; x++) {
    if ((x - 4) % PITCH === 0) f.block(B.repeater(1).signalTowards("east")).at([x, 0, -5]);
    else f.block(B.of("minecraft:redstone_wire")).at([x, 0, -5]);
    f.block(stone()).at([x, -1, -5]);
  }
  // Supply streams over the cells, closed after the last tap; rotated(3) runs their +z along world +x
  const paperTaps = Array.from({ length: cells }, (_, k) => PITCH * k - XS);
  const paper = f.add(FlatStream, { length: paperTaps.at(-1)! + 1, roof: true, roofFrom: 2, end: true, taps: paperTaps, item: "minecraft:paper" }).at([XS, 3, 0]).rotated(3);
  const nuggetTaps = Array.from({ length: cells }, (_, k) => PITCH * k - 1 - XS);
  const nuggets = f.add(FlatStream, { length: nuggetTaps.at(-1)! + 1, roof: true, roofFrom: 2, end: true, taps: nuggetTaps, item: "minecraft:copper_nugget" }).at([XS, 3, 3]).rotated(3);
  // Output stream from just east of the last dropper west to the hub; rotated(1) runs its +z along world -x
  const east = last + 3;
  // The output chests stand under cell 0, at the floor of the operating area
  const outEnd = -1;
  const length = east - outEnd + 1;
  const outputTaps: number[] = [];
  for (let z = length - 1; outputTaps.length < OUTPUT_CHESTS; z--) if (z % 8 !== 7) outputTaps.push(z);
  const tags = f.add(FlatStream, { length, roof: false, end: true, taps: outputTaps, open: row.map((_, k) => east - PITCH * k - 1), item: "minecraft:name_tag" })
    .at([east, -4, -5]).rotated(1).group("tagDrops", "drop");
  row.forEach((cell, i) => {
    f.connect(paper.port(`tap${i}`), cell.port("paper"));
    f.connect(nuggets.port(`tap${i}`), cell.port("nugget"));
    f.connect(cell.port("tags"), tags.port("drop"));
  });
  return { last, chestXs: outputTaps.map((z) => east - z), paper, nuggets, tags };
}

/** Droppers per input in the hub: 4 × 6,000/h, enough for five cells with 7 % to spare; the hold stops them */
const DROPPERS = 4;

export function placeNameTagHub(f: ComponentBuilder, cells: number) {
  const { last, chestXs, paper, nuggets, tags } = placeCore(f, cells);
  const { place, occupy, floor } = operatorArea(f);
  const dust = (p: Vec3) => {
    f.block(B.of("minecraft:redstone_wire")).at(p);
    f.block(stone()).at([p[0], p[1] - 1, p[2]]);
  };
  const diode = (p: Vec3, towards: "north" | "south" | "east" | "west") => {
    f.block(B.repeater(1).signalTowards(towards)).at(p);
    f.block(stone()).at([p[0], p[1] - 1, p[2]]);
  };
  // Inputs: metered chests at the floor, lifts up to the streams' first cells
  const paperPocket: Vec3 = [XS, 3, 0];
  const nuggetPocket: Vec3 = [XS, 3, 3];
  const perHour = TAGS_PER_CELL * cells;
  const capacity = Math.min(perHour, DROPPERS * Math.min(hopperItemsPerHour(f.env), 72_000 / torchClockPeriod(12)));
  const paperChest = inputLift(f, occupy, place, paperPocket, "minecraft:paper", "north", FLOOR, DROPPERS, { to: paper.port("in"), perHour });
  const nuggetChest = inputLift(f, occupy, place, nuggetPocket, "minecraft:copper_nugget", "south", FLOOR, DROPPERS, { to: nuggets.port("in"), perHour });
  const paperClock = meteredHold(paperPocket, "north", FLOOR, DROPPERS);
  const nuggetClock = meteredHold(nuggetPocket, "south", FLOOR, DROPPERS);

  // Paper hold. The last paper tap is (last, 2, 0): comparator north of it, two dust (≥ 23 items), a repeater east,
  // a dust stair down along -z east of the cells to y = -4, a line west at z = -10 (a repeater at x ≡ 2 mod 8),
  // south at x = -14, and a repeater east into the paper input's clock block.
  f.block(B.comparator("compare").signalTowards("north")).at([last, 2, -1]);
  f.block(stone()).at([last, 1, -1]);
  f.accept("possible-crosstalk", [last, 2, -1], "the comparator reads the last paper tap");
  dust([last, 2, -2]);
  dust([last, 2, -3]);
  diode([last + 1, 2, -3], "east");
  dust([last + 2, 2, -3]);
  dust([last + 3, 2, -3]);
  for (let i = 1; i <= 6; i++) dust([last + 3, 2 - i, -3 - i]);
  dust([last + 3, -4, -10]);
  for (let x = last + 2; x >= -14; x--) {
    if (x !== -14 && (((x - 2) % 8) + 8) % 8 === 0) diode([x, -4, -10], "west");
    else dust([x, -4, -10]);
  }
  for (let z = -9; z <= paperClock[2]; z++) dust([-14, -4, z]);
  diode([paperClock[0] - 1, -4, paperClock[2]], "east");

  // Nugget hold. The last nugget tap is (last-1, 2, 3): comparator south of it, two dust, a repeater south, a dust
  // stair down along +x east of the cells to y = -4, then a line west at the height and z of the nugget input's clock
  // block (a repeater at x ≡ 6 mod 8) that ends in a repeater west into it.
  f.block(B.comparator("compare").signalTowards("south")).at([last - 1, 2, 4]);
  f.block(stone()).at([last - 1, 1, 4]);
  f.accept("possible-crosstalk", [last - 1, 2, 4], "the comparator reads the last nugget tap");
  dust([last - 1, 2, 5]);
  dust([last - 1, 2, 6]);
  diode([last - 1, 2, 7], "south");
  // A repeater only powers what is level in front of it: one dust at its height, then the stair down
  dust([last - 1, 2, 8]);
  for (let i = 1; i <= 6; i++) dust([last - 1 + i, 2 - i, 8]);
  const nz = nuggetClock[2];
  for (let z = 8 + 1; z <= nz; z++) dust([last + 5, -4, z]);
  for (let x = last + 4; x >= nuggetClock[0] + 2; x--) {
    if ((((x - 6) % 8) + 8) % 8 === 0) diode([x, -4, nz], "west");
    else dust([x, -4, nz]);
  }
  diode([nuggetClock[0] + 1, -4, nz], "west");

  // Output hold. The westernmost output tap (x = -1) fills last, once the chests east of it are full. Comparator
  // west of it and three dust (≥ 92 items: its chest is full) power the block (-6,-4,-3); a torch tower inverts
  // twice up to the block (-6,0,-3), and a repeater from it locks the cells' clock from the south.
  const westTap = Math.min(...chestXs);
  f.block(B.comparator("compare").signalTowards("west")).at([westTap - 1, -5, -5]);
  f.block(stone()).at([westTap - 1, -6, -5]);
  f.accept("possible-crosstalk", [westTap - 1, -5, -5], "the comparator reads the westernmost output tap");
  // The last dust must come from the east to point west into the block (from the north it pointed past it)
  dust([westTap - 2, -5, -5]);
  dust([westTap - 2, -5, -4]);
  dust([westTap - 2, -5, -3]);
  dust([westTap - 3, -4, -3]);
  dust([westTap - 4, -4, -3]);
  f.block(stone()).at([-6, -4, -3]);
  f.block(B.of("minecraft:redstone_torch", { lit: true })).at([-6, -3, -3]);
  f.block(stone()).at([-6, -2, -3]);
  f.block(B.of("minecraft:redstone_torch", { lit: false })).at([-6, -1, -3]);
  f.block(stone()).at([-6, 0, -3]);
  diode([-6, 0, -4], "north");

  // Output double chests under the taps (halves along z)
  const outputs: Vec3[] = [];
  for (const x of chestXs) {
    place([x, FLOOR + 1, -5], B.of("minecraft:chest", { facing: "east", type: "left", waterlogged: false }));
    place([x, FLOOR + 1, -4], B.of("minecraft:chest", { facing: "east", type: "right", waterlogged: false }));
    outputs.push([x, FLOOR + 1, -5], [x, FLOOR + 1, -4]);
  }
  // Floor of the operating area
  floor([-13, FLOOR, -5], [3, 8], SMOOTH_FLOOR);

  f.note("Step 1 – Dig the room (see Size) and paste the schematic with Litematica. It places blocks only: the items and locked slots inside the crafters (step 2) are by hand.");
  f.note(`Step 2 – Seed all ${cells} crafters (marked): 1 copper nugget top middle, 1 paper middle left, lock the other 7 slots. Do it before any paper or nuggets go in.`);
  f.note("Step 3 – Switch on the three levers (marked): the crafters' clock and the clocks of the two inputs. Leave them on.");
  f.note(`Step 4 – Fill the paper chests with paper and the nugget chests with copper nuggets (craft them in your inventory: 1 copper ingot gives 9). The first fill is about ${(700 * cells).toLocaleString("en-US")} paper and ${(2_000 * cells).toLocaleString("en-US")} nuggets (each crafter keeps 704 paper and 1,984 nuggets in its tap, hoppers and slot, and the next one gets some only once it is full); then ${TAGS_PER_CELL.toLocaleString("en-US")} per crafter and hour.`);
  f.note("While it runs, keep at least two blocks away from the foot of the two lifts and from the streams under the input chests: a player picks up loose items through the walls, so paper and nuggets on their way would land in your inventory.");
  f.note(`Step 5 – Take the name tags from the double chests: up to ${capacity.toLocaleString("en-US")} per hour. Full output chests pause the crafters. The inputs pause when the buffers fill.`);
  f.note("Paper goes into these chests.", paperChest);
  f.receive("delivered", outputs, chestXs.map((_, i) => tags.port(`tap${i}`)), outputs.length * 27 * 64);
  f.contract({ startup: "Seed the crafters before enabling the three clocks.", full: "hold", mechanisms: ["crafter"],
    endpoints: { delivered: { role: "delivery", item: "minecraft:name_tag", slots: 27 } } });
  f.note("Copper nuggets go into these chests.", nuggetChest);
  f.note("Name tags arrive in these double chests, the eastern ones first.", outputs.at(-2)!);
  for (let n = 0; n < outputs.length; n += 2) f.label(outputs.slice(n, n + 2), "minecraft:name_tag");
  f.note("The crafters' clock: switch it on once after seeding (step 3).", [CLOCK_X, 1, -5]);
  f.note("Stand here while it runs (AFK): no loose items within reach.", AFK);
  // Where people look: the player's spot, the name tag chests and the crafters' lever (the input chests mark
  // themselves: MeteredInput)
  f.viewpoint(AFK, "player");
  f.viewpoint(outputs.at(-2)!, "operator");
  f.viewpoint([CLOCK_X, 1, -5], "operator");
  f.delivers("minecraft:name_tag", capacity, "game-mechanic", "Limited by the metering clocks and the crafter period. Two cells measured 8,999/h on Fabric.");
  f.needs("minecraft:paper", capacity, "game-mechanic", "one per name tag");
  f.needs("minecraft:copper_nugget", capacity, "game-mechanic", "one per name tag; 1 copper ingot crafts into 9");
}

export function nameTagHub(cells = 2) {
  return assembly(`name-tag-hub-${cells}`, (f) => void placeNameTagHub(f, cells));
}

/** A cold bank fills the taps before it can feed all crafters at once. */
export function planTags(target = 9000, serviceHours = 0.25) {
  const item = "minecraft:name_tag";
  return farm("name-tag-hub", {
    production: { [item]: target }, hours: 1, serviceHours, packing: "loose", operator: "walk",
    machine: function* (_, env) {
      const limit = DROPPERS * Math.min(hopperItemsPerHour(env), 72_000 / torchClockPeriod(12));
      for (let cells = 1; cells <= Math.ceil(limit / TAGS_PER_CELL); cells++) {
        const perHour = Math.min(limit, cells * TAGS_PER_CELL);
        yield {
          name: `${cells}-cells`, packing: "loose", outputSlots: { [item]: 8 * 27 },
          products: [{ item, name: "tags", perHour }],
          inputs: [
            { item: "minecraft:paper", perHour, slots: DROPPERS * 27, reserve: 704 * cells },
            { item: "minecraft:copper_nugget", perHour, slots: DROPPERS * 27, reserve: 1984 * cells },
          ],
          build: f => placeNameTagHub(f, cells),
        };
      }
    },
  });
}

export function tagTrials(cells: number, hours = 1) {
  const perHour = TAGS_PER_CELL * cells;
  const a = nameTagHub(cells).resolve();
  const item = "minecraft:name_tag";
  return commission(a, {
    probes: {
      water: () => scenario(a, {
        name: `${a.name}-water`, world: { afkSpot: AFK },
        durationTicks: 400 + cells * 200, sampleEveryTicks: 200,
        actions: [{ type: "wait", ticks: 160 }, ...groupCells(a, "tagDrops").map(at => ({ type: "drop" as const, item, at, count: 16 }))],
        measure: { containers: groupCells(a, "delivered"), items: [item] },
        expectations: [{ type: "stock-range", item, min: 16 * cells, max: 16 * cells, at: "end" }, { type: "no-ground-items" }],
      }),
    },
    // Away from every loose item: at (-6,-6,-1), beside the paper lift's foot, the fake player picked up all the paper
    // (name-tag-hub-2 on Fabric: 0/h)
    world: { afkSpot: AFK },
    durationTicks: 24_000 + 72_000 * hours,
    warmupTicks: 24_000,
    sampleEveryTicks: 2_400,
    startupTicks: 20, feedEveryTicks: 1200, collect: true,
    replenish: { "minecraft:paper": perHour * 1.2, "minecraft:copper_nugget": perHour * 1.2 },
    minimum: { "minecraft:name_tag": Math.min(perHour, 24_000) * 0.97 },
  });
}

export function hubScenario(cells: number, hours = 1): Scenario {
  return tagTrials(cells, hours).suite.production!();
}

export const scenarios: Record<string, () => Scenario> = {
  "name-tag-hub-1": () => hubScenario(1),
  "name-tag-hub-2": () => hubScenario(2),
  "name-tag-hub-2-water": () => tagTrials(2).suite.water!(),
  "name-tag-hub-4": () => hubScenario(4),
  // Nobody empties the output for two hours while the inputs stay topped up: the crafters must pause, the inputs
  // must hold, and nothing may pile up at the streams' ends (only items on their way may be loose)
  "name-tag-hub-2-paused": () => ({ ...tagTrials(2, 2).suite.full!(), name: "name-tag-hub-2-paused" }),
};

export default nameTagHub(2);
