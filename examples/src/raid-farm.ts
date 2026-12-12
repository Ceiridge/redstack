/**
 * AFK raid farm for one player who holds right-click (docs/designs/raid-farm.md). Java 26.3, Hard difficulty.
 *
 * The raid centre is the claimed bed of one villager. Raiders can spawn on one thing only: a strip of four obsidian
 * blocks 94 blocks above the bed, two blocks west of it. A slime pusher flings them off the strip; they fall 105
 * blocks onto a hopper floor and die (a ravager has 100 health). A clock drops an ominous bottle onto the player
 * once per raid, or twice (the second one tops a level I omen up to the bonus wave). The drops are split: totems
 * and saddles (they do not stack) go into shulker boxes, redstone into a second loader, the rest into a cactus.
 *
 * Coordinates: the bed head (the raid centre) is the origin, x east, y up, z south.
 *
 * Status: draft. Nothing here has run in game. The brief lists what the static model relies on and the Fabric
 * scenarios that must confirm it.
 */

import { B, M, type Assembly, type ResolvedAssembly, type Vec3, assembly, component } from "@redstack/core";
import { blockFacts } from "@redstack/mechanics";
import { ComparatorClock, DoubleChest, ItemFilter, PulseFeeder, ShulkerLoader, SupplyChest, TorchClock, torchClockPeriod } from "@redstack/stdlib";

// ---------------------------------------------------------------------------------------------------------------
// Game rules (26.3 jar: Raid, Raids, Raid$RaiderType, BadOmenMobEffect, loot tables). See the brief for the bytecode
// each number comes from.
// ---------------------------------------------------------------------------------------------------------------

export const RAID_RULES = {
  /** Raid Omen lasts 600 ticks; the raid is created when it ends */
  raidOmenTicks: 600,
  /** A new raid waits 300 ticks (raidCooldownTicks) before the first wave */
  firstWaveTicks: 300,
  /** After the last raider of a wave dies: one tick to set the cooldown, then 300 */
  waveGapTicks: 301,
  /** 40 ticks after the last death the raid is a victory, 600 ticks later it is removed */
  victoryTicks: 40,
  celebrationTicks: 600,
  /** Drinking an ominous bottle (default drink, 1.6 s) */
  drinkTicks: 32,
  /** Spawn search: 32 × (0.22 × ⌊cooldown / 20⌋ − 0.24) blocks from the centre; ±96 Y from the centre */
  spawnHeightLimit: 96,
  /** Raiders farther than 112 blocks from the centre leave the raid */
  leaveDistance: 112,
} as const;

/** Raiders per wave before bonus spawns (Raid$RaiderType, index = wave 1–7; the bonus wave uses index 7) */
const WAVE_TABLE = {
  vindicator: [0, 0, 2, 0, 1, 4, 2, 5],
  evoker: [0, 0, 0, 0, 0, 1, 1, 2],
  pillager: [0, 4, 3, 3, 4, 4, 4, 2],
  witch: [0, 0, 0, 0, 3, 0, 0, 1],
  ravager: [0, 0, 0, 1, 0, 1, 0, 2],
} as const;

export interface RaidCounts {
  readonly waves: number;
  readonly evokers: number;
  readonly ravagers: number;
  readonly witches: number;
  readonly pillagers: number;
  readonly vindicators: number;
}

/**
 * Expected raiders of one raid on Hard (Raid.spawnGroup, getPotentialBonusSpawns): 7 waves, an 8th with omen II or
 * more. Bonus spawns on Hard: vindicators and pillagers nextInt(3) per wave, witches nextInt(2) in waves 3 and 5+,
 * ravagers nextInt(2) in the bonus wave. Riders: in wave 5 each ravager carries a pillager; from wave 7 the first
 * ravager of a wave carries an evoker, the others a vindicator.
 */
export function hardRaid(bonusWave: boolean): RaidCounts {
  const waves = bonusWave ? 8 : 7;
  const total = { evokers: 0, ravagers: 0, witches: 0, pillagers: 0, vindicators: 0 };
  for (let wave = 1; wave <= waves; wave++) {
    const i = Math.min(wave, 7);
    const bonus = wave === 8;
    const ravagers = WAVE_TABLE.ravager[i]! + (bonus ? 0.5 : 0);
    total.ravagers += ravagers;
    total.evokers += WAVE_TABLE.evoker[i]!;
    total.witches += WAVE_TABLE.witch[i]! + (wave > 2 && wave !== 4 ? 0.5 : 0);
    total.pillagers += WAVE_TABLE.pillager[i]! + 1 + (wave === 5 ? ravagers : 0);
    total.vindicators += WAVE_TABLE.vindicator[i]! + 1;
    if (wave >= 7 && ravagers > 0) {
      total.evokers += 1;
      total.vindicators += ravagers - 1;
    }
  }
  return { waves, ...total };
}

