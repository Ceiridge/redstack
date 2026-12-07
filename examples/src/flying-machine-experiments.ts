/**
 * Experiments: which flying machine engines run on 26.3, how fast, and do they stop at obsidian?
 * Run with: node --env-file=.env apps/cli/dist/main.js probe examples/dist/flying-machine-experiments.js <name> --at 0,10,40,200
 *
 * Each engine floats in the air with an obsidian stopper 12 blocks ahead (+x). A block set in front of one
 * observer starts it.
 */

import { B, type BlockSpec, type Vec3, assembly } from "@redstack/core";
import { type Scenario, scenario } from "@redstack/testing";

type Part = readonly [Vec3, BlockSpec];

const obs = (facing: string) => B.of("minecraft:observer", { facing, powered: false });
const sticky = (facing: string) => B.of("minecraft:sticky_piston", { facing, extended: false });
const piston = (facing: string) => B.of("minecraft:piston", { facing, extended: false });
const slime = B.of("minecraft:slime_block");

/** Engines to try; travel is +x (east) */
const ENGINES: Record<string, { parts: readonly Part[]; trigger: Vec3 }> = {
  // Two interlocking L segments: observer, sticky piston, two slime blocks each
  "engine-l8": {
    parts: [
      [[0, 0, 0], obs("west")], [[1, 0, 0], sticky("east")], [[2, 0, 0], slime], [[3, 0, 0], slime],
      [[0, 1, 0], slime], [[1, 1, 0], slime], [[2, 1, 0], sticky("west")], [[3, 1, 0], obs("east")],
    ],
    trigger: [4, 1, 0],
  },
  "engine-l8-rear": {
    parts: [
      [[0, 0, 0], obs("west")], [[1, 0, 0], sticky("east")], [[2, 0, 0], slime], [[3, 0, 0], slime],
      [[0, 1, 0], slime], [[1, 1, 0], slime], [[2, 1, 0], sticky("west")], [[3, 1, 0], obs("east")],
    ],
    trigger: [-1, 0, 0],
  },
  // The same with a normal piston in front
  "engine-l8-normal": {
    parts: [
      [[0, 0, 0], obs("west")], [[1, 0, 0], sticky("east")], [[2, 0, 0], slime], [[3, 0, 0], slime],
      [[0, 1, 0], slime], [[1, 1, 0], slime], [[2, 1, 0], piston("west")], [[3, 1, 0], obs("east")],
    ],
    trigger: [4, 1, 0],
  },
  // Six blocks: two sticky pistons facing each other's slime block, each observer behind a slime block
  "engine-6": {
    parts: [
      [[0, 0, 0], sticky("east")], [[1, 0, 0], slime], [[2, 0, 0], obs("east")],
      [[0, 1, 0], obs("west")], [[1, 1, 0], slime], [[2, 1, 0], sticky("west")],
    ],
    trigger: [3, 0, 0],
  },
  "engine-6-rear": {
    parts: [
      [[0, 0, 0], sticky("east")], [[1, 0, 0], slime], [[2, 0, 0], obs("east")],
      [[0, 1, 0], obs("west")], [[1, 1, 0], slime], [[2, 1, 0], sticky("west")],
    ],
    trigger: [-1, 1, 0],
  },
};

function engineTest(name: string): Scenario {
  const e = ENGINES[name]!;
  const a = assembly(name, (f) => {
    for (const [at, b] of e.parts) f.block(b).at(at);
    // Stoppers: obsidian 12 ahead and 6 behind, on both rows
    for (const y of [0, 1]) {
      f.block(B.of("minecraft:obsidian")).at([16, y, 0]);
      f.block(B.of("minecraft:obsidian")).at([-8, y, 0]);
    }
  }).resolve();
  return scenario(a, {
    name,
    durationTicks: 200,
    warmupTicks: 0,
    sampleEveryTicks: 200,
    placement: "strict",
    actions: [{ type: "set", at: e.trigger, block: "minecraft:stone" }],
  });
}

/**
 * `shuttle-*`: engine-l8 with harvesting blades and a dock at each end. The front half (pushed by the lower
 * sticky piston) carries 8 slime blocks towards +z on the lower row; the rear half carries a step down and 7 slime
 * blocks towards -z on the lower row: 12 blocks per push, the limit. Docks: obsidian stops the half in front; a
 * trapdoor in the view of the front observer sends the machine back when it is switched.
 * Stages: `-east` (started from the west end, should stop at the east dock), `-back` (then the east trapdoor
 * opens: back to the west dock), `-again` (then the west trapdoor opens: east again).
 */
const LENGTH = 24;

