/**
 * Sugar cane → paper farm, version 2: a honey flying machine per layer sweeps across the cane lines and pushes
 * each top block into the water lane beside it (docs/experiments/sugar-cane-shuttle.md).
 *
 * Layer (y relative to the layer's soil, x along the machine's travel, z along the lines):
 * - Lines along z from -7 to 7: cane on dirt (14 plants; none at z = 0, under the machine's engine), then a lane
 *   two water cells wide, then the next line
 *   (x: …, cane, water, water, cane, …). Each cane line has water on both sides.
 * - Lanes: sources at z = 0 and -1 in both cells flow to both ends (with one source in the middle, items on it
 *   stayed: no current there; 30 of 900 in one pass); at z = ±8 an open fence gate holds the water back
 *   and the items fall through it. The shafts under the gates lie outside the swept area, so they pass straight
 *   down through the layers below, through their gates, onto the collectors under the bottom layer.
 * - The machine (stdlib `HoneyShuttle`) rests at the west dock (x = 0 … 3). Its lower row with the blades runs at
 *   the cane's top height (y = 3): it breaks the top block of every cane and pushes the item into the lane ahead.
 *   Cane kept at two blocks regrows its top at the full rate. Only the engine's upper row and the rear half's step
 *   pass above (y = 4, z = 0 and -1). With blades on the upper row the engine's lower row broke the middle block of
 *   the plants at z = 0 and 1, and their tops fell onto the stumps: 12 of 90 items lost in one pass.
 * - The next layer's floor is at y = 5: layers 6 apart. Above the engine's upper row it is glazed terracotta,
 *   which honey does not stick to.
 * Probe experiments (flying-machine-experiments.ts): with lanes two wide, 94 % of the items fell into the lanes
 * and the rest stayed in the field's end lane; one-wide lanes caught 56 % (the machine pushed the items on).
 *
 * Trips: a torch clock at each end (period 100 game ticks) feeds a torch tower beside the docks. Every edge
 * flips the trapdoor of each layer's dock; a machine docked there sets off. One trip takes about 10 game ticks
 * per block, so each machine sweeps back and forth with a pause of at most 2.5 s at each dock.
 *
 * Collection: two streams under the bottom layer (z = ±7) carry the items west to the hub: a channel along z,
 * a buffer chest, a crafter (3 sugar cane → 3 paper) and output chests.
 */

import { B, type ComponentBuilder, M, type Vec3, assembly, groupCells, hopperItemsPerHour } from "@redstack/core";
import { Chest, ChestTower, CrafterRow, FastShulkerLoader, FlatStream, HoneyShuttle, type Recipe, SupplyChest, TorchClock } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

/** Plants per line (z = -7 … 7 without 0, the engine's column) */
export const LINE = 14;
const HALF = 7;
export const LAYER = 6;
/** Torch clocks at the bottom of the towers; even, so that tower blocks sit at even heights */
const CLOCK_Y = -18;
const CLOCK_PERIOD = 100;
const HUB_X = -4;
/** Sugar cane: one block per 16 random ticks; random tick speed 3 → 72,000 · 3 / 4096 / 16 per hour */
export const CANE_PER_PLANT_HOUR = (72_000 * 3) / 4096 / 16;
/** Measured (sugar-cane-shuttle-20x3, Fabric 26.3, 3 h): 2,646 paper/h from 840 plants */
export const CANE_MEASURED = 3.15;
// Neighbor updates during construction can move just one half of the engine.
export const settlePlacement = { strict: (id: string) => id.includes("HoneyShuttle") };

export const paperRecipe: Recipe = { pattern: ["SSS", "...", "..."], key: { S: "minecraft:sugar_cane" }, result: "minecraft:paper", count: 3 };

const stone = () => M.wall;
const caneX = (i: number) => 6 + 3 * i;

function plantingCells(lines: number, layers: number, height: number) {
  const cells: Vec3[] = [];
  for (let j = 0; j < layers; j++) for (let i = 0; i < lines; i++) {
    for (let z = -HALF; z <= HALF; z++) if (z !== 0) {
      for (let h = 1; h <= height; h++) cells.push([caneX(i), LAYER * j + h, z]);
    }
  }
  return cells;
}

/** x of the east dock for n lines */
export function eastDock(lines: number): number {
  return 3 * lines + 8;
}

