import { assembly, B, component, groupCells, hopperItemsPerHour, key, M, type Vec3 } from "@redstack/core";
import { ChestTower, PulseFeeder } from "@redstack/stdlib";
import { fortuneStations as modes } from "@redstack/mechanics";
import { scenario, type Action, type Expectation } from "@redstack/testing";

const spot: Vec3 = [0, 0, 0];
const pause: Vec3 = [-2, 1, 0];
const cart: Vec3 = [1.8125, 0, -0.1875]; // Offset from the cell center by two open trapdoors.
const tool = "minecraft:netherite_pickaxe";
type Mode = keyof typeof modes;
const wire = B.of("redstone_wire");
const evidence = "Fortune III and held use + attack. See docs/experiments/fortune-station.md.";

const OreStock = component({
  name: "OreStock", status: "game-tested", params: { levels: 4, ore: modes.redstone.ore as string, rate: 0, folded: false },
}, (c, { levels, ore, rate, folded }) => {
  for (let i = 0; i < levels; i++) {
    const east = c.block(B.chest().with({ facing: "south", type: "left" })).at(folded ? [0, 1, i] : [0, 1 + 2 * i, 0]);
    const west = c.block(B.chest().with({ facing: "south", type: "right" })).nextTo(east, "west");
    // Keep the entire line one block west of the pulsed dust.
    if (folded) c.block(B.hopper().outputTo(i ? "north" : "east")).below(west);
    else if (i) c.block(B.hopper().outputTo("down")).below(east);
    c.group("oreBins", [east, west]);
    if (i === (folded ? levels - 1 : 0)) c.label([east, west], ore);
  }
  c.group("reserve", c.cells(() => true));
  c.contract({ startup: "Load one ore type only.", full: "hold", endpoints: {
    oreBins: { role: "supply", item: ore, slots: 27, stack: 64 },
  } });
  c.output("out", [0, 0, 0], { item: ore, external: true,
    rate: { perHour: Math.min(hopperItemsPerHour(c.env), rate), basis: "measured", note: evidence } });
});

const MiningCell = component({
  name: "MiningCell", status: "game-tested", params: { mode: "redstone" as Mode },
}, (c, { mode }) => {
  const { ore, item, mean, ticks } = modes[mode];
  c.block(M.accent).below(spot);
  c.block(B.of("smooth_stone_slab", { type: "bottom", waterlogged: false })).at([1, 1, 0]);
  c.block(M.window).at([2, 2, 0]);
  c.keepClear(spot, [0, 1, 0], [2, 1, 0], [4, 1, 0], [5, 1, 0]);
  c.viewpoint(spot, "player");
  // Direct dust preserves the short gap between a break and the next placement.
  c.block(B.of("redstone_block")).at([2, 1, -2]);
  c.block(B.of("smooth_stone_slab", { type: "top", waterlogged: false }))
    .below(c.block(B.repeater(1).signalTowards("south")).at([2, 1, -1]));
  c.block(M.support).below(c.block(wire).at([2, 1, 1]));
  for (const x of [2, 1, 0]) c.block(M.support).below(c.block(wire).at([x, 2, 2]));
  // Power the block above the dropper. Powering the dropper locks its feed hopper.
  const fire = c.block(wire).at([0, 3, 1]);
  c.block(M.support).below(fire);
  const trigger = c.block(M.support).nextTo(fire, "north");
  c.output("fire", trigger.down, { kind: "signal", description: "One pulse per placement." });
  c.input("in", [0, 1, 0], { item: ore });
  c.hopperCart(cart);
  const taps = c.fill(B.hopper().outputTo("down"), [1, -1, -1], [2, -1, 0]);
  c.group("drains", taps);
  c.output("out", taps.map(p => p.down), { item });
  c.converts("in", "out", { input: ore, output: item, outputPerInput: mean,
    maxPerHour: Math.min(72_000 / ticks, taps.length * hopperItemsPerHour(c.env) / mean) }, "measured", evidence);
});

