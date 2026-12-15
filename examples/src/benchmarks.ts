/**
 * Benchmarks of third-party farm designs on the test server.
 *
 * The schematics are not part of this repository (their designers own them).
 * Download them yourself and put them into the directory named by
 * REDSTACK_BENCHMARKS (default: examples/benchmarks/, which is git-ignored):
 *
 *   small-fast-kelp-farm.litematic         donut.build "Small Fast Kelp Farm"
 *   tnt-duper-cobblestone-farm.litematic   donut.build "TNT Duper Cobblestone Farm"
 *   kelp-farm-v2.litematic                 schemat.io tu7vbz, "kelp farm V2 /4 shulkers of kelp blocks per hour" by Fsaulpaugh
 *   tuff-deepslate-slab-crafter.litematic  shulkr.com, "Mauschu's Tuff and Deepslate Slab Crafter" (design Mauschu, schematic Shadow)
 *   tier-2-bonemeal-factory.litematic      "Tier 2 Bonemeal Factory" (file author: RavvixSMP)
 *
 * Run with: pnpm test:game:benchmarks [name...]
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { B, DIR_VECTORS, type ComponentType, type Dir, type Vec3, add, assembly, component, hopperItemsPerHour, key } from "@redstack/core";
import { Chest, ShulkerLoader } from "@redstack/stdlib";
import { readHopperMinecarts, schematicComponent } from "@redstack/nucleation";
import { type Action, type Scenario, scenario } from "@redstack/testing";
import { slabStreamFeed, slabStreamWindow } from "./tests/deep-water-distributor.js";

const DIR = process.env["REDSTACK_BENCHMARKS"] ?? resolve(import.meta.dirname, "../benchmarks");

function load(
  file: string,
  name: string,
  setup?: Parameters<typeof schematicComponent>[0]["setup"],
  exclude?: Parameters<typeof schematicComponent>[0]["exclude"],
): ComponentType {
  const path = resolve(DIR, file);
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch {
    throw new Error(`Benchmark schematic missing: ${path} (see examples/src/benchmarks.ts).`);
  }
  return schematicComponent({ name, bytes, format: "litematic", ...(setup ? { setup } : {}), ...(exclude ? { exclude } : {}) });
}

/** Positions of all blocks of the given ids in a resolved assembly. */
function positionsOf(blocks: Iterable<{ pos: Vec3; block: { id: string } }>, ...ids: string[]): Vec3[] {
  return [...blocks].filter((b) => ids.includes(b.block.id)).map((b) => b.pos);
}

/**
 * Small Fast Kelp Farm: kelp bone-mealed by four dispensers on an observer
 * clock, broken by a piston; the items float up to the AFK player.
 * Input: bone meal in the top double chest. Output: kelp into the player.
 */
export function kelpBenchmark(): Scenario {
  const Kelp = load("small-fast-kelp-farm.litematic", "SmallFastKelpFarm");
  const a = assembly("small-fast-kelp-farm", (f) => void f.add(Kelp)).resolve();
  const containers = positionsOf(a.blocks.values(), "minecraft:chest", "minecraft:hopper", "minecraft:dispenser");
  return scenario(a, {
    requires: ["items", "block-updates", "redstone", "fake-player"],
    // The items surface at the top and the water current carries them out
    // through the open fence gate; they land 1–3 blocks in front of the
    // farm, where the player stands on the ground. (A player inside the water
    // at the top is pushed out by the same current.) The farm's y=0 layer is
    // dug into the ground.
    world: { terrain: "flat", groundY: 0, afkSpot: [1, 1, 5] },
    durationTicks: 6_000,
    warmupTicks: 200,
    sampleEveryTicks: 600,
    // The schematic is a snapshot of a working farm: place it as saved, then
    // flip the lever like a player (it was saved switched off)
    placement: "strict",
    actions: [
      { type: "insert", at: [2, 3, 0], item: "minecraft:bone_meal", count: 27 * 64 },
      { type: "insert", at: [3, 3, 0], item: "minecraft:bone_meal", count: 27 * 64 },
      { type: "use", at: [2, 3, 4] },
    ],
    measure: { player: true, containers, items: ["minecraft:kelp", "minecraft:bone_meal"] },
    // Measured 2026-11-26: 18,000 bone meal/h in, ~15,800 kelp/h picked up
    // (the rest is in transit or lands just out of reach)
    expectations: [{ type: "rate-at-least", item: "minecraft:kelp", perHour: 15_000 }],
  });
}

