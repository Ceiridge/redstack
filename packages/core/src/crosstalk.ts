/**
 * Crosstalk: the redstone of one part acts on a block of another part that it is not wired to. One rule set for
 * the `possible-crosstalk` check (all pairs of a resolved assembly) and the layout search (the pairs a candidate
 * placement adds). A heuristic: quasi-connectivity and update chains across several blocks are not detected – that
 * is what the tests are for.
 *
 * Three ways one part reaches another:
 * - **touch:** redstone-relevant blocks side by side, one acting on the other (dust pointing into it, an observer
 *   watching it, a piston pushing it, a power source beside it).
 * - **dust step:** dust joining another part's dust one block higher.
 * - **conductor:** a part powers a solid block (dust on it or pointing into it, a diode's output, a sensor on it), and
 *   a block of another part beside that block reacts to it: a hopper locks, a dropper fires, a piston extends.
 *   Only the layout search refuses these (see `findCrosstalk`).
 */

import { REDSTONE_RELEVANT } from "./blocks.js";
import { DIR_VECTORS, type Dir, OPPOSITE, type Vec3, add, key, sub } from "./geometry.js";
import { conductsRedstone, dustPoints } from "./routing.js";

export interface CrosstalkBlock {
  readonly pos: Vec3;
  /** The part that placed it: crosstalk is between different parts */
  readonly instanceId: string;
  readonly block: { readonly id: string; readonly props: Readonly<Record<string, unknown>> };
}

export interface CrosstalkWorld<B extends CrosstalkBlock = CrosstalkBlock> {
  readonly at: (p: Vec3) => B | undefined;
  /** Is the cell on a signal port of the part? Signal ports declare intended contact. */
  readonly onSignalPort: (instanceId: string, cell: Vec3) => boolean;
}

export type Crosstalk<B extends CrosstalkBlock = CrosstalkBlock> =
  /** a and b touch; at least one acts on the other */
  | { readonly kind: "touch"; readonly a: B; readonly b: B }
  /** dust a joins dust b one block higher */
  | { readonly kind: "dust-step"; readonly a: B; readonly b: B }
  /** a powers the conducting block `via`, and b beside it reacts */
  | { readonly kind: "conductor"; readonly a: B; readonly b: B; readonly via: B };

const NEIGHBOURS: readonly Vec3[] = Object.values(DIR_VECTORS);

/** Blocks that give off a signal (or move blocks) in every direction. */
const EMITS_ALL = new Set(
  [
    "redstone_wire",
    "redstone_torch",
    "redstone_wall_torch",
    "redstone_block",
    "lever",
    "stone_button",
    "target",
    "daylight_detector",
    "tripwire_hook",
    "sculk_sensor",
    "calibrated_sculk_sensor",
    "detector_rail",
  ].map((id) => `minecraft:${id}`),
);

const facingOf = (b: CrosstalkBlock): Dir | undefined => {
  const f = b.block.props["facing"];
  return typeof f === "string" && f in DIR_VECTORS ? (f as Dir) : undefined;
};

const shapeLookup = (w: CrosstalkWorld) => (p: Vec3) => {
  const x = w.at(p);
  if (!x) return undefined;
  const f = x.block.props["facing"];
  return typeof f === "string" ? { id: x.block.id, facing: f } : { id: x.block.id };
};

/** Can block `b` act on the cell `other` next to it (power it, watch it, push it)? */
function acts(w: CrosstalkWorld, b: CrosstalkBlock, other: Vec3): boolean {
  const id = b.block.id;
  const o = key(other);
  // Dust powers the block below and the sides it points to
  if (id === "minecraft:redstone_wire") {
    return o === key(add(b.pos, [0, -1, 0])) || dustPoints(b.pos, shapeLookup(w)).some((d) => key(add(b.pos, DIR_VECTORS[d])) === o);
  }
  if (EMITS_ALL.has(id) || id.endsWith("_button") || id.endsWith("_pressure_plate")) return true;
  const facing = facingOf(b);
  if (!facing) return false;
  const front = key(add(b.pos, DIR_VECTORS[facing]));
  const back = key(sub(b.pos, DIR_VECTORS[facing]));
  // Observers watch the front and pulse out of the back; repeaters and comparators take input
  // at the front and output at the back; pistons push to the front.
  if (id === "minecraft:observer" || id === "minecraft:repeater" || id === "minecraft:comparator") return o === front || o === back;
  if (id === "minecraft:piston" || id === "minecraft:sticky_piston") return o === front;
  return false;
}

