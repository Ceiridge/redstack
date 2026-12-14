/**
 * Kelp factory, version 2: a row of bone-mealed kelp stems with a `SmokerStack` right behind its kelp
 * exit. The stem row's stream drops the kelp straight into the stack's inlet pocket; the stack's four
 * block columns leave at its bottom.
 */

import { B, type ComponentBuilder, M, type Vec3, add, assembly, component, groupCells, steps, withDefault } from "@redstack/core";
import { KelpStemRow, SmokerStack, atPorts, boxStream, emptyBoxLane, overflowChest, packingLine, supplyLanes } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

/** The operator's floor: smooth stone unless a palette restyles it */
const SMOOTH_FLOOR = withDefault(M.floor, "smooth_stone");

/** Where the parts of one module sit, in module coordinates. */
export interface ModuleCells {
  /** Bone blocks dropped here reach the two presses (one cell per press) */
  readonly bone: readonly Vec3[];
  /** Charcoal dropped here reaches the stack's two fuel lines */
  readonly fuel: readonly Vec3[];
  /** The stack's four block outlets */
  readonly out: readonly Vec3[];
  /** The chest that collects the kelp the stack could not take */
  readonly overflow: Vec3;
}

/** The stack's y: its inlet pocket sits right under the stem row's kelp exit. */
export function placeModuleV2(f: ComponentBuilder, stems = 7, layers = 6, cells = 12): ModuleCells {
  const row = atPorts(f.add(KelpStemRow, { stems }), [0, 0, 0]);
  const [ex, ey, ez] = row.port("kelp").at;
  // The pocket far cell (local 4,2,-1) is the exit cell under the stem row's gate
  const origin: Vec3 = [ex - 4, ey - 2, ez + 1];
  // The stem row's west dosing lane ends at (-2,3,8), where the stack's north column would pass
  const stack = atPorts(f.add(SmokerStack, { layers, cells, northGaps: [3 - origin[1]], merge: true }), origin);
  f.connect(row.port("kelp"), stack.port("in"));
  f.expose("west", row.port("blocksWest"));
  f.expose("east", row.port("blocksEast"));
  f.expose("fuel", stack.port("fuel"));
  f.expose("south", stack.port("outEnd"));
  if (layers > 1) f.expose("north", stack.port("outHead"));
  // Kelp the stack cannot take: a hopper right under the bottom layer's drop, into a chest
  const overflow = overflowChest(f, stack.port("overflow"));
  f.note("Surplus kelp collects in this chest.", overflow);
  f.label(overflow, "minecraft:kelp");
  // The stem row's exit gate is open to the south and east; kelp flung through it would land on the pocket's walls
  for (const p of [[ex, ey + 1, ez + 1], [ex + 1, ey + 1, ez]] as const) f.block(M.wall).at(p);
  return {
    bone: ["blocksWest", "blocksEast"].map(name => add(row.port(name).at, steps("up"))),
    fuel: [stack.port("fuel").at, stack.port("fuel", 1).at],
    out: (layers > 1 ? ["outEnd", "outHead"] : ["outEnd"]).map(name => stack.port(name).at),
    overflow,
  };
}

/**
 * Test fixture: a tower of chests under an outlet cell, each emptied into the next by a hopper, so a
 * long run never fills it. Returns the counted cells.
 */
function chestTower(f: ComponentBuilder, [x, y, z]: Vec3, chests = 8): Vec3[] {
  const cells: Vec3[] = [];
  for (let k = 0; k < chests; k++) {
    f.block(B.hopper().outputTo("down")).at([x, y - 2 * k, z]);
    f.block(B.chest()).at([x, y - 1 - 2 * k, z]);
    cells.push([x, y - 2 * k, z], [x, y - 1 - 2 * k, z]);
  }
  return cells;
}

export const KelpModuleV2 = component({ name: "KelpModuleV2", status: "draft", params: { stems: 7, layers: 6, cells: 12 } }, (c, { stems, layers, cells }) => {
  placeModuleV2(c, stems, layers, cells);
});

export default assembly("kelp-module-v2", (f) => void f.add(KelpModuleV2).at([0, 0, 0]));

/**
 * One module for three game hours, inputs dropped where the hub's lanes will drop them: bone blocks onto
 * the press hoppers, charcoal onto the stack's fuel hoppers. The branch hoppers start with five stacks of
 * charcoal (the state they settle in), so the test measures the running module, not the first fill.
 */
