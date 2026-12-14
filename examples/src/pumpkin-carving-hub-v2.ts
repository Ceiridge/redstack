import { B, M, type Vec3, assembly, component, groupCells, hopperItemsPerHour, mirrored, operatorArea } from "@redstack/core";
import { scenario } from "@redstack/testing";
import { CarvingCore, Chest, DropperElevator, PUMPKINS_PER_HOUR, filledShulker } from "@redstack/stdlib";
import { DropSpot } from "./pumpkin-carving-hub.js";
import { itemFacts } from "@redstack/mechanics";

const pumpkin = "minecraft:pumpkin";
const box = "minecraft:shulker_box";
const seeds = "minecraft:pumpkin_seeds";
const carved = "minecraft:carved_pumpkin";
const shears = "minecraft:shears";
const capacity = 27 * 64;
const control: Vec3 = [-2, 0, 0];
const intake: Vec3 = [-3, 0, 0];
const starter: Vec3 = [2, 0, 1];

export function elevatorBench() {
  const item = "minecraft:shulker_box";
  const r = assembly("hub2-elevator", (c) => {
    c.add(DropperElevator).at([0, 0, 0]);
    c.block(B.hopper().outputTo("north")).at([0, 0, 1]);
    c.block(B.chest()).at([0, 8, 0]);
  }).resolve();
  return scenario(r, {
    durationTicks: 200, warmupTicks: 0, sampleEveryTicks: 40,
    actions: Array.from({ length: 5 }, () => [
      { type: "wait" as const, ticks: 200 },
      { type: "insert" as const, at: [0, 0, 1] as Vec3, item, count: 5, stack: 1 },
    ]).flat(),
    measure: { containers: [[0, 8, 0]], items: [item], groups: Object.fromEntries(Array.from({ length: 8 }, (_, y) => [String(y), [[0, y, 0]]])) },
    expectations: [{ type: "stock-range", item, min: 25, max: 25, at: "end" }, { type: "no-ground-items" },
      ...Array.from({ length: 8 }, (_, y) => ({ type: "stock-range" as const, item: `${item}@${y}`, min: 0, max: 0, at: "end" as const }))],
  });
}

