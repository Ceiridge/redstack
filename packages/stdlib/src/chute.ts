/**
 * Dropper feeds that put single items where a player picks them up.
 *
 * A dropper throws its item with a sideways kick of up to 0.1 blocks per game tick, so an item dropped onto a small
 * spot sometimes lands beside it. A cobweb under the dropper takes all its speed: the item sinks straight down, about
 * 17 seconds per block (docs/experiments/pumpkin-carving.md).
 */

import { B, M, type Vec3, component } from "@redstack/core";

/**
 * Keeps one or two items lying on a pressure plate at the origin, e.g. spare tools beside an AFK player. When the
 * player takes one, the plate changes, an observer fires the dropper above, and the next item sinks through a cobweb
 * onto the plate. Walls close the plate's west and south sides; the player stands on the north side.
 *
 * Ports: `out` (items): the plate. Fill the chest on top with the items.
 */
export const SettleChute = component(
  {
    name: "SettleChute",
    description: "Dropper, cobweb and pressure plate: keeps one or two items lying on the plate. Out: the plate.",
    status: "game-tested",
    params: { item: "minecraft:shears", perHour: 19, double: false },
  },
  (c, { item, perHour, double }) => {
    const dust = (p: Vec3) => c.block(M.support).below(c.block(B.of("minecraft:redstone_wire")).at(p));
    const plate = c.block(B.of("minecraft:oak_pressure_plate", { powered: false })).at([0, 0, 0]);
    c.block(M.floor).below(plate);
    const walls = [c.block(M.wall).nextTo(plate, "west"), c.block(M.wall).nextTo(plate, "south")];
    // The observer fires on every change of the plate, pressed and released
    c.block(B.observer().watching("west")).nextTo(plate, "east");
    dust([2, 1, 0]);
    dust([1, 2, 0]);
    const web = c.block(B.of("minecraft:cobweb")).above(plate);
    // Without them a spare now and then lands beside the plate, and the plate never fires the next one: after a
    // few swaps the player has no tool. A short test rarely shows it.
    c.essential([web, ...walls], "keeps every dropped item on the plate (docs/experiments/pumpkin-carving.md, spare shears)");
    const dropper = c.block(B.dropper().outputTo("down")).above(web);
    // The hopper feeds the dropper from the west, so the chest sits beside the dropper, not on top: one layer lower
    const hopper = c.block(B.hopper().outputTo("east")).nextTo(dropper, "west");
    // Facing east, a left half joins the half south of it
    const chest = c.block(B.chest().with({ facing: "east", type: double ? "left" : "single" })).above(hopper);
    if (double) c.block(B.chest().with({ facing: "east", type: "right" })).nextTo(chest, "south");
    c.note(`Fill this chest with ${item}. One or two lie on the plate below.`, chest);
    c.viewpoint(chest, "operator");
    c.output("out", plate, { item, external: true, rate: { perHour, basis: "estimate", note: "as many as are taken" } });
  },
);

/**
 * One item per pulse, dropped onto the cell below the dropper at the origin. A hopper west of the dropper and a
 * double chest on the hopper keep it stocked; beside the dropper rather than above it, they add no layer on top.
 *
 * Ports: `fire` (signal): the dropper. `out` (items): the cell below it.
 */
export const PulseFeeder = component(
  {
    name: "PulseFeeder",
    description: "Dropper fed from a double chest: drops one item per pulse into the cell below.",
    status: "game-tested",
    params: { item: "minecraft:pumpkin" },
  },
  (c, { item }) => {
    const dropper = c.block(B.dropper().outputTo("down")).at([0, 0, 0]);
    const hopper = c.block(B.hopper().outputTo("east")).nextTo(dropper, "west");
    // Facing east, a right half joins the half north of it
    const left = c.block(B.chest().with({ facing: "east", type: "right" })).above(hopper);
    c.block(B.chest().with({ facing: "east", type: "left" })).nextTo(left, "north");
    c.note(`Fill this double chest with ${item}.`, left);
    c.viewpoint(left, "operator");
    c.input("fire", dropper, { kind: "signal", description: "one item per rising edge" });
    c.input("stock", hopper, { item, optional: true, description: "more stock: a hopper pointing into the feeding hopper" });
    c.passes("stock", "out", 72_000 / 8, "game-mechanic", "through the feeding hopper, one item per pulse");
    c.output("out", dropper.down, { item, external: true, rate: { perHour: 72_000 / 8, basis: "game-mechanic", note: "at most one hopper's rate" } });
  },
);