/**
 * What one raid drops without a player kill (loot tables): a totem per evoker, a saddle per ravager, a witch's 4–8
 * redstone plus 1–3 rolls of glowstone, sugar, spider eye, glass bottle, gunpowder (weight 1 each) or stick (2), 0–2
 * each; the captain's ominous banner (drop chance 2.0) once per wave. Emeralds, weapons and the captains' bottles
 * need a player kill or a raider outside a raid.
 */
export function raidDrops(c: RaidCounts): Readonly<Record<string, number>> {
  const rolls = 2 / 7;
  return {
    "minecraft:totem_of_undying": c.evokers,
    "minecraft:saddle": c.ravagers,
    "minecraft:redstone": 6 * c.witches,
    "minecraft:white_banner": c.waves,
    "minecraft:glowstone_dust": rolls * c.witches,
    "minecraft:sugar": rolls * c.witches,
    "minecraft:spider_eye": rolls * c.witches,
    "minecraft:glass_bottle": rolls * c.witches,
    "minecraft:gunpowder": rolls * c.witches,
    "minecraft:stick": 2 * rolls * c.witches,
  };
}

/** Game ticks to fall `blocks` from rest (LivingEntity.travel: v = (v − 0.08) × 0.98 each tick) */
export function fallTicks(blocks: number): number {
  let v = 0;
  let fallen = 0;
  let t = 0;
  while (fallen < blocks) {
    v = (v - 0.08) * 0.98;
    fallen -= v;
    t++;
  }
  return t;
}

/** Fall damage (LivingEntity.calculateFallDamage): ⌈distance − 3⌉; passengers take the same (Entity.propagateFallToPassengers) */
export function fallDamage(blocks: number): number {
  return Math.ceil(blocks - 3);
}

export interface CycleModel {
  /** Clock pulse → bottle in the player's hand → drunk → Raid Omen */
  readonly omenAfterPulse: number;
  /** Spawn → death of one wave: waiting for the pusher, then the fall */
  readonly waveMean: number;
  readonly waveWorst: number;
  /** Raid Omen → last death of the raid */
  readonly lastDeathMean: number;
  readonly lastDeathWorst: number;
  /** The shortest clock period: the next Raid Omen may start only once the raid is a victory (+ 41 ticks) */
  readonly minPeriod: number;
}

/**
 * Cycle of one raid (assumptions in the brief): the bottle drops 4 ticks after the pulse, lands on the player's head
 * at once, the held right-click (every 4 ticks) starts drinking. Every wave spawns on the strip; the pusher takes
 * one period at most (a raider that landed on top of another, two). The fall takes `fallTicks(fall)`.
 */
export function raidCycle(waves: number, pushPeriod: number, fall: number): CycleModel {
  const r = RAID_RULES;
  const omenAfterPulse = 4 + 4 + r.drinkTicks + 1;
  const f = fallTicks(fall) + 2;
  const waveMean = pushPeriod / 2 + f;
  const waveWorst = 2 * pushPeriod + f;
  const lastDeath = (w: number) => r.raidOmenTicks + r.firstWaveTicks + (waves - 1) * (w + r.waveGapTicks) + w;
  const lastDeathWorst = lastDeath(waveWorst);
  return {
    omenAfterPulse,
    waveMean,
    waveWorst,
    lastDeathMean: lastDeath(waveMean),
    lastDeathWorst,
    minPeriod: lastDeathWorst + r.victoryTicks + 2,
  };
}

/** Clock period of a torch clock divided by `stages` copper bulbs: base × 2^stages */
export function omenClock(minPeriod: number, stages = 6): { base: number; period: number } {
  for (let base = 12; ; base += 4) {
    const actual = torchClockPeriod(base);
    if (actual * 2 ** stages >= minPeriod) return { base: actual, period: actual * 2 ** stages };
  }
}

/**
 * Raid.findRandomSpawnPos, one attempt: with i = ⌊cooldown / 20⌋ and f = 0.22·i − 0.24 (floats), the column is
 * centre + ⌊32·f·cos a⌋ + nextInt(3)·⌊f⌋ (x) and the same with sin (z). Returns the chance that an attempt at angle
 * `a` hits one of `cells` (x, z relative to the centre), over the 3 × 3 jitter choices.
 */
export function spawnAttemptChance(cells: ReadonlyArray<readonly [number, number]>, cooldown: number, a: number): number {
  const i = Math.floor(cooldown / 20);
  const f = Math.fround(Math.fround(0.22 * i) - 0.24);
  const r = Math.fround(32 * f);
  const step = Math.floor(f);
  const set = new Set(cells.map(([x, z]) => `${x},${z}`));
  let hits = 0;
  for (let jx = 0; jx < 3; jx++) {
    for (let jz = 0; jz < 3; jz++) {
      const x = Math.floor(Math.fround(Math.cos(a)) * r) + jx * step;
      const z = Math.floor(Math.fround(Math.sin(a)) * r) + jz * step;
      if (set.has(`${x},${z}`)) hits++;
    }
  }
  return hits / 9;
}

