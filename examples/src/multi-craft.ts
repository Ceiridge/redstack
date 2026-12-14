import { type Recipe, multiCraftLine } from "@redstack/stdlib";
import { type Scenario, multiCraftTrials } from "@redstack/testing";

const tags: Recipe = {
  pattern: [".N.", "P..", "..."], key: { N: "minecraft:iron_nugget", P: "minecraft:paper" }, result: "minecraft:name_tag",
};
export const single = () => multiCraftLine("iron-tags-1", tags);
export const wide = () => multiCraftLine("iron-tags-4", tags, { lanes: 4 });
const unpack: Recipe = {
  pattern: ["I..", "...", "..."], key: { I: "minecraft:iron_ingot" }, result: "minecraft:iron_nugget", count: 9,
};
export const nuggets = () => multiCraftLine("iron-nuggets-2", unpack, { lanes: 2 });
const pair = multiCraftLine("iron-tags-2", tags, { lanes: 2 });
export const scenarios: Record<string, () => Scenario> = {
  ...multiCraftTrials(pair, tags),
  single: () => multiCraftTrials(single(), tags).production!(),
  wide: () => multiCraftTrials(wide(), tags).production!(),
  nuggets: () => multiCraftTrials(nuggets(), unpack).production!(),
  "nuggets-full": () => multiCraftTrials(nuggets(), unpack).full!(),
  "nuggets-resume": () => multiCraftTrials(nuggets(), unpack)["full-resume"]!(),
};
export default pair;
