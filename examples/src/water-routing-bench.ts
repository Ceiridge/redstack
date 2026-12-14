import { M, type Vec3, assembly, hopperItemsPerHour } from "@redstack/core";
import { Chest, HopperLine } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

const item = "minecraft:cobblestone";
const inlet: Vec3 = [0, 0, 0];

/** Two offset barriers force the stream to pass first south and then north. */
function bench(name: string, drops: number, barriers: boolean, continuous = false) {
  return assembly(name, (c) => {
    if (barriers) {
      c.fill(M.frame, [6, 0, -4], [6, -drops, 0]);
      c.fill(M.frame, [14, 0, 0], [14, -drops, 4]);
    }
    const perHour = hopperItemsPerHour(c.env);
    c.output("loose", inlet, {
      item,
      ...(continuous ? { rate: { perHour, basis: "game-mechanic", note: "Test feed at one hopper transfer rate." } } as const : {}),
    });
    const tap = c.add(HopperLine, { length: 1, exit: "down" }).at([20, -1 - drops, 0]);
    tap.to(Chest).internal();
    c.route(c.port("loose"), tap.port("in"), { via: "water", minPerHour: perHour });
  });
}

export const detour = () => bench("water-detour", 0, true);
export const downhill = () => bench("water-downhill", 2, false);
export const mixed = () => bench("water-mixed", 2, true);

/** Count only the contents of the chest after the receiver has time to drain. */
function pulse(make: typeof detour) {
  const count = 128;
  return scenario(make().resolve(), {
    requires: ["items", "block-updates"],
    durationTicks: 1_600, sampleEveryTicks: 200, repeats: 3,
    actions: [{ type: "wait", ticks: 200 }, { type: "drop", at: inlet, item, count }],
    measure: { items: [item] },
    expectations: [
      { type: "stock-range", item, min: count, max: count, at: "end" },
      { type: "no-ground-items" },
      { type: "no-stuck-hoppers" },
    ],
  });
}

export const scenarios: Record<string, () => Scenario> = {
  "water-detour": () => pulse(detour),
  "water-downhill": () => pulse(downhill),
  "water-mixed": () => pulse(mixed),
  "water-mixed-load": () => {
    const r = bench("water-mixed-load", 2, true, true).resolve();
    return scenario(r, {
      requires: ["items", "block-updates"],
      durationTicks: 4_800, warmupTicks: 800, sampleEveryTicks: 400, repeats: 3,
      actions: [{ type: "wait", ticks: 200 }],
      feeds: [{ at: inlet, item, perHour: hopperItemsPerHour(r.env), everyTicks: 80 }],
      measure: { items: [item] },
      expectations: [{ type: "matches-flow-model", tolerance: 0.01 }, { type: "no-stuck-hoppers" }],
    });
  },
};