/**
 * Chance that the wave's spawn search misses `cells` in every call while the cooldown runs (Raid.tick: a call of 8
 * attempts every 5 ticks from 300 down to 5, angles a0 + k·π/8 with a random a0), i.e. the raid finds no spawn place
 * there; `firstHitCooldown`: the cooldown value of the first call that can hit them.
 */
export function spawnSearchMiss(cells: ReadonlyArray<readonly [number, number]>, steps = 720): { miss: number; firstHitCooldown?: number } {
  let miss = 1;
  let firstHitCooldown: number | undefined;
  for (let cooldown = 300; cooldown >= 5; cooldown -= 5) {
    let callMiss = 0;
    for (let s = 0; s < steps; s++) {
      const a0 = (2 * Math.PI * s) / steps;
      let m = 1;
      for (let k = 0; k < 8; k++) m *= 1 - spawnAttemptChance(cells, cooldown, a0 + (Math.PI * k) / 8);
      callMiss += m / steps;
    }
    if (callMiss < 1 - 1e-9 && firstHitCooldown === undefined) firstHitCooldown = cooldown;
    miss *= callMiss;
  }
  return firstHitCooldown === undefined ? { miss } : { miss, firstHitCooldown };
}

/** Full blocks a ravager cannot spawn on: glass and leaves (never), light 14 or more, magma and ice (other mobs only) */
const NO_RAVAGER_SPAWN = /glass|leaves|^minecraft:(ice|packed_ice|blue_ice|frosted_ice|magma_block|barrier|sea_lantern|glowstone|shroomlight|jack_o_lantern|beacon|lit_pumpkin)$|froglight/;

/**
 * Where raiders could spawn on this build (Raid.findRandomSpawnPos): the top block of each column, if a ravager can
 * stand on it (a sturdy top, not one of the exceptions above) and the cell above is within 96 blocks (Y) of the
 * centre at `centreY`. Returns the spawn cells (above the top block). Terrain around the build is not part of it.
 */
