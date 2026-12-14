import { B, type Block, DIR_VECTORS, M, type ComponentBuilder, type Vec3, add, component, hopperItemsPerHour, mirrored } from "@redstack/core";
import { crafterSetup } from "./hand-setup.js";
import { EdgeDetector, TorchClock } from "./redstone.js";

const meal = "minecraft:bone_meal";
const kelp = "minecraft:kelp";

/** Stems per group. Each group ends in a joint slice where the kelp stream gets a new source. */
export const STEMS_PER_GROUP = 7;

/** Slice index along z for stem i (joint slices sit between groups). */
export function stemZ(i: number): number {
  return i + Math.floor(i / STEMS_PER_GROUP);
}

/**
 * Side inlet that puts loose items on the seam of a two-wide pane lane (the ItemStream trapdoor joint).
 * Items dropped into the pocket slide across packed ice under a top trapdoor until the waterlogged chest
 * in the wet cell stops them on the seam. `wet` and `dry` are the lane cells of the inlet slice, `dir`
 * points from the lane into the three-cell pocket. Returns the pocket's far cell, where items go in.
 */
export function seamInlet(c: ComponentBuilder, wet: Vec3, dry: Vec3, dir: 1 | -1, far?: { readonly floor?: Block; readonly wall?: Block; readonly lid?: boolean }): Vec3 {
  const solid = () => c.materialBlock(M.wall);
  const [, y, z] = wet;
  c.block(B.chest().with({ waterlogged: true, facing: dir > 0 ? "west" : "east" })).at(wet);
  c.accept("blocked-lid", wet, "a waterlogged chest that stops items on the seam; nobody opens it");
  c.block(B.of("iron_trapdoor", { half: "top", open: false, waterlogged: false, facing: "north", powered: false })).at(dry);
  c.block(B.of("packed_ice")).at([dry[0], y - 1, z]);
  const end: Vec3 = [dry[0] + 3 * dir, y, z];
  for (let k = 1; k <= 3; k++) {
    const x = dry[0] + k * dir;
    c.block(k === 3 && far?.floor ? far.floor : B.of("packed_ice")).at([x, y - 1, z]);
    c.block(solid()).at([x, y, z - 1]);
    if (k > 1) c.block(solid()).at([x, y, z + 1]);
    if (k < 3) c.keepClear([x, y, z]);
    if (far?.lid) c.block(solid()).at([x, y + 1, z]);
  }
  c.block(B.water()).at(end);
  c.block(far?.wall ?? solid()).at([end[0] + dir, y, z]);
  return end;
}

/**
 * A row of bone-mealed kelp stems along +z, harvested together into one stream on top.
 *
 * Each stem stands on stone at x=0. Its three lowest blocks are permanent; a dispenser on each side
 * faces the middle one. Bone meal on any block of a kelp plant grows its head, so the stem grows into
 * the water column above. A piston on the west side cuts it at y=4 on the cut clock; everything above
 * breaks and floats up. The top water cell spills east into a one-cell pocket; the pocket's current
 * pushes the kelp through an open fence gate, and it drops into the stream one block below.
 *
 * Bone meal: one two-wide lane per side at y=3 (glass panes in the dry half, sides switch every
 * eight cells, as in the smoker lanes). A hopper under the inner lane cell feeds each dispenser.
 * Loose bone meal dropped into a lane inlet (`mealWest`, `mealEast`) fills the dispensers from the
 * front. The dispensers fire on the rising edges of an 8-tick clock.
 *
 * Kelp: a one-wide stream at x=2, y = top - 1 beside the columns, a new source after every seven
 * stems behind a wall sign over packed ice. Output `kelp` is just past the end of the stream.
 */