/** Redstone-relevant blocks of two parts side by side, one acting on the other. */
function touchCrosstalk<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, b: B, n: B): Crosstalk<B> | undefined {
  if (n.instanceId === b.instanceId || !REDSTONE_RELEVANT.has(b.block.id) || !REDSTONE_RELEVANT.has(n.block.id)) return undefined;
  // hopper next to hopper across components is the normal case
  if (b.block.id === "minecraft:hopper" && n.block.id === "minecraft:hopper") return undefined;
  if (w.onSignalPort(b.instanceId, n.pos) || w.onSignalPort(n.instanceId, b.pos)) return undefined;
  // Two blocks that only react to signals cannot disturb each other
  if (!acts(w, b, n.pos) && !acts(w, n, b.pos)) return undefined;
  return { kind: "touch", a: b, b: n };
}

/**
 * Dust joins dust one block higher or lower beside it, unless a block sits over the lower one
 * (name-tag-compact-2: one cell's threshold dust joined its neighbour's and held it "not ready").
 */
function dustStepCrosstalk<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, lower: B, upper: B): Crosstalk<B> | undefined {
  if (lower.block.id !== "minecraft:redstone_wire" || upper.block.id !== "minecraft:redstone_wire" || lower.instanceId === upper.instanceId) return undefined;
  const [dx, dy, dz] = sub(upper.pos, lower.pos);
  if (dy !== 1 || Math.abs(dx) + Math.abs(dz) !== 1) return undefined;
  if (w.at(add(lower.pos, [0, 1, 0]))) return undefined;
  if (w.onSignalPort(lower.instanceId, upper.pos) || w.onSignalPort(upper.instanceId, lower.pos)) return undefined;
  return { kind: "dust-step", a: lower, b: upper };
}

/**
 * The cells whose block `e` powers, and how: strongly (the block powers dust beside it too) or weakly (only
 * mechanisms). A block of redstone, a target and a daylight detector power components beside them, never a block.
 */
function powersBlocks(w: CrosstalkWorld, e: CrosstalkBlock): Array<{ cell: Vec3; strong: boolean }> {
  const id = e.block.id.replace("minecraft:", "");
  const below = add(e.pos, DIR_VECTORS.down);
  const facing = facingOf(e);
  if (id === "redstone_wire") return [below, ...dustPoints(e.pos, shapeLookup(w)).map((d) => add(e.pos, DIR_VECTORS[d]))].map((cell) => ({ cell, strong: false }));
  if (id === "redstone_torch" || id === "redstone_wall_torch") return [{ cell: add(e.pos, DIR_VECTORS.up), strong: true }];
  // Diodes and observers output at their back
  if ((id === "repeater" || id === "comparator" || id === "observer") && facing) return [{ cell: sub(e.pos, DIR_VECTORS[facing]), strong: true }];
  // Levers and buttons power the block they are on
  if (id === "lever" || id.endsWith("_button")) {
    const face = e.block.props["face"];
    const cell = face === "floor" ? below : face === "ceiling" ? add(e.pos, DIR_VECTORS.up) : facing ? sub(e.pos, DIR_VECTORS[facing]) : undefined;
    return cell ? [{ cell, strong: true }] : [];
  }
  if (id === "tripwire_hook" && facing) return [{ cell: sub(e.pos, DIR_VECTORS[facing]), strong: true }];
  if (id.endsWith("_pressure_plate") || id === "detector_rail" || id === "sculk_sensor" || id === "calibrated_sculk_sensor") return [{ cell: below, strong: true }];
  return [];
}

/** Blocks that react to a powered block beside them, whichever side it is on. */
const REACTS_ANY_SIDE = /^minecraft:(hopper|dropper|dispenser|crafter|piston|sticky_piston|note_block|powered_rail|activator_rail|redstone_lamp|tnt|([a-z_]+_)?copper_bulb|[a-z_]+_door|[a-z_]+_trapdoor|[a-z_]+_fence_gate)$/;

/** Does `n` react to the powered block at `x` beside it? */
function reacts(n: CrosstalkBlock, x: Vec3, strong: boolean): boolean {
  const id = n.block.id;
  if (REACTS_ANY_SIDE.test(id)) return true;
  const facing = facingOf(n);
  const ox = key(x);
  // Diodes read the block at their input (front)
  if ((id === "minecraft:repeater" || id === "minecraft:comparator") && facing) return key(add(n.pos, DIR_VECTORS[facing])) === ox;
  // A torch turns off when the block it is on is powered
  if (id === "minecraft:redstone_torch") return key(add(n.pos, DIR_VECTORS.down)) === ox;
  if (id === "minecraft:redstone_wall_torch" && facing) return key(sub(n.pos, DIR_VECTORS[facing])) === ox;
  // Dust takes power only from a strongly powered block
  return strong && id === "minecraft:redstone_wire";
}

/** `e` powers the conducting block `x`, and `n` of another part beside `x` reacts. */
function conductorCrosstalk<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, e: B, x: B, n: B, strong: boolean): Crosstalk<B> | undefined {
  if (n.instanceId === e.instanceId || key(n.pos) === key(e.pos) || !conductsRedstone(x.block.id)) return undefined;
  if (!reacts(n, x.pos, strong)) return undefined;
  // Declared on purpose: the powered block is the part's signal input, or one part's signal port is the other's block
  if (w.onSignalPort(n.instanceId, x.pos) || w.onSignalPort(n.instanceId, e.pos) || w.onSignalPort(e.instanceId, n.pos)) return undefined;
  return { kind: "conductor", a: e, b: n, via: x };
}