export function raidSpawnCells(r: ResolvedAssembly, centreY = 0): Vec3[] {
  const tops = new Map<string, { pos: Vec3; id: string; props: Readonly<Record<string, unknown>> }>();
  for (const b of r.blocks.values()) {
    const key = `${b.pos[0]},${b.pos[2]}`;
    const t = tops.get(key);
    if (!t || b.pos[1] > t.pos[1]) tops.set(key, { pos: b.pos, id: b.block.id, props: b.block.props ?? {} });
  }
  const cells: Vec3[] = [];
  for (const t of tops.values()) {
    const slab = /_slab$/.test(t.id) && (t.props.type === "top" || t.props.type === "double");
    const sturdy = slab || (blockFacts(t.id)?.fullCube ?? false);
    if (!sturdy || NO_RAVAGER_SPAWN.test(t.id)) continue;
    if (Math.abs(t.pos[1] + 1 - centreY) > RAID_RULES.spawnHeightLimit) continue;
    cells.push([t.pos[0], t.pos[1] + 1, t.pos[2]]);
  }
  return cells.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------------------------

/**
 * The strip floor: 94 above the centre. Its spawn cells are 95 above, and 96 (the limit) on top of the extended slime,
 * so the search finds a place in both states of the pusher.
 */
export const DECK_Y = 94;
/** Fall from the strip (feet at 95) onto the hopper floor (top at −10): 105 blocks, 102 damage */
export const FALL = 105;
export const KILL_Y = DECK_Y + 1 - FALL - 1;
/** The AFK player's feet: within 16 blocks (Y) of the bed, so always in the bed's section or the next (a village) */
export const PLAYER: Vec3 = [8, KILL_Y - 4, -2];

/**
 * The only place raiders can spawn, and the pusher. Origin: the strip's south cell, two blocks west of the centre
 * and 94 above it. The raid's spawn search reaches the 4 × 4 cells west and north of the centre (x, z offsets
 * −3…0) in the last second of a wave's cooldown and finds the strip with probability 1/3 per try, 32 tries.
 *
 * - Strip: obsidian, x = 0, z = −3…0. Immovable, so the slime does not drag it.
 * - Pusher: a sticky piston pushes a row of four slime blocks one block west over the strip, every `pushPeriod`
 *   game ticks. Raiders in the way are flung west at 1 block/tick, hit the glass wall two blocks west and fall.
 * - Roof: glass 3 above the slime and piston, so their tops are no spawn place; sea lanterns on the end caps keep
 *   monsters off the strip; a lightning rod takes the storms' bolts (a struck villager turns into a witch).
 */
export const SpawnDeck = component(
  {
    name: "SpawnDeck",
    description: "Obsidian strip where raiders spawn, a slime pusher that flings them into the drop, a glass catch wall.",
    status: "draft",
    params: { pushPeriod: 20, fall: FALL },
  },
  (c, { pushPeriod, fall }) => {
    const obsidian = () => B.of("minecraft:obsidian");
    const strip = [-3, -2, -1, 0].map((z) => c.block(obsidian()).at([0, 0, z]));
    // End caps keep raiders on the strip; obsidian, so the slime does not stick to them. The sea lanterns on top light
    // the strip (no monsters spawn there at night) and are no spawn place themselves (light 15).
    for (const z of [-4, 1]) {
      c.block(obsidian()).at([0, 1, z]);
      c.block(B.of("minecraft:sea_lantern")).at([0, 2, z]);
    }
    const slime = [-3, -2, -1, 0].map((z) => c.block(B.of("minecraft:slime_block")).at([1, 1, z]));
    const piston = c.block(B.piston(true).pushing("west")).at([2, 1, -1]);
    // The torch clock's output repeater points west into the piston
    const clock = c.add(TorchClock, { period: pushPeriod }).at([5, 1, -1]).rotated(2);
    c.input("push", piston, { kind: "signal", description: "the clock extends the piston for half its period" });
    c.connect(clock.port("out"), c.port("push"));
    for (const z of [-3, -2, -1, 0]) for (const x of [1, 2]) c.block(M.window).at([x, 4, z]);
    c.block(B.of("minecraft:lightning_rod", { facing: "up", powered: false, waterlogged: false })).at([2, 5, -2]);
    // Catch wall: a flung raider hits it within two ticks and falls straight
    for (let y = -1; y <= 2; y++) for (let z = -4; z <= 1; z++) c.block(M.window).at([-3, y, z]);

    // Spawn cells (pos and above: a ravager needs both) and the drop, two wide, down to the hopper floor
    const clear: Vec3[] = [];
    for (const z of [-3, -2, -1, 0]) for (let y = 2; y <= 3; y++) clear.push([0, y, z]);
    for (let y = 3; y >= -(fall - 1); y--) for (const x of [-2, -1]) for (let z = -4; z <= 1; z++) clear.push([x, y, z]);
    c.keepClear(...clear);
    c.essential([...strip, ...slime, piston], "the strip is the only spawn place; the slime flings what spawns there (docs/designs/raid-farm.md)");
    c.note(`Spawn strip: raiders appear here. Flip the lever on the clock to start the pusher (period ${torchClockPeriod(pushPeriod)} game ticks).`, [0, 0, -1]);
  },
);

/**
 * The hopper floor where raiders land and die: 2 × 6 hoppers (a ravager is 1.95 wide), glass rim one block high.
 * The east column passes west, the west column south; the last one passes down. Output `out`: below that hopper.
 */
export const KillFloor = component(
  { name: "KillFloor", description: "Hopper floor under the drop: raiders land here and die.", status: "draft", params: {} },
  (c) => {
    for (let z = 0; z <= 5; z++) {
      c.block(B.hopper().outputTo(z === 5 ? "down" : "south")).at([0, 0, z]);
      c.block(B.hopper().outputTo("west")).at([1, 0, z]);
      c.block(M.window).at([-1, 1, z]);
      c.block(M.window).at([2, 1, z]);
    }
    for (const x of [0, 1]) {
      c.block(M.window).at([x, 1, -1]);
      c.block(M.window).at([x, 1, 6]);
    }
    c.output("out", [0, -1, 5]);
  },
);

/** Items the sorter can never meet: the redstone filter's placeholders */
const FILLER = "minecraft:amethyst_shard";

/**
 * Splits the drops: totems and saddles (they do not stack) go south into shulker boxes, redstone down, the rest into
 * a cactus. Origin: the dropper D. Every signal path is laid by hand (the wire router found no room around D).
 *
 * - The input hopper I above D passes one item at a time: the block W north of I locks it while D holds anything.
 * - A comparator reads D (9 slots): one unstackable item gives 2, one to 40 of a stackable item 1. After two dust
 *   (levels s and s − 1) the block XA is powered only at 2: "unstackable" (A). The first dust feeds "anything" (B).
 * - A fires D (it puts the item into hopper S south of it) and locks the hopper N under D through the block NL.
 * - B toggles a copper bulb; the observer on it pulses; the pulse powers K, the torch on K goes out for two ticks and
 *   N, no longer locked, takes the item. B also locks I through W (4 ticks later, released 4 ticks later), so I
 *   refills D only after N is locked again.
 * - Under N a hopper line runs south over a redstone filter (stdlib ItemFilter) and ends in a dropper over a cactus.
 *
 * Ports: `in` (I), `unstackables` (south of S), `redstone` (below the filter), `clock` (the trash dropper).
 */
export const DropSorter = component(
  {
    name: "DropSorter",
    description: "Splits raid drops: unstackables south, redstone down, the rest to a cactus.",
    status: "draft",
    params: { perRaid: {} as Readonly<Record<string, number>>, raidsPerHour: 0 },
  },
  (c, { perRaid, raidsPerHour }) => {
    const support = () => c.materialBlock(M.support);
    const wire = (p: Vec3, sides: Record<string, string>, under = true) => {
      c.block(B.of("minecraft:redstone_wire", { north: "none", east: "none", south: "none", west: "none", power: 0, ...sides })).at(p);
      if (under) c.block(support()).at([p[0], p[1] - 1, p[2]]);
    };
    const repeater = (p: Vec3, towards: "north" | "east" | "south" | "west", delay: 1 | 2 = 1) => {
      c.block(B.repeater(delay).signalTowards(towards)).at(p);
      c.block(support()).at([p[0], p[1] - 1, p[2]]);
    };
    const input = c.block(B.hopper().outputTo("down")).at([0, 1, 0]);
    c.block(B.dropper().outputTo("south")).at([0, 0, 0]);
    const s = c.block(B.hopper().outputTo("south")).at([0, 0, 1]);
    c.block(B.hopper().outputTo("down")).at([0, -1, 0]);
    // Comparator north of D; NL under it is N's A-lock block
    c.block(B.comparator().signalTowards("north")).at([0, 0, -1]);
    c.block(support()).at([0, -1, -1]);
    wire([0, 0, -2], { north: "side", south: "side", east: "side", west: "side" });
    wire([0, 0, -3], { north: "side", south: "side" });
    c.block(support()).at([0, 0, -4]);
    // A taps on XA, B taps on the first dust
    repeater([-1, 0, -4], "west");
    repeater([1, 0, -4], "east");
    repeater([-1, 0, -2], "west", 2);
    repeater([1, 0, -2], "east", 2);
    // B east: bulb and observer; the pulse runs to K
    c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([2, 0, -2]);
    c.block(B.observer().watching("west")).at([3, 0, -2]);
    wire([4, 0, -2], { south: "side", north: "side" });
    wire([4, 0, -1], { north: "side", south: "side" });
    wire([4, 0, 0], { north: "side", west: "side" });
    wire([3, -1, 0], { east: "up", west: "side" });
    const k = c.block(support()).at([2, -1, 0]);
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "west", lit: true })).at([1, -1, 0]);
    // A west: fires D through the repeater west of it
    wire([-2, 0, -4], { east: "side", west: "side" });
    wire([-3, 0, -4], { east: "side", west: "side" });
    wire([-4, 0, -4], { east: "side", south: "side" });
    for (const z of [-3, -2, -1]) wire([-4, 0, z], { north: "side", south: "side" });
    wire([-4, 0, 0], { north: "side", east: "side" });
    wire([-3, 0, 0], { west: "side", east: "side" });
    wire([-2, 0, 0], { west: "side", east: "side" });
    repeater([-1, 0, 0], "east");
    // Cuts the up-connection between the fire line and the input lock
    c.block(support()).at([-2, 1, 0]);
    // B west: up onto W, which locks I
    wire([-2, 0, -2], { east: "side", south: "up" });
    wire([-2, 1, -1], { north: "side", east: "side" });
    wire([-1, 1, -1], { west: "side", east: "side" });
    c.block(support()).at([0, 1, -1]);
    // A east: down and into NL through a repeater
    wire([2, 0, -4], { west: "side", south: "side" });
    wire([2, 0, -3], { north: "side", south: "side" });
    wire([2, -1, -2], { north: "side", south: "side" });
    wire([2, -1, -1], { north: "side", west: "side" });
    c.block(B.repeater(1).signalTowards("west")).at([1, -1, -1]);
    c.block(support()).at([1, -2, -1]);
    // Above the torch and below it: air (a block above would be strongly powered and fire D)
    c.keepClear([1, 0, 0], [1, -2, 0]);
    c.essential([k], "the pulse block: the torch on it locks N except for two ticks per stackable item");

    // Stackables: a line south under N, over the redstone filter, into the trash
    for (let z = 0; z <= 5; z++) c.block(B.hopper().outputTo("south")).at([0, -2, z]);
    c.block(B.hopper().outputTo("down")).at([0, -2, 6]);
    const filter = c.add(ItemFilter, { item: "minecraft:redstone", junk: FILLER }).at([0, -3, 1]);
    // The filter pulls redstone from the line hopper above it
    c.output("line", [0, -3, 1], { item: "minecraft:redstone" });
    c.connect(c.port("line"), filter.port("in"));
    c.expose("redstone", filter.port("out"));
    const trash = c.block(B.dropper().outputTo("down")).at([0, -3, 6]);
    c.block(B.cactus()).at([0, -4, 6]);
    c.block(B.of("minecraft:sand")).at([0, -5, 6]);
    c.keepClear([1, -4, 6], [-1, -4, 6], [0, -4, 5], [0, -4, 7]);
    c.essential([trash], "drops what is neither unstackable nor redstone onto the cactus");

    c.input("in", input);
    c.input("clock", trash, { kind: "signal", description: "pulses fire the trash dropper" });
    c.output("unstackables", s.neighbor("south"));
    const unstackable = ["minecraft:totem_of_undying", "minecraft:saddle"];
    for (const [item, n] of Object.entries(perRaid)) {
      if (unstackable.includes(item)) c.produces("unstackables", item, n * raidsPerHour, "game-mechanic", "per raid × raids per hour (docs/designs/raid-farm.md)");
    }
    const redstone = perRaid["minecraft:redstone"] ?? 0;
    c.produces("line", "minecraft:redstone", redstone * raidsPerHour, "game-mechanic", "4–8 per witch");
    c.note(`Input lock, filter and trash: draft logic, to be tested on mc-tick before Fabric (docs/designs/raid-farm.md). The filter's placeholders are ${FILLER}.`);
  },
);