// Low stock or a powered lever removes the target from the player's line of sight.
const Target = component({ name: "MiningTarget", status: "game-tested", params: {} }, c => {
  // Read the dropper itself. Reading its hopper strands up to nine stacks.
  c.block(M.support).below(c.block(B.comparator().signalTowards("north").with({ mode: "subtract" })).at([0, 2, -1]));
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("east")).at([-1, 2, -1]));
  c.block(M.support).below(c.block(wire).at([-2, 2, -1]));
  const lever = c.block(B.of("lever", { face: "wall", facing: "south", powered: true })).at(pause);
  // Either tower has a backlog (signal >= 2). Raise the same park signal.
  for (const z of [-1, 0]) {
    c.block(B.comparator().signalTowards("west")).at([0, -2, z]);
    c.block(wire).at([-1, -2, z]);
  }
  c.block(wire).at([-2, -2, -1]);
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("north")).at([-2, -2, -2]));
  for (const y of [-2, 0]) c.block(B.of("redstone_torch")).above(c.block(M.support).at([-2, y, -3]));
  c.block(M.support).at([-2, 2, -3]);
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("south")).at([-2, 2, -2]));
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("north")).at([0, 2, -2]));
  c.line(M.support, [0, 2, -3], "east", 4);
  c.line(wire, [0, 3, -3], "east", 4);
  c.line(M.support, [3, 3, -2], "south", 2);
  c.line(wire, [3, 4, -2], "south", 3);
  const piston = c.block(B.of("sticky_piston", { facing: "down", extended: false })).at([3, 3, 0]);
  c.block(M.frame).below(piston);
  c.input("enable", lever, { kind: "signal", optional: true, description: "Low to lower the target while stocked. High to park." });
  c.contract({ startup: "Wait for the hopper to fill. Turn the lever off.", full: "hold",
    endpoints: { enable: { role: "control", startPowered: false } } });
});

const Aisle = component({ name: "OreAisle", status: "game-tested", params: { upper: 4, lower: 13 } }, (c, { upper, lower }) => {
  const bottom = -1 - 2 * lower;
  const top = 2 + 6 * Math.floor((upper - 1) / 3);
  c.line(M.wall, [-5, bottom, 0], "up", top - bottom + 3);
  c.block(M.floor).at([-4, bottom, 0]);
  c.line(B.of("ladder", { facing: "east", waterlogged: false }), [-4, bottom + 1, 0], "up", top - bottom + 2);
  c.fill(M.floor, [-3, -1, 0], [-1, -1, 1]);
  c.line(M.floor, [-3, 2, 0], "south", 2);
  if (top > 2) c.line(M.floor, [-3, top, 0], "south", 2);
  for (let i = 0; i < lower; i += 3) {
    const y = Math.min(-6, bottom + i * 2);
    c.fill(([x, , z]) => x === -1 && z === 0 ? B.of("sea_lantern") : M.floor, [-3, y, -1], [0, y, 0]);
  }
  c.fill(M.support, [-2, -3, -1], [0, -3, 0]);
});

// A pair of drains enters the same chest the cutoff comparator reads.
// Each arm turns under the previous shelf, keeping the lids and outside faces clear.
const FoldedStore = component({
  name: "FoldedStore", status: "game-tested", params: { shelves: 4, item: modes.redstone.item as string },
}, (c, { shelves, item }) => {
  function pair(x: number, y: number, z: number, alongZ: boolean) {
    const facing = alongZ ? "east" : "south";
    const first = c.block(B.chest().with({ facing, type: alongZ ? "left" : "right" })).at([x, y, z]);
    const second = c.block(B.chest().with({ facing, type: alongZ ? "right" : "left" })).nextTo(first, alongZ ? "south" : "east");
    c.group("bins", [first, second]);
    return [first, second];
  }
  const inlet = pair(0, 0, 0, false);
  for (const west of [true, false]) {
    const x = west ? 0 : 1;
    const turn = west ? -1 : 2;
    const end = west ? -2 : 2;
    c.block(B.hopper().outputTo("south")).at([x, -1, 0]);
    pair(x, -1, 1, true);
    c.block(B.hopper().outputTo(west ? "west" : "east")).at([x, -2, 2]);
    const side = pair(end, -2, 2, false);
    c.label(side, item);
    if (shelves >= 3) {
      c.block(B.hopper().outputTo("north")).at([turn, -3, 2]);
      pair(turn, -3, 0, true);
    }
    if (shelves === 4) {
      c.block(B.hopper().outputTo("south")).at([turn, -4, 1]);
      pair(end, -4, 2, false);
    }
  }
  c.group("towerStorage", c.cells(() => true));
  c.input("in", inlet, { item });
  c.contract({ startup: "Empty the chests from the bottom up.", full: "hold",
    endpoints: { bins: { role: "delivery", item, stack: 64, slots: 27 } } });
  c.stores("in", (1 + 2 * shelves) * 54 * 64, "game-mechanic", "One header and two arms of double chests.");
});

