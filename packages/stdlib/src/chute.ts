/**
 * Dropper feeds that put single items where a player picks them up.
 *
 * A dropper throws its item with a kick of up to 0.1 blocks per game tick sideways and 0.2 ± 0.1 upwards, so an item
 * dropped onto a small spot sometimes lands beside it. A closed drop cell stops it: the item hits the walls and falls
 * straight down (docs/experiments/pumpkin-carving.md, 2026-12-13).
 */

import { B, M, component, hopperItemsPerHour } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";

/** Game ticks between two drops while the chute's plate stays empty: 4 + 4 × (2 repeaters at delay 4) */
export const SETTLE_CHUTE_REFIRE_TICKS = 36;

/**
 * Keeps exactly one item lying on a pressure plate at the origin, e.g. a spare tool beside an AFK player, and recovers
 * by itself from any state in which the plate stays empty. Walls close the plate's west, east and south sides; the
 * player stands on the north side, one level lower.
 *
 * - **Raised plate:** the plate lies on a solid block S0 at the player's feet level. The player's body cannot reach
 *   the plate (S0 stops it 0.06 blocks short of the plate's detection box), so a player who stands against S0 never
 *   holds the plate down (docs/experiments/pumpkin-carving.md, 2026-12-13).
 * - **Re-fire while empty:** a wall torch on S0's south face is lit while the plate is empty; it powers the block
 *   above it, the plate's south wall, and that block fires the dropper on it. The torch is also a torch clock: two
 *   repeaters lead its signal around the west side back into S0, so while the plate stays empty the torch goes off
 *   and on again every 36 game ticks and the dropper drops another item. A pressed plate holds S0 powered and the
 *   clock still. An item lands 14–17 game ticks after the drop, before the next one, so a second item never follows
 *   it. Whatever left the plate empty – the item taken before it landed, a release edge the dropper missed, a
 *   despawn – the next item comes within 36 game ticks. The plate's release alone (the chute of 2026-12-13) left
 *   the chute stuck when the player took a falling item: the despawn race (docs/experiments/pumpkin-carving.md).
 * - **Drop cell:** the dropper south of the cell above the plate throws north into it. Blocks west, east and above it,
 *   and a full block north of it (`north`, or the neighbour's block, such as a dropper above the player's head), stop
 *   the item; it falls onto the plate. A cobweb there (before) took 360–410 game ticks to let an item through,
 *   longer than any torch clock; in 80 drops through the closed cell, 80 landed on the plate.
 * - **Pause** (`pause`): a lever on S0's east face powers S0 as a pressed plate does: the torch goes out and the clock
 *   stands still, so nothing drops, however long the plate stays empty. Switching it on is a falling edge at the
 *   dropper, which fires on rising edges only, so it drops nothing either. Switched off, S0 is free again: on an
 *   empty plate the torch relights and the next item drops at once; an item on the plate keeps S0 powered and
 *   nothing drops. While an AFK player is away, a spare on the plate despawns every 6,000 game ticks and the
 *   chute drops the next: the lever saves those (docs/experiments/pumpkin-carving.md, 2026-12-13, pause lever).
 *
 * Ports: `out` (items): the plate. `pause` (signal): the lever. Fill the chest with the items; the first one drops
 * by itself.
 */