/**
 * The raid centre: one bed, claimed by one villager in a glass pen. Origin: the bed head (the bed's POI). The
 * villager must stay alive and keep the bed: if the centre is no village any more, a running raid is lost.
 */
export const VillageCore = component(
  { name: "VillageCore", description: "Bed and villager pen: the raid centre.", status: "draft", params: { bed: "minecraft:white_bed" } },
  (c, { bed }) => {
    c.block(B.of(bed, { facing: "west", part: "head", occupied: false })).at([0, 0, 0]);
    c.block(B.of(bed, { facing: "west", part: "foot", occupied: false })).at([1, 0, 0]);
    for (const [x, z] of [[0, -1], [1, -1], [0, 0], [1, 0]] as const) {
      c.block(x === 0 && z === -1 ? B.of("minecraft:sea_lantern") : c.materialBlock(M.floor)).at([x, -1, z]);
      c.block(M.window).at([x, 2, z]);
    }
    for (let y = 0; y <= 1; y++) {
      for (const z of [-1, 0]) {
        c.block(M.window).at([-1, y, z]);
        c.block(M.window).at([2, y, z]);
      }
      for (const x of [0, 1]) {
        c.block(M.window).at([x, y, -2]);
        c.block(M.window).at([x, y, 1]);
      }
    }
    c.keepClear([0, 0, -1], [0, 1, -1], [1, 0, -1], [1, 1, -1]);
    c.note("Bring one villager into this pen (not a nitwit's child: any adult or child claims the bed). It must claim the bed before the first bottle: the raid centre is the bed.", [0, 0, -1]);
  },
);