const Gallery = component({
  name: "OreGallery", status: "game-tested", params: { upper: 4, shelves: 4 },
}, (c, { upper, shelves }) => {
  const floor = -2 - shelves;
  c.line(M.wall, [-4, floor, -1], "up", 5 - floor);
  c.block(M.floor).at([-3, floor, -1]);
  c.line(B.of("ladder", { facing: "east", waterlogged: false }), [-3, floor + 1, -1], "up", 4 - floor);
  c.fill(M.floor, [-3, -1, 0], [-1, -1, 1]);
  c.line(M.floor, [-3, 2, 0], "south", upper);
  c.fill(M.support, [-2, -3, -1], [0, -3, 0]);
  // Half a block lower than a full floor so the bottom chest faces stay in view.
  const step = B.of("smooth_stone_slab", { type: "bottom", waterlogged: false });
  for (const z of [-4, 3]) {
    c.line(step, [-2, floor, z], "east", 7);
    for (const x of [-3, 5]) c.block(B.of("sea_lantern")).at([x, floor, z]);
  }
  c.line(step, [-3, floor, -3], "south", 2);
  c.line(step, [-3, floor, 0], "south", 3);
  c.line(step, [5, floor, -3], "south", 6);
});

function station(mode: Mode, hours: 1 | 2, folded = false) {
  const { item, ore, ticks, mean, efficiency } = modes[mode];
  const rate = 72_000 / ticks;
  const upper = Math.ceil(hours * (mode === "redstone" ? 2 : 2.5));
  const lower = Math.ceil(hours * (mode === "redstone" ? 6.5 : 3.5));
  const shelves = hours === 1 ? 2 : mode === "diamond" ? 3 : 4;
  return assembly(`fortune-${mode}-${hours}h${folded ? "-cube" : ""}`, f => {
    const cell = f.add(MiningCell, { mode }).at(spot);
    const feed = f.add(PulseFeeder, { item: ore, chest: false, pulsesPerHour: rate }).attach("fire", cell.port("fire"));
    f.connect(feed.port("out"), cell.port("in"));
    f.add(OreStock, { ore, levels: upper, rate, folded }).attach("out", feed.port("stock"));
    f.add(Target).at(spot);
    if (folded) {
      f.add(Gallery, { upper, shelves }).at(spot);
      for (const north of [true, false]) {
        const store = f.add(FoldedStore, { shelves, item }).rotated(north ? 2 : 0).at(north ? [2, -2, -1] : [1, -2, 0]);
        f.connect(cell.port("out"), store.port("in"));
      }
    } else {
      f.add(Aisle, { upper, lower }).at(spot);
      for (const z of [-1, 0]) {
        const store = f.add(ChestTower, { levels: lower, item }).rotated(1).at([1, -2, z]);
        f.connect(cell.port("out"), store.port("in"));
      }
    }
    f.needs(ore, rate, "measured", evidence);
    f.delivers(item, mean * rate, "measured", evidence);
    f.group("operator", spot);
    f.contract({ startup: "Fill the stock. Lower the target. Hold use and attack.", full: "hold", mechanisms: ["player"],
      endpoints: { operator: { role: "operator" } }, service: { hours, reason: "Collect the drops and check the pickaxe before reloading." } });
    f.operate("Seat the hopper cart", "Install the cart before closing the mining cell.", [
      { at: [2, -1, 0], label: "Cart", note: "Place a hopper cart on an unpowered powered rail here. Remove the rail. Push an open oak trapdoor west into the cart cell. Retract it. Repeat toward the north. Face each trapdoor in the push direction." },
    ], { setupOnly: true });
    f.operate("Load", `Use only ${ore.slice(10)}. Empty both ${folded ? "storage banks" : "output towers"} first. Keep 64 ore in the offhand.`, [
      { at: [-2, 3, folded ? upper - 1 : 0], label: "Ore", note: `Climb the ladder. Load about ${hours * (mode === "diamond" ? 8000 : 6000)} ore ${folded ? "along the top row, starting above the lever" : "above the lever"}. Wait 10 seconds.` },
      { at: pause, label: "Park", note: "Turn off to lower the target. Turn on to park it. Leave air behind the target." },
    ]);
    f.operate("Mine", `Use a netherite pickaxe with Fortune III, Efficiency ${efficiency}, Unbreaking III and Mending. No Haste.`, [
      { at: [0, -1, 0], label: "Stand", note: "Start with full hunger and saturation. Stand centered. Aim east just above the slab (pitch 0.45°). Place one ore, then hold both buttons." },
      { at: folded ? [0, -4, 2] : [1, -2, 0], label: "Output", note: folded
        ? "Release both buttons and park. Climb down. Walk the lower ring. Empty all four sides from the bottom up. Check again after the hoppers drain."
        : "Release both buttons and park. Take the ladder down. Collect from the bottom first." },
    ]);
  }, { palette: "deepslate" });
}

