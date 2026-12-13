/**
 * Static checks backed by the game-mechanics tables (@redstack/mechanics): what a piston moves, breaks or fails
 * to move, and whether a pulse is long enough for what it drives. The core stays dependency-free: these checks
 * take the tables through `CheckMechanics`, which `@redstack/mechanics` satisfies (`runChecks(a, { mechanics })`).
 */

import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { REDSTONE_RELEVANT } from "./blocks.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type Dir, OPPOSITE, type Vec3, add, key, rotateVec, scale, sub } from "./geometry.js";
import { dustConnections, dustPoints } from "./routing.js";

export type PushReaction = "normal" | "destroy" | "block" | "ignore" | "push_only";
type StateProps = Readonly<Record<string, string | number | boolean>>;

/** What the mechanics checks read from the game tables. `@redstack/mechanics` (`mechanicsFor(version)`) has it all. */
export interface CheckMechanics {
  readonly version: string;
  pushReaction(blockId: string, props?: StateProps): PushReaction;
  isConductor(blockId: string, props?: StateProps): boolean;
  isSticky(blockId: string): boolean;
  canStickTo(a: string, b: string): boolean;
  readonly timing: {
    readonly piston: { readonly extendTicks: number; readonly pushLimit: number };
    readonly observer: { readonly pulseTicks: number };
    readonly repeater: { readonly delayTicksBySetting: readonly number[] };
    readonly buttons: { readonly pressedTicks: Readonly<Record<string, number>> };
    readonly sculkSensor: { readonly activeTicks: number };
    readonly calibratedSculkSensor: { readonly activeTicks: number };
  };
}

const DIRS: readonly Dir[] = ["north", "east", "south", "west", "up", "down"];
const AIR = /^minecraft:(cave_|void_)?air$/;
const PISTONS = new Set(["minecraft:piston", "minecraft:sticky_piston"]);

function dirOf(b: ResolvedBlock): Dir | undefined {
  const f = b.block.props["facing"];
  return typeof f === "string" && f in DIR_VECTORS ? (f as Dir) : undefined;
}

const axis = (d: Dir) => (d === "east" || d === "west" ? "x" : d === "up" || d === "down" ? "y" : "z");

/** Facts of the placed blocks. A block whose state the tables do not know is asked for by its id: invalid-block-state reports the state. */
function facts(a: ResolvedAssembly, m: CheckMechanics) {
  const cache = new Map<string, { reaction: PushReaction; conductor: boolean; sticky: boolean }>();
  const of = (b: ResolvedBlock) => {
    const k = key(b.pos);
    let f = cache.get(k);
    if (f) return f;
    const ask = <T>(q: (id: string, props?: StateProps) => T, fallback: T): T => {
      try {
        return q(b.block.id, b.block.props);
      } catch {
        try {
          return q(b.block.id);
        } catch {
          return fallback;
        }
      }
    };
    f = {
      reaction: ask((id, p) => m.pushReaction(id, p), "normal" as PushReaction),
      conductor: ask((id, p) => m.isConductor(id, p), false),
      sticky: ask((id) => m.isSticky(id), false),
    };
    cache.set(k, f);
    return f;
  };
  const at = (p: Vec3) => {
    const b = a.blocks.get(key(p));
    return b && !AIR.test(b.block.id) ? b : undefined;
  };
  const stick = (x: ResolvedBlock, y: ResolvedBlock) => {
    try {
      return m.canStickTo(x.block.id, y.block.id);
    } catch {
      return false;
    }
  };
  return { of, at, stick };
}

// ---------- Pistons ----------

export interface PushPlan {
  readonly ok: boolean;
  /** Blocks that move one cell forward */
  readonly toPush: readonly Vec3[];
  /** Blocks that break and drop */
  readonly toDestroy: readonly Vec3[];
  /** Why it fails: a block that does not move, or more blocks than the push limit */
  readonly failure?: { readonly reason: "blocked"; readonly at: Vec3; readonly viaSticky: boolean } | { readonly reason: "limit" };
}

