/**
 * In-game scenarios for the raid farm (docs/designs/raid-farm.md, docs/experiments/raid-farm.md).
 *
 * S3, the drop sorter alone: `raid-sorter-stocked-*` run a fixed sequence through it and check each output's exact
 * contents; `raid-sorter-feed` feeds a farm-like mix at 1.5 times the farm's rate for 30 minutes (throughput, no
 * loss). Fabric only: mc-tick has no `set` action and no item feeds.
 *
 * The raids themselves (S1, S2, S4, S5) need raid mechanics, villagers and a fake player that drinks; they run
 * on Fabric with scripts/raid-farm-run.mjs.
 */

import { B, type ItemSlot, type Vec3, assembly } from "@redstack/core";
import { Chest, ComparatorClock } from "@redstack/stdlib";
import { type Action, type Scenario, scenario } from "@redstack/testing";
import { DropSorter, raidFarmModel } from "./raid-farm.js";

/** Per hour, 1.5 times what the farm delivers (model: 141 totems, 114 saddles, 791 redstone, 141 banners …) */
const MIX: Readonly<Record<string, number>> = {
  "minecraft:totem_of_undying": 212,
  "minecraft:saddle": 171,
  "minecraft:redstone": 1_187,
  "minecraft:white_banner": 212,
  "minecraft:glowstone_dust": 56,
  "minecraft:sugar": 56,
  "minecraft:spider_eye": 56,
  "minecraft:glass_bottle": 56,
  "minecraft:gunpowder": 56,
  "minecraft:stick": 113,
};
const UNSTACKABLE = ["minecraft:totem_of_undying", "minecraft:saddle"];

/**
 * A fixed, interleaved sequence of drops for the stocked bench: one slot each, in this order, repeated over 54 slots.
 * Unstackables follow stackables of every kind, and two unstackables follow each other.
 */
const SEQUENCE: ReadonlyArray<readonly [string, number]> = [
  ["minecraft:totem_of_undying", 1], ["minecraft:redstone", 6], ["minecraft:saddle", 1], ["minecraft:white_banner", 1],
  ["minecraft:glowstone_dust", 2], ["minecraft:totem_of_undying", 1], ["minecraft:totem_of_undying", 1], ["minecraft:stick", 2],
  ["minecraft:redstone", 5], ["minecraft:saddle", 1], ["minecraft:sugar", 1], ["minecraft:gunpowder", 1],
  ["minecraft:spider_eye", 1], ["minecraft:glass_bottle", 1], ["minecraft:redstone", 7], ["minecraft:white_banner", 1],
  ["minecraft:saddle", 1], ["minecraft:redstone", 4],
];
export const STOCK: readonly ItemSlot[] = Array.from({ length: 54 }, (_, slot) => ({ slot, id: SEQUENCE[slot % SEQUENCE.length]![0], count: SEQUENCE[slot % SEQUENCE.length]![1] }));
export function stockCount(item: string): number {
  return STOCK.filter((x) => x.id === item).reduce((n, x) => n + x.count, 0);
}

/**
 * The sorter with a double chest on each output and the trash clock, as in the farm. `stocked`: a double chest
 * above the input hopper holds `STOCK` (for mc-tick, which cannot spawn items).
 */
export function sorterBench(stocked = false) {
  const model = raidFarmModel();
  return assembly(stocked ? "raid-sorter-stocked" : "raid-sorter-bench", (f) => {
    const s = f.add(DropSorter, { perRaid: model.perRaid, raidsPerHour: model.raidsPerHour, trash: stocked ? "chest" : "lava" }).at([0, 0, 0]);
    // A single chest: the cell east of it carries the sorter's re-fire repeater
    f.add(Chest).attach("in", s.port("unstackables"));
    f.add(Chest).attach("in", s.port("redstone"));
    // A double chest above the input buffers the drops, as the kill floor's hoppers do in the farm (the stocked bench
    // fills it by `stockActions` once the build has settled; the fed bench feeds it)
    f.block(B.chest().with({ facing: "south", type: "right" })).at(STOCK_AT[0]);
    f.block(B.chest().with({ facing: "south", type: "left" })).at(STOCK_AT[1]);
    const clock = f.add(ComparatorClock, { delay: 2 }).at([8, -3, -4]);
    f.wire(clock.port("out"), s.port("clock"), { id: "TrashWire" });
  });
}

