/**
 * Sugar cane farm that turns its cane into paper (docs/experiments/sugar-cane-farm.md).
 *
 * Module (one layer, one column; x = 0 … 14 along the rows, z relative to the module's centre):
 * - z = ±1: mud with sugar cane on it. Mud, because cane grows on it (#substrate_overworld) like on dirt.
 * - z = 0: the water channel. Sources at both ends (x = 0, 14) flow to the middle, where an open fence gate at
 *   x = 7 holds the water back and lets items fall into a shaft below. No dry joints, where dropped items would stick.
 * - z = ±2: a piston at the cane's top height (y = 3) pushes the top block into the channel. The cane keeps two
 *   blocks and regrows its top at the same rate as from one. Each harvest is one item, which the piston head shoves
 *   over the channel (experiment `cane-top-push`: 22 of 24 items in the channel, the two others flew past a row end).
 * - z = ±3: stone with dust on top; the powered stone switches the pistons on both sides. Modules share these rows.
 * Cane needs no light (SugarCaneBlock.randomTick has no light check), so the layers stack 6 apart.
 * The channel is two lanes wide: with one lane, pushed cane often flew over it onto the far row's mud (5x3, first
 * planted run: 903 paper/h of about 1,480, most of the 35 loose items on mud).
 *
 * Clock: one TorchClock at the bottom feeds a torch tower west of the layers. In each layer an observer watching a
 * note block next to the tower turns each edge of the square wave into a 2-game-tick pulse along the layer's trunk.
 * A square wave would keep the pistons out half the time, in the cane's growth cell.
 *
 * Collection: the shafts of all modules drop onto a stream under the bottom layer that runs south to the hub:
 * a buffer chest, a crafter (3 sugar cane → 3 paper) and output chests.
 */

import { B, type ComponentBuilder, M, type Vec3, assembly } from "@redstack/core";
import { CrafterRow, FlatStream, type Recipe, TorchClock } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

/** Plants along a row; the gate sits in the middle */
export const ROW = 15;
const GATE = 7;
/** Module spacing across the rows (two cane rows, two lanes, two pistons, a shared dust row) */
export const MODULE = 7;
/** Layer spacing */
export const LAYER = 6;
/** The collector stream's dry joints (every 8th cell) must miss the shafts and the tap: at most 5 modules */
const MAX_MODULES = 5;
/** Torch clock period in game ticks; the edge detectors fire the pistons twice per period */
const CLOCK_PERIOD = 300;
/** Tower and clock: the tower's blocks sit at even heights, the layers' trunks at y = 6·layer + 4 */
const TOWER: Vec3 = [-2, 0, -8];
const CLOCK_Y = -14;
/** Sugar cane: one block per 16 random ticks; random tick speed 3 → 72,000 · 3 / 4096 / 16 per hour */
export const CANE_PER_PLANT_HOUR = (72_000 * 3) / 4096 / 16;
/** Measured in the farm (sugar-cane-farm-5x3, Fabric 26.3): 1,297 paper/h from 450 plants after start-up */
export const CANE_MEASURED = 2.88;

export const paperRecipe: Recipe = { pattern: ["SSS", "...", "..."], key: { S: "minecraft:sugar_cane" }, result: "minecraft:paper", count: 3 };

const stone = () => M.wall;

function supportedDust(f: ComponentBuilder, p: Vec3) {
  f.block(B.of("minecraft:redstone_wire")).at(p);
  f.block(M.support).at([p[0], p[1] - 1, p[2]]);
}