/** The corner bench uses a descending spiral. The store turns on ice at constant height. */
export const Helix = component(
  {
    name: "Helix", status: "game-tested",
    params: { side: 8, stock: false },
    description: "Four water runs. Open gates drop to the next source, or ice joints close a level stock ring.",
  },
  (c, { side, stock }) => {
    if (!Number.isInteger(side) || side < 3 || side > 8) throw new Error("Helix: use a side of 3 to 8 cells.");
    if (stock && side !== 8) throw new Error("Helix: the stock ring needs eight cells per side.");
    const walls = new Map<string, Vec3>();
    const occupied = new Set<string>();
    const reserve = (p: Vec3) => {
      occupied.add(p.join());
      return p;
    };
    const wall = (p: Vec3) => walls.set(p.join(), p);
    const directions = ["east", "south", "west", "north"] as const;
    for (let turn = 0; turn < 4; turn++) {
      const pos = (i: number, dy = 0, offset = 0): Vec3 => {
        let x = i, z = offset;
        for (let j = 0; j < turn; j++) [x, z] = [side - z, x];
        return [x, stock ? dy : dy - turn, z];
      };
      c.block(B.water()).at(reserve(pos(0)));
      wall(pos(-1));
      for (let i = 0; i < side; i++) {
        // The dry gate has no sideways current. Only the next water source needs an end wall.
        if (!stock || i !== side - 1) wall(pos(i, 0, -1));
        if (i || (!stock && !turn)) wall(pos(i, 0, 1));
        if (stock && i === side - 1) {
          c.block(B.of("oak_fence_gate", { facing: directions[turn]!, open: true, powered: false, in_wall: false })).at(reserve(pos(i)));
          c.block(B.of("packed_ice")).at(reserve(pos(i, -1)));
          continue;
        }
        if (i) c.keepClear(reserve(pos(i)));
        if (!stock) c.block(M.floor).at(pos(i, -1));
        else if (turn || i) {
          // On the east side the sensor wiring occupies the barrel layer. Bridge it with chests.
          const tap = reserve(pos(i, -1));
          if (turn === 1 && i >= 3) {
            if (i === 6) c.block(B.of("packed_ice")).at(tap);
            else c.block(B.hopper().outputTo("west")).at(tap);
          } else if (turn === 2 && i <= 1) {
            c.block(B.hopper().outputTo("south")).at(tap);
          } else {
            c.block(B.hopper().outputTo("down")).at(tap);
            const bin = reserve(pos(i, -2));
            if (turn === 1 && (i === 1 || i === 2)) {
              c.block(B.chest().with({ facing: "east", type: i === 1 ? "left" : "right" })).at(bin);
            } else if ((turn === 0 && i > 1) || (turn === 2 && i === 3)) {
              const facing = turn === 0 ? "east" : "west";
              c.block(B.chest().with({ facing, type: "right" })).at(bin);
              c.block(B.chest().with({ facing, type: "left" })).at(pos(i, -2, -1));
            } else c.block(B.of("barrel", { facing: "up", open: false })).at(bin);
          }
        }
      }
      if (stock) continue;
      c.block(B.of("oak_fence_gate", { facing: turn % 2 ? "south" : "east", open: true, powered: false, in_wall: false })).at(reserve(pos(side)));
      wall(pos(side + 1));
      for (const dir of [-1, 1]) wall(pos(side, 0, dir));
    }
    if (stock) {
      const base = -7;
      const drain = (x: number, z: number, dir: "east" | "west" | "north" | "south" | "down", y = -3) =>
        c.block(B.hopper().outputTo(dir)).at(reserve([x, y, z]));
      // North and south meet under the west edge, two blocks from the feeder.
      for (let x = 1; x <= side; x++) drain(x, 0, x === 1 ? "south" : "west");
      // The tuning line powers the two cells at z = 2. Drain both lanes from z = 1.
      for (const x of [7, 8]) drain(x, 1, "north");
      // Two south taps share a chest beyond the tuning line.
      for (const x of [7, 8]) c.block(B.chest().with({ facing: "north", type: x === 7 ? "left" : "right" })).at([x, -1, 9]);
      for (const x of [6, 7]) drain(x, 9, "west", -2);
      drain(1, 1, "south");
      drain(1, 2, "west");
      for (let x = 1; x <= 6; x++) drain(x, side, "west");
      for (let z = 2; z <= side; z++) drain(0, z, z < 5 ? "south" : z === 5 ? "east" : "north");
      // The first bridge drains north. The next two join the feeder from above.
      for (const z of [2, 3]) c.block(B.chest().with({ facing: "east", type: z === 2 ? "left" : "right" })).at([7, -1, z]);
      drain(7, 2, "north", -2);
      c.block(B.of("barrel", { facing: "up", open: false })).at([7, -2, 1]);
      for (const z of [4, 5]) {
        for (const x of [6, 7]) c.block(B.chest().with({ facing: "north", type: x === 6 ? "left" : "right" })).at([x, -1, z]);
        drain(6, z, "west", -2);
      }
      drain(5, 4, "south", -2);
      for (let x = 5; x >= 2; x--) drain(x, 5, x === 2 ? "down" : "west", -2);
      c.block(B.of("soul_sand")).at([0, base - 1, 0]);
      for (let y = base; y < 0; y++) {
        c.block(B.water()).at(reserve([0, y, 0]));
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) wall([x, y, z]);
      }
      c.block(B.of("oak_fence_gate", { facing: "north", open: true, powered: false, in_wall: false })).at(reserve([0, base, 1]));
      c.block(B.of("packed_ice")).at(reserve([0, base - 1, 1]));
      wall([-1, base, 1]);
      wall([1, base, 1]);
      // A trough below the west slot keeps the loose stacks out of pickup range.
      for (let z = 2; z <= 5; z++) {
        if (z === 5) c.block(B.water()).at([0, base, z]);
        else c.keepClear([0, base, z]);
        wall([0, base - 1, z]);
        wall([-1, base, z]);
        // The box intake forms the east wall for the first three cells.
        if (z >= 5) wall([1, base, z]);
      }
      wall([0, base, 6]);
      for (const [x, z] of [[-1, 5], [0, 4], [0, 6]] as const) wall([x, base + 1, z]);
      c.input("in", [0, base + 2, 5], { item: pumpkin });
      c.group("taps", c.cells((b, p) => b.id === "minecraft:hopper" && p[1] === -1));
      c.group("bulkStock", c.cells(b => /hopper|chest|barrel/.test(b.id)));
      c.output("out", [1, -3, 5], { item: pumpkin });
      c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic", "one common hopper line");
    } else {
      c.input("in", [0, 0, 0], { item: pumpkin });
      c.output("out", [0, -4, 0], { item: pumpkin });
      c.passes("in", "out", hopperItemsPerHour(c.env), "estimate", "limited by the single test collector");
    }
    for (const [key, p] of walls) if (!occupied.has(key)) {
      const [x, y, z] = p;
      const post = stock && !y && ((x === -1 || x === side + 1) && (z === 0 || z === side)
        || (z === -1 || z === side + 1) && (x === 0 || x === side));
      // Glass leaves the south double chest free to open.
      c.block(post && z !== side + 1 ? M.accent : M.window).at(p);
    }
  },
);

