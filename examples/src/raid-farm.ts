/**
 * AFK raid farm for one player who holds right-click (docs/designs/raid-farm.md). Java 26.3, Hard difficulty.
 *
 * The raid centre is the claimed bed of one villager. Raiders can spawn on one thing only: a strip of four obsidian
 * blocks 94 blocks above the bed, two blocks west of it. A slime pusher flings them off the strip; they fall 105
 * blocks onto a hopper floor and die (a ravager has 100 health). A clock drops an ominous bottle onto the player
 * once per raid, or twice (the second one tops a level I omen up to the bonus wave). The drops are split: totems
 * and saddles (they do not stack) go into shulker boxes, redstone into a second loader, the rest into lava.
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
  /** The shortest clock period: the next Raid Omen may have to wait until the old raid is removed (+ 642 ticks) */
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
    // A Bad Omen turns into Raid Omen only if the raid at the player's place is below omen level 5
    // (BadOmenMobEffect), and a raid stays 40 + 600 ticks after its last death. A raid that the second bottle took to
    // level 5 therefore holds back the next one until it is removed (Fabric: 4,272–4,360 ticks from start to start
    // with a 4,096 clock; each such raid pushed the next later). The clock must be at least that long on average;
    // a slow raid then only delays the next once.
    minPeriod: lastDeath(waveMean) + r.victoryTicks + r.celebrationTicks + 2,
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

/**
 * The cells above hoppers outside the kill floor that nothing covers up to the sky. A hopper picks up items that
 * land on it: on Fabric, drops and raiders that drifted over the kill floor's rim fell onto the open hoppers of the
 * totem route, and ominous banners reached the totem boxes that way (a box with a banner never reads full, so the
 * loader stopped). Each gets a glass cover.
 */