const redstone = station("redstone", 2);
export default redstone;
export const short = station("redstone", 1);
export const diamond = station("diamond", 2);
export const cube = station("redstone", 2, true);
export const smallCube = station("redstone", 1, true);
export const diamondCube = station("diamond", 2, true);

function trial(build: typeof redstone, mode: Mode, name: "off" | "shift" | "blocked" | "restart", durationTicks: number, count: number, repeats = 1) {
  const a = build.resolve();
  const { ore, item, efficiency, ticks } = modes[mode];
  const actions: Action[] = [];
  for (const at of groupCells(a, "oreBins")) {
    if (!count) break;
    const n = Math.min(count, 27 * 64);
    actions.push({ type: "insert", at, item: ore, count: n });
    count -= n;
  }
  if (count) throw new Error("Ore stock does not fit.");
  const parked = name === "off" || name === "blocked";
  if (name === "blocked") actions.push({ type: "insert", at: [1, -2, 0], item, count: 1728 });
  actions.push({ type: "wait", ticks: 180 });
  if (name !== "off") actions.push({ type: "use", at: pause, from: spot }, { type: "wait", ticks: 20 });
  actions.push({ type: "hold-use", attack: true, mainHand: `${tool}[enchantments={fortune:3,unbreaking:3,mending:1,efficiency:${efficiency}},damage=500]`,
    offHand: { item: ore, count: 64 }, lookAt: [3.01, 1.6, 0.5], empty: 27 });
  if (name === "restart") actions.push({ type: "wait", ticks: 1800 },
    { type: "insert", at: [-1, 3, 0], item: ore, count: 64 });
  const n = durationTicks / ticks;
  const checks: Expectation[] = parked ? [{ type: "stock-range", item: "mined", min: 0, max: 0 }] : name === "restart" ? [
    { type: "stock-range", item: "mined", min: 128, max: 128, at: "end" },
    { type: "stock-range", item: `${ore}@stock`, min: 0, max: 0, at: "end" },
  ] : [
    { type: "stock-range", item: "mined", min: Math.floor(n) - 1, max: Math.ceil(n) + 1, at: "end" },
    { type: "matches-flow-model", tolerance: 0.04 },
    { type: "stock-range", item: "damage", min: 0, max: 10, at: "end" },
  ];
  return scenario(a, { name: `${a.name}-${name}`, world: { afkSpot: spot }, requires: ["fake-player", "items", "block-updates"],
    durationTicks, repeats, actions, sampleEveryTicks: Math.min(18000, durationTicks / 2),
    measure: { containers: groupCells(a, "towerStorage"), items: [item, ore], mining: { block: ore, tool },
      groups: { stock: [...groupCells(a, "reserve"), ...groupCells(a, "feeder")], drains: groupCells(a, "drains") } },
    expectations: [...checks, { type: "stock-range", item: "offhand", min: 55, max: 64 },
      { type: "stock-range", item: "food", min: 1, max: 20 },
      { type: "stock-range", item: `${item}@inventory`, min: 0, max: 0 },
      { type: "stock-range", item: `${ore}@inventory`, min: 0, max: 0 },
      { type: "stock-range", item: "tool", min: 1, max: 1 }, { type: "stock-range", item: ore, min: 0, max: 0 },
      { type: "no-ground-items", except: [[0, 1, 0], spot] }],
  });
}

function galleryAccess(build: typeof redstone, name: string, afkSpot: Vec3, ...targets: Vec3[]) {
  const a = build.resolve();
  // Let the player settle onto the lower slabs before aiming.
  const [x, y, z] = afkSpot;
  const actions: Action[] = [];
  if (a.blocks.get(key([x, y - 1, z]))?.block.props.type === "bottom") actions.push({ type: "wait", ticks: 10 });
  for (const lookAt of targets) actions.push({ type: "open-chest", lookAt });
  return scenario(a, { name: `${a.name}-${name}`, world: { afkSpot }, requires: ["fake-player"],
    actions, durationTicks: 20,
    expectations: [{ type: "no-ground-items" }] });
}

