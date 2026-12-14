/** Java 26.3 Raid and LivingEntity rules. See docs/designs/raid-farm.md. */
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

/**
 * Raid.findRandomSpawnPos, one attempt: with i = ⌊cooldown / 20⌋ and f = 0.22·i − 0.24 (floats), the column is
 * centre + ⌊32·f·cos a⌋ + nextInt(3)·⌊f⌋ (x) and the same with sin (z). Returns the chance that an attempt at angle
 * `a` hits one of `cells` (x, z relative to the centre), over the 3 × 3 jitter choices.
 */
export function spawnAttemptChance(cells: ReadonlyArray<readonly [number, number]>, cooldown: number, a: number): number {
  return chance(new Set(cells.map(([x, z]) => `${x},${z}`)), cooldown, a);
}

function chance(set: ReadonlySet<string>, cooldown: number, a: number) {
  const i = Math.floor(cooldown / 20);
  const f = Math.fround(Math.fround(0.22 * i) - 0.24);
  const r = Math.fround(32 * f);
  const step = Math.floor(f);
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
  const set = new Set(cells.map(([x, z]) => `${x},${z}`));
  const cache = new Map<number, number>();
  let firstHitCooldown: number | undefined;
  for (let cooldown = 300; cooldown >= 5; cooldown -= 5) {
    const bucket = Math.floor(cooldown / 20);
    let callMiss = cache.get(bucket);
    if (callMiss === undefined) {
      callMiss = 0;
      for (let s = 0; s < steps; s++) {
        const a0 = (2 * Math.PI * s) / steps;
        let m = 1;
        for (let k = 0; k < 8; k++) m *= 1 - chance(set, cooldown, a0 + (Math.PI * k) / 8);
        callMiss += m / steps;
      }
      cache.set(bucket, callMiss);
    }
    if (callMiss < 1 - 1e-9 && firstHitCooldown === undefined) firstHitCooldown = cooldown;
    miss *= callMiss;
  }
  return firstHitCooldown === undefined ? { miss } : { miss, firstHitCooldown };
}

/** Search short straight strips west of a protected village core.
 * The top of the extended pusher must be above the vertical spawn range. */
export function raidPrinciple() {
  const r = RAID_RULES;
  const strips = [];
  for (let n = 1; n <= 6; n++) for (let x = -2; x >= -5; x--) {
    const cells = Array.from({ length: n }, (_, j) => [x, j - 1 - Math.floor(n / 2)] as const);
    const { miss } = spawnSearchMiss(cells, 90);
    if (miss < 1e-5) strips.push({ cells, miss: spawnSearchMiss(cells).miss });
  }
  const strip = strips.filter(s => s.miss < 1e-5).sort((a, b) => a.cells.length - b.cells.length || a.miss - b.miss)[0];
  if (!strip) throw new Error("No reliable raid strip. Expand the spawn search.");
  const deck = r.spawnHeightLimit - 2;
  let fall = 1;
  while (fallDamage(fall) < 100) fall++;
  // Two blocks of tolerance for edges and passengers.
  fall += 2;
  const floor = deck - fall;
  if (Math.max(Math.abs(floor), deck + 3) >= r.leaveDistance) throw new Error("Drop leaves the raid.");
  const cycle = raidCycle(8, 20, fall);
  const period = 256 * Math.ceil((cycle.minPeriod + 100) / 256);
  // The drop needs one extra cell at each end. Leave the pen roof (Y 3)
  // clear and alternate glass with one-block gaps down from the deck.
  const rings = Math.floor((deck - 3) / 2);
  const glass = rings * 2 * (3 + strip.cells.length + 2);
  return { strip, deck, floor, fall, cycle, period, rings, glass };
}
