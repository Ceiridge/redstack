/**
 * Kelp factory, version 2: a row of bone-mealed kelp stems with a `SmokerStack` right behind its kelp
 * exit. The stem row's stream drops the kelp straight into the stack's inlet pocket; the stack's four
 * block columns leave at its bottom.
 */

import { B, type ComponentBuilder, M, type Vec3, assembly, component, mirrored, withDefault } from "@redstack/core";
import { BubbleLift, FastShulkerLoader, FlatStream, KelpStemRow, MeteredInput, SmokerStack, TapLane } from "@redstack/stdlib";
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
  const row = f.add(KelpStemRow, { stems }).at([0, 0, 0]);
  const [ex, ey, ez] = row.template.portView.get("kelp")!.cells[0]!;
  // The pocket far cell (local 4,2,-1) is the exit cell under the stem row's gate
  const origin: Vec3 = [ex - 4, ey - 2, ez + 1];
  // The stem row's west dosing lane ends at (-2,3,8), where the stack's north column would pass
  const stack = f.add(SmokerStack, { layers, cells, northGaps: [3 - origin[1]], merge: true }).at(origin);
  f.connect(row.port("kelp"), stack.port("in"));
  // Kelp the stack cannot take: a hopper right under the bottom layer's drop, into a chest
  const [ox, oy, oz] = stack.template.portView.get("overflow")!.cells[0]!;
  f.block(B.hopper().outputTo("down")).at([ox + origin[0], oy + origin[1] - 1, oz + origin[2]]);
  f.block(B.chest()).at([ox + origin[0], oy + origin[1] - 2, oz + origin[2]]);
  f.note("Surplus kelp collects in this chest.", [ox + origin[0], oy + origin[1] - 2, oz + origin[2]]);
  // The stem row's exit gate is open to the south and east; kelp flung through it would land on the pocket's walls
  for (const p of [[ex, ey + 1, ez + 1], [ex + 1, ey + 1, ez]] as const) f.block(M.wall).at(p);
  const w = (p: Vec3): Vec3 => [p[0] + origin[0], p[1] + origin[1], p[2] + origin[2]];
  const cellsOf = (owner: typeof row, port: string, base: Vec3 = [0, 0, 0]) =>
    owner.template.portView.get(port)!.cells.map((p) => [p[0] + base[0], p[1] + base[1], p[2] + base[2]] as Vec3);
  return {
    bone: [...cellsOf(row, "blocksWest"), ...cellsOf(row, "blocksEast")].map(([x, y, z]): Vec3 => [x, y + 1, z]),
    fuel: cellsOf(stack, "fuel", origin),
    out: cellsOf(stack, "out", origin),
    overflow: [ox + origin[0], oy + origin[1] - 2, oz + origin[2]],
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
  const inputs = fast ? blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.includes("SmokerStackLayer") && b.block.props["facing"] === "down" && blocks.some((s) => s.block.id === "minecraft:smoker" && s.pos[0] === b.pos[0] && s.pos[1] === b.pos[1] - 1 && s.pos[2] === b.pos[2])).map((b) => b.pos) : [];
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
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "kelp-module-v2": () => moduleV2Scenario(),
  "kelp-module-v2-fast": () => moduleV2Scenario(13_000, 14_000, true),
  "kelp-module-v2-short": () => ({ ...moduleV2Scenario(), name: "kelp-module-v2-short", durationTicks: 12_000, warmupTicks: 0 }),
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
const OUTPUT_CHESTS = 4;
/** Lane cells before the first tap (with 2 or 3 the box lift's roof met the bottom stack layer's crafter clock) */
const LANE_LEAD = 4;

