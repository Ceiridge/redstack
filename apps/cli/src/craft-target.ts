import { hopperItemsPerHour, runChecks, VANILLA_26_3 } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import { type GameData, findGameJar, loadGameData } from "@redstack/recipes";
import { craftLine, farm } from "@redstack/stdlib";
import { commission } from "@redstack/testing";
import { checkOptions } from "./assembly-io.js";

/** A candidate for the one-feed, one-output-hopper machine. */
export function craftName(game: GameData, id: string, item: string) {
  if (!game.grids.has(id)) return;
  const c = game.conversions.find(x => x.id === id);
  if (!c || Object.keys(c.outputs).length !== 1 || !c.inputs[0]?.options.includes(item) ||
      Object.values(c.outputs)[0]! > c.inputs[0].count || itemFacts(item).maxStackSize !== 64) return;
  return `craft:${id.slice(10)}${c.inputs[0].options.length === 1 ? "" : `@${item.slice(10)}`}`;
}

/** Check one material per eligible recipe. A passing layout still needs a game test. */
export function auditCraftLines(game: GameData) {
  const checked: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  for (const c of game.conversions) {
    if (!game.grids.has(c.id)) continue;
    const target = c.inputs[0]!.options.map(item => craftName(game, c.id, item)).find(Boolean);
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

/** craft:recipe optionally followed by @ingredient for item tags. */
export function craftTarget(target: string, data?: GameData) {
  const match = /^craft:([a-z0-9_]+)(?:@([a-z0-9_]+))?$/.exec(target);
  if (!match) throw new Error("Specify a recipe ID, e.g. craft:shears or craft:chest@oak_planks.");
  const game = data ?? loadGameData(findGameJar(process.env, process.cwd()));
  const id = `minecraft:${match[1]}`;
  const c = game.conversions.find(x => x.id === id);
  const pattern = game.grids.get(id);
  if (!c || !pattern || Object.keys(c.outputs).length !== 1) throw new Error(`${id}: choose a single-ingredient recipe without remainders.`);
  const slot = c.inputs[0]!;
  const item = match[2] ? `minecraft:${match[2]}` : slot.options.length === 1 ? slot.options[0] : undefined;
  if (!item || !slot.options.includes(item)) throw new Error(`${id}: select a valid input, e.g. craft:${match[1]}@${slot.options[0]!.slice(10)}.`);
  const [result, count] = Object.entries(c.outputs)[0]!;
  const rate = hopperItemsPerHour(VANILLA_26_3) * count / slot.count;
  const stack = itemFacts(result).maxStackSize;
  const serviceHours = Math.min(1 / 6, 48 * stack / rate);
  const name = target.replace(/[:@]/g, "-");
  const plan = farm(name, {
    machine: craftLine({ pattern, key: { X: item }, result, count }), production: { [result]: rate },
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
