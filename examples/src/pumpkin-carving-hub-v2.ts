import { B, M, type Vec3, assembly, component, hopperItemsPerHour } from "@redstack/core";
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

/** One turn of a square spiral. Each gate ends one current directly over the next source. */
export const Helix = component(
  {
    name: "Helix",
    params: { side: 8, stock: false, sharedWall: false },
    description: "Four water runs stepping down at open gates. Input: top source. Output: last gate.",
  },
  (c, { side, stock, sharedWall }) => {
    if (!Number.isInteger(side) || side < 3 || side > 8) throw new Error("Helix: use a side of 3 to 8 cells.");
    const walls = new Map<string, Vec3>();
    const occupied = new Set<string>();
    const reserve = (p: Vec3) => {
      occupied.add(p.join());
      return p;
    };
    const wall = (p: Vec3) => walls.set(p.join(), p);
    const directions = ["east", "south", "west", "north"] as const;
    const joint = (y: number) => {
      c.block(B.of(c.material(M.streamSign), { facing: "east" })).at(reserve([0, y, 1]));
      c.block(B.of("packed_ice")).at(reserve([0, y - 1, 1]));
      for (const x of [-1, 1]) wall([x, y, 1]);
    };
    for (let turn = 0; turn < 4; turn++) {
      const pos = (i: number, dy = 0, offset = 0): Vec3 => {
        let x = i, z = offset;
        for (let j = 0; j < turn; j++) [x, z] = [side - z, x];
        return [x, dy - turn, z];
      };
      c.block(B.water()).at(reserve(pos(0)));
      wall(pos(-1));
      for (let i = 0; i < side - Number(stock && turn === 3); i++) {
        if (i) c.keepClear(reserve(pos(i)));
        if (!stock) c.block(M.floor).at(pos(i, -1));
        else if (turn || i) {
          // Each tap drains into its own barrel. A line below the barrels steps down at each turn.
          const end = i === side - 1 && turn < 3;
          c.block(B.hopper().outputTo("down")).at(reserve(pos(i, -1)));
          c.block(B.of("barrel", { facing: "up", open: false })).at(reserve(pos(i, -2)));
          const outlet = turn === 3 && i === side - 2;
          c.block(B.hopper().outputTo(outlet ? "east" : end ? "down" : directions[turn]!)).at(reserve(pos(i, -3)));
          if (end) c.block(B.hopper().outputTo(directions[turn]!)).at(reserve(pos(i, -4)));
        }
        // The last floor block of the preceding leg closes the source on the inside.
        wall(pos(i, 0, -1));
        if (turn === 0 || i > 0) wall(pos(i, 0, 1));
      }
      if (stock && turn === 3) break;
      c.block(B.of("oak_fence_gate", { facing: turn % 2 ? "south" : "east", open: true, powered: false, in_wall: false })).at(reserve(pos(side)));
      wall(pos(side + 1));
      for (const dir of [-1, 1]) wall(pos(side, 0, dir));
    }
    if (stock) {
      // The first source doubles as the top of the lift. The last leg feeds it through an ice joint.
      c.block(B.of("soul_sand")).at([0, -10, 0]);
      for (let y = -9; y < 0; y++) {
        c.block(B.water()).at(reserve([0, y, 0]));
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) wall([x, y, z]);
      }
      joint(-9);
      if (sharedWall) walls.delete("1,-9,1"); // The lift's observer closes this side.
      joint(-3);
      for (let i = 0; i <= side; i++) wall([i, 1, 0]);
      // A trough below the west slot keeps the loose stacks out of pickup range.
      for (let z = 2; z <= 6; z++) {
        if (z === 6) c.block(B.water()).at([0, -9, z]);
        else c.keepClear([0, -9, z]);
        wall([0, -10, z]);
        for (const x of [-1, 1]) wall([x, -9, z]);
      }
      wall([0, -9, 7]);
      c.input("in", [0, -8, 5], { item: pumpkin });
      c.output("out", [1, -6, 2], { item: pumpkin });
      c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic", "one common hopper line");
    } else {
      c.input("in", [0, 0, 0], { item: pumpkin });
      c.output("out", [0, -4, 0], { item: pumpkin });
      c.passes("in", "out", hopperItemsPerHour(c.env), "estimate", "limited by the single test collector");
    }
    for (const [key, p] of walls) if (!occupied.has(key)) c.block(M.window).at(p);
  },
);