/** One layer of modules: rows, channels, pistons, dust rows, end walls, floor. Module k: lanes at z = 7k, 7k + 1. */
function buildLayer(f: ComponentBuilder, y0: number, modules: number, startHeight: number) {
  const zMin = -3;
  const zMax = MODULE * modules - 3;
  const lane = (z: number) => ((z % MODULE) + MODULE) % MODULE <= 1;
  // Floor, with shafts under the gates
  for (let x = -1; x <= ROW; x++) for (let z = zMin; z <= zMax; z++) if (!(x === GATE && lane(z))) f.block(stone()).at([x, y0 - 1, z]);
  for (let k = 0; k < modules; k++) {
    const zb = MODULE * k;
    for (let x = 0; x < ROW; x++) {
      // Two lanes: a cane pushed past the first lane lands in the second, not on the far row's mud
      for (const z of [zb, zb + 1]) {
        if (x === 0 || x === ROW - 1) f.block(B.water()).at([x, y0, z]);
        else if (x === GATE) f.block(B.of("minecraft:oak_fence_gate", { facing: "east", open: true, in_wall: false, powered: false })).at([x, y0, z]);
        else f.keepClear([x, y0, z]);
        for (let y = y0 + 1; y <= y0 + 4; y++) f.keepClear([x, y, z]);
      }
      for (const [z, pz, push] of [[zb - 1, zb - 2, "south"], [zb + 2, zb + 3, "north"]] as const) {
        f.block(B.of("minecraft:mud")).at([x, y0, z]);
        if (startHeight === 0) f.keepClear([x, y0 + 1, z]);
        for (let h = 1; h <= startHeight; h++) f.block(B.of("minecraft:sugar_cane", { age: 0 })).at([x, y0 + h, z]);
        for (let h = startHeight + 1; h <= 3; h++) f.keepClear([x, y0 + h, z]);
        // Piston column: water beside the mud next to the gate (the gate holds no water), stone, the piston
        f.block(x === GATE ? B.water() : stone()).at([x, y0, pz]);
        f.block(stone()).at([x, y0 + 1, pz]);
        f.block(stone()).at([x, y0 + 2, pz]);
        f.block(B.of("minecraft:piston", { facing: push, extended: false })).at([x, y0 + 3, pz]);
      }
    }
    // End walls
    for (const x of [-1, ROW]) for (let z = zb - 2; z <= zb + 3; z++) for (let y = y0; y <= y0 + 4; y++) f.block(stone()).at([x, y, z]);
  }
  // Dust rows between the modules (and at both outer edges): stone up to y0+3, dust on top, fed by a repeater at x = -1
  for (let k = 0; k <= modules; k++) {
    const z = MODULE * k - 3;
    for (let x = 0; x < ROW; x++) {
      for (let y = y0; y <= y0 + 2; y++) f.block(stone()).at([x, y, z]);
      supportedDust(f, [x, y0 + 4, z]);
    }
    for (let y = y0; y <= y0 + 3; y++) f.block(stone()).at([-1, y, z]);
    f.block(B.repeater(1).signalTowards("east")).at([-1, y0 + 4, z]);
    for (let y = y0; y <= y0 + 4; y++) f.block(stone()).at([ROW, y, z]);
  }
  // Trunk along the west side, a repeater halfway between two rows
  for (let z = zMin - 1; z <= zMax; z++) {
    if (z >= 0 && z % MODULE === 0) {
      f.block(B.repeater(1).signalTowards("south")).at([-2, y0 + 4, z]);
      f.block(stone()).at([-2, y0 + 3, z]);
    } else supportedDust(f, [-2, y0 + 4, z]);
  }
  // Edge detector next to the tower: note block, observer, the block it powers
  const t: Vec3 = [TOWER[0], y0 + 4, TOWER[2]];
  f.block(B.of("minecraft:note_block", { instrument: "harp", note: 0, powered: false })).at([t[0], t[1], t[2] + 1]);
  f.block(B.observer().watching("north")).at([t[0], t[1], t[2] + 2]);
  f.block(stone()).at([t[0], t[1], t[2] + 3]);
  return { zMin, zMax };
}

