import { B, type ComponentBuilder, M, type Vec3, assembly, component, material } from "@redstack/core";
import { Chest, CompostCell, TorchClock } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const meal = "minecraft:bone_meal";
const lanes = [-2, -1, 1, 2];
const dust = B.of("redstone_wire");
const lining = material("mossBedLining", ["minecraft:smooth_stone", "minecraft:bricks"], "smooth_stone");
const starter: Vec3 = [0, -4, 0];
const lever: Vec3 = [-3, -3, 3];
const chest: Vec3 = [2, -4, 2];

/** Four pistons push fresh stone into the bed. The seed sits below it, outside their paths. */
function buildBed(c: ComponentBuilder, solid: string) {
  c.fill(solid, [-2, -2, -3], [-1, -1, 3]);
  c.fill(solid, [1, -2, -3], [2, -1, 3]);
  for (const z of [-3, 1]) c.fill(solid, [0, -2, z], [0, 0, z + 2]);
  c.block(B.observer().watching("up")).at([0, 0, 0]);
  const shear = c.block(B.piston().pushing("down")).at([0, -1, 0]);
  c.keepClear(shear.down);
  c.block("minecraft:moss_block").at([0, -3, 0]);
  for (const x of lanes) {
    c.block(B.piston().pushing("south")).at([x, 0, -5]);
    c.line(M.wall, [x, 0, -4], "south", 8);
    c.block("minecraft:obsidian").at([x, 0, 4]);
    c.accept("piston-blocked", [x, 0, -5], "as saved, the lane holds stone up to the obsidian; moss grows into it, and moss breaks when pushed, so each push ends at the first moss block");
  }
  // Keep the top of the bed open for growth, the gate and the stream over the catch hoppers.
  for (let z = -2; z <= 3; z++) {
    for (let x = -3; x <= 3; x++) c.keepClear([x, 1, z]);
  }
  for (const x of [-3, 0, 3]) {
    c.block(B.of("smooth_stone_slab", { type: "bottom", waterlogged: true })).at([x, 0, -4]);
    c.block(solid).at([x, 0, -5]);
  }
  c.block(B.observer().watching("down")).at([-3, 0, -3]);
  c.block(solid).at([3, 0, -3]);
  c.line(solid, [-3, -1, -4], "east", 7);
  c.line(solid, [-3, 1, -5], "east", 7);
  c.line(B.of("lava", { level: 0 }), [-3, 1, -4], "east", 7);
  c.note("For a survival build, place seven lava sources along this row after you waterlog the three slabs below.", [-3, 1, -4]);
  c.line(solid, [-3, 1, -3], "east", 7);
  for (const x of [-4, 4]) c.line(solid, [x, 0, -4], "up", 2);
}

/** The gate closes on a level signal. Unlike bucket dispensers it needs no initial pulse to find its phase. */
function buildFlushGate(c: ComponentBuilder, solid: string) {
  c.line(solid, [-4, 0, -2], "south", 6);
  c.line(B.water(), [-4, 1, -2], "south", 6);
  c.note("Fill the six cells behind the piston gate with water sources.", [-4, 1, -2]);
  c.line(solid, [-5, 1, -2], "south", 6);
  c.line(solid, [-3, 0, -2], "south", 6);
  c.line(B.piston().pushing("down"), [-3, 2, -2], "south", 6);
  c.line(solid, [-3, 3, -2], "south", 6);
  c.line(dust, [-3, 4, -2], "south", 6);
  c.fill(solid, [4, 1, -2], [4, 2, 3]);
  c.fill(solid, [-4, 1, 4], [4, 2, 4]);
  c.block(solid).at([-4, 1, -3]);
}

function buildDrive(c: ComponentBuilder, solid: string, period: number) {
  const clock = c.add(TorchClock, { period }).at([-3, -4, 3]);
  const supported = (pos: Vec3, block: ReturnType<typeof B.of>) => c.block(solid).below(c.block(block).at(pos));
  c.input("drive", c.block(solid).at([0, -4, 3]), { kind: "signal" });
  c.connect(clock.port("out"), c.port("drive"));
  supported([0, -4, 2], dust);
  supported([0, -4, 1], B.repeater().signalTowards("north"));

  // Three points on the return side of the clock give several stone pushes per moss dose.
  for (const z of [2, 0, -2]) c.block(B.observer().watching("down")).at([-3, -3, z]);
  for (let z = -3; z <= 2; z++) supported([-3, -1, z], dust);
  c.block(dust).at([-3, 2, -3]);
  supported([-3, 3, -4], dust);
  c.line(dust, [-3, 2, -5], "east", 6);

  // Read the rear dust before it enters the return repeaters. Five inversions hold the gate shut at rest.
  supported([-4, -4, -4], B.repeater().signalTowards("west"));
  c.block(solid).at([-5, -4, -4]);
  for (const y of [-3, -1, 1, 3]) c.block(solid).above(c.block("minecraft:redstone_torch").at([-5, y, -4]));
  c.block(B.of("redstone_wall_torch", { facing: "south" })).at([-5, 4, -3]);
  for (const x of [-5, -4]) supported([x, 4, -2], dust);
}

