/**
 * Kelp factory module: a row of bone-mealed kelp stems above a smoker bank.
 *
 * Bone blocks go into two presses at the head of the stem row; the presses spit bone meal into two
 * dosing lanes that fill the dispensers. The stems' kelp floats up into a stream on top, falls down a
 * glass shaft into the inlet of the smoker bank below, and leaves the bank as dried kelp blocks in two
 * streams at its far end.
 */

import { B, type ComponentBuilder, type Vec3, assembly, component } from "@redstack/core";
import { Chest, FastShulkerLoader, KelpStemRow, SmokerBank, SupplyChest } from "@redstack/stdlib";
import { type Action, type Scenario, scenario } from "@redstack/testing";

const BANK_Y = -6;

/** A glass shaft that kelp falls down. `out` is its bottom cell, `in` the cell under the stream's gate. */
const Shaft = component({ name: "KelpShaft", params: { height: 20 } }, (c, { height }) => {
  for (let y = 1; y <= height; y++) {
    for (const [dx, dz] of [[-1, 0], [1, 0], [0, 1]] as const) c.block(B.glass()).at([dx, y, dz]);
    if (y < height - 1) c.block(B.glass()).at([0, y, -1]);
  }
  c.block(B.glass()).at([0, height + 1, 0]);
  c.input("in", [0, height - 1, 0], { item: "minecraft:kelp" });
  c.output("out", [0, 0, 0], { item: "minecraft:kelp" });
  c.passes("in", "out", 1_000_000, "estimate", "Falling items; no limit found in these tests.");
});

/** Places one module; returns the cells where the two block streams leave it. */
function placeModule(f: ComponentBuilder, stems: number, cells: number): Vec3[] {
  const glass = () => B.glass();
  const row = f.add(KelpStemRow, { stems }).at([0, 0, 0]);
  const [ex, gateY, ez] = row.template.portView.get("kelp")!.cells[0]!;
  const ey = gateY + 1;
  // The bank's inlet pocket (local 3,2,-1) lies straight below the stream exit
  const origin: Vec3 = [ex - 3, BANK_Y, ez + 1];
  const bank = f.add(SmokerBank, { cells }).at(origin);
  const shaft = f.add(Shaft, { height: ey - BANK_Y - 2 }).at([ex, BANK_Y + 2, ez]);
  f.connect(row.port("kelp"), shaft.port("in"));
  f.connect(shaft.port("out"), bank.port("in"));
  // Supply chests: bone blocks over the two presses, charcoal over the two fuel lines
  const supply = (port: string, item: string, perHour: number, owner: typeof row) => {
    const [x, y, z] = owner.template.portView.get(port)!.cells[0]!;
    const base = owner === row ? [0, 0, 0] : origin;
    const s = f.add(SupplyChest, { item, perHour }).at([x + base[0]!, y + base[1]! + 1, z + base[2]!]);
    f.connect(s.port("out"), owner.port(port));
  };
  for (const port of ["blocksWest", "blocksEast"]) supply(port, "minecraft:bone_block", 9_000, row);
  for (const port of ["fuelWest", "fuelEast"]) supply(port, "minecraft:charcoal", 9_000, bank);
  f.expose("out", bank.port("out"));
  return bank.template.portView.get("out")!.cells.map(([x, y, z]): Vec3 => [x + origin[0], y + origin[1], z + origin[2]]);
}

/**
 * Packs one module's blocks into shulker boxes: each block stream ends over a collecting hopper, and the
 * router lays a hopper chain from each into one of the loader's two filling hoppers (18,000 items/h together).
 * Returns the chest that receives the full boxes and the barrel for empty ones.
 */
function placeLoader(f: ComponentBuilder, outs: readonly Vec3[]): { chest: Vec3; boxes: Vec3 } {
  const [west, east] = outs as [Vec3, Vec3];
  const z = west[2];
  for (const [x, y] of [west, east]) {
    for (const p of [[x - 1, y, z], [x + 1, y, z], [x, y, z + 1]] as const) f.block(B.stone()).at(p);
    f.block(B.hopper().outputTo("down")).at([x, y - 1, z]);
  }
  const box: Vec3 = [0, west[1] - 5, z + 4];
  const loader = f.add(FastShulkerLoader).at(box);
  f.route([west[0], west[1] - 2, z], [box[0] - 1, box[1], box[2]]);
  f.route([east[0], east[1] - 2, z], [box[0], box[1], box[2] + 1]);
  f.add(Chest({ stackSize: 1 })).attach("in", loader.port("out"));
  const boxes: Vec3 = [box[0], box[1] + 2, box[2] - 1];
  const barrel = f.block(B.of("barrel", { facing: "down" })).at(boxes);
  f.note("Put empty shulker boxes in this barrel.", barrel.pos);
  return { chest: [box[0], box[1] - 2, box[2] + 2], boxes };
}

export function kelpModule(stems = 7, cells = 78) {
  return assembly(`kelp-module-${stems}x${cells}`, (f) => {
    placeModule(f, stems, cells);
  });
}

/**
 * One module for two game hours. Bone blocks are dropped onto the press hoppers at a fixed rate, every
 * fuel branch starts with a stack of coal blocks, and two chests collect the blocks.
 */