/**
 * What a retracted piston at `pos` facing `facing` does when it extends: PistonStructureResolver#resolve
 * (extending) over the placed blocks, with push reactions, stickiness and the push limit from the tables.
 */
export function planPush(a: ResolvedAssembly, m: CheckMechanics, pos: Vec3, facing: Dir): PushPlan {
  const { of, at, stick } = facts(a, m);
  const limit = m.timing.piston.pushLimit;
  const push = DIR_VECTORS[facing];
  const toPush: Vec3[] = [];
  const toDestroy: Vec3[] = [];
  const has = (p: Vec3) => toPush.some((q) => key(q) === key(p));
  let failure: PushPlan["failure"];
  let branching = 0;
  // PistonBaseBlock#isPushable from the push reaction; the tables already say "block" for block entities,
  // unbreakable and extended blocks
  const pushable = (b: ResolvedBlock, allowDestroy: boolean, moveDir: Dir) => {
    const r = of(b).reaction;
    return r === "block" ? false : r === "destroy" ? allowDestroy : r === "push_only" ? moveDir === facing : true;
  };
  const fail = (f: NonNullable<PushPlan["failure"]>) => {
    failure = f;
    return false;
  };
  const line = (origin: Vec3, dir: Dir): boolean => {
    let b = at(origin);
    if (!b || !pushable(b, false, dir) || key(origin) === key(pos) || has(origin)) return true;
    let count = 1;
    if (count + toPush.length > limit) return fail({ reason: "limit" });
    // Sticky blocks drag the blocks behind them along
    while (of(b).sticky) {
      const behind = sub(origin, scale(push, count));
      const prev: ResolvedBlock = b;
      const next = at(behind);
      if (!next || !stick(prev, next) || !pushable(next, false, OPPOSITE[facing]) || key(behind) === key(pos)) break;
      b = next;
      if (++count + toPush.length > limit) return fail({ reason: "limit" });
    }
    for (let i = count - 1; i >= 0; i--) toPush.push(sub(origin, scale(push, i)));
    for (let j = 1; ; j++) {
      const next = add(origin, scale(push, j));
      if (has(next)) {
        // Collision with blocks already moving: their sticky neighbours join as well
        for (const p of [...toPush]) if (of(at(p)!).sticky && !branch(p)) return false;
        return true;
      }
      const n = at(next);
      if (!n) return true;
      if (!pushable(n, true, facing) || key(next) === key(pos)) return fail({ reason: "blocked", at: next, viaSticky: branching > 0 });
      if (of(n).reaction === "destroy") {
        toDestroy.push(next);
        return true;
      }
      if (toPush.length >= limit) return fail({ reason: "limit" });
      toPush.push(next);
    }
  };
  const branch = (p: Vec3): boolean => {
    const b = at(p)!;
    branching++;
    try {
      for (const d of DIRS) {
        if (axis(d) === axis(facing)) continue;
        const np = add(p, DIR_VECTORS[d]);
        const n = at(np);
        if (n && stick(n, b) && !line(np, d)) return false;
      }
      return true;
    } finally {
      branching--;
    }
  };
  const start = add(pos, push);
  const first = at(start);
  if (!first) return { ok: true, toPush, toDestroy };
  if (!pushable(first, false, facing)) {
    if (of(first).reaction === "destroy") return { ok: true, toPush, toDestroy: [start] };
    return { ok: false, toPush, toDestroy, failure: { reason: "blocked", at: start, viaSticky: false } };
  }
  if (!line(start, facing)) return { ok: false, toPush, toDestroy, ...(failure ? { failure } : {}) };
  for (let i = 0; i < toPush.length; i++) {
    if (of(at(toPush[i]!)!).sticky && !branch(toPush[i]!)) return { ok: false, toPush, toDestroy, ...(failure ? { failure } : {}) };
  }
  return { ok: true, toPush, toDestroy };
}

/** Machine parts: a piston that breaks one breaks the machine. Anything else it breaks drops as an item (a harvest). */
const MACHINE_PART = /(rail|_button|lever|pressure_plate|torch|redstone|tripwire|repeater|comparator|observer|piston|target|daylight_detector|sculk_sensor)$/;

const FLUID = /^minecraft:(water|lava|bubble_column)$/;

