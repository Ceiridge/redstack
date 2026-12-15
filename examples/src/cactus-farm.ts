/**
 * Example: cactus farms from standard library components.
 *
 *   redstack all examples/dist/cactus-farm.js -o out/cactus-farm.litematic
 */

import { type AssemblyOptions, assembly } from "@redstack/core";
import { CactusRow, Chest } from "@redstack/stdlib";

/** The current design: a row of slices with a shared belt, into a chest. */
export function cactusFarm(cells = 16, breaker: "fence" | "glass" = "fence", options: AssemblyOptions = {}) {
  return assembly(`cactus-farm-${cells}`, (f) => {
    f.add(CactusRow({ cells, breaker })).to(Chest({ item: "minecraft:cactus" }));
  }, options);
}

export const releaseScenarios = ["cactus-farm-16"];
export default cactusFarm(16);
