import { assembly, B, component, groupCells, M, type Vec3 } from "@redstack/core";
import { DoubleChest, HELD_CLICK_TICKS, PulseFeeder } from "@redstack/stdlib";
import { scenario, type Action, type Expectation } from "@redstack/testing";
import { WasherAccess, WasherStore, WasherSupply } from "./washer-banks.js";

// Any empty dyed box works. Use one concrete item for the price and flow models.
const dyed = "minecraft:green_shulker_box";
const pink = "minecraft:pink_shulker_box";
const plain = "minecraft:shulker_box";
const spot: Vec3 = [0, 0, 0];
const loading: Vec3 = [0, 0, -1];
const cauldron: Vec3 = [4, 0, 0];
const aim: Vec3 = [4.01, 0.48, 0.5];
const belt: Vec3[] = [[3, -1, 0], [2, -1, 0], [1, -1, 0]];
const output: Vec3 = [0, -1, 1];
const pause: Vec3 = [-2, -1, 0];
const ticks = 4 * HELD_CLICK_TICKS;
const perHour = 72_000 / ticks;
const cycle = "Wash, place, scoop and refill. One held click every four game ticks.";

/** A bucket can reach the source above the slab when the cauldron is below level three.
 * The box ignores that water and hits the cauldron. See docs/experiments/box-washer.md. */
const WashCell = component({
  name: "WashCell", description: "Sight-line refill and a placement-triggered piston.", status: "game-tested", params: {},
}, c => {
  c.block(M.accent).at([0, -1, 0]);
  c.block(M.wall).at([1, 0, 0]);
  c.block(B.of("iron_trapdoor", { half: "top", facing: "east", open: false, powered: false, waterlogged: false })).at([1, 1, 0]);
  c.block(B.of("smooth_stone_slab", { type: "bottom", waterlogged: false })).at([2, 0, 0]);
  c.line(B.water(), [2, 1, -1], "south", 3);
  for (const z of [-1, 1]) {
    c.block(M.floor).at([2, 0, z]);
    c.block(M.window).at([2, 1, z * 2]);
    c.block(M.window).at([1, 1, z]);
  }
  c.block(M.window).at([3, 1, -1]);
  c.block(B.of("water_cauldron", { level: 3 })).at(cauldron);
  c.block(B.piston().pushing("down")).at([3, 1, 0]);
  // Carry level one through a solid block. A second dust here loses the
  // last signal level when the player pauses before scooping water.
  c.block(M.support).below(c.block(B.comparator().signalTowards("north")).at([4, 0, -1]));
  c.block(M.support).at([4, 0, -2]);
  c.block(M.support).below(c.block(B.of("redstone_wire")).at([3, 0, -2]));
  for (const z of [-1, 1]) {
    c.block(M.support).below(c.block(B.repeater(1).signalTowards("south")).at([3, 0, z]));
  }
  c.block(M.support).at([3, 0, 2]);
  c.block(M.support).at([3, 1, 1]);
  c.block(B.of("redstone_wire")).at([3, 1, 2]);
  c.block(B.of("redstone_wire")).at([3, 2, 1]);
  c.block(M.support).at([3, 2, 0]);
  // The return wire climbs the glass wall. The two-tick repeater adds four game
  // ticks so the next pickup comes after the refill and before the next wash.
  c.block(B.of("redstone_wire")).at([2, 2, 2]);
  for (const x of [1, 0]) c.block(M.support).below(c.block(B.of("redstone_wire")).at([x, 2, 2]));
  const fire = c.block(B.repeater(2).signalTowards("north")).at([0, 2, 1]);
  c.block(M.support).below(fire);
  c.output("fire", fire.neighbor("north"), { kind: "signal", description: "One four-game-tick pulse per box while enabled." });
  c.line(B.hopper().outputTo("west"), belt[0]!, "west", 2);
  c.block(B.hopper().outputTo("south")).at(belt[2]!);
  c.input("in", [0, 1, 0], { item: dyed });
  c.output("out", [1, -1, 1], { item: plain });
  c.converts("in", "out", { input: dyed, output: plain, maxPerHour: perHour }, "game-mechanic", cycle);
  c.keepClear(spot, [0, 1, 0], [3, 0, 0]);
  c.viewpoint(spot, "player");
});

