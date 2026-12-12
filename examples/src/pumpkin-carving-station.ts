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
 * - **Shears:** Exactly one spare pair lies on a pressure plate beside the player. When the shears in hand break, the
 *   player picks it up. The plate releases, a torch beside the dropper above it lights and fires it, and a cobweb
 *   under the dropper makes the new pair sink straight onto the plate. No spare lies long enough to despawn. The
 *   player's other 35 slots must hold full stacks, or a spare is taken at once.
 *
 * Outputs: three hopper paths.
 * - Hc takes the carved pumpkins.
 * - H1 and the hopper H2 under it take the seeds: 18,000/h, at 9,000/h for each hopper.
 * - Each path fills a tower of two double chests (bottom first): 108 stacks, 46 minutes of seeds.
 */

import { B, type Assembly, type ResolveOptions, assembly } from "@redstack/core";
import { itemFacts, timing } from "@redstack/mechanics";
import { AfkClicker, CALIBRATED_SENSOR_ACTIVE_TICKS, ChestTower, DoubleChest, FastShulkerLoader, PulseFeeder, SculkPair, SettleChute, ShulkerLoader, SupplyChest } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

/** Game ticks per pumpkin with right-click held (a click every 4 game ticks), measured */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;
/** Uses before shears break (durability 238) */
const SHEARS_USES = itemFacts("shears").maxDamage;

/**
 * Where the output goes:
 * - `shulkers` (default): a fast shulker loader takes both seed paths (18,000/h), a second one the carved pumpkins;
 *   full boxes collect in double chests (DonutSMP's /sell takes full boxes). The layout search places the loaders
 *   under the station, the router lays the hoppers.
 * - `chests`: three towers of two double chests, full after about 46 minutes.
 */
