/**
 * Compact name tag factory (docs/experiments/name-tag-factory.md): paper and copper nuggets in chests, name tags
 * out, all at one wall. The operator crafts the nuggets in the inventory (64 ingots → 576 nuggets per click).
 *
 * One cell per grid, 6 blocks wide, crafter C at (0,0,0) facing down. The operator stands south of it (z = 2, feet
 * at y = -2):
 *
 * - paper chest (0,2,0) over a hopper into C from above; nugget chest (-1,1,0) over a hopper (-1,0,0) into C from
 *   the west; C → barrel (0,-1,0) → hopper (0,-2,0) → output chest (0,-2,1), at the operator's feet. A hopper right
 *   under a crafter would pull its grid empty, hence the barrel.
 * - Fire: the clock line runs along x at z = -5; per cell a branch, repeaters R0 (0,0,-3) and R1 (0,0,-2), and the
 *   block (0,0,-1) that R1 powers, which fires C. A repeater pointing into C itself would power C and lock the two
 *   hoppers beside it with every pulse.
 * - Gate, as in PatternCrafter: a comparator reads each feed hopper; two dust are the threshold (≥ 23 items: the
 *   grid slot is full); a torch makes "not ready". Paper not ready, or the output hopper backed up (≥ 69 items),
 *   locks R0; nuggets not ready locks R1. So the crafter never fires with a slot about to run empty, and never into
 *   a full output.
 */

import { B, type ComponentBuilder, M, type Vec3, add, assembly, component, withDefault } from "@redstack/core";
import { TorchClock } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";
import { nameTagRecipe } from "./name-tag-experiments.js";

/** The operator's floor: smooth stone unless a palette restyles it */
const SMOOTH_FLOOR = withDefault(M.floor, "smooth_stone");

export const CELL_PITCH = 6;
/** Clock period 16: 4,500 name tags/h per cell (the clock's fastest period that the gates were tested with) */
const PERIOD = 16;
export const TAGS_PER_CELL = 72_000 / PERIOD;

export const NameTagCell = component(
  {
    name: "NameTagCell",
    description: "One seeded name tag crafter with paper and nugget chests, an output chest and its own gate. Input: fire (clock branch).",
    status: "draft",
  },
  (c) => {
    const stone = () => M.support;
    const dust = (p: Vec3) => {
      c.block(B.of("minecraft:redstone_wire")).at(p);
      c.block(stone()).at([p[0], p[1] - 1, p[2]]);
    };
    const chestPair = (a: Vec3, b: Vec3) => {
      c.block(B.of("minecraft:chest", { facing: "south", type: "right", waterlogged: false })).at(a);
      c.block(B.of("minecraft:chest", { facing: "south", type: "left", waterlogged: false })).at(b);
    };
    // The crafter, seeded: a nugget top middle (slot 1), paper middle left (slot 3), every other slot disabled
    const seed = [{ slot: 1, id: "minecraft:copper_nugget", count: 1 }, { slot: 3, id: "minecraft:paper", count: 1 }];
    c.block(B.of("minecraft:crafter", { orientation: "down_north" }).withSlots(seed).withData({ disabled_slots: "[I;0,2,4,5,6,7,8]" })).at([0, 0, 0]);
    // Feeds
    c.block(B.hopper().outputTo("down")).at([0, 1, 0]);
    chestPair([0, 2, 0], [1, 2, 0]);
    c.block(B.hopper().outputTo("east")).at([-1, 0, 0]);
    chestPair([-2, 1, 0], [-1, 1, 0]);
    // Output
    c.block(B.of("minecraft:barrel", { facing: "up" })).at([0, -1, 0]);
    c.block(B.hopper().outputTo("south")).at([0, -2, 0]);
    chestPair([0, -2, 1], [1, -2, 1]);
    c.block(stone()).at([0, -3, 1]);
    c.block(stone()).at([1, -3, 1]);
    // Fire path: branch dust, R0, R1, the block beside the crafter
    dust([0, 0, -4]);
    c.block(B.repeater(1).signalTowards("south")).at([0, 0, -3]);
    c.block(stone()).at([0, -1, -3]);
    c.block(B.repeater(1).signalTowards("south")).at([0, 0, -2]);
    c.block(stone()).at([0, -1, -2]);
    c.block(stone()).at([0, 0, -1]);
    // Paper ready: comparator east of the paper hopper, two dust, block K1 (2,0,-1), torch T1 north of it
    c.block(B.comparator("compare").signalTowards("east")).at([1, 1, 0]);
    c.block(stone()).at([1, 0, 0]);
    dust([2, 1, 0]);
    c.block(B.of("minecraft:redstone_wire")).at([2, 1, -1]);
    c.block(stone()).at([2, 0, -1]);
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true })).at([2, 0, -2]);
    // Output backed up: comparator east of the output hopper, a dust stair up to D (2,0,-3), which T1 powers too
    c.block(B.comparator("compare").signalTowards("east")).at([1, -2, 0]);
    c.block(stone()).at([1, -3, 0]);
    dust([2, -2, 0]);
    dust([2, -2, -1]);
    dust([2, -1, -2]);
    dust([2, 0, -3]);
    // D locks R0 from the east
    c.block(B.repeater(1).signalTowards("west")).at([1, 0, -3]);
    c.block(stone()).at([1, -1, -3]);
    // Nuggets ready: comparator west of the nugget hopper, two dust, block K2 (-3,0,-2), torch T2 east of it
    c.block(B.comparator("compare").signalTowards("west")).at([-2, 0, 0]);
    c.block(stone()).at([-2, -1, 0]);
    dust([-3, 0, 0]);
    dust([-3, 0, -1]);
    // Blocks over them: else they join the western neighbour's paper dust one block higher at x = -4
    // (name-tag-compact-2: the second cell stayed "not ready")
    c.block(stone()).at([-3, 1, 0]);
    c.block(stone()).at([-3, 1, -1]);
    c.block(stone()).at([-3, 0, -2]);
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true })).at([-2, 0, -2]);
    // T2 locks R1 from the west
    c.block(B.repeater(1).signalTowards("east")).at([-1, 0, -2]);
    c.block(stone()).at([-1, -1, -2]);
    // What the builder has to do here by hand (a schematic carries the seed and the disabled slots, Litematica
    // does not place them), and what each chest is for
    c.note("Seed this crafter before any chest has items in it: open it, put 1 copper nugget into the top middle slot and 1 paper into the middle left slot, then click the other 7 slots to lock them (they show a red cross). Without the seed it crafts nothing; with an empty unlocked slot paper can land in the nugget's slot.", [0, 0, 0]);
    c.note("Paper goes into this double chest (3,456 = 45 minutes of this crafter).", [0, 2, 0]);
    c.note("Copper nuggets go into this double chest (3,456 = 45 minutes). Craft them in your inventory: 1 copper ingot gives 9.", [-2, 1, 0]);
    c.note("Name tags arrive in this double chest. When it is full this crafter waits; take them out and it goes on by itself.", [0, -2, 1]);
    c.input("fire", [0, 0, -5], { kind: "signal", description: "The clock line under the branch." });
    c.input("paper", [[0, 2, 0], [1, 2, 0]], { item: "minecraft:paper", description: "Paper into this chest." });
    c.input("nuggets", [[-2, 1, 0], [-1, 1, 0]], { item: "minecraft:copper_nugget", description: "Copper nuggets into this chest." });
    c.output("out", [[0, -2, 1], [1, -2, 1]], { item: "minecraft:name_tag", description: "Name tags in this chest." });
  },
);

