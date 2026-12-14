/**
 * The WhitelistFilter alone (docs/experiments/pumpkin-carving.md, 2026-12-13, whitelist): a hopper path at full
 * hopper speed passes over it and carries seeds mixed with foreign items of every kind. Only seeds may reach the
 * output, every seed must reach it, and the foreign items go on to the junk chest.
 */

import { B, type Vec3, assembly } from "@redstack/core";
import { ItemFilter, WhitelistFilter } from "@redstack/stdlib";
import { type Scenario, scenario, separationTest } from "@redstack/testing";

const SEEDS = "minecraft:pumpkin_seeds";
/** Foreign items: a 64-stack product, a 64-stack block, a 16-stack item, an unstackable, the filler and the reference */
export const FOREIGN = ["minecraft:carved_pumpkin", "minecraft:pumpkin", "minecraft:egg", "minecraft:shears", "minecraft:cobblestone", "minecraft:dirt"] as const;
const STACK: Record<string, number> = { "minecraft:egg": 16, "minecraft:shears": 1 };

/**
 * Frame: the filter at the origin (path hopper L at (0,2,0), passing north into the junk chest). Two feeding hoppers
 * pass into L from the west and the east, each under a chest: 9,000 items an hour from one of them. The filter's
 * locked hopper passes down into the output chest.
 */
function bench(west: ReadonlyArray<{ id: string; count: number }>) {
  return assembly("whitelist-bench", (f) => {
    f.add(WhitelistFilter, { item: SEEDS, out: "down", junk: "north", reference: "minecraft:cake" }).at([0, 0, 0]);
    f.group("rejects", f.block(B.chest()).at([0, 2, -1]));
    // The filter's locked hopper holds the last seed until the next one comes.
    f.group("accepted", [f.block(B.chest()).at([0, -1, 0]), [0, 0, 0]]);
    f.contract({ startup: "Feed both chests.", full: "overflow", endpoints: {
      rejects: { role: "rejects" }, accepted: { role: "probe", item: SEEDS },
    } });
    f.block(B.hopper().outputTo("east")).at([-1, 2, 0]);
    f.block(B.chest().withSlots(west.map((s, slot) => ({ slot, id: s.id, count: s.count })))).at([-1, 3, 0]);
    f.block(B.hopper().outputTo("west")).at([1, 2, 0]);
    f.block(B.chest()).at([1, 3, 0]);
  }).resolve();
}

/**
 * Full speed: the west chest holds 16 stacks of seeds with one foreign stack after every second one. 1,024 seeds and
 * the 401 foreign items pass in 11,400 game ticks at full hopper speed; at the end every seed is in
 * the output (or held), every foreign item in the junk chest.
 */
export function whitelistFullSpeed(): Scenario {
  const slots: Array<{ id: string; count: number }> = [];
  for (let i = 0; i < 16; i++) {
    slots.push({ id: SEEDS, count: 64 });
    const foreign = FOREIGN[(i >> 1) % FOREIGN.length]!;
    if (i % 2 === 1) slots.push({ id: foreign, count: STACK[foreign] ?? 64 });
  }
  return separationTest(bench(slots), {
    name: "whitelist-full-speed",
    durationTicks: 11_500,
    sampleEveryTicks: 500,
  }, {
    product: SEEDS, count: 1024, minimum: 8800,
    rejects: { "minecraft:carved_pumpkin": 128, "minecraft:pumpkin": 128, "minecraft:egg": 16,
      "minecraft:shears": 1, "minecraft:cobblestone": 64, "minecraft:dirt": 64 },
  });
}

/**
 * Stops and restarts: the path runs empty between the batches, and the first item after each stop is a foreign one
 * (from the east chest), then seeds follow (from the west chest). Also loose items dropped onto the path hopper.
 */
export function whitelistRestart(): Scenario {
  const east: Vec3 = [1, 3, 0];
  const west: Vec3 = [-1, 3, 0];
  const actions: Scenario["actions"][number][] = [];
  for (const id of FOREIGN) {
    actions.push({ type: "insert", at: east, item: id, count: STACK[id] ?? 64, stack: STACK[id] ?? 64 });
    actions.push({ type: "wait", ticks: 40 });
    actions.push({ type: "insert", at: west, item: SEEDS, count: 64 });
    actions.push({ type: "wait", ticks: 1_200 });
  }
  return separationTest(bench([]), {
    name: "whitelist-restart",
    durationTicks: 400,
    sampleEveryTicks: 200,
    actions,
  }, {
    product: SEEDS, count: 384,
    rejects: { "minecraft:carved_pumpkin": 64, "minecraft:pumpkin": 64, "minecraft:egg": 16,
      "minecraft:shears": 1, "minecraft:cobblestone": 64, "minecraft:dirt": 64 },
  });
}

/**
 * For comparison: the classic comparator sorter (stdlib ItemFilter: 18 seeds and a stick in each other slot, a torch
 * that locks the hopper under it), one or two in series under a hopper line fed at full hopper speed with 16 stacks
 * of seeds. Seeds it misses go on to the junk chest. No expectations: it measures the miss rate.
 */
export function classicFilterRate(series: 1 | 2): Scenario {
  const r = assembly(`classic-filter-${series}`, (f) => {
    const xs = series === 1 ? [0] : [0, -5];
    for (const x of xs) {
      f.add(ItemFilter, { item: SEEDS, junk: "minecraft:stick" }).at([x, 0, 0]);
      f.block(B.chest()).at([x, -2, 0]);
    }
    const end = xs.at(-1)! - 1;
    for (let x = 0; x > end; x--) f.block(B.hopper().outputTo("west")).at([x, 1, 0]);
    f.block(B.chest()).at([end, 1, 0]);
    f.block(B.hopper().outputTo("west")).at([1, 1, 0]);
    f.block(B.chest().withSlots(Array.from({ length: 16 }, (_, slot) => ({ slot, id: SEEDS, count: 64 })))).at([1, 2, 0]);
  }).resolve();
  const outs = (series === 1 ? [0] : [0, -5]).flatMap((x): Vec3[] => [[x, -2, 0], [x, -1, 0]]);
  const junk: Vec3 = [series === 1 ? -1 : -6, 1, 0];
  return scenario(r, {
    name: `classic-filter-${series}`,
    durationTicks: 9_600,
    warmupTicks: 0,
    sampleEveryTicks: 600,
    // The filter hoppers too: after the line runs dry, their 18 seeds must stay
    measure: { containers: [...outs, junk, [0, 0, 0], [-5, 0, 0]], items: [SEEDS], groups: { out: outs, junk: [junk], filter: [[0, 0, 0], [-5, 0, 0]] } },
    expectations: [],
  });
}