const fullStock = [352, 352, 256];
const stockActions = (loads: readonly number[]) => loads.flatMap((stacks, i) => [
  { type: "wait" as const, ticks: i ? 8400 : 100 },
  { type: "drop" as const, at: intake, item: pumpkin, count: stacks * 64 },
]);

export function helixIntake(rounds: 1 | 2 | 3) {
  const r = hubV2.resolve();
  const loads = fullStock.slice(0, rounds);
  const total = loads.reduce((sum, n) => sum + n, 0);
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 500,
    actions: stockActions(loads),
    name: `hub2-intake-${total}`,
    measure: { containers: [...r.blocks.values()].filter((b) => /Helix|HopperRoute|PulseFeeder/.test(b.instanceId)
      && /hopper|barrel|dropper|chest/.test(b.block.id)).map((b) => b.pos), items: [pumpkin] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: total * 64, max: total * 64, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

export function helixCorner() {
  const r = assembly("helix-corner", (f) => {
    f.add(Helix).at([0, 0, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -4, 0]);
    for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) f.block(M.window).at([x, -4, z]);
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 300, warmupTicks: 0, sampleEveryTicks: 10,
    actions: [{ type: "wait", ticks: 80 }, { type: "drop", at: [0, 0, 0], item: pumpkin, count: 64 }],
    measure: { containers: [[0, -4, 0]], items: [pumpkin] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: 64, max: 64, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

const BoxIntake = component({ name: "BoxIntake", status: "game-tested", params: {} }, (c) => {
  // The hopper below the inlet pulls first. Overflow travels north around the filters.
  c.block(B.hopper().outputTo("north")).at([-2, -2, -1]);
  c.block(B.hopper().outputTo("north")).at([-2, -2, -2]);
  // The product filter powers its dust support and locks the hopper at (3,-2,-3).
  for (let x = -2; x <= 2; x++) c.block(B.hopper().outputTo(x === 2 ? "north" : "east")).at([x, -2, -3]);
  for (let x = 2; x <= 4; x++) c.block(B.hopper().outputTo(x === 4 ? "south" : "east")).at([x, -2, -4]);
  for (const x of [4, 5]) c.block(B.hopper().outputTo("east")).at([x, -2, -3]);
  for (let z = -3; z < 0; z++) c.block(B.hopper().outputTo("south")).at([6, -2, z]);
  for (const x of [6, 5]) c.block(B.hopper().outputTo("west")).at([x, -2, 0]);
  c.block(B.hopper().outputTo("down")).at([4, -2, 0]);
  c.block(B.hopper().outputTo("south")).at([-2, -3, -1]);
  for (const x of [-2, -1]) c.block(B.hopper().outputTo("east")).at([x, -3, 0]);
  c.block(B.chest().with({ facing: "west" })).at([0, -3, 0]);
  c.input("in", [-2, -1, -1], { item: box });
  c.output("seeds", [0, -4, 0], { item: box });
  c.output("carved", [4, -3, 0], { item: box });
  for (const name of ["seeds", "carved"]) c.passes("in", name, hopperItemsPerHour(c.env), "game-mechanic", "one hopper");
});

const CollectFull = component({ name: "CollectFull", status: "game-tested", params: {} }, (c) => {
  for (let x = 4; x >= 0; x--) c.block(B.hopper().outputTo("west")).at([x, -7, -3]);
  c.block(B.hopper().outputTo("north")).at([4, -7, -2]);
  c.block(B.hopper().outputTo("north")).at([-1, -7, -3]);
  c.input("seeds", [0, -7, -3], { item: box });
  c.group("returnLine", c.cells(b => b.id === "minecraft:hopper"));
  c.input("carved", [4, -7, -2], { item: box });
  c.output("out", [-1, -7, -4], { item: box });
  for (const name of ["seeds", "carved"]) c.passes(name, "out", hopperItemsPerHour(c.env) * capacity, "game-mechanic", "one hopper of full boxes");
});

const FullBoxes = component({ name: "FullBoxes", status: "game-tested", params: {} }, (c) => {
  const chest = [-1, -2].map((x) => c.block(B.chest().with({ facing: "south", type: x === -1 ? "left" : "right" })).at([x, 1, -4]));
  c.input("in", chest, { item: box });
  c.group("delivered", chest);
  c.stores("in", 54 * capacity, "game-mechanic", "54 full boxes");
  c.label(chest, box);
  // Read through the wall. At 51 boxes the lamp holds the feeder pulse line high.
  c.block(M.support).at([-1, 1, -3]);
  c.block(M.support).below(c.block(B.comparator().signalTowards("south")).at([-1, 1, -2]));
  c.block(M.support).below(c.block(B.comparator().signalTowards("east")).at([-2, 1, -2]));
  c.block(M.support).below(c.block(B.of("cake", { bites: 0 })).at([-3, 1, -2]));
  c.block(B.of("redstone_lamp")).at([-1, 1, -1]);
  c.block(B.of("redstone_wire", { north: "side", south: "side", east: "side", west: "side" })).at([-1, 2, -1]);
});

export const hubV2 = assembly("pumpkin-carving-hub-v2", (f) => {
  f.layout({ maxSize: [11, 14, 11], maxBlocks: 520, maxFrames: 5 });
  const core = f.add(CarvingCore, { storage: "filtered", stockChest: false, tuning: "dust", selfFill: true, console: true }).at([0, 0, 0]).internal();
  const stock = f.add(Helix, { stock: true }).at([-3, 5, -5]);
  f.route(stock.port("out"), core.port("pumpkins"), { internal: true });
  f.add(Chest).attach("in", core.port("rest")).internal().group("rejects", "in");
  const supply = f.add(BoxIntake).at([0, 0, 0]);
  const hopper = f.add(CollectFull).at([0, 0, 0]);
  for (const path of ["seeds", "carved"]) {
    f.connect(supply.port(path), core.port(`${path}Supply`));
    f.connect(core.port(path), hopper.port(path));
  }
  const lift = f.add(mirrored(DropperElevator), { contents: capacity }).attach("in", hopper.port("out"));
  f.connect(lift.port("out"), f.add(FullBoxes).at([0, 0, 0]).port("in"));
  f.add(DropSpot).attach("out", stock.port("in"));
  f.add(DropSpot, { item: box, perHour: 0 }).attach("out", supply.port("in"));
  f.block(M.floor).at([-1, -1, 0]);
  f.block(M.accent).at([-2, -1, 0]);
  // Walk in from the south beside the lever. The glass floor shows the intake below it.
  for (const x of [-3, -2, -1]) f.block(M.floor).at([x, -1, 3]);
  f.block(M.floor).at([-3, -1, 2]);
  const area = operatorArea(f);
  for (const x of [-4, 0]) area.light([x, 0, 3]);
  f.viewpoint(control, "operator");
  for (const y of [0, 1]) {
    f.block(M.window).at([-4, y, 0]);
    f.block(M.window).at([-3, y, -1]);
  }
  for (const x of [1, 2]) {
    f.block(B.chest().with({ facing: "north", type: x === 1 ? "left" : "right" })).at([x, 0, 1]);
    f.block(B.hopper().outputTo("north")).at([x, -1, 1]);
  }
  f.label([[1, 0, 1], starter], seeds, { frame: { at: [1, 0, 2], facing: "south" } });
  f.label([-4, 1, 0], pumpkin);
  f.label([-2, 0, -2], box);
  f.label([[-1, 3, 1], [-1, 3, 2]], shears);
  f.operate("Stock from the copper tile", "First start: put 10 stacks of seeds in the starter chest. Throw pumpkins west and 110 empty boxes north. Fill the shears chest.", [
    { at: starter, label: "First start", note: "Open the chest beside the white carpet. Add 10 stacks of seeds once. Allow 2½ minutes while you stock the hub." },
    { at: [-2, -1, 0], label: "Stand here", note: "Enter between the lanterns. Keep all six cakes whole and all five gates open. Leave the lever on while stocking." },
    { at: [-4, 1, 0], label: "Pumpkins", note: "Aim below the pumpkin frame. Throw 256 stacks for one shift. For 14 hours, load 352 + 352 + 256 stacks seven minutes apart. Add 32 stacks at each break." },
    { at: [-2, 0, -2], label: "Empty boxes", note: "Look down at the foot of the frame. Throw 110 empty shulker boxes on first fill. Return each batch after emptying it." },
    { at: [-1, 3, 2], label: "Shears", note: "Add 54 fresh shears. After 10 seconds, top up with 14 more. Keep another pair in your hand." },
  ]);
  f.operate("Start on the glass", "Set up your inventory. Switch the lever off. Face east and hold use without sneaking.", [
    { at: [-3, 0, 1], label: "Pause lever", note: "Off supplies spare shears. Switch on before leaving." },
    { at: [0, -1, 0], label: "Inventory", note: "Stand two blocks east of the copper tile. Select shears. Hold 32 pumpkins offhand. Keep partial stacks of seeds and carved pumpkins. Fill all other slots." },
    { at: [4, 0, 0], label: "Aim", note: "Aim at the centre of this block through the gap below the piston." },
  ]);
  f.operate("Collect every 3½ hours", "Release use. Switch the lever on. Empty the north chest. Return the boxes and refill the shears and pumpkins.", [
    { at: [-2, 1, -4], label: "Full boxes", note: "Open the chest beside the upper box frame. Take both products. Return only empty boxes. Fill the shears chest twice, 10 seconds apart." },
    { at: [-1, 1, -1], label: "Stop lamp", note: "At 51 boxes the lamp stops pumpkin delivery. Empty the chest and put 32 pumpkins back in your offhand." },
  ]);
  f.accept("possible-crosstalk", [-1, 2, 0], "The output interlock stops the feeder at 51 boxes (hub2-stop).");
  f.accept("possible-crosstalk", [1, -7, -3], "A lift pulse briefly locks the line. Full boxes stay in the hopper until it unlocks (hub2-shift).");
  f.accept("hopper-wall", [[-2, 2, -5], [-2, 4, -5], [-2, -2, -1], [-2, -2, -2], [-2, -2, -3]],
    "The trough and bubble column keep the stacks on course. Count every pumpkin in hub2-intake-960.");
  f.accept("leaky-water", [[4, 5, -6], [6, 5, 2], [-2, 5, 4], [-4, 5, -4]],
    "Each open gate stays dry. The items slide straight across ice to the next source (hub2-intake-960).");
  f.delivers(carved, PUMPKINS_PER_HOUR, "measured", "hub2-hour on Fabric (docs/experiments/carving-hub-v2.md)");
  f.delivers(seeds, 4 * PUMPKINS_PER_HOUR, "game-mechanic", "four per carving");
  f.needs(pumpkin, PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs(shears, PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, "game-mechanic", "one use per carving");
}, { palette: "deepslate" });

const boxes = () => Array.from({ length: 110 }, () => ({ type: "drop" as const, at: [-2, -1, -1] as Vec3, item: box, count: 1 }));
const start = { type: "use" as const, at: [-3, 0, 1] as Vec3, from: control };
// Each half of the starter chest feeds one collection hopper, ahead of the filters.
const firstStart = () => [
  { type: "open-chest", lookAt: [2.5, 0.7, 1.1] },
  { type: "insert", at: starter, item: seeds, count: 640 },
] as const;

export function hubTest(mode: "boxes" | "full" | "run" | "hour" | "paused" | "idle" | "storm" | "stuck" | "operator" | "stop" | "strays" | "first" | "shift" | "day" | "drain" | "chunk-reload" | "server-restart") {
  const r = hubV2.resolve();
  const containers = [...r.blocks.values()].filter((b) => /hopper|barrel|chest|dispenser|dropper|shulker_box/.test(b.block.id));
  const group = (name: string) => groupCells(r, name);
  const output = group("delivered");
  const stock = group("toolStock");
  const west = group("westFilter"), down = group("downFilter");
  const product = group(`filter:${carved}`);
  const rejects = group("rejects");
  const bulk = new Set(group("bulkStock").map(p => p.join()));
  const packed = filledShulker(seeds);
  if (mode === "drain") {
    // Counting the full store does not show whether all the taps can drain.
    const taps = group("taps");
    const count = taps.length * 4;
    return scenario(r, {
      name: "hub2-drain", durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 500,
      actions: [{ type: "wait", ticks: 200 }, ...taps.map(at => ({ type: "insert" as const, at, item: pumpkin, count: 4 }))],
      measure: { containers: group("feeder"), items: [pumpkin] },
      expectations: [{ type: "stock-range", item: pumpkin, min: count, max: count, at: "end" }, { type: "no-ground-items" }],
    });
  }
  if (mode === "first") {
    return scenario(r, {
      name: "hub2-first", requires: ["fake-player", "items", "redstone"], world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
      durationTicks: 600, warmupTicks: 0, sampleEveryTicks: 100, repeats: 3,
      actions: [
        { type: "wait", ticks: 200 },
        ...firstStart(),
        { type: "wait", ticks: 2700 },
        { type: "drop", at: [2, 0, 0], item: carved, count: 30 },
      ],
      measure: { containers: containers.map((b) => b.pos), items: [seeds, carved], groups: { west, down, rejects } },
      expectations: [
        ...["west", "down"].map((id) => ({ type: "stock-range" as const, item: `${seeds}@${id}`, min: 319, max: 319 })),
        { type: "stock-range", item: seeds, min: 640, max: 640 },
        { type: "stock-range", item: `${carved}@rejects`, min: 30, max: 30, at: "end" },
        { type: "no-ground-items" },
      ],
    });
  }
  if (mode === "idle") {
    // A pulse would eject the pumpkin or move the box out of the top dropper.
    const top: Vec3 = [-1, 0, -4], feeder: Vec3 = [0, 2, 0];
    return scenario(r, {
      name: "hub2-idle", durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 1000,
      actions: [{ type: "wait", ticks: 200 }, { type: "insert", at: top, item: box, count: 1 }, { type: "insert", at: feeder, item: pumpkin, count: 1 }],
      measure: { containers: [top, feeder], items: [box, pumpkin] },
      expectations: [{ type: "stock-range", item: box, min: 1, max: 1 }, { type: "stock-range", item: pumpkin, min: 1, max: 1 }, { type: "no-ground-items" }],
    });
  }
  if (mode === "operator") return scenario(r, {
    name: "hub2-operator", requires: ["fake-player", "items", "block-updates"], world: { terrain: "flat", groundY: -20, afkSpot: control },
    durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 500, repeats: 3,
    actions: [
      { type: "wait", ticks: 200 },
      { type: "open-chest", lookAt: [2.5, 0.7, 1.1] },
      { type: "open-chest", lookAt: [-1.09, 1.65, -3.1] },
      { type: "open-chest", lookAt: [-0.95, 3.45, 2.3] },
      { type: "insert", at: [-1, 3, 1], item: shears, count: 5, stack: 1 },
      ...Array.from({ length: 12 }, () => [
        { type: "throw" as const, lookAt: [-3, 0.4, 0.5] as Vec3, item: pumpkin, count: 64 },
        { type: "throw" as const, lookAt: [-1.5, 0, -0.5] as Vec3, item: box, count: 1 },
      ]).flat(), start,
    ],
    measure: { containers: containers.map((b) => b.pos), items: [shears, pumpkin, box] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: 768, max: 768, at: "end" },
      { type: "stock-range", item: box, min: 12, max: 12, at: "end" },
      { type: "stock-range", item: shears, min: 4, max: 4, at: "end" },
      { type: "no-ground-items", except: [[0, 1, 1]] },
    ],
  });
  if (mode === "stop") return scenario(r, {
    name: "hub2-stop", requires: ["fake-player", "redstone", "items"], world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 300,
    actions: [
      ...output.map((at, i) => ({ type: "insert" as const, at, item: box, count: i ? 23 : 27, stack: 1 })),
      { type: "wait", ticks: 100 },
      { type: "insert", at: [0, -7, -3], item: box, count: 1, stack: 1 },
      { type: "wait", ticks: 100 },
      { type: "insert", at: [0, 2, 0], item: pumpkin, count: 64 },
      { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: shears, offHand: { item: pumpkin, count: 32 } },
    ],
    measure: { containers: [[0, 2, 0], [3, -1, 0], ...output], items: [pumpkin, carved, box] },
    expectations: [{ type: "stock-range", item: box, min: 51, max: 51 }, { type: "stock-range", item: pumpkin, min: 64, max: 64 }, { type: "stock-range", item: carved, min: 32, max: 32, at: "end" }],
  });
  if (mode === "full") return scenario(r, {
    name: "hub2-output-full", durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 1000,
    actions: [
      ...output.map((at) => ({ type: "insert" as const, at, item: packed, count: 27, stack: 1 })),
      { type: "wait", ticks: 200 }, { type: "insert", at: [0, -7, -3], item: packed, count: 1, stack: 1 },
    ],
    measure: { containers: [...group("returnLine"), ...group("lift"), ...output], items: [box], groups: { output } },
    expectations: [{ type: "stock-range", item: box, min: 55, max: 55 }, { type: "stock-range", item: `${box}@output`, min: 54, max: 54 }, { type: "no-ground-items" }],
  });
  if (mode === "boxes") return scenario(r, {
    name: "hub2-boxes", durationTicks: 3000, warmupTicks: 0, sampleEveryTicks: 500,
    // A real last arrival updates the comparator. A command insert alone left the line unlocked.
    actions: [
      { type: "insert", at: [3, -1, 0], item: carved, count: 318 },
      { type: "drop", at: [3, 0, 0], item: carved, count: 1 },
      { type: "wait", ticks: 100 }, ...boxes(),
    ],
    measure: { containers: containers.map((b) => b.pos), items: [box, carved], groups: { seed: group("seedsDispenser"), product: group("carvedDispenser"), filter: product } },
    expectations: [{ type: "stock-range", item: box, min: 110, max: 110, at: "end" },
      { type: "stock-range", item: `${carved}@filter`, min: 319, max: 319 },
      ...["seed", "product"].map((id) => ({ type: "stock-range" as const, item: `${box}@${id}`, min: 9, max: 9, at: "end" as const })),
      { type: "no-ground-items" }],
  });
  const tool = mode === "storm" ? `${shears}[damage=236]` : shears;
  const load = group("toolChests").map((at) => ({ type: "insert" as const, at, item: tool, count: 27, stack: 1 }));
  if (mode === "paused") return scenario(r, {
    name: "hub2-paused", durationTicks: 12000, warmupTicks: 0, sampleEveryTicks: 1000,
    actions: load, measure: { containers: stock, items: [shears] },
    expectations: [{ type: "stock-range", item: shears, min: 54, max: 54 }, { type: "no-ground-items" }],
  });
  const recovery = mode === "chunk-reload" || mode === "server-restart";
  const shift = mode === "shift" || mode === "day" || recovery;
  const carve = { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: mode === "stuck" ? `${shears}[damage=230]` : tool,
    offHand: { item: pumpkin, count: 32 }, partial: [{ item: seeds, count: 1 }, { item: carved, count: 1 }] } as const;
  const topUp = { type: "insert", at: [-1, 3, 2], item: shears, count: 14, stack: 1 } as const;
  const refill = load.map(({ at }) => ({ type: "refill" as const, at, item: shears, slots: 27 }));
  const shiftTicks = 252_000;
  const replenish = { type: "drop", at: intake, item: pumpkin, count: 256 * 64 } as const;
  return scenario(r, {
    name: `hub2-${mode}`, requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: recovery ? 24000 : mode === "day" ? shiftTicks * 4 : shift ? shiftTicks : mode === "hour" ? 72000 : mode === "storm" ? 2000 : 6000,
    warmupTicks: mode === "hour" || shift ? 0 : 400, sampleEveryTicks: shift ? 6000 : mode === "hour" ? 2400 : 1000,
    placement: "with-updates",
    ...(mode === "day" || recovery ? { service: {
      everyTicks: recovery ? 12000 : shiftTicks,
      pause: [{ type: "stop-use" }, start, { type: "wait", ticks: 100 }, ...(recovery ? [{ type: mode }] : [])],
      collect: output, returnBoxesAt: [-2, -1, -1],
      resume: [...(recovery ? [] : [...refill, { ...replenish, count: 32 * 64 }, { type: "wait" as const, ticks: 200 }, ...refill]),
        { type: "wait", ticks: 1000 }, start,
        { type: "resume-use", lookAt: carve.lookAt }],
    } as const } : {}),
    actions: [
      ...(shift ? firstStart() : []),
      ...load, ...boxes(), { type: "wait", ticks: 100 },
      ...(mode === "day" ? stockActions(fullStock) : [shift ? replenish : { ...replenish, count: 90 * 64 }]),
      ...(shift ? [{ type: "wait" as const, ticks: 100 }, topUp] : []),
      { type: "wait", ticks: mode === "day" ? 6100 : shift ? 2800 : 1600 },
      start, carve,
      // Fill the filter reserves before testing rejects or starting a full 72,000-tick measurement.
      ...(mode === "strays" || mode === "hour" ? [{ type: "wait" as const, ticks: 5600 }] : []),
      ...(mode === "strays" ? [{ type: "drop" as const, at: [2, 0, 0] as Vec3, item: carved, count: 30 }] : []),
    ],
    measure: { containers: containers.filter((b) => shift || !bulk.has(b.pos.join())).map((b) => b.pos), items: [carved, seeds, box, shears, ...(shift ? [pumpkin] : [])],
      groups: { output, rejects, seed: [...group("seedsBox"), ...west, ...down], product: [...group("carvedBox"), ...product] } },
    expectations: [
      { type: "rate-at-least", item: carved, perHour: mode === "storm" ? 1200 : PUMPKINS_PER_HOUR * 0.95 },
      ...(mode === "storm" ? [] : [{ type: "matches-flow-model" as const, tolerance: mode === "hour" || shift ? 0.001 : 0.05 }]),
      { type: "stock-range", item: `${seeds}@product`, min: 0, max: 0 },
      { type: "stock-range", item: `${carved}@seed`, min: 0, max: 0 },
      { type: "stock-range", item: `${seeds}@rejects`, min: 0, max: 0 },
      ...(mode === "strays" ? [{ type: "stock-range" as const, item: `${carved}@rejects`, min: 30, max: 30, at: "end" as const }] : []),
      ...(mode === "hour" ? [{ type: "stock-range" as const, item: `${box}@output`, min: 12, max: 12, at: "end" as const }] : []),
      ...(shift ? [{ type: "stock-range" as const, item: box, min: 110, max: 110, at: "end" as const }] : []),
      ...(recovery ? [
        { type: "shift-range" as const, item: carved, min: 750, max: 750 },
        { type: "shift-range" as const, item: seeds, min: 3000, max: 3000 },
        { type: "shift-stock" as const, item: box, counts: [110, 110] },
        { type: "shift-stock" as const, item: `${seeds}@output`, counts: [capacity, 2 * capacity] },
        { type: "stock-range" as const, item: `${carved}@rejects`, min: 0, max: 0 },
      ] : []),
      ...(mode === "day" ? [
        { type: "shift-range" as const, item: carved, min: 15749, max: 15751 },
        { type: "shift-range" as const, item: seeds, min: 62996, max: 63004 },
        // The feeder is one refill behind the player at each boundary. Each break adds 32 stacks.
        { type: "shift-stock" as const, item: pumpkin, counts: [45691, 31989, 18287, 4585] },
        { type: "shift-stock" as const, item: box, counts: [110, 110, 110, 110] },
        // Partial boxes carry over. The filters hold 319 items each.
        { type: "shift-stock" as const, item: `${box}@output`, counts: [44, 46, 46, 45] },
        { type: "shift-stock" as const, item: `${seeds}@output`, counts: [36, 36, 37, 36].map((n) => n * capacity) },
        { type: "shift-stock" as const, item: `${carved}@output`, counts: [8, 10, 9, 9].map((n) => n * capacity) },
        { type: "stock-range" as const, item: `${carved}@rejects`, min: 0, max: 0 },
      ] : []),
      ...(mode === "shift" ? [
        { type: "stock-range" as const, item: pumpkin, min: 635, max: 635, at: "end" as const },
        { type: "stock-range" as const, item: `${box}@output`, min: 44, max: 44, at: "end" as const },
        { type: "stock-range" as const, item: `${seeds}@output`, min: 36 * capacity, max: 36 * capacity, at: "end" as const },
        { type: "stock-range" as const, item: `${carved}@output`, min: 8 * capacity, max: 8 * capacity, at: "end" as const },
      ] : []),
      { type: "no-ground-items", except: [[0, 1, 1], [2, 0, 0]] },
    ],
  });
}

/** Release runs the production test first so its result appears in the viewer. */
export const releaseScenarios = [
  "hub2-day", "hub2-shift", "hub2-first", "hub2-intake-960", "hub2-drain", "hub2-operator",
  "hub2-hour", "hub2-stop", "hub2-output-full", "hub2-idle", "hub2-stuck", "hub2-storm",
  "hub2-paused", "hub2-strays", "hub2-boxes", "hub2-chunk-reload", "hub2-server-restart",
] as const;

export default hubV2;