/** Instance `a` is `b`, inside it or contains it: one design decision, not two components. */
const related = (x: string, y: string) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);

const short = (id: string) => id.replace(/^minecraft:/, "");
const cell = (p: Vec3) => `(${p.join(",")})`;

/**
 * For every retracted piston and sticky piston, what it moves when it fires (PistonStructureResolver over the
 * placed blocks, push reactions, slime and honey, push limit from the tables):
 * - `piston-blocked`: a block in the path, or one that a sticky block drags along, does not move (obsidian,
 *   containers and other block entities, extended pistons): the piston does not extend.
 * - `piston-push-limit`: it would move more blocks than the push limit: it does not extend.
 * - `piston-breaks`: it breaks a machine part (dust, repeater, torch, rail, …). Blocks that are no machine part
 *   (plants, pumpkins, shulker boxes) drop as items: one `piston-harvest` info per kind; water and lava in the
 *   path are removed: `piston-into-fluid` (info).
 * - `piston-into-clear`: the head or a moved block enters a cell that another component keeps clear.
 * Findings are at the piston; a component that means it (a flying machine's dock) accepts the code there.
 */
export function checkPistons(a: ResolvedAssembly, m: CheckMechanics): Diagnostic[] {
  const out: Diagnostic[] = [];
  const harvest = new Map<string, Vec3[]>();
  for (const b of a.blocks.values()) {
    if (!PISTONS.has(b.block.id) || b.block.props["extended"] === true || b.block.props["extended"] === "true") continue;
    const facing = dirOf(b);
    if (!facing) continue;
    const name = `${b.instanceId}: ${short(b.block.id)} at ${cell(b.pos)} facing ${facing}`;
    const plan = planPush(a, m, b.pos, facing);
    if (!plan.ok) {
      const f = plan.failure;
      if (f?.reason === "blocked") {
        const stop = a.blocks.get(key(f.at))!;
        out.push({
          severity: "warning",
          code: "piston-blocked",
          at: b.pos,
          instances: [...new Set([b.instanceId, stop.instanceId])],
          message: `${name} cannot extend: ${short(stop.block.id)} at ${cell(f.at)}${f.viaSticky ? ", which a slime or honey block drags along," : ""} does not move (push reaction "block": immovable, a block entity or an extended piston). Clear the path, or accept it where stopping is the point (a flying machine's dock).`,
        });
      } else {
        out.push({
          severity: "warning",
          code: "piston-push-limit",
          at: b.pos,
          instances: [b.instanceId],
          message: `${name} cannot extend: it would move more than ${m.timing.piston.pushLimit} blocks (the push limit), counting what slime and honey drag along. Move fewer blocks or split the push.`,
        });
      }
      continue;
    }
    for (const p of plan.toDestroy) {
      const broken = a.blocks.get(key(p))!;
      if (MACHINE_PART.test(broken.block.id) || (REDSTONE_RELEVANT.has(broken.block.id) && !/hopper|dropper|dispenser|crafter/.test(broken.block.id))) {
        out.push({
          severity: "warning",
          code: "piston-breaks",
          at: b.pos,
          instances: [...new Set([b.instanceId, broken.instanceId])],
          message: `${name} breaks ${short(broken.block.id)} at ${cell(p)} (${broken.instanceId}) when it extends: it pops off and drops as an item. Move it out of the path.`,
        });
      } else harvest.set(broken.block.id, [...(harvest.get(broken.block.id) ?? []), b.pos]);
    }
    // Cells the head and the moved blocks enter
    const push = DIR_VECTORS[facing];
    const entered = [{ to: add(b.pos, push), owner: b.instanceId, what: "its head" }];
    for (const p of plan.toPush) entered.push({ to: add(p, push), owner: a.blocks.get(key(p))!.instanceId, what: short(a.blocks.get(key(p))!.block.id) });
    for (const e of entered) {
      const free = a.clear.get(key(e.to));
      if (!free) continue;
      const foreign = free.instances.filter((i) => !related(i, b.instanceId) && !related(i, e.owner));
      if (!foreign.length) continue;
      out.push({
        severity: "warning",
        code: "piston-into-clear",
        at: b.pos,
        instances: [b.instanceId, ...foreign],
        message: `${name} moves ${e.what} into ${cell(e.to)}, which ${foreign.join(", ")} keeps clear.`,
      });
    }
  }
  for (const [id, at] of harvest) {
    out.push({
      severity: "info",
      code: FLUID.test(id) ? "piston-into-fluid" : "piston-harvest",
      at: at[0]!,
      message: FLUID.test(id)
        ? `${at.length} piston${at.length > 1 ? "s push their heads" : " pushes its head"} into ${short(id)}: the fluid there is removed; a water source comes back only where two sources beside it refill the cell.`
        : `${at.length} piston${at.length > 1 ? "s break" : " breaks"} ${short(id)} when ${at.length > 1 ? "they extend" : "it extends"}; it drops as an item.`,
    });
  }
  return out;
}

