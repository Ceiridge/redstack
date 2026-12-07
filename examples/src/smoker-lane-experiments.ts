/**
 * Experiments: can a water lane keep a dense row of smokers busy? (docs/experiments/kelp-factory.md)
 * Run with: node --env-file=.env apps/cli/dist/main.js test examples/dist/smoker-lane-experiments.js [name...]
 *
 * A two-wide lane runs along +z over a hopper under every cell; each hopper feeds one smoker below.
 * The water switches lanes every eight cells behind a row of glass panes, as in Mauschu's V10 kelp farm.
 * Hoppers start full, so from the first minute the stream must carry kelp past full hoppers to the ones
 * that have room. A hopper under each smoker empties it into a chest.
 */

import { B, type Vec3, assembly, mirrored } from "@redstack/core";
import { SmokerBank, SmokerStack } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

interface LaneSpec {
  readonly name: string;
  /** Cells along the lane; two smokers per cell */
  readonly length: number;
  readonly feedPerHour: number;
  /** Kelp already in each input hopper */
  readonly prefill: number;
  /** Cells per water segment before the water switches sides */
  readonly segment: 4 | 8;
  /** "both": a hopper under both lanes. "dry": only under the pane lane; the wet lane has a solid floor */
  readonly taps: "both" | "dry";
  readonly durationTicks?: number;
  readonly warmupTicks?: number;
}

const kelp = "minecraft:kelp";
const dried = "minecraft:dried_kelp";
const fuel = "minecraft:coal_block";

function lane(spec: LaneSpec): Scenario {
  const chests: Vec3[] = [];
  const inputs: Vec3[] = [];
  const r = assembly(spec.name, (f) => {
    const glass = () => B.glass();
    for (let z = 0; z < spec.length; z++) {
      const wet = Math.floor(z / spec.segment) % 2;
      for (let x = 0; x < 2; x++) {
        if (spec.taps === "dry" && x === wet) {
          f.block(B.stone()).at([x, 1, z]);
          if (z % spec.segment === 0) f.block(B.water()).at([x, 2, z]);
          else f.keepClear([x, 2, z]);
          continue;
        }
        f.block(B.of("smoker", { facing: "west", lit: false }).withSlots([{ slot: 1, id: fuel, count: 64 }])).at([x, 0, z]);
        const input = B.hopper().outputTo("down");
        f.block(spec.prefill > 0 ? input.containing([kelp, spec.prefill]) : input).at([x, 1, z]);
        inputs.push([x, 1, z]);
        f.block(B.hopper().outputTo("down")).at([x, -1, z]);
        f.block(B.chest()).at([x, -2, z]);
        chests.push([x, -2, z]);
        if (x !== wet) f.block(B.of("glass_pane")).at([x, 2, z]);
        else if (z % spec.segment === 0) f.block(B.water()).at([x, 2, z]);
        else f.keepClear([x, 2, z]);
      }
      f.block(glass()).at([-1, 2, z]);
      f.block(glass()).at([2, 2, z]);
    }
    for (const x of [0, 1]) {
      f.block(glass()).at([x, 2, -1]);
      f.block(glass()).at([x, 2, spec.length]);
    }
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates", "fake-player"],
    world: { afkSpot: [4, 3, Math.floor(spec.length / 2)] },
    durationTicks: spec.durationTicks ?? 72_000,
    warmupTicks: spec.warmupTicks ?? 36_000,
    sampleEveryTicks: 6_000,
    feeds: [{ at: [0.49, 2, 0], item: kelp, perHour: spec.feedPerHour, everyTicks: 20 }],
    measure: { containers: [...chests, ...inputs], items: [dried, kelp] },
  });
}

// Hoppers start full: once their 320 kelp are smoked (about 27 minutes) only the lane keeps a smoker busy.
const specs: LaneSpec[] = [
  { name: "lane-pane8-both-24", segment: 8, taps: "both", length: 24, feedPerHour: 30_000, prefill: 320 },
  { name: "lane-pane4-both-24", segment: 4, taps: "both", length: 24, feedPerHour: 30_000, prefill: 320 },
  { name: "lane-pane8-dry-48", segment: 8, taps: "dry", length: 48, feedPerHour: 30_000, prefill: 320 },
];

export const scenarios: Record<string, () => Scenario> = Object.fromEntries(specs.map((s) => [s.name, () => lane(s)]));

