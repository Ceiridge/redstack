import { M, type Vec3, assembly, hopperItemsPerHour } from "@redstack/core";
import { Chest, HopperLine, routeUp } from "@redstack/stdlib";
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

const taps = [1, 3, 7];
export const overflow = () => assembly("water-overflow", (c) => {
  c.output("loose", inlet, { item });
  const inputs = taps.map((x) => {
    const tap = c.add(HopperLine, { length: 1, exit: "down" }).at([x, -1, 0]);
    tap.to(Chest).internal();
    return tap.port("in");
  });
  c.distribute(c.port("loose"), inputs, { via: "water" });
});

export const raised = () => assembly("water-lift", (c) => {
  c.output("loose", inlet, { item });
  const chest = c.add(Chest).at([12, 4, 0]).internal();
  routeUp(c, c.port("loose"), chest.port("in"), { via: "water", item, height: 5, minPerHour: 1200 });
});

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
  "water-lift": () => pulse(raised),
  "water-overflow": () => {
    const r = overflow().resolve();
    const chest = (x: number): Vec3 => [x, -2, 0];
    const actions = taps.slice(0, -1).flatMap((x) => [
      { type: "insert" as const, item, at: chest(x), count: 27 * 64 },
      { type: "insert" as const, item, at: [x, -1, 0] as Vec3, count: 304 },
    ]);
    return scenario(r, {
      durationTicks: 1_600, sampleEveryTicks: 200, repeats: 3,
      actions: [...actions, { type: "wait", ticks: 200 }, { type: "drop", at: inlet, item, count: 128 }],
      measure: {
        containers: taps.flatMap((x) => [chest(x), [x, -1, 0] as Vec3]), items: [item],
        groups: { first: [[1, -1, 0]], second: [[3, -1, 0]], last: [chest(7)] },
      },
      expectations: [
        ...["first", "second"].map((id) => ({ type: "stock-range" as const, item: `${item}@${id}`, min: 320, max: 320, at: "end" as const })),
        { type: "stock-range", item: `${item}@last`, min: 96, max: 96, at: "end" },
        { type: "no-ground-items" },
      ],
    });
  },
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
