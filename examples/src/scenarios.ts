/**
 * In-game test scenarios for the standard library and the examples.
 * Run with: pnpm test:game [name...]
 */

import { B, type ResolveOptions, type Vec3, add, assembly } from "@redstack/core";
import {
  BatchHopper,
  Chest,
  Crafter,
  DoubleChest,
  FastShulkerLoader,
  HopperLine,
  ItemFilter,
  PatternCrafter,
  CrafterRow,
  PulseCounter,
  EdgeDetector,
  TorchClock,
  torchClockPeriod,
  type Recipe,
  ShulkerLoader,
  SculkListener,
  SettleChute,
  ShulkerUnloader,
  SmelterArray,
  SupplyChest,
  filledShulker,
  patternCrafterFeeds,
  streamJoints,
} from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";
import { cactusFarm, cactusRingFarm } from "./cactus-farm.js";
import { kelpFarm } from "./kelp-farm.js";
import { kelpTwin } from "./kelp-twin.js";
import { streamTest, waterRouteScenario } from "./item-stream.js";
import { distributorScenario } from "./deep-water-distributor.js";
import { compostBankScenario, compostCellScenario } from "./compost-bank.js";
import { waterComposterScenario } from "./water-composter.js";
import { carvingStationScenario } from "./pumpkin-carving-station.js";
import { elevatorBench, helixCorner, helixIntake, hubCycles, hubTest } from "./pumpkin-carving-hub-v2.js";
import { classicFilterRate, whitelistFullSpeed, whitelistRestart } from "./whitelist-scenarios.js";
import { compactMossScenario, compactMossReserveScenario, compactMossRestartScenario, compactMossStoppedScenario } from "./compact-moss.js";
import { clockScenario, extenderScenario, observerWireScenario } from "./signal-scenarios.js";

const CROPS = ["items", "block-updates", "random-ticks", "fake-player"] as const;

/**
 * Shears with damage 236 last 2 carvings. First Fabric run with the re-firing chute: 1,526 carved/h for 778 shears/h
 * (1.96 carvings a pair); the chute of 2026-12-13 stopped at once (0/h). The bounds: 80 % of that rate, and no more
 * shears than 0.55 per carving at that rate (a chute that drops while a pair still falls uses more).
 */
const BREAK_STORM = { damage: 236, minCarvedPerHour: 1_200, shearsPerHour: 840 };

/** Shears with damage 200 last 38 carvings: 4,500 / 38 = 118 an hour, and no more (a despawned spare adds to it) */
const SPARE_SHEARS_PER_HOUR = Math.ceil((1.03 * 4_500) / (238 - 200));

/**
 * The SettleChute alone, nobody taking its item: the chute drops the first item by itself (its torch clock fires while
 * the plate is empty), the item on the plate despawns after 6,000 game ticks, the plate releases and the dropper drops
 * the next one. Exactly one item lies there at any time, so the stock falls by one per item lifetime (about 6,040
 * game ticks with the release and the fall): five in 30,000 game ticks. An observer on the plate fired on both edges
 * and dropped two per lifetime; a torch clock that fired while an item still fell would drop more. mc-tick models
 * item entities, plates and the redstone; on Fabric the same holds (pumpkin-carving-station-shears).
 */
export function settleChuteIdleScenario() {
  const r = assembly("settle-chute-idle", (f) => void f.add(SettleChute).at([0, 0, 0])).resolve();
  const item = "minecraft:shears";
  const chest: Vec3 = [-1, 2, 1];
  const stock = [chest, [-1, 1, 1], [0, 1, 1]] as Vec3[];
  return scenario(r, {
    requires: ["items", "redstone", "block-updates"],
    world: { terrain: "flat", groundY: -3 },
    durationTicks: 30_000,
    sampleEveryTicks: 1_000,
    // As a player sets it up: the chest filled after building; nobody throws the first item
    actions: [{ type: "insert", at: chest, item, count: 27, stack: 1 }],
    measure: { containers: stock, items: [item] },
    expectations: [{ type: "stock-range", item, min: 22, max: 22, at: "end" }, { type: "no-ground-items", except: [[0, 0, 0]] }],
  });
}

/**
 * The SettleChute's pause lever (2026-12-13). The first item drops by itself and lies on the plate; then the lever is
 * switched on. `paused`: the item despawns after 6,000 game ticks, and for the 6,000 after it nothing drops: the
 * stock stays at 26. `resume`: paused until the item has despawned, then switched off with the plate empty: exactly
 * one more item drops and stays (it lives 6,000 game ticks, longer than the run). The lever is switched from the cell
 * north of it, beside the player's: from the AFK cell the operator aims past the plate's support; from the east a
 * ray to the lever hits the wall above it.
 */
