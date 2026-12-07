/**
 * Experiments: how fast can one kelp stem grow and be harvested? (docs/experiments/kelp-factory.md)
 * Run with: node --env-file=.env apps/cli/dist/main.js test examples/dist/kelp-stem-experiments.js [name...]
 *
 * Bone meal applied to any block of a kelp plant grows its head. The stem stands on stone; two or four
 * dispensers face its permanent lowest block, a ring of dust on top of them fires them together. A piston
 * cuts the stem one block higher, everything above breaks and floats up the water column to an outlet
 * hopper at the top. The dispensers' clock and the piston's clock are independent.
 */

import { B, type Vec3, assembly } from "@redstack/core";
import { ComparatorClock, EdgeDetector, KelpStemRow, TorchClock, stemZ } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

interface StemSpec {
  readonly name: string;
  /** Dispensers around the lowest kelp block: 2 (west, east) or 4 */
  readonly dispensers: 2 | 4;
  /** ComparatorClock repeater delay: period 4 + 4 × delay game ticks */
  readonly doseDelay: 1 | 2 | 3 | 4;
  /** Fire the dispensers on both edges of the dose clock (twice the rate) */
  readonly bothEdges?: boolean;
  /** Water cells above the cut cell */
  readonly height: number;
  /** TorchClock period for the cutting piston; it cuts on both edges, so every period / 2 game ticks */
  readonly cutPeriod: number;
  readonly durationTicks?: number;
}

const meal = "minecraft:bone_meal";
const kelp = "minecraft:kelp";

function stem(spec: StemSpec): Scenario {
  const top = 3 + spec.height;
  const dispensers: Vec3[] = [];
  const levers: Vec3[] = [];
  const r = assembly(spec.name, (f) => {
    const stone = () => B.stone();
    const glass = () => B.glass();
    f.fill(stone(), [-1, 0, -1], [1, 0, 1]);
    const sides: Array<[Vec3, "east" | "west" | "north" | "south"]> = [
      [[-1, 1, 0], "east"],
      [[1, 1, 0], "west"],
      [[0, 1, 1], "north"],
      [[0, 1, -1], "south"],
    ];
    sides.forEach(([at, facing], i) => {
      if (i < spec.dispensers) {
        f.block(B.of("dispenser", { facing, triggered: false })).at(at);
        dispensers.push(at);
      } else f.block(stone()).at(at);
    });
    for (const x of [-1, 1]) for (const z of [-1, 1]) f.block(stone()).at([x, 1, z]);
    f.block(B.of("kelp_plant")).at([0, 1, 0]);
    f.block(B.of("kelp", { age: 0 })).at([0, 2, 0]);
    // Dust ring on top of the dispensers and corner blocks
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (x !== 0 || z !== 0) f.block(B.of("redstone_wire")).at([x, 2, z]);
    // Water column with the cut cell at y=3
    for (let y = 3; y <= top; y++) {
      f.block(B.water()).at([0, y, 0]);
      f.block(glass()).at([-1, y, 0]);
      f.block(glass()).at([1, y, 0]);
      if (y > 3) f.block(glass()).at([0, y, -1]);
      if (y < top) f.block(glass()).at([0, y, 1]);
    }
    // The piston pushes drops out of the cut cell: close the corners so they stay in the column
    for (const x of [-1, 1]) for (const z of [-1, 1]) f.block(glass()).at([x, 3, z]);
    f.block(B.piston().pushing("south")).at([0, 3, -1]);
    // Outlet at the top: the top source flows south into the cell where the counting player stands
    for (const p of [[0, top, 2], [0, top + 1, 2], [-1, top, 1], [1, top, 1], [-1, top + 1, 1], [1, top + 1, 1], [0, top + 2, 1], [0, top + 1, 0]] as const) {
      f.block(glass()).at(p);
    }

    // Dose clock: comparator clock west of the ring, into the ring's west side
    f.block(stone()).at([-2, 1, 0]);
    if (spec.bothEdges) {
      // Clock → note block → observer → dust at (-2,2,0)
      f.add(ComparatorClock, { delay: spec.doseDelay }).at([-7, 2, 0]);
      f.add(EdgeDetector).at([-4, 2, 0]);
      f.block(stone()).at([-4, 1, 0]);
      f.block(stone()).at([-3, 1, 0]);
      levers.push([-8, 3, 0]);
    } else {
      f.add(ComparatorClock, { delay: spec.doseDelay }).at([-5, 2, 0]);
      levers.push([-6, 3, 0]);
    }
    f.block(B.of("redstone_wire")).at([-2, 2, 0]);

    // Cut clock: torch clock → note block → observer → piston
    f.add(TorchClock, { period: spec.cutPeriod }).at([-3, 3, -3]);
    f.block(B.of("note_block", { instrument: "harp", note: 0, powered: false })).at([0, 3, -3]);
    f.block(B.observer().watching("north")).at([0, 3, -2]);
    levers.push([-3, 4, -3]);
  }).resolve();
  const actions: Scenario["actions"][number][] = dispensers.map((at) => ({ type: "insert" as const, at, item: meal, count: 576 }));
  for (const at of levers) actions.push({ type: "use", at });
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    durationTicks: spec.durationTicks ?? 3_600,
    warmupTicks: 400,
    sampleEveryTicks: 400,
    actions,
    world: { afkSpot: [0, top, 1] },
    measure: { containers: dispensers, player: true, items: [meal, kelp] },
  });
}