export const KelpStemRow = component(
  {
    name: "KelpStemRow",
    description: "Bone-mealed kelp stems along +z with two dosing lanes and a kelp stream on top. Inputs: mealWest, mealEast (loose bone meal). Output: kelp (loose).",
    status: "game-tested",
    params: { stems: 7, height: 16, cutPeriod: 140 },
  },
  (c, { stems, height, cutPeriod }) => {
    if (!Number.isSafeInteger(stems) || stems < 1) throw new Error("KelpStemRow: use a positive integer for stems.");
    const solid = () => c.materialBlock(M.wall);
    const glass = () => c.materialBlock(M.window);
    const cut = 4;
    const top = cut + height - 1;
    const stream = top - 1;
    const zs = Array.from({ length: stems }, (_, i) => stemZ(i));
    const end = zs.at(-1)! + 1;
    const isStem = new Set(zs);

    for (let z = -1; z < end; z++) {
      const stem = isStem.has(z);
      // Stem column; the top cell spills east into a one-cell pocket
      c.block(solid()).at([0, 0, z]);
      if (stem) {
        c.block(B.of("kelp_plant")).at([0, 1, z]);
        c.block(B.of("kelp_plant")).at([0, 2, z]);
        c.block(B.of("kelp", { age: 0 })).at([0, 3, z]);
        for (let y = cut; y <= top; y++) c.block(B.water()).at([0, y, z]);
        c.keepClear([1, top, z]);
        c.block(B.of("oak_fence_gate", { facing: "east", open: true, in_wall: false, powered: false })).at([2, top, z]);
      } else {
        for (let y = 1; y <= top; y++) c.block(z < 0 ? solid() : glass()).at([0, y, z]);
        c.block(glass()).at([1, top, z]);
        c.block(glass()).at([2, top, z]);
      }
      for (const s of [-1, 1] as const) side(c, s, z, stem);
      // Column walls above the cut, a lid over the column and the pocket
      for (let y = cut + 1; y <= top + 1; y++) c.block(glass()).at([-1, y, z]);
      for (let y = cut + 1; y < top; y++) c.block(glass()).at([1, y, z]);
      c.block(glass()).at([0, top + 1, z]);
      c.block(glass()).at([1, top + 1, z]);
      c.block(glass()).at([3, top, z]);
      // Kelp stream one block below the gates, sources at the start of each group
      c.block(!stem && z >= 0 ? B.of("packed_ice") : solid()).at([2, stream - 1, z]);
      c.block(glass()).at([3, stream, z]);
      if (z < 0) c.block(glass()).at([2, stream, z]);
      else if (!stem) {
        c.block(B.of(c.material(M.streamSign), { facing: "east" })).at([2, stream, z]);
      } else if (z % (STEMS_PER_GROUP + 1) === 0) c.block(B.water()).at([2, stream, z]);
      else c.keepClear([2, stream, z]);
    }
    // Closing wall behind the last stem; the stream runs one cell further and stops there
    const laneEnd = (x: number, y: number) => (Math.abs(x) === 2 || Math.abs(x) === 3) && (y === 2 || y === 3);
    for (let y = 0; y <= top + 1; y++) {
      for (let x = -4; x <= 4; x++) if (!(x === 2 && y >= stream - 1) && !laneEnd(x, y) && !(Math.abs(x) === 4 && (y === 1 || y === 2))) c.block(x === 0 ? solid() : glass()).at([x, y, end]);
    }
    // The stream crosses the closing wall over a joint and runs two more cells past the sensors
    c.block(B.of(c.material(M.streamSign), { facing: "east" })).at([2, stream, end]);
    c.block(B.of("packed_ice")).at([2, stream - 1, end]);
    // Roof over it: the last stem's gate is open towards this cell
    c.block(glass()).at([2, stream + 1, end]);
    for (let z = end + 1; z <= end + 2; z++) {
      c.block(z === end + 1 ? B.water() : B.air()).at([2, stream, z]);
      c.block(solid()).at([2, stream - 1, z]);
      for (const x of [1, 3]) c.block(glass()).at([x, stream, z]);
      c.block(glass()).at([2, stream + 1, z]);
    }
    // Each dosing lane runs one cell further, over a sensor hopper that feeds the last dispenser's hopper.
    // Bone meal reaches it only when every hopper before it is full; then a comparator locks the press feed.
    for (const s of [-1, 1] as const) {
      const wet = Math.floor((end + 1) / 8) % 2 === 0 ? 2 : 3;
      for (const x of [2, 3]) {
        if (x !== wet) c.block(B.of("glass_pane")).at([s * x, 3, end]);
        else if ((end + 1) % 8 === 0) c.block(B.water()).at([s * x, 3, end]);
        else c.keepClear([s * x, 3, end]);
        c.block(solid()).at([s * x, 3, end + 1]);
      }
      // The comparator reads the sensor through the solid floor block beside it
      const outward = s < 0 ? "west" : "east";
      c.block(B.hopper().outputTo("north")).at([s * 2, 2, end]);
      c.block(solid()).at([s * 3, 2, end]);
      c.block(B.comparator("compare").signalTowards(outward)).at([s * 4, 2, end]);
      c.block(solid()).at([s * 4, 1, end]);
      c.block(B.repeater(1).signalTowards(outward)).at([s * 5, 2, end]);
      c.block(solid()).at([s * 5, 1, end]);
      c.wire([s * 6, 2, end], [s * 7, 2, -1], { id: s < 0 ? "PressLockWest" : "PressLockEast" });
      c.accept("possible-crosstalk", [s * 5, 2, end], "this repeater drives the press lock's dust: it is the lock's input");
    }
    // An open gate keeps the water in; the kelp passes it and falls
    c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([2, stream, end + 3]);
    c.output("kelp", [2, stream - 1, end + 3], { item: kelp, description: "Loose kelp falling out of the gate at the end of the stream." });

    // Dose clock: a two-tick pulse every 6 game ticks (both edges of a 12-tick torch clock).
    // A dispenser fires 4 ticks after a rising edge, so pulses 6 ticks apart never collide.
    c.add(TorchClock, { period: 12 }).at([-6, 1, -4]);
    c.add(EdgeDetector).at([-3, 1, -4]);
    for (const z of [-4, -3]) {
      c.block(solid()).at([-1, 0, z]);
      c.block(B.of("redstone_wire")).at([-1, 1, z]);
    }
    for (let x = -3; x <= 3; x++) {
      c.block(solid()).at([x, 0, -2]);
      c.block(x === -2 ? B.repeater(1).signalTowards("west") : x === 0 ? B.repeater(1).signalTowards("east") : B.of("redstone_wire")).at([x, 1, -2]);
    }
    // Cut clock: a pulse on each edge
    c.add(TorchClock, { period: cutPeriod, on: true }).at([-7, 5, -3]);
    c.add(EdgeDetector).at([-4, 5, -3]);
    for (const z of [-3, -2]) {
      c.block(solid()).at([-2, 4, z]);
      c.block(B.of("redstone_wire")).at([-2, 5, z]);
    }
    c.note("Main switch: the lever on the lower clock at (-6,2,-4). Off (saved) holds the presses and dispensers; the cut clock above keeps running and harvests what has grown.", [-6, 2, -4]);
    c.input("blocksWest", [-7, 3, -1], { item: "minecraft:bone_block", description: "Bone blocks into the west press (hopper)." });
    c.input("blocksEast", [7, 3, -1], { item: "minecraft:bone_block", description: "Bone blocks into the east press (hopper)." });
    c.contract({ startup: "Supply both bone block presses before starting.", full: "spill", mechanisms: ["water", "crafter"],
      endpoints: { blocksEast: { role: "intake" }, blocksWest: { role: "intake" }, kelp: { role: "pickup", item: kelp } } });
    // Fabric 26.3, stem-row-7: 7 stems made 101,270 kelp/h from 13,223 bone blocks/h (102,660 with a cut every
    // 78 instead of 70 ticks). Each dispenser's tap hopper caps it at 9,000 bone meal/h.
    // Include meal retained in the buffers during that run. Nine meal per block is not nine harvested kelp.
    const yieldPerBlock = 101_270 / 13_223;
    const perSide = Math.min(stems * 13_223 / 14, stems * hopperItemsPerHour(c.env) / 9, hopperItemsPerHour(c.env));
    for (const port of ["blocksWest", "blocksEast"]) {
      c.converts(port, "kelp", { input: "minecraft:bone_block", output: kelp, outputPerInput: yieldPerBlock, maxPerHour: perSide },
        stems === 7 && cutPeriod === 140 && height === 16 ? "measured" : "estimate",
        "stem-row-7 on Fabric 26.3: 101,270 kelp from 13,223 bone blocks in an hour with buffers still filling.");
    }
  },
);

/**
 * One side of one slice. `s` is -1 (west) or 1 (east). The dosing lane must not touch the stem: kelp
 * counts as a water source, so lane water next to it would turn into sources and stop flowing.
 *
 *   x:  1          2              3
 *   y3  wall       lane (inner)   lane (outer)
 *   y2  dispenser  tap hopper     floor
 *   y1  block      repeater       trigger dust
 */