/** Input hopper, unstackables chest, redstone chest (assembly coordinates) */
export const SORTER_INPUT: Vec3 = [-1, 1, 0];
export const SORTER_UNSTACKABLES: Vec3 = [0, 0, 2];
export const SORTER_REDSTONE: Vec3 = [0, -5, 1];
/** The stocked bench's trash chest (instead of the lava) */
export const SORTER_TRASH: Vec3 = [0, -4, 6];

/**
 * The fed bench: a farm-like mix at 1.5 times the farm's rate for 30 minutes. The outputs are emptied at every
 * sample, as the shulker loaders would take them; routing is proven exactly by the stocked benches, this one checks
 * throughput and that nothing is lost or stuck.
 */
function feedScenario(): Scenario {
  const r = sorterBench().resolve();
  const items = Object.keys(MIX);
  const wanted = [...UNSTACKABLE, "minecraft:redstone"];
  return scenario(r, {
    name: "raid-sorter-feed",
    requires: ["items", "redstone", "block-updates"],
    durationTicks: 36_000,
    warmupTicks: 1_200,
    sampleEveryTicks: 2_000,
    repeats: 1,
    placement: "with-updates",
    actions: LEVERS,
    feeds: items.map((item) => ({ at: STOCK_AT[0], item, perHour: MIX[item]!, everyTicks: 20, into: "container" as const })),
    // Measured on Fabric: 94–95 % of the fed rate; the rest waits in the input queue (one item per 24 ticks)
    measure: { containers: [], collect: [...outputCells(SORTER_UNSTACKABLES), ...outputCells(SORTER_REDSTONE)], items },
    expectations: [
      ...items.map((item) => (wanted.includes(item)
        ? { type: "rate-at-least" as const, item, perHour: 0.9 * MIX[item]! }
        : { type: "rate-at-most" as const, item, perHour: 0 })),
      { type: "no-stuck-hoppers" },
      { type: "no-ground-items" },
    ],
  });
}

/**
 * The containers of one output: the unstackables chest; the redstone chest and the filter's
 * lower hopper, which keeps the last item it took until the next one (stdlib ItemFilter)
 */
function outputCells(chest: Vec3): Vec3[] {
  if (chest === SORTER_REDSTONE) return [chest, [0, -4, 1]];
  return [chest];
}

/** The trash clock's and the sorter clock's levers: on */
const LEVERS: Action[] = [{ type: "use", at: [7, -2, -4] }, { type: "use", at: [-9, 1, 1] }];

/** Facing south, the right half is the west one; the input hopper pulls from the half above it */
const STOCK_AT: readonly [Vec3, Vec3] = [[-1, 2, 0], [0, 2, 0]];

/**
 * Fills the stock chest after the build has settled: placed with the build, the first item met the observer's
 * start-up pulse, and the stackables hopper took a totem (Fabric, docs/experiments/raid-farm.md).
 */
function stockActions(): Action[] {
  const half = (slots: readonly ItemSlot[], type: string, offset: number) =>
    `minecraft:chest[facing=south,type=${type}]{Items:[${slots.map((x) => `{Slot:${x.slot - offset}b,id:"${x.id.replace("minecraft:", "")}",count:${x.count}}`).join(",")}]}`;
  return [
    { type: "wait", ticks: 100 },
    { type: "set", at: STOCK_AT[0], block: half(STOCK.slice(0, 27), "right", 0) },
    { type: "set", at: STOCK_AT[1], block: half(STOCK.slice(27), "left", 27) },
  ];
}