function buildLayer(f: ComponentBuilder, y: number, lines: number, soil: string, planted: boolean) {
  // The docks' trapdoors sit beside the towers: west at y + 3 (a torch), east at y + 4 (a block)
  const end = eastDock(lines);
  const isCane = (x: number) => x >= 6 && x <= caneX(lines - 1) && (x - 6) % 3 === 0;
  const isLane = (x: number) => x >= 4 && x <= caneX(lines - 1) + 2 && !isCane(x);
  for (let x = -1; x <= end; x++) {
    for (let z = -HALF - 2; z <= HALF + 2; z++) {
      const edge = Math.abs(z) === HALF + 2;
      const gate = isLane(x) && Math.abs(z) === HALF + 1;
      // Floor under the water and along the edges (|z| ≥ 8), none under the soil; holes under the gates (the shafts).
      // The edges close the layer below: items that the lane current carries through a gate drift one block outwards
      // as they fall, and without it they stayed in the pocket on the wall below and despawned (about 600/h).
      // Above the machine's upper row and step (z = 0, -1) of the layer below: glazed terracotta, which honey does not
      // stick to
      if ((isLane(x) || Math.abs(z) >= HALF + 1) && !gate) f.block(y > 0 && (z === 0 || z === -1) ? B.of("minecraft:white_glazed_terracotta", { facing: "north" }) : stone()).at([x, y - 1, z]);
      if (edge) {
        // Up to the next layer: pushed items landed on a wall three high (37 of 900 in one pass)
        for (const h of [0, 1, 2, 3, 4]) f.block(stone()).at([x, y + h, z]);
      } else if (isCane(x)) {
        if (Math.abs(z) === HALF + 1) {
          // The line's end, up to the next layer: items pushed out of the end plants hung on the edge of a wall three
          // high. Beside the blades (y + 3) glazed terracotta, which honey does not stick to.
          for (const h of [0, 1, 2, 4]) f.block(stone()).at([x, y + h, z]);
          f.block(B.of("minecraft:white_glazed_terracotta", { facing: "north" })).at([x, y + 3, z]);
        } else if (z === 0) {
          // No plant under the engine: a cane that regrew in the gap between the machine's two halves (open for a few
          // ticks each step) blocked it for good (sugar-cane-shuttle-20x3, first run: one machine of three after 70 min)
          f.block(stone()).at([x, y, z]);
        } else {
          f.block(B.of(soil)).at([x, y, z]);
          for (const h of [1, 2, 3]) {
            if (planted && h <= 2) f.block(B.of("minecraft:sugar_cane")).at([x, y + h, z]);
            else f.keepClear([x, y + h, z]);
          }
        }
      } else if (isLane(x)) {
        if (gate) {
          f.block(B.of("minecraft:oak_fence_gate", { facing: "east", open: true, in_wall: false, powered: false })).at([x, y, z]);
          f.keepClear([x, y - 1, z]);
        } else if (z === 0 || z === -1) f.block(B.water()).at([x, y, z]);
        else f.keepClear([x, y, z]);
      } else f.block(stone()).at([x, y, z]);
    }
  }
  // The machine's lower row (the blades) at the cane's top height
  f.add(HoneyShuttle, { travel: end - 4, front: HALF, back: HALF, westPowered: towerLit(y + 3), eastPowered: towerLit(y + 4) }).at([0, y + 3, 0]);
}

/**
 * With the clock off (its output low) the tower settles alternately: the torch on the bottom block is lit, the
 * block above it powered, the next torch off, … Built in that state: a torch that lights up while the farm is
 * pasted flips a dock's trapdoor and sends its machine off into the unfinished field.
 */
function towerLit(y: number): boolean {
  return y % 2 !== 0 ? ((y - (CLOCK_Y + 1)) / 2) % 2 === 0 : y > CLOCK_Y && towerLit(y - 1);
}

/** A torch tower from the clock at y = CLOCK_Y up to `top`: blocks at even heights, torches between */
function tower(f: ComponentBuilder, x: number, top: number) {
  for (let y = CLOCK_Y; y <= top; y += 2) {
    f.block(stone()).at([x, y, 0]);
    if (y + 1 <= top) f.block(B.of("minecraft:redstone_torch", { lit: towerLit(y + 1) })).at([x, y + 1, 0]);
  }
}