/** Cells along x, the clock at the west end of the line at z = -5 and a floor for the operator. */
export function placeCompact(f: ComponentBuilder, cells: number) {
  const last = CELL_PITCH * (cells - 1);
  for (let k = 0; k < cells; k++) f.add(NameTagCell).at([CELL_PITCH * k, 0, 0]);
  // Clock: its output repeater at (x0+2, 0, -5) feeds the line from x0+3
  const x0 = -7;
  f.add(TorchClock, { period: PERIOD }).at([x0, 0, -5]);
  for (let x = x0 + 3; x <= last; x++) {
    if (x > x0 + 3 && (x - 3) % CELL_PITCH === 0) {
      f.block(B.repeater(1).signalTowards("east")).at([x, 0, -5]);
    } else f.block(B.of("minecraft:redstone_wire")).at([x, 0, -5]);
    f.block(M.support).at([x, -1, -5]);
  }
  // The operator's floor in front of the cells
  for (let x = x0; x <= last + 2; x++) for (let z = 2; z <= 3; z++) f.block(SMOOTH_FLOOR).at([x, -3, z]);
  const outputs: Vec3[] = [];
  const paper: Vec3[] = [];
  const nuggets: Vec3[] = [];
  for (let k = 0; k < cells; k++) {
    const o: Vec3 = [CELL_PITCH * k, 0, 0];
    // The output double chest's two halves, then its hopper and barrel
    outputs.push(add(o, [0, -2, 1]), add(o, [1, -2, 1]), add(o, [0, -2, 0]), add(o, [0, -1, 0]));
    paper.push(add(o, [0, 2, 0]));
    nuggets.push(add(o, [-2, 1, 0]));
  }
  // Build order, as general notes (the viewer shows them first); the marked blocks carry the details
  const width = last + 10;
  f.note(`Step 1 – Dig: a room of ${width} × 6 × 11 blocks (X × Y × Z, east × up × south). The chests face south; you stand on the floor strip in front of them.`);
  f.note("Step 2 – Build: paste the schematic with Litematica and build it. Litematica places blocks only, not the items and locked slots inside the crafters.");
  f.note(`Step 3 – Seed every crafter (${cells} of them, marked): 1 copper nugget top middle, 1 paper middle left, lock the other 7 slots. Do this while all chests are still empty.`);
  f.note("Step 4 – Switch on the lever at the back left once (marked). Leave it on.");
  f.note(`Step 5 – Fill: paper into the upper chests, copper nuggets into the lower chests. Each crafter starts by itself once both of its hoppers are full and makes ${TAGS_PER_CELL.toLocaleString("en-US")} name tags per hour, using as much paper and as many nuggets.`);
  f.note("Step 6 – Run: take the name tags from the chests at your feet and top up paper and nuggets every 45 minutes or so. A crafter that runs out of paper or nuggets, or whose name tag chest is full, waits and goes on by itself; the others keep running. Do not put anything into the hoppers or barrels.");
  f.note("The clock: switch it on once after seeding every crafter (step 4). Off, nothing is crafted.", [x0, 1, -5]);
  f.delivers("minecraft:name_tag", TAGS_PER_CELL * cells, "measured", "4,500 per cell: name-tag-compact-2 on Fabric 9,000/h, also after a paper shortage");
  f.needs("minecraft:paper", TAGS_PER_CELL * cells, "game-mechanic", "one per name tag");
  f.needs("minecraft:copper_nugget", TAGS_PER_CELL * cells, "game-mechanic", "one per name tag; 1 copper ingot crafts into 9");
  return { outputs, paper, nuggets };
}