/** The stocked bench: after the sequence has run through, each chest holds exactly its share */
function stockedScenario(name: string, chest: Vec3, wanted: readonly string[]): Scenario {
  const r = sorterBench(true).resolve();
  const items = [...new Set(STOCK.map((x) => x.id))];
  return scenario(r, {
    name,
    requires: ["items", "redstone", "block-updates"],
    durationTicks: 6_000,
    warmupTicks: 0,
    sampleEveryTicks: 1_000,
    repeats: 1,
    placement: "with-updates",
    actions: [...LEVERS, ...stockActions()],
    measure: { containers: outputCells(chest), items },
    expectations: items.map((item) => {
      const n = wanted.includes(item) ? stockCount(item) : 0;
      return { type: "stock-range" as const, item, min: n, max: n, at: "end" as const };
    }),
  });
}

/**
 * The totem path blocked: the unstackables chest is full of cobblestone while the sequence starts, then emptied after
 * 1,500 ticks (as when the empty shulker boxes ran out and were refilled). No totem or saddle may reach the trash,
 * and afterwards the unstackables chest must hold exactly the totems and saddles: no stackable item slipped in.
 */
function blockedScenario(name: string, chest: Vec3, wanted: readonly string[]): Scenario {
  const r = sorterBench(true).resolve();
  const items = [...new Set(STOCK.map((x) => x.id)), "minecraft:cobblestone"];
  const halves = outputCells(SORTER_UNSTACKABLES).map((p) => {
    const b = [...r.blocks.values()].find((x) => x.pos[0] === p[0] && x.pos[1] === p[1] && x.pos[2] === p[2]);
    if (!b) throw new Error(`no chest at ${p.join(",")}`);
    const props = Object.entries(b.block.props ?? {}).map(([k, v]) => `${k}=${v}`).join(",");
    return { at: p, state: `${b.block.id}[${props}]` };
  });
  const cobble = `{Items:[${Array.from({ length: 27 }, (_, i) => `{Slot:${i}b,id:"cobblestone",count:64}`).join(",")}]}`;
  return scenario(r, {
    name,
    requires: ["items", "redstone", "block-updates"],
    durationTicks: 8_000,
    warmupTicks: 0,
    sampleEveryTicks: 1_000,
    repeats: 1,
    placement: "with-updates",
    actions: [
      ...LEVERS,
      { type: "wait", ticks: 90 },
      ...halves.map((h) => ({ type: "set" as const, at: h.at, block: `${h.state}${cobble}` })),
      ...stockActions(),
      { type: "wait", ticks: 1_500 },
      ...halves.map((h) => ({ type: "set" as const, at: h.at, block: `${h.state}{Items:[]}` })),
    ],
    measure: { containers: outputCells(chest), items },
    expectations: items.map((item) => {
      const n = wanted.includes(item) ? stockCount(item) : 0;
      return { type: "stock-range" as const, item, min: n, max: n, at: "end" as const };
    }),
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "raid-sorter-blocked-unstackables": () => blockedScenario("raid-sorter-blocked-unstackables", SORTER_UNSTACKABLES, UNSTACKABLE),
  "raid-sorter-blocked-trash": () => blockedScenario("raid-sorter-blocked-trash", SORTER_TRASH, [...new Set(STOCK.map((x) => x.id))].filter((i) => i !== "minecraft:redstone" && !UNSTACKABLE.includes(i))),
  "raid-sorter-stocked-unstackables": () => stockedScenario("raid-sorter-stocked-unstackables", SORTER_UNSTACKABLES, UNSTACKABLE),
  "raid-sorter-stocked-redstone": () => stockedScenario("raid-sorter-stocked-redstone", SORTER_REDSTONE, ["minecraft:redstone"]),
  "raid-sorter-stocked-trash": () => stockedScenario("raid-sorter-stocked-trash", SORTER_TRASH, [...new Set(STOCK.map((x) => x.id))].filter((i) => i !== "minecraft:redstone" && !UNSTACKABLE.includes(i))),
  "raid-sorter-feed": feedScenario,
};