/** The farm: `modules` columns side by side, `layers` high, the hub south of the bottom layer */
export function sugarCaneFarm(modules = 5, layers = 3, outputChests = 2, startHeight = 1) {
  if (!Number.isSafeInteger(modules) || modules < 1 || modules > MAX_MODULES || !Number.isSafeInteger(layers) || layers < 1) {
    throw new Error(`sugarCaneFarm: use 1 … ${MAX_MODULES} modules side by side and a positive number of layers (extend in height).`);
  }
  return assembly(`sugar-cane-farm-${modules}x${layers}`, (f) => {
    let zMax = 0;
    for (let j = 0; j < layers; j++) zMax = buildLayer(f, LAYER * j, modules, startHeight).zMax;
    // Roof over the top layer
    const top = LAYER * layers - 1;
    for (let x = -1; x <= ROW; x++) for (let z = -3; z <= zMax; z++) f.block(stone()).at([x, top, z]);

    // Collection stream under the bottom layer, flowing south (−z) from the last module's shaft to the hub
    // It starts 5 cells north of the last lane, so that no dry joint (every 8th cell) lies under a shaft
    const zStart = MODULE * (modules - 1) + 6;
    const length = zStart + 7;
    const stream = f.add(FlatStream, { length, roof: false, end: true, taps: [length - 1], item: "minecraft:sugar_cane" }).rotated(2).at([GATE, -3, zStart]);
    const zTap = zStart - (length - 1);

    // Hub: buffer chest under the tap, a hopper into the crafter's feed, the crafter, output chests
    f.block(B.chest()).at([GATE, -5, zTap]);
    f.block(B.hopper().outputTo("down")).at([GATE, -6, zTap]);
    f.add(CrafterRow, { recipe: paperRecipe, crafters: 1, outputLock: true }).at([GATE, -8, zTap]);
    let y = -11;
    for (let i = 0; i < outputChests; i++) {
      f.block(B.chest()).at([GATE, y, zTap]);
      if (i < outputChests - 1) f.block(B.hopper().outputTo("down")).at([GATE, y - 1, zTap]);
      y -= 2;
    }

    // Clock and torch tower: blocks at even heights from the clock up to the top layer's trunk
    f.add(TorchClock, { period: CLOCK_PERIOD }).at([TOWER[0] - 3, CLOCK_Y, TOWER[2]]);
    const towerTop = LAYER * (layers - 1) + 4;
    for (let ty = CLOCK_Y; ty <= towerTop; ty += 2) {
      f.block(stone()).at([TOWER[0], ty, TOWER[2]]);
      if (ty < towerTop) f.block(B.of("minecraft:redstone_torch", { lit: false })).at([TOWER[0], ty + 1, TOWER[2]]);
    }

    const plants = 2 * ROW * modules * layers;
    f.delivers("minecraft:paper", plants * CANE_MEASURED, "measured", `${plants} plants × 2.88 cane/h: sugar-cane-farm-5x3 on Fabric, 1,297 paper/h after start-up (model 3.30)`);
    f.note(`${plants} sugar cane plants in ${layers} layer(s) of ${modules} module(s). Measured on Fabric (5 × 3): 1,297 paper/h, 2.88 cane per plant and hour.`);
    f.note("Place the water first (both ends of every lane, and beside the mud next to each gate), then the cane: cane breaks at once without water beside its mud. After a Litematica paste, replant cane that broke.", [0, 1, -1]);
    f.note("Empty the paper chests while the farm runs; when they are full the crafter stops and the cane waits in the buffer chest above it (1,728).", [GATE, -11, -6]);
    f.note("Start: flip this lever (piston clock) and the crafter's lever. The pistons fire twice per 15 s.", [TOWER[0] - 3, CLOCK_Y + 1, TOWER[2]]);
    // Where the operator looks: the paper chests and the two levers
    f.viewpoint([GATE, -11, zTap], "operator");
    for (const at of LEVERS) f.viewpoint(at, "operator");
  });
}

export default () => sugarCaneFarm();

/** Clock lever (piston clock) and the crafter row's clock lever */
export const LEVERS: readonly Vec3[] = [[TOWER[0] - 3, CLOCK_Y + 1, TOWER[2]], [GATE - 4, -6, -7]];
const OUTPUTS: readonly Vec3[] = [[GATE, -11, -6], [GATE, -13, -6]];

/**
 * The farm with every cane two blocks tall (no start-up), both clocks switched on: paper per hour into the output
 * chests (emptied at every sample, as an operator would), the cane waiting in the buffer chest.
 */
function farmScenario(modules: number, layers: number, hours: number): Scenario {
  // Built without cane: cane placed before the channels have filled breaks at once (first run: 4 of 5 plants gone,
  // only those next to a source stayed). The test plants it, two blocks tall, once the water has spread.
  const r = sugarCaneFarm(modules, layers, 2, 0).resolve();
  const plants = 2 * ROW * modules * layers;
  const planting: { type: "set"; at: Vec3; block: string }[] = [];
  for (let j = 0; j < layers; j++) {
    for (let k = 0; k < modules; k++) {
      for (let x = 0; x < ROW; x++) {
        for (const z of [MODULE * k - 1, MODULE * k + 2]) for (const h of [1, 2]) planting.push({ type: "set", at: [x, LAYER * j + h, z], block: "minecraft:sugar_cane" });
      }
    }
  }
  return scenario(r, {
    name: `sugar-cane-farm-${modules}x${layers}`,
    requires: ["items", "redstone", "block-updates", "random-ticks"],
    world: { afkSpot: [-10, -15, 0] },
    durationTicks: 30_000 + 72_000 * hours,
    warmupTicks: 30_000,
    sampleEveryTicks: 3_600,
    actions: [{ type: "wait", ticks: 40 }, ...planting, ...LEVERS.map((at) => ({ type: "use" as const, at }))],
    measure: { containers: [[GATE, -5, -6]], collect: OUTPUTS, items: ["minecraft:paper", "minecraft:sugar_cane"] },
    // The first ~20 minutes go into the crafter's slots (3 × 64); measure after that
    expectations: [{ type: "rate-at-least", item: "minecraft:paper", perHour: plants * CANE_MEASURED * 0.9 }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "sugar-cane-farm-5x3": () => farmScenario(5, 3, 2),
  "sugar-cane-farm-1x1": () => farmScenario(1, 1, 2),
};