export function moduleV2Scenario(bonePerHour = 13_000, charcoalPerHour = 14_000, fast = false): Scenario {
  let cells: ModuleCells | undefined;
  const counted: Vec3[] = [];
  const r = assembly("kelp-module-v2-test", (f) => {
    const m = placeModuleV2(f);
    cells = m;
    for (const p of m.out) counted.push(...chestTower(f, p));
  }).resolve();
  const m = cells!;
  const blocks = [...r.blocks.values()];
  const levers = blocks.filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.includes("SmokerStackLayer") && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west")).map((b) => b.pos);
  // Fast variant: the input hoppers start full too (the upper layers' state in a running module)
  const inputs = fast ? groupCells(r, "smokerInputs") : [];
  return scenario(r, {
    name: fast ? "kelp-module-v2-fast" : "kelp-module-v2",
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [10, 3, 8] },
    durationTicks: fast ? 72_000 : 216_000, warmupTicks: fast ? 36_000 : 162_000, sampleEveryTicks: 6_000,
    actions: [
      ...branches.map((at) => ({ type: "insert" as const, at, item: "minecraft:charcoal", count: 320 })),
      ...inputs.map((at) => ({ type: "insert" as const, at, item: "minecraft:kelp", count: 320 })),
      { type: "wait", ticks: 40 },
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    feeds: [
      ...m.bone.map((at) => ({ at, item: "minecraft:bone_block", perHour: bonePerHour / 2, everyTicks: 1_000 })),
      ...m.fuel.map((at) => ({ at, item: "minecraft:charcoal", perHour: charcoalPerHour / 2, everyTicks: 200 })),
    ],
    measure: { containers: [...counted, m.overflow], items: ["minecraft:dried_kelp_block", "minecraft:kelp"] },
    expectations: [{ type: "rate-at-least", item: "minecraft:dried_kelp_block", perHour: 10_000 }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "kelp-module-v2": () => moduleV2Scenario(),
  "kelp-module-v2-fast": () => moduleV2Scenario(13_000, 14_000, true),
  "kelp-module-v2-short": () => ({ ...moduleV2Scenario(), name: "kelp-module-v2-short", durationTicks: 12_000, warmupTicks: 0,
    expectations: [{ type: "stock-range", item: "minecraft:dried_kelp_block", min: 1, max: 1920, at: "end" }] }),
};

/** Cells of the operating area: where the operator drops inputs and where the full boxes arrive. */
export interface FactoryCells {
  readonly boneDrop: Vec3;
  readonly charcoalDrop: Vec3;
  readonly boxDrop: Vec3;
  /** The chests the full boxes arrive in, bottom first (each a double chest: both halves) */
  readonly boxes: readonly Vec3[];
  /** Lane overflow chests */
  readonly overflow: readonly Vec3[];
}

let probe: ModuleCells | undefined;
/** The cells of one module placed at the origin. */
export function moduleCells(): ModuleCells {
  if (!probe) assembly("probe", (f) => void (probe = placeModuleV2(f))).resolve();
  return probe!;
}

/**
 * Module spacing. At 15 the east press lock's dust of one module lay beside the west one's of the next and
 * the two joined (`possible-crosstalk`): each lock also locked the neighbour's press.
 */
export const PITCH = 16;
/**
 * Where each module's shulker loader stands (its box's y and z). Under the stem row, where the module has room:
 * there the box lane, the loader and the output stream need no rows below the stack. y = -8 is as high as the
 * stack's outlets (hoppers do not move items up). Under the stack (y -13,
 * z 16) they took eleven rows.
 */
const LOADER_Y = -8;
const LOADER_Z = 4;
/** The operating area's floor (the full-box stream runs two rows above it, the chests stand on it) */
const FLOOR = LOADER_Y - 5;
/** The output stream ends at this x; its last cells put the boxes into double chests */
const OUTPUT_END = -9;
const PRODUCT = "minecraft:dried_kelp_block";
// At full input, 144 smokers dry 720 kelp each per hour. Nine dried kelp make one block.
const MODULE_CAPACITY = 144 * 720 / 9;
const SERVICE_HOURS = 5;
/** Lane cells before the first tap (with 2 or 3 the box lift's roof met the bottom stack layer's crafter clock) */
const LANE_LEAD = 4;

/**
 * `modules` modules side by side along +x, `pitch` apart, run from one operating area at the floor, at the west end
 * and under the first module: nothing lies above the modules.
 *
 * - Inputs: bone blocks, charcoal and empty shulker boxes are each dropped onto a short stream that carries them into
 *   a bubble lift (`inputLift`); the lift lets them fall into the inlet pocket of their supply lane: the bone lane in
 *   front of the presses (hopper chains to each press), the charcoal lane over the stacks' fuel hoppers, the box lane
 *   over the loaders.
 * - Products: each stack's two block outlets are routed into its loader; full boxes fall into a stream under the
 *   loaders that runs west and puts them into four double chests on the floor, the easternmost first.
 */
export function placeFactoryV2(f: ComponentBuilder, modules: number, pitch = PITCH): FactoryCells {
  if (!Number.isSafeInteger(modules) || modules < 1) throw new Error("Specify a positive whole number of modules.");
  const units = Array.from({ length: modules }, (_, i) => atPorts(f.add(KelpModuleV2), [i * pitch, 0, 0]));
  const lines = units.map(unit => packingLine(f, {
    at: [unit.port("south").at[0], LOADER_Y, LOADER_Z], item: PRODUCT, hours: SERVICE_HOURS, delivery: "stream",
    feeds: ["south", "north"].map(name => ({ from: unit.port(name), perHour: MODULE_CAPACITY / 2 })),
  }));
  // Keep the west end fixed as the factory grows to six modules.
  const boxes = boxStream(f, lines, { endX: OUTPUT_END, minimumSlots: 6 * lines[0]!.plan.boxes });
  f.note(`Full shulker boxes arrive in these ${boxes.length / 2} double chests, the easternmost first (the stream comes from the east).`, boxes[0]);
  const presses = units.flatMap(unit => [unit.port("west"), unit.port("east")]);
  for (const { at: [x] } of presses) {
    f.accept("possible-crosstalk", [x, 7, -3], "the cut clock's lever below is saved off and stays off while the farm runs; switched on, it only holds the bone chain, which stops with the cut anyway");
  }
  const { drops: { boneDrop, charcoalDrop, boxDrop }, overflow, start, floor } = supplyLanes(f, {
    boneDrop: { item: "minecraft:bone_block", perHour: 13_223 * modules, entry: "south", targets: presses,
      shelf: { y: 7, z: -6, group: "pressFeed" } },
    charcoalDrop: { item: "minecraft:charcoal", perHour: 12_960 * modules, entry: "south", mirror: true,
      targets: units.flatMap(unit => [unit.port("fuel", 2), unit.port("fuel", 3)]) },
    boxDrop: emptyBoxLane(lines, "north"),
  }, { floor: FLOOR, lead: LANE_LEAD });
  floor([start - 4, FLOOR, -11], [OUTPUT_END + 8, 19], SMOOTH_FLOOR);
  f.note(`Drop bone blocks here: about 13,000 per module and hour. The hopper chains to the presses hold ${(8_192 * modules).toLocaleString("en-US")} before the last press gets any.`, boneDrop);
  f.note(`Drop charcoal here: about 13,000 per module and hour. The fuel hoppers fill from the top layers down: the lowest smokers run only after a first fill of about ${(109_056 * modules).toLocaleString("en-US")} (the buffer check reports it).`, charcoalDrop);
  f.note(`Drop empty shulker boxes here. Each loader keeps 19 as a buffer, filled in order from the west: first fill ${19 * modules} boxes, then about 7 per module and hour.`, boxDrop);
  // Per module: 22,960 dried kelp blocks/h for two modules in every sample of kelp-factory-v2-2-long (Fabric,
  // 2026-12-07), 99.7 % of what 144 smokers can dry (103,680 kelp/h = 11,520 blocks/h)
  const rate = modules === 6 ? 68_730 : 11_480 * modules;
  const basis = modules === 2 || modules === 6 ? "measured" : "estimate";
  f.delivers("minecraft:dried_kelp_block", rate, basis, "Fabric kelp-factory-v2-2-long: 22,960/h; -6-long: 68,730/h. Other sizes assume 11,480 per module.");
  f.delivers("minecraft:shulker_box", rate / 1_728, basis, "full boxes of 1,728 dried kelp blocks");
  f.needs("minecraft:bone_block", 13_223 * modules, "estimate", "stem-row-7: 13,223 bone blocks/h for 101,270 kelp/h while the buffers filled");
  f.needs("minecraft:charcoal", 12_960 * modules, "game-mechanic", "one charcoal smokes 8 items: 103,680 kelp/h per module");
  f.needs("minecraft:shulker_box", rate / 1_728, basis, "empty, one per full box");
  f.note(
    `More modules: paste kelp-factory-v2-add-module once per module, ${pitch} blocks further east each time (its own note says where). It holds the next module, the lanes' and the output stream's next ${pitch} cells and their moved ends; the old lane ends become air, so paste with Litematica's replace mode "All". From n to n + 1 modules the same cells change, shifted by ${pitch}.`,
  );
  return { boneDrop, charcoalDrop, boxDrop, boxes, overflow };
}

export function kelpFactoryV2(modules = 2, pitch = PITCH) {
  return assembly(`kelp-factory-v2-${modules}`, (f) => void placeFactoryV2(f, modules, pitch));
}

/**
 * `modules` modules run from the operating area only: bone blocks, charcoal and empty shulker boxes are
 * dropped onto the three input streams at the floor, in bursts as an operator would. Branch and input
 * hoppers start full (the state a running module settles in), so one game hour shows the running rate.
 * Counts dried kelp blocks inside the full boxes in the floor chests and in the boxes being filled.
 */
export function factoryV2Scenario(modules: number, bonePerHourPerModule = 13_000, charcoalPerHourPerModule = 14_000): Scenario {
  let cells: FactoryCells | undefined;
  const r = assembly(`kelp-factory-v2-${modules}-test`, (f) => void (cells = placeFactoryV2(f, modules))).resolve();
  const c = cells!;
  const blocks = [...r.blocks.values()];
  const levers = blocks.filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  const fuelHoppers = groupCells(r, "smokerFuel");
  const boneChains = groupCells(r, "pressFeed");
  const inputs = groupCells(r, "smokerInputs");
  const boxCells = groupCells(r, "filling");
  // A running factory's loaders hold a buffer of empty boxes: dispenser 9, box hopper 5, lane tap 5
  const boxBuffer = ["boxDispenser", "loaderBoxHoppers", "emptyBoxTaps"].flatMap(group => {
    const cells = groupCells(r, group);
    if (cells.length !== modules) throw new Error(`expected ${modules} ${group}, found ${cells.length}`);
    return cells.map(at => ({ type: "insert" as const, at, item: "minecraft:shulker_box", count: group === "boxDispenser" ? 9 : 5, stack: 1 }));
  });
  return scenario(r, {
    name: `kelp-factory-v2-${modules}`,
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [(PITCH * (modules - 1)) / 2, 3, 8] },
    durationTicks: 72_000, warmupTicks: 36_000, sampleEveryTicks: 6_000,
    actions: [
      ...fuelHoppers.map((at) => ({ type: "insert" as const, at, item: "minecraft:charcoal", count: 320 })),
      ...inputs.map((at) => ({ type: "insert" as const, at, item: "minecraft:kelp", count: 320 })),
      ...boneChains.map((at) => ({ type: "insert" as const, at, item: "minecraft:bone_block", count: 320 })),
      ...boxBuffer,
      { type: "wait", ticks: 40 },
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    feeds: [
      { at: c.boneDrop, item: "minecraft:bone_block", perHour: bonePerHourPerModule * modules, everyTicks: 600 },
      { at: c.charcoalDrop, item: "minecraft:charcoal", perHour: charcoalPerHourPerModule * modules, everyTicks: 600 },
      { at: c.boxDrop, item: "minecraft:shulker_box", perHour: 12 * modules, everyTicks: 1_200 },
    ],
    measure: { containers: [...c.boxes, ...boxCells], items: ["minecraft:dried_kelp_block", "minecraft:shulker_box"], groups: { delivered: c.boxes } },
    expectations: [
      { type: "rate-at-least", item: "minecraft:dried_kelp_block", perHour: 10_000 * modules },
      { type: "full-boxes", item: "minecraft:dried_kelp_block@delivered", box: "minecraft:shulker_box@delivered", itemsPerBox: 1728 },
      { type: "stock-range", item: "minecraft:shulker_box@delivered", min: modules, max: 216, at: "end" },
    ],
  });
}

scenarios["kelp-factory-v2-2"] = () => factoryV2Scenario(2);
// The stems start short: like kelp-module-v2, measure the third hour
scenarios["kelp-factory-v2-2-long"] = () => ({ ...factoryV2Scenario(2), name: "kelp-factory-v2-2-long", durationTicks: 216_000, warmupTicks: 144_000 });
scenarios["kelp-factory-v2-6-long"] = () => ({ ...factoryV2Scenario(6), name: "kelp-factory-v2-6-long", durationTicks: 216_000, warmupTicks: 144_000 });
scenarios["kelp-factory-v2-2-short"] = () => ({ ...factoryV2Scenario(2), name: "kelp-factory-v2-2-short", durationTicks: 12_000, warmupTicks: 0 });
scenarios["kelp-factory-v2-1"] = () => ({ ...factoryV2Scenario(1), name: "kelp-factory-v2-1" });
scenarios["kelp-factory-v2-1-short"] = () => ({ ...factoryV2Scenario(1), name: "kelp-factory-v2-1-short", durationTicks: 12_000, warmupTicks: 0 });
