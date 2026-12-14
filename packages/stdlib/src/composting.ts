import { B, component, hopperItemsPerHour } from "@redstack/core";

/** Vanilla chances after the guaranteed first layer. Supply another recipe for a different compostable item. */
export const mossCompost = {
  block: { item: "minecraft:moss_block", chance: 0.65 },
  carpet: { item: "minecraft:moss_carpet", chance: 0.30 },
  azalea: { item: "minecraft:azalea", chance: 0.65 },
  floweringAzalea: { item: "minecraft:flowering_azalea", chance: 0.85 },
  seeds: { item: "minecraft:wheat_seeds", chance: 0.30 },
};

/** Automatic composter. Fabric 26.3: 729 ± 20 bone meal/h from a full moss-block supply (three runs). */
export const CompostCell = component(
  { name: "CompostCell", status: "game-tested", params: { recipe: mossCompost.block, inletHopper: true } },
  (c, { recipe, inletHopper }) => {
    if (!(recipe.chance > 0 && recipe.chance <= 1)) throw new Error("CompostCell: use a compost chance greater than 0 and at most 1.");
    const bin = c.block(B.of("minecraft:composter", { level: 0 })).at([0, inletHopper ? -1 : 0, 0]);
    const inlet = inletHopper ? c.block(B.hopper().outputTo("down")).above(bin) : bin;
    const outlet = c.block(B.hopper().outputTo("down")).below(bin);
    c.input("in", inlet, { item: recipe.item, description: inletHopper ? "Supply compostable items to the upper hopper." : "Push items into the composter from above." });
    c.output("out", outlet.down, { item: "minecraft:bone_meal" });
    c.contract({ startup: "Supply one compostable ingredient from above.", full: "hold",
      endpoints: { in: { role: "intake", item: recipe.item }, out: { role: "probe", item: "minecraft:bone_meal" } } });
    const itemsPerMeal = 1 + 6 / recipe.chance;
    const ticksPerItem = 72_000 / hopperItemsPerHour(c.env);
    const ticksPerMeal = (itemsPerMeal - 1) * ticksPerItem + Math.max(ticksPerItem, 20);
    c.converts("in", "out", { input: recipe.item, output: "minecraft:bone_meal",
      outputPerInput: 1 / itemsPerMeal, maxPerHour: 72_000 * itemsPerMeal / ticksPerMeal },
      "estimate", "One guaranteed layer, six chance rolls and 20 ticks to mature. Assumes an unlocked outlet.");
  },
);