export function settleChutePauseScenario(mode: "paused" | "resume") {
  const r = assembly(`settle-chute-${mode}`, (f) => void f.add(SettleChute).at([0, 0, 0])).resolve();
  const item = "minecraft:shears";
  const chest: Vec3 = [-1, 2, 1];
  const lever = [...r.blocks.values()].find((b) => b.block.id === "minecraft:lever")!.pos;
  const flip = { type: "use" as const, at: lever, from: [lever[0], lever[1], lever[2] - 1] as Vec3 };
  const stock = [chest, [-1, 1, 1], [0, 1, 1]] as Vec3[];
  const paused = mode === "paused";
  return scenario(r, {
    requires: ["items", "redstone", "block-updates"],
    world: { terrain: "flat", groundY: -3 },
    durationTicks: paused ? 12_000 : 3_000,
    sampleEveryTicks: 500,
    actions: [
      { type: "insert", at: chest, item, count: 27, stack: 1 },
      { type: "wait", ticks: 200 },
      flip,
      ...(paused ? [] : [{ type: "wait" as const, ticks: 6_500 }, flip]),
    ],
    measure: { containers: stock, items: [item] },
    expectations: paused
      ? [{ type: "stock-range", item, min: 26, max: 26 }, { type: "no-ground-items" }]
      : [{ type: "stock-range", item, min: 25, max: 26 }, { type: "stock-range", item, min: 25, max: 25, at: "end" }, { type: "no-ground-items", except: [[0, 0, 0]] }],
  });
}

/** A second discharge must work without touching the latch. The last 22 items must stay upstream. */
export function batchHopperScenario() {
  const r = assembly("batch-hopper", (c) => c.add(BatchHopper).at([0, 0, 0]).to(Chest)).resolve();
  const item = "minecraft:kelp";
  return scenario(r, {
    requires: ["items", "redstone", "block-updates"],
    durationTicks: 500, sampleEveryTicks: 100,
    actions: [23, 23, 22].flatMap((count) => [
      { type: "drop" as const, at: [0, 1, 0] as Vec3, item, count },
      { type: "wait" as const, ticks: 400 },
    ]),
    measure: { items: [item] },
    expectations: [{ type: "stock-range", item, min: 46, max: 46 }],
  });
}

/** HopperLine throughput: a full supply chest drains through 8 hoppers into a chest. */
export function hopperLineThroughput(): Scenario {
  const r = assembly("hopper-line-throughput", (f) => {
    f.add(SupplyChest).at([0, 1, 0]).to(HopperLine({ length: 8 })).to(Chest);
  }).resolve();
  return scenario(r, {
    durationTicks: 2400,
    warmupTicks: 200,
    sampleEveryTicks: 400,
    actions: [{ type: "insert", at: [0, 1, 0], item: "minecraft:cobblestone", count: 27 * 64 }],
    expectations: [{ type: "matches-flow-model", tolerance: 0.03 }, { type: "no-ground-items" }],
  });
}

/**
 * Router check: three supply chests at different heights, merged into one
 * chest by a solved hopper tree. A wall is in the way, and a decoy chest full
 * of dirt sits where a naive route would pass under it and drain it.
 */
export function hopperCollector(): Scenario {
  const r = assembly("hopper-collector", (f) => {
    const a = f.add(SupplyChest).at([0, 4, 0]);
    const b = f.add(SupplyChest).at([0, 3, 6]);
    const c = f.add(SupplyChest).at([5, 5, 8]);
    const store = f.add(Chest).at([9, 0, 3]);
    f.fill(B.stone(), [4, 0, 1], [4, 3, 5]);
    f.block(B.chest()).at([6, 2, 3]);
    f.collect([a.port("out"), b.port("out"), c.port("out")], store.port("in"));
  }).resolve();
  return scenario(r, {
    durationTicks: 2400,
    warmupTicks: 400,
    sampleEveryTicks: 400,
    actions: [
      { type: "insert", at: [0, 4, 0], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [0, 3, 6], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [5, 5, 8], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [6, 2, 3], item: "minecraft:dirt", count: 27 * 64 },
    ],
    measure: { items: ["minecraft:cobblestone", "minecraft:dirt"] },
    expectations: [
      { type: "matches-flow-model", tolerance: 0.03 },
      { type: "rate-at-most", item: "minecraft:dirt", perHour: 0 },
      { type: "no-ground-items" },
    ],
  });
}

/**
 * The rebuilt kelp farm with router-placed supply hoppers, against its flow
 * model. Placed strictly: block-by-block placement with updates sets off the
 * observer clock several times over, and the extra pulses make the piston
 * delete the water the kelp grows into (true for the original design too).
 */
export function kelpFarmScenario(mirror = false): Scenario {
  const r = kelpFarm(2, mirror).resolve();
  const m = (v: readonly [number, number, number]): [number, number, number] => (mirror ? [-v[0], v[1], v[2]] : [v[0], v[1], v[2]]);
  const containers = [...r.blocks.values()]
    .filter((b) => ["minecraft:chest", "minecraft:hopper", "minecraft:dispenser"].includes(b.block.id))
    .map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: 0, afkSpot: m([1, 1, 5]) },
    durationTicks: 6_000,
    warmupTicks: 400,
    sampleEveryTicks: 600,
    placement: "strict",
    actions: [
      { type: "insert", at: m([-1, 3, 1]), item: "minecraft:bone_meal", count: 27 * 64 },
      { type: "insert", at: m([3, 3, 3]), item: "minecraft:bone_meal", count: 27 * 64 },
      { type: "use", at: m([2, 3, 4]) },
    ],
    measure: { player: true, containers, items: ["minecraft:kelp", "minecraft:bone_meal"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.1 }],
  });
}

/**
 * Two kelp cores and their supply chests placed by the layout search, one
 * player for both. Levers and chests are found in the solved layout.
 */