export function sugarCaneShuttle(lines = 20, layers = 3, outputChests: number | "boxes" = 2, soil = "minecraft:dirt", planted = false) {
  const packed = outputChests === "boxes";
  if (![lines, layers, packed ? 1 : outputChests].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Use positive whole line, layer and chest counts.");
  const measured = !planted && lines === 20 && layers === 3 && outputChests === 2 && soil === "minecraft:dirt";
  const basis = measured ? "measured" : "estimate";
  const extended = !packed && outputChests > 2;
  const suffix = (packed ? "-packed" : extended ? `-tower-${Math.ceil(outputChests / 2)}` : "") + (planted ? "-planted" : "");
  return assembly(`sugar-cane-shuttle-${lines}x${layers}${suffix}`, (f) => {
    const end = eastDock(lines);
    for (let j = 0; j < layers; j++) buildLayer(f, LAYER * j, lines, soil, planted);
    if (!planted) f.group("setupPlacements", plantingCells(lines, layers, 2));
    const top = LAYER * (layers - 1);

    // Collectors: under the shafts at z = ±8, flowing west (rotated: +z of the stream is -x); joints every 6 cells
    // under cane lines, never under a shaft
    for (const z of [-HALF - 1, HALF + 1]) {
      f.add(FlatStream, { length: end - HUB_X, roof: false, gate: true, item: "minecraft:sugar_cane", pitch: 6, phase: 3 }).rotated(1).at([end, -2, z]);
    }
    // Hub channel along z at x = HUB_X, y = -4: sources at both ends (under the collectors' gates), a gate in the
    // middle over the hub's hopper
    for (let z = -HALF - 2; z <= HALF + 2; z++) {
      for (const x of [HUB_X - 1, HUB_X + 1]) f.block(stone()).at([x, -4, z]);
      if (Math.abs(z) === HALF + 2) f.block(stone()).at([HUB_X, -4, z]);
      else if (Math.abs(z) === HALF + 1) f.block(B.water()).at([HUB_X, -4, z]);
      else if (z === 0) f.block(B.of("minecraft:oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([HUB_X, -4, z]);
      else f.keepClear([HUB_X, -4, z]);
      if (z !== 0) f.block(stone()).at([HUB_X, -5, z]);
    }
    f.block(B.hopper().outputTo("down")).at([HUB_X, -5, 0]);
    f.block(B.chest()).at([HUB_X, -6, 0]);
    f.block(B.hopper().outputTo("down")).at([HUB_X, -7, 0]);
    const row = f.add(CrafterRow, { recipe: paperRecipe, crafters: 1, outputLock: true }).at([HUB_X, -9, 0]);
    // Fit between the output lock and west dock clock, clear of the torch tower.
    const box: Vec3 = [HUB_X - 3, -15, 2];
    const spares: Vec3 = [box[0], box[1] + 2, box[2] - 1];
    const pickup: Vec3 = [box[0], box[1] - 2, box[2] + 2];
    if (packed) {
      const loader = f.add(FastShulkerLoader, { sealed: true, reference: "minecraft:cake", boxesReused: true }).at(box);
      f.route(row.port("out0"), loader.port("inSouth"));
      f.connect(f.add(SupplyChest, { item: "minecraft:shulker_box" }).at(spares).port("out"), loader.port("boxes"));
      loader.to(Chest({ item: "minecraft:paper", stackSize: 1728 }));
      f.group("packedPaper", pickup);
    } else if (extended) {
      // The clock occupies the old vertical route. Search beside its service side.
      const store = f.add(ChestTower, { levels: Math.ceil(outputChests / 2), item: "minecraft:paper" })
        .free({ rotations: [0, 2], within: { min: [HUB_X - 3, -13, 2], max: [HUB_X, -12, 4] } });
      f.route(row.port("out0"), store.port("in"));
    } else {
      const outputs: Vec3[] = [];
      for (let i = 0; i < outputChests; i++) {
        const y = -12 - 2 * i;
        f.block(B.chest()).at([HUB_X, y, 0]);
        outputs.push([HUB_X, y, 0]);
        f.label([HUB_X, y, 0], "minecraft:paper");
        if (i < outputChests - 1) f.block(B.hopper().outputTo("down")).at([HUB_X, y - 1, 0]);
      }
      f.receive("paper", outputs, [row.port("out0")], outputs.length * 27 * 64);
    }

    // Clocks and towers: west trapdoors at y = 3 + 6j beside the tower's torches, east trapdoors at y = 4 + 6j
    // beside its blocks
    f.add(TorchClock, { period: CLOCK_PERIOD }).at([-5, CLOCK_Y, 0]);
    tower(f, -2, top + 3);
    f.add(TorchClock, { period: CLOCK_PERIOD }).rotated(2).at([end + 4, CLOCK_Y, 0]);
    tower(f, end + 1, top + 4);

    const plants = LINE * lines * layers;
    const tested = planted && lines === 20 && layers === 8 && soil === "minecraft:dirt";
    const testedTower = tested && extended && Math.ceil(outputChests / 2) === 11;
    if (testedTower || tested && packed) {
      f.contract({
        startup: "Start the crafter before the two dock clocks.", full: "spill", endpoints: {},
        service: packed ? {
          hours: 5, reason: "Collect full boxes and return empties before the loader runs out.",
          measuredPickup: { counts: { "minecraft:paper": 19 * 1728 }, source: "Fabric: shuttle-packed-shift, docs/experiments/sugar-cane-shuttle.md" },
        } : { hours: 0.25, reason: "Visit before the bottom chest fills. Full tiers retain paper in their hoppers." },
      });
    }
    f.output("harvest", [HUB_X, -5, 0], { item: "minecraft:sugar_cane", rate: { perHour: plants * CANE_MEASURED,
      basis, note: "Net of field losses, sugar-cane-shuttle-20x3 on Fabric." } });
    f.input("collection", [HUB_X, -5, 0]);
    f.connect(f.port("harvest"), f.port("collection"));
    f.output("buffer", [HUB_X, -8, 0]);
    f.passes("collection", "buffer", hopperItemsPerHour(f.env), "game-mechanic");
    f.connect(f.port("buffer"), row.port("in0"));
    f.delivers("minecraft:paper", Math.round(plants * CANE_MEASURED), basis, `${plants} plants × 3.15 cane/h: sugar-cane-shuttle-20x3 on Fabric, 2,646 paper/h over 3 h (model 3.30)`);
    const output: Vec3 = packed ? pickup : [HUB_X, extended ? -11 : -12, 0];
    f.operate("Plant and prime", `Fill the lanes first. Plant ${plants} columns two blocks tall. Keep the engine strip clear.`, [
      { at: [caneX(0), 0, 1], label: "Soil", note: "Put sources at z = 0 and -1 in each lane. Wait for water beside every dirt block." },
      { at: [HUB_X, -9, 0], label: "Crafter", note: "Put one cane in each top slot. Disable the other six slots." },
      ...(packed ? [{ at: [box[0], box[1] + 1, box[2]] as Vec3, label: "Loader", note: "Place one empty box below this piston. Leave the cake whole." }] : []),
    ], { setupOnly: true });
    f.operate("Start the clocks", (packed ? "Stock 27 empty shulkers. " : "") + "Turn off the crafter lever, then both dock levers. Keep the whole field loaded.", [
      ...(packed ? [{ at: spares, label: "Empties", note: "Use undyed empty shulker boxes. Refill before the dispenser runs dry." }] : []),
      ...levers(lines).map((at, i) => ({ at, label: ["West dock", "East dock", "Crafter"][i]!, note: "Lever off runs this clock." })),
    ]);
    const collect = packed ? (tested ? "Take full boxes every five hours and return empties. " : "Take full boxes and return empties. ")
      : testedTower ? "Empty the paper chests every 15 minutes. " : "Empty the paper chests. ";
    f.operate("Collect and stop", collect + "Switch both dock levers on. Let the buffer drain and stop the crafter.", [
      { at: output, label: "Paper", note: packed ? "Take full shulkers here. Leave the partial box in the loader." : "Follow this output to the chests. Full storage stops the crafter, not the shuttles." },
    ]);
    // Where the operator looks: the paper chests and the three levers
    f.viewpoint(output, "operator");
    for (const at of levers(lines)) f.viewpoint(at, "operator");
  });
}

export default () => sugarCaneShuttle();

/** Storage target, not a measured harvest rate. Round up to full double chests. */
export function paperShift(lines: number, layers: number, hours: number, planted = false) {
  if (!(hours > 0 && Number.isFinite(hours))) throw new Error("Specify positive service hours.");
  const chests = Math.ceil(lines * layers * LINE * CANE_MEASURED * hours / (27 * 64));
  return sugarCaneShuttle(lines, layers, Math.max(2, chests), "minecraft:dirt", planted);
}

export const seven = () => paperShift(20, 7, 5, true);
export const eight = () => paperShift(20, 8, 5, true);
export const nine = () => paperShift(20, 9, 5, true);
export const packed = () => sugarCaneShuttle(20, 8, "boxes", "minecraft:dirt", true);

/** Both shuttle clock levers and the crafter row's clock lever */
export function levers(lines: number): Vec3[] {
  return [[-5, CLOCK_Y + 1, 0], [eastDock(lines) + 4, CLOCK_Y + 1, 0], [HUB_X - 4, -7, -1]];
}

/**
 * One harvest without growth: every cane set three blocks tall once the lanes have filled, both clocks on, then
 * `ticks` game ticks. Items in the hub (channel hopper, buffer chest, crafter, output chests) against the cane
 * blocks broken.
 */
function harvestOnce(lines: number, layers: number, ticks: number, soil = "minecraft:dirt"): Scenario {
  const r = sugarCaneShuttle(lines, layers, 2, soil).resolve();
  const planting = plantingCells(lines, layers, 3).map(at => ({ type: "set" as const, at, block: "minecraft:sugar_cane" }));
  return scenario(r, {
    name: `sugar-cane-shuttle-harvest-${lines}x${layers}${soil.endsWith("dirt") ? "" : `-${soil.replace("minecraft:", "")}`}`,
    requires: ["items", "redstone", "block-updates"],
    durationTicks: ticks,
    warmupTicks: 0,
    sampleEveryTicks: ticks,
    // The machines without block updates (they would start while being built), the rest with (water must flow)
    placement: settlePlacement,
    actions: [{ type: "wait", ticks: 60 }, ...planting, ...levers(lines).map((at) => ({ type: "use" as const, at }))],
    measure: { containers: [...r.blocks.values()].filter(b => /hopper|chest|crafter/.test(b.block.id)).map(b => b.pos), items: ["minecraft:sugar_cane", "minecraft:paper"] },
    // Subtract the three cane in the crafter at startup. Three cane make three paper.
    expectations: [{ type: "combined-stock", change: true, items: ["minecraft:sugar_cane", "minecraft:paper"],
      min: Math.ceil(LINE * lines * layers * 0.95), max: LINE * lines * layers }],
  });
}

/**
 * Growth at random tick speed 3: every cane set two blocks tall once the lanes have filled, all clocks on. Paper per
 * hour into the output chests (emptied at every sample, as an operator would) after a warm-up that fills the
 * crafter (3 × 64 cane) and the streams.
 */
function growth(lines: number, layers: number, hours: number): Scenario {
  const r = sugarCaneShuttle(lines, layers).resolve();
  const plants = LINE * lines * layers;
  const planting = groupCells(r, "setupPlacements").map(at => ({ type: "set" as const, at, block: "minecraft:sugar_cane" }));
  return scenario(r, {
    name: `sugar-cane-shuttle-${lines}x${layers}`,
    requires: ["items", "redstone", "block-updates", "random-ticks"],
    world: { afkSpot: [Math.round(eastDock(lines) / 2), LAYER * layers + 2, 0] },
    durationTicks: 36_000 + 72_000 * hours,
    warmupTicks: 36_000,
    sampleEveryTicks: 3_600,
    placement: settlePlacement,
    actions: [{ type: "wait", ticks: 60 }, ...planting, ...levers(lines).map((at) => ({ type: "use" as const, at }))],
    measure: { containers: [[HUB_X, -6, 0]], collect: groupCells(r, "paper"), items: ["minecraft:paper", "minecraft:sugar_cane"] },
    expectations: [{ type: "rate-at-least", item: "minecraft:paper", perHour: plants * CANE_PER_PLANT_HOUR * 0.85 }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "shuttle-tower-service": () => {
    const paper = "minecraft:paper";
    const r = assembly("shuttle-tower-service", f => {
      f.add(ChestTower, { levels: 2, item: paper }).at([0, 0, 0]);
    }).resolve();
    const bottom = groupCells(r, "bins").filter(p => p[1] === -2);
    const rest = groupCells(r, "towerStorage").filter(p => p[1] !== -2);
    const insert = (at: Vec3, count: number) => ({ type: "insert" as const, at, item: paper, count });
    return scenario(r, {
      requires: ["items", "block-updates"], durationTicks: 5000, sampleEveryTicks: 5000, warmupTicks: 0,
      actions: [...bottom.map(at => insert(at, 1728)), ...rest.filter(p => p[1] === -1).map(at => insert(at, 320)), insert([0, 0, 0], 320)],
      measure: { collect: bottom, containers: rest, items: [paper], groups: { bottom } },
      expectations: [
        { type: "stock-range", item: paper, min: 4416, max: 4416, at: "end" },
        { type: "stock-range", item: `${paper}@bottom`, min: 960, max: 960, at: "end" },
        { type: "no-stuck-hoppers" },
      ],
    });
  },
  "shuttle-packed-shift": () => {
    const r = packed().resolve();
    const box = "minecraft:shulker_box", item = "minecraft:paper";
    return scenario(r, {
      name: "shuttle-packed-shift", requires: ["items", "redstone", "block-updates", "random-ticks"],
      world: { afkSpot: [34, 50, 0], gamerules: { random_tick_speed: 3 } },
      durationTicks: 360000, sampleEveryTicks: 36000, repeats: 3, placement: settlePlacement,
      actions: [{ type: "insert", at: groupCells(r, "supplyBins")[0]!, item: box, count: 27, stack: 1 },
        ...levers(20).reverse().map(at => ({ type: "use" as const, at }))],
      measure: { containers: groupCells(r, "packedPaper"), items: [item, box] },
      expectations: [
        { type: "full-boxes", item, box, itemsPerBox: 1728 },
        { type: "stock-range", item: box, min: 18, max: 27, at: "end" },
        { type: "matches-flow-model", tolerance: 0.1 }, { type: "no-stuck-hoppers" },
      ],
    });
  },
  "shuttle-tower-drain": () => {
    // Reproduce the inventory left between tiers after a five-hour visit.
    // No new production. Only paper delivered to a chest counts.
    const item = "minecraft:paper";
    const r = assembly("shuttle-tower-drain", f => {
      f.add(ChestTower, { levels: 9, item }).at([0, 0, 0]);
    }).resolve();
    const feed = groupCells(r, "towerStorage").filter(p => r.blocks.get(p.join(","))!.block.id === "minecraft:hopper");
    return scenario(r, {
      durationTicks: 27000, sampleEveryTicks: 9000,
      actions: feed.map(at => ({ type: "insert", at, item, count: 320 })),
      measure: { collect: groupCells(r, "bins"), containers: [], items: [item], groups: { feed } },
      expectations: [
        { type: "stock-range", item, min: 5120, max: 5120, at: "end" },
        { type: "stock-range", item: `${item}@feed`, min: 0, max: 0, at: "end" },
        { type: "no-stuck-hoppers" },
      ],
    });
  },
  "shuttle-eight-growth": () => {
    const r = eight().resolve();
    return scenario(r, {
      name: "shuttle-eight-growth", requires: ["items", "redstone", "block-updates", "random-ticks"],
      world: { afkSpot: [34, 50, 0], gamerules: { random_tick_speed: 3 } },
      durationTicks: 90000, warmupTicks: 18000, sampleEveryTicks: 18000, repeats: 3,
      placement: settlePlacement,
      actions: levers(20).reverse().map(at => ({ type: "use" as const, at })),
      measure: { containers: [], collect: groupCells(r, "bins"), items: ["minecraft:paper"] },
      expectations: [{ type: "matches-flow-model", tolerance: 0.1 }, { type: "no-stuck-hoppers" }],
    });
  },
  "shuttle-output-tower": () => {
    const r = paperShift(20, 4, 5).resolve();
    const bins = groupCells(r, "bins");
    const bottom = Math.min(...bins.map(p => p[1]));
    const paper = "minecraft:paper";
    return scenario(r, {
      name: "shuttle-output-tower", requires: ["items", "redstone", "block-updates"],
      durationTicks: 2500, warmupTicks: 0, sampleEveryTicks: 500, repeats: 1,
      placement: settlePlacement,
      actions: [{ type: "insert", at: [HUB_X, -11, 0], item: paper, count: 256 }],
      measure: { containers: bins.filter(p => p[1] === bottom), items: [paper] },
      expectations: [{ type: "stock-range", item: paper, min: 256, max: 256, at: "end" }, { type: "no-stuck-hoppers" }],
    });
  },
  "sugar-cane-shuttle-harvest-6x1": () => harvestOnce(6, 1, 1200),
  "sugar-cane-shuttle-harvest-6x2": () => harvestOnce(6, 2, 1200),
  "sugar-cane-shuttle-harvest-20x3": () => harvestOnce(20, 3, 4800),
  "sugar-cane-shuttle-harvest-20x3-mud": () => harvestOnce(20, 3, 4800, "minecraft:mud"),
  "sugar-cane-shuttle-20x3": () => growth(20, 3, 3),
};
