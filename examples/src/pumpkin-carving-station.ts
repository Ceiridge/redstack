/**
 * Pumpkin carving station for one AFK player who holds right-click (docs/experiments/pumpkin-carving.md).
 *
 * The player stands at the origin, looking east (+x) at the front face of P (3,0,0). Shears are in the main hand and
 * pumpkins in the offhand. Each click either places a pumpkin at P against the backstop (4,0,0) or carves it: a
 * carved pumpkin and 4 seeds. A carpet at (2,0,0) is not replaceable, so no pumpkin goes in front of P, and the
 * click ray passes above it. The seeds land on the carpet and fall to the hopper H1 below it.
 *
 * Remove: a piston above P (3,1,0) pushes down into P. Pistons destroy carved pumpkins, and the hopper Hc under P
 * takes the drop.
 *
 * Trigger: two calibrated sculk sensors, A (3,1,-1) and B (4,1,0), both next to the piston and 1.4 blocks from P.
 * - **Frequency:** A sensor reads the frequency it listens to from its back. A barrel with 10 stacks and a
 *   comparator give 6, which is shearing. Placing a block is 13, so a sensor ignores the placing click.
 * - **Busy time:** A sensor is active for 10 game ticks and then deaf for 10 more. One sensor alone allows one
 *   pumpkin per 24 game ticks (3,000/h, the first version).
 * - **Taking turns:** The two sensors alternate. A waxed copper bulb Q (4,1,-1) between them toggles on every
 *   detection.
 *   - Lit: a comparator puts 15 behind B. Frequency 15 (explosions, deaths) never happens here, so B is deaf.
 *   - Unlit: a torch makes 15 behind A.
 *   - So exactly one sensor listens, whatever state the bulb starts in.
 * - **Why this cannot deadlock:**
 *   - The sensor that hears a carving holds the piston in P for its 10 active ticks. P is free again only 12 game
 *     ticks after the carving, so two carvings are at least 12 ticks apart.
 *   - Each sensor hears every second carving, so it is ready again with margin.
 *   - Tested with clicks every 1 to 7 game ticks: no deadlock. Every 4 game ticks, the rate of a held button, gives
 *     16 game ticks per pumpkin, 4,500/h.
 *
 * Feed:
 * - **Pumpkins:** An observer watches the repeater in A's line, which switches once per carving. Its pulse fires
 *   the dropper above the player, which drops one pumpkin into the offhand.
 * - **Shears:** One or two spare pairs lie on a pressure plate beside the player. When the shears in hand break, the
 *   player picks up a spare. An observer on the plate fires the dropper above it whenever the plate changes, and a
 *   cobweb under the dropper makes the new pair sink straight onto the plate. The player's other 35 slots must hold
 *   full stacks, or a spare is taken at once.
 *
 * Outputs: three hopper paths.
 * - Hc takes the carved pumpkins.
 * - H1 and the hopper H2 under it take the seeds: 18,000/h, at 9,000/h for each hopper.
 * - Each path fills a tower of two double chests (bottom first): 108 stacks, 46 minutes of seeds.
 */

import { B, type Vec3, assembly } from "@redstack/core";

/** Game ticks per pumpkin with right-click held (a click every 4 game ticks), measured */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;
/** Uses before shears break (durability 238) */
const SHEARS_USES = 238;
/** Items of a 64-stack kind in a barrel for comparator signal 6: 10 stacks (signal 6 from 618 to 740) */
const SIX_ITEMS = 640;