export function pumpkinCarvingStation(storage: "shulkers" | "chests" = "shulkers") {
  return assembly("pumpkin-carving-station", (f) => {
  // P is free again when the hearing sensor's active time is over and the piston has retracted
  const player = f.add(AfkClicker, { clearTicks: CALIBRATED_SENSOR_ACTIVE_TICKS + timing.piston.extendTicks }).at([0, 0, 0]);
  // The sensors hear the carving and fire the piston above P; each detection also drops the next pumpkin
  const ears = f.add(SculkPair, { hears: "shear" }).attach("out", player.port("trigger"));
  const pumpkins = f.add(PulseFeeder, { item: "minecraft:pumpkin" }).attach("out", player.port("offhand"));
  f.wire(ears.port("pulse"), pumpkins.port("fire"), { margin: 6 });
  const long = storage === "shulkers";
  f.add(SettleChute, { item: "minecraft:shears", perHour: PUMPKINS_PER_HOUR / SHEARS_USES, double: long }).attach("out", player.port("mainhand"));
  if (storage === "chests") {
    for (const output of ["product", "dropsWest", "dropsDown"]) f.add(ChestTower).attach("in", player.port(output));
  } else {
    // Under the station, below the hoppers it leaves free
    const below = { min: [-4, -9, -6], max: [8, -3, 5] } as const;
    f.layout({ maxNodes: 20_000, weights: { volume: 1, hoppers: 5 }, routeRadius: 6 });
    // DonutSMP's /sell sells the contents of a full box and leaves the empty box: boxes are reused, not bought
    const seeds = f.add(FastShulkerLoader, { boxesReused: true }).free({ within: below });
    f.route(player.port("dropsWest"), seeds.port("inWest"));
    f.route(player.port("dropsDown"), seeds.port("inSouth"));
    const carved = f.add(ShulkerLoader, { boxesReused: true }).free({ within: below });
    f.route(player.port("product"), carved.port("in"));
    // Empty boxes as needed: one per 27 stacks. A full box fills one slot of the collecting double chest.
    const BOX = 27 * 64;
    for (const [loader, perHour, double] of [[seeds, (4 * PUMPKINS_PER_HOUR) / BOX, true], [carved, PUMPKINS_PER_HOUR / BOX, false]] as const) {
      f.add(SupplyChest, { item: "minecraft:shulker_box", perHour, double }).attach("out", loader.port("boxes"));
      f.add(DoubleChest, { stackSize: BOX }).attach("in", loader.port("out"));
    }
    // Stock for about four hours, at the feeder chest's height on the west side, so the box does not grow. Chests
    // face east; a left half joins the half south of it. Each chest half sits on a hopper.
    const stock = (x: number, z: number, type: "left" | "right" | "single", hopper: "south" | "east") => {
      f.block(B.chest().with({ facing: "east", type })).at([x, 3, z]);
      f.block(B.hopper().outputTo(hopper)).at([x, 2, z]);
    };
    // Pumpkins: two double chests in each of the rows x = -2 and x = -3 (north of z = 1). The x = -3 hoppers pass east,
    // the x = -2 hoppers south to the one beside the feeder's hopper, which passes into it.
    for (const [z, type] of [[-3, "left"], [-2, "right"], [-1, "left"], [0, "right"]] as const) {
      stock(-3, z, type, "east");
      stock(-2, z, type, z === 0 ? "east" : "south");
    }
    // Shears: 18.9 an hour, as the chute keeps exactly one spare and none despawns. The chute's double chest and one
    // more chest in row x = -2, passing east into the chute's hopper: 81 shears, 4.3 hours, longer than the pumpkins.
    stock(-2, 1, "single", "east");
    f.note("Pumpkins: fill the double chest over the dropper and the four west of it (270 stacks, about 3.8 hours).", [-2, 3, 0]);
    f.note("Shears: fill this chest and the double chest east of it (81 shears, about 4.3 hours).", [-2, 3, 1]);
  }

  const shearsPerHour = PUMPKINS_PER_HOUR / SHEARS_USES;
  const stockNote = storage === "shulkers"
    ? "Step 5 – About every 3.5 hours: refill pumpkins (270 stacks in the chest over the dropper and the four west of it), shears (81 in the chests by the plate) and empty shulker boxes (54 for the seeds, 27 for the carved pumpkins), and take the full boxes out of the two collecting double chests below. /sell takes full boxes."
    : `Step 5 – Every 45 minutes: refill pumpkins (${Math.round(PUMPKINS_PER_HOUR / 64)} stacks an hour) and shears (${Math.ceil(shearsPerHour)} an hour), empty or sell the chest towers. Full towers stop the seeds first; pumpkins keep being carved.`;
  f.note(storage === "shulkers"
    ? "Step 1 – Dig: a room of 10 × 10 × 6 blocks (X × Y × Z); the shulker loaders sit up to 6 blocks below the floor you stand on."
    : "Step 1 – Dig: a room of 8 × 9 × 6 blocks (X × Y × Z). The storage towers go 5 blocks below the floor you stand on; keep a corridor along their north side to reach them.");
  f.note("Step 2 – Build with Litematica. Fill the two marked barrels exactly as their notes say (the comparators must give 6, the frequency of shearing), and the shulker loaders' reference droppers as their notes say. The copper bulb may be lit or not.");
  f.note("Step 3 – Inventory: shears in hotbar slot 1 (selected), pumpkins in the offhand, every other slot a FULL stack of anything. A free or partial slot picks up the spare shears or the pumpkins meant for the offhand.");
  f.note("Step 4 – Throw one pair of shears onto the pressure plate while you hold shears. Stand in the marked cell, look at the middle of the front face of the pumpkin spot and hold right-click (the game window must keep focus). Do not sneak.");
  f.note(stockNote);
  f.delivers("minecraft:carved_pumpkin", PUMPKINS_PER_HOUR, "measured", "docs/experiments/pumpkin-carving.md: 4,500/h for 3 h 50 min with shulker storage, until the pumpkin stock ran out");
  f.delivers("minecraft:pumpkin_seeds", 4 * PUMPKINS_PER_HOUR, "game-mechanic", "4 per carving, all collected in the test");
  f.needs("minecraft:pumpkin", PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs("minecraft:shears", shearsPerHour, "game-mechanic", "238 carvings per pair");
  });
}

export const carvingStation = pumpkinCarvingStation();
/** The variant with chest towers: smaller, full after about 46 minutes */
export const carvingStationChests = pumpkinCarvingStation("chests");

/**
 * A Carpet fake player holds right-click (every 4 game ticks) with shears in the main hand and pumpkins in the
 * offhand; every other slot holds a full stack. Measures carved pumpkins and seeds in the chest towers.
 *
 * `shearsPerHour`: also count the input stock and expect the shears to fall by at most this many an hour. Worn-out
 * shears alone take 4,500 / 238 = 18.9 an hour; spares that despawn add to it. Pumpkins: one per carving; a pumpkin
 * dropper that fires without a carving shows as more pumpkins taken than carved.
 */
export function carvingStationScenario(station: Assembly = carvingStation, durationTicks = 6_000, look: ResolveOptions = {}, shearsPerHour?: number): Scenario {
  const r = station.resolve(look);
  const origin = (type: string) => [...r.instances.values()].find((i) => i.template.typeName === type)!.origin;
  const chute = origin("SettleChute");
  const chests = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:chest");
  const chestsOf = (part: string) => chests.filter((b) => b.instanceId === part || b.instanceId.startsWith(`${part}#`)).map((b) => b.pos);
  // The output: chest towers, or the collecting chests plus what is still on its way (the box being filled and every
  // hopper), so the rate does not jump by whole boxes
  const inFlight = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" || /shulker_box$/.test(b.block.id)).map((b) => b.pos);
  const output = [...chestsOf("ChestTower"), ...chestsOf("DoubleChest"), ...inFlight];
  // Shears: the chute's chest and the station's own stock chests from z = 1 on (pumpkins north of it)
  const shearsChests = [...chestsOf("SettleChute"), ...chestsOf("pumpkin-carving-station").filter((p) => p[2] >= 1)];
  // The stock counted: those chests and the chute's dropper (its hopper is counted as in flight)
  const shearsStock = [...shearsChests, ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:dropper" && b.instanceId.startsWith("SettleChute")).map((b) => b.pos)];
  const countShears = shearsPerHour !== undefined;
  // Pumpkins: the feeder's and the station's stock chests (north of z = 1) and the feeder's dropper
  const pumpkinChests = [...chestsOf("PulseFeeder"), ...chestsOf("pumpkin-carving-station").filter((p) => p[2] < 1)];
  const pumpkinStock = [...pumpkinChests, ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:dropper" && b.instanceId.startsWith("PulseFeeder")).map((b) => b.pos)];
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
      // Both halves of the pumpkin chest and the shears chest
      // Every chest half the operator fills: pumpkins (feeder and stock), shears, empty boxes
      // (the station's own stock chests: pumpkins north of z = 1, shears from z = 1 on)
      ...pumpkinChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:pumpkin", count: 27 * 64 })),
      ...shearsChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:shears", count: 27, stack: 1 })),
      ...chestsOf("SupplyChest").map((at) => ({ type: "insert" as const, at, item: "minecraft:shulker_box", count: 27, stack: 1 })),
      { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: "minecraft:shears", offHand: { item: "minecraft:pumpkin", count: 32 } },
      // One spare on the plate, thrown while the player holds shears
      { type: "drop", at: chute, item: "minecraft:shears", count: 1 },
    ],
    measure: countShears
      ? { containers: [...output, ...shearsStock, ...pumpkinStock], items: ["minecraft:carved_pumpkin", "minecraft:pumpkin_seeds", "minecraft:shears", "minecraft:pumpkin"] }
      : { containers: output, items: ["minecraft:carved_pumpkin", "minecraft:pumpkin_seeds"] },
    expectations: [
      { type: "rate-at-least", item: "minecraft:carved_pumpkin", perHour: 0.95 * PUMPKINS_PER_HOUR },
      { type: "matches-flow-model", tolerance: 0.05 },
      // Consumption is a negative rate of the stock
      ...(countShears ? [{ type: "rate-at-least" as const, item: "minecraft:shears", perHour: -shearsPerHour }] : []),
    ],
  });
}

export default carvingStation;