export function helixIntake(rounds: 1 | 2 | 3) {
  const r = hubV2.resolve();
  const loads = [352, 352, 256].slice(0, rounds);
  const total = loads.reduce((sum, n) => sum + n, 0);
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 500,
    actions: loads.flatMap((stacks, i) => [
      { type: "wait" as const, ticks: i ? 6000 : 100 },
      { type: "drop" as const, at: [-4, 0, 0] as Vec3, item: pumpkin, count: stacks * 64 },
    ]),
    name: `hub2-intake-${total}`,
    measure: { containers: [...r.blocks.values()].filter((b) => /hopper|barrel|dropper/.test(b.block.id)).map((b) => b.pos), items: [pumpkin] },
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
  for (let x = -2; x <= 5; x++) c.block(B.hopper().outputTo("east")).at([x, -2, -3]);
  for (let z = -3; z < 0; z++) c.block(B.hopper().outputTo("south")).at([6, -2, z]);
  for (const x of [6, 5]) c.block(B.hopper().outputTo("west")).at([x, -2, 0]);
  c.block(B.hopper().outputTo("down")).at([4, -2, 0]);
  c.block(B.hopper().outputTo("south")).at([-2, -3, -1]);
  for (const x of [-2, -1]) c.block(B.hopper().outputTo("east")).at([x, -3, 0]);
  for (const z of [0, 1]) c.block(B.chest().with({ facing: "west", type: z ? "left" : "right" })).at([0, -3, z]);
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
  c.input("carved", [4, -7, -2], { item: box });
  c.output("out", [-1, -7, -4], { item: box });
  for (const name of ["seeds", "carved"]) c.passes(name, "out", hopperItemsPerHour(c.env) * capacity, "game-mechanic", "one hopper of full boxes");
});