function side(c: ComponentBuilder, s: -1 | 1, z: number, stem: boolean) {
  const solid = () => c.materialBlock(M.wall);
  const at = (x: number, y: number): Vec3 => [s * x, y, z];
  const inward = s < 0 ? "east" : "west";
  for (let x = 1; x <= 4; x++) c.block(solid()).at(at(x, 0));
  const joint = !stem && z >= 0;
  c.block(solid()).at(at(1, 1));
  c.block(joint ? B.repeater(1).signalTowards("south") : B.of("redstone_wire")).at(at(3, 1));
  if (z !== -1) c.block(solid()).at(at(3, 2));
  if (stem) {
    c.block(B.repeater(1).signalTowards(inward)).at(at(2, 1));
    c.block(B.of("dispenser", { facing: inward, triggered: false })).at(at(1, 2));
    c.block(B.hopper().outputTo(inward)).at(at(2, 2));
  } else {
    c.block(solid()).at(at(2, 1));
    c.block(solid()).at(at(1, 2));
    c.block(solid()).at(at(2, 2));
  }
  c.block(solid()).at(at(1, 3));
  if (z !== -1) c.block(solid()).at(at(4, 3));
  // Dosing lane: inner cell x=2, outer x=3; water starts inside at z=-1, switches every 8
  const segment = Math.floor((z + 1) / 8);
  const wet = segment % 2 === 0 ? 2 : 3;
  if (z === -1) {
    // Bone meal press: a crafter with one open slot spits nine bone meal up into the pocket per bone block.
    // A repeater powers the block under it, so the crafter itself never conducts and locks its hopper.
    const press = B.of("crafter", { orientation: "up_north", triggered: false, crafting: false }).withData({ disabled_slots: "[I;1,2,3,4,5,6,7,8]" });
    const end = seamInlet(c, at(2, 3), at(3, 3), s, { floor: press, wall: B.hopper().outputTo("down"), lid: true });
    c.note(crafterSetup([], [1, 2, 3, 4, 5, 6, 7, 8], "Only the top left slot stays open: the press turns one bone block at a time into nine bone meal."), [end[0], end[1] - 1, end[2]]);
    c.block(B.hopper().outputTo(inward)).at(at(7, 2));
    c.block(B.of("redstone_wire")).at(at(4, 1));
    c.block(B.repeater(1).signalTowards(s < 0 ? "west" : "east")).at(at(5, 1));
    c.block(solid()).at(at(5, 0));
    c.block(solid()).at(at(6, 1));
  }
  else for (const x of [2, 3]) {
    if (x !== wet) c.block(B.of("glass_pane")).at(at(x, 3));
    else if ((z + 1) % 8 === 0) c.block(B.water()).at(at(x, 3));
    else c.keepClear(at(x, 3));
  }
  // Lane ceiling; the west side carries the piston and its trigger line
  c.block(s < 0 && stem ? B.piston().pushing("east") : s < 0 ? solid() : c.materialBlock(M.window)).at(at(1, 4));
  c.block(solid()).at(at(2, 4));
  c.block(solid()).at(at(3, 4));
  if (s < 0) c.block(joint ? B.repeater(1).signalTowards("south") : B.of("redstone_wire")).at(at(2, 5));
  if (z === -1) for (const x of [2, 3]) c.block(solid()).at([s * x, 3, -2]);
}

/** Smokers per output line: a hopper line carries 9,000 items/h, a smoker makes 720/h. */
export const SMOKERS_PER_LINE = 12;

/**
 * Two rows of smokers along +z under a two-wide water lane, fed with loose kelp at the inlet.
 *
 * Per cell z (x = 0 and 1): the lane at y=2 (glass panes in the dry half, sides switch every eight
 * cells), an input hopper at y=1, the smoker at y=0, an output hopper at y=-1. Hoppers fill greedily
 * from the inlet; kelp floats past full ones to the first hopper with room (Fabric 26.3).
 *
 * Fuel: a hopper line along each outer side at y=1 (`fuelWest`, `fuelEast` at z=-1); a hopper under
 * each line hopper feeds its smoker from the side.
 *
 * Output: every 12 cells the output line turns sideways into a crafter beside the bank (x=-1 and x=2),
 * which presses dried kelp blocks and spits them down into a one-wide stream at y=-2. A shared torch
 * clock fires the crafters; a grid with fewer than nine dried kelp matches no recipe, so a shot at a
 * partly filled grid does nothing. The streams leave at z = cells (`out`).
 *
 * With `exit`, kelp that finds every hopper full leaves the lane through two open fence gates in its
 * end wall (water stays behind the gates), drops into a stream at y=1 and falls down at x=4 (`overflow`),
 * e.g. into the inlet pocket of another bank below.
 */
