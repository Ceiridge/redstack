/**
 * The AFK player as a machine part: a player who holds right-click places a block from the offhand and uses the
 * main-hand item on it, again and again (docs/experiments/pumpkin-carving.md).
 *
 * Rules the component encodes (checked in the 26.3 game code or measured):
 * - A held right-click repeats every 4 game ticks, so place + use takes at least 8 game ticks.
 * - A sneaking player who holds an item skips the block's own use: the player must not sneak.
 * - The player picks up items within 1 block of their body (sideways; 0.5 up and down). Every other inventory slot
 *   must hold a full stack, or the player picks up drops meant for the hoppers.
 * - A real player stands anywhere in the AFK cell, or half over its edge. A block north of the cell and the spare
 *   chute's raised plate south of it hold the player between z = 0.3 and 0.7 (docs/experiments/pumpkin-carving.md,
 *   2026-12-13).
 */

import { B, M, component, hopperItemsPerHour, material } from "@redstack/core";
import { itemFacts, vibrationFrequency } from "@redstack/mechanics";

/** Where an exit hopper of the AfkClicker passes its items */
export type ExitFacing = "down" | "north" | "south" | "east" | "west";

/** Game ticks between the clicks of a held right-click (vanilla client) */
export const HELD_CLICK_TICKS = 4;

/** A thin block on the click path that the offhand cannot replace, so it never places a block there */
export const clickGuard = material("clickGuard", "#minecraft:wool_carpets", "minecraft:white_carpet", "any carpet");

/**
 * The player stands at the origin and looks east at the target cell P, `reach` blocks away. Each click places a
 * block at P against the backstop east of it, or uses the main-hand item on it. A piston above P (`trigger`)
 * clears P once the result is there; pistons destroy blocks such as carved pumpkins, and the hopper under P takes the
 * drop. Drops that fly back towards the player land on the guard in front of P; two hoppers below it take them away.
 *
 * Ports:
 * - `trigger` (signal in): the piston above P.
 * - `product` (items out): below the hopper under P.
 * - `dropsWest`, `dropsDown` (items out): the two hopper paths under the guard, each up to one hopper's rate.
 * - `offhand` (items in): the player's head cell. Items dropped there go into the offhand stack.
 * - `mainhand` (items in): the cell south of the player's waist for a spare tool, picked up when the tool breaks.
 *   The chute there must stop the player's body (SettleChute: its raised plate's support).
 *
 * `exits`: where the hopper under P (`product`), the one west of the guard's (`dropsWest`) and the one below it
 * (`dropsDown`) pass their items; down by default. Facing sideways, the port is still the cell below the hopper,
 * where a filter that pulls only the right item sits (WhitelistFilter with `path: false`), and everything else goes
 * on sideways to a port `<name>Rest` (docs/experiments/pumpkin-carving.md, 2026-12-13, whitelist). The hopper under
 * P facing west passes its rest into the hopper under the guard: into the drop paths and their filters. `dropsDown:
 * "none"` leaves the hopper below the guard's out: a filter hopper there pulls the drops out of the guard's hopper, and
 * everything else goes on west. `product: "none"` leaves the hopper under P out in the same way: a filter hopper there
 * takes the product straight out of P and leaves anything else in P, where it despawns.
 */
