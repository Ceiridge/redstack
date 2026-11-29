/**
 * A cutaway crafting hall for the README. The narrow upper rows make
 * chests and furnaces. The lower row shows the four separate piston feeds.
 * Colored shulker boxes mark ingredient hoppers. Chests receive results.
 * The individual row designs have Fabric scenarios; the hall is a showcase.
 */

import { B, add, assembly } from "@redstack/core";
import { CrafterRow, PatternCrafter, type Recipe } from "@redstack/stdlib";

const ROWS: Recipe[] = [
  PatternCrafter.defaults.recipe,
  CrafterRow.defaults.recipe,
  { pattern: ["CCC", "C.C", "CCC"], key: { C: "minecraft:cobblestone" }, result: "minecraft:furnace" },
];
const boxes: Record<string, string> = {
  "minecraft:oak_planks": "orange", "minecraft:cobblestone": "light_gray",
  "minecraft:iron_ingot": "white", "minecraft:redstone": "red",
};

export function factory(crafters = 8) {
  return assembly("crafter-wall", (f) => {
    ROWS.forEach((recipe, level) => {
      const origin = [0, 4 * level, -10 * level] as const;
      const count = level === 0 ? Math.ceil(crafters / 4) + 1 : crafters;
      const row = f.add(CrafterRow, { recipe, crafters: count }).at(origin);
      for (const port of row.template.portView.values()) {
        const pos = add(origin, port.cells[0]!);
        if (port.direction === "out") f.block(B.chest()).at(pos);
        else f.block(B.of(`minecraft:${boxes[port.item!]}_shulker_box`)).at(add(pos, [0, 1, 0]));
      }
    });
  }, { materials: { solid: "minecraft:waxed_oxidized_cut_copper" } });
}

export default factory();