export function moduleScenario(stems = 7, cells = 78, blocksPerHour = 13_000): Scenario {
  const chests: Vec3[] = [];
  const r = assembly(`kelp-module-test-${stems}x${cells}`, (f) => {
    for (const [x, y, z] of placeModule(f, stems, cells)) {
      // A tower of chests, each emptied into the next by a hopper, so a long run never fills it
      for (let k = 0; k < 14; k++) {
        f.block(B.hopper().outputTo("down")).at([x, y - 1 - 2 * k, z]);
        f.block(B.chest()).at([x, y - 2 - 2 * k, z]);
        chests.push([x, y - 2 - 2 * k, z], [x, y - 1 - 2 * k, z]);
      }
      for (const p of [[x - 1, y, z], [x + 1, y, z], [x, y, z + 1]] as const) f.block(B.stone()).at(p);
    }
  }).resolve();
  const blocks = [...r.blocks.values()];
  const levers = blocks.filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.includes("SmokerBank") && b.pos[1] === BANK_Y && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west")).map((b) => b.pos);
  const presses = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.includes("KelpStemRow") && b.block.props["facing"] === "down" && b.pos[1] === 3 && Math.abs(b.pos[0]) === 7).map((b) => b.pos);
  const actions: Action[] = [
    ...branches.map((at) => ({ type: "insert" as const, at, item: "minecraft:coal_block", count: 64 })),
    { type: "wait", ticks: 40 },
    ...levers.map((at) => ({ type: "use" as const, at })),
  ];
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [8, 3, 20] },
    durationTicks: 216_000, warmupTicks: 162_000, sampleEveryTicks: 6_000,
    actions,
    feeds: presses.map(([x, y, z]) => ({ at: [x, y + 1, z] as Vec3, item: "minecraft:bone_block", perHour: blocksPerHour / 2, everyTicks: 1_000 })),
    measure: { containers: chests, items: ["minecraft:dried_kelp_block"] },
  });
}

const MODULE_PITCH = 20;

/** One module with its own box loader. */
export const KelpModule = component(
  { name: "KelpModule", status: "game-tested", params: { stems: 7, cells: 78 } },
  (c, { stems, cells }) => {
    placeLoader(c, placeModule(c, stems, cells));
  },
);

/** `modules` kelp modules side by side, each packing its own boxes. */
export function kelpFactory(modules = 6, stems = 7, cells = 78) {
  return assembly(`kelp-factory-${modules}`, (f) => {
    for (let i = 0; i < modules; i++) {
      f.add(KelpModule({ stems, cells })).at([MODULE_PITCH * i, 0, 0]);
    }
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "kelp-module": () => moduleScenario(),
};

export default kelpFactory(1);
scenarios["kelp-module-short"] = () => ({ ...moduleScenario(), name: "kelp-module-short", durationTicks: 6_000, warmupTicks: 0, sampleEveryTicks: 1_000 });

/**
 * `modules` modules with their loaders for three game hours: bone blocks dropped onto every press hopper,
 * every fuel branch prefilled, 27 empty boxes in each barrel. Counts blocks inside boxes and in the
 * output chests (the box being filled included).
 */
export function factoryScenario(modules: number, blocksPerHourPerModule = 13_000): Scenario {
  // Test fixture: a hopper on each bone block supply chest takes the dropped bone blocks
  const probe = kelpFactory(modules).resolve();
  const boneChests = [...probe.blocks.values()].filter((b) => b.block.id === "minecraft:chest" && /SupplyChest#[12]$/.test(b.instanceId)).map((b) => b.pos);
  const r = assembly(`kelp-factory-${modules}-test`, (f) => {
    for (let i = 0; i < modules; i++) f.add(KelpModule({ stems: 7, cells: 78 })).at([MODULE_PITCH * i, 0, 0]);
    for (const [x, y, z] of boneChests) f.block(B.hopper().outputTo("down")).at([x, y + 1, z]);
  }).resolve();
  const blocks = [...r.blocks.values()];
  const levers = blocks.filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.instanceId.includes("SmokerBank") && b.pos[1] === BANK_Y && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west")).map((b) => b.pos);
  const barrels = blocks.filter((b) => b.block.id === "minecraft:barrel").map((b) => b.pos);
  const counted = blocks.filter((b) => b.block.id === "minecraft:chest" && b.instanceId.endsWith("/Chest#1") || b.block.id === "minecraft:shulker_box").map((b) => b.pos);
  return scenario(r, {
    name: `kelp-factory-${modules}`,
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [8, 3, 20] },
    durationTicks: 216_000, warmupTicks: 162_000, sampleEveryTicks: 6_000,
    actions: [
      ...branches.map((at) => ({ type: "insert" as const, at, item: "minecraft:coal_block", count: 64 })),
      ...barrels.map((at) => ({ type: "insert" as const, at, item: "minecraft:shulker_box", count: 27, stack: 1 })),
      { type: "wait", ticks: 40 },
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    feeds: boneChests.map(([x, y, z]) => ({ at: [x, y + 2, z] as Vec3, item: "minecraft:bone_block", perHour: blocksPerHourPerModule / 2, everyTicks: 1_000 })),
    measure: { containers: counted, items: ["minecraft:dried_kelp_block", "minecraft:shulker_box"] },
  });
}

scenarios["kelp-factory-1"] = () => factoryScenario(1);
scenarios["kelp-factory-2"] = () => factoryScenario(2);
