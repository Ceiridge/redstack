/** Four open fruit sites per stem. See docs/designs/pumpkin-harvest.md. */
import { B, DIR_VECTORS, M, type Environment, type Vec3, add, assembly, component, growthFactor, ticksForRandomTicks } from "@redstack/core";
import { Chest, HopperLine, vanilla } from "@redstack/stdlib";
import { type Action, type Scenario, scenario } from "@redstack/testing";

const FRUIT = "minecraft:pumpkin";
const LEVER: Vec3 = [-1, 4, 2];
const PITCH = 4; // Three soil columns and one shared glass wall.
const SIDES = ["north", "east", "south", "west"] as const;
const farmland = B.of("farmland", { moisture: 7 });

const PumpkinCell = component({ name: "PumpkinCell", status: "game-tested" }, (c) => {
  const root = c.origin(farmland);
  const stem = c.block(B.of("pumpkin_stem", { age: 7 })).above(root);
  const sensor = c.block(B.observer().watching("down")).above(stem);
  for (const side of SIDES) {
    const soil = c.block(B.of("mud")).nextTo(root, side);
    // Strict paste sends no neighbor updates. Save the actual paused state:
    // the heads reserve the fruit sites until the player releases the lever.
    c.block(B.of("piston_head", { type: "normal", short: false }).pushing("down")).above(soil);
    c.block(B.piston().pushing("down").with({ extended: true })).above(soil, 2);
  }

  // Keep the corners tilled. The air below each light also lets light reach the stem.
  for (const z of [-1, 1]) {
    for (const x of [-1, 1]) {
      const corner = c.block(farmland).at([x, 0, z]);
      c.keepClear(corner.up);
      c.block(B.of("glowstone")).above(corner, 2);
    }
    // A piston can kick a drop onto any of the nine soil blocks.
    c.line(B.hopper().outputTo(z < 0 ? "south" : "north"), [-1, -1, z], "east", 3);
    c.line(M.window, [-1, 1, 2 * z], "east", 3);
  }
  const water = c.block(B.water()).behind(root, 2);
  c.block(M.floor).below(water);
  for (const side of ["west", "east", "south"] as const) c.block(M.wall).nextTo(water, side);

  // A cross above the observer powers all four pistons by Java quasi-connectivity.
  // The repeater holds the cross high to park the heads in the four fruit cells.
  const cross = c.block(B.of("redstone_wire", {
    north: "side", east: "side", south: "side", west: "side", power: 15,
  })).above(sensor);
  const stop = c.block(M.support).above(cross);
  const gate = c.block(B.repeater().signalTowards("north").with({ powered: true })).behind(stop);
  c.block(M.support).below(gate);
  c.input("pause", gate, { kind: "signal", description: "High holds all four heads down after two game ticks." });

  // CropBlock.getGrowthSpeed: 1 + 3 (center) + 4 × 3/4 (corners) = 7.
  // StemBlock.randomTick: one success in floor(25 / 7) + 1 trials. No shared sites.
  c.output("drops", [[-1, -1, 0], root.down, [1, -1, 0]], { item: FRUIT, rate: {
    perHour: 72_000 / ticksForRandomTicks(c.env, 4) * growthFactor(c.env, "pumpkin"),
    basis: "estimate", note: "Four open mud sites, immediate reset and full recovery. See docs/designs/pumpkin-harvest.md.",
  } });
});

export function pumpkinHarvest(stems = 4, env: Environment = vanilla) {
  if (!Number.isInteger(stems) || stems < 1 || stems > 4) {
    throw new Error("pumpkinHarvest: use a whole number of stems from 1 to 4 to stay within the pause line.");
  }
  return assembly(`pumpkin-harvest-${stems}`, (f) => {
    const end = (stems - 1) * PITCH;
    const belt = f.add(HopperLine, { length: end + 3 }).rotated(1).at([-1, -1, 0]);
    belt.to(Chest({ item: FRUIT }));
    f.keepClear([end + 2, 0, 0]); // Chest lid.
    for (let x = -2; x <= end + 2; x += PITCH) f.line(M.window, [x, 1, -1], "south", 3);

    const lever = f.block(B.of("lever", { face: "floor", facing: "south", powered: true })).at(LEVER);
    f.line(M.support, lever.down, "east", end + 2);
    f.line(i => B.of("redstone_wire", { power: 15 - i }), lever.neighbor("east"), "east", end + 1);
    const row = f.row(PumpkinCell, stems, [PITCH, 0, 0]);
    row[0]!.at([0, 0, 0]);
    for (const [i, cell] of row.entries()) {
      f.output(`pause-${i}`, [i * PITCH, 4, 1], { kind: "signal", description: "High while paused." });
      f.connect(f.port(`pause-${i}`), cell.port("pause"));
      f.connect(cell.port("drops"), belt.port("in"));
    }
    f.input("enable", lever, { kind: "signal", optional: true, description: "Low to grow. High to harvest once and pause." });
    const startup = "Fill the water pockets. Till the center and corners. Plant only the center. Switch the lever off to run.";
    f.contract({ endpoints: { enable: { role: "control", startPowered: false } }, startup, full: "spill" });
    f.note(startup, lever);
    f.note("Power the lever to pause. Empty the pumpkin chest before it fills.");
    f.viewpoint(lever, "operator");
  }, { env });
}