export function openHoppers(r: ResolvedAssembly): Vec3[] {
  const taken = new Set([...r.blocks.values()].map((b) => b.pos.join(",")));
  const top = Math.max(...[...r.blocks.values()].map((b) => b.pos[1]));
  const cells: Vec3[] = [];
  for (const b of r.blocks.values()) {
    if (b.block.id !== "minecraft:hopper" || b.instanceId.startsWith("KillFloor")) continue;
    const [x, y, z] = b.pos;
    let open = true;
    for (let yy = y + 1; yy <= top && open; yy++) if (taken.has(`${x},${yy},${z}`)) open = false;
    if (open) cells.push([x, y + 1, z]);
  }
  return cells.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------------------------

/**
 * The strip floor: 94 above the centre; its spawn cells are 95 above. The slime moves at body height (y + 2); while
 * it is extended over the strip, its top (97 above) is beyond the search's 96: no raider spawns on it (on Fabric,
 * ravagers that did came to rest on the slime row, out of the push's reach).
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
 * - Roof: top slabs over the slime and the piston, 1.5 blocks above the slime, so no raider can stand on it; sea
 *   lanterns on the three-high end caps keep monsters off the strip; a lightning rod takes the storms' bolts (a
 *   struck villager turns into a witch).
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
    // The slime row moves at body height (y 2), over an obsidian floor (y 1) that leaves no room to stand: it hits
    // every raider on the strip, a ravager's overhang included. (One block lower, ravagers came to rest on top of the
    // slime, which a sideways push does not carry: Fabric, docs/experiments/raid-farm.md.)
    const slime = [-3, -2, -1, 0].map((z) => c.block(B.of("minecraft:slime_block")).at([1, 2, z]));
    for (const z of [-3, -2, -1, 0]) c.block(obsidian()).at([1, 1, z]);
    const piston = c.block(B.piston(true).pushing("west")).at([2, 2, -1]);
    // The strip is closed on every side but the drop: a ravager (1.95 wide) overlaps the slime row's column, the game
    // ignores blocks a mob already overlaps, and on Fabric one walked through the pusher onto the clock until the
    // raid dropped it – which stopped the raid. Behind the slime row an obsidian wall (immovable: the slime does not
    // drag it) that a ravager on the strip never overlaps; caps four high across both ends; sea lanterns light the strip.
    for (const z of [-4, 1]) {
      for (const x of [0, 1, 2]) {
        c.block(obsidian()).at([x, 1, z]);
        c.block(obsidian()).at([x, 2, z]);
        c.block(M.window).at([x, 3, z]);
      }
      c.block(B.of("minecraft:sea_lantern")).at([0, 4, z]);
      c.block(M.window).at([1, 4, z]);
      c.block(M.window).at([2, 4, z]);
    }
    for (const z of [-3, -2, 0]) {
      c.block(obsidian()).at([2, 1, z]);
      c.block(obsidian()).at([2, 2, z]);
      c.block(M.window).at([2, 3, z]);
    }
    c.block(M.window).at([2, 3, -1]);
    // One short push per clock period: the torch clock toggles a bulb, a comparator reads it, an observer on the
    // comparator pulses, a repeater stretches the pulse to 4 ticks (a sticky piston drops its block on shorter
    // pulses). While extended, the slime covers the strip and its top (97 above the centre) is no spawn place, so the
    // push must be short: it hides the strip from at most one of the spawn search's four calls.
    const clock = c.add(TorchClock, { period: pushPeriod }).at([9, 2, -1]).rotated(2);
    const bulb = c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([6, 2, -1]);
    c.block(B.comparator().signalTowards("west")).at([5, 2, -1]);
    c.block(M.support).at([5, 1, -1]);
    c.block(B.observer().watching("east")).at([4, 2, -1]);
    c.block(B.repeater(2).signalTowards("west")).at([3, 2, -1]);
    c.block(M.support).at([3, 1, -1]);
    c.input("tick", bulb, { kind: "signal", description: "the clock toggles the bulb" });
    c.connect(clock.port("out"), c.port("tick"));
    void piston;
    // Top slabs 1.5 above the slime: no raider fits on the slime row. Their tops are 98 above the centre: no spawn place.
    for (const z of [-3, -2, -1, 0]) for (const x of [1, 2]) c.block(B.of("minecraft:smooth_stone_slab", { type: "top", waterlogged: false })).at([x, 4, z]);
    c.block(B.of("minecraft:lightning_rod", { facing: "up", powered: false, waterlogged: false })).at([2, 5, -2]);
    // Catch box: a flung raider hits the west wall within two ticks and falls straight. It reaches 6 above the strip
    // and has side walls: riders sit 2.2 above their ravager and flew over a 4-high wall (Fabric). The side walls run
    // on over the strip and the slime row as a second layer behind the caps: a ravager on an end cell overlaps the cap
    // and walked through it, fell beside the drop and survived on the villager's pen (Fabric).
    for (let y = 0; y <= 6; y++) {
      for (let z = -4; z <= 1; z++) c.block(M.window).at([-3, y, z]);
      for (const x of [-3, -2, -1, 0, 1, 2]) {
        c.block(M.window).at([x, y, -5]);
        c.block(M.window).at([x, y, 2]);
      }
    }

    // Spawn cells and the drop, two wide, down to the hopper floor
    const clear: Vec3[] = [];
    for (const z of [-3, -2, -1, 0]) for (let y = 1; y <= 4; y++) if (y !== 2) clear.push([0, y, z]);
    for (let y = 4; y >= -(fall - 1); y--) for (const x of [-2, -1, 0]) for (let z = -4; z <= 1; z++) if (y < 0 || x < 0) clear.push([x, y, z]);
    c.keepClear(...clear);
    c.essential([...strip, ...slime, piston], "the strip is the only spawn place; the slime flings what spawns there (docs/designs/raid-farm.md)");
    c.note(`Spawn strip: raiders appear here. Flip the lever on the clock to start the pusher (period ${torchClockPeriod(pushPeriod)} game ticks).`, [0, 0, -1]);
  },
);

/**
 * The hopper floor where raiders land and die: 5 × 7 hoppers with a glass rim four blocks high. It reaches a block
 * beyond every fall path on all sides (raiders that bump each other in the fall drift north): raiders that fell partly over a rim died on top of it and their drops stayed
 * there (Fabric). The east columns pass west, the west column south; the last one passes down. Output `out`: below
 * that hopper.
 */
export const KillFloor = component(
  { name: "KillFloor", description: "Hopper floor under the drop: raiders land here and die.", status: "draft", params: { width: 5, length: 7 } },
  (c, { width, length }) => {
    const last = length - 1;
    // Four high: riders die about two blocks above the floor, and their drops flew over a lower rim (Fabric).
    // The rim's top layer is magma: a ravager that drifts onto the rim falls 4 blocks less (98 damage of its 100)
    // and would stand there for good, and one stuck raider ends the raid. On magma it dies within a second. Magma
    // is no spawn place for a ravager.
    const rim = 4;
    const rimBlock = (y: number) => (y === rim ? B.of("minecraft:magma_block") : M.window);
    for (let z = 0; z <= last; z++) {
      c.block(B.hopper().outputTo(z === last ? "down" : "south")).at([0, 0, z]);
      for (let x = 1; x < width; x++) c.block(B.hopper().outputTo("west")).at([x, 0, z]);
      for (let y = 1; y <= rim; y++) {
        c.block(rimBlock(y)).at([-1, y, z]);
        c.block(rimBlock(y)).at([width, y, z]);
      }
    }
    for (let x = 0; x < width; x++) {
      for (let y = 1; y <= rim; y++) {
        c.block(rimBlock(y)).at([x, y, -1]);
        c.block(rimBlock(y)).at([x, y, length]);
      }
    }
    c.output("out", [0, -1, last]);
  },
);

/** Items the sorter can never meet: the redstone filter's placeholders */
const FILLER = "minecraft:amethyst_shard";

/**
 * Splits the drops: totems and saddles (they do not stack) go south into shulker boxes, redstone down, the rest into
 * lava. Origin: the dropper D. Every signal path is laid by hand.
 *
 * A clock (period 24, high for 12) runs the sorter in steps, one item per period:
 * - Rising edge: a copper bulb toggles; an observer on it opens the input hopper H2 beside D for 4 ticks (a torch
 *   locks it otherwise), and one item goes into D.
 * - A comparator reads D (9 slots): one unstackable item gives 2, one to 40 of a stackable item 1. After two dust
 *   (levels s and s − 1) the block XA is powered only at 2: "unstackable". That signal reaches dust on top of D and
 *   fires it: the item goes into hopper S south of it, about 8 ticks after it arrived.
 * - A second observer on the bulb, delayed and stretched to 8 ticks, opens N under D (a torch locks it otherwise).
 *   N takes what is still in D – only a stackable item can be: "unstackable" locks N's window repeater, so N never
 *   takes a totem, even when the totem path is full. The same window pulse blanks the fire line once (a
 *   subtracting comparator), so D fires again each period until the totem leaves. And "unstackable" locks H2's
 *   window (after a delay), so D never holds a second item while a totem waits in it.
 * - Under N a hopper line runs south over a redstone filter (stdlib ItemFilter) and ends in a dropper over lava.
 *
 * Earlier versions gated the input by D's own signal, or fed D from a dropper; on Fabric a second item reached D
 * (docs/experiments/raid-farm.md).
 *
 * Ports: `in` (the hopper above H2), `unstackables` (south of S), `redstone` (below the filter), `clock` (the trash
 * dropper). Throughput: one item per 24 game ticks, 3,000/h (the farm averages about 2,100 drops/h).
 */
export const DropSorter = component(
  {
    name: "DropSorter",
    description: "Splits raid drops, one per 24 ticks: unstackables south, redstone down, the rest into lava.",
    status: "game-tested",
    params: { perRaid: {} as Readonly<Record<string, number>>, raidsPerHour: 0, trash: "lava" as "lava" | "chest" },
  },
  (c, { perRaid, raidsPerHour, trash: sink }) => {
    const support = () => c.materialBlock(M.support);
    const wire = (p: Vec3, sides: Record<string, string>, under = true) => {
      c.block(B.of("minecraft:redstone_wire", { north: "none", east: "none", south: "none", west: "none", power: 0, ...sides })).at(p);
      if (under) c.block(support()).at([p[0], p[1] - 1, p[2]]);
    };
    const repeater = (p: Vec3, towards: "north" | "east" | "south" | "west", delay: 1 | 2 | 3 | 4 = 1) => {
      c.block(B.repeater(delay).signalTowards(towards)).at(p);
      c.block(support()).at([p[0], p[1] - 1, p[2]]);
    };
    // Input from the side: hopper Hin → hopper H2 → D. (Nothing may sit on D: a dropper also fires when the cell
    // above it is powered, and a locked hopper there is powered.) H2 is locked by the torch T_H except for a 4-tick
    // window per period, so it passes one item (a hopper waits 8 ticks after each push).
    const input = c.block(B.hopper().outputTo("down")).at([-1, 1, 0]);
    c.block(B.hopper().outputTo("east")).at([-1, 0, 0]);
    c.block(B.dropper().outputTo("south")).at([0, 0, 0]);
    const s = c.block(B.hopper().outputTo("south")).at([0, 0, 1]);
    c.block(B.hopper().outputTo("down")).at([0, -1, 0]);
    // Comparator north of D, two dust, XA
    c.block(B.comparator().signalTowards("north")).at([0, 0, -1]);
    c.block(support()).at([0, -1, -1]);
    wire([0, 0, -2], { north: "side", south: "side" });
    wire([0, 0, -3], { north: "side", south: "side" });
    c.block(support()).at([0, 0, -4]);
    // "Unstackable": a repeater reads XA; dust up and round to D's top, where it powers D
    repeater([1, 0, -4], "east");
    wire([2, 0, -4], { west: "side", south: "up" });
    for (const z of [-3, -2, -1]) wire([2, 1, z], { north: "side", south: "side" });
    wire([2, 1, 0], { north: "side", south: "side", east: "side" });
    wire([2, 1, 1], { north: "side", west: "side" });
    // A subtracting comparator in the line: N's window pulse (side input from the z = 4 line) blanks it, so D gets a
    // new rising edge each period and fires again while it still holds an unstackable item (its first shot failed
    // because the totem path was full). Without this, a full totem path left the item in D for good.
    c.block(B.comparator("subtract").signalTowards("west")).at([1, 1, 1]);
    c.block(support()).at([1, 0, 1]);
    wire([1, 1, 3], { south: "side", north: "side" });
    repeater([1, 1, 2], "north");
    wire([0, 1, 1], { east: "side", north: "side" }, false);
    wire([0, 1, 0], { south: "side", north: "side" }, false);
    // "Unstackable" also locks N's window repeater R_N from the side: N never takes from D while D holds a totem or
    // a saddle, even when the totem path is full (it took them into the lava on Fabric). Branch east off the line,
    // down two steps, into a repeater that points into R_N's side.
    wire([3, 1, 0], { west: "side", east: "side" });
    wire([4, 0, 0], { west: "up", south: "side" });
    wire([4, -1, 1], { north: "up", west: "side" });
    repeater([3, -1, 1], "west");
    c.keepClear([4, 1, 0], [4, 0, 1]);
    // "Unstackable" also locks H2's window repeater (delayed, so the lock never catches the window open): while D
    // holds a totem it gets no second item. A second item in D is what sends a random slot south when D fires.
    repeater([-1, 0, -4], "west", 3);
    wire([-2, 0, -4], { east: "side", west: "side" });
    wire([-3, 0, -4], { east: "side", west: "side" });
    wire([-4, 0, -4], { east: "side", south: "side" });
    wire([-4, 0, -3], { north: "side", south: "up" });
    wire([-4, 1, -2], { north: "side", south: "side" });
    repeater([-4, 1, -1], "south");
    c.keepClear([-4, 1, -3]);
    // N is locked by the torch T_N (east of N, on block P_N) except in its window
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "west", lit: true })).at([1, -1, 0]);
    const pN = c.block(support()).at([2, -1, 0]);
    // H2's lock torch T_H (west of H2, on block P_H); dust on P_H opens the window
    // A wall torch's facing points away from its block: facing east, it hangs on P_H west of it
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true })).at([-2, 0, 0]);
    c.block(support()).at([-3, 0, 0]);
    // The clock powers block X; the bulb on X toggles on each rising edge. Observers watch a comparator that reads
    // the bulb, not the bulb: the bulb's `powered` state changes on both edges, and an observer on it pulses twice.
    const clock = c.add(TorchClock, { period: 24 }).at([-9, 0, 1]);
    c.block(support()).at([-6, 0, 1]);
    c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([-6, 1, 1]);
    // H2's window: comparator north of the bulb, observer, repeater (stretches the 2-tick pulse to 4: a torch misses
    // 2-tick pulses), dust onto P_H
    c.block(B.comparator().signalTowards("north")).at([-6, 1, 0]);
    c.block(support()).at([-6, 0, 0]);
    c.block(B.observer().watching("west")).at([-5, 1, 0]);
    repeater([-4, 1, 0], "east", 2);
    wire([-3, 1, 0], { west: "side", east: "side" }, false);
    // N's window, later: comparator south of the bulb, observer, repeater (8-tick pulse), a line to a second delay-4
    // repeater that powers P_N
    c.block(B.comparator().signalTowards("south")).at([-6, 1, 2]);
    c.block(support()).at([-6, 0, 2]);
    c.block(B.observer().watching("west")).at([-5, 1, 2]);
    repeater([-4, 1, 2], "east", 4);
    wire([-3, 1, 2], { west: "side", south: "side" });
    wire([-3, 1, 3], { north: "side", south: "side" });
    const keep: Vec3[] = [[1, 0, 0], [1, -2, 0], [0, 1, -1], [-1, 1, -1], [-1, 1, 1], [-2, 1, 0], [-2, -1, 0], [-1, -1, 0], [1, -1, -1], [1, -1, 1]];
    c.keepClear(...keep);
    // East along z = 4, down two steps, into a second delay-4 repeater that powers P_N
    wire([-3, 1, 4], { north: "side", east: "side" });
    for (let x = -2; x <= 2; x++) wire([x, 1, 4], x === 1 ? { east: "side", west: "side", north: "side" } : { east: "side", west: "side" });
    wire([3, 1, 4], { west: "side", north: "side" });
    wire([3, 0, 3], { south: "up", north: "side" });
    wire([3, -1, 2], { south: "up", west: "side" });
    wire([2, -1, 2], { east: "side", north: "side" });
    repeater([2, -1, 1], "north", 4);
    c.keepClear([3, 1, 3], [3, 0, 2]);
    void pN;
    c.input("tick", [-6, 0, 1], { kind: "signal", description: "the sorter's clock" });
    c.connect(clock.port("out"), c.port("tick"));

    // Stackables: a line south under N, over the redstone filter, into the trash
    for (let z = 0; z <= 5; z++) c.block(B.hopper().outputTo("south")).at([0, -2, z]);
    c.block(B.hopper().outputTo("down")).at([0, -2, 6]);
    const filter = c.add(ItemFilter, { item: "minecraft:redstone", junk: FILLER }).at([0, -3, 1]);
    // The filter pulls redstone from the line hopper above it
    c.output("line", [0, -3, 1], { item: "minecraft:redstone" });
    c.connect(c.port("line"), filter.port("in"));
    c.expose("redstone", filter.port("out"));
    const trash = c.block(B.dropper().outputTo("down")).at([0, -3, 6]);
    if (sink === "lava") {
      // A lava source in a closed cell burns what the dropper throws in. A cactus let about half the items bounce
      // off onto the floor (Fabric, docs/experiments/raid-farm.md).
      c.block(B.of("minecraft:lava", { level: 0 })).at([0, -4, 6]);
      for (const p of [[1, -4, 6], [-1, -4, 6], [0, -4, 5], [0, -4, 7], [0, -5, 6]] as const) c.block(M.wall).at(p);
    } else {
      // Test benches: a chest instead of the lava counts what would be destroyed
      c.block(B.chest()).at([0, -4, 6]);
    }
    c.essential([trash], "drops what is neither unstackable nor redstone into the lava");

    c.input("in", input);
    c.input("clock", trash, { kind: "signal", description: "pulses fire the trash dropper" });
    c.output("unstackables", s.neighbor("south"));
    void input;
    const unstackable = ["minecraft:totem_of_undying", "minecraft:saddle"];
    for (const [item, n] of Object.entries(perRaid)) {
      if (unstackable.includes(item)) c.produces("unstackables", item, n * raidsPerHour, "game-mechanic", "per raid × raids per hour (docs/designs/raid-farm.md)");
    }
    const redstone = perRaid["minecraft:redstone"] ?? 0;
    c.produces("line", "minecraft:redstone", redstone * raidsPerHour, "game-mechanic", "4–8 per witch");
    c.note(`Hand-laid logic, tested on Fabric (docs/experiments/raid-farm.md): change no block of it. The filter's placeholders are ${FILLER}.`);
  },
);