function shuttle(stage: "east" | "back" | "again"): Scenario {
  const trap = (open: boolean) => `minecraft:oak_trapdoor[facing=north,half=bottom,open=${open},powered=false,waterlogged=false]`;
  const a = assembly(`shuttle-${stage}`, (f) => {
    for (const [at, b] of ENGINES["engine-l8"]!.parts) f.block(b).at(at);
    for (let z = 1; z <= 8; z++) f.block(slime).at([3, 0, z]);
    f.block(slime).at([0, 1, -1]);
    for (let z = -1; z >= -7; z--) f.block(slime).at([0, 0, z]);
    // East dock: obsidian before the lower row, a trapdoor in the upper observer's view
    f.block(B.of("minecraft:obsidian")).at([LENGTH, 0, 0]);
    f.block(B.of("minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([LENGTH, 1, 0]);
    // West dock: obsidian before the upper row, a trapdoor in the lower observer's view
    f.block(B.of("minecraft:obsidian")).at([-1, 1, 0]);
    f.block(B.of("minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([-1, 0, 0]);
    // A block under each trapdoor keeps it in place
    f.block(B.of("minecraft:stone")).at([LENGTH, 2, 0]);
    f.block(B.of("minecraft:stone")).at([-1, -1, 0]);
  }).resolve();
  // The machine starts docked at the west end: opening the west trapdoor sends it east
  const actions: Scenario["actions"][number][] = [{ type: "set", at: [-1, 0, 0], block: trap(true) }, { type: "wait", ticks: 400 }];
  if (stage !== "east") actions.push({ type: "set", at: [LENGTH, 1, 0], block: trap(true) }, { type: "wait", ticks: 400 });
  if (stage === "again") actions.push({ type: "set", at: [-1, 0, 0], block: trap(false) }, { type: "wait", ticks: 400 });
  return scenario(a, { name: `shuttle-${stage}`, durationTicks: 1, warmupTicks: 0, sampleEveryTicks: 1, placement: "strict", actions });
}

/**
 * `sweep-top` / `sweep-mid`: the shuttle crosses a field of cane lines that run along z, parallel to its blades,
 * with a water lane after each cane line (x: cane, water, cane, water, …). Soil at y = -2, cane three tall
 * (y = -1 … 1). Does a blade that breaks a cane push the item into the water lane in front of it?
 * - `top`: blades on the upper row (y = 1) break only the top block; the cane keeps two blocks.
 * - `mid`: blades on the lower row (y = 0) break the middle block; the top block falls.
 * Items in a water lane count as caught; items on soil (x of a cane line) are lost.
 */
function sweep(height: "top" | "mid", glue: "slime" | "honey" = "slime", lines?: readonly number[], period = 2): Scenario {
  const isCane = (x: number) => (x - 4) % period === 0;
  const slime = B.of(glue === "honey" ? "minecraft:honey_block" : "minecraft:slime_block");
  const a = assembly(`sweep-${height}-${glue}`, (f) => {
    for (const [at, b] of ENGINES["engine-l8"]!.parts) f.block(b.id === "minecraft:slime_block" ? slime : b).at(at);
    if (height === "top") {
      // Front half: a step up at z = 1, then 7 on the upper row; rear half: 8 on its upper row
      f.block(slime).at([3, 0, 1]);
      for (let z = 1; z <= 7; z++) f.block(slime).at([3, 1, z]);
      for (let z = -1; z >= -8; z--) f.block(slime).at([0, 1, z]);
    } else {
      for (let z = 1; z <= 8; z++) f.block(slime).at([3, 0, z]);
      f.block(slime).at([0, 1, -1]);
      for (let z = -1; z >= -7; z--) f.block(slime).at([0, 0, z]);
    }
    const [zLo, zHi] = height === "top" ? [-8, 7] : [-7, 8];
    f.block(B.of("minecraft:obsidian")).at([LENGTH, 0, 0]);
    f.block(B.of("minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([LENGTH, 1, 0]);
    f.block(B.of("minecraft:obsidian")).at([-1, 1, 0]);
    f.block(B.of("minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([-1, 0, 0]);
    f.block(B.of("minecraft:stone")).at([LENGTH, 2, 0]);
    f.block(B.of("minecraft:stone")).at([-1, -1, 0]);
    for (let x = 4; x < LENGTH; x++) {
      const cane = isCane(x);
      for (let z = zLo - 1; z <= zHi + 1; z++) {
        f.block(B.of("minecraft:stone")).at([x, -3, z]);
        const end = z < zLo || z > zHi;
        if (end) f.block(B.of("minecraft:stone")).at([x, -2, z]);
        else if (cane) f.block(B.of("minecraft:dirt")).at([x, -2, z]);
        else f.block(B.of("minecraft:water", { level: 0 })).at([x, -2, z]);
      }
    }
    for (let z = zLo - 1; z <= zHi + 1; z++) f.block(B.of("minecraft:stone")).at([LENGTH, -2, z]);
  }).resolve();
  // Grown cane is set after the water is in place (cane beside dry soil breaks at once)
  const actions: Scenario["actions"][number][] = [];
  const [zLo, zHi] = height === "top" ? [-8, 7] : [-7, 8];
  for (const x of lines ?? Array.from({ length: LENGTH - 4 }, (_, i) => 4 + i).filter(isCane)) for (let z = zLo; z <= zHi; z++) for (const y of [-1, 0, 1]) actions.push({ type: "set", at: [x, y, z], block: "minecraft:sugar_cane[age=0]" });
  actions.push({ type: "wait", ticks: 5 }, { type: "set", at: [-1, 0, 0], block: "minecraft:oak_trapdoor[facing=north,half=bottom,open=true,powered=false,waterlogged=false]" }, { type: "wait", ticks: 300 });
  return scenario(a, { name: `sweep-${height}-${glue}${lines ? `-${lines.join("-")}` : ""}-p${period}`, durationTicks: 1, warmupTicks: 0, sampleEveryTicks: 1, placement: "strict", actions });
}

export const scenarios: Record<string, () => Scenario> = {
  "sweep-top": () => sweep("top"),
  "sweep-mid": () => sweep("mid"),
  "sweep-top-honey": () => sweep("top", "honey"),
  "sweep-top-honey-one": () => sweep("top", "honey", [12]),
  "sweep-top-honey-one-p3": () => sweep("top", "honey", [13], 3),
  "sweep-top-honey-p3": () => sweep("top", "honey", undefined, 3),
  "sweep-top-slime-one-p3": () => sweep("top", "slime", [13], 3),
  "sweep-mid-honey": () => sweep("mid", "honey"),
  ...Object.fromEntries(Object.keys(ENGINES).map((n) => [n, () => engineTest(n)])),
  "shuttle-east": () => shuttle("east"),
  "shuttle-back": () => shuttle("back"),
  "shuttle-again": () => shuttle("again"),
};