export function kelpTwinScenario(): Scenario {
  const r = kelpTwin().resolve();
  const blocks = [...r.blocks.values()];
  const of = (id: string) => blocks.filter((b) => b.block.id === id).map((b) => b.pos);
  const player = r.instances.get("PlayerPickup#1")!.origin;
  return scenario(r, {
    requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: 0, afkSpot: player },
    durationTicks: 6_000,
    warmupTicks: 400,
    sampleEveryTicks: 600,
    placement: "strict",
    actions: [
      ...[...r.instances.values()]
        .filter((i) => i.template.typeName === "SupplyChest")
        .map((i) => ({ type: "insert" as const, at: i.origin, item: "minecraft:bone_meal", count: 27 * 64 })),
      ...of("minecraft:lever").map((at) => ({ type: "use" as const, at })),
    ],
    measure: {
      player: true,
      containers: [...of("minecraft:chest"), ...of("minecraft:hopper"), ...of("minecraft:dispenser")],
      items: ["minecraft:kelp", "minecraft:bone_meal"],
    },
    expectations: [{ type: "matches-flow-model", tolerance: 0.1 }],
  });
}

/** Separate the place and shear by more than the sensor cooldown. Count each phase independently. */
function dustTuning(shear: boolean): Scenario {
  const r = assembly(shear ? "sculk-dust-tuning" : "sculk-dust-place", (f) => {
    f.add(SculkListener, { tuning: "dust" }).at([0, 0, 0]);
    f.block(B.of("stone")).at([0, 0, 1]);
    f.block(B.dropper().outputTo("east")).at([1, 0, 0]);
    f.block(B.chest()).at([2, 0, 0]);
  }).resolve();
  const item = "minecraft:stone";
  const lookAt: Vec3 = [0.5, 0.5, 2];
  return scenario(r, {
    requires: ["fake-player", "redstone", "block-updates", "items"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 5] },
    durationTicks: 60, sampleEveryTicks: 20, warmupTicks: 0,
    actions: [
      { type: "wait", ticks: 40 },
      { type: "insert", at: [1, 0, 0], item, count: 8 },
      { type: "hold-use", lookAt, mainHand: "minecraft:pumpkin" },
      { type: "wait", ticks: 40 }, { type: "stop-use" },
      ...(shear ? [{ type: "hold-use" as const, lookAt, mainHand: "minecraft:shears" }] : []),
    ],
    measure: { containers: [[2, 0, 0]], items: [item] },
    expectations: [{ type: "stock-range", item, min: Number(shear), max: Number(shear), at: "end" }],
  });
}