/**
 * TNT Duper Cobblestone Farm: a TNT duper blows up a ring of cobblestone
 * generators; a water funnel and an item stream feed 145 storage chests.
 */
export function tntCobbleBenchmark(): Scenario {
  const Farm = load("tnt-duper-cobblestone-farm.litematic", "TntDuperCobblestoneFarm");
  const a = assembly("tnt-duper-cobblestone-farm", (f) => void f.add(Farm)).resolve();
  return scenario(a, {
    requires: ["items", "block-updates", "redstone", "fake-player"],
    durationTicks: 24_000,
    warmupTicks: 6_000,
    sampleEveryTicks: 2_000,
    placement: "strict",
    actions: [{ type: "use", at: [0, 8, 8] }],
    measure: { containers: positionsOf(a.blocks.values(), "minecraft:chest", "minecraft:hopper"), items: ["minecraft:cobblestone"] },
    expectations: [{ type: "no-ground-items" }],
  });
}

const KELP_ITEMS = ["minecraft:kelp", "minecraft:dried_kelp", "minecraft:dried_kelp_block", "minecraft:bone_meal", "minecraft:bone_block"];

/**
 * Kelp farm V2 (Fsaulpaugh): bone blocks are crafted into bone meal, four
 * dispensers grow the kelp, 60 smokers dry it, crafters press dried kelp
 * blocks. Bone blocks go into the top-left chests.
 */
export function kelpV2Benchmark(lever = false): Scenario {
  const Farm = load("kelp-farm-v2.litematic", "KelpFarmV2");
  const a = assembly("kelp-farm-v2", (f) => void f.add(Farm)).resolve();
  return scenario(a, {
    name: lever ? "kelp-farm-v2-levers" : "kelp-farm-v2",
    // Saved without the ground: the kelp needs a block below it
    world: { terrain: "flat" },
    requires: ["items", "block-updates", "redstone", "fake-player"],
    durationTicks: 24_000,
    warmupTicks: 6_000,
    sampleEveryTicks: 2_000,
    placement: process.env["REDSTACK_PLACEMENT"] === "updates" ? "with-updates" : "strict",
    actions: [
      ...[5, 6, 7, 8].map((x) => ({ type: "insert" as const, at: [x, 9, 3] as Vec3, item: "minecraft:bone_block", count: 27 * 64 })),
      // Historical three-lever experiment. This turns the dried-block clock off.
      ...(lever ? ([[12, 3, 18], [11, 9, 10], [12, 9, 11]] as Vec3[]).map((at) => ({ type: "use" as const, at })) : []),
    ],
    measure: { containers: positionsOf(a.blocks.values(), "minecraft:chest"), items: KELP_ITEMS },
  });
}

/**
 * Mauschu's Tuff and Deepslate Slab Crafter: 100 crafters (three in a row),
 * items carried by water, 25 shulker loaders. Raw blocks go into the input
 * chests (the row of double chests at y=8, z=12–13).
 */
export function slabCrafterBenchmark(lever = false, perHour = 20_000, durationTicks = 12_000, item = "minecraft:cobbled_deepslate"): Scenario {
  const Farm = load("tuff-deepslate-slab-crafter.litematic", "SlabCrafter");
  const a = assembly("slab-crafter", (f) => void f.add(Farm)).resolve();
  const slab = item === "minecraft:tuff" ? "minecraft:tuff_slab" : "minecraft:cobbled_deepslate_slab";
  return scenario(a, {
    name: lever ? `slab-crafter-lever${perHour === 20_000 ? "" : `-${perHour / 1000}k`}` : "slab-crafter",
    requires: ["items", "block-updates", "redstone", "fake-player"],
    durationTicks,
    warmupTicks: Math.min(6_000, durationTicks / 4),
    sampleEveryTicks: 1_000,
    placement: "strict",
    actions: lever ? [{ type: "use" as const, at: [32, 5, 4] as Vec3 }] : [],
    // Raw blocks thrown into the start of the top lanes, next to the waterlogged chest that is their source
    feeds: [{ at: [21, 8, 1], item, perHour }],
    measure: { containers: positionsOf(a.blocks.values(), "minecraft:chest", "minecraft:shulker_box"), items: [item, slab, "minecraft:shulker_box"] },
  });
}