/**
 * The omen clock: a torch clock divided by `stages` waxed copper bulbs (each toggles on its input's rising edge). The
 * observer on the last bulb pulses on each toggle; a comparator on it is high for half the period.
 *
 * Ports: `half` (signal, observer pulse every period/2), `full` (comparator: high for half the period, one rising
 * edge per period). The clock's lever (saved off) is the farm's on/off switch.
 */
export const OmenClock = component(
  { name: "OmenClock", description: "Torch clock divided by copper bulbs: one or two pulses per raid.", status: "draft", params: { base: 64, stages: 6 } },
  (c, { base, stages }) => {
    const clock = c.add(TorchClock, { period: base }).at([0, 0, 0]);
    // The torch clock's output repeater points east into the first bulb at (3, 0, 0)
    c.input("tick", [3, 0, 0], { kind: "signal", description: "the torch clock toggles the first bulb on each rising edge" });
    c.connect(clock.port("out"), c.port("tick"));
    for (let i = 0; i < stages; i++) {
      c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([3 + 2 * i, 0, 0]);
      if (i < stages - 1) {
        c.block(B.comparator().signalTowards("east")).at([4 + 2 * i, 0, 0]);
        c.block(M.support).at([4 + 2 * i, -1, 0]);
      }
    }
    const last = 3 + 2 * (stages - 1);
    c.block(B.observer().watching("west")).at([last + 1, 0, 0]);
    c.block(B.comparator().signalTowards("south")).at([last, 0, 1]);
    c.block(M.support).at([last, -1, 1]);
    c.output("half", [last + 2, 0, 0], { kind: "signal", optional: true, description: `2-tick pulse every ${(torchClockPeriod(base) * 2 ** stages) / 2} game ticks` });
    c.output("full", [last, 0, 2], { kind: "signal", optional: true, description: `high for ${(torchClockPeriod(base) * 2 ** stages) / 2} of every ${torchClockPeriod(base) * 2 ** stages} game ticks` });
    c.note(`Period ${torchClockPeriod(base) * 2 ** stages} game ticks: the torch clock (${torchClockPeriod(base)}) halved ${stages} times. Build the bulbs unlit.`);
  },
);