/** Leave one slot one item short for 80 ticks. A premature break cannot deliver a full box. */
function cakeLoader(fast: boolean): Scenario {
  const r = assembly(fast ? "fast-shulker-loader-cake" : "shulker-loader-cake", (f) => {
    const reference = "minecraft:cake";
    const loader = (fast ? f.add(FastShulkerLoader, { reference }) : f.add(ShulkerLoader, { reference, compact: true })).at([0, 0, 0]);
    loader.to(Chest);
  }).resolve();
  const item = "minecraft:stone";
  const chest = r.instances.get("Chest#1")!.origin;
  return scenario(r, {
    durationTicks: 120, sampleEveryTicks: 20, warmupTicks: 0,
    actions: [
      { type: "wait", ticks: 40 },
      { type: "insert", at: fast ? [0, 1, -1] : [0, 2, 0], item: "minecraft:shulker_box", count: 2, stack: 1 },
      { type: "insert", at: [0, 0, 0], item, count: 1727 },
      { type: "wait", ticks: 80 },
      { type: "insert", at: [-1, 0, 0], item, count: 1 },
    ],
    measure: { containers: [chest], items: [item, "minecraft:shulker_box"] },
    expectations: [
      { type: "stock-range", item, min: 1728, max: 1728, at: "end" },
      { type: "stock-range", item: "minecraft:shulker_box", min: 1, max: 1, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

/** Force repeated box changes before a missed box can despawn. */
function boxSwaps(): Scenario {
  const r = assembly("fast-shulker-swaps", (f) => {
    f.add(FastShulkerLoader, { sealed: true, reference: "minecraft:cake" }).at([0, 0, 0]).to(DoubleChest);
    f.add(SupplyChest, { item: "minecraft:shulker_box", double: true }).at([0, 2, -1]);
  }).resolve();
  const item = "minecraft:pumpkin_seeds";
  const boxes = 48;
  return scenario(r, {
    durationTicks: 100, sampleEveryTicks: 20, warmupTicks: 0,
    actions: [
      ...[0, 1].map((x) => ({ type: "insert" as const, at: [x, 2, -1] as Vec3, item: "minecraft:shulker_box", count: 27, stack: 1 })),
      { type: "wait", ticks: 120 },
      ...Array.from({ length: boxes }, () => [
        { type: "insert" as const, at: [0, 0, 0] as Vec3, item, count: 1728 },
        { type: "wait" as const, ticks: 60 },
      ]).flat(),
    ],
    measure: { containers: [[0, -2, 2], [1, -2, 2]], items: [item] },
    expectations: [
      { type: "stock-range", item, min: boxes * 1728, max: boxes * 1728, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

/**
 * Shulker loader: three chests of cobblestone feed a hopper line into the
 * loader; full boxes go into a chest. Counted: cobblestone inside the boxes.
 */
export function shulkerLoaderScenario(): Scenario {
  const r = assembly("shulker-loader", (f) => {
    const loader = f.add(ShulkerLoader).at([0, 0, 0]);
    const line = f.add(HopperLine({ length: 3, exit: "down" }));
    line.attach("out", loader.port("in"));
    for (let i = 0; i < 3; i++) f.connect(f.add(SupplyChest).offsetFrom(line, [0, 1, -i]).port("out"), line.port("in"));
    f.connect(loader.port("out"), f.add(Chest).at([0, -2, 2]).port("in"));
  }).resolve();
  const supplies = [...r.instances.values()].filter((i) => i.template.typeName === "SupplyChest").map((i) => i.origin);
  return scenario(r, {
    durationTicks: 3 * 14_000,
    sampleEveryTicks: 2_000,
    actions: [
      ...supplies.map((at) => ({ type: "insert" as const, at, item: "minecraft:cobblestone", count: 27 * 64 })),
      { type: "insert", at: [0, 2, 0], item: "minecraft:shulker_box", count: 4, stack: 1 },
    ],
    measure: { items: ["minecraft:cobblestone", "minecraft:shulker_box"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.05 }, { type: "no-ground-items" }],
  });
}

/** Fast shulker loader: a supply chest above each filling hopper, two boxes. */
export function fastShulkerLoaderScenario(): Scenario {
  const r = assembly("fast-shulker-loader", (f) => {
    const loader = f.add(FastShulkerLoader).at([0, 0, 0]);
    for (const at of [[-1, 1, 0], [0, 1, 1]] as const) f.connect(f.add(SupplyChest).at(at).port("out"), loader.port("in"));
    loader.to(Chest);
  }).resolve();
  const chest = r.instances.get("Chest#1")!.origin;
  return scenario(r, {
    // Two chests hold exactly two boxes; end shortly after the second is full
    durationTicks: 14_200,
    sampleEveryTicks: 200,
    actions: [
      { type: "insert", at: [-1, 1, 0], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [0, 1, 1], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [0, 1, -1], item: "minecraft:shulker_box", count: 4, stack: 1 },
    ],
    // The box being filled and the chest of full boxes
    measure: { containers: [[0, 0, 0], chest], items: ["minecraft:cobblestone", "minecraft:shulker_box"] },
    expectations: [{ type: "rate-at-least", item: "minecraft:cobblestone", perHour: 17_000 }, { type: "no-ground-items" }],
  });
}

/** Shulker unloader: two full boxes in, items (and empty boxes) out into a double chest. */
export function shulkerUnloaderScenario(): Scenario {
  const r = assembly("shulker-unloader", (f) => {
    const unloader = f.add(ShulkerUnloader).at([0, 0, 0]);
    unloader.to(DoubleChest);
  }).resolve();
  const chest = r.instances.get("DoubleChest#1")!;
  return scenario(r, {
    durationTicks: 2 * 14_000,
    sampleEveryTicks: 2_000,
    actions: [
      { type: "insert", at: [0, 2, 0], item: filledShulker("minecraft:cobblestone"), count: 2, stack: 1 },
      // Let the hopper hand the boxes to the dispenser, then start it
      { type: "wait", ticks: 40 },
      { type: "use", at: [-1, 1, -1] },
    ],
    measure: { items: ["minecraft:cobblestone", "minecraft:shulker_box"], containers: chest.ports.get("in")!.absCells },
    expectations: [{ type: "rate-at-least", item: "minecraft:cobblestone", perHour: 8_500 }, { type: "no-ground-items" }],
  });
}

/**
 * Item filter: a chest of cobblestone then coal runs along a hopper line;
 * the filter under the line's second hopper must take all coal and nothing else.
 */
export function itemFilterScenario(): Scenario {
  const r = assembly("item-filter", (f) => {
    const supply = f.add(SupplyChest).at([0, 2, 0]);
    const line = f.add(HopperLine({ length: 4 })).rotated(1).at([0, 1, 0]);
    f.connect(supply.port("out"), line.port("in"));
    line.to(Chest);
    // The filter pulls from the line hopper above it (no port connection: it is a branch of the line)
    const filter = f.add(ItemFilter({ item: "minecraft:coal" })).at([1, 0, 0]);
    filter.to(Chest);
  }).resolve();
  const target = r.instances.get("Chest#2")!.origin;
  return scenario(r, {
    durationTicks: 6_000,
    sampleEveryTicks: 1_000,
    actions: [
      {
        type: "insert",
        at: [0, 2, 0],
        item: "minecraft:cobblestone",
        count: 6 * 64,
      },
      { type: "insert", at: [0, 2, 0], item: "minecraft:coal", count: 3 * 64 },
    ],
    measure: { containers: [target], items: ["minecraft:coal", "minecraft:cobblestone"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:coal", perHour: 1 },
      { type: "rate-at-most", item: "minecraft:cobblestone", perHour: 0 },
      { type: "no-ground-items" },
    ],
  });
}

/**
 * Four furnaces smelting cobblestone with coal: 4 × 360 stone/h. The lines
 * hand items down with priority to the first furnaces (a lower hopper pulls
 * whatever its upper one gets), so a furnace only gets input once the
 * buffers before it are full (~384 items each): long warm-up.
 */
export function smelterScenario(): Scenario {
  const r = assembly("smelter", (f) => {
    const s = f.add(SmelterArray({ count: 4 })).at([0, 0, 0]);
    for (const x of [0, 2]) f.connect(f.add(SupplyChest).at([x, 3, 0]).port("out"), s.port("in"));
    f.connect(f.add(SupplyChest({ item: "minecraft:coal" })).at([0, 2, 1]).port("out"), s.port("fuel"));
    s.to(Chest);
  }).resolve();
  return scenario(r, {
    durationTicks: 40_000,
    warmupTicks: 16_000,
    sampleEveryTicks: 4_000,
    actions: [
      { type: "insert", at: [0, 3, 0], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [2, 3, 0], item: "minecraft:cobblestone", count: 27 * 64 },
      { type: "insert", at: [0, 2, 1], item: "minecraft:coal", count: 27 * 64 },
    ],
    measure: { items: ["minecraft:stone"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.05 }, { type: "no-ground-items" }],
  });
}

/** Crafter: planks into chests – and never buttons, plates, sticks or crafting tables. */
export function crafterScenario(): Scenario {
  const r = assembly("crafter-chest", (f) => {
    const crafter = f.add(Crafter).at([0, 0, 0]);
    f.connect(f.add(SupplyChest({ item: "minecraft:oak_planks" })).at([0, 2, 0]).port("out"), crafter.port("in"));
    crafter.to(Chest);
  }).resolve();
  const wrong = ["minecraft:oak_button", "minecraft:oak_pressure_plate", "minecraft:stick", "minecraft:crafting_table", "minecraft:oak_slab"];
  return scenario(r, {
    durationTicks: 12_000,
    warmupTicks: 400,
    sampleEveryTicks: 1_200,
    actions: [{ type: "insert", at: [0, 2, 0], item: "minecraft:oak_planks", count: 27 * 64 }],
    measure: { items: ["minecraft:chest", ...wrong] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:chest", perHour: 900 },
      ...wrong.map((item) => ({ type: "rate-at-most" as const, item, perHour: 0 })),
      { type: "no-ground-items" },
    ],
  });
}

/** The PatternCrafter's switch: the lever on its clock (saved off) */
const CRAFTER_ON = { type: "use" as const, at: [-4, 0, -6] as Vec3 };

/** TorchClock: pulses counted by a dropper into a chest; pulses/h must match the period. */
export function torchClockScenario(period: number): Scenario {
  const r = assembly(`torch-clock-${period}`, (f) => {
    const clock = f.add(TorchClock({ period })).at([0, 0, 0]);
    f.connect(clock.port("out"), f.add(PulseCounter).at([3, 0, 0]).port("in"));
  }).resolve();
  const actual = torchClockPeriod(period);
  const perHour = 72_000 / actual;
  return scenario(r, {
    durationTicks: Math.min(4_000, actual * 400),
    warmupTicks: 200,
    sampleEveryTicks: 200,
    actions: [{ type: "use", at: [0, 1, 0] }],
    measure: { containers: [[4, 0, 0]], items: ["minecraft:cobblestone"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:cobblestone", perHour: perHour * 0.98 },
      { type: "rate-at-most", item: "minecraft:cobblestone", perHour: perHour * 1.02 },
    ],
  });
}

/**
 * Wire router: a TorchClock wired to a pulse counter two blocks up and to the
 * side, over a wall, past a hopper line it must not lock.
 */
export function wireScenario(): Scenario {
  const r = assembly("wire-clock-counter", (f) => {
    const clock = f.add(TorchClock({ period: 20 })).at([0, 0, 0]);
    const counter = f.add(PulseCounter).at([12, 2, 5]);
    for (let z = -2; z <= 8; z++) for (const y of [0, 1]) f.block(B.of("minecraft:stone")).at([7, y, z]);
    f.wire(clock.port("out"), counter.port("in"));
    // A hopper line beside the wire's way
    f.add(SupplyChest).at([4, 2, 2]).to(HopperLine({ length: 4 })).to(Chest);
  }).resolve();
  const lineChest = [...r.instances.values()].find((i) => i.id === "Chest#1")!.origin;
  return scenario(r, {
    durationTicks: 4_000,
    warmupTicks: 400,
    sampleEveryTicks: 400,
    actions: [{ type: "use", at: [0, 1, 0] }, { type: "insert", at: [4, 2, 2], item: "minecraft:stone", count: 27 * 64 }],
    measure: { containers: [[13, 2, 5], lineChest], items: ["minecraft:cobblestone", "minecraft:stone"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:cobblestone", perHour: 3_528 },
      { type: "rate-at-most", item: "minecraft:cobblestone", perHour: 3_672 },
      { type: "rate-at-least", item: "minecraft:stone", perHour: 8_800 },
    ],
  });
}

/** CrafterRow: four crafters, a chest of planks above each, a chest below each. */
export function crafterRowScenario(): Scenario {
  const r = assembly("crafter-row", (f) => {
    f.add(CrafterRow({ crafters: 4 })).at([0, 0, 0]);
    for (let i = 0; i < 4; i++) {
      f.block(B.chest()).at([2 * i, 2, 0]);
      f.block(B.chest()).at([2 * i, -3, 0]);
    }
  }).resolve();
  const wrong = ["minecraft:oak_button", "minecraft:oak_pressure_plate", "minecraft:stick", "minecraft:crafting_table", "minecraft:oak_slab"];
  return scenario(r, {
    durationTicks: 12_000,
    warmupTicks: 5_000,
    sampleEveryTicks: 1_000,
    actions: [
      ...[0, 2, 4, 6].map((x) => ({ type: "insert" as const, at: [x, 2, 0] as Vec3, item: "minecraft:oak_planks", count: 27 * 64 })),
      { type: "use", at: [-4, 2, -1] },
    ],
    measure: { containers: [0, 2, 4, 6].map((x) => [x, -3, 0] as Vec3), items: ["minecraft:chest", ...wrong] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:chest", perHour: 3_800 },
      ...wrong.map((item) => ({ type: "rate-at-most" as const, item, perHour: 0 })),
      { type: "no-ground-items" },
    ],
  });
}

/** Withhold one ingredient at one end. The common gate must stop both grids, then restart on refill. */
function pistonRow(resume: boolean): Scenario {
  const recipe = PatternCrafter.defaults.recipe;
  const r = assembly("piston-row", (c) => {
    const row = c.add(CrafterRow, { recipe, crafters: 2 }).at([0, 0, 0]);
    for (let i = 0; i < 2; i++) {
      for (const { face, item } of patternCrafterFeeds(recipe)) {
        const name = `in${i}_${face}`;
        const inlet = row.template.portView.get(name)!.cells[0]!;
        const supply = c.add(SupplyChest, { item }, name).at(add(inlet, [0, 1, 0]));
        c.connect(supply.port("out"), row.port(name));
      }
      const name = `out${i}`;
      const store = c.add(Chest, {}, name).at(row.template.portView.get(name)!.cells[0]!);
      c.connect(row.port(name), store.port("in"));
    }
  }).resolve();
  const fills = [...r.instances.values()].filter((i) => i.template.typeName === "SupplyChest").map((i) => ({
    type: "insert" as const, item: i.ports.get("out")!.item!, at: i.origin, count: 27 * 64,
  }));
  const withheld = fills.pop()!;
  return scenario(r, {
    name: resume ? "piston-row-resume" : "piston-row-starved",
    durationTicks: 8_000, warmupTicks: resume ? 2_000 : 0, sampleEveryTicks: 500,
    actions: [...fills, { type: "use", at: [-4, -1, -7] }, ...(resume ? [{ type: "wait" as const, ticks: 5_000 }, withheld] : [])],
    measure: { items: [recipe.result] },
    expectations: resume ? [{ type: "matches-flow-model", tolerance: 0.02 }, { type: "no-ground-items" }]
      : [{ type: "rate-at-most", item: "*", perHour: 0 }, { type: "no-ground-items" }],
  });
}

/** EdgeDetector behind a TorchClock: a pulse on both edges, so twice the clock's rate. */
export function edgeDetectorScenario(): Scenario {
  const r = assembly("edge-detector", (f) => {
    const clock = f.add(TorchClock({ period: 40 })).at([0, 0, 0]);
    const edges = f.add(EdgeDetector).at([3, 0, 0]);
    f.connect(clock.port("out"), edges.port("in"));
    f.connect(edges.port("out"), f.add(PulseCounter).at([5, 0, 0]).port("in"));
  }).resolve();
  return scenario(r, {
    durationTicks: 4_000,
    warmupTicks: 200,
    sampleEveryTicks: 200,
    actions: [{ type: "use", at: [0, 1, 0] }],
    measure: { containers: [[6, 0, 0]], items: ["minecraft:cobblestone"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:cobblestone", perHour: 3_528 },
      { type: "rate-at-most", item: "minecraft:cobblestone", perHour: 3_672 },
    ],
  });
}

/**
 * PatternCrafter: pistons from four supply chests (planks, cobblestone, iron,
 * redstone). Runs until the cobblestone runs out: the crafter must stop
 * cleanly, and the chest may hold nothing but pistons.
 */
export function patternCrafterScenario(resume = false, recipe: Recipe = PatternCrafter.defaults.recipe): Scenario {
  const supplies: Record<string, Vec3> = { west: [-7, 1, 0], north: [3, 1, -7], east: [7, 1, 0], south: [0, 1, 7] };
  let feeds: Record<string, string> = {};
  const r = assembly("pattern-crafter", (f) => {
    const crafter = f.add(PatternCrafter({ recipe })).at([0, 0, 0]);
    for (const feed of patternCrafterFeeds(recipe)) {
      feeds = { ...feeds, [feed.face]: feed.item };
      f.route(f.add(SupplyChest({ item: feed.item })).at(supplies[feed.face]!).port("out"), crafter.port(feed.face));
    }
    crafter.to(Chest);
  }).resolve();
  const chest = r.instances.get("Chest#1")!.origin;
  if (recipe.result === "minecraft:chest") {
    const wrongPlanks = ["minecraft:oak_button", "minecraft:oak_pressure_plate", "minecraft:stick", "minecraft:crafting_table", "minecraft:oak_slab"];
    return scenario(r, {
      name: "pattern-crafter-chest",
      durationTicks: 12_000,
      warmupTicks: 1_500,
      sampleEveryTicks: 500,
      actions: [
        ...Object.keys(feeds).map((face) => ({ type: "insert" as const, at: supplies[face]!, item: "minecraft:oak_planks", count: 27 * 64 })),
        CRAFTER_ON,
      ],
      measure: { containers: [chest], items: ["minecraft:chest", ...wrongPlanks] },
      expectations: [
        { type: "rate-at-least", item: "minecraft:chest", perHour: 3_200 },
        ...wrongPlanks.map((item) => ({ type: "rate-at-most" as const, item, perHour: 0 })),
        { type: "no-ground-items" },
      ],
    });
  }
  const wrong = ["minecraft:furnace", "minecraft:dispenser", "minecraft:dropper", "minecraft:lever", "minecraft:stone_pressure_plate", "minecraft:oak_slab", "minecraft:cobblestone_slab"];
  const fill = Object.entries(feeds).map(([face, item]) => ({
    type: "insert" as const,
    at: supplies[face]!,
    item,
    count: resume && item === "minecraft:cobblestone" ? 600 : 27 * 64,
  }));
  // Resume: little cobblestone, run until it is gone, then refill and measure
  const refill = { ...fill.find((a) => a.item === "minecraft:cobblestone")!, count: 27 * 64 };
  return scenario(r, {
    ...(resume ? { name: "pattern-crafter-resume" } : {}),
    durationTicks: resume ? 9_000 : 18_000,
    warmupTicks: resume ? 2_000 : 3_000,
    sampleEveryTicks: 500,
    actions: resume ? [...fill, CRAFTER_ON, { type: "wait", ticks: 12_000 }, refill] : [...fill, CRAFTER_ON],
    measure: { containers: [chest], items: ["minecraft:piston", ...wrong] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:piston", perHour: 1_500 },
      ...wrong.map((item) => ({ type: "rate-at-most" as const, item, perHour: 0 })),
      { type: "no-ground-items" },
    ],
  });
}

/** Survival measurement: 24 cactus columns, 4 in-game hours, 3 runs. */
function cactusSurvival(design: "row" | "ring", breaker: "fence" | "glass"): Scenario {
  const farm = design === "row" ? cactusFarm(24, breaker) : cactusRingFarm(24, breaker);
  return scenario(farm.resolve(), {
    name: `cactus-${design}-${breaker}`,
    requires: CROPS,
    durationTicks: 72_000 * 4,
    sampleEveryTicks: 24_000,
    repeats: 3,
    expectations: [{ type: "no-ground-items" }, { type: "no-stuck-hoppers" }],
  });
}

/** The default example farm against its own flow model. */
export function cactusFarm16(): Scenario {
  return scenario(cactusFarm(16).resolve(), {
    requires: CROPS,
    durationTicks: 72_000 * 4,
    sampleEveryTicks: 24_000,
    expectations: [{ type: "matches-flow-model", tolerance: 0.15 }, { type: "no-ground-items" }, { type: "no-stuck-hoppers" }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "observer-wire": observerWireScenario,
  "comparator-clock-1": () => clockScenario("comparator", 1),
  "comparator-clock-2": () => clockScenario("comparator", 2),
  "comparator-clock-3": () => clockScenario("comparator", 3),
  "comparator-clock-4": () => clockScenario("comparator", 4),
  "hopper-clock": () => clockScenario("hopper"),
  "pulse-extender": extenderScenario,
  "deep-water-distributor": distributorScenario,
  "compost-bank": compostBankScenario,
  "compost-cell": compostCellScenario,
  "water-composter": waterComposterScenario,
  "compact-moss": compactMossScenario,
  "compact-moss-single": () => compactMossScenario(184, false),
  "compact-moss-reserve": compactMossReserveScenario,
  "compact-moss-restart": compactMossRestartScenario,
  "compact-moss-stopped": compactMossStoppedScenario,
  "water-route": waterRouteScenario,
  ...Object.fromEntries(streamJoints.map((joint) => [`item-stream-${joint}`, () => streamTest(joint)])),
  "hopper-line-throughput": hopperLineThroughput,
  "hopper-collector": hopperCollector,
  "shulker-loader": shulkerLoaderScenario,
  "shulker-loader-cake": () => cakeLoader(false),
  "fast-shulker-loader-cake": () => cakeLoader(true),
  "fast-shulker-swaps": boxSwaps,
  "sculk-dust-place": () => dustTuning(false),
  "sculk-dust-tuning": () => dustTuning(true),
  "helix-corner": helixCorner,
  "hub2-elevator": elevatorBench,
  ...Object.fromEntries(Object.entries(hubCycles()).map(([mode, make]) => [`hub2-cycle-${mode}`, make])),
  "hub2-boxes": () => hubTest("boxes"),
  "hub2-output-full": () => hubTest("full"),
  "hub2-run": () => hubTest("run"),
  "hub2-hour": () => hubTest("hour"),
  "hub2-shift": () => hubTest("shift"),
  "hub2-day": () => hubTest("day"),
  "hub2-chunk-reload": () => hubTest("chunk-reload"),
  "hub2-server-restart": () => hubTest("server-restart"),
  "hub2-drain": () => hubTest("drain"),
  "hub2-first": () => hubTest("first"),
  "hub2-stuck": () => hubTest("stuck"),
  "hub2-storm": () => hubTest("storm"),
  "hub2-paused": () => hubTest("paused"),
  "hub2-operator": () => hubTest("operator"),
  "hub2-stop": () => hubTest("stop"),
  "hub2-idle": () => hubTest("idle"),
  "hub2-strays": () => hubTest("strays"),
  "hub2-intake-352": () => helixIntake(1),
  "hub2-intake-704-rounds": () => helixIntake(2),
  "hub2-intake-960": () => helixIntake(3),
  "shulker-unloader": shulkerUnloaderScenario,
  "fast-shulker-loader": fastShulkerLoaderScenario,
  "item-filter": itemFilterScenario,
  "whitelist-full-speed": whitelistFullSpeed,
  "whitelist-restart": whitelistRestart,
  "classic-filter-1": () => classicFilterRate(1),
  "classic-filter-2": () => classicFilterRate(2),
  smelter: smelterScenario,
  "crafter-chest": crafterScenario,
  "torch-clock-12": () => torchClockScenario(12),
  "torch-clock-20": () => torchClockScenario(20),
  "torch-clock-36": () => torchClockScenario(36),
  "torch-clock-100": () => torchClockScenario(100),
  "edge-detector": edgeDetectorScenario,
  wire: wireScenario,
  "crafter-row": crafterRowScenario,
  "piston-row-starved": () => pistonRow(false),
  "piston-row-resume": () => pistonRow(true),
  "pattern-crafter": () => patternCrafterScenario(),
  "pattern-crafter-resume": () => patternCrafterScenario(true),
  "pattern-crafter-chest": () =>
    patternCrafterScenario(false, { pattern: ["PPP", "P.P", "PPP"], key: { P: "minecraft:oak_planks" }, result: "minecraft:chest" }),
  "kelp-farm": () => kelpFarmScenario(),
  "batch-hopper": batchHopperScenario,
  "kelp-farm-mirrored": () => kelpFarmScenario(true),
  "kelp-twin": kelpTwinScenario,
  "settle-chute-idle": settleChuteIdleScenario,
  "settle-chute-paused": () => settleChutePauseScenario("paused"),
  "settle-chute-resume": () => settleChutePauseScenario("resume"),
  // These take a design variant (`redstack squeeze`) and pass it on to resolve()
  "pumpkin-carving-station": (v: ResolveOptions = {}) => carvingStationScenario(undefined, 6_000, v),
  // A palette restyles 25 blocks and decoration adds 9; the station must work the same
  "pumpkin-carving-station-deepslate": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 6_000, { ...v, palette: "deepslate", decor: true }), name: "pumpkin-carving-station-deepslate" }),
  // One hour: worn-out shears alone take 18.9 an hour; a spare that lies too long despawns and adds to it
  "pumpkin-carving-station-shears": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 72_000, v, 20), name: "pumpkin-carving-station-shears", repeats: 1, sampleEveryTicks: 6_000 }),
  // A carved pumpkin that the hopper under P takes too late lands on the guard: 240 an hour, far more than seen. The
  // seed loader's catchers must take every one; a seed box with one would never get full (2026-12-13).
  "pumpkin-carving-station-strays": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 12_000, v, undefined, { straysPerHour: 240 }), name: "pumpkin-carving-station-strays", repeats: 1 }),
  // The user's sequence: a spare taken by hand with free slots, the next ones taken before they land; then the
  // station must carve on without anyone pressing a button
  "pumpkin-carving-station-hand-pickup": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 6_000, v, 60, { handPickup: true }), name: "pumpkin-carving-station-hand-pickup", repeats: 1 }),
  // The chute starts stuck (plate empty, dropper triggered and full: an eaten edge) and the player's shears break
  // after 8 carvings; the chute must deliver pairs by itself (2026-12-13, despawn race)
  "pumpkin-carving-station-stuck-start": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 6_000, v, 60, { stuckStart: true }), name: "pumpkin-carving-station-stuck-start", repeats: 1 }),
  // Shears that break every 2 carvings: pairs are taken before they land again and again (the despawn race many
  // times over). A chute that waits for a release that never comes stops within seconds.
  "pumpkin-carving-station-break-storm": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 6_000, v, BREAK_STORM.shearsPerHour, { storm: BREAK_STORM }), name: "pumpkin-carving-station-break-storm", repeats: 1 }),
  // The spare shears at the two edges the blocks let a player stand at, after a stop of 6,500 game ticks (north; the
  // spare on the plate despawns once) or 13,000 (south: more than 10 minutes, it despawns twice), with shears that
  // break every 38 carvings (608 game ticks) and stray drops absorbed
  "pumpkin-carving-station-spares-south": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 12_000, v, SPARE_SHEARS_PER_HOUR, { spares: { edge: "south", idleTicks: 13_000, spareDamage: 200 } }), name: "pumpkin-carving-station-spares-south", repeats: 1 }),
  "pumpkin-carving-station-spares-north": (v: ResolveOptions = {}) => ({ ...carvingStationScenario(undefined, 12_000, v, SPARE_SHEARS_PER_HOUR, { spares: { edge: "north", idleTicks: 6_500, spareDamage: 200 } }), name: "pumpkin-carving-station-spares-north", repeats: 1 }),
  "cactus-row-fence": () => cactusSurvival("row", "fence"),
  "cactus-row-glass": () => cactusSurvival("row", "glass"),
  "cactus-ring-fence": () => cactusSurvival("ring", "fence"),
  "cactus-farm-16": cactusFarm16,
};