export function nameTagCompact(cells = 2) {
  return assembly(`name-tag-compact-${cells}`, (f) => void placeCompact(f, cells));
}

/** Chests filled at the start and kept topped up; the output chests emptied at every sample. */
export function compactScenario(cells: number, hours = 1): Scenario {
  let c: ReturnType<typeof placeCompact> | undefined;
  const r = assembly(`name-tag-compact-${cells}-test`, (f) => void (c = placeCompact(f, cells))).resolve();
  const perHour = TAGS_PER_CELL;
  const levers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  return scenario(r, {
    name: `name-tag-compact-${cells}`,
    requires: ["items", "redstone", "block-updates"],
    world: { afkSpot: [0, -2, 3] },
    durationTicks: 6_000 + 72_000 * hours,
    warmupTicks: 6_000,
    sampleEveryTicks: 2_400,
    actions: [
      ...c!.paper.map((at) => ({ type: "insert" as const, at, item: "minecraft:paper", count: 27 * 64 })),
      ...c!.nuggets.map((at) => ({ type: "insert" as const, at, item: "minecraft:copper_nugget", count: 27 * 64 })),
      { type: "wait", ticks: 20 },
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    feeds: [
      ...c!.paper.map((at) => ({ at, item: "minecraft:paper", perHour: perHour * 1.1, everyTicks: 1_200, into: "container" as const })),
      ...c!.nuggets.map((at) => ({ at, item: "minecraft:copper_nugget", perHour: perHour * 1.1, everyTicks: 1_200, into: "container" as const })),
    ],
    measure: { containers: c!.outputs.filter((_, i) => i % 4 >= 2), collect: c!.outputs.filter((_, i) => i % 4 < 2), items: ["minecraft:name_tag"] },
    expectations: [{ type: "rate-at-least", item: "minecraft:name_tag", perHour: perHour * cells * 0.97 }, { type: "no-ground-items" }],
  });
}

/**
 * A disturbance in cell 0 of two, then the cure; one game hour measured after it. Both cells must be back at full
 * rate: a slot that ran empty and took the wrong item would leave cell 0 dead for good.
 * - `paper` / `nuggets`: cell 0 gets only 300 of the item, runs dry and stands for half an hour, then its chest
 *   is filled again (cell 1 keeps running meanwhile).
 * - `output`: cell 0's output chest starts nearly full and stands full for half an hour, then is emptied.
 */
function disturbed(kind: "paper" | "nuggets" | "output"): Scenario {
  const base = compactScenario(2);
  const item = kind === "paper" ? "minecraft:paper" : "minecraft:copper_nugget";
  const chest = (base.feeds.find((f) => f.item === item)!).at;
  const out0: Vec3 = [0, -2, 1];
  const out1: Vec3 = [1, -2, 1];
  const actions = base.actions.filter((a) => kind === "output" || !(a.type === "insert" && a.item === item && a.at === chest));
  const setup = kind === "output"
    ? [
        { type: "insert" as const, at: out0, item: "minecraft:name_tag", count: 27 * 64 },
        { type: "insert" as const, at: out1, item: "minecraft:name_tag", count: 26 * 64 },
      ]
    : [{ type: "insert" as const, at: chest, item, count: 300 }];
  const cure = kind === "output"
    ? [out0, out1].flatMap((at, i) => [
        { type: "set" as const, at, block: "minecraft:air" },
        { type: "set" as const, at, block: `minecraft:chest[facing=south,type=${i === 0 ? "right" : "left"}]` },
      ])
    : [{ type: "insert" as const, at: chest, item, count: 27 * 64 }];
  return {
    ...base,
    name: `name-tag-compact-2-${kind}`,
    actions: [...actions, ...setup, { type: "wait", ticks: 36_000 }, ...cure],
    // The feeds only start with the measured hour, after the shortage
  };
}

export const scenarios: Record<string, () => Scenario> = {
  "name-tag-compact-1": () => compactScenario(1),
  "name-tag-compact-2": () => compactScenario(2),
  "name-tag-compact-2-paper": () => disturbed("paper"),
  "name-tag-compact-2-nuggets": () => disturbed("nuggets"),
  "name-tag-compact-2-output": () => disturbed("output"),
};

export default nameTagCompact(2);
