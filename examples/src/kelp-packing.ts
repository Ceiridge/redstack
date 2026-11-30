import { B, type Vec3, add, assembly, component, growthFactor, ticksForRandomTicks } from "@redstack/core";
import { BatchHopper, Chest, Crafter, EdgeDetector, ShulkerLoader, SmelterArray, TorchClock, plantPackingBed } from "@redstack/stdlib";
import { type Action, scenario } from "@redstack/testing";

const raw = "minecraft:kelp";
const dried = "minecraft:dried_kelp";
const product = "minecraft:dried_kelp_block";
const charcoal = "minecraft:charcoal";
const meal = "minecraft:bone_meal";
const box = "minecraft:shulker_box";
const period = 24;
const pulsePeriod = 196;
const clockOrigin = (pulse: boolean): Vec3 => [pulse ? -5 : -3, 2, -3];
const mealBarrels: Vec3[] = Array.from({ length: 11 }, (_, i) => [-1 - i, 1, 0]);
// The first barrel has the bed wall above it. The other ten can hold a second tier for long AFK runs.
const mealStorage = (longRun: boolean) => longRun ? [...mealBarrels, ...mealBarrels.slice(1).map((p) => add(p, [0, 2, 0]))] : mealBarrels;
type Mode = "natural" | "assisted" | "batch" | "pulse";
const hasBatchGate = (mode: Mode) => mode === "batch" || mode === "pulse";
function fuelBarrels(mode: Mode): Vec3[] {
  if (hasBatchGate(mode)) return [[0, -2, 2]];
  return [[0, 0, 2], [-1, 0, 2], [-2, 0, 2]];
}

const KelpBed = component({ name: "PackingKelpBed", params: { assisted: false, pulse: false } }, (c, { assisted, pulse }) => {
  const origin = clockOrigin(pulse);
  const clock = c.add(TorchClock, { period: pulse ? pulsePeriod : period }).at(origin);
  const outlets = plantPackingBed(c, 7, assisted ? [1] : []);
  let signal = clock.port("out");
  if (pulse) {
    const detector = c.add(EdgeDetector).attach("in", signal);
    signal = detector.port("out");
  }
  c.connect(signal, c.port("drive"));
  c.input("switch", add(origin, [0, 1, 0]), { kind: "signal", description: "Lever powered: stop. Release it to harvest." });
  const potential = 7 * 0.14 * 72_000 / ticksForRandomTicks(c.env, 1) * growthFactor(c.env, "kelp");
  // Square wave: the piston extends for half the cycle. Edge detector: two ticks on every clock edge.
  // Allow five more ticks for the water to refill. This estimates available growth time, not actual drops.
  const harvestInterval = pulse ? pulsePeriod / 2 : period;
  const extendedTicks = pulse ? 2 : period / 2;
  const natural = potential * (1 - (extendedTicks + 5) / harvestInterval);
  c.output("kelp", outlets, { item: raw, rate: { perHour: natural, basis: "estimate", note: "Seven tips, 14% growth per random tick while the cut cell has refilled." } });
  if (assisted) c.converts("meal", "kelp", { input: meal, output: raw, maxPerHour: 72_000 / period }, "estimate");
});