export const SmokerBank = component(
  {
    name: "SmokerBank",
    description: "Two rows of smokers under a kelp lane, fuel lines on both sides, crafters every 12 cells. Input: in (loose kelp), fuelWest, fuelEast. Output: out (loose dried kelp blocks).",
    status: "game-tested",
    params: { cells: 24, fuel: "minecraft:charcoal", itemsPerFuel: 8, crafterPeriod: 16, exit: false, buffer: 0, exitTo: 4, running: true },
  },
  (c, { cells, fuel, itemsPerFuel, crafterPeriod, exit, buffer, exitTo, running }) => {
    if (!Number.isSafeInteger(cells) || cells < 1) throw new Error("SmokerBank: use a positive integer for cells.");
    if (!Number.isSafeInteger(buffer) || buffer < 0) throw new Error("SmokerBank: buffer is a number of barrels per smoker, 0 or more.");
    if (!Number.isSafeInteger(exitTo) || exitTo < 4 || exitTo > 7) throw new Error("SmokerBank: exitTo (where the overflow falls) must be 4 … 7: one source carries the exit stream seven cells.");
    const solid = () => c.materialBlock(M.wall);
    // `buffer`: barrel rows between the lane and the input hoppers (as in SmokerStack); the lane's row
    const t = 2 * buffer;
    const ly = 2 + t;
    const lineEnds = new Set<number>();
    for (let z = SMOKERS_PER_LINE - 1; z < cells; z += SMOKERS_PER_LINE) lineEnds.add(z);
    lineEnds.add(cells - 1);
    // Crafters sit at z = 12k + 11 (z mod 9 = 2, 5 or 8): joints elsewhere, so no crafter spits into a dry joint
    const streamJoint = (z: number) => z % 9 === 7;

    for (let z = -1; z < cells; z++) {
      const inlet = z < 0;
      // Kelp lane
      const wet = Math.floor((z + 1) / 8) % 2;
      if (inlet) seamInlet(c, [0, ly, z], [1, ly, z], 1);
      for (const x of [0, 1]) {
        if (inlet) {
          if (x === 0) c.block(solid()).at([x, ly - 1, z]);
          c.block(solid()).at([x, t, z]);
          c.block(solid()).at([x, ly, z - 1]);
          continue;
        }
        if (x !== wet) c.block(B.of("glass_pane")).at([x, ly, z]);
        else if ((z + 1) % 8 === 0) c.block(B.water()).at([x, ly, z]);
        else c.keepClear([x, ly, z]);
        const end = lineEnds.has(z);
        smokerColumn(c, x, z, t, end ? (x === 0 ? "west" : "east") : "south", x === 0 && z === cells - 1);
        c.block(solid()).at([x, -2, z]);
      }
      for (const s of [-1, 1] as const) {
        const ox = s < 0 ? -1 : 2; // fuel column, crafter column and stream
        const toward = s < 0 ? "east" : "west";
        // The east pocket of the inlet takes the place of the fuel line's first cell; its fuel comes from above
        // Fuel enters each line through a hopper on top of its first cell (with barrels: a column up to the lane)
        const first = s > 0 ? z === 0 : inlet;
        if (!(inlet && s > 0)) {
          if (first) for (let y = 2; y <= ly; y++) c.group("fuelPrefill", c.block(B.hopper().outputTo("down")).at([ox, y, z]));
          else c.block(solid()).at([ox, ly, z]);
          c.block(B.hopper().outputTo("south")).at([ox, 1, z]);
        }
        if (inlet) c.block(solid()).at([ox, 0, z]);
        else c.group("fuelBranches", c.block(B.hopper().outputTo(toward)).at([ox, 0, z]));
        // Crafter or stream ceiling
        const crafter = !inlet && lineEnds.has(z);
        const ceiling = c.block(crafter ? B.of("crafter", { orientation: "down_north", triggered: false, crafting: false }) : solid()).at([ox, -1, z]);
        if (crafter) c.group("blockCrafters", ceiling);
        // Stream, its walls and floor
        if (!inlet) {
          if (streamJoint(z)) {
            c.block(B.of(c.material(M.streamSign), { facing: toward })).at([ox, -2, z]);
            c.block(B.of("packed_ice")).at([ox, -3, z]);
          } else {
            if (z === 0 || z % 9 === 8) c.block(B.water()).at([ox, -2, z]);
            else c.keepClear([ox, -2, z]);
            c.block(solid()).at([ox, -3, z]);
          }
        } else {
          c.block(solid()).at([ox, -2, z]);
        }
        // Crafter trigger: repeater beside each crafter, fed by a dust line further out
        const rx = ox + s;
        const dx = ox + 2 * s;
        c.block(crafter ? B.repeater(1).signalTowards(toward) : solid()).at([rx, -1, z]);
        c.block(solid()).at([rx, -2, z]);
        const repeat = !crafter && z >= 0 && z % 12 === 5;
        c.block(repeat ? B.repeater(1).signalTowards("south") : B.of("redstone_wire")).at([dx, -1, z]);
        c.block(solid()).at([dx, -2, z]);
      }
    }
    smokerInventory(c);
    // End walls of the lane, or the overflow exit
    let overflowY = 0;
    if (!exit) for (const x of [0, 1]) c.block(solid()).at([x, ly, cells]);
    else if (t === 0) {
      for (const x of [0, 1]) {
        c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([x, 2, cells]);
        c.block(solid()).at([x, 2, cells + 1]);
      }
      // Stream under the gates, flowing east to the drop at x = exitTo
      c.block(B.water()).at([0, 1, cells]);
      for (let x = 1; x <= exitTo; x++) c.keepClear([x, 1, cells]);
      c.block(solid()).at([-1, 1, cells]);
      c.block(solid()).at([exitTo + 1, 1, cells]);
      for (let x = -1; x <= exitTo + 1; x++) c.block(solid()).at([x, 1, cells + 1]);
      for (let x = 3; x <= exitTo; x++) c.block(solid()).at([x, 1, cells - 1]);
      for (let x = 0; x < exitTo; x++) c.block(solid()).at([x, 0, cells]);
      c.keepClear([exitTo, 0, cells]);
      // The items keep the stream's momentum: wall the drop in
      for (const p of [[exitTo + 1, 0, cells], [exitTo, 0, cells - 1], [exitTo, 0, cells + 1]] as const) c.block(solid()).at(p);
    } else {
      // With barrels: the items fall from the gates down a walled shaft into a stream at y = t, beside the last
      // barrels (full blocks; beside hoppers items slip under the rims), and drop at x = exitTo one row lower
      overflowY = t - 1;
      for (const x of [0, 1]) {
        c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([x, ly, cells]);
        c.block(solid()).at([x, ly, cells + 1]);
        for (let y = t + 1; y < ly; y++) {
          c.keepClear([x, y, cells]);
          c.block(solid()).at([x, y, cells + 1]);
        }
      }
      for (let y = t + 1; y <= ly; y++) for (const x of [-1, 2]) c.block(solid()).at([x, y, cells]);
      c.block(B.water()).at([0, t, cells]);
      for (let x = 1; x <= exitTo; x++) c.keepClear([x, t, cells]);
      c.block(solid()).at([-1, t, cells]);
      c.block(solid()).at([exitTo + 1, t, cells]);
      for (let x = -1; x <= exitTo + 1; x++) c.block(solid()).at([x, t, cells + 1]);
      for (let x = 2; x <= exitTo; x++) c.block(solid()).at([x, t, cells - 1]);
      for (let x = 3; x <= exitTo; x++) c.block(solid()).at([x, t + 1, cells]);
      for (let x = 0; x < exitTo; x++) c.block(solid()).at([x, t - 1, cells]);
      c.keepClear([exitTo, t - 1, cells]);
      for (const p of [[exitTo + 1, t - 1, cells], [exitTo, t - 1, cells - 1], [exitTo, t - 1, cells + 1]] as const) c.block(solid()).at(p);
    }
    if (exit) {
      c.output("overflow", [exitTo, overflowY, cells], { item: kelp, description: `Kelp that found every hopper full, falling down at x=${exitTo}.` });
    }
    c.output("out", [[-1, -2, cells], [2, -2, cells]], { item: "minecraft:dried_kelp_block", description: "Loose dried kelp blocks leaving the two streams." });

    // Crafter clock at the head: two-tick pulses on both edges, wired to both trigger lines. A crafter
    // conducts power, so a long pulse would lock its feeding hopper too.
    crafterClock(c, crafterPeriod, running, [-9, -1, -3]);
    c.add(EdgeDetector).at([-6, -1, -3]);
    for (let x = -4; x <= 4; x++) {
      c.block(x === 0 ? B.repeater(1).signalTowards("east") : B.of("redstone_wire")).at([x, -1, -3]);
      c.block(solid()).at([x, -2, -3]);
    }
    for (const x of [-3, 4]) {
      c.block(B.of("redstone_wire")).at([x, -1, -2]);
      c.block(solid()).at([x, -2, -2]);
    }

    c.input("in", [[2, ly, -1], [3, ly, -1], [4, ly, -1], [4, ly + 1, -1]], { item: kelp, description: "Loose kelp into the inlet pocket east of the lane." });
    c.input("fuelWest", [-1, ly, -1], { item: fuel, description: "Fuel into the hopper on top of the west fuel line." });
    c.input("fuelEast", [2, ly, 0], { item: fuel, description: "Fuel into the hopper on top of the east fuel line." });
    c.contract({ startup: "Fill both fuel lines. Align kelp on the pane seam.", full: "spill", mechanisms: ["water", "smelter", "crafter"],
      endpoints: { in: { role: "intake", item: kelp }, fuelWest: { role: "buffer", item: fuel },
        fuelEast: { role: "buffer", item: fuel }, smokers: { role: "probe" }, out: { role: "pickup" } } });
    const smokers = 2 * cells;
    c.crafts([{ from: "in", item: kelp, perCraft: 9 },
      ...["fuelWest", "fuelEast"].map(from => ({ from, item: fuel, perCraft: 4.5 / itemsPerFuel }))],
      "out", { output: "minecraft:dried_kelp_block", maxCraftsPerHour: smokers * 720 / 9 },
      "estimate", "Both rows have fuel. The model pools the two fuel inputs.");
    if (exit) c.craftOverflow("in", "overflow");
    if (buffer > 0) c.note(`Each smoker holds ${stackStacksPerSmoker(buffer)} stacks of kelp in its column (${buffer} barrel(s)): ${((stackStacksPerSmoker(buffer) * 64) / 720).toFixed(1)} hours of smoking.`);
    c.note(`Crafter clock: a pulse every ${crafterPeriod} game ticks, saved ${running ? "running" : "off (flip its lever to start)"}. A crafter with less than nine dried kelp does nothing when fired.`);
  },
);

