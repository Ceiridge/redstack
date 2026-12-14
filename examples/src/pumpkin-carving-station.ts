/**
 * Pumpkin carving station for one AFK player who holds right-click (docs/experiments/pumpkin-carving.md).
 *
 * The player stands at the origin, looking east (+x) at the front face of P (3,0,0). Shears are in the main hand and
 * pumpkins in the offhand. Each click either places a pumpkin at P against the backstop (4,0,0) or carves it: a
 * carved pumpkin and 4 seeds. A carpet at (2,0,0) is not replaceable, so no pumpkin goes in front of P, and the
 * click ray passes above it. The seeds land on the carpet and fall to the hopper H1 below it.
 *
 * Remove: a piston above P (3,1,0) pushes down into P. Pistons destroy carved pumpkins, and the hopper Hc under P
 * takes the drop in the same game tick. A drop that Hc takes 4 or more game ticks late (Hc full, or a server whose
 * hoppers pick up items late) is pushed out of P; the walls north and south of P send it west into the seed hoppers,
 * and a filter in each seed lane keeps it out of the box. The default build also filters the hopper under P.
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
 * - **Shears:** Exactly one spare pair lies on a raised pressure plate south of the player, at waist height. When the
 *   shears in hand break, the player picks it up. The plate releases, a torch under it lights and fires the dropper
 *   south of the plate, and the new pair falls through a closed cell onto the plate (15 game ticks). No spare lies
 *   long enough to despawn while the player carves. The torch is also a torch clock: while the plate stays empty it
 *   drops another pair every 36 game ticks, so the chute recovers by itself when a pair was taken before it landed
 *   or a release was missed (docs/experiments/pumpkin-carving.md, 2026-12-13, despawn race). A lever (1,0,1) on the
 *   plate's support pauses the chute while the player is away: it holds the clock as a pressed plate does, so a
 *   despawned spare is not replaced (12 shears an hour saved); switched off, an empty plate gets a pair at once.
 *   The plate's support block and a block north of the player hold the player between z = 0.3 and 0.7: from every
 *   such spot the player reaches the spare and never holds the plate down. The player's other slots must hold full
 *   stacks, or a spare is taken at once; one slot of a few seeds and one of a few carved pumpkins catch stray drops,
 *   which would otherwise take the empty main hand when the shears break.
 *
 * Outputs: three hopper paths.
 * - Hc takes the carved pumpkins.
 * - H1 and the hopper H2 under it take the seeds: 18,000/h, at 9,000/h for each hopper.
 * - Two shulker loaders pack the outputs. The chest variant uses three towers instead.
 */

import { B, type Assembly, type ResolveOptions, type ResolvedAssembly, type Vec3, assembly } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import { CarvingCore, Chest, ChestTower, DoubleChest, PUMPKINS_PER_HOUR, SupplyChest } from "@redstack/stdlib";
import { type Scenario, scenario } from "@redstack/testing";

export { PUMPKINS_PER_HOUR, TICKS_PER_PUMPKIN } from "@redstack/stdlib";
/** Uses before shears break (durability 238) */
const SHEARS_USES = itemFacts("shears").maxDamage;

/**
 * Where the output goes:
 * - `filtered` (default): three whitelist filters feed two loaders. `shulkers` keeps the old stray catchers.
 *   A fast shulker loader takes both seed paths (18,000/h), a second one the carved pumpkins;
 *   full boxes collect in double chests (DonutSMP's /sell takes full boxes). The layout search places the loaders
 *   under the station, the router lays the hoppers.
 * - `chests`: three towers of two double chests, full after about 46 minutes.
 */