// Reproduce the instant after the operator empties the bottom chests.
function drain(build = redstone) {
  const a = build.resolve();
  const item = modes.redstone.item;
  const bins = groupCells(a, "bins");
  const bottom = Math.min(...bins.map(p => p[1]));
  const sinks = bins.filter(p => p[1] === bottom);
  const storage = groupCells(a, "towerStorage");
  const hoppers = storage.filter(p => a.blocks.get(key(p))?.block.id === "minecraft:hopper");
  const last = Math.min(...hoppers.map(p => p[1]));
  const actions: Action[] = hoppers.filter(p => p[1] === last).map(at => ({ type: "insert", at, item, count: 320 }));
  for (const z of [-1, 0]) actions.push({ type: "insert", at: [1, -2, z], item, count: 1280 });
  return scenario(a, { name: `${a.name}-drain`, world: { afkSpot: spot }, requires: ["items"],
    actions, durationTicks: 9000, sampleEveryTicks: 3000,
    measure: { containers: sinks, items: [item], groups: { towers: storage } },
    expectations: [
      { type: "stock-range", item: `${item}@towers`, min: 3840, max: 3840 },
      { type: "stock-range", item, min: 3840, max: 3840, at: "end" },
      { type: "no-ground-items" },
    ] });
}

export const scenarios = {
  "fortune-redstone-2h-shift": () => trial(redstone, "redstone", "shift", 144000, 12000, 3),
  "fortune-redstone-2h-off": () => trial(redstone, "redstone", "off", 1200, 2048),
  "fortune-redstone-2h-blocked": () => trial(redstone, "redstone", "blocked", 1200, 2048),
  "fortune-redstone-2h-input": () => galleryAccess(redstone, "input", [-3, 9, 1], [-1.5, 9.5, 0.5]),
  "fortune-redstone-2h-output": () => galleryAccess(redstone, "output", [-1, -26, 0], [1.1, -25.5, 0.5]),
  "fortune-redstone-2h-drain": () => drain(),
  "fortune-redstone-2h-restart": () => trial(redstone, "redstone", "restart", 2400, 64),
  "fortune-redstone-1h-shift": () => trial(short, "redstone", "shift", 72000, 6000, 3),
  "fortune-diamond-2h-shift": () => trial(diamond, "diamond", "shift", 144000, 16000, 3),
  "fortune-diamond-2h-restart": () => trial(diamond, "diamond", "restart", 2400, 64),
  "fortune-redstone-2h-cube-shift": () => trial(cube, "redstone", "shift", 144000, 12000, 3),
  "fortune-redstone-1h-cube-shift": () => trial(smallCube, "redstone", "shift", 72000, 6000, 3),
  "fortune-diamond-2h-cube-shift": () => trial(diamondCube, "diamond", "shift", 144000, 16000, 3),
  "fortune-redstone-2h-cube-off": () => trial(cube, "redstone", "off", 1200, 2048),
  "fortune-redstone-2h-cube-blocked": () => trial(cube, "redstone", "blocked", 1200, 2048),
  "fortune-redstone-2h-cube-restart": () => trial(cube, "redstone", "restart", 2400, 64),
  "fortune-redstone-2h-cube-drain": () => drain(cube),
  "fortune-diamond-2h-cube-restart": () => trial(diamondCube, "diamond", "restart", 2400, 64),
  "fortune-diamond-2h-cube-input": () => galleryAccess(diamondCube, "input", [-3, 3, 2], [-1.9, 3.5, 0.5], [-1.9, 3.5, 4.5]),
  "fortune-redstone-2h-cube-front": () => galleryAccess(cube, "front", [0, -5, 3], [0.5, -5.5, 2.92], [0.5, -3.5, 2.92], [1.5, -2.5, 2.92]),
  "fortune-redstone-2h-cube-side": () => galleryAccess(cube, "side", [5, -5, 1], [3.92, -4.5, 1.5]),
  "fortune-redstone-1h-cube-back": () => galleryAccess(smallCube, "back", [3, -3, -4], [3.5, -3.5, -2.92]),
};
const testsFor = (build: typeof redstone) => Object.keys(scenarios).filter(name => name.startsWith(`${build.name}-`));
export const variantScenarios = {
  short: ["fortune-redstone-1h-shift"], diamond: ["fortune-diamond-2h-shift", "fortune-diamond-2h-restart"],
  cube: testsFor(cube), smallCube: testsFor(smallCube), diamondCube: testsFor(diamondCube),
};