/** Bypass the crafters. The control gives each floor hopper its own empty box to isolate the stream from the loaders. */
function slabLoaderStream(independentBoxes: boolean): Scenario {
  const taps: Vec3[] = [];
  const Farm = load("tuff-deepslate-slab-crafter.litematic", "SlabCrafter", undefined, (pos, block) => {
    if (!independentBoxes) return false;
    const [x, y, z] = pos;
    if (y < 4 || y > 5 || x > 18 || z < 3 || z > 21) return true;
    if (y !== 4 || !block.startsWith("minecraft:hopper") || ![4, 8, 12, 16, 20].includes(z)) return false;
    taps.push(pos);
    return true;
  });
  const a = assembly(independentBoxes ? "slab-stream-control" : "slab-loader-stream", (c) => {
    c.add(Farm).at([0, 0, 0]);
    for (const pos of taps) {
      const hopper = c.block(B.hopper().outputTo("down")).at(pos);
      c.block(B.of("minecraft:shulker_box")).below(hopper);
    }
  }).resolve();
  return scenario(a, {
    ...slabStreamWindow,
    placement: "strict",
    feeds: [{ at: [17, 5, 4], ...slabStreamFeed }],
    measure: { containers: positionsOf(a.blocks.values(), "minecraft:chest", "minecraft:shulker_box"), items: [slabStreamFeed.item] },
  });
}

/**
 * Fsaulpaugh's V2 on 26.3. The upper water lane receives 2,000 bone blocks/h.
 * Three runs: 17,056 ± 728 raw kelp/h in buffers or 600 ± 15 dried blocks/h in chests with coal.
 */
function kelpV2Throughput(dry: boolean): Scenario {
  const base = kelpV2Benchmark();
  const a = base.assembly;
  const blocks = [...a.blocks.values()];
  const fuel = blocks.filter((b) => {
    if (b.block.id !== "minecraft:hopper" || b.block.props["facing"] === "down") return false;
    const target = add(b.pos, DIR_VECTORS[b.block.props["facing"] as Dir]);
    return a.blocks.get(key(target))?.block.id === "minecraft:smoker";
  }).map((b) => {
    return { type: "insert" as const, at: b.pos, item: "minecraft:coal", count: 64 };
  });
  const item = dry ? "minecraft:dried_kelp_block" : "minecraft:kelp";
  return scenario(a, {
    name: dry ? "kelp-farm-v2-blocks" : "kelp-farm-v2-raw",
    placement: "strict", world: base.world, requires: base.requires,
    repeats: 3, durationTicks: dry ? 16_000 : 6_000, warmupTicks: dry ? 6_000 : 2_000, sampleEveryTicks: 1_000,
    actions: [
      ...(dry ? fuel : []),
      { type: "use", at: [11, 9, 10] }, { type: "use", at: [12, 9, 11] },
      // The saved powered repeater has no scheduled tick after strict placement.
      ...(dry ? [{ type: "set" as const, at: [11, 3, 20] as Vec3, block: "minecraft:repeater[delay=4,facing=south,powered=false]" }] : []),
    ],
    feeds: [{ at: [5, 11, 1], item: "minecraft:bone_block", perHour: 2_000, everyTicks: 120 }],
    measure: { containers: dry ? positionsOf(blocks, "minecraft:chest") : positionsOf(blocks, "minecraft:hopper", "minecraft:smoker", "minecraft:chest"), items: [item] },
    expectations: [{ type: "rate-at-least", item, perHour: dry ? 540 : 14_500 }],
  });
}