const FullBoxes = component({ name: "FullBoxes", status: "game-tested", params: {} }, (c) => {
  const chest = [-1, -2].map((x) => c.block(B.chest().with({ facing: "south", type: x === -1 ? "left" : "right" })).at([x, 1, -4]));
  c.input("in", chest, { item: box });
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
  const core = f.add(CarvingCore, { storage: "filtered", stockChest: false, tuning: "dust", selfFill: true, console: true }).at([0, 0, 0]).internal();
  const stock = f.add(Helix, { stock: true, sharedWall: true }).at([-4, 8, -5]);
  f.route(stock.port("out"), core.port("pumpkins"), { internal: true });
  f.add(Chest).attach("in", core.port("rest")).internal();
  const supply = f.add(BoxIntake).at([0, 0, 0]);
  const hopper = f.add(CollectFull).at([0, 0, 0]);
  for (const path of ["seeds", "carved"]) {
    f.connect(supply.port(path), core.port(`${path}Supply`));
    f.connect(core.port(path), hopper.port(path));
  }
  const lift = f.add(DropperElevator, { contents: capacity }).attach("in", hopper.port("out"));
  f.connect(lift.port("out"), f.add(FullBoxes).at([0, 0, 0]).port("in"));
  f.add(DropSpot).attach("out", stock.port("in"));
  f.add(DropSpot, { item: box, perHour: 0 }).attach("out", supply.port("in"));
  for (const x of [-1, -2]) f.block(M.floor).at([x, -1, 0]);
  f.viewpoint(control, "operator");
  for (const y of [0, 1]) {
    f.block(M.window).at([-5, y, 0]);
    if (y) f.block(M.window).at([-4, y, 1]);
    f.block(M.window).at([-4, y, -1]);
  }
  f.label([-5, 1, 0], pumpkin);
  f.label([-2, 0, -2], box);
  f.label([[-1, 3, 1], [-1, 3, 2]], shears);
  f.note("Pumpkins west: 352 stacks per round, five minutes apart. Start with 110 empty boxes north. Shears go above.");
  f.note("Lever off. Move two blocks east. Select shears, hold 32 pumpkins offhand, fill all slots and hold use facing east.");
  f.note("Keep the first 320 carvings free of strays. Empty the north chest when the lamp lights. Lever on pauses spares.");
  f.accept("possible-crosstalk", [-1, 2, 0], "The output interlock stops the feeder at 51 boxes (hub2-stop).");
  f.accept("hopper-wall", [[3, 7, -5], [4, 6, 2], [-3, 5, 3], [-3, 5, -5], [-3, 7, -5]],
    "The taps border the next source or the bubble column. Fabric collected 61,440 of 61,440 pumpkins (hub2-intake-960).");
  f.delivers(carved, PUMPKINS_PER_HOUR, "measured", "hub2-hour on Fabric (docs/experiments/carving-hub-v2.md)");
  f.delivers(seeds, 4 * PUMPKINS_PER_HOUR, "game-mechanic", "four per carving");
  f.needs(pumpkin, PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs(shears, PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, "game-mechanic", "one use per carving");
});

const boxes = () => Array.from({ length: 110 }, () => ({ type: "drop" as const, at: [-2, -1, -1] as Vec3, item: box, count: 1 }));
const start = { type: "use" as const, at: [-3, 0, 1] as Vec3, from: control };

export function hubTest(mode: "boxes" | "full" | "run" | "hour" | "paused" | "idle" | "storm" | "stuck" | "operator" | "stop" | "strays") {
  const r = hubV2.resolve();
  const containers = [...r.blocks.values()].filter((b) => /hopper|barrel|chest|dispenser|dropper|shulker_box/.test(b.block.id));
  const cells = (part: RegExp) => containers.filter((b) => part.test(b.instanceId)).map((b) => b.pos);
  const output = cells(/^FullBoxes/);
  const stock = cells(/SettleChute/);
  const packed = filledShulker(seeds);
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
      { type: "open-chest", lookAt: [-1.09, 1.65, -3.1] },
      { type: "open-chest", lookAt: [-0.95, 3.45, 2.3] },
      { type: "insert", at: [-1, 3, 1], item: shears, count: 5, stack: 1 },
      ...Array.from({ length: 12 }, () => [
        { type: "throw" as const, lookAt: [-4, 0.6, 0.5] as Vec3, item: pumpkin, count: 64 },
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
    measure: { containers: cells(/^FullBoxes|^DropperElevator|^CollectFull/), items: [box], groups: { output } },
    expectations: [{ type: "stock-range", item: box, min: 55, max: 55 }, { type: "stock-range", item: `${box}@output`, min: 54, max: 54 }, { type: "no-ground-items" }],
  });
  if (mode === "boxes") return scenario(r, {
    name: "hub2-boxes", durationTicks: 3000, warmupTicks: 0, sampleEveryTicks: 500,
    actions: boxes(),
    measure: { containers: containers.map((b) => b.pos), items: [box], groups: { seed: [[0, -5, 0]], product: [[4, -4, 0]] } },
    expectations: [{ type: "stock-range", item: box, min: 110, max: 110, at: "end" },
      ...["seed", "product"].map((id) => ({ type: "stock-range" as const, item: `${box}@${id}`, min: 9, max: 9, at: "end" as const })),
      { type: "no-ground-items" }],
  });
  const tool = mode === "storm" ? `${shears}[damage=236]` : shears;
  const load = stock.filter((p) => p[1] === 3).map((at) => ({ type: "insert" as const, at, item: tool, count: 27, stack: 1 }));
  if (mode === "paused") return scenario(r, {
    name: "hub2-paused", durationTicks: 12000, warmupTicks: 0, sampleEveryTicks: 1000,
    actions: load, measure: { containers: stock, items: [shears] },
    expectations: [{ type: "stock-range", item: shears, min: 54, max: 54 }, { type: "no-ground-items" }],
  });
  return scenario(r, {
    name: `hub2-${mode}`, requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: mode === "hour" ? 72000 : mode === "storm" ? 2000 : 6000,
    warmupTicks: mode === "hour" ? 0 : 400, sampleEveryTicks: mode === "hour" ? 2400 : 1000,
    placement: "with-updates",
    actions: [
      ...load, ...boxes(), { type: "wait", ticks: 100 },
      { type: "drop", at: [-4, 0, 0], item: pumpkin, count: 90 * 64 },
      { type: "wait", ticks: 1600 },
      start,
      { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: mode === "stuck" ? `${shears}[damage=230]` : tool,
        offHand: { item: pumpkin, count: 32 }, partial: [{ item: seeds, count: 1 }, { item: carved, count: 1 }] },
      // Fill the filter reserves before testing rejects or starting a full 72,000-tick measurement.
      ...(mode === "strays" || mode === "hour" ? [{ type: "wait" as const, ticks: 5600 }] : []),
      ...(mode === "strays" ? [{ type: "drop" as const, at: [2, 0, 0] as Vec3, item: carved, count: 30 }] : []),
    ],
    measure: { containers: containers.filter((b) => !b.instanceId.startsWith("Helix")).map((b) => b.pos), items: [carved, seeds, box, shears],
      groups: { output, rejects: [[1, -1, -1]], seed: [[0, -5, -1], [1, -2, 0], [2, -2, 0]], product: [[4, -5, 0], [3, -1, 0]] } },
    expectations: [
      { type: "rate-at-least", item: carved, perHour: mode === "storm" ? 1200 : PUMPKINS_PER_HOUR * 0.95 },
      ...(mode === "storm" ? [] : [{ type: "matches-flow-model" as const, tolerance: mode === "hour" ? 0.001 : 0.05 }]),
      { type: "stock-range", item: `${seeds}@product`, min: 0, max: 0 },
      { type: "stock-range", item: `${carved}@seed`, min: 0, max: 0 },
      { type: "stock-range", item: `${seeds}@rejects`, min: 0, max: 0 },
      ...(mode === "strays" ? [{ type: "stock-range" as const, item: `${carved}@rejects`, min: 30, max: 30, at: "end" as const }] : []),
      ...(mode === "hour" ? [{ type: "stock-range" as const, item: `${box}@output`, min: 12, max: 12, at: "end" as const }] : []),
      { type: "no-ground-items", except: [[0, 1, 1], [2, 0, 0]] },
    ],
  });
}

export default hubV2;
