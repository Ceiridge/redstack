/**
 * Dropper feeds that put single items where a player picks them up.
 *
 * A dropper throws its item with a sideways kick of up to 0.1 blocks per game tick, so an item dropped onto a small
 * spot sometimes lands beside it. A cobweb under the dropper takes all its speed: the item sinks straight down, about
 * 17 seconds per block (docs/experiments/pumpkin-carving.md).
 */

import { B, M, component } from "@redstack/core";

/**
 * Keeps exactly one item lying on a pressure plate at the origin, e.g. a spare tool beside an AFK player. When the
 * player takes it, the plate releases and the dropper drops the next item, which sinks through a cobweb onto the
 * plate. Walls close the plate's west, east and south sides; the player stands on the north side, one level lower.
 *
 * - **Raised plate:** the plate lies on a solid block S0 at the player's feet level. The player's body cannot reach
 *   the plate (S0 stops it 0.06 blocks short of the plate's detection box), so a player who stands against S0 never
 *   holds the plate down. A plate at foot level was pressed by a player who stood in the south part of the AFK cell:
 *   the plate never released, and after the next break there was no spare (docs/experiments/pumpkin-carving.md,
 *   2026-12-13).
 * - **Trigger:** a pressed plate strongly powers S0. A wall torch on S0's south face is therefore lit only while
 *   the plate is empty; it powers the block above it, the plate's south wall, and that block fires the dropper
 *   beside it. Only a release fires the dropper, so a second item never lies there to despawn.
 * - **Drop:** the dropper south of the web drops north into the web; the web stops the item at once and it sinks
 *   straight onto the plate.
 * - **Button:** a stone button on the support turns the torch off for a moment, so the dropper drops one item. It
 *   drops the first item, and it restarts the chute if an item was taken from the web before it reached the plate:
 *   then the plate never pressed, the torch stays lit, and without a new edge the dropper never fires again (a
 *   player with a free slot beside the chute takes the sinking item; docs/experiments/pumpkin-carving.md,
 *   2026-12-13). While an item lies on the plate the button does nothing.
 *
 * Ports: `out` (items): the plate. Fill the chest with the items and press the button for the first one.
 */
export const SettleChute = component(
  {
    name: "SettleChute",
    description: "Dropper, cobweb and a raised pressure plate: keeps exactly one item lying on the plate. Out: the plate.",
    status: "game-tested",
    params: { item: "minecraft:shears", perHour: 19, double: false },
  },
  (c, { item, perHour, double }) => {
    const plate = c.block(B.of("minecraft:oak_pressure_plate", { powered: false })).at([0, 0, 0]);
    // S0: carries the plate and stops the player's body before the plate's detection box
    const support = c.block(M.wall).below(plate);
    const walls = [c.block(M.wall).nextTo(plate, "west"), c.block(M.wall).nextTo(plate, "east")];
    // The south wall is the torch's output block: the torch powers the block above it
    const south = c.block(M.wall).nextTo(plate, "south");
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true })).nextTo(support, "south");
    const button = c.block(B.of("minecraft:stone_button", { face: "wall", facing: "east", powered: false })).nextTo(support, "east");
    c.note("Press to drop one item onto the empty plate: the first one, or a new one when the plate stays empty (an item taken from the web never pressed it).", button);
    const web = c.block(B.of("minecraft:cobweb")).above(plate);
    // Without them a spare now and then lands beside the plate, and the plate never fires the next one: after a
    // few swaps the player has no tool. A short test rarely shows it.
    c.essential([web, ...walls, south], "keeps every dropped item on the plate (docs/experiments/pumpkin-carving.md, spare shears)");
    // A fake player stands where it is put; a real one stands anywhere the blocks let them
    c.essential([support], "keeps the player's body off the plate (docs/experiments/pumpkin-carving.md, 2026-12-13)");
    const dropper = c.block(B.dropper().outputTo("north")).nextTo(web, "south");
    // The hopper feeds the dropper from the west; the chest sits on the hopper, at the dropper's height + 1
    const hopper = c.block(B.hopper().outputTo("east")).nextTo(dropper, "west");
    // Facing east, a left half joins the half south of it
    const chest = c.block(B.chest().with({ facing: "east", type: double ? "right" : "single" })).above(hopper);
    if (double) c.block(B.chest().with({ facing: "east", type: "left" })).nextTo(chest, "north");
    c.note(`Fill this chest with ${item}, then press the button on the plate's support for the first one. The plate always holds exactly one.`, chest);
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
