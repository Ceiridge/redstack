import { B, M, type Vec3, component, hopperItemsPerHour } from "@redstack/core";

/** A vertical observer line carries the pulse. A second line reads it into each dropper. */
export const DropperElevator = component(
  {
    name: "DropperElevator",
    status: "game-tested",
    params: { height: 8, item: "minecraft:shulker_box", contents: 1 },
  },
  (c, { height, item, contents }) => {
    if (!Number.isSafeInteger(height) || height < 2) throw new Error("DropperElevator: use at least two droppers.");
    for (let y = 0; y < height; y++) {
      c.block(B.dropper().outputTo("up")).at([0, y, 0]);
      c.block(B.observer().watching("west")).at([-1, y, 0]);
      c.block(B.observer().watching(y ? "down" : "north")).at([-2, y, 0]);
    }
    // Repeat only while the bottom dropper holds items. Two simultaneous arrivals must not latch it.
    const dust: Vec3[] = [[0, 0, -3], [-1, 0, -3], [-2, 0, -3], [-2, 0, -2], [-2, 0, -1]];
    for (const p of dust) c.block(M.support).below(c.block(B.of("redstone_wire")).at(p));
    c.block(M.support).below(c.block(B.comparator("subtract").signalTowards("north")).at([0, 0, -1]));
    c.block(M.support).below(c.block(B.repeater(2).signalTowards("east")).at([-1, 0, -1]));
    c.block(M.support).below(c.block(B.repeater(1).signalTowards("north")).at([0, 0, -2]));
    c.input("in", [0, 0, 0], { item });
    c.output("out", [0, height, 0], { item });
    c.passes("in", "out", Math.min(hopperItemsPerHour(c.env), 72_000 / (height * 8)) * contents, "estimate", "one box per wave");
  },
);