export default assembly("pumpkin-carving-station", (f) => {
  const stone = (p: Vec3) => f.block(B.stone()).at(p);
  const glass = (p: Vec3) => f.block(B.glass()).at(p);
  const dust = (p: Vec3) => {
    f.block(B.of("minecraft:redstone_wire")).at(p);
    stone([p[0], p[1] - 1, p[2]]);
  };
  const sensor = (facing: string) => B.of("minecraft:calibrated_sculk_sensor", { facing, power: 0, sculk_sensor_phase: "inactive", waterlogged: false });
  // 10 stacks in a barrel's 27 slots give comparator signal 6 (a composter at level 6 does too, but fills by chance)
  const six = B.of("minecraft:barrel", { facing: "up", open: false }).containing(["minecraft:cobblestone", SIX_ITEMS]);
  const chest = (facing: string, type: "single" | "left" | "right") => B.of("minecraft:chest", { facing, type, waterlogged: false });

  // The player's cell and the click ray
  stone([0, -1, 0]);
  f.keepClear([[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 0], [2, 1, 0], [3, 0, 0]]);
  f.block(B.of("minecraft:white_carpet")).at([2, 0, 0]);

  // P: on the hopper Hc, backstop east, walls north and south, the piston above
  f.block(B.hopper().outputTo("down")).at([3, -1, 0]);
  stone([4, 0, 0]);
  stone([4, -1, 0]);
  stone([3, 0, -1]);
  glass([3, 0, 1]);
  f.block(B.piston().pushing("down")).at([3, 1, 0]);

  // Seeds: H1 under the carpet pushes west, H2 below it pulls; a hopper west of H1 also catches seeds that roll there
  f.block(B.hopper().outputTo("west")).at([2, -1, 0]);
  f.block(B.hopper().outputTo("down")).at([1, -1, 0]);
  f.block(B.hopper().outputTo("down")).at([2, -2, 0]);

  // Sensors and the bulb between them (Q lit: B deaf; Q unlit: A deaf)
  f.block(sensor("south")).at([3, 1, -1]); // A, listens from the north
  f.block(sensor("west")).at([4, 1, 0]); // B, listens from the east
  f.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([4, 1, -1]);
  stone([4, 0, -1]);

  // B's back X_B (5,1,0): 6 from the barrel south of it, 15 from R_B while Q is lit
  stone([5, 1, 0]);
  stone([5, 0, 0]);
  f.block(B.comparator().signalTowards("north")).at([5, 1, 1]);
  stone([5, 0, 1]);
  f.block(six).at([5, 1, 2]);
  stone([5, 0, 2]);
  f.block(B.comparator().signalTowards("east")).at([5, 1, -1]); // reads Q
  stone([5, 0, -1]);
  dust([6, 1, -1]);
  dust([7, 1, -1]);
  dust([7, 1, 0]);
  f.block(B.repeater(1).signalTowards("west")).at([6, 1, 0]);
  stone([6, 0, 0]);

  // A's back X_A (3,1,-2): 6 from the barrel west of it, 15 from R_A while Q is unlit
  stone([3, 1, -2]);
  stone([3, 0, -2]);
  f.block(B.comparator().signalTowards("east")).at([2, 1, -2]);
  stone([2, 0, -2]);
  f.block(six).at([1, 1, -2]);
  stone([1, 0, -2]);
  f.block(B.comparator().signalTowards("north")).at([4, 1, -2]); // reads Q into K
  stone([4, 0, -2]);
  stone([4, 1, -3]); // K
  stone([4, 0, -3]);
  f.block(B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true })).at([4, 1, -4]);
  stone([4, 0, -4]);
  dust([3, 1, -4]);
  f.block(B.repeater(1).signalTowards("south")).at([3, 1, -3]); // R_A
  stone([3, 0, -3]);

  // Pumpkin feed: the observer on R_A, dust to the block beside the dropper above the player
  f.block(B.observer().watching("down")).at([3, 2, -3]);
  f.block(B.of("minecraft:redstone_wire")).at([3, 3, -3]);
  for (const p of [[2, 3, -3], [1, 3, -3], [1, 3, -2], [1, 3, -1], [0, 3, -1]] as Vec3[]) dust(p);
  f.block(B.dropper().outputTo("down")).at([0, 2, 0]);
  f.block(B.hopper().outputTo("down")).at([0, 3, 0]);
  f.block(chest("south", "left")).at([0, 4, 0]);
  f.block(chest("south", "right")).at([-1, 4, 0]);

  // Spare shears: a plate in a pit walled on three sides, the player's cell on the fourth. The dropper above drops
  // into a cobweb, which takes all speed from the item: it sinks onto the middle of the plate. Without the web the
  // spare's sideways kick sometimes carried it off the plate, and the plate never fired the next one.
  // The observer east of the plate fires the dropper on every change of the plate (pressed and released), so
  // one or two spares lie on it; each break takes one.
  f.block(B.of("minecraft:oak_pressure_plate", { powered: false })).at([0, 0, 1]);
  stone([0, -1, 1]);
  stone([-1, 0, 1]);
  stone([0, 0, 2]);
  f.block(B.observer().watching("west")).at([1, 0, 1]);
  stone([1, -1, 1]);
  f.block(B.of("minecraft:cobweb")).at([0, 1, 1]);
  dust([2, 1, 1]); // on the block the observer powers
  dust([1, 2, 1]); // one up, pointing west into the dropper
  f.block(B.dropper().outputTo("down")).at([0, 2, 1]);
  f.block(B.hopper().outputTo("down")).at([0, 3, 1]);
  f.block(chest("south", "single")).at([0, 4, 1]);

  // Storage: a tower of two double chests (along z) under each hopper path, glass above the chests' north halves
  const tower = (x: number, top: number) => {
    for (const y of [top, top - 2]) {
      f.block(chest("east", "right")).at([x, y, 0]);
      f.block(chest("east", "left")).at([x, y, -1]);
    }
    f.block(B.hopper().outputTo("down")).at([x, top - 1, 0]);
    f.block(B.hopper().outputTo("down")).at([x, top - 1, -1]);
  };
  tower(1, -2);
  tower(2, -3);
  tower(3, -2);
  glass([1, -1, -1]);
  glass([2, -2, -1]);
  glass([3, -1, -1]);
  stone([2, -1, -1]);

  const shearsPerHour = PUMPKINS_PER_HOUR / SHEARS_USES;
  f.note("Step 1 – Dig: a room of 10 × 10 × 8 blocks (X × Y × Z). The storage towers go 5 blocks below the floor you stand on; keep a corridor along their north side (z = -2) to reach them.");
  f.note("Step 2 – Build with Litematica. Put exactly 10 full stacks of any item into each of the two marked barrels (their comparators must give 6, the frequency of shearing). The copper bulb may be lit or not.");
  f.note("Step 3 – Inventory: shears in hotbar slot 1 (selected), pumpkins in the offhand, every other slot a FULL stack of anything. A free or partial slot picks up the spare shears or the pumpkins meant for the offhand.");
  f.note("Step 4 – Throw one pair of shears onto the pressure plate while you hold shears. Stand in the marked cell, look at the middle of the front face of the pumpkin spot and hold right-click (the game window must keep focus).");
  f.note(`Step 5 – Every 45 minutes: refill pumpkins (${Math.round(PUMPKINS_PER_HOUR / 64)} stacks an hour) and shears (${Math.ceil(shearsPerHour)} an hour), empty or sell the chest towers. Full towers stop the seeds first; pumpkins keep being carved.`);
  f.note("Stand here, look east at the front face of P and hold right-click.", [0, 0, 0]);
  f.note("Pumpkins go into this double chest (54 stacks, 46 minutes).", [0, 4, 0]);
  f.note("Shears go into this chest (27 = 85 minutes). One or two spare pairs lie on the plate below.", [0, 4, 1]);
  f.note("Barrel: exactly 10 full stacks of any item, never more or less (comparator 6 = shearing).", [5, 1, 2]);
  f.note("Barrel: exactly 10 full stacks of any item, never more or less (comparator 6 = shearing).", [1, 1, -2]);
  f.note("Carved pumpkins: this tower (108 stacks, 92 minutes). The two towers west of it take the seeds (46 minutes each).", [3, -2, 0]);
  f.delivers("minecraft:carved_pumpkin", PUMPKINS_PER_HOUR, "measured", "docs/experiments/pumpkin-carving.md: 755 in 12,076 game ticks with a click every 4 ticks");
  f.delivers("minecraft:pumpkin_seeds", 4 * PUMPKINS_PER_HOUR, "game-mechanic", "4 per carving, all collected in the test");
  f.needs("minecraft:pumpkin", PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs("minecraft:shears", shearsPerHour, "game-mechanic", "238 carvings per pair");
});