/** The SmokerBank component: kelp fed at the inlet, coal blocks into both fuel lines, blocks counted in two chests. */
function bank(name: string, cells: number, feedPerHour: number, durationTicks: number, warmupTicks: number, prefill = false): Scenario {
  const chests: Vec3[] = [];
  const r = assembly(name, (f) => {
    const b = f.add(SmokerBank, { cells }).at([0, 0, 0]);
    for (const [x, y, z] of b.template.portView.get("out")!.cells) {
      f.block(B.hopper().outputTo("down")).at([x, y - 1, z]);
      f.block(B.chest()).at([x, y - 2, z]);
      chests.push([x, y - 2, z]);
      for (const p of [[x - 1, y, z], [x + 1, y, z], [x, y, z + 1]] as const) if (!(p[0] === 0 || p[0] === 1)) f.block(B.stone()).at(p);
    }
    for (const x of [0, 1]) f.block(B.stone()).at([x, -2, cells]);
  }).resolve();
  const blocks = [...r.blocks.values()];
  const levers = blocks.filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  const inputs = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.pos[1] === 1 && (b.pos[0] === 0 || b.pos[0] === 1)).map((b) => b.pos);
  const smokers = blocks.filter((b) => b.block.id === "minecraft:smoker").map((b) => b.pos);
  // The branch hoppers beside the smokers start with one stack of fuel each
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && b.pos[1] === 0).map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [6, 3, Math.floor(cells / 2)] },
    durationTicks, warmupTicks, sampleEveryTicks: 3_000,
    actions: [
      ...branches.map((at) => ({ type: "insert" as const, at, item: fuel, count: 64 })),
      ...(prefill ? inputs.map((at) => ({ type: "insert" as const, at, item: kelp, count: 320 })) : []),
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    feeds: [{ at: [4, 2, -1], item: kelp, perHour: feedPerHour, everyTicks: 20 }],
    measure: { containers: [...chests, ...inputs, ...smokers], items: ["minecraft:dried_kelp_block", kelp, dried] },
  });
}

scenarios["bank-24"] = () => bank("bank-24", 24, 30_000, 36_000, 18_000);
scenarios["bank-24-full"] = () => bank("bank-24-full", 24, 30_000, 72_000, 36_000, true);

/**
 * Two-wide lane with both halves wet and a new source after every eight cells, behind two wall signs
 * over packed ice (the cell under the signs has no smoker). Kelp may arrive anywhere across the lane.
 * Feeds at the middle of a cell test unaligned items.
 */
function signLane(name: string, length: number, feedPerHour: number, prefill: number, feedX: number): Scenario {
  const chests: Vec3[] = [];
  const counted: Vec3[] = [];
  const r = assembly(name, (f) => {
    const glass = () => B.glass();
    for (let z = 0; z < length; z++) {
      const joint = z % 9 === 8;
      for (let x = 0; x < 2; x++) {
        if (joint) {
          f.block(B.of("packed_ice")).at([x, 1, z]);
          f.block(B.of("oak_wall_sign", { facing: x === 0 ? "east" : "west" })).at([x, 2, z]);
          continue;
        }
        f.block(B.of("smoker", { facing: "west", lit: false }).withSlots([{ slot: 1, id: fuel, count: 64 }])).at([x, 0, z]);
        const input = B.hopper().outputTo("down");
        f.block(prefill > 0 ? input.containing([kelp, prefill]) : input).at([x, 1, z]);
        f.block(B.hopper().outputTo("down")).at([x, -1, z]);
        f.block(B.chest()).at([x, -2, z]);
        chests.push([x, -2, z]);
        counted.push([x, 1, z], [x, 0, z]);
        if (z % 9 === 0) f.block(B.water()).at([x, 2, z]);
        else f.keepClear([x, 2, z]);
      }
      f.block(glass()).at([-1, 2, z]);
      f.block(glass()).at([2, 2, z]);
    }
    for (const x of [0, 1]) {
      f.block(glass()).at([x, 2, -1]);
      f.block(glass()).at([x, 2, length]);
    }
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates", "fake-player"],
    world: { afkSpot: [4, 3, Math.floor(length / 2)] },
    durationTicks: 72_000, warmupTicks: 36_000, sampleEveryTicks: 6_000,
    feeds: [{ at: [feedX, 2, 0], item: kelp, perHour: feedPerHour, everyTicks: 20 }],
    measure: { containers: [...chests, ...counted], items: [dried, kelp] },
  });
}

scenarios["lane-sign-27-center"] = () => signLane("lane-sign-27-center", 27, 30_000, 320, 0);

/**
 * Two banks stacked: the lower one turned to run back (mirrored and rotated 180°). Kelp that finds every
 * hopper of the upper bank full leaves through its end gates and falls into the lower bank's inlet.
 * The upper bank starts full; counts what reaches the lower bank (kelp in its hoppers and smokers,
 * dried kelp and blocks).
 */