// ---------- Pulses ----------

/** Game ticks [start, end) a receiver is powered, counted from the source's change */
type Interval = readonly [number, number];

/** Merges overlapping and touching intervals. */
function merge(xs: readonly Interval[]): Interval[] {
  const sorted = [...xs].sort((p, q) => p[0] - q[0]);
  const out: Array<[number, number]> = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

interface PulseSource {
  readonly block: ResolvedBlock;
  readonly ticks: number;
  /** Cells the source powers directly; `strong` cells pass the power on to their neighbours */
  readonly into: ReadonlyArray<{ readonly cell: Vec3; readonly strong: boolean }>;
}

/** Sources of pulses of a known length: observers, buttons and sculk sensors, with their lengths from the tables. */
function pulseSources(a: ResolvedAssembly, m: CheckMechanics): PulseSource[] {
  const out: PulseSource[] = [];
  const around = (p: Vec3, strong?: Vec3) => DIRS.map((d) => add(p, DIR_VECTORS[d])).map((c) => ({ cell: c, strong: !!strong && key(c) === key(strong) }));
  for (const b of a.blocks.values()) {
    const id = b.block.id;
    const f = dirOf(b);
    if (id === "minecraft:observer" && f) {
      out.push({ block: b, ticks: m.timing.observer.pulseTicks, into: [{ cell: sub(b.pos, DIR_VECTORS[f]), strong: true }] });
    } else if (m.timing.buttons.pressedTicks[id] !== undefined) {
      const face = b.block.props["face"];
      const attached = face === "floor" ? add(b.pos, [0, -1, 0]) : face === "ceiling" ? add(b.pos, [0, 1, 0]) : f ? sub(b.pos, DIR_VECTORS[f]) : undefined;
      out.push({ block: b, ticks: m.timing.buttons.pressedTicks[id]!, into: around(b.pos, attached) });
    } else if (id === "minecraft:sculk_sensor" || id === "minecraft:calibrated_sculk_sensor") {
      const ticks = id === "minecraft:sculk_sensor" ? m.timing.sculkSensor.activeTicks : m.timing.calibratedSculkSensor.activeTicks;
      out.push({ block: b, ticks, into: around(b.pos, add(b.pos, [0, -1, 0])) });
    }
  }
  return out;
}

type Mode = "strong" | "direct" | "dust" | "block";

/** Blocks a pulse acts on that the checks judge */
const RECEIVERS = new Set(["minecraft:sticky_piston", "minecraft:hopper"]);
/** Blocks that react to power but pass nothing on */
const MECHANISM = /(piston|dispenser|dropper|crafter|hopper|note_block|_door|_trapdoor|_fence_gate|redstone_lamp|powered_rail|activator_rail|tnt|bell)$/;

/**
 * Traces each pulse source through dust, repeaters and powered blocks to the sticky pistons and hoppers it
 * powers, with the game ticks each one is powered. Repeaters delay a pulse and lengthen one shorter than their
 * delay to that delay (DiodeBlock#tick); comparators, torches and quasi-connectivity are not followed.
 */
function tracePulses(a: ResolvedAssembly, m: CheckMechanics): Map<string, Map<string, { source: ResolvedBlock; intervals: Interval[] }>> {
  const { of, at } = facts(a, m);
  const lookup = (p: Vec3) => {
    const b = at(p);
    if (!b) return undefined;
    const f = b.block.props["facing"];
    return typeof f === "string" ? { id: b.block.id, facing: f } : { id: b.block.id };
  };
  const arrivals = new Map<string, Map<string, { source: ResolvedBlock; intervals: Interval[] }>>();
  const MAX_TICKS = 400;
  for (const src of pulseSources(a, m)) {
    const seen = new Set<string>();
    // How a cell gets the pulse: "strong" from an observer, repeater or a button's attached side (a block powered
    // so powers dust as well); "direct" from a button or sensor beside it (a block there is not powered); "dust"
    // from dust pointing into it (a block powered so powers no dust); "block" from a powered block next to it
    const queue: Array<{ cell: Vec3; from: Vec3; mode: Mode; iv: Interval }> = [];
    const send = (cell: Vec3, from: Vec3, mode: Mode, iv: Interval) => {
      const k = `${key(cell)}|${mode}|${iv[0]}|${iv[1]}`;
      if (iv[0] > MAX_TICKS || seen.has(k)) return;
      seen.add(k);
      queue.push({ cell, from, mode, iv });
    };
    for (const t of src.into) send(t.cell, src.block.pos, t.strong ? "strong" : "direct", [0, src.ticks]);
    while (queue.length) {
      const { cell: c, from, mode, iv } = queue.shift()!;
      const b = at(c);
      if (!b) continue;
      const id = b.block.id;
      if (RECEIVERS.has(id)) {
        const byReceiver = arrivals.get(key(c)) ?? new Map();
        arrivals.set(key(c), byReceiver);
        const entry = byReceiver.get(key(src.block.pos)) ?? { source: src.block, intervals: [] };
        entry.intervals.push(iv);
        byReceiver.set(key(src.block.pos), entry);
        continue;
      }
      if (MECHANISM.test(id)) continue;
      if (id === "minecraft:repeater") {
        const f = dirOf(b);
        // A repeater faces its input; a locked one passes nothing
        if (!f || key(add(c, DIR_VECTORS[f])) !== key(from) || b.block.props["locked"] === true) continue;
        const delay = m.timing.repeater.delayTicksBySetting[Number(b.block.props["delay"] ?? 1) - 1] ?? m.timing.repeater.delayTicksBySetting[0]!;
        const start = iv[0] + delay;
        send(sub(c, DIR_VECTORS[f]), c, "strong", [start, start + Math.max(iv[1] - iv[0], delay)]);
        continue;
      }
      if (id === "minecraft:redstone_wire") {
        // The dust line carries the pulse without delay, at most 15 blocks
        const net = new Map<string, Vec3>([[key(c), c]]);
        let edge: Vec3[] = [c];
        for (let step = 0; step < 15 && edge.length; step++) {
          const next: Vec3[] = [];
          for (const p of edge) {
            for (const d of dustConnections(p, lookup)) {
              for (const dy of [0, 1, -1]) {
                const n = add(add(p, DIR_VECTORS[d]), [0, dy, 0]);
                if (at(n)?.block.id === "minecraft:redstone_wire" && !net.has(key(n))) {
                  net.set(key(n), n);
                  next.push(n);
                  break;
                }
              }
            }
          }
          edge = next;
        }
        for (const p of net.values()) {
          for (const d of [...dustPoints(p, lookup), "down" as const]) {
            const t = add(p, DIR_VECTORS[d]);
            if (at(t)?.block.id !== "minecraft:redstone_wire") send(t, p, "dust", iv);
          }
        }
        continue;
      }
      if (!of(b).conductor || mode === "direct" || mode === "block") continue;
      // A powered block: strongly (by an observer, repeater or button) it powers dust beside it too; by dust not
      const strong = mode === "strong";
      for (const d of DIRS) {
        const n = add(c, DIR_VECTORS[d]);
        if (key(n) === key(from)) continue;
        const nb = at(n);
        if (!nb) continue;
        if (nb.block.id === "minecraft:redstone_wire" && !strong) continue;
        if (nb.block.id === "minecraft:repeater" || nb.block.id === "minecraft:redstone_wire" || RECEIVERS.has(nb.block.id)) send(n, c, "block", iv);
      }
    }
  }
  return arrivals;
}

/**
 * Pulses that are too short for what they drive, traced from observers, buttons and sculk sensors through dust,
 * repeaters and powered blocks (lengths from the tables):
 * - `sticky-piston-drops`: a sticky piston powered for at most `piston.extendTicks` is switched off while its
 *   block is still moving; it leaves the block behind instead of pulling it back. A flying machine relies on it.
 * - `short-hopper-lock` (info): a hopper locked for less than its move cooldown may not hold back a single item.
 * Droppers, dispensers and crafters fire on the rising edge whatever the pulse length, so they need no check.
 */
export function checkPulses(a: ResolvedAssembly, m: CheckMechanics): Diagnostic[] {
  const out: Diagnostic[] = [];
  const locks = new Map<string, Array<{ hopper: ResolvedBlock; source: ResolvedBlock }>>();
  const extend = m.timing.piston.extendTicks;
  // The server's hopper speed (Spigot changes it); vanilla: the tables' hopper.moveCooldownTicks
  const cooldown = a.env.hopperTransferTicks;
  for (const [k, bySource] of tracePulses(a, m)) {
    const b = a.blocks.get(k)!;
    for (const { source, intervals } of bySource.values()) {
      const shortest = Math.min(...merge(intervals).map(([s, e]) => e - s));
      const from = `the ${short(source.block.id)} at ${cell(source.pos)} (${source.instanceId})`;
      if (b.block.id === "minecraft:sticky_piston" && shortest <= extend) {
        out.push({
          severity: "warning",
          code: "sticky-piston-drops",
          at: b.pos,
          instances: [...new Set([b.instanceId, source.instanceId])],
          message: `${b.instanceId}: the sticky piston at ${cell(b.pos)} is powered for ${shortest} game tick${shortest === 1 ? "" : "s"} by ${from}, no longer than it takes to extend (${extend}): it retracts before its block arrives and leaves the block behind. Lengthen the pulse (a repeater with a longer delay), or accept it where dropping the block is the point (a flying machine).`,
        });
      } else if (b.block.id === "minecraft:hopper" && shortest < cooldown) {
        const k = `${shortest}|${short(source.block.id)}`;
        locks.set(k, [...(locks.get(k) ?? []), { hopper: b, source }]);
      }
    }
  }
  // One line per pulse length and source kind: compact designs lock many hoppers alike on purpose
  for (const [k, xs] of locks) {
    const [ticks, kind] = k.split("|");
    const first = xs[0]!;
    const more = xs.length > 1 ? ` (and ${xs.length - 1} more hopper${xs.length > 2 ? "s" : ""} alike)` : "";
    out.push({
      severity: "info",
      code: "short-hopper-lock",
      at: first.hopper.pos,
      instances: [...new Set([first.hopper.instanceId, first.source.instanceId])],
      message: `The hopper at ${cell(first.hopper.pos)} (${first.hopper.instanceId})${more} is locked for ${ticks} game tick${ticks === "1" ? "" : "s"} at a time by ${/^[aeiou]/.test(kind!) ? "an" : "a"} ${kind}, less than its move cooldown (${cooldown}): it keeps most of its speed and may not hold back a single item. A lock that must hold needs a pulse of ${cooldown} ticks or more.`,
    });
  }
  return out;
}

// ---------- Lids ----------

const LIDDED = /^minecraft:(chest|trapped_chest|ender_chest)$/;
const SHULKER_BOX = /^minecraft:([a-z_]+_)?shulker_box$/;
/** Blocks without a collision box: they leave a shulker box's lid free */
const NO_COLLISION = /^minecraft:((cave_|void_)?air|light|water|lava|cobweb|redstone_wire|tripwire|sculk_vein|glow_lichen|vine|lever|[a-z_]*(torch|button|pressure_plate|rail|_sign|banner))$/;

/**
 * Containers a player must open that do not open (`blocked-lid`, error):
 * - A chest, trapped chest or ender chest does not open while the block above it conducts redstone
 *   (`ChestBlock.isChestBlockedAt` → `isBlockedChestByBlock`: `isRedstoneConductor` of the block above;
 *   `EnderChestBlock.useWithoutItem` the same, 26.3). A double chest opens only when both halves are free. Every
 *   chest counts: a player fills or empties it. A chest no one opens (a buffer in a hopper line) accepts the
 *   code at its cell.
 * - A shulker box opens only when the half of the cell in front of its lid (its `facing`) has nothing with a
 *   collision box in it (`ShulkerBoxBlock.canOpen`). Shulker boxes in machines are moved, not opened, so only boxes
 *   marked for people count: an operator viewpoint or a note at the box.
 */
export function checkLids(a: ResolvedAssembly, m: CheckMechanics): Diagnostic[] {
  const { of, at } = facts(a, m);
  const marked = new Set<string>();
  for (const i of a.instances.values()) {
    const cells = [...(i.template.viewpoints ?? []).filter((v) => v.kind === "operator"), ...(i.template.locatedNotes ?? [])];
    for (const n of cells) marked.add(key(add(i.origin, rotateVec(n.at, i.rotation))));
  }
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    if (LIDDED.test(b.block.id)) {
      const above = at(add(b.pos, DIR_VECTORS.up));
      if (!above || !of(above).conductor) continue;
      out.push({
        severity: "error",
        code: "blocked-lid",
        at: b.pos,
        instances: [...new Set([b.instanceId, above.instanceId])],
        message: `${b.instanceId}: the ${short(b.block.id)} at ${cell(b.pos)} does not open: the ${short(above.block.id)} above it (${above.instanceId}) conducts redstone. Put a block there that does not conduct (glass: M.window, a slab, a hopper) or nothing.`,
      });
    } else if (SHULKER_BOX.test(b.block.id) && marked.has(key(b.pos))) {
      const facing = dirOf(b) ?? "up";
      const front = at(add(b.pos, DIR_VECTORS[facing]));
      if (!front || NO_COLLISION.test(front.block.id)) continue;
      out.push({
        severity: "error",
        code: "blocked-lid",
        at: b.pos,
        instances: [...new Set([b.instanceId, front.instanceId])],
        message: `${b.instanceId}: the shulker box at ${cell(b.pos)} does not open: its lid faces ${facing} into the ${short(front.block.id)} at ${cell(front.pos)} (${front.instanceId}). Leave that cell free or turn the box.`,
      });
    }
  }
  return out;
}