/** A barrel in a smoker's column; the hopper above it makes 27 + 5 stacks. */
const BARREL = () => B.of("barrel", { facing: "up", open: false });

function crafterClock(c: ComponentBuilder, period: number, running: boolean, at: Vec3) {
  c.add(TorchClock, { period: 2 * period, on: running }).at(at);
  // TorchClock publishes its start control when stopped. The same lever stops a running layer.
  if (running) {
    const stopped = TorchClock.instantiate({ period: 2 * period, on: false });
    c.group("clockLever", stopped.groups!.get("clockLever")!.map(p => add(at, p)));
  }
}

/** From the tap down to the smoker. Its output hopper must not pull from a test stand-in. */
function smokerColumn(c: ComponentBuilder, x: number, z: number, t: number, exit: "east" | "west" | "south", last: boolean, underFuelChest = false) {
  const column: Vec3[] = [];
  for (let y = 1; y <= 1 + t; y++) {
    const cell = c.block(y % 2 === 1 ? B.hopper().outputTo("down") : BARREL()).at([x, y, z]);
    column.push(cell.pos);
    if (y === 1) c.group("smokerInputs", cell);
    if (y % 2 === 0) c.group("smokerBarrels", cell);
    // The west double chest also spans the first tap. The fuel test primes both halves' down hoppers.
    else if (underFuelChest && y > 1) c.group("fuelHeader", cell);
  }
  const smoker = c.block(B.of("smoker", { facing: x === 0 ? "west" : "east", lit: false })).at([x, 0, z]);
  c.group("smokers", smoker);
  column.push(smoker.pos);
  c.group("smokerColumns", column);
  if (last) c.group("lastColumn", column);
  c.group("smokerOutputs", c.block(B.hopper().outputTo(exit)).at([x, -1, z]));
}

/** Return tests count all stock in the module. Production counts its transport, including inlet chests.
 * In a stack only the shared collection columns belong to the transport outside the layers. */
export function smokerInventory(c: ComponentBuilder, layer = false) {
  c.group("smokerInventory", c.cells(b => ["minecraft:hopper", "minecraft:smoker", "minecraft:barrel"].includes(b.id)));
  if (!layer) c.group("smokerTransport", c.cells(b => b.id === "minecraft:hopper" || b.id === "minecraft:chest"));
}

/**
 * One layer of a `SmokerStack`, in its own frame: lane, fuel and output lines run along +z over
 * cells 0 … cells-1, the inlet pocket sits at z=-1, the exit and the crafters at z=cells.
 *
 *   x:   -1           0 / 1                 2
 *   y2   wall         lane (two-wide)       wall
 *   y1   fuel line    input hoppers         fuel line
 *   y0   fuel branch  smokers               fuel branch
 *   y-1  (transfer)   output lines          (transfer)
 *
 * Fuel enters through hoppers on top of both fuel lines at z=0. Below the last branch hopper (z =
 * cells-1) a transfer hopper pulls fuel down to the next layer, which the stack turns around so that
 * this cell becomes its z=0. In the same way the exit at z=cells drops kelp into the next layer's inlet.
 * Each output line ends in a crafter at z=cells that puts its blocks into the stack's column at z=cells+1.
 * The column cells (x = 0 and 1 at z = -2 and z = cells+1) belong to the stack.
 *
 * `buffer`: barrels between the lane and each input hopper, each with a hopper above it (27 + 5 stacks per
 * smoker and barrel). The lane, the inlet and the exit gates move up two rows per barrel; the tap hopper under
 * the lane fills the top barrel, the input hopper under the bottom barrel feeds the smoker. The fuel entry at
 * z=0 becomes a hopper column as high as the barrels, so the transfer from the layer above still lands on it.
 */
