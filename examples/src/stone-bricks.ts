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
function trials(layout: typeof plan.ranked[number], minimum: number, name: string) {
  return commission(layout.design.resolve(), {
    name, durationTicks: 12_000, warmupTicks: 400, sampleEveryTicks: 400,
    minimum: { "minecraft:stone_bricks": minimum }, clean: true,
    operator: { at: layout.operator! },
  }).suite;
}
export const scenarios: ReturnType<typeof trials> = {
  ...trials(plan, 17_900, "stone-bricks"),
  single: () => trials(brickPlan(9_000), 8_950, "stone-bricks-single").production!(),
  "single-operator": () => trials(brickPlan(9_000), 8_950, "stone-bricks-single").operator!(),
  wide: () => trials(plan.ranked.at(-1)!, 17_900, "stone-bricks-wide").production!(),
};
export default plan.design;
