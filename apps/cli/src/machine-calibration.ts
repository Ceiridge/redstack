import { runChecks } from "@redstack/core";
import type { Process, Workshop } from "@redstack/economy";
import type { GameData } from "@redstack/recipes";
import { itemFacts } from "@redstack/mechanics";
import { checkOptions } from "./assembly-io.js";
import { buildFigures } from "./compare-command.js";
import { craftTarget, jobTarget } from "./craft-target.js";

/** Reuse the same resolved lane across source sizes and comparisons. */
export function machineCalibration(game: GameData, workshop?: Workshop) {
  const build = (target: string) => {
    const design = craftTarget(target, game).default.resolve();
    const error = runChecks(design, checkOptions(design)).find(d => d.severity === "error");
    if (error) throw new Error(`${target}: ${error.message}`);
    const { outputs, inputs, box, blocks, unattendedHours, process } = buildFigures(design);
    return { target, outputs, inputs, box, blocks, unattendedHours, materials: process.buildCost, basis: "assembly-model" };
  };
  const cache = new Map<string, ReturnType<typeof build>>();
  function inspect(target: string) {
    if (!cache.has(target)) cache.set(target, build(target));
    return cache.get(target)!;
  }
  function apply(p: Process): Process {
    if (p.recipe?.station !== "crafting") return p;
    const target = jobTarget(game, p);
    if (!target) return p;
    const line = inspect(target);
    // A measured cycle or custom server timing changes capacity, not the bill.
    const recipe = { ...p.recipe, machineMaterials: p.recipe.machineMaterials ?? line.materials };
    if (recipe.basis === "measured" || workshop?.recipeSeconds?.[recipe.id] !== undefined ||
        workshop?.seconds?.crafting !== undefined || workshop?.hopperTicks !== undefined || workshop?.ticksPerSecond !== undefined) {
      return { ...p, recipe };
    }
    const [item, count] = Object.entries(p.outputsPerHour)[0]!;
    const perHour = line.outputs[item];
    if (!perHour || !(perHour > 0)) throw new Error(`${target}: no delivery of ${item} in the flow model.`);
    const runs = perHour / count;
    for (const [ingredient, n] of Object.entries(p.inputsPerHour)) {
      if (Math.abs((line.inputs[ingredient] ?? 0) - n * runs) > 1e-5) throw new Error(`${target}: check the feed rate for ${ingredient}.`);
    }
    return { ...p, recipe: { ...recipe, seconds: 3600 / runs, basis: "game-mechanic" } };
  }
  /** Rows share a clock up to four lanes. Compact free-running machines
   * cannot share that clock without changing their cycle time. */
  function rows(target: string, lanes: number) {
    const single = inspect(target);
    const id = `minecraft:${target.slice(6).split("@")[0]}`;
    const c = game.conversions.find(x => x.id === id)!;
    const seeded = c.inputs.length > 1 || Object.values(c.outputs)[0]! > c.inputs[0]!.count;
    const width = seeded && itemFacts(Object.keys(c.outputs)[0]!).maxStackSize > 1 ? 4 : 1;
    return [width, lanes % width].flatMap((n, i) => {
      const count = i === 0 ? Math.floor(lanes / width) : 1;
      if (!count || !n) return [];
      const design = n === 1 ? single : inspect(`${target}~${n}`);
      for (const [item, rate] of Object.entries(single.outputs)) {
        if (Math.abs((design.outputs[item] ?? 0) - rate * n) > 1e-5) throw new Error(`${design.target}: shared row changed the throughput.`);
      }
      return [{ ...design, lanes: n, count }];
    });
  }
  return { apply, inspect, rows };
}