/**
 * The AFK player who drinks: holds right-click with the selected hotbar slot empty and every other slot full, so a
 * bottle dropped on the head lands in that slot and the next held click (every 4 game ticks) drinks it. Origin: the
 * feet. Port `hand` (items in): the head cell.
 */
export const AfkDrinker = component(
  { name: "AfkDrinker", description: "AFK player holding right-click with one empty slot: drinks what lands on the head.", status: "draft", params: { item: "minecraft:ominous_bottle", perHour: 0 } },
  (c, { item, perHour }) => {
    c.block(M.accent).at([0, -1, 0]);
    c.keepClear([0, 0, 0], [0, 1, 0]);
    // Look at this glass: no block interaction, so the held click uses the item in hand
    c.block(M.window).at([1, 1, 0]);
    c.viewpoint([0, 0, 0], "player");
    c.input("hand", [0, 1, 0], { item, description: `${item} dropped onto the head goes into the empty selected slot` });
    c.consumes(item, perHour, "game-mechanic", "one per bottle dropped", { port: "hand" });
    c.note("Stand here, look at the glass in front of you and hold right-click. Selected hotbar slot empty, every other slot a full stack, offhand empty.", [0, 0, 0]);
  },
);

export interface RaidFarmOptions {
  /** 2: a second bottle half a period later raises a level I omen to II, so every raid has the bonus wave */
  readonly bottlesPerRaid: 1 | 2;
  /** Where the redstone goes: a second shulker loader, or a double chest (about 4 hours) */
  readonly redstone: "shulkers" | "chest";
  /** Share of bottles with amplifier 0 (omen I, no bonus wave); captains drop 0–4 evenly */
  readonly levelOneShare: number;
  /** Pusher period (game ticks) */
  readonly pushPeriod: number;
}

export const DEFAULT_RAID_FARM: RaidFarmOptions = { bottlesPerRaid: 2, redstone: "shulkers", levelOneShare: 0.2, pushPeriod: 20 };

/** Expected drops per raid and the clock for these options */
export function raidFarmModel(o: RaidFarmOptions = DEFAULT_RAID_FARM) {
  const full = raidDrops(hardRaid(true));
  const short = raidDrops(hardRaid(false));
  const q = o.bottlesPerRaid === 2 ? 0 : o.levelOneShare;
  const perRaid: Record<string, number> = {};
  for (const item of Object.keys(full)) perRaid[item] = (1 - q) * full[item]! + q * short[item]!;
  const cycle = raidCycle(8, o.pushPeriod, FALL);
  const clock = omenClock(cycle.minPeriod + 100);
  return { perRaid, cycle, clock, raidsPerHour: 72_000 / clock.period, bottlesPerHour: (o.bottlesPerRaid * 72_000) / clock.period };
}

/**
 * The farm. Spawn-proofing by construction: a build finds the top blocks raiders could spawn on besides the strip
 * (`raidSpawnCells`) and the next one puts a glass cap on each.
 */
export function raidFarm(options: Partial<RaidFarmOptions> = {}): Assembly {
  const o = { ...DEFAULT_RAID_FARM, ...options };
  const name = `raid-farm-${o.bottlesPerRaid}b-${o.redstone}`;
  // Caps change where the router lays wires, which can bare another top: repeat until nothing new appears
  let caps: Vec3[] = [];
  for (let round = 0; round < 4; round++) {
    const exposed = raidSpawnCells(assembly(name, (f) => buildRaidFarm(f, o, caps)).resolve()).filter((p) => !(p[0] === -2 && p[1] === DECK_Y + 1 && p[2] >= -3 && p[2] <= 0));
    if (!exposed.length) return assembly(name, (f) => buildRaidFarm(f, o, caps));
    caps = [...caps, ...exposed];
  }
  throw new Error(`${name}: spawn-proofing did not settle; tops a raider could spawn on remain.`);
}

