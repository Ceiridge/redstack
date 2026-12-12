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

import { type Assembly, type ResolveOptions, assembly } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import { AfkClicker, ChestTower, PulseFeeder, SculkPair, SettleChute } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

/** Game ticks per pumpkin with right-click held (a click every 4 game ticks), measured */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;
/** Uses before shears break (durability 238) */
const SHEARS_USES = itemFacts("shears").maxDamage;

export const carvingStation = assembly("pumpkin-carving-station", (f) => {
  const player = f.add(AfkClicker, { ticksPerUse: TICKS_PER_PUMPKIN }).at([0, 0, 0]);
  // The sensors hear the carving and fire the piston above P; each detection also drops the next pumpkin
  const ears = f.add(SculkPair, { hears: "shear" }).attach("out", player.port("trigger"));
  const pumpkins = f.add(PulseFeeder, { item: "minecraft:pumpkin" }).attach("out", player.port("offhand"));
  f.wire(ears.port("pulse"), pumpkins.port("fire"), { margin: 6 });
  f.add(SettleChute, { item: "minecraft:shears", perHour: PUMPKINS_PER_HOUR / SHEARS_USES }).attach("out", player.port("mainhand"));
  for (const output of ["product", "dropsWest", "dropsDown"]) f.add(ChestTower).attach("in", player.port(output));

  const shearsPerHour = PUMPKINS_PER_HOUR / SHEARS_USES;
  f.note("Step 1 – Dig: a room of 10 × 10 × 8 blocks (X × Y × Z). The storage towers go 5 blocks below the floor you stand on; keep a corridor along their north side to reach them.");
  f.note("Step 2 – Build with Litematica. Fill the two marked barrels exactly as their notes say (the comparators must give 6, the frequency of shearing). The copper bulb may be lit or not.");
  f.note("Step 3 – Inventory: shears in hotbar slot 1 (selected), pumpkins in the offhand, every other slot a FULL stack of anything. A free or partial slot picks up the spare shears or the pumpkins meant for the offhand.");
  f.note("Step 4 – Throw one pair of shears onto the pressure plate while you hold shears. Stand in the marked cell, look at the middle of the front face of the pumpkin spot and hold right-click (the game window must keep focus). Do not sneak.");
  f.note(`Step 5 – Every 45 minutes: refill pumpkins (${Math.round(PUMPKINS_PER_HOUR / 64)} stacks an hour) and shears (${Math.ceil(shearsPerHour)} an hour), empty or sell the chest towers. Full towers stop the seeds first; pumpkins keep being carved.`);
  f.delivers("minecraft:carved_pumpkin", PUMPKINS_PER_HOUR, "measured", "docs/experiments/pumpkin-carving.md: 755 in 12,076 game ticks with a click every 4 ticks");
  f.delivers("minecraft:pumpkin_seeds", 4 * PUMPKINS_PER_HOUR, "game-mechanic", "4 per carving, all collected in the test");
  f.needs("minecraft:pumpkin", PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs("minecraft:shears", shearsPerHour, "game-mechanic", "238 carvings per pair");
});

/**
 * A Carpet fake player holds right-click (every 4 game ticks) with shears in the main hand and pumpkins in the
 * offhand; every other slot holds a full stack. Measures carved pumpkins and seeds in the chest towers.
 */
export function carvingStationScenario(station: Assembly = carvingStation, durationTicks = 6_000, look: ResolveOptions = {}): Scenario {
  const r = station.resolve(look);
  const origin = (type: string) => [...r.instances.values()].find((i) => i.template.typeName === type)!.origin;
  const feeder = origin("PulseFeeder");
  const chute = origin("SettleChute");
  const chests = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:chest").map((b) => b.pos);
  const above = (p: readonly number[], dy: number) => [p[0]!, p[1]! + dy, p[2]!] as const;
  return scenario(r, {
    requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks,
    warmupTicks: 400,
    sampleEveryTicks: 1_000,
    repeats: 2,
    // Block by block with updates, as a player builds it: the comparators must read the barrels
    placement: "with-updates",
    actions: [
      // Both halves of the pumpkin chest above the feeder, and the shears chest above the chute
      ...chests.filter((p) => p[1] === feeder[1] + 2).map((at) => ({ type: "insert" as const, at, item: "minecraft:pumpkin", count: 27 * 64 })),
      { type: "insert", at: above(chute, 4), item: "minecraft:shears", count: 27, stack: 1 },
      { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: "minecraft:shears", offHand: { item: "minecraft:pumpkin", count: 32 } },
      // One spare on the plate, thrown while the player holds shears
      { type: "drop", at: chute, item: "minecraft:shears", count: 1 },
    ],
    measure: { containers: chests.filter((p) => p[1] < 0), items: ["minecraft:carved_pumpkin", "minecraft:pumpkin_seeds"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:carved_pumpkin", perHour: 0.95 * PUMPKINS_PER_HOUR },
      { type: "matches-flow-model", tolerance: 0.05 },
    ],
  });
}

export default carvingStation;
