import { assembly, B, M } from "@redstack/core";
import { scenario } from "@redstack/testing";

/** A survival interaction, not a rate test. Use exactly one click so the
 * player cannot place the washed box against the cauldron on a second click. */
function wash(level: number) {
  const design = assembly(`wash-${level}`, f => {
    f.line(M.floor, [0, -1, 0], "south", 3);
    f.block(level ? B.of("water_cauldron", { level }) : B.of("cauldron")).at([0, 0, 0]);
  });
  const input = "minecraft:green_shulker_box", output = "minecraft:shulker_box";
  const count = level ? 1 : 0;
  return scenario(design.resolve(), {
    durationTicks: 10, world: { afkSpot: [0, 0, 2] }, requires: ["fake-player", "items", "block-updates"],
    actions: [
      { type: "hold-use", lookAt: [0.5, 0.6, 0.5], mainHand: input, intervalTicks: 20 },
      { type: "wait", ticks: 22 }, { type: "stop-use" },
    ],
    measure: { player: true, items: [input, output] },
    expectations: [
      { type: "stock-range", item: output, min: count, max: count, at: "end" },
      { type: "stock-range", item: input, min: 0, max: 0, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

export const scenarios = {
  full: () => wash(3), last: () => wash(1), dry: () => wash(0),
};
