import { hopperItemsPerHour, runChecks, VANILLA_26_3 } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import type { Process } from "@redstack/economy";
import { type GameData, findGameJar, gridMaterials, loadGameData } from "@redstack/recipes";
import { type Recipe, craftLine, farm, multiCraftLine } from "@redstack/stdlib";
import { commission, multiCraftTrials } from "@redstack/testing";
import { checkOptions } from "./assembly-io.js";

/** A candidate for the one-feed, one-output-hopper machine. */
export function craftName(game: GameData, id: string, item: string) {
  if (!game.grids.has(id)) return;
  const c = game.conversions.find(x => x.id === id);
  if (!c || Object.keys(c.outputs).length !== 1 || !c.inputs[0]?.options.includes(item) ||
      Object.values(c.outputs)[0]! > c.inputs[0].count || itemFacts(item).maxStackSize !== 64) return;
  return `craft:${id.slice(10)}${c.inputs[0].options.length === 1 ? "" : `@${item.slice(10)}`}`;
}

export function jobTarget(game: GameData, p: Process) {
  if (p.recipe?.station !== "crafting") return;
  const id = p.recipe.id;
  const single = craftName(game, id, Object.keys(p.inputsPerHour)[0]!);
  if (single) return single;
  if (!game.ingredientGrids.has(id)) return;
  const c = game.conversions.find(x => x.id === id);
  if (!c || Object.keys(c.outputs).length !== 1) return;
  const items = gridMaterials(c, p.inputsPerHour);
  if (!items || new Set(items).size > 4 || items.some(i => itemFacts(i).maxStackSize !== 64)) return;
  const [output, count] = Object.entries(c.outputs)[0]!;
  const stack = itemFacts(output).maxStackSize;
  if (stack === 1 && new Set(items).size !== 2 || count > stack) return;
  return `craft:${id.slice(10)}${c.inputs.some(s => s.options.length > 1) ? `@${items.map(i => i.slice(10)).join("+")}` : ""}`;
}

/** Unambiguous groups in first-used order. An explicit vector also fixes tag choices. */
export function selectedRecipe(game: GameData, id: string, spec?: string): Recipe {
  const c = game.conversions.find(x => x.id === id);
  const pattern = game.ingredientGrids.get(id);
  if (!c || !pattern || Object.keys(c.outputs).length !== 1) throw new Error(`${id}: choose a standard recipe without remainders.`);
  const chosen = spec?.split("+").map(i => `minecraft:${i}`);
  const ingredients = c.inputs.map((s, i) => chosen ? chosen[i] : s.options.length === 1 ? s.options[0] : undefined);
  if (chosen && chosen.length !== c.inputs.length || ingredients.some((i, j) => !i || !c.inputs[j]!.options.includes(i))) {
    const example = c.inputs.map(s => s.options[0]!.slice(10)).join("+");
    throw new Error(`${id}: select a valid input for each group, e.g. craft:${id.slice(10)}@${example}.`);
  }
  const [result, count] = Object.entries(c.outputs)[0]!;
  return { pattern, key: Object.fromEntries(ingredients.map((v, i) => [String.fromCharCode(65 + i), v!])), result, count };
}

/** Check one material per eligible recipe. A passing layout still needs a game test. */
export function auditCraftLines(game: GameData) {
  const checked: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  for (const c of game.conversions) {
    if (!game.ingredientGrids.has(c.id)) continue;
    const inputsPerHour: Record<string, number> = {};
    for (const slot of c.inputs) {
      const item = slot.options.find(x => itemFacts(x).maxStackSize === 64);
      if (item) inputsPerHour[item] = (inputsPerHour[item] ?? 0) + slot.count;
    }
    const target = jobTarget(game, { id: c.id, name: c.id, inputsPerHour, outputsPerHour: c.outputs, site: { needsPlayerNearby: false },
      recipe: { id: c.id, station: "crafting", seconds: 1, basis: "estimate" } });
    if (!target) continue;
    try {
      const line = craftTarget(target, game);
      const a = line.default.resolve();
      const errors = runChecks(a, checkOptions(a)).filter(d => d.severity === "error");
      if (errors.length) throw new Error(errors.map(d => d.message).join(" "));
      line.scenarios.production!();
      checked.push(target);
    } catch (e) {
      failed.push({ target, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { checked, failed };
}

/** craft:recipe[@first+second][~lanes]. */
export function craftTarget(target: string, data?: GameData) {
  const match = /^craft:([a-z0-9_]+)(?:@([a-z0-9_]+(?:\+[a-z0-9_]+)*))?(?:~([1-4]|folded|row))?$/.exec(target);
  if (!match) throw new Error("Specify a recipe ID, e.g. craft:shears or craft:chest@oak_planks.");
  const game = data ?? loadGameData(findGameJar(process.env, process.cwd()));
  const id = `minecraft:${match[1]}`;
  const recipe = selectedRecipe(game, id, match[2]);
  const c = game.conversions.find(x => x.id === id)!;
  const slot = c.inputs[0]!;
  const { result, count = 1 } = recipe;
  const name = target.replace(/[:@+~]/g, "-");
  if (match[3] || c.inputs.length > 1 || count > slot.count) {
    const layout = match[3];
    const lanes = layout === "folded" || layout === "row" ? 1 : Number(layout ?? 1);
    const folded = layout === "folded" || layout !== "row" && lanes === 1 && new Set(Object.values(recipe.key)).size === 2;
    const design = multiCraftLine(name, recipe, { lanes, folded });
    const scenarios = multiCraftTrials(design, recipe);
    return { default: design, scenarios, releaseScenarios: Object.keys(scenarios) };
  }
  const rate = hopperItemsPerHour(VANILLA_26_3) * count / slot.count;
  const stack = itemFacts(result).maxStackSize;
  const serviceHours = Math.min(1 / 6, 48 * stack / rate);
  const plan = farm(name, {
    machine: craftLine(recipe), production: { [result]: rate },
    hours: 1, serviceHours, operator: "single-spot", packing: "loose",
  });
  const unit = slot.count * (72_000 / hopperItemsPerHour(VANILLA_26_3));
  const durationTicks = Math.floor(serviceHours * 72000 / unit) * unit - 2 * unit;
  const { suite } = commission(plan.design.resolve(), {
    name, durationTicks, warmupTicks: 4 * unit, sampleEveryTicks: 4 * unit,
    minimum: { [result]: rate * 0.98 }, clean: true, operator: { at: plan.operator! },
  });
  return { default: plan.design, scenarios: suite, releaseScenarios: Object.keys(suite) };
}
