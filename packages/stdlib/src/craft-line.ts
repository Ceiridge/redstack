import { B, M, type Vec3, component, hopperItemsPerHour, mirrored, operatorArea } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import type { FarmMachine } from "./farm.js";
import { Chest, DoubleChest, SupplyChest } from "./logistics.js";
import { Crafter, type Recipe, disabledSlots } from "./processing.js";
import { ComparatorClock } from "./redstone.js";

/** A hopper-fed crafter has a fixed pulse circuit. Search around it, never through it. */
export function craftLine(recipe: Recipe): FarmMachine {
  const [item] = new Set(Object.values(recipe.key));
  const input = 9 - disabledSlots(recipe).length;
  const output = recipe.count ?? 1;
  const stackSize = itemFacts(recipe.result).maxStackSize;
  if (!item || Object.values(recipe.key).some(id => id !== item) || !input || !Number.isInteger(output) || output < 1 || output > input ||
      itemFacts(item).maxStackSize !== 64 || ![1, 16, 64].includes(stackSize)) {
    throw new Error("Choose one stackable ingredient and a recipe that fits one output hopper.");
  }
  return function* (request, env) {
    const feed = Math.min(hopperItemsPerHour(env), input === 1 ? 72_000 / 8 : Infinity);
    const rate = feed * output / input;
    const count = Math.ceil((request.production[recipe.result] ?? 0) / rate);
    if (count < 1 || count > 16) throw new Error(`Request 1–16 lanes of ${recipe.result}.`);
    const double = feed * request.serviceHours > 27 * 64;
    const large = rate * request.serviceHours > 27 * stackSize;
    const lane = component({ name: "CraftLane" }, c => {
      const crafter = c.add(Crafter, { recipe }).at([0, 0, 0]);
      c.add(SupplyChest, { item, perHour: feed, double }).attach("out", crafter.port("in"));
      c.add(large ? DoubleChest : Chest, { item: recipe.result, stackSize }).rotated(2).attach("in", crafter.port("out"));
      if (input === 1) {
        c.add(ComparatorClock, { delay: 1 }).rotated(2).attach("out", crafter.port("fire"));
        return;
      }
      const support = c.block(M.support).at([-1, 1, -1]);
      c.group("pause", c.block(B.of("lever", { face: "wall", facing: "south", powered: true })).nextTo(support, "south"));
      c.contract({ startup: `Load ${item} and release the lever.`, full: "spill",
        endpoints: { pause: { role: "control", startPowered: false } } });
    });
    const reflected = mirrored(lane);
    // Alternate the handedness of adjacent machines so both service faces meet.
    // A tall bank trades a second service floor for less ground area.
    for (const levels of count > 1 ? [1, 2] : [1]) {
      for (const gap of count > levels ? [3, 4, 5] : [3]) {
        const columns = Math.ceil(count / levels);
        const origin = (i: number): Vec3 => {
          const x = i % columns;
          return [Math.floor(x / 2) * (gap + 8) - (x % 2) * gap, Math.floor(i / columns) * 5, 0];
        };
        const positions = Array.from({ length: count }, (_, i) => origin(i));
        const xs = positions.map(p => p[0]);
        const left = columns === 1 ? -1 : Math.min(...xs), right = Math.max(...xs) + (input === 1 ? 3 : 0);
        yield {
          name: `${count}-lanes-${levels}-levels-gap-${gap}`, packing: "loose",
          inputs: [{ item, perHour: feed * count, slots: count * (double ? 54 : 27) }],
          products: [{ item: recipe.result, name: "product", perHour: rate * count, stackSize }],
          outputSlots: { [recipe.result]: count * (large ? 54 : 27) },
          access: { entry: [left, -1, 2] },
          build: f => {
            f.contract({ startup: input === 1 ? "Load the ingredients, then switch on the clocks."
              : "Load the ingredients, then release the feed levers.", full: "spill", endpoints: {} });
            positions.forEach((p, i) => f.add((i % columns) % 2 ? reflected : lane).at(p));
            const area = operatorArea(f);
            // Larger banks need a path around the reference droppers between pairs.
            for (let n = 0; n < levels; n++) area.floor([left, 5 * n - 2, 2], [right, columns > 2 ? 3 : 2]);
            f.note(input === 1 ? "Load the upper chest. Turn the clock on to run. Turn it off before emptying the lower chest."
              : "Stock the upper chests. Release each lever to start. Pause and empty the lower chests before they fill.");
          },
        };
      }
    }
  };
}