function serpentine(name: string, cells: number, feedPerHour: number, durationTicks: number, warmupTicks: number): Scenario {
  const lower: Vec3[] = [];
  const upperInputs: Vec3[] = [];
  const r = assembly(name, (f) => {
    f.add(SmokerBank, { cells, exit: true }).at([0, 0, 0]);
    f.add(mirrored(SmokerBank), { cells }).at([0, -6, cells - 1]).rotated(2);
    for (let y = -1; y >= -3; y--) {
      f.keepClear([4, y, cells]);
      for (const p of [[5, y, cells], [4, y, cells + 1]] as const) f.block(B.glass()).at(p);
      if (y === -3) f.block(B.glass()).at([4, y, cells - 1]);
    }
    // Upper bank: collect the streams beside the lower bank's inlet
    for (const x of [-1, 2]) {
      for (const p of [[x - 1, -2, cells], [x + 1, -2, cells], [x, -2, cells + 1]] as const) f.block(B.stone()).at(p);
      f.block(B.hopper().outputTo(x < 0 ? "west" : "south")).at([x, -3, cells]);
      f.block(B.chest()).at(x < 0 ? [x - 1, -3, cells] : [x, -3, cells + 1]);
    }
    // Lower bank: streams leave at z=-1, y=-8
    for (const x of [-1, 2]) {
      for (const p of [[x - 1, -8, -1], [x + 1, -8, -1], [x, -8, -2]] as const) f.block(B.stone()).at(p);
      f.block(B.hopper().outputTo("down")).at([x, -9, -1]);
      f.block(B.chest()).at([x, -10, -1]);
      lower.push([x, -10, -1], [x, -9, -1]);
    }
  }).resolve();
  const blocks = [...r.blocks.values()];
  for (const b of blocks) {
    if (b.block.id === "minecraft:hopper" && (b.pos[0] === 0 || b.pos[0] === 1) && b.block.props["facing"] === "down") (b.pos[1] === 1 ? upperInputs : b.pos[1] === -5 ? lower : []).push(b.pos);
    if (b.block.id === "minecraft:smoker" && b.pos[1] === -6) lower.push(b.pos);
  }
  const branches = blocks.filter((b) => b.block.id === "minecraft:hopper" && (b.pos[1] === 0 || b.pos[1] === -6) && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west") && (b.pos[0] === -1 || b.pos[0] === 2)).map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [8, 3, Math.floor(cells / 2)] },
    durationTicks, warmupTicks, sampleEveryTicks: 3_000,
    actions: [
      ...branches.map((at) => ({ type: "insert" as const, at, item: "minecraft:coal_block", count: 64 })),
      ...upperInputs.map((at) => ({ type: "insert" as const, at, item: kelp, count: 320 })),
    ],
    feeds: [{ at: [4, 2, -1], item: kelp, perHour: feedPerHour, everyTicks: 20 }],
    measure: { containers: lower, items: [kelp, dried, "minecraft:dried_kelp_block"] },
  });
}

scenarios["serpentine-12"] = () => serpentine("serpentine-12", 12, 30_000, 24_000, 6_000);

/**
 * A `SmokerStack` fed from the top only: kelp into the inlet pocket, charcoal onto the two fuel hoppers.
 * Every branch hopper starts with one stack of charcoal (42 minutes of burning), so in the last half
 * hour the lower layers run on fuel that came down through the transfer hoppers.
 */
const charcoal = "minecraft:charcoal";

function stack(name: string, layers: number, kelpPerHour: number, charcoalPerHour: number, durationTicks: number, warmupTicks: number, full = false): Scenario {
  const cells = 12;
  const chests: Vec3[] = [];
  let overflow: Vec3 = [0, 0, 0];
  const r = assembly(name, (f) => {
    const s = f.add(SmokerStack, { layers, cells }).at([0, 0, 0]);
    for (const p of s.template.portView.get("out")!.cells) {
      f.block(B.chest()).at(p);
      chests.push(p);
    }
    const [x, y, z] = s.template.portView.get("overflow")!.cells[0]!;
    f.block(B.hopper().outputTo("down")).at([x, y - 1, z]);
    overflow = [x, y - 2, z];
    f.block(B.chest()).at(overflow);
  }).resolve();
  const inputs = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && (b.pos[0] === 0 || b.pos[0] === 1) && ((b.pos[1] % 4) + 4) % 4 === 1 && b.block.props["facing"] === "down" && b.instanceId.includes("Layer")).map((b) => b.pos);
  const branches = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && (b.pos[0] === -1 || b.pos[0] === 2) && ((b.pos[1] % 4) + 4) % 4 === 0 && (b.block.props["facing"] === "east" || b.block.props["facing"] === "west")).map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: [8, 3, 6] },
    durationTicks, warmupTicks, sampleEveryTicks: 6_000,
    actions: [
      ...branches.map((at) => ({ type: "insert" as const, at, item: charcoal, count: full ? 320 : 64 })),
      ...(full ? inputs.map((at) => ({ type: "insert" as const, at, item: kelp, count: 320 })) : []),
    ],
    feeds: [
      { at: [4, 2, -1], item: kelp, perHour: kelpPerHour, everyTicks: 20 },
      { at: [-1, 3, 0], item: charcoal, perHour: charcoalPerHour / 2, everyTicks: 100 },
      { at: [2, 3, 0], item: charcoal, perHour: charcoalPerHour / 2, everyTicks: 100 },
    ],
    measure: { containers: [...chests, overflow], items: ["minecraft:dried_kelp_block", kelp] },
  });
}

scenarios["stack-3"] = () => stack("stack-3", 3, 45_000, 8_000, 108_000, 72_000);
scenarios["stack-3-short"] = () => stack("stack-3-short", 3, 45_000, 8_000, 12_000, 0);
scenarios["stack-3-full"] = () => stack("stack-3-full", 3, 45_000, 7_000, 72_000, 36_000, true);