export const AfkClicker = component(
  {
    name: "AfkClicker",
    description: "AFK player holding right-click: places from the offhand, uses the main hand, a piston clears the result.",
    status: "game-tested",
    params: {
      placed: "minecraft:pumpkin",
      tool: "minecraft:shears",
      product: "minecraft:carved_pumpkin",
      drop: "minecraft:pumpkin_seeds",
      /** Game event of using the tool on the placed block (shears on a pumpkin: shear) */
      useSound: "shear",
      dropsPerUse: 4,
      /** Game ticks between clicks: a held right-click repeats every 4 */
      clickTicks: HELD_CLICK_TICKS,
      /**
       * Game ticks from the use until P is free again, set by what clears it: the trigger holds the piston out, then
       * the piston retracts (SculkPair: a sensor's 10 active ticks + 2)
       */
      clearTicks: 12,
      exits: {} as { readonly product?: ExitFacing | "none"; readonly dropsWest?: ExitFacing; readonly dropsDown?: ExitFacing | "none" },
    },
  },
  (c, { placed, tool, product, drop, useSound, dropsPerUse, clickTicks, clearTicks, exits }) => {
    if (exits.dropsWest === "east") throw new Error("AfkClicker: the dropsWest hopper must not pass back into the hopper under the guard.");
    // Uses before the tool breaks: its durability (shears 238)
    const toolUses = itemFacts(tool).maxDamage;
    const reach = 3;
    // The floor the player stands on: glass (any window block), which does not conduct. The drop hoppers run under
    // the player, and a chest or container often sits right below; a conductor there keeps a chest shut
    // (ChestBlock.isChestBlockedAt). The station of 2026-12-13 had its box supply chest there. It also shows the
    // player the machine below.
    c.group("playerFloor", c.block(M.window).at([0, -1, 0]));
    // The player's cells and the click ray from the eyes to P's front face
    c.keepClear([0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0], [reach, 0, 0]);
    const guard = c.block(c.material(clickGuard)).at([reach - 1, 0, 0]);
    c.group("playerFeet", [0, 0, 0]);
    c.contract({ startup: "Prepare both hands, face the target and hold use without sneaking.", full: "spill", mechanisms: ["player"],
      endpoints: { playerFeet: { role: "operator" }, offhand: { role: "pickup", item: placed }, mainhand: { role: "pickup", item: tool } } });
    c.group("clickGuard", guard);
    c.group("clickTarget", [reach, 0, 0]);
    // North of the player: a player who stands at the north edge of the cell no longer reaches the spare tool
    const stop = c.block(M.wall).at([0, 0, -1]);
    c.group("playerStops", stop);
    c.essential([stop], "keeps the player within reach of the spare tool (docs/experiments/pumpkin-carving.md, 2026-12-13)");

    // P: the backstop the offhand places against, the piston above, the hopper below. A drop that the hopper does
    // not take at once is pushed out of P by the piston head or the next block. The walls beside P leave it only
    // one way out, west onto the guard and into the drop hoppers, instead of onto the floor below
    // (docs/experiments/pumpkin-carving.md, 2026-12-13).
    c.block(M.support).at([reach + 1, 0, 0]);
    const sides = [c.block(M.wall).at([reach, 0, -1]), c.block(M.wall).at([reach, 0, 1])];
    c.essential(sides, "a drop that the hopper under P misses lands in the drop hoppers, not on the floor (docs/experiments/pumpkin-carving.md, 2026-12-13)");
    const piston = c.block(B.piston().pushing("down")).at([reach, 1, 0]);
    // `none`: no hopper under P; a filter hopper there (WhitelistFilter with `path: false`) takes only the product
    const collector = exits.product === "none" ? undefined : c.block(B.hopper().outputTo(exits.product ?? "down")).at([reach, -1, 0]);

    // Drops: the hopper under the guard pushes west; one below it pulls. Each moves 9,000 items/h.
    const under = c.block(B.hopper().outputTo("west")).below(guard);
    const west = c.block(B.hopper().outputTo(exits.dropsWest ?? "down")).nextTo(under, "west");
    // `none`: no hopper below; whatever goes there pulls from the hopper under the guard (a WhitelistFilter's filter
    // hopper, which takes only drops and leaves the rest to the west exit)
    const below = exits.dropsDown === "none" ? undefined : c.block(B.hopper().outputTo(exits.dropsDown ?? "down")).below(under);
    if (collector) c.group("productCollector", collector);
    c.group("dropCollectors", below ? [under, west, below] : [under, west]);

    // What sculk sensors nearby hear: placing the block and using the tool on it
    c.sound("block_place", vibrationFrequency("block_place"), [reach, 0, 0]);
    c.sound(useSound, vibrationFrequency(useSound), [reach, 0, 0]);

    c.input("trigger", piston, { kind: "signal", description: "power clears P" });
    c.input("offhand", [0, 1, 0], { item: placed, description: `${placed} dropped onto the player goes into the offhand` });
    c.input("mainhand", [0, 1, 1], { item: tool, description: `spare ${tool} south of the player's waist` });
    c.output("product", collector ? collector.down : [reach, -1, 0], { item: product });
    c.output("dropsWest", west.down, { item: drop });
    c.output("dropsDown", below ? below.down : under.down, { item: drop });
    // Sideways exits: what the filter under the hopper does not take. West from under P it joins the drop paths.
    for (const [name, hopper] of [["product", collector], ["dropsWest", west], ["dropsDown", below]] as const) {
      const facing = exits[name];
      if (!hopper || !facing || facing === "down" || facing === "none" || (name === "product" && facing === "west")) continue;
      c.output(`${name}Rest`, hopper.neighbor(facing), { description: `what the filter under the ${name} hopper does not take` });
    }

    // The cycle: use, P is free `clearTicks` later, the next click on the click grid places, the one after uses
    const cycle = Math.ceil(clearTicks / clickTicks) * clickTicks + clickTicks;
    const byproducts = [{ to: "dropsWest", item: drop, perInput: dropsPerUse / 2 }, { to: "dropsDown", item: drop, perInput: dropsPerUse / 2 }];
    c.converts("offhand", "product", { input: placed, output: product, maxPerHour: 72_000 / cycle, byproducts }, "game-mechanic",
      `cycle ${cycle} game ticks: P free ${clearTicks} after the use, then the next click (every ${clickTicks}) places and the one after uses`);
    c.limit("offhand", "product", 72_000 / (2 * clickTicks), "game-mechanic", `clicks: two per use (place, use), one every ${clickTicks} game ticks`);
    c.limit("offhand", "product", (2 * hopperItemsPerHour(c.env)) / dropsPerUse, "game-mechanic", `drops: ${dropsPerUse} per use leave through two hoppers of ${hopperItemsPerHour(c.env).toLocaleString("en-US")}/h`);
    c.consumes(tool, 72_000 / cycle / toolUses, "game-mechanic", `one wears out per ${toolUses} uses`, { port: "mainhand" });
    c.viewpoint([0, 0, 0], "player");
    c.note("Stand here, look at the middle of P's front face and hold right-click. Do not sneak: a sneaking player does not use the main hand on the block.", [0, 0, 0]);
  },
);