const specs: StemSpec[] = [
  { name: "stem-d2-c8-h8-cut28", dispensers: 2, doseDelay: 1, height: 8, cutPeriod: 56 },
  { name: "stem-d4-c8-h8-cut28", dispensers: 4, doseDelay: 1, height: 8, cutPeriod: 56 },
  { name: "stem-d4-c8-h16-cut44", dispensers: 4, doseDelay: 1, height: 16, cutPeriod: 88 },
  { name: "stem-d4-c4-h16-cut28", dispensers: 4, doseDelay: 1, bothEdges: true, height: 16, cutPeriod: 56 },
  { name: "stem-d4-c4-h8-cut20", dispensers: 4, doseDelay: 1, bothEdges: true, height: 8, cutPeriod: 40 },
  { name: "stem-d4-c4-h24-cut36", dispensers: 4, doseDelay: 1, bothEdges: true, height: 24, cutPeriod: 72 },
];

export const scenarios: Record<string, () => Scenario> = Object.fromEntries(specs.map((s) => [s.name, () => stem(s)]));

/**
 * A row of stems with two dosing lanes each side. Loose bone meal is fed into both lane inlets; a player
 * at the stream exit counts the kelp. Dispensers and lane hoppers are measured for bone meal.
 */
function stemRow(name: string, stems: number, cutPeriod = 156): Scenario {
  let exit: Vec3 = [0, 0, 0];
  const supplies: Vec3[] = [];
  const r = assembly(name, (f) => {
    const row = f.add(KelpStemRow, { stems, cutPeriod }).at([0, 0, 0]);
    exit = row.template.portView.get("kelp")!.cells[0]!;
    // Platform for the counting player just past the exit
    const [x, y, z] = exit;
    f.block(B.stone()).at([x, y - 1, z]);
    for (const dx of [-1, 1]) for (const dy of [0, 1]) f.block(B.glass()).at([x + dx, y + dy, z]);
    f.block(B.glass()).at([x, y + 2, z]);
    f.block(B.glass()).at([x, y, z + 1]);
    f.block(B.glass()).at([x, y + 1, z + 1]);
    // A chest of bone blocks above each press hopper
    for (const port of ["blocksWest", "blocksEast"]) {
      const [px, py, pz] = row.template.portView.get(port)!.cells[0]!;
      f.block(B.chest()).at([px, py + 1, pz]);
      supplies.push([px, py + 1, pz]);
    }
  }).resolve();
  const containers = [...r.blocks.values()].filter((b) => /:(dispenser|hopper|crafter|chest)$/.test(b.block.id)).map((b) => b.pos);
  const levers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.block.props["powered"] === true).map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { afkSpot: exit },
    durationTicks: 14_000,
    warmupTicks: 4_000,
    sampleEveryTicks: 1_000,
    actions: [
      ...supplies.map((at) => ({ type: "insert" as const, at, item: "minecraft:bone_block", count: 1728 })),
      { type: "wait", ticks: 40 },
      ...levers.map((at) => ({ type: "use" as const, at })),
    ],
    measure: { containers, player: true, items: ["minecraft:bone_block", meal, kelp] },
  });
}

scenarios["stem-row-7"] = () => stemRow("stem-row-7", 7);
scenarios["stem-row-7-short"] = () => ({ ...stemRow("stem-row-7-short", 7), durationTicks: 2_400, warmupTicks: 400, sampleEveryTicks: 400 });