/**
 * The raid centre: one bed, claimed by one villager in a glass pen. Origin: the bed head (the bed's POI). The
 * villager must stay alive and keep the bed: if the centre is no village any more, a running raid is lost.
 */
export const VillageCore = component(
  { name: "VillageCore", description: "Bed and villager pen: the raid centre.", status: "game-tested", params: { bed: "minecraft:white_bed" } },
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
    // Magma on every top of the pen: on Fabric, ravagers that drifted east in the fall landed on the pen (93 blocks:
    // 90 damage of 100) and stood there for good, which ended the raid. On magma they die within seconds.
    for (const [x, z] of [[0, -1], [1, -1], [0, 0], [1, 0]] as const) c.block(B.of("minecraft:magma_block")).at([x, 3, z]);
    for (const [x, z] of [[-1, -1], [-1, 0], [2, -1], [2, 0], [0, -2], [1, -2], [0, 1], [1, 1]] as const) c.block(B.of("minecraft:magma_block")).at([x, 2, z]);
    c.keepClear([0, 0, -1], [0, 1, -1], [1, 0, -1], [1, 1, -1]);
    c.note("Bring one villager into this pen (not a nitwit's child: any adult or child claims the bed). It must claim the bed before the first bottle: the raid centre is the bed.", [0, 0, -1]);
  },
);