export const SettleChute = component(
  {
    name: "SettleChute",
    description: "Dropper, closed drop cell, raised pressure plate and a torch clock: keeps exactly one item on the plate and drops another every 36 game ticks while it is empty. Out: the plate.",
    status: "game-tested",
    params: { item: "minecraft:shears", perHour: 19, double: false, north: true, pause: true, startPaused: false, westLever: false },
  },
  (c, { item, perHour, double, north, pause, startPaused, westLever }) => {
    const plate = c.block(B.of("minecraft:oak_pressure_plate", { powered: false })).at([0, 0, 0]);
    // S0: carries the plate and stops the player's body before the plate's detection box
    const support = c.block(M.wall).below(plate);
    c.group("playerStops", support);
    // At the hub the east wall sits above the starter chest. Glass leaves its lid free.
    const walls = [c.block(M.wall).nextTo(plate, "west"), c.block(westLever ? M.window : M.wall).nextTo(plate, "east")];
    // The south wall is the torch's output block: the torch powers the block above it
    const south = c.block(M.wall).nextTo(plate, "south");
    const torch = c.block(B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true })).nextTo(support, "south");
    // The clock: torch → repeater (west) → dust → dust → repeater (east) → S0; period 4 + 4 × 8 = 36 game ticks
    const out = c.block(B.repeater(4).signalTowards("west")).nextTo(torch, "west");
    c.block(M.support).below(out);
    const back = c.block(B.repeater(4).signalTowards("east")).nextTo(support, "west");
    c.block(M.support).below(back);
    if (pause) {
      const lever = westLever
        ? c.block(B.of("minecraft:lever", { face: "wall", facing: "east", powered: startPaused })).at([-3, -1, 0])
        : c.block(B.of("minecraft:lever", { face: "wall", facing: "east", powered: startPaused })).nextTo(support, "east");
      if (westLever) c.block(M.accent).nextTo(lever, "west");
      const name = item.replace(/^minecraft:/, "").replace(/_/g, " ");
      c.note(`${name[0]!.toUpperCase()}${name.slice(1)} pause: on = no spares drop. Off: the chute keeps one on the plate again.`, lever);
      c.label(lever, item);
      c.input("pause", lever, { kind: "signal", optional: true, description: "the lever: on, the chute drops nothing" });
      c.group("pauseFrom", lever.neighbor("north"));
    }
    for (const p of [[-2, -1, 1], [-2, -1, 0]] as const) c.block(M.support).below(c.block(B.of("minecraft:redstone_wire")).at(p));
    // The drop cell above the plate, closed on every side but the dropper's
    const cell: [number, number, number] = [0, 1, 0];
    c.keepClear(cell);
    const seal = [c.block(M.wall).at([-1, 1, 0]), c.block(M.wall).at([1, 1, 0]), c.block(M.wall).at([0, 2, 0])];
    if (north) seal.push(c.block(M.wall).at([0, 1, -1]));
    c.essential([...seal, ...walls, south], "keeps every dropped item on the plate (docs/experiments/pumpkin-carving.md, 2026-12-13: open, 20 of 80 landed on the walls)");
    // A fake player stands where it is put; a real one stands anywhere the blocks let them
    c.essential([support], "keeps the player's body off the plate (docs/experiments/pumpkin-carving.md, 2026-12-13)");
    const dropper = c.block(B.dropper().outputTo("north")).nextTo(south, "up");
    // The hopper feeds the dropper from the west; the chest sits on the hopper, at the dropper's height + 1
    const hopper = c.block(B.hopper().outputTo("east")).nextTo(dropper, "west");
    // Facing east, a left half joins the half south of it
    const chest = c.block(B.chest().with({ facing: "east", type: double ? "right" : "single" })).above(hopper);
    const other = double ? c.block(B.chest().with({ facing: "east", type: "left" })).nextTo(chest, "north") : undefined;
    c.label(other ? [chest, other] : chest, item);
    c.group("toolChests", other ? [chest, other] : [chest]);
    c.group("toolStock", other ? [dropper, hopper, chest, other] : [dropper, hopper, chest]);
    c.group("toolDropper", dropper);
    c.group("toolHopper", hopper);
    const stack = itemFacts(item).maxStackSize;
    c.contract({ startup: "Fill the chest and release the pause lever if fitted.", full: "hold", endpoints: {
      toolChests: { role: "supply", item, slots: 27, stack },
      toolDropper: { role: "reserve", item, slots: 9, stack },
      toolHopper: { role: "reserve", item, slots: 5, stack },
      out: { role: "pickup", item },
      ...(pause && startPaused && { pause: { role: "control" as const, startPowered: false } }),
    } });
    c.note(`Fill this chest with ${item}. The first one drops onto the plate by itself, and the plate always holds exactly one: while it is empty, another drops every ${SETTLE_CHUTE_REFIRE_TICKS} game ticks.`, chest);
    c.viewpoint(chest, "operator");
    c.output("out", plate, { item, external: true, rate: { perHour, basis: "estimate", note: "as many as are taken" } });
  },
);

/**
 * One item per pulse, dropped onto the cell below the dropper at the origin. A hopper west of the dropper and a
 * double chest on the hopper keep it stocked; beside the dropper rather than above it, they add no layer on top.
 *
 * `chest: false`: no chest; the hopper is fed only through `stock` (a stock elsewhere that fills itself).
 *
 * Ports: `fire` (signal): the dropper. `out` (items): the cell below it.
 */
export const PulseFeeder = component(
  {
    name: "PulseFeeder",
    description: "Dropper fed from a double chest: drops one item per pulse into the cell below.",
    status: "game-tested",
    params: { item: "minecraft:pumpkin", chest: true, sharedInput: false, pulsesPerHour: Infinity },
  },
  (c, { item, chest, sharedInput, pulsesPerHour }) => {
    const dropper = c.block(B.dropper().outputTo("down")).at([0, 0, 0]);
    const hopper = c.block(B.hopper().outputTo("east")).nextTo(dropper, "west");
    if (chest) {
      // Facing east, a right half joins the half north of it
      const left = c.block(B.chest().with({ facing: "east", type: "right" })).above(hopper);
      const right = c.block(B.chest().with({ facing: "east", type: "left" })).nextTo(left, "north");
      c.note(`Fill this double chest with ${item}.`, left);
      c.group("feedChests", [left, right]);
      c.label([left, right], item);
      c.viewpoint(left, "operator");
    }
    const fire = sharedInput ? c.block(M.support).nextTo(dropper, "north") : dropper;
    c.input("fire", fire, { kind: "signal", description: "one item per rising edge" });
    c.input("stock", hopper, { item, optional: true, description: "more stock: a hopper pointing into the feeding hopper" });
    c.group("feeder", [dropper, hopper]);
    c.group("feedDropper", dropper);
    c.contract({ startup: "Stock the hopper before sending the first pulse.", full: "spill", endpoints: {
      feeder: { role: "buffer", item }, out: { role: "pickup", item },
      ...(chest && { feedChests: { role: "supply" as const, item, slots: 27 } }),
    } });
    const perHour = Math.min(hopperItemsPerHour(c.env), pulsesPerHour);
    // A connected store already supplies the input. Only the local chest is an external source.
    c.passes("stock", "out", perHour, "game-mechanic", "through the feeding hopper, one item per pulse");
    if (chest) c.output("out", dropper.down, { item, external: true, rate: { perHour, basis: "game-mechanic", note: "one item per pulse" } });
    else c.output("out", dropper.down, { item });
  },
);