/**
 * Dust stairs that a block cuts (`dust-cut`, error): a dust connects to the dust one step up beside it only when the
 * block above the lower dust does not conduct redstone (`RedstoneWireBlock.getConnectingSide`: `!aboveState
 * .isRedstoneConductor`). A conductor there leaves both ends unconnected, and the signal stops. In the pumpkin
 * carving hub a wall of the pumpkin trough above a shulker loader's dust stair did this, and the loader never broke a
 * full box (docs/experiments/pumpkin-carving.md, 2026-12-14).
 */
export function checkDustStairs(a: ResolvedAssembly, m: CheckMechanics): Diagnostic[] {
  const { of, at } = facts(a, m);
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    if (b.block.id !== "minecraft:redstone_wire") continue;
    const above = at(add(b.pos, DIR_VECTORS.up));
    if (!above || !of(above).conductor) continue;
    for (const d of ["north", "east", "south", "west"] as const) {
      const upper = at(add(add(b.pos, DIR_VECTORS[d]), DIR_VECTORS.up));
      if (upper?.block.id !== "minecraft:redstone_wire") continue;
      out.push({
        severity: "error",
        code: "dust-cut",
        at: b.pos,
        instances: [...new Set([b.instanceId, upper.instanceId, above.instanceId])],
        message: `${b.instanceId}: the dust at ${cell(b.pos)} does not connect up to the dust at ${cell(upper.pos)}: the ${short(above.block.id)} above it (${above.instanceId}) conducts redstone. Put a block there that does not conduct (glass: M.window) or nothing.`,
      });
    }
  }
  return out;
}