export const small = () => pumpkinHarvest(1);
export default () => pumpkinHarvest();

const toggle: Action = { type: "use", at: LEVER };
const wait = (ticks: number): Action => ({ type: "wait", ticks });
const start = [wait(40), toggle, wait(40)];

// Match both changes in StemBlock.randomTick. Placing only a pumpkin misses the observer.
function attach(x: number, side: typeof SIDES[number]): Action[] {
  const stem: Vec3 = [x, 1, 0];
  return [
    { type: "set", at: add(stem, DIR_VECTORS[side]), block: FRUIT },
    { type: "set", at: stem, block: `minecraft:attached_pumpkin_stem[facing=${side}]` },
  ];
}

function harvest(stems: number): Scenario {
  const actions = [...start];
  for (let round = 0; round < 4; round++) {
    if (round === 2) actions.push(toggle, wait(80), toggle, wait(40));
    for (const side of SIDES) {
      for (let i = 0; i < stems; i++) actions.push(...attach(i * PITCH, side));
      actions.push(wait(40));
    }
  }
  const count = stems * 4 * SIDES.length;
  return scenario(pumpkinHarvest(stems).resolve(), {
    name: `pumpkin-harvest-burst-${stems}`, actions,
    world: { gamerules: { random_tick_speed: 0 } },
    requires: ["redstone", "block-updates", "items"], durationTicks: 320,
    expectations: [
      { type: "stock-range", item: FRUIT, at: "end", min: count, max: count },
      { type: "no-ground-items" }, { type: "no-stuck-hoppers" },
    ],
  });
}

function growth(stems: number): Scenario {
  return scenario(pumpkinHarvest(stems).resolve(), {
    name: `pumpkin-harvest-growth-${stems}`, actions: start,
    requires: ["redstone", "block-updates", "items", "random-ticks"],
    durationTicks: (stems === 1 ? 6 : 3) * 72_000, sampleEveryTicks: 18_000, repeats: 3,
    expectations: [{ type: "matches-flow-model", tolerance: 0.15 }, { type: "no-stuck-hoppers" }],
  });
}

export const releaseScenarios = ["pumpkin-harvest-growth-4", "pumpkin-harvest-burst-4", "pumpkin-harvest-pause"];

export const scenarios: Record<string, () => Scenario> = {
  "pumpkin-harvest-burst-1": () => harvest(1),
  "pumpkin-harvest-burst-4": () => harvest(4),
  "pumpkin-harvest-growth-1": () => growth(1),
  "pumpkin-harvest-growth-4": () => growth(4),
  "pumpkin-harvest-pause": () => scenario(pumpkinHarvest().resolve(), {
    name: "pumpkin-harvest-pause",
    requires: ["redstone", "block-updates", "items", "random-ticks"],
    world: { gamerules: { random_tick_speed: 96 } },
    durationTicks: 1_200, expectations: [
      { type: "stock-range", item: FRUIT, min: 0, max: 0 },
      { type: "no-ground-items" }, { type: "no-stuck-hoppers" },
    ],
  }),
  // Probe at 0, 2 and 20 ticks. Does the north soil survive a full observer cycle?
  "pumpkin-harvest-soil": () => scenario(small().resolve(), {
    name: "pumpkin-harvest-soil", world: { gamerules: { random_tick_speed: 0 } },
    requires: ["redstone", "items", "block-updates"], durationTicks: 80,
    actions: [...start, ...SIDES.map((side): Action => ({
      type: "set", at: DIR_VECTORS[side], block: farmland.toString(),
    })), ...attach(0, "north")],
  }),
};