export const washer = (hours?: 1 | 2) => assembly(hours ? `box-washer-${hours}h` : "box-washer", f => {
  const batchSize = hours ? hours * perHour : 54;
  const cell = f.add(WashCell).at(spot);
  const feed = f.add(PulseFeeder, { item: dyed, chest: !hours, pulsesPerHour: perHour }).attach("fire", cell.port("fire"));
  f.connect(feed.port("out"), cell.port("in"));
  if (hours) {
    const levels = hours * 6;
    f.add(WasherSupply, { levels, item: dyed, requests: perHour }).attach("out", feed.port("stock"));
    f.add(WasherStore, { levels, item: plain }).attach("in", cell.port("out"), 1);
    f.add(WasherAccess, { levels }).at(spot);
    f.label([[-2, 3, 0], [-1, 3, 0]], dyed);
    f.label([[-1, -2 - 2 * levels, 1], [0, -2 - 2 * levels, 1]], plain);
  } else {
    f.add(DoubleChest, { stackSize: 1, item: plain }).attach("in", cell.port("out"), 1);
  }
  // Either the lever or a completely full output chest locks the return repeater.
  f.block(M.support).below(f.block(B.repeater(1).signalTowards("east")).at([-1, 2, 1]));
  f.accept("possible-crosstalk", [-1, 2, 1], "This repeater locks the feed on pause and full storage (box-washer-off and box-washer-full).");
  f.block(M.support).below(f.block(B.comparator().signalTowards("west")).at([-1, -1, 1]));
  f.block(B.of("redstone_block")).at([-1, -1, 2]);
  f.block(M.support).at([-2, -1, 1]);
  f.block(B.of("redstone_torch")).at([-2, 0, 1]);
  f.block(M.support).at([-2, 1, 1]);
  f.block(B.of("redstone_torch")).at([-2, 2, 1]);
  const lever = f.block(B.of("lever", { face: "wall", facing: "north", powered: true })).at(pause);
  f.block(B.of("sea_lantern")).at([0, -1, -1]);
  f.block(M.floor).at([-1, -1, -1]);
  f.keepClear(loading, [0, 1, -1], [0, 0, 1], [1, 0, 1]);
  f.input("enable", lever, { kind: "signal", optional: true, description: "Low to feed. High holds the next box." });
  f.group("operator", spot);
  f.contract({
    startup: "Fill the cauldron. Hold one dyed box in slot 1 and a single empty bucket offhand. Switch the lever off.",
    full: "hold", mechanisms: ["water", "player"],
    endpoints: { enable: { role: "control", startPowered: false }, operator: { role: "operator" } },
    service: { hours: batchSize / perHour, reason: "Collect the batch and start the next one with a dyed box in slot 1." },
  });
  f.needs(dyed, perHour, "game-mechanic", "One empty dyed box per wash. Green is the price example.");
  f.delivers(plain, perHour, "game-mechanic", cycle);
  f.operate("Fill once", "Keep the lever on. Fill the trough and the cauldron. Keep the lower slab dry.", [
    { at: [2, 0, 0], label: "Water", note: "Put sources at both ends of the trough ABOVE this dry bottom slab. Check that the middle becomes a source." },
    { at: cauldron, label: "Cauldron", note: "Fill to level 3. If you finish with a full bucket and an empty cauldron, use the bucket on it once before the next batch." },
  ], { setupOnly: true });
  f.operate("Load empty dyed boxes", "Keep the first box in hotbar slot 1. Put one empty bucket in the offhand. Mix colors freely.", [
    hours
      ? { at: [-2, 3, 0], label: "Input", note: `Take the ladder west of the sea lantern. Load ${batchSize - 1} empty dyed boxes above the station. Start here. Wait 30 seconds for the feed line to fill.` }
      : { at: [-1, 3, -1], label: "Input", note: "Stand on the sea lantern. Look up and west. Put up to 53 more empty dyed boxes in the upper chest." },
    { at: pause, label: "Feed", note: "Use an empty hand to switch the lever off. Wait one second. Switch it on before leaving." },
  ]);
  f.operate("Hold use", "Stand under the dropper. Select slot 1. Face east through the water. Hold right-click without sneaking.", [
    { at: [0, -1, 0], label: "Stand", note: "Aim at the middle of the vertical cauldron wall under the piston. Release use after the batch. If you pause with a full bucket, select an empty slot and refill the cauldron once before returning to slot 1." },
    hours
      ? { at: [-1, -2 - 12 * hours, 1], label: "Output", note: `After ${hours} h release use and pause the feed. Take the ladder down. Empty the bottom chests first. Let the hoppers drain and check again.` }
      : { at: output, label: "Output", note: "Collect the plain boxes here. A full chest stops the feed. If a box stays under the piston, pause and remove it before refilling." },
  ]);
}, { palette: "deepslate" });
const bench = washer();
export default bench;