/** Modules, lanes, loaders and the full-box stream: everything but the input lifts, the chests and the floor. */
function placeFactoryCore(f: ComponentBuilder, modules: number, pitch: number) {
  const local = moduleCells();
  const presses: number[] = [];
  const fuels: number[] = [];
  const loaders: number[] = [];
  const [, fuelY, fuelZ] = local.fuel[0]!;
  const [south, north] = local.out as [Vec3, Vec3];
  for (let i = 0; i < modules; i++) {
    const x0 = pitch * i;
    f.add(KelpModuleV2).at([x0, 0, 0]);
    for (const [x] of local.bone) {
      presses.push(x + x0);
      // Chain from the bone lane's tap at (x, 7, -6) to the press hopper at (x, 3, -1)
      for (let z = -5; z <= -2; z++) f.block(B.hopper().outputTo("south")).at([x + x0, 7, z]);
      for (let y = 7; y >= 4; y--) f.block(B.hopper().outputTo("down")).at([x + x0, y, -1]);
      f.accept("possible-crosstalk", [x + x0, 7, -3], "the cut clock's lever below is saved off and stays off while the farm runs; switched on, it only holds the bone chain, which stops with the cut anyway");
    }
    for (const [x] of local.fuel) fuels.push(x + x0);
    // Loader under the stem row (box at bx, LOADER_Y, LOADER_Z); the stack's two outlets are routed into its filling hoppers
    const bx = south[0] + x0;
    loaders.push(bx);
    f.add(FastShulkerLoader, { drop: true }).at([bx, LOADER_Y, LOADER_Z]);
    f.route([south[0] + x0, south[1], south[2]], [bx, LOADER_Y, LOADER_Z + 1]);
    f.route([north[0] + x0, north[1], north[2]], [bx - 1, LOADER_Y, LOADER_Z]);
  }
  // The lanes start LANE_LEAD cells before their first tap and end one cell after their last one: every cell
  // beyond the modules widens the room that has to be dug out (one cell after the last tap: a tap at the
  // very end touched the exit stream, `hopper-wall`)
  const start = Math.min(...presses, ...fuels) - LANE_LEAD;
  const length = Math.max(...presses, ...fuels, ...loaders) + 2 - start;
  // Supply lanes: rotated(3) runs a lane's +z along world +x; its x=0 cells lie at the origin's z
  f.add(TapLane, { length, taps: presses.map((x) => x - start), tapFacing: "west", item: "minecraft:bone_block" }).at([start, 8, -6]).rotated(3);
  f.add(mirrored(TapLane), { length, taps: fuels.map((x) => x - start), tapFacing: "down", item: "minecraft:charcoal" }).at([start, fuelY + 1, fuelZ]).rotated(3);
  const boxStart = start;
  f.add(TapLane, { length: length + 2, taps: loaders.map((x) => x - boxStart), tapFacing: "down", item: "minecraft:shulker_box", perTap: 1_000 }).at([boxStart, LOADER_Y + 3, LOADER_Z - 1]).rotated(3);
  // Full boxes fall from the loaders into a stream that flows west to the operating area at the floor; its last
  // cells have hoppers in the floor over four double chests (`OUTPUT_TAPS`), the last cell first
  const east = Math.max(...loaders) + 1;
  const streamLength = east - OUTPUT_END + 1;
  // The last OUTPUT_CHESTS cells that are no joints (a joint's floor is packed ice)
  const outputTaps: number[] = [];
  for (let z = streamLength - 1; outputTaps.length < OUTPUT_CHESTS; z--) if (z % 8 !== 7) outputTaps.push(z);
  f.add(FlatStream, { length: streamLength, roof: false, end: true, taps: outputTaps }).at([east, FLOOR + 2, LOADER_Z]).rotated(1);
  return { start, boxStart, fuelY, fuelZ, east, chestXs: outputTaps.map((z) => east - z) };
}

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
  // The lifts, shafts and the floor go into the cells the rest leaves free
  const probeCore = assembly("probe", (p) => void placeFactoryCore(p, modules, pitch)).resolve();
  const taken = new Set([...probeCore.blocks.keys(), ...probeCore.clear.keys()]);
  const { start, boxStart, fuelY, fuelZ, chestXs } = placeFactoryCore(f, modules, pitch);
  const place = (p: Vec3, block: ReturnType<typeof B.glass>) => {
    if (taken.has(p.join(","))) return;
    taken.add(p.join(","));
    f.block(block).at(p);
  };
  const occupy = (build: (p: ComponentBuilder) => void) => {
    const probe = assembly("probe", (p) => void build(p)).resolve();
    for (const k of [...probe.blocks.keys(), ...probe.clear.keys()]) taken.add(k);
    build(f);
  };
  // Overflow chests: a hopper right under each lane's overflow drop, so no long waterfall forms
  const overflow: Vec3[] = [];
  for (const i of probeCore.instances.values()) {
    const o = i.ports.get("overflow");
    if (!o || !i.id.startsWith("TapLane")) continue;
    const [x, y, z] = o.absCells[0]!;
    place([x, y - 1, z], B.hopper().outputTo("down"));
    place([x, y - 2, z], B.chest());
    overflow.push([x, y - 2, z]);
  }
  // Output: a double chest under each tapped cell of the box stream (facing east, the halves along z: a solid
  // block over either half would keep the chest shut, and the stream's floor lies over the cells beside)
  const boxes: Vec3[] = [];
  for (const x of chestXs) {
    place([x, FLOOR, LOADER_Z], B.of("chest", { facing: "east", type: "left", waterlogged: false }));
    place([x, FLOOR, LOADER_Z + 1], B.of("chest", { facing: "east", type: "right", waterlogged: false }));
    boxes.push([x, FLOOR, LOADER_Z], [x, FLOOR, LOADER_Z + 1]);
  }
  f.note("Full shulker boxes arrive in these four double chests, the easternmost first (the stream comes from the east).", boxes[0]);
  // Inputs: a lift for each lane, its gate exit over the lane's inlet pocket
  const px = start - 1;
  // From the south too: from the north its stream stood three cells out of the farm
  const boneDrop = inputLift(f, occupy, place, [px, 8, -10], "minecraft:bone_block", "south");
  // Its entry from the south as well: the box lift lies just north of it
  const charcoalDrop = inputLift(f, occupy, place, [px, fuelY + 1, fuelZ + 4], "minecraft:charcoal", "south");
  const boxDrop = inputLift(f, occupy, place, [boxStart - 1, LOADER_Y + 3, LOADER_Z - 5], "minecraft:shulker_box");
  // The floor of the operating area
  for (let x = boxStart - 4; x <= OUTPUT_END + 8; x++) for (let z = -11; z <= 19; z++) place([x, FLOOR, z], f.materialBlock(SMOOTH_FLOOR));
  f.note(`Drop bone blocks here: about 13,000 per module and hour. The hopper chains to the presses hold ${(8_192 * modules).toLocaleString("en-US")} before the last press gets any.`, boneDrop);
  f.note(`Drop charcoal here: about 13,000 per module and hour. The fuel hoppers fill from the top layers down: the lowest smokers run only after a first fill of about ${(109_056 * modules).toLocaleString("en-US")} (the buffer check reports it).`, charcoalDrop);
  f.note(`Drop empty shulker boxes here. Each loader keeps 19 as a buffer, filled in order from the west: first fill ${19 * modules} boxes, then about 7 per module and hour.`, boxDrop);
  // Per module: 22,960 dried kelp blocks/h for two modules in every sample of kelp-factory-v2-2-long (Fabric,
  // 2026-12-07), 99.7 % of what 144 smokers can dry (103,680 kelp/h = 11,520 blocks/h)
  f.delivers("minecraft:dried_kelp_block", 11_480 * modules, "measured", "kelp-factory-v2-2-long on Fabric: 22,960/h for two modules");
  f.delivers("minecraft:shulker_box", (11_480 * modules) / 1_728, "measured", "full boxes of 1,728 dried kelp blocks");
  f.needs("minecraft:bone_block", 13_200 * modules, "measured", "stem-row-7: 13,223 bone blocks/h for 101,270 kelp/h");
  f.needs("minecraft:charcoal", 12_960 * modules, "game-mechanic", "one charcoal smokes 8 items: 103,680 kelp/h per module");
  f.needs("minecraft:shulker_box", (11_480 * modules) / 1_728, "measured", "empty, one per full box");
  f.note(
    `More modules: paste kelp-factory-v2-add-module once per module, ${pitch} blocks further east each time (its own note says where). It holds the next module, the lanes' and the output stream's next ${pitch} cells and their moved ends; the old lane ends become air, so paste with Litematica's replace mode "All". From n to n + 1 modules the same cells change, shifted by ${pitch}.`,
  );
  return { boneDrop, charcoalDrop, boxDrop, boxes, overflow };
}