/** Crosstalk through the blocks `e` powers. */
function poweredFrom<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, e: B): Crosstalk<B>[] {
  const out: Crosstalk<B>[] = [];
  for (const { cell, strong } of powersBlocks(w, e)) {
    const x = w.at(cell);
    if (!x || !conductsRedstone(x.block.id)) continue;
    for (const v of NEIGHBOURS) {
      const n = w.at(add(cell, v));
      const c = n && conductorCrosstalk(w, e, x, n, strong);
      if (c) out.push(c);
    }
  }
  return out;
}

/**
 * Touch and dust-step crosstalk among the blocks, each pair once: what the `possible-crosstalk` check reports.
 * Conductor paths are left out here. Hand-made designs drive mechanisms through blocks of another part on purpose
 * without declaring it (a hub's dust firing its cells' droppers, a clock's repeater switching a torch): 15 places
 * in the example farms. The layout search, which places parts nobody arranged, refuses them (`crosstalkAround`).
 */
export function findCrosstalk<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, blocks: Iterable<B>): Crosstalk<B>[] {
  const out: Crosstalk<B>[] = [];
  const seen = new Set<string>();
  const once = (c: Crosstalk<B> | undefined) => {
    if (!c) return;
    const pair = [key(c.a.pos), key(c.b.pos)].sort().join("|");
    if (seen.has(pair)) return;
    seen.add(pair);
    out.push(c);
  };
  for (const b of blocks) {
    for (const v of NEIGHBOURS) {
      const n = w.at(add(b.pos, v));
      if (n) once(touchCrosstalk(w, b, n));
    }
    if (b.block.id !== "minecraft:redstone_wire") continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const up = w.at([b.pos[0] + dx, b.pos[1] + 1, b.pos[2] + dz]);
      if (up) once(dustStepCrosstalk(w, b, up));
    }
  }
  return out;
}

/**
 * Every crosstalk that involves block `b` – as the part that acts, the part acted on, or the block in between.
 * For an incremental check: a candidate placement adds crosstalk only around its own blocks.
 */
export function crosstalkAround<B extends CrosstalkBlock>(w: CrosstalkWorld<B>, b: B): Crosstalk<B>[] {
  const out: Crosstalk<B>[] = [];
  const push = (c: Crosstalk<B> | undefined) => void (c && out.push(c));
  for (const v of NEIGHBOURS) {
    const n = w.at(add(b.pos, v));
    if (n) push(touchCrosstalk(w, b, n));
  }
  if (b.block.id === "minecraft:redstone_wire") {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const up = w.at([b.pos[0] + dx, b.pos[1] + 1, b.pos[2] + dz]);
      const down = w.at([b.pos[0] + dx, b.pos[1] - 1, b.pos[2] + dz]);
      if (up) push(dustStepCrosstalk(w, b, up));
      if (down) push(dustStepCrosstalk(w, down, b));
    }
  }
  // b powers a block
  out.push(...poweredFrom(w, b));
  // b is the powered block, or reacts to one
  for (const v of NEIGHBOURS) {
    const e = w.at(add(b.pos, v));
    if (!e) continue;
    const intoB = powersBlocks(w, e).find((p) => key(p.cell) === key(b.pos));
    if (intoB) {
      for (const u of NEIGHBOURS) {
        const n = w.at(add(b.pos, u));
        if (n) push(conductorCrosstalk(w, e, b, n, intoB.strong));
      }
    }
    // e is a block beside b that something else powers
    if (!conductsRedstone(e.block.id)) continue;
    for (const u of NEIGHBOURS) {
      const src = w.at(add(e.pos, u));
      if (!src) continue;
      const intoE = powersBlocks(w, src).find((p) => key(p.cell) === key(e.pos));
      if (intoE) push(conductorCrosstalk(w, src, e, b, intoE.strong));
    }
  }
  return out;
}

/** A finding's text, as the `possible-crosstalk` check words it. */
export function describeCrosstalk(c: Crosstalk): string {
  if (c.kind === "touch") return `${c.a.instanceId} (${c.a.block.id}) touches ${c.b.instanceId} (${c.b.block.id}). Check for crosstalk.`;
  if (c.kind === "dust-step") return `${c.a.instanceId} (dust) joins ${c.b.instanceId}'s dust one block higher at (${c.b.pos.join(",")}): nothing sits over it to part them.`;
  return `${c.a.instanceId} (${c.a.block.id}) powers ${c.via.block.id} at (${c.via.pos.join(",")}), and ${c.b.instanceId} (${c.b.block.id}) beside it reacts. Check for crosstalk.`;
}