const StackLayer = component(
  {
    name: "SmokerStackLayer",
    description: "One layer of a smoker stack: two smoker rows under a kelp lane, fuel lines on both sides, crafters at the exit end.",
    status: "draft",
    params: { cells: 12, exit: true, transfer: true, crafterPeriod: 16, buffer: 0, running: true, exitTo: 4, lid: true },
  },
  (c, { cells, exit, transfer, crafterPeriod, buffer, running, exitTo, lid }) => {
    const solid = () => c.materialBlock(M.wall);
    const L = cells;
    // Rows the barrels add; the lane's row
    const t = 2 * buffer;
    const ly = 2 + t;
    // Inlet slice. Kelp falls into the far pocket cell from above; items bounced up out of the open
    // pocket and over its walls (half the harvest lost), so the two inner pocket cells have a lid.
    seamInlet(c, [0, ly, -1], [1, ly, -1], 1);
    if (lid) for (const x of [2, 3]) c.block(solid()).at([x, ly + 1, -1]);
    c.block(solid()).at([-1, ly, -1]);
    c.block(solid()).at([0, ly - 1, -1]);
    for (const x of [-1, 0, 1, 2]) c.block(solid()).at([x, t, -1]);
    c.block(solid()).at([-1, ly - 1, -1]);
    for (let z = 0; z < L; z++) {
      const wet = Math.floor((z + 1) / 8) % 2;
      for (const x of [0, 1]) {
        if (x !== wet) c.block(B.of("glass_pane")).at([x, ly, z]);
        else if ((z + 1) % 8 === 0) c.block(B.water()).at([x, ly, z]);
        else c.keepClear([x, ly, z]);
        smokerColumn(c, x, z, t, "south", !transfer && x === 0 && z === L - 1, x === 0 && z === 0);
      }
      for (const ox of [-1, 2]) {
        if (z === 0) for (let y = 2; y <= ly; y++) {
          const entry = c.block(B.hopper().outputTo("down")).at([ox, y, z]);
          c.group("smokerFuel", entry);
          c.group("fuelHeader", entry);
        }
        else c.block(solid()).at([ox, ly, z]);
        c.group("smokerFuel", c.block(B.hopper().outputTo("south")).at([ox, 1, z]));
        const branch = c.block(B.hopper().outputTo(ox < 0 ? "east" : "west")).at([ox, 0, z]);
        c.group("smokerFuel", branch);
        c.group("fuelBranches", branch);
        if (transfer && z === L - 1) c.group("smokerFuel", [ox, -1, z]);
        c.block(transfer && z === L - 1 ? B.hopper().outputTo("down") : solid()).at([ox, -1, z]);
      }
    }
    c.accept("hopper-wall", [2, ly, 0], "items in the inlet pocket slide west along it, towards the waterlogged chest");
    c.accept("hopper-wall", [-1, ly, 0], "items ride the seam between the lane halves, a block away from this fuel hopper");
    // Exit end: crafters under the exit stream, triggered from the west by a local clock
    // Each crafter puts its blocks into a hopper that passes them to the stack's column one block further out.
    // The column is no wall: below its rim a hopper is only a narrow funnel, and items slip past it.
    for (const x of [0, 1]) {
      c.group("blockCrafters", c.block(B.of("crafter", { orientation: "south_up", triggered: false, crafting: false })).at([x, -1, L]));
      c.group("blockEntries", c.block(B.hopper().outputTo("south")).at([x, -1, L + 1]));
      c.block(solid()).at([x, ly, -2]);
    }
    smokerInventory(c, true);
    c.block(B.repeater(1).signalTowards("east")).at([-1, -1, L]);
    // The repeater's support (in a stack it is also the next layer's wall; the bottom layer has none)
    c.block(solid()).at([-1, -2, L]);
    for (let x = -4; x <= -2; x++) {
      c.block(B.of("redstone_wire")).at([x, -1, L]);
      c.block(solid()).at([x, -2, L]);
    }
    crafterClock(c, crafterPeriod, running, [-9, -1, L]);
    c.add(EdgeDetector).at([-6, -1, L]);
    for (let y = 1; y <= 1 + t; y++) c.block(solid()).at([-1, y, L]);
    if (!exit) {
      for (const x of [0, 1]) c.block(solid()).at([x, ly, L]);
      for (const x of [2, 3]) c.block(solid()).at([x, 1, L]);
      for (const x of [-1, 0, 1, 2]) c.block(solid()).at([x, 0, L]);
    } else {
      for (const x of [0, 1]) {
        c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([x, ly, L]);
        c.block(solid()).at([x, ly, L + 1]);
      }
      // Close the gate's sides and the roof of the exit stream: items flung through the gates must not get out
      for (const x of [-1, 2, 3, 4]) c.block(solid()).at([x, ly, L]);
      // The items fall through the gates into a stream at y=0 that runs east on the crafters. One level higher
      // it would run beside the last input hoppers, whose rims items slip under (only full blocks here, except
      // the last east branch hopper). With barrels the fall is longer: a shaft walled on all sides.
      for (const x of [0, 1]) for (let y = 1; y <= 1 + t; y++) c.keepClear([x, y, L]);
      for (const x of [2, 3]) c.block(solid()).at([x, 1, L]);
      for (let y = 2; y <= 1 + t; y++) {
        c.block(solid()).at([2, y, L]);
        for (const x of [0, 1]) c.block(solid()).at([x, y, L + 1]);
      }
      // `exitTo`: the stream runs east to x = exitTo (one source carries it seven cells), e.g. past the stack
      const E = exitTo;
      for (let x = -1; x <= E + 1; x++) c.block(solid()).at([x, 1, L + 1]);
      for (let x = 5; x < E; x++) c.block(solid()).at([x, 1, L]);
      c.block(B.water()).at([0, 0, L]);
      for (let x = 1; x <= E; x++) c.keepClear([x, 0, L]);
      for (const p of [[-1, 0, L], [E + 1, 0, L]] as const) c.block(solid()).at(p);
      for (let x = 3; x <= E; x++) c.block(solid()).at([x, 0, L - 1]);
      for (let x = -1; x <= E + 1; x++) c.block(solid()).at([x, 0, L + 1]);
      for (let x = 2; x < E; x++) c.block(solid()).at([x, -1, L]);
      c.accept("hopper-wall", [2, 0, L - 1], "the exit stream carries the items east, away from this branch hopper; the transfer to the next layer pulls from it, so it stays");
      // The drop into the next layer's inlet pocket, walled in: the items keep the stream's momentum
      c.keepClear([E, -1, L]);
      for (const p of [[E + 1, -1, L], [E, -1, L - 1], [E, -1, L + 1]] as const) c.block(solid()).at(p);
    }
  },
);