function buildReturn(c: ComponentBuilder, solid: string, split: boolean) {
  const taps = split ? [0, 3] : [3];
  c.line((i) => B.hopper().outputTo(taps.includes(i - 2) ? "down" : "south"), [3, 0, -2], "south", 6);
  for (const z of taps) {
    const bin: Vec3 = [3, -1, z];
    const compost = c.add(CompostCell, { inletHopper: false }).at(bin);
    c.output(`harvest-${z}`, bin);
    c.connect(c.port(`harvest-${z}`), compost.port("in"));
    const hopper = c.block(B.hopper().outputTo(z === 3 ? "west" : "south")).at([3, -3, z]);
    c.input(`return-${z}`, hopper, { item: meal });
    c.connect(compost.port("out"), c.port(`return-${z}`));
  }
  if (split) c.line(B.hopper().outputTo("south"), [3, -3, 1], "south", 2);
  c.line(B.hopper().outputTo("north"), [2, -3, 3], "north", 2);
  c.line(B.hopper().outputTo("west"), [2, -3, 1], "west", 3);
  c.block(B.hopper().outputTo("north")).at([-1, -3, 1]);
  c.block(B.hopper().outputTo("down")).at([-1, -3, 0]);
  c.block(B.hopper().outputTo("east")).at([-1, -4, 0]);
  // Dispenser signal 2 starts at 42 meal. Below that, lock the hopper that pulls surplus out of the return line.
  c.block(solid).below(c.block(B.comparator().signalTowards("east")).at([1, -4, 0]));
  c.block(solid).below(c.block(B.comparator("subtract").signalTowards("south")).at([2, -4, 0]));
  const reference = c.block(B.of("composter", { level: 2 })).at([2, -4, -1]);
  c.note("For a survival build, fill this reference composter to level 2. Leave it there.", reference);
  c.block(B.hopper().outputTo("south")).at([2, -4, 1]);
}

// Moving the rear clock tap changes the phase of the gate. Rates only apply to the measured layouts.
const measurements = [
  { period: 184, split: false, perHour: 308.7 },
  { period: 192, split: false, perHour: 305.2 },
  { period: 196, split: false, perHour: 306.0 },
  { period: 184, split: true, perHour: 323.3 },
] as const;

const CompactMoss = component({ name: "CompactMoss", status: "game-tested", params: { period: 184, split: true } }, (c, { period, split }) => {
  const measured = measurements.find((m) => m.period === period && m.split === split);
  if (!measured) throw new Error("CompactMoss: use 184, 192 or 196 ticks with one composter, or 184 with two.");
  const solid = c.material(lining);
  buildBed(c, solid);
  buildFlushGate(c, solid);
  buildDrive(c, solid, period);
  buildReturn(c, solid, split);
  c.input("starter", c.block(B.of("dispenser").outputTo("up")).at(starter), { item: meal, description: "Put 42 bone meal in this upward-facing dispenser once." });
  c.input("enable", lever, { kind: "signal", description: "Flip the clock lever off to run. Flip it on to stop." });
  c.output("surplus", chest, { item: meal, rate: { perHour: measured.perHour, basis: "measured",
    note: "Fabric 26.3, chest-only measurements after warm-up. See docs/experiments/compact-moss.md." } });
});

/** One regenerating bed, two working composters. Fabric 26.3: 323 ± 5 surplus bone meal/h into the chest (six runs). */
export function compactMossFarm(period = 184, split = period === 184) {
  return assembly("compact-moss", (c) => {
    const farm = c.add(CompactMoss, { period, split }).at([0, 0, 0]);
    c.expose("starter", farm.port("starter"));
    c.expose("enable", farm.port("enable"));
    const store = c.add(Chest, { item: "minecraft:bone_meal" }).at(chest);
    c.connect(farm.port("surplus"), store.port("in"));
    c.note("Build the fluid walls first. Fill the slabs with water before placing the lava. Leave the clock lever powered during setup.");
    c.note("Add the starter meal, then release the lever. Collect only from the chest.");
  });
}

export function compactMossScenario(period = 184, split = period === 184) {
  return scenario(compactMossFarm(period, split).resolve(), {
    requires: ["items", "block-updates", "redstone", "fake-player", "composting"],
    durationTicks: 80_000, warmupTicks: 8_000, sampleEveryTicks: 2_000, repeats: 3,
    actions: [{ type: "wait", ticks: 400 }, { type: "insert", at: starter, item: meal, count: 42 }, { type: "use", at: lever }],
    measure: { items: [meal], containers: [chest] },
    expectations: [{ type: "rate-at-least", item: meal, perHour: 200 }, { type: "matches-flow-model", tolerance: 0.12 }],
  });
}

/** With the same 42-item start, the seed stock may vary by a few items across a clock cycle. */
export function compactMossReserveScenario() {
  const base = compactMossScenario();
  return scenario(base.assembly, {
    ...base, name: "compact-moss-reserve", warmupTicks: 0, durationTicks: 72_000,
    measure: { items: [meal], containers: [starter] },
    expectations: [{ type: "stock-range", item: meal, min: 38, max: 44 }],
  });
}

/** Stop mid-cycle, drain the harvest, then restart from the same seed stock. */
export function compactMossRestartScenario() {
  const base = compactMossScenario();
  return scenario(base.assembly, {
    ...base, name: "compact-moss-restart", placement: "strict",
    actions: [...base.actions, { type: "wait", ticks: 3_671 }, { type: "use", at: lever },
      { type: "wait", ticks: 2_000 }, { type: "use", at: lever }],
  });
}

/** After the buffered harvest has drained, a stopped farm produces no more surplus. */
export function compactMossStoppedScenario() {
  const base = compactMossScenario();
  return scenario(base.assembly, {
    ...base, name: "compact-moss-stopped", durationTicks: 16_000, warmupTicks: 8_000, repeats: 1,
    actions: [...base.actions, { type: "wait", ticks: 3_671 }, { type: "use", at: lever }],
    expectations: [{ type: "rate-at-most", item: meal, perHour: 0 }],
  });
}

export default compactMossFarm();