export function pumpkinCarvingStation(storage: "shulkers" | "chests" | "filtered" = "filtered") {
  return assembly("pumpkin-carving-station", (f) => {
  const core = f.add(CarvingCore, { storage }).at([0, 0, 0]);
  if (storage === "chests") {
    for (const output of ["product", "dropsWest", "dropsDown"]) f.add(ChestTower, { item: output === "product" ? "minecraft:carved_pumpkin" : "minecraft:pumpkin_seeds" }).attach("in", core.port(output));
  } else {
    if (storage === "filtered") {
      core.internal();
      f.add(Chest).internal().attach("in", core.port("rest"));
      f.label([[0, -3, 0], [4, -2, 0]], "minecraft:shulker_box");
      f.label([[-1, 3, 0], [-1, 3, -1]], "minecraft:pumpkin");
      f.label([[-1, 3, 1], [-1, 3, 2]], "minecraft:shears");
      f.viewpoint([-1, 3, 0], "operator");
      f.viewpoint([-1, 3, 2], "operator");
    }
    // Empty boxes as needed: one per 27 stacks. A full box fills one slot of the collecting double chest.
    const BOX = 27 * 64;
    // The collecting chests' frames show what the full boxes hold
    for (const [loader, perHour, double, item] of [["seeds", (4 * PUMPKINS_PER_HOUR) / BOX, true, "minecraft:pumpkin_seeds"], ["carved", PUMPKINS_PER_HOUR / BOX, false, "minecraft:carved_pumpkin"]] as const) {
      const supply = f.add(SupplyChest, { item: "minecraft:shulker_box", perHour, double }).rotated(2).attach("out", core.port(`${loader}Supply`));
      if (storage === "filtered") supply.internal();
      f.add(DoubleChest, { stackSize: BOX, item }).rotated(2).attach("in", core.port(loader));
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
    stock(-2, 2, "single", "east");
  }

  const shearsPerHour = PUMPKINS_PER_HOUR / SHEARS_USES;
  if (storage === "filtered") {
    const barrels: Vec3[] = [[1, 1, -2], [5, 1, 2]];
    const filters: Vec3[] = [[1, -2, 0], [2, -2, 0], [3, -1, 0]];
    f.operate("Set up once", "Keep the cakes whole. Fill both tuning barrels and all three filters before carving.", [
      ...barrels.map((at, i) => ({ at, label: `Barrel ${i + 1}`, note: "Put 11 full stacks of cobblestone here for signal 6." })),
      ...filters.map((at, i) => ({ at, label: i === 2 ? "Carved" : `Seeds ${i + 1}`,
        note: `Slot 1: 63 ${i === 2 ? "carved pumpkins" : "pumpkin seeds"}. Slots 2–5: 64 cobblestone each.` })),
    ], { setupOnly: true });
    f.operate("Stock the station", "Fill the top chests. Put empty boxes in both loaders. Restock every 3½ hours.", [
      { at: [-1, 3, 0], label: "Pumpkins", note: "Fill this double chest and the four west of it. Total: 270 stacks." },
      { at: [-1, 3, 2], label: "Shears", note: "Fill this double chest and the single chest beside it. Total: 81 shears." },
      { at: [0, -3, 0], label: "Seed loader", note: "Add 54 empty shulker boxes." },
      { at: [4, -2, 0], label: "Carved loader", note: "Add 27 empty shulker boxes." },
    ]);
    f.operate("Carve and collect", "Switch the lever off. Stand on the glass, face east and hold use without sneaking.", [
      { at: [1, 0, 1], label: "Pause", note: "Switch on before leaving to stop spare shears." },
      { at: [0, -1, 0], label: "Inventory", note: "Select shears. Hold 32 pumpkins offhand. Keep partial stacks of seeds and carved pumpkins. Fill all other slots." },
      { at: [0, -7, -3], label: "Seeds", note: "Take the full seed boxes out here." },
      { at: [4, -7, -2], label: "Carved", note: "Take the full carved pumpkin boxes out here." },
    ]);
  } else {
    f.note("Shears in slot 1, 32 pumpkins offhand. Fill all slots. Lever off, face east and hold use without sneaking.");
    f.note(storage === "chests" ? "Empty the towers every 45 minutes." : "Every 3.5 h: refill pumpkins and shears above. Return empty boxes to both loaders. Lever on pauses spares.");
  }
  f.delivers("minecraft:carved_pumpkin", PUMPKINS_PER_HOUR, "measured", "docs/experiments/pumpkin-carving.md: 4,500/h for 3 h 50 min with shulker storage, until the pumpkin stock ran out");
  f.delivers("minecraft:pumpkin_seeds", 4 * PUMPKINS_PER_HOUR, "game-mechanic", "4 per carving, all collected in the test");
  f.needs("minecraft:pumpkin", PUMPKINS_PER_HOUR, "game-mechanic", "one per carving");
  f.needs("minecraft:shears", shearsPerHour, "game-mechanic", "238 carvings per pair");
  });
}

export const carvingStation = pumpkinCarvingStation();
export const catcherStation = pumpkinCarvingStation("shulkers");
/** The variant with chest towers: smaller, full after about 46 minutes */
export const carvingStationChests = pumpkinCarvingStation("chests");

/** Extra conditions for a carving-station scenario */
export interface CarvingTest {
  /**
   * Stray carved pumpkins dropped onto the guard per hour, as a drop that the hopper under P takes too late lands
   * there; 30 more before the player starts. They must never reach a seed box. While seeds flow, the hopper under
   * the guard keeps strays in a slot of its own (it passes its first slot, the seeds, first) and lets them go when it
   * runs dry, as before the start: then the catchers take them.
   */
  readonly straysPerHour?: number;
  /**
   * The spare shears under stress: the player stands at the `edge` of the AFK cell that the blocks let a real player
   * reach (`standLimits`), stops for `idleTicks` before the measured run (the spare on the plate despawns meanwhile),
   * starts with shears that break after a few carvings, and the stock holds shears with `spareDamage` so that they
   * break every few hundred game ticks.
   */
  readonly spares?: { readonly edge: "north" | "south"; readonly idleTicks: number; readonly spareDamage: number };
  /**
   * The user's sequence of 2026-12-13: a player with two free slots stands in the AFK cell and takes the spare from
   * the plate by hand, and then the next one straight from the web. The plate never pressed, so the chute waits; the
   * player fills the slots, presses the chute's button, waits for the new pair, and the station must carve on with
   * spares as before.
   */
  readonly handPickup?: boolean;
  /**
   * The chute starts stuck: the plate is empty, the dropper is triggered and full, nothing falls. That is the state
   * after a release edge was eaten or a pair was taken in flight, and the state a chute is built in: the torch lights
   * while the dropper is still empty and fires it empty (checked on Fabric: the dropper is triggered after placement).
   * Nobody throws the first pair. The player starts with shears that break after 8 carvings. A chute that only fires
   * on the plate's release never delivers a pair.
   */
  readonly stuckStart?: boolean;
  /**
   * Shears with this damage in the stock: they break every few carvings, so pairs are often taken before they land
   * (the despawn race of 2026-12-13 many times over). Damage 236 gives a break every 2 carvings. The station must
   * keep carving at `minCarvedPerHour` at least: a chute that waits for a pair that never landed stops.
   */
  readonly storm?: { readonly damage: number; readonly minCarvedPerHour: number };
}

/**
 * Where a real player's centre can be in the AFK cell at the origin: anywhere in it, or up to 0.3 beyond an edge where
 * no block stops the body (feet or head row); 0.3 from a block that does (a fake player stands in the middle).
 */
export function standLimits(r: ResolvedAssembly): { x: readonly [number, number]; z: readonly [number, number] } {
  const thin = /pressure_plate|carpet|cobweb|torch|redstone_wire|repeater|comparator|button|lever|rail|sign|banner|slab|stairs|fence|_wall$|pane|bars|door/;
  const stops = (dx: number, dz: number) => [0, 1].some((y) => { const id = r.blocks.get([dx, y, dz].join(","))?.block.id; return !!id && !thin.test(id); });
  return { x: [stops(-1, 0) ? 0.3 : -0.3, stops(1, 0) ? 0.7 : 1.3], z: [stops(0, -1) ? 0.3 : -0.3, stops(0, 1) ? 0.7 : 1.3] };
}

/**
 * Which containers carry which items: the carved pumpkins' path from the hopper under P, the seeds' path from the
 * hoppers under the guard, the stray catchers, and the seed boxes with their chest.
 */
export function carvingPaths(r: ResolvedAssembly): { carved: Vec3[]; seeds: Vec3[]; catchers: Vec3[]; seedBoxes: Vec3[] } {
  const clicker = [...r.instances.values()].find((i) => i.template.typeName === "AfkClicker")!;
  const after = (ports: readonly string[]) => {
    const seen = new Set<string>();
    let edge = ports.map((port) => ({ instanceId: clicker.id, port }));
    while (edge.length) {
      const next = r.connections.filter((c) => edge.some((e) => e.instanceId === c.from.instanceId && (e.port === "*" || e.port === c.from.port)));
      edge = next.filter((c) => !seen.has(c.to.instanceId)).map((c) => ({ instanceId: c.to.instanceId, port: "*" }));
      for (const c of next) seen.add(c.to.instanceId);
    }
    return seen;
  };
  const container = (b: { block: { id: string } }) => /^minecraft:(hopper|chest|barrel|dropper|dispenser)$|shulker_box$/.test(b.block.id);
  const blocks = [...r.blocks.values()].filter(container);
  const cells = (ids: Set<string>) => blocks.filter((b) => ids.has(b.instanceId)).map((b) => b.pos);
  const product = clicker.ports.get("product")!.absCells[0]!;
  const hc: Vec3 = [product[0], -1, product[2]];
  const own = blocks.filter((b) => b.instanceId === clicker.id && b.block.id === "minecraft:hopper").map((b) => b.pos);
  const seedParts = after(["dropsWest", "dropsDown"]);
  const loader = [...seedParts].find((id) => r.instances.get(id)?.template.typeName.startsWith("FastShulkerLoader"));
  const catchers = [...blocks.filter((b) => r.instances.get(b.instanceId)?.template.typeName === "StrayCatcher").map((b) => b.pos), ...cells(after(["dropsWestRest"]))];
  const boxSide = new Set([loader ?? "", ...[...seedParts].filter((id) => r.connections.some((c) => c.from.instanceId === loader && c.to.instanceId === id))]);
  const seedBoxes = blocks.filter((b) => boxSide.has(b.instanceId) && (/shulker_box$/.test(b.block.id) || b.block.id === "minecraft:chest")).map((b) => b.pos);
  return {
    carved: [...own.filter((p) => p.join() === hc.join()), ...cells(after(["product"]))],
    seeds: [...own.filter((p) => p.join() !== hc.join()), ...cells(seedParts)],
    catchers,
    seedBoxes,
  };
}

/**
 * A Carpet fake player holds right-click (every 4 game ticks) with shears in the main hand and pumpkins in the
 * offhand; every other slot holds a full stack, except one of a few seeds and one of a few carved pumpkins. Measures
 * carved pumpkins and seeds in the output, and checks that each item stays in its own path and nothing is left on
 * the ground (but the spare on its plate and seeds on the guard on their way into the hopper).
 *
 * `shearsPerHour`: also count the input stock and expect the shears to fall by at most this many an hour. Worn-out
 * shears alone take 4,500 / 238 = 18.9 an hour; spares that despawn add to it. Pumpkins: one per carving; a pumpkin
 * dropper that fires without a carving shows as more pumpkins taken than carved.
 */
export function carvingStationScenario(station: Assembly = carvingStation, durationTicks = 6_000, look: ResolveOptions = {}, shearsPerHour?: number, test: CarvingTest = {}): Scenario {
  const r = station.resolve(look);
  const origin = (type: string) => [...r.instances.values()].find((i) => i.template.typeName === type)!.origin;
  const chute = origin("SettleChute");
  const chests = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:chest");
  const belongs = (id: string, part: string) => r.instances.get(id)?.template.typeName === part;
  const chestsOf = (part: string) => chests.filter((b) => belongs(b.instanceId, part)).map((b) => b.pos);
  // The output: chest towers, or the collecting chests plus what is still on its way (the box being filled and every
  // hopper), so the rate does not jump by whole boxes
  const inFlight = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" || /shulker_box$/.test(b.block.id)).map((b) => b.pos);
  const output = [...chestsOf("ChestTower"), ...chestsOf("DoubleChest"), ...inFlight];
  // Shears: the chute's chest and the station's own stock chests from z = 1 on (pumpkins north of it)
  const shearsChests = [...chestsOf("SettleChute"), ...chestsOf("pumpkin-carving-station").filter((p) => p[2] >= 1)];
  // The stock counted: those chests and the chute's dropper (its hopper is counted as in flight)
  const shearsStock = [...shearsChests, ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:dropper" && belongs(b.instanceId, "SettleChute")).map((b) => b.pos)];
  const countShears = shearsPerHour !== undefined;
  // Pumpkins: the feeder's and the station's stock chests (north of z = 1) and the feeder's dropper
  const pumpkinChests = [...chestsOf("PulseFeeder"), ...chestsOf("pumpkin-carving-station").filter((p) => p[2] < 1)];
  const pumpkinStock = [...pumpkinChests, ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:dropper" && belongs(b.instanceId, "PulseFeeder")).map((b) => b.pos)];
  const paths = carvingPaths(r);
  const guard: Vec3 = [2, 0, 0];
  const carved = "minecraft:carved_pumpkin", seeds = "minecraft:pumpkin_seeds";
  const reserve = paths.catchers.reduce((sum, p) => sum + (r.blocks.get(p.join())?.block.items?.find((i) => i.id === carved)?.count ?? 0), 0);
  const strayChecks = test.straysPerHour
    ? [{ type: "stock-range" as const, item: `${carved}@seedBoxes`, min: 0, max: 0 }, { type: "stock-range" as const, item: `${carved}@catchers`, min: reserve + 30, max: reserve + 30 + Math.ceil(test.straysPerHour * durationTicks / 72_000), at: "end" as const }]
    : [{ type: "stock-range" as const, item: `${carved}@seeds`, min: 0, max: 0 }, { type: "stock-range" as const, item: `${carved}@catchers`, min: reserve, max: reserve }];
  const spares = test.spares;
  const limits = standLimits(r);
  const standAt: Vec3 | undefined = spares ? [0.5, 0, spares.edge === "north" ? limits.z[0] : limits.z[1]] : undefined;
  const hold = (mainHand: string, empty = 0) => ({
    type: "hold-use" as const,
    lookAt: [3, 0.5, 0.5] as Vec3,
    mainHand,
    offHand: { item: "minecraft:pumpkin", count: 32 },
    partial: [{ item: seeds, count: 1 }, { item: carved, count: 1 }],
    ...(empty ? { empty } : {}),
    ...(standAt ? { standAt } : {}),
  });
  // A chute with a button (2026-12-13 and before) needs the first pair by hand; one that re-fires drops it itself
  const button = [...r.blocks.values()].find((b) => b.block.id === "minecraft:stone_button" && belongs(b.instanceId, "SettleChute"))?.pos;
  const damage = spares?.spareDamage ?? test.storm?.damage;
  const shears = damage !== undefined ? `minecraft:shears[damage=${damage}]` : "minecraft:shears";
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
      // Every chest half the operator fills: pumpkins (feeder and stock), shears, empty boxes
      // (the station's own stock chests: pumpkins north of z = 1, shears from z = 1 on)
      ...pumpkinChests.map((at) => ({ type: "insert" as const, at, item: "minecraft:pumpkin", count: 27 * 64 })),
      ...shearsChests.map((at) => ({ type: "insert" as const, at, item: shears, count: 27, stack: 1 })),
      ...chestsOf("SupplyChest").map((at) => ({ type: "insert" as const, at, item: "minecraft:shulker_box", count: 27, stack: 1 })),
      ...[...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever" && b.block.props.powered && belongs(b.instanceId, "SettleChute"))
        .map(({ pos }) => ({ type: "use" as const, at: pos, from: [1, 0, 0] as Vec3 })),
      // Strays while the seed hoppers are empty: they pass on into the lanes at once
      ...(test.straysPerHour ? [{ type: "drop" as const, at: guard, item: carved, count: 30 }, { type: "wait" as const, ticks: 300 }] : []),
      hold(test.stuckStart ? "minecraft:shears[damage=230]" : test.storm ? shears : "minecraft:shears"),
      // One spare on the plate, thrown while the player holds shears, where the chute does not drop the first itself
      ...(button && !test.stuckStart ? [{ type: "drop" as const, at: chute, item: test.storm ? shears : "minecraft:shears", count: 1 }] : []),
      // The player stops for longer than an item lives, then starts again with shears that break after 8 carvings
      ...(spares
        ? [{ type: "wait" as const, ticks: 200 }, { type: "stop-use" as const }, { type: "wait" as const, ticks: spares.idleTicks }, hold("minecraft:shears[damage=230]")]
        : []),
      // Two free slots take the spare and the next ones before they land; then the player fills the slots and carves on
      // with shears that break after 8 carvings: the chute must have a pair ready without help
      ...(test.handPickup
        ? [{ type: "stop-use" as const }, hold("minecraft:shears", 2), { type: "wait" as const, ticks: 600 }, { type: "stop-use" as const },
          hold("minecraft:shears"), { type: "stop-use" as const }, { type: "wait" as const, ticks: 600 }, hold("minecraft:shears[damage=230]")]
        : []),
    ],
    feeds: test.straysPerHour ? [{ at: guard, item: carved, perHour: test.straysPerHour }] : [],
    measure: {
      ...(countShears
        ? { containers: [...output, ...shearsStock, ...pumpkinStock], items: [carved, seeds, "minecraft:shears", "minecraft:pumpkin"] }
        : { containers: output, items: [carved, seeds] }),
      groups: { carved: paths.carved, seeds: paths.seeds, catchers: paths.catchers, seedBoxes: paths.seedBoxes },
    },
    expectations: [
      { type: "rate-at-least", item: carved, perHour: test.storm?.minCarvedPerHour ?? 0.95 * PUMPKINS_PER_HOUR },
      // Strays add to the carved pumpkins counted; in a storm of breaks the player waits for shears
      ...(test.straysPerHour || test.storm ? [] : [{ type: "matches-flow-model" as const, tolerance: 0.05 }]),
      // Consumption is a negative rate of the stock
      ...(countShears ? [{ type: "rate-at-least" as const, item: "minecraft:shears", perHour: -shearsPerHour }] : []),
      // Every item in its own path, nothing on the ground but the spare on its plate and seeds on their way in
      { type: "stock-range", item: `${seeds}@carved`, min: 0, max: 0 },
      { type: "stock-range", item: `${seeds}@catchers`, min: 0, max: 0 },
      ...strayChecks,
      { type: "no-ground-items", except: [chute, guard] },
    ],
  });
}

/** Test the filtered station. The decorated palette has its own source scenario. */
export const releaseScenarios = [
  "pumpkin-carving-station-shears", "pumpkin-carving-station", "pumpkin-carving-station-strays",
  "pumpkin-carving-station-hand-pickup", "pumpkin-carving-station-stuck-start",
  "pumpkin-carving-station-break-storm", "pumpkin-carving-station-spares-south", "pumpkin-carving-station-spares-north",
] as const;

export default carvingStation;
