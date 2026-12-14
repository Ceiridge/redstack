/**
 * One cane row between a bank of pistons and a bank of observers.
 * The west relay joins the banks. The belt under the mud runs east to the chest.
 * See docs/designs/cane-harvest.md and docs/experiments/cane-harvest.md.
 */
import {
  B, M, type Environment, type Vec3, assembly, component, growthFactor, ticksForRandomTicks,
} from "@redstack/core";
import { Chest, HopperLine, vanilla } from "@redstack/stdlib";
import { type Action, type Scenario, scenario } from "@redstack/testing";

const CANE = "minecraft:sugar_cane";
const LEVER: Vec3 = [-1, 3, 3];
const SMALL = 6;
const LARGE = 13; // The turn from the relay uses two of the 15 dust positions.

// A sweep also cuts two-high neighbors. Their middle blocks lose the random ticks
// already spent towards a third block. See docs/experiments/cane-harvest.md.
function ageEfficiency(plants: number): number {
  if (plants === 1) return 1;
  if (plants === 2) return 0.83;
  if (plants === 3) return 0.78;
  return 0.76;
}

/** The glass and the end walls keep both drops over the mud. */
const CaneSlice = component({ name: "CaneSlice", status: "game-tested", params: { plants: LARGE } }, (c, { plants }) => {
  const soil = c.origin(B.of("mud"));
  const water = c.block(B.water()).inFrontOf(soil);
  c.block(M.floor).below(water);
  c.block(M.wall).inFrontOf(water);
  c.block(M.wall).above(water);
  const base = c.block(B.of(CANE, { age: 0 })).above(soil);
  const top = base.neighbor("up", 2);
  c.keepClear(base.up, top);
  c.block(M.window).above(top);
  c.line(M.window, base.neighbor("south"), "up", 2);

  const piston = c.block(B.piston().pushing("south")).inFrontOf(base.up);
  c.block(M.wall).above(piston);
  c.block(M.support).inFrontOf(piston);
  const sensor = c.block(B.observer().watching("north")).behind(top);
  c.block(M.support).behind(sensor.down);
  c.output("grown", sensor.neighbor("south"), { kind: "signal", description: "Two game ticks when the third block changes." });

  c.output("drops", soil.down, { item: CANE, rate: {
    perHour: 72_000 / ticksForRandomTicks(c.env, 16) * growthFactor(c.env, "sugar_cane") * ageEfficiency(plants),
    basis: "estimate", note: "Growth × age efficiency of a shared sweep (docs/experiments/cane-harvest.md).",
  } });
});

/** A powered lever holds the repeater high. The relay sees no further edges until restart. */
export function caneHarvest(plants = LARGE, env: Environment = vanilla) {
  if (!Number.isInteger(plants) || plants < 1 || plants > LARGE) {
    throw new Error(`caneHarvest: use a whole number of plants from 1 to ${LARGE}.`);
  }
  return assembly(`cane-harvest-${plants}`, (f) => {
    const belt = f.add(HopperLine, { length: plants }).rotated(1).at([0, -1, 0]);
    belt.to(Chest({ item: CANE }));
    f.keepClear([plants, 0, 0]); // Chest lid

    const row = f.row(CaneSlice, plants, [1, 0, 0], { plants });
    row[0]!.at([0, 0, 0]);
    const sense = f.line(i => B.of("redstone_wire", { power: 14 - i }), [0, 3, 2], "east", plants);
    f.input("sense", sense, { kind: "signal", description: "Any two-tick pulse requests a sweep." });
    f.line(B.of("redstone_wire"), [0, 3, -2], "east", plants);
    for (const slice of row) {
      f.connect(slice.port("drops"), belt.port("in"));
      f.connect(slice.port("grown"), f.port("sense"));
    }

    for (const x of [-1, plants]) {
      f.block(M.wall).at([x, 0, -1]);
      f.line(M.window, [x, 1, 0], "up", x < 0 ? 2 : 3);
    }
    // At the west end the relay doubles as the end wall. Both edges give a two-tick pulse.
    const lever = f.block(B.of("lever", { face: "floor", facing: "south", powered: true })).at(LEVER);
    f.line(M.support, lever.down, "north", 3);
    const tap = f.block(B.of("redstone_wire", { power: 15 })).inFrontOf(lever);
    const gate = f.block(B.repeater(4).signalTowards("north").with({ powered: true })).inFrontOf(tap);
    const relay = f.block(B.observer().watching("south")).inFrontOf(gate);
    for (const dust of f.line(B.of("redstone_wire"), relay.neighbor("north"), "north", 2)) {
      f.block(M.support).below(dust);
    }
    f.input("enable", lever, { kind: "signal", optional: true, description: "Low to run. High to finish a sweep and pause." });
    const startup = "Water first, then plant one cane on each mud block. Switch the lever off to run.";
    f.contract({ endpoints: { enable: { role: "control", startPowered: false } }, startup, full: "spill" });
    f.note(startup, lever);
    f.note("Power the lever to pause. Empty the cane chest before it fills.");
    f.viewpoint(lever, "operator");
  }, { env });
}

export const small = () => caneHarvest(SMALL);
export default () => caneHarvest();

const toggle: Action = { type: "use", at: LEVER };
const wait = (ticks: number): Action => ({ type: "wait", ticks });

/** Use real lever clicks. Let the start pulse end before adding the two upper blocks. */
function harvest(plants: number, mode: "burst" | "pause" | "restart" | "far"): Scenario {
  const actions: Action[] = [wait(40), toggle, wait(40)];
  if (mode === "pause" || mode === "restart") actions.push(toggle, wait(40));
  for (let x = mode === "far" ? plants - 1 : 0; x < plants; x++) {
    for (const y of [2, 3]) actions.push({ type: "set", at: [x, y, 0], block: CANE });
  }
  if (mode === "restart") actions.push(wait(300), toggle);
  const count = mode === "pause" ? 0 : mode === "far" ? 2 : plants * 2;
  return scenario(caneHarvest(plants).resolve(), {
    name: `cane-harvest-${mode}-${plants}`, actions,
    world: { gamerules: { random_tick_speed: 0 } },
    requires: ["redstone", "block-updates", "items"],
    durationTicks: 320, sampleEveryTicks: 40,
    expectations: [
      { type: "stock-range", item: CANE, at: "end", min: count, max: count },
      { type: "no-ground-items" }, { type: "no-stuck-hoppers" },
    ],
  });
}

function growth(plants: number): Scenario {
  return scenario(caneHarvest(plants).resolve(), {
    name: `cane-harvest-growth-${plants}`, actions: [wait(40), toggle],
    requires: ["redstone", "block-updates", "items", "random-ticks"],
    durationTicks: 5 * 72_000, warmupTicks: 72_000, sampleEveryTicks: 18_000, repeats: 3,
    expectations: [{ type: "matches-flow-model", tolerance: 0.1 }, { type: "no-stuck-hoppers" }],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "cane-harvest-burst-6": () => harvest(SMALL, "burst"),
  "cane-harvest-burst-13": () => harvest(LARGE, "burst"),
  "cane-harvest-far-13": () => harvest(LARGE, "far"),
  "cane-harvest-pause-13": () => harvest(LARGE, "pause"),
  "cane-harvest-restart-13": () => harvest(LARGE, "restart"),
  "cane-harvest-growth-6": () => growth(SMALL),
  "cane-harvest-growth-13": () => growth(LARGE),
};