/** Stacks of kelp each smoker of a stack holds with `buffer` barrels: tap and input hoppers, the smoker's slot, barrels and their hoppers. */
export function stackStacksPerSmoker(buffer: number): number {
  return 5 + 1 + buffer * (27 + 5);
}

/**
 * A compact smoker bank: `layers` layers of `cells` cells stacked four blocks apart, every second one
 * turned around. Kelp runs through the layers as one long lane (the exit of each layer drops into the
 * inlet of the next). Fuel enters at the top layer and trickles down through transfer hoppers.
 * The crafters at both ends put their blocks into four hopper columns (x = 0 and 1, z = -2 and
 * z = cells+1) that leave at the bottom (`out`). Kelp the bottom layer cannot take leaves at `overflow`.
 *
 * `buffer`: barrels per smoker between the lane and the input hopper (see the layer); layers then stand 4 + 2 ×
 * buffer apart and the top layer's lane is at y = 2 + 2 × buffer. `running: false` saves the crafter clocks
 * off (one lever per layer). `overflowTo`: x where the bottom layer's surplus falls (4 … 7). `lid: false` leaves
 * the top layer's pocket open for a cover of the caller's own (e.g. a lift's exit cage). `merge`: one outlet per end,
 * ports `outEnd` and (more than one layer) `outHead`; `out` then lists both cells and carries no flow.
 *
 * Frame: the top layer's lane is at y=2 (plus the barrels' rows), its inlet pocket at x = 2…4, z = -1.
 */
export const SmokerStack = component(
  {
    name: "SmokerStack",
    description: "Smoker layers stacked as one long kelp lane; fuel from the top, blocks out at the bottom. Input: in (loose kelp), fuel. Output: out (dried kelp blocks), overflow (kelp).",
    status: "draft",
    params: { layers: 6, cells: 12, fuel: "minecraft:charcoal", itemsPerFuel: 8, crafterPeriod: 16, northGaps: [] as readonly number[], merge: false, buffer: 0, running: true, overflowTo: 4, lid: true },
  },
  (c, { layers, cells, fuel, itemsPerFuel, crafterPeriod, northGaps, merge, buffer, running, overflowTo, lid }) => {
    if (!Number.isSafeInteger(layers) || layers < 1) throw new Error("SmokerStack: use a positive integer for layers.");
    if (cells > SMOKERS_PER_LINE) throw new Error(`SmokerStack: an output line carries ${SMOKERS_PER_LINE} smokers; use cells ≤ ${SMOKERS_PER_LINE}.`);
    if (!Number.isSafeInteger(buffer) || buffer < 0) throw new Error("SmokerStack: buffer is a number of barrels per smoker, 0 or more.");
    const solid = () => c.materialBlock(M.wall);
    const L = cells;
    const t = 2 * buffer;
    const ly = 2 + t;
    // Layer pitch: a layer's lane lies right under the output lines of the layer above
    const P = 4 + t;
    for (let k = 0; k < layers; k++) {
      const y = -P * k;
      // The bottom layer's overflow may run further east (`overflowTo`); the top layer's pocket lid may be left out
      // (`lid: false`) where something else covers it
      const params = { cells, exit: true, transfer: k < layers - 1, crafterPeriod, buffer, running, exitTo: k === layers - 1 ? overflowTo : 4, lid: k > 0 || lid };
      const layer = k % 2 === 0 ? c.add(StackLayer, params).at([0, y, 0]) : c.add(mirrored(StackLayer), params).at([0, y, L - 1]).rotated(2);
      if (k === 0) layer.group("fuelPrefill", "fuelHeader");
    }
    // Top layer: nothing lies over its exit, and with most of the kelp passing the gates, items hopped over the
    // one-block stop wall (half the harvest on the ground). Wall and roof over the gates.
    for (const x of [0, 1]) for (const z of [L, L + 1]) c.block(solid()).at([x, ly + 1, z]);
    // Block columns, one block outside the layers' end walls: from the highest crafter down to below the bottom layer
    const bottom = -P * (layers - 1) - 2;
    // `northGaps`: heights where the x=0 column at the north end must leave a cell free for a neighbour;
    // the hopper above it passes its blocks east into the x=1 column, and the column starts again below.
    const gaps = new Set(northGaps);
    for (const [z, top] of [[L + 2, -1], [-3, -1 - P]] as const) {
      if (top < bottom) continue;
      for (const x of [0, 1]) {
        for (let y = top; y >= bottom; y--) {
          const north = z < 0 && x === 0;
          if (north && gaps.has(y)) continue;
          // `merge`: the x=0 column's bottom hopper passes its blocks into the x=1 column, one outlet per end
          const east = (north && gaps.has(y - 1)) || (merge && x === 0 && y === bottom);
          c.block(B.hopper().outputTo(east ? "east" : "down")).at([x, y, z]);
        }
      }
    }
    smokerInventory(c);
    // The cell above the far pocket cell too: kelp falls into the pocket from there
    c.input("in", [[2, ly, -1], [3, ly, -1], [4, ly, -1], [4, ly + 1, -1]], { item: kelp, description: "Loose kelp into the inlet pocket of the top layer." });
    c.input("fuel", [[-1, ly + 1, 0], [2, ly + 1, 0], [-1, ly, 0], [2, ly, 0]], { item: fuel, description: "Fuel onto or directly into the top layer's fuel hoppers." });
    c.contract({ startup: "Fill both fuel headers before feeding the upper layer.", full: "overflow", mechanisms: ["water", "smelter", "crafter"],
      endpoints: { in: { role: "intake", item: kelp }, fuel: { role: "intake", item: fuel }, overflow: { role: "pickup", item: kelp } } });
    const lastY = -P * (layers - 1) - 1;
    c.output("overflow", [overflowTo, lastY, layers % 2 === 1 ? L : -1], { item: kelp, description: "Kelp the bottom layer cannot take, falling down." });
    const smokers = 2 * cells * layers;
    if (!merge) {
      const outs: Vec3[] = [];
      for (const z of layers > 1 ? [L + 2, -3] : [L + 2]) for (const x of [0, 1]) outs.push([x, bottom - 1, z]);
      c.output("out", outs, { item: "minecraft:dried_kelp_block", description: "Dried kelp blocks leaving the four columns at the bottom." });
      c.crafts([{ from: "in", item: kelp, perCraft: 9 }, { from: "fuel", item: fuel, perCraft: 9 / itemsPerFuel }],
        "out", { output: "minecraft:dried_kelp_block", maxCraftsPerHour: smokers * 720 / 9 },
        "game-mechanic", `${smokers} smokers × 720 kelp/h; ${itemsPerFuel} items per ${fuel}`);
    } else {
      // One outlet per end: `outEnd` (z = cells + 2) takes the blocks of the layers not turned around (0, 2, …),
      // `outHead` (z = -3) those of the others
      const ends: Array<[string, Vec3, number]> = [["outEnd", [1, bottom - 1, L + 2], Math.ceil(layers / 2)]];
      if (layers > 1) ends.push(["outHead", [1, bottom - 1, -3], Math.floor(layers / 2)]);
      // Both outlets as one port too, for callers that only need the cells
      c.output("out", ends.map(([, cell]) => cell), { item: "minecraft:dried_kelp_block", optional: true, description: "Both outlets (the flow runs through outEnd and outHead)." });
      for (const [port, cell, k] of ends) {
        const n = 2 * cells * k;
        c.output(port, cell, { item: "minecraft:dried_kelp_block", description: `Dried kelp blocks of ${k} layer(s), leaving the column at z = ${cell[2]}.` });
        c.crafts([{ from: "in", item: kelp, perCraft: 9 }, { from: "fuel", item: fuel, perCraft: 9 / itemsPerFuel }],
          port, { output: "minecraft:dried_kelp_block", maxCraftsPerHour: n * 720 / 9, share: n / smokers },
          "estimate", `Shared kelp and fuel in proportion to the ${n} smokers on this outlet.`);
      }
    }
    c.craftOverflow("in", "overflow");
    if (buffer > 0) c.note(`Each smoker holds ${stackStacksPerSmoker(buffer)} stacks of kelp in its column (${buffer} barrel(s)): ${((stackStacksPerSmoker(buffer) * 64) / 720).toFixed(1)} hours of smoking.`);
    c.note(`Drop kelp into the inlet pocket and ${fuel.replace("minecraft:", "")} onto the two fuel hoppers of the top layer; blocks leave at the bottom.`);
  },
);