/** Adapt RavvixSMP's snapshot to Fabric 26.3. Three runs gained 8,089 ± 154 bone meal/h in stationary inventories. */
export function tier2BonemealBenchmark(roofOnly = false): Scenario {
  const bytes = readFileSync(resolve(DIR, "tier-2-bonemeal-factory.litematic"));
  const Farm = schematicComponent({ name: "Tier2BonemealFactory", bytes, format: "litematic",
    exclude: (pos) => roofOnly && pos[1] < 53,
    // Keep the hydraulic barriers. Nucleation 0.12.3 emits invalid SNBT for the instruction signs.
    includeBlockEntity: (_, block) => !block.startsWith("minecraft:oak_sign[") && !block.startsWith("minecraft:oak_wall_sign["),
  });
  const a = assembly(roofOnly ? "tier-2-compost-roof" : "tier-2-bonemeal-factory", (c) => void c.add(Farm)).resolve();
  const meal = "minecraft:bone_meal";
  // Waterlogged chests turn and align the drops on the seam between the two roof lanes.
  const corners: Vec3[] = [[18, 56, 24], [1, 56, 21]];
  const turns: Action[] = corners.map((at) => ({ type: "set", at, block: "minecraft:chest[waterlogged=true]" }));
  if (roofOnly) return scenario(a, {
    placement: "strict", requires: ["items", "block-updates", "composting"],
    durationTicks: 12_000, warmupTicks: 4_000, sampleEveryTicks: 2_000, repeats: 3, actions: turns,
    feeds: [{ at: [21, 56, 25], item: "minecraft:moss_block", perHour: 30_000, everyTicks: 80 }],
    measure: { items: [meal], containers: positionsOf(a.blocks.values(), "minecraft:hopper", "minecraft:chest") },
    expectations: [{ type: "rate-at-least", item: meal, perHour: 2_000 }],
  });
  const actions: Action[] = [...turns, ...readHopperMinecarts(bytes, "litematic").map((cart) => ({ type: "hopper-minecart" as const, ...cart }))];
  for (const { pos, block } of a.blocks.values()) {
    if (block.id !== "minecraft:dispenser") continue;
    const target = a.blocks.get(key(add(pos, DIR_VECTORS[block.props["facing"] as Dir])))?.block.id;
    if (target === "minecraft:moss_block") actions.push({ type: "insert", at: pos, item: meal, count: 256 });
    else if (target === "minecraft:oak_leaves" || (!target && ["north", "south"].includes(String(block.props["facing"])))) {
      actions.push({ type: "insert", at: pos, item: "minecraft:water_bucket", count: 1 });
    }
  }
  // This is the subtract comparator's reference chest, not the empty-box feed. Sixteen slots give signal 9.
  actions.push({ type: "insert", at: [19, 53, 27], item: "minecraft:shulker_box", count: 16, stack: 1 },
    { type: "use", at: [19, 21, 22] });
  return scenario(a, {
    placement: "strict", requires: ["items", "block-updates", "redstone", "fake-player", "composting"],
    durationTicks: 28_000, warmupTicks: 16_000, sampleEveryTicks: 2_000, repeats: 3, actions,
    measure: { items: [meal], containers: positionsOf(a.blocks.values(), "minecraft:hopper", "minecraft:chest", "minecraft:dropper",
      "minecraft:dispenser", "minecraft:shulker_box") },
    expectations: [{ type: "rate-at-least", item: meal, perHour: 7_000 }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "tier-2-bonemeal-factory": tier2BonemealBenchmark,
  "tier-2-compost-roof": () => tier2BonemealBenchmark(true),
  "slab-loader-stream": () => slabLoaderStream(false),
  "slab-stream-control": () => slabLoaderStream(true),
  "small-fast-kelp-farm": kelpBenchmark,
  "tnt-duper-cobblestone-farm": tntCobbleBenchmark,
  "kelp-farm-v2": () => kelpV2Benchmark(),
  "kelp-farm-v2-levers": () => kelpV2Benchmark(true),
  "kelp-farm-v2-blocks": () => kelpV2Throughput(true),
  "kelp-farm-v2-raw": () => kelpV2Throughput(false),
  "slab-crafter": () => slabCrafterBenchmark(),
  "slab-crafter-lever": () => slabCrafterBenchmark(true),
  "slab-crafter-lever-40k": () => slabCrafterBenchmark(true, 40_000, 36_000),
  "slab-crafter-lever-80k": () => slabCrafterBenchmark(true, 80_000, 24_000),
};

/** A hopper under a water stream, passing what lands in it straight down. */
const StreamTap = component({ name: "StreamTap", status: "game-tested", params: {} }, (c) => {
  const h = c.block(B.hopper().outputTo("down")).at([0, 0, 0]);
  c.input("in", h, { description: "items in the water above" });
  c.output("out", h.down);
  c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic");
});

/** Stream cells of the TNT farm (y=2 under the water at y=3, z=9), x=18 is packed ice under the sign */
const STREAM_X = [12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24];

/**
 * The TNT duper cobblestone farm with its storage hall replaced: hoppers
 * under the item stream (taps) feed shulker loaders whose position and
 * rotation the layout search chooses, with hopper routes from the router.
 * Each loader moves 9,000 items/h – the farm makes ~208,000/h, so the flow
 * model reports the taps as the bottleneck; the test measures what the
 * loaders actually pack.
 */
export function tntCobbleShulkerFarm(loaders = 4, maxNodes = 2_000, levels = 1) {
  const taps = STREAM_X.filter((_, i) => i % Math.ceil(STREAM_X.length / loaders) === 0).slice(0, loaders);
  const Farm = load("tnt-duper-cobblestone-farm.litematic", "TntDuperCobblestoneFarm", (c) => {
    c.output("stream", taps.map((x) => [x, 2, 9] as Vec3), {
      item: "minecraft:cobblestone",
      rate: { perHour: 208_000, basis: "measured", note: "benchmark of the original, 2 runs (docs/experiments/donut-benchmarks.md)" },
    });
  }, (pos, block) => pos[1] <= 2 && pos[0] >= 12 && /^minecraft:(chest|hopper)\b/.test(block));
  return assembly("tnt-cobble-shulker", (f) => {
    f.layout({ maxNodes, weights: { volume: 1, hoppers: 10 }, routeRadius: 4 + 6 * (levels - 1) });
    const farm = f.add(Farm).at([0, 0, 0]);
    for (const x of STREAM_X) {
      if (taps.includes(x)) {
        const tap = f.add(StreamTap).at([x, 2, 9]);
        f.connect(farm.port("stream"), tap.port("in"));
        const loader = f.add(ShulkerLoader).free({ within: { min: [4, -3 - 6 * (levels - 1), -2], max: [32, -3, 20] } });
        loader.to(Chest);
        f.route(tap.port("out"), loader.port("in"));
      } else {
        // Closed stream bed, or the water would pour down
        f.block(B.of("minecraft:glass")).at([x, 2, 9]);
      }
    }
  });
}

export function tntCobbleShulkerScenario(count = 4, maxNodes = 2_000, levels = 1): Scenario {
  const r = tntCobbleShulkerFarm(count, maxNodes, levels).resolve();
  const ours = [...r.blocks.values()].filter((b) => !b.instanceId.startsWith("TntDuperCobblestoneFarm"));
  const loaders = [...r.instances.values()].filter((i) => i.template.typeName === "ShulkerLoader");
  return scenario(r, {
    name: `tnt-cobble-shulker-${count}`,
    requires: ["items", "block-updates", "redstone", "fake-player"],
    durationTicks: 12_000,
    warmupTicks: 2_000,
    sampleEveryTicks: 2_000,
    placement: { strict: (id) => id.startsWith("TntDuperCobblestoneFarm") },
    actions: [
      ...loaders.map((l) => ({ type: "insert" as const, at: l.ports.get("boxes")!.absCells[0]!, item: "minecraft:shulker_box", count: 4, stack: 1 })),
      { type: "use", at: [0, 8, 8] },
    ],
    // Only what is packed: the boxes being filled and the chests of full boxes.
    // (Counting the hoppers too would add their filling-up as a rate.)
    measure: {
      containers: ours.filter((b) => /^minecraft:(chest|shulker_box)$/.test(b.block.id)).map((b) => b.pos),
      items: ["minecraft:cobblestone"],
    },
    expectations: [{ type: "rate-at-least", item: "minecraft:cobblestone", perHour: loaders.length * 8_500 }],
  });
}

scenarios["tnt-cobble-shulker-4"] = () => tntCobbleShulkerScenario(4);
scenarios["tnt-cobble-shulker-12"] = () => tntCobbleShulkerScenario(12, 4_000, 2);