const hold = { type: "hold-use", lookAt: aim, mainHand: dyed, offHand: { item: "minecraft:bucket", count: 1 }, empty: 27 } satisfies Action;
const stock = (item: string, n: number): Expectation => ({ type: "stock-range", item, min: n, max: n, at: "end" });
const load = (at: Vec3, item: string, count: number): Action => ({ type: "insert", at, item, count, stack: 1 });
const wait = (ticks: number): Action => ({ type: "wait", ticks });
const run: Action[] = [wait(20), { type: "use", at: pause, from: spot }, wait(10)];
const sinks: Vec3[] = [output, [1, -1, 1]];

export const washerTest = { dyed, pink, plain, spot, belt, aim, hold, load, run, wait, stock, ticks, perHour };

function trial(name: string, actions: Action[], checks: Expectation[], durationTicks = 240, afkSpot = spot, repeats = 1) {
  const a = bench.resolve();
  return scenario(a, {
    name: `box-washer-${name}`, durationTicks, repeats, world: { afkSpot }, requires: ["fake-player", "items", "block-updates"],
    actions, sampleEveryTicks: 160,
    measure: { containers: sinks, items: [dyed, pink, plain], groups: { feed: groupCells(a, "feedDropper"), belt } },
    expectations: [...checks, stock(dyed, 0), stock(pink, 0), stock(`${dyed}@belt`, 0), { type: "no-ground-items" }],
  });
}

function batch(name: string, standAt: Vec3, steady = false) {
  const [a, b] = groupCells(bench.resolve(), "feedChests");
  const actions: Action[] = [load(a!, dyed, 27), load(b!, pink, 26), ...run, { ...hold, standAt }];
  if (steady) {
    actions.push(wait(32));
    return trial(name, actions, [{ type: "matches-flow-model", tolerance: 0.003 }], 48 * ticks);
  }
  return trial(name, actions, [stock(plain, 54), stock(`${plain}@belt`, 0)], 56 * ticks, spot, 3);
}

/** Show the setup, one complete batch, the return to idle and the output chest. */
export function demonstration() {
  const [a, b] = groupCells(bench.resolve(), "feedChests");
  const toggle: Action = { type: "use", at: pause, from: spot };
  return trial("demo", [
    load(a!, dyed, 8), load(b!, pink, 7), wait(220), toggle, wait(60),
    hold, wait(16 * ticks), { type: "stop-use" }, wait(32), toggle, wait(48),
    { type: "open-chest", lookAt: [0.5, -0.5, 1.5] },
  ], [stock(plain, 16), stock(`${plain}@belt`, 0)], 80);
}

const seven = load([0, 2, 0], dyed, 7);
export const scenarios = {
  "box-washer-rate": () => batch("rate", [0.5, 0, 0.5], true),
  "box-washer-batch": () => batch("batch", [0.5, 0, 0.5]),
  "box-washer-edge": () => batch("edge", [0.7, 0, 0.3]),
  "box-washer-pause": () => trial("pause", [seven, ...run, hold, wait(56), { type: "stop-use" }, wait(60),
    { type: "resume-use", lookAt: aim }], [stock(plain, 8)]),
  "box-washer-dry": () => trial("dry", [{ type: "set", at: cauldron, block: "minecraft:cauldron" }, seven, ...run, hold],
    [stock(plain, 0), stock(`${dyed}@feed`, 7)]),
  "box-washer-off": () => trial("off", [seven, wait(20), hold], [stock(plain, 1), stock(`${dyed}@feed`, 7)]),
  "box-washer-idle": () => trial("idle", [seven, ...run], [stock(plain, 0), stock(`${dyed}@feed`, 7)], 6100),
  "box-washer-full": () => trial("full", [load(output, plain, 27), load(sinks[1]!, plain, 26), seven, ...run, hold],
    [stock(plain, 54), stock(`${dyed}@feed`, 5), stock(`${plain}@belt`, 2)]),
  "box-washer-input": () => trial("input", [{ type: "open-chest", lookAt: [-0.5, 3.5, -0.5] }], [stock(plain, 0)], 20, loading),
  "box-washer-output": () => trial("output", [{ type: "open-chest", lookAt: [0.5, -0.5, 1.5] }], [stock(plain, 0)], 20),
};
