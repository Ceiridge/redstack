import { B, M, type ComponentBuilder, type PortRef, type Rotation, type RouteEnd, type Vec3, component, hopperItemsPerHour } from "@redstack/core";
import { HopperLine } from "./logistics.js";

const liftLimit = (height: number, hopperRate: number) => Math.min(hopperRate, 72_000 / (height * 8));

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
      c.group("lift", c.block(B.dropper().outputTo("up")).at([0, y, 0]));
      c.block(B.observer().watching("west")).at([-1, y, 0]);
      c.block(B.observer().watching(y ? "down" : "north")).at([-2, y, 0]);
    }
    // Repeat only while the bottom dropper holds items. Two simultaneous arrivals must not latch it.
    const dust: Vec3[] = [[0, 0, -2], [-2, 0, -2], [-2, 0, -1]];
    for (const p of dust) c.block(M.support).below(c.block(B.of("redstone_wire")).at(p));
    c.block(M.support).below(c.block(B.comparator("subtract").signalTowards("north")).at([0, 0, -1]));
    c.block(M.support).below(c.block(B.repeater(2).signalTowards("east")).at([-1, 0, -1]));
    c.block(M.support).below(c.block(B.repeater(1).signalTowards("west")).at([-1, 0, -2]));
    c.input("in", [0, 0, 0], { item });
    c.group("liftTop", [0, height - 1, 0]);
    c.contract({ startup: "Feed the bottom dropper. Keep the receiver above the top dropper.", full: "hold",
      endpoints: { lift: { role: "buffer", item }, liftTop: { role: "probe", item } } });
    c.output("out", [0, height, 0], { item });
    c.passes("in", "out", liftLimit(height, hopperItemsPerHour(c.env)) * contents, "estimate", "one box per wave");
  },
);

/** Dock a lift below an elevated inventory. The router supplies its base from a port or loose-item cell. */
export function routeUp(c: ComponentBuilder, from: RouteEnd, to: PortRef, options: {
  height: number; item: string; rotation?: Rotation; via?: "hoppers" | "water"; margin?: number; minPerHour?: number;
}) {
  const { height, item, rotation = 0, via = "hoppers", margin, minPerHour = 0 } = options;
  const limit = liftLimit(height, hopperItemsPerHour(c.env));
  if (!Number.isFinite(minPerHour) || minPerHour < 0 || minPerHour > limit) {
    throw new Error(`routeUp: estimated lift capacity ${limit}/h. Use a shorter lift or another lane for ${minPerHour}/h.`);
  }
  const lift = c.add(DropperElevator, { height, item }).rotated(rotation).attach("out", to);
  // The wall at the end of a water run needs one cell between the tap and the tower.
  const receiver = via === "water" ? c.add(HopperLine, { length: 2 }).rotated(rotation).attach("out", lift.port("in")) : lift;
  c.route(from, receiver.port("in"), { via, ...(margin !== undefined ? { margin } : {}), ...(via === "water" ? { minPerHour } : {}) });
  return lift;
}