function buildRaidFarm(f: Assembly, o: RaidFarmOptions, caps: readonly Vec3[]): void {
  const model = raidFarmModel(o);
  {
    f.add(VillageCore).at([0, 0, 0]);
    f.add(SpawnDeck, { pushPeriod: o.pushPeriod }).at([-2, DECK_Y, 0]);
    const floor = f.add(KillFloor).at([-4, KILL_Y, -4]);
    const sorter = f.add(DropSorter, { perRaid: model.perRaid, raidsPerHour: model.raidsPerHour }).at([-4, KILL_Y - 2, 1]);
    f.connect(floor.port("out"), sorter.port("in"));

    // Totems and saddles: 27 to a box. DonutSMP's /sell leaves the empty box, so boxes are reused.
    const BOX = 27;
    const unstackables = f.add(ShulkerLoader, { boxesReused: true }).at([2, KILL_Y - 4, 4]);
    f.route(sorter.port("unstackables"), unstackables.port("in"));
    const unstackablePerHour = (model.perRaid["minecraft:totem_of_undying"]! + model.perRaid["minecraft:saddle"]!) * model.raidsPerHour;
    f.add(SupplyChest, { item: "minecraft:shulker_box", perHour: unstackablePerHour / BOX, double: true }).attach("out", unstackables.port("boxes"));
    f.add(DoubleChest, { stackSize: BOX }).attach("in", unstackables.port("out"));

    if (o.redstone === "shulkers") {
      const red = f.add(ShulkerLoader, { boxesReused: true }).at([-6, KILL_Y - 9, 6]);
      f.route(sorter.port("redstone"), red.port("in"));
      const redPerHour = model.perRaid["minecraft:redstone"]! * model.raidsPerHour;
      f.add(SupplyChest, { item: "minecraft:shulker_box", perHour: redPerHour / (27 * 64) }).attach("out", red.port("boxes"));
      f.add(DoubleChest, { stackSize: 27 * 64 }).attach("in", red.port("out"));
    } else {
      f.route(sorter.port("redstone"), f.add(DoubleChest).at([-4, KILL_Y - 9, 3]).port("in"));
    }

    // The trash dropper: a comparator clock, always on
    const trashClock = f.add(ComparatorClock, { delay: 2 }).at([4, KILL_Y - 5, -3]);
    f.wire(trashClock.port("out"), sorter.port("clock"), { id: "TrashWire" });

    // The AFK player: holds right-click with an empty selected slot; the bottle dropper is above the head
    const player = PLAYER;
    const drinker = f.add(AfkDrinker, { perHour: model.bottlesPerHour }).at(player);
    const feeder = f.add(PulseFeeder, { item: "minecraft:ominous_bottle" }).at([player[0], player[1] + 2, player[2]]);
    f.connect(feeder.port("out"), drinker.port("hand"));
    const clock = f.add(OmenClock, { base: model.clock.base }).at([player[0] - 14, player[1] + 2, player[2] - 3]);
    f.wire(clock.port(o.bottlesPerRaid === 2 ? "half" : "full"), feeder.port("fire"), { id: "BottleWire" });

    f.note("Step 1 – Site: the bed must be at least 98 blocks above every block within 105 blocks horizontally (the deck then sits 94 above it), or the farm stands over ocean at least 105 blocks from land. Anything raiders could spawn on within that range spoils the waves.");
    f.note("Step 2 – Build with Litematica. Fill the filter hoppers and reference droppers as their notes say. Bring one villager into the pen; wait until it has claimed the bed (green particles).");
    f.note("Step 3 – Inventory: every slot a FULL stack of anything except the selected hotbar slot, which stays empty; nothing in the offhand. The bottle lands in the only empty slot and the held right-click drinks it.");
    f.note(`Step 4 – Fill the bottle chest above the player with ominous bottles (${model.bottlesPerHour.toFixed(1)} an hour), flip the deck clock's lever (pusher) and then this clock's lever. Stand in the marked cell, look at the glass in front of you (not the chest, not the bed) and hold right-click.`);
    f.note(`Step 5 – Every few hours: take the full boxes of totems and saddles out of the double chest (totems to /orders, saddles to /sell), refill empty shulker boxes and bottles.`);
    for (const [item, n] of Object.entries(model.perRaid)) {
      if (["minecraft:totem_of_undying", "minecraft:saddle", "minecraft:redstone"].includes(item)) {
        f.delivers(item, n * model.raidsPerHour, "game-mechanic", `${n.toFixed(2)} per raid × ${model.raidsPerHour.toFixed(2)} raids/h (clock ${model.clock.period} game ticks); Hard, ${o.bottlesPerRaid} bottle(s) per raid`);
      }
    }
    f.needs("minecraft:ominous_bottle", model.bottlesPerHour, "game-mechanic", `${o.bottlesPerRaid} per raid`);
    // Spawn-proofing: glass on every other top a ravager could stand on
    for (const p of caps) f.block(M.window).at(p);
    if (caps.length) f.note(`${caps.length} glass caps keep raiders from spawning on the machinery; keep them.`);
  }
}

/** Candidates (docs/designs/raid-farm.md) */
export const raidFarmTwoBottles = raidFarm({ bottlesPerRaid: 2 });
export const raidFarmOneBottle = raidFarm({ bottlesPerRaid: 1 });
export const raidFarmRedstoneChest = raidFarm({ bottlesPerRaid: 2, redstone: "chest" });

export default raidFarmTwoBottles;
