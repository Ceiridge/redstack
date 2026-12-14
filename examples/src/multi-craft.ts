import { type Assembly, add, hopperItemsPerHour, interfaces, key, operatorSpot } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { type Recipe, multiCraftLine } from "@redstack/stdlib";
import { type Action, type Scenario, commission, scenario } from "@redstack/testing";

/** Commission the installed row. Only the supply chests receive ingredients. */
export function multiCraftTrials(design: Assembly, recipe: Recipe): Record<string, () => Scenario> {
  const a = design.resolve();
  const parts = interfaces(a);
  const root = parts.find(p => p.id === a.name)!;
  const upper = root.groups.upperEntry?.[0], lower = root.groups.lowerEntry?.[0];
  const chests = parts.flatMap(p => p.endpoints).filter(e => e.spec.role === "supply" || e.spec.role === "delivery");
  const outputs = chests.filter(e => e.spec.role === "delivery");
  const last = outputs.at(-1);
  const item = recipe.result, count = recipe.count ?? 1;
  const rate = analyzeFlow(a).storedPerHour[item];
  if (!upper || !lower || !rate || last?.spec.role !== "delivery") throw new Error("Supply the multiCraftLine assembly and its recipe.");
  const stack = last.spec.stack ?? 64;
  const period = Math.round(72_000 * outputs.length * count / rate);
  const ticks = 72_000 / hopperItemsPerHour(a.env);
  const slots = recipe.pattern.join("").split("").map(k => recipe.key[k]).filter(Boolean);
  const busiest = Math.max(...slots.map(id => slots.filter(other => id === other).length));
  // Fill the seeded slots, reach signal 2 and allow for the inlet, gate and first delivery.
  const prime = Math.ceil((63 * busiest + 23 + 2) * ticks) + 4 * period;
  const sampleEveryTicks = 8 * period;
  const warmupTicks = Math.ceil(prime / sampleEveryTicks) * sampleEveryTicks;
  const { suite, controls, out } = commission(a, {
    durationTicks: warmupTicks + 128 * period, warmupTicks, sampleEveryTicks, startupTicks: 40,
    minimum: { [item]: rate * 0.98 }, tolerance: 0.02, clean: true, operator: { at: upper },
    collect: 160 * count > 54 * stack,
  });
  const production = suite.production!();
  const noSpill = { type: "no-ground-items" } as const;
  const stopped = { type: "rate-at-most", item, perHour: 0 } as const;
  const wait = (ticks: number): Action => ({ type: "wait", ticks });
  const running = [...production.actions, wait(prime + 8 * period)];
  const paused = [...running, ...controls, wait(2 * period)];
  const quiet = { ...production, durationTicks: 32 * period, warmupTicks: 0, measure: { containers: out, items: [item] } };
  if (outputs.length > 1) {
    // Withhold just one double chest. Every other lane has enough ingredients to run.
    const empty = new Set(chests.filter(e => e.spec.role === "supply").at(-1)!.cells.map(key));
    const missing = (act: Action) => act.type === "insert" && empty.has(key(act.at));
    const starved = running.filter(act => !missing(act));
    suite.starved = () => ({
      ...quiet, name: `${a.name}-starved`, actions: starved,
      expectations: [noSpill, { type: "stock-range", item: "*", min: 0, max: 0 }],
    });
    suite["starved-resume"] = () => ({
      ...production, name: `${a.name}-starved-resume`, actions: [...starved, ...running.filter(missing)],
    });
  }
  suite.pause = () => ({
    ...quiet, name: `${a.name}-pause`, actions: paused,
    expectations: [stopped, noSpill, { type: "stock-range", item, min: 1, max: out.length * 27 * stack }],
  });
  suite.resume = () => ({ ...production, name: `${a.name}-resume`, actions: [...paused, ...controls] });

  // Block only the far end. Count the backlog too: a full chest alone cannot prove the gate stopped the row.
  const blocked: Action[] = [
    ...last.cells.map(at => ({ type: "insert" as const, item, at, count: 27 * stack, stack })),
    ...production.actions, wait(prime + 40 * period),
  ];
  const backlog = [1, 2].map(y => add(last.cells[0]!, [0, y, 0]));
  const threshold = Math.ceil(5 * stack / 14);
  suite.full = () => ({
    ...quiet, name: `${a.name}-full`, actions: blocked,
    measure: { containers: [...out, ...backlog], groups: { backlog }, items: [item] },
    expectations: [stopped, noSpill, { type: "stock-range", item: `${item}@backlog`, min: threshold, max: threshold + 2 * count }],
  });
  // Collection at tick zero frees the full chest. Allow the backed-up hopper to drain before measuring.
  suite["full-resume"] = () => ({
    ...production, name: `${a.name}-full-resume`, actions: blocked,
    measure: { containers: [], collect: out, items: [item] },
    warmupTicks: warmupTicks + 3_000, durationTicks: production.durationTicks + 3_000,
  });

  // Each aisle has its own click positions. One click opens both halves of a double chest.
  chests.forEach(({ cells, spec }, i) => {
    const target = cells[1]!;
    const entry = spec.role === "delivery" ? lower : upper;
    const afkSpot = operatorSpot(a, { entry, targets: [target] });
    const name = i ? `operator-${i + 1}` : "operator";
    suite[name] = () => scenario(a, {
      name: `${a.name}-${name}`, world: { afkSpot }, durationTicks: 100, requires: ["block-updates", "items", "fake-player"],
      actions: [{ type: "open-chest", lookAt: add(target, [0.5, 0.5, 0.5]) }], expectations: [noSpill],
    });
  });
  return suite;
}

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