/**
 * The omen clock: a torch clock divided by `stages` waxed copper bulbs (each toggles on its input's rising edge). A
 * comparator reads the last bulb (high for half the period); an observer on that comparator pulses on each toggle.
 *
 * Ports: `half` (signal, observer pulse every period/2), `full` (comparator: high for half the period, one rising
 * edge per period). The clock's lever (saved off) is the farm's on/off switch.
 */
export const OmenClock = component(
  { name: "OmenClock", description: "Torch clock divided by copper bulbs: one or two pulses per raid.", status: "game-tested", params: { base: 64, stages: 6 } },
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
    // A comparator reads the last bulb; the observer watches the comparator, which changes only when the bulb toggles
    // (an observer on the bulb itself would also pulse on each change of its input: docs/experiments/raid-farm.md)
    c.block(B.comparator().signalTowards("south")).at([last, 0, 1]);
    c.block(M.support).at([last, -1, 1]);
    c.block(B.observer().watching("west")).at([last + 1, 0, 1]);
    c.output("half", [last + 2, 0, 1], { kind: "signal", optional: true, description: `2-tick pulse every ${(torchClockPeriod(base) * 2 ** stages) / 2} game ticks` });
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
  { name: "AfkDrinker", description: "AFK player holding right-click with one empty slot: drinks what lands on the head.", status: "game-tested", params: { item: "minecraft:ominous_bottle", perHour: 0 } },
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
    const r = assembly(name, (f) => buildRaidFarm(f, o, caps)).resolve();
    const exposed = [
      ...raidSpawnCells(r).filter((p) => !(p[0] === -2 && p[1] === DECK_Y + 1 && p[2] >= -3 && p[2] <= 0)),
      ...openHoppers(r),
    ];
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
    const floor = f.add(KillFloor).at([-5, KILL_Y, -5]);
    const sorter = f.add(DropSorter, { perRaid: model.perRaid, raidsPerHour: model.raidsPerHour }).at([-4, KILL_Y - 2, 1]);
    f.connect(floor.port("out"), sorter.port("in"));

    // Totems and saddles: 27 to a box. DonutSMP's /sell leaves the empty box, so boxes are reused.
    const BOX = 27;
    const unstackables = f.add(ShulkerLoader, { boxesReused: true }).at([2, KILL_Y - 4, 4]);
    f.route(sorter.port("unstackables"), unstackables.port("in"));
    const unstackablePerHour = (model.perRaid["minecraft:totem_of_undying"]! + model.perRaid["minecraft:saddle"]!) * model.raidsPerHour;
    f.add(SupplyChest, { item: "minecraft:shulker_box", perHour: unstackablePerHour / BOX, double: true }).attach("out", unstackables.port("boxes"));
    f.add(DoubleChest, { stackSize: BOX, item: "minecraft:totem_of_undying" }).attach("in", unstackables.port("out"));

    if (o.redstone === "shulkers") {
      const red = f.add(ShulkerLoader, { boxesReused: true }).at([-6, KILL_Y - 9, 6]);
      f.route(sorter.port("redstone"), red.port("in"));
      const redPerHour = model.perRaid["minecraft:redstone"]! * model.raidsPerHour;
      f.add(SupplyChest, { item: "minecraft:shulker_box", perHour: redPerHour / (27 * 64) }).attach("out", red.port("boxes"));
      f.add(DoubleChest, { stackSize: 27 * 64, item: "minecraft:redstone" }).attach("in", red.port("out"));
    } else {
      f.route(sorter.port("redstone"), f.add(DoubleChest, { item: "minecraft:redstone" }).at([-4, KILL_Y - 9, 3]).port("in"));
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
    f.note(`Step 4 – Fill the bottle chest above the player with ominous bottles (${model.bottlesPerHour.toFixed(1)} an hour), flip the deck clock's lever (pusher), the sorter clock's lever, the trash clock's lever and then this clock's lever. Stand in the marked cell, look at the glass in front of you (not the chest, not the bed) and hold right-click.`);
    f.note(`Step 5 – Every few hours: take the full boxes of totems and saddles out of the double chest (totems to /orders, saddles to /sell), refill empty shulker boxes and bottles. Never let the empty boxes run out: when the totem loader stops, the sorter cannot pass totems on and sends them into the lava (Fabric, docs/experiments/raid-farm.md).`);
    for (const [item, n] of Object.entries(model.perRaid)) {
      if (["minecraft:totem_of_undying", "minecraft:saddle", "minecraft:redstone"].includes(item)) {
        f.delivers(item, n * model.raidsPerHour, "game-mechanic", `${n.toFixed(2)} per raid × ${model.raidsPerHour.toFixed(2)} raids/h (clock ${model.clock.period} game ticks); Hard, ${o.bottlesPerRaid} bottle(s) per raid`);
      }
    }
    f.needs("minecraft:ominous_bottle", model.bottlesPerHour, "game-mechanic", `${o.bottlesPerRaid} per raid`);
    // Spawn-proofing: glass on every other top a ravager could stand on
    for (const p of caps) f.block(M.window).at(p);
    if (caps.length) f.note(`${caps.length} glass caps keep raiders from spawning on the machinery and stray drops out of the hoppers; keep them.`);
  }
}

/** Candidates (docs/designs/raid-farm.md) */
export const raidFarmTwoBottles = raidFarm({ bottlesPerRaid: 2 });
export const raidFarmOneBottle = raidFarm({ bottlesPerRaid: 1 });
export const raidFarmRedstoneChest = raidFarm({ bottlesPerRaid: 2, redstone: "chest" });

export default raidFarmTwoBottles;