/**
 * A supply lane: loose items dropped into the inlet pocket ride a two-wide pane lane along +z and are
 * taken by tap hoppers under the lane at the cells in `taps` (under x=0, pointing `tapFacing`). The
 * first taps fill first; a hopper takes whole stacks, so a dropped inventory leaves the water at once.
 * Items no tap takes leave through two open fence gates at the end and fall down at x=4 (`overflow`).
 *
 * Frame: lane cells x = 0 and 1 at y=0, z = 0 … length-1; floor y=-1; inlet pocket x = 2…4 at z=-1.
 */
export const TapLane = component(
  {
    name: "TapLane",
    description: "Two-wide pane lane with tap hoppers and an overflow exit. Input: in (loose items). Outputs: tap0, tap1, …, overflow.",
    status: "draft",
    params: { length: 16, taps: [0] as readonly number[], tapFacing: "down" as "down" | "east" | "west" | "north" | "south", item: "minecraft:bone_block", perTap: 9_000 },
  },
  (c, { length, taps, tapFacing, item, perTap }) => {
    const solid = () => c.materialBlock(M.wall);
    const L = length;
    if (taps.some((z) => !Number.isInteger(z) || z < 0 || z >= L)) throw new Error(`TapLane: taps must be cells 0 … ${L - 1}.`);
    c.input("in", [[2, 0, -1], [3, 0, -1], [4, 0, -1], [4, 1, -1]], { item, description: "Loose items dropped into the inlet pocket." });
    seamInlet(c, [0, 0, -1], [1, 0, -1], 1);
    c.block(solid()).at([-1, 0, -1]);
    c.block(solid()).at([0, -1, -1]);
    for (const x of [0, 1]) c.block(solid()).at([x, 0, -2]);
    const tapSet = new Set(taps);
    for (let z = 0; z < L; z++) {
      const wet = Math.floor((z + 1) / 8) % 2;
      for (const x of [0, 1]) {
        if (x !== wet) c.block(B.of("glass_pane")).at([x, 0, z]);
        else if ((z + 1) % 8 === 0) c.block(B.water()).at([x, 0, z]);
        else c.keepClear([x, 0, z]);
        if (!(x === 0 && tapSet.has(z))) c.block(solid()).at([x, -1, z]);
      }
      for (const x of [-1, 2]) c.block(solid()).at([x, 0, z]);
    }
    taps.forEach((z, i) => {
      c.block(B.hopper().outputTo(tapFacing)).at([0, -1, z]);
      const d = DIR_VECTORS[tapFacing];
      c.output(`tap${i}`, [0 + d[0], -1 + d[1], z + d[2]], { item, description: `Tap ${i} at cell ${z}.` });
    });
    // Overflow exit
    for (const x of [0, 1]) {
      c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([x, 0, L]);
      c.block(solid()).at([x, 0, L + 1]);
    }
    c.block(B.water()).at([0, -1, L]);
    for (let x = 1; x <= 4; x++) c.keepClear([x, -1, L]);
    for (const p of [[-1, -1, L], [5, -1, L], [2, -1, L - 1], [3, -1, L - 1], [4, -1, L - 1], [-1, 0, L], [2, 0, L]] as const) c.block(solid()).at(p);
    for (let x = -1; x <= 5; x++) c.block(solid()).at([x, -1, L + 1]);
    for (let x = 0; x <= 3; x++) c.block(solid()).at([x, -2, L]);
    for (const p of [[5, -2, L], [4, -2, L - 1], [4, -2, L + 1]] as const) c.block(solid()).at(p);
    c.keepClear([4, -2, L]);
    c.output("overflow", [4, -2, L], { item, description: "Items no tap took, falling down." });
    c.contract({ startup: "Connect all taps and collect excess items.", full: "overflow", mechanisms: ["water"],
      endpoints: { in: { role: "intake", item }, overflow: { role: "pickup", item } } });
    if (taps.length) c.splitFlow("in", taps.map((_, i) => `tap${i}`), Math.min(perTap, hopperItemsPerHour(c.env)), "overflow");
    else c.passes("in", "overflow", Infinity, "estimate");
  },
);