/**
 * An input from the floor up to a lane's inlet pocket: a two-cell stream (the operator drops the items onto its
 * first cell), a bubble lift with a joint entry and a gate exit three cells west of the pocket, and a dry shaft
 * from the exit down to the pocket. Measured with charcoal: 79,848 of 80,000/h on Horizon, 76,153 on Fabric
 * (lift-to-lane). Returns the cell to drop the items into.
 */
/** Where a metered inputLift puts its hold input (the cell a signal must reach to stop its droppers) */
export function meteredHold(pocket: Vec3, entry: "north" | "south", floor: number, metered: number): Vec3 {
  const [x, , z] = pocket;
  const s = entry === "south" ? 1 : -1;
  const o = z + s * (2 + metered);
  // MeteredInput's clock block, frame (-5, 1, 0), turned by 180° for a south entry
  return entry === "south" ? [x + 2, floor + 3, o] : [x - 8, floor + 3, o];
}

export function inputLift(
  f: ComponentBuilder,
  occupy: (build: (p: ComponentBuilder) => void) => void,
  place: (p: Vec3, block: ReturnType<typeof B.glass>) => void,
  pocket: Vec3,
  item: string,
  entry: "north" | "south" = "north",
  floor = FLOOR,
  /** Droppers of a MeteredInput in place of the two-cell stream: the operator fills chests instead of dropping items */
  metered = 0,
): Vec3 {
  const [x, y, z] = pocket;
  const base = floor + 1;
  // The exit falls at (3, height-1, 0): one above the pocket or higher
  const height = Math.max(3, y + 2 - base);
  const lift: Vec3 = [x - 3, base, z];
  // Entry from the south: the lift mirrored and turned around is the lift flipped along z
  const s = entry === "south" ? 1 : -1;
  occupy((p) => {
    const l = { height, item, exit: "gate" as const, entry: "joint" as const };
    if (entry === "south") p.add(mirrored(BubbleLift), l).at(lift).rotated(2);
    else p.add(BubbleLift, l).at(lift);
    if (metered) p.add(MeteredInput, { droppers: metered, item }).at([x - 3, base + 1, z + s * (2 + metered)]).rotated(entry === "south" ? 2 : 0);
    else p.add(FlatStream, { length: 2, item }).at([x - 3, base + 1, z + 3 * s]).rotated(entry === "south" ? 2 : 0);
  });
  for (let yy = base + height - 2; yy > y; yy--) {
    occupy((p) => void p.keepClear([x, yy, z]));
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) place([x + dx, yy, z + dz], f.materialBlock(M.window));
  }
  // The first chest of a metered input (its chests stand west of the stream, east once turned), else the drop cell
  if (metered) return [x - 3 + s, base + 3, z + s * (1 + metered)];
  return [x - 3, base + 1, z + 3 * s];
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
  const inLayer = (b: (typeof blocks)[number]) => b.instanceId.includes("SmokerStackLayer");
  const smokers = new Set(blocks.filter((b) => b.block.id === "minecraft:smoker").map((b) => b.pos.join(",")));
  const crafters = new Set(blocks.filter((b) => b.block.id === "minecraft:crafter").map((b) => b.pos.join(",")));
  const key = (x: number, y: number, z: number) => [x, y, z].join(",");
  // Every fuel hopper of the layers (lines, branches, top and transfer hoppers): neither a smoker above or below
  // (output lines, input hoppers) nor a crafter beside it (block hoppers). A running stack keeps them all full:
  // each hopper holds 320 charcoal before it passes any on, so a new stack takes hours to fill.
  const fuelHoppers = blocks.filter((b) => {
    if (b.block.id !== "minecraft:hopper" || !inLayer(b)) return false;
    const [x, y, z] = b.pos;
    if (smokers.has(key(x, y + 1, z)) || smokers.has(key(x, y - 1, z))) return false;
    return ![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => crafters.has(key(x + dx!, y, z + dz!)));
  }).map((b) => b.pos);
  // The bone block chains to the presses, as full as the lane keeps them
  const boneChains = moduleCells().bone.flatMap(([bx]) => Array.from({ length: modules }, (_, i) => bx + PITCH * i))
    .flatMap((x) => [...[-5, -4, -3, -2].map((z): Vec3 => [x, 7, z]), ...[7, 6, 5, 4].map((y): Vec3 => [x, y, -1])]);
  const inputs = blocks.filter((b) => b.block.id === "minecraft:hopper" && inLayer(b) && b.block.props["facing"] === "down" && smokers.has([b.pos[0], b.pos[1] - 1, b.pos[2]].join(","))).map((b) => b.pos);
  const boxCells = blocks.filter((b) => b.block.id === "minecraft:shulker_box").map((b) => b.pos);
  // A running factory's loaders hold a buffer of empty boxes: dispenser 9, box hopper 5, lane tap 5
  const dispensers = blocks.filter((b) => b.block.id === "minecraft:dispenser" && b.instanceId.includes("FastShulkerLoader")).map((b) => b.pos);
  if (dispensers.length !== modules) throw new Error(`expected ${modules} loader dispensers, found ${dispensers.length}`);
  const boxBuffer = dispensers.flatMap(([x, y, z]) => [
    { type: "insert" as const, at: [x, y, z] as Vec3, item: "minecraft:shulker_box", count: 9, stack: 1 },
    { type: "insert" as const, at: [x, y + 1, z] as Vec3, item: "minecraft:shulker_box", count: 5, stack: 1 },
    { type: "insert" as const, at: [x, y + 2, z] as Vec3, item: "minecraft:shulker_box", count: 5, stack: 1 },
  ]);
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
    measure: { containers: [...c.boxes, ...boxCells], items: ["minecraft:dried_kelp_block", "minecraft:shulker_box"] },
  });
}

scenarios["kelp-factory-v2-2"] = () => factoryV2Scenario(2);
// The stems start short: like kelp-module-v2, measure the third hour
scenarios["kelp-factory-v2-2-long"] = () => ({ ...factoryV2Scenario(2), name: "kelp-factory-v2-2-long", durationTicks: 216_000, warmupTicks: 144_000 });
scenarios["kelp-factory-v2-6-long"] = () => ({ ...factoryV2Scenario(6), name: "kelp-factory-v2-6-long", durationTicks: 216_000, warmupTicks: 144_000 });
scenarios["kelp-factory-v2-2-short"] = () => ({ ...factoryV2Scenario(2), name: "kelp-factory-v2-2-short", durationTicks: 12_000, warmupTicks: 0 });
scenarios["kelp-factory-v2-1"] = () => ({ ...factoryV2Scenario(1), name: "kelp-factory-v2-1" });
scenarios["kelp-factory-v2-1-short"] = () => ({ ...factoryV2Scenario(1), name: "kelp-factory-v2-1-short", durationTicks: 12_000, warmupTicks: 0 });