/** Compare the same seven stems, charcoal smokers, press and loader. The batch variant holds sparse harvests before smoking. */
export function kelpPacking(mode: Mode = "natural", longRun = false) {
  const assisted = mode === "assisted";
  const dy = hasBatchGate(mode) ? -2 : 0;
  return assembly(`kelp-packing-${mode}`, (c) => {
    const bed = c.add(KelpBed, { assisted, pulse: mode === "pulse" }).at([0, 0, 0]);
    c.expose("switch", bed.port("switch"));
    if (assisted) {
      for (const pos of mealStorage(longRun)) {
        const supply = c.block(B.of("barrel")).at(pos);
        c.block(B.hopper().outputTo(pos[1] === 1 ? "east" : "down")).below(supply);
      }
      c.block(B.hopper().outputTo("east")).at([0, 0, 0]);
      c.output("feed", [1, 0, 0], { item: meal, external: true, rate: { perHour: 72_000 / period, basis: "estimate" } });
      c.connect(c.port("feed"), bed.port("meal"));
      c.note("Stock the row of barrels with bone meal.", mealBarrels[0]);
    }
    const smokers = c.add(SmelterArray, { kind: "smoker", count: 5, input: raw, output: dried, fuel: charcoal }).at([0, -2 + dy, 1]);
    let harvest = bed.port("kelp");
    if (hasBatchGate(mode)) {
      const gate = c.add(BatchHopper).attach("in", harvest);
      harvest = gate.port("out");
    }
    c.connect(harvest, smokers.port("in"));
    for (const pos of fuelBarrels(mode)) {
      c.block(B.of("barrel")).at(pos);
      if (pos[0] < 0) c.block(B.hopper().outputTo("east")).at(add(pos, [0, -1, 0]));
    }
    c.note("Stock these barrels with charcoal.", fuelBarrels(mode)[0]);
    c.output("fuel", [0, -1 + dy, 2], {
      item: charcoal, external: true,
      rate: { perHour: 450, basis: "game-mechanic", note: "Fuel capacity for five busy smokers. See the packing scenarios for consumption." },
    });
    c.connect(c.port("fuel"), smokers.port("fuel"));
    const press = c.add(Crafter, { recipe: { pattern: ["KKK", "KKK", "KKK"], key: { K: dried }, result: product } }).attach("in", smokers.port("out"));
    const loader = c.add(ShulkerLoader).at([6, -8 + dy, 2]);
    c.route(press.port("out"), loader.port("in"));
    // The loader's flow counts the blocks inside each box. A chest slot holds one full box.
    loader.to(Chest({ stackSize: 27 * 64 }));
    c.expose("boxes", loader.port("boxes"));
    c.note("Stock this hopper with empty shulker boxes.", [6, -6 + dy, 2]);
    c.note("Collect full boxes from this chest.", [6, -10 + dy, 4]);
    c.note("Release the powered lever to start harvesting. Power it again to stop.", add(clockOrigin(mode === "pulse"), [0, 1, 0]));
  });
}

export function kelpPackingScenario(mode: Mode, longRun = false) {
  const assisted = mode === "assisted";
  const r = kelpPacking(mode, longRun).resolve();
  const loader = r.instances.get("ShulkerLoader#1")!;
  const actions: Action[] = [
    ...fuelBarrels(mode).map((at): Action => ({ type: "insert", at, item: charcoal, count: 1728 })),
    { type: "insert", at: loader.ports.get("boxes")!.absCells[0]!, item: box, count: 4, stack: 1 },
    { type: "use", at: add(clockOrigin(mode === "pulse"), [0, 1, 0]) },
  ];
  if (assisted) actions.unshift(...mealStorage(longRun).map((at): Action => ({ type: "insert", at, item: meal, count: 1728 })));
  const containers = [...r.blocks.values()].filter(({ block }) =>
    /:(barrel|hopper|crafter|smoker|dispenser|shulker_box|chest)$/.test(block.id)).map((b) => b.pos);
  return scenario(r, {
    requires: ["items", "block-updates", "redstone", "random-ticks", "fake-player"],
    repeats: 3, durationTicks: assisted ? 180_000 : 288_000, warmupTicks: assisted ? 108_000 : 72_000, sampleEveryTicks: 12_000,
    actions, measure: { containers, items: [product, charcoal, meal, raw, dried] },
    expectations: mode === "pulse" || assisted
      ? [{ type: "matches-flow-model", tolerance: assisted ? 0.08 : 0.25 }]
      : [{ type: "rate-at-least", item: product, perHour: 1 }],
  });
}

export default kelpPacking();

/** Charge all fuel and fertilizer up to delivery. For revenue, count only the final chest. */
export function kelpPackingFullBox() {
  const base = kelpPackingScenario("assisted", true);
  const chest = base.assembly.instances.get("Chest#1")!.origin;
  const supplies = [...base.assembly.blocks.values()].filter(({ instanceId, block }) =>
    (instanceId === base.assembly.name || instanceId === "SmelterArray#1" || instanceId.startsWith("PackingKelpBed#1/"))
      && /:(barrel|hopper|smoker|dispenser)$/.test(block.id)).map((b) => b.pos);
  return scenario(base.assembly, {
    ...base, name: "kelp-packing-full-box", repeats: 1, durationTicks: 840_000, warmupTicks: 0,
    measure: { containers: [chest, ...supplies], items: [product, box, meal, charcoal] },
    expectations: [
      { type: "stock-range", at: "end", item: box, min: 2, max: 2 },
      { type: "stock-range", at: "end", item: product, min: 3456, max: 3456 },
    ],
  });
}
