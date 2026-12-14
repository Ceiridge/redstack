import { craftLine, farm } from "@redstack/stdlib";
import { commission } from "@redstack/testing";

export const bricks = craftLine({
  pattern: ["SS.", "SS.", "..."], key: { S: "minecraft:stone" }, result: "minecraft:stone_bricks", count: 4,
});

export function brickPlan(perHour: number) {
  return farm("stone-bricks", {
    machine: bricks, production: { "minecraft:stone_bricks": perHour },
    hours: 1, serviceHours: 1 / 6, operator: "single-spot", packing: "loose",
  });
}

export const plan = brickPlan(18_000);
export const single = () => brickPlan(9_000).design;
export const wide = () => plan.ranked.at(-1)!.design;
export const scenarios = commission(plan.design.resolve(), {
  durationTicks: 12_000, warmupTicks: 400, sampleEveryTicks: 400,
  minimum: { "minecraft:stone_bricks": 17_900 }, clean: true,
  operator: { at: plan.operator! },
}).suite;
export default plan.design;
