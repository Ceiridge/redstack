/**
 * Redstone wiring: finds where dust and repeaters go so a signal gets from a
 * source cell to a block it must power, without touching anything else.
 *
 * Elements: dust on a support block, repeaters (on a support, output
 * forward), dust stairs one level up or down. The wire ends pointing into
 * the target or as dust lying on it. Rules encoded here:
 * - Dust loses one strength per block; a repeater restores 15 and costs
 *   2 game ticks per delay step. The wire never runs dry.
 * - Dust connects only to the elements before and after it: no foreign dust
 *   or connecting component (comparators, torches, levers, repeaters and
 *   observers on their axis …) next to it, one level up or down included.
 * - What a wire powers – the side a dust points to, the block under it and
 *   that block's neighbours, the block in front of a repeater – holds nothing
 *   foreign that reacts to redstone (hoppers would lock, pistons fire …),
 *   except the target.
 * - No foreign power gets in: no dust where foreign blocks give off power, no
 *   foreign diode pointing into a repeater's side (it would lock it).
 * A* over (cell, strength, direction); cost: blocks placed, repeaters a bit
 * more, so dust is used where it reaches.
 */

import { REDSTONE_RELEVANT } from "./blocks.js";
import { DIR_VECTORS, type Dir, type HorizontalDir, OPPOSITE, type Vec3, add, eq, key, sub } from "./geometry.js";
import { conductsRedstone } from "./routing.js";
import { observerWire } from "./observer-wire.js";

/** What the wire router needs to know about the world. */
export interface WireWorld {
  /** Cells that hold a block or must stay clear */
  readonly occupied: (p: Vec3) => boolean;
  /** Block at a cell (id and facing, if any) */
  readonly blockAt: (p: Vec3) => { readonly id: string; readonly facing?: string } | undefined;
  /** Cells that receive power from what is already there */
  readonly powered: (p: Vec3) => boolean;
  /**
   * Cells beside the target whose blocks are meant to react when it is powered: the target component's own torch
   * on the target block, its diode reading it. Anything else that reacts beside a conducting target keeps the wire
   * from powering that block.
   */
  readonly consumer?: (p: Vec3) => boolean;
  /**
   * A block that already powers the start cell from below (a block a comparator powers): dust on it changes
   * nothing for its neighbours, so they need not be quiet.
   */
  readonly sourceBlock?: Vec3;
  readonly min: Vec3;
  readonly max: Vec3;
}

type LevelElement =
  | { readonly pos: Vec3; readonly kind: "dust" }
  | { readonly pos: Vec3; readonly kind: "repeater"; readonly towards: HorizontalDir; readonly delay: 1 | 2 | 3 | 4 };

export type WireElement = LevelElement
  | { readonly pos: Vec3; readonly kind: "receiver" }
  | { readonly pos: Vec3; readonly kind: "observer"; readonly watching: Dir };

export type WireResult =
  | {
      readonly ok: true;
      readonly elements: readonly WireElement[];
      /** Support blocks to place under the elements */
      readonly supports: readonly Vec3[];
      /** Cells that must stay free (above or beside dust stairs) */
      readonly clear: readonly Vec3[];
      /** Game ticks from the source to the target */
      readonly delayTicks: number;
      /** Signal strength arriving at the target */
      readonly strength: number;
    }
  | { readonly ok: false; readonly message: string };

export interface WireOptions {
  /** Default: preserve the level. Observer chains emit a two-tick pulse on each separated edge. */
  readonly via?: "dust" | "observers";
  /** Signal strength at the start cell (default 15: a repeater, torch or lever feeds it) */
  readonly strength?: number;
  /** At least this many game ticks from source to target; repeaters are set or added for it */
  readonly minDelayTicks?: number;
  /** Search budget (nodes) */
  readonly maxNodes?: number;
  /** Cells the wire must leave free – neither elements nor supports there, nor powered by it (e.g. where hoppers will come in) */
  readonly avoid?: readonly Vec3[];
  /**
   * When this wire finds no route, lay none of the component's later wires: for searches that try placements until
   * every wire routes and only need to know that one does not (the skipped wires get one finding together).
   */
  readonly stopOnFailure?: boolean;
}

const HORIZONTAL: readonly HorizontalDir[] = ["north", "east", "south", "west"];
const HORIZONTAL_DOWN: ReadonlyArray<HorizontalDir | "down"> = [...HORIZONTAL, "down"];
const DIR_INDEX: Readonly<Record<HorizontalDir, number>> = { north: 0, east: 1, south: 2, west: 3 };

/**
 * Cells of a search box (and a margin around it) as small whole numbers, cheaper to hash and to index than
 * `key`'s strings; a cell outside gets a negative number of its own.
 */
export class CellGrid {
  readonly size: number;
  readonly #min: Vec3;
  readonly #dims: Vec3;

  constructor(min: Vec3, max: Vec3, margin = 3) {
    this.#min = [min[0] - margin, min[1] - margin, min[2] - margin];
    this.#dims = [max[0] - min[0] + 2 * margin + 1, max[1] - min[1] + 2 * margin + 1, max[2] - min[2] + 2 * margin + 1];
    this.size = this.#dims[0] * this.#dims[1] * this.#dims[2];
  }

  key(p: Vec3): number {
    const x = p[0] - this.#min[0];
    const y = p[1] - this.#min[1];
    const z = p[2] - this.#min[2];
    if (x >= 0 && y >= 0 && z >= 0 && x < this.#dims[0] && y < this.#dims[1] && z < this.#dims[2]) return (x * this.#dims[1] + y) * this.#dims[2] + z;
    return -1 - ((p[0] + 32_768) * 65_536 + (p[1] + 32_768)) * 65_536 - (p[2] + 32_768);
  }

  /** A function of a cell, computed once per cell */
  memo<T>(f: (p: Vec3) => T): (p: Vec3) => T {
    const known = new Uint8Array(this.size);
    const values = new Array<T>(this.size);
    const outside = new Map<number, T>();
    return (p) => {
      const k = this.key(p);
      if (k >= 0) {
        if (known[k]) return values[k]!;
        const v = f(p);
        values[k] = v;
        known[k] = 1;
        return v;
      }
      if (outside.has(k)) return outside.get(k)!;
      const v = f(p);
      outside.set(k, v);
      return v;
    };
  }

  /** A yes/no function of a cell, computed once per cell */
  test(f: (p: Vec3) => boolean): (p: Vec3) => boolean {
    // 0: not computed yet, 1: no, 2: yes
    const state = new Uint8Array(this.size);
    const outside = new Map<number, boolean>();
    return (p) => {
      const k = this.key(p);
      if (k >= 0) {
        const s = state[k]!;
        if (s) return s === 2;
        const v = f(p);
        state[k] = v ? 2 : 1;
        return v;
      }
      const hit = outside.get(k);
      if (hit !== undefined) return hit;
      const v = f(p);
      outside.set(k, v);
      return v;
    };
  }
}
const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];
/** Components dust turns towards from any side */
const CONNECTS_ANY = /^minecraft:(redstone_wire|redstone_torch|redstone_wall_torch|lever|.*_button|redstone_block|target|comparator|daylight_detector|tripwire_hook|detector_rail|.*_pressure_plate|lectern|trapped_chest)$/;

interface Node {
  readonly el: LevelElement;
  /** Direction of travel into this element */
  readonly dir: HorizontalDir;
  /** Strength this element puts out */
  readonly out: number;
  readonly g: number;
  readonly f: number;
  readonly parent: Node | undefined;
  /** Whether the node is on the path whose cells are marked (see `markPath`) */
  marked?: boolean;
}

/**
 * Wire from `start` (the cell the source powers; `sourceDir` = direction
 * from the source into it, if it is a diode) to `target` (the block to
 * power).
 */
export function routeWire(world: WireWorld, start: Vec3, target: Vec3, sourceDir: HorizontalDir | undefined, opts: WireOptions = {}): WireResult {
  if (opts.via === "observers") return observerWire(world, start, target, opts);
  const strength0 = opts.strength ?? 15;
  const maxNodes = opts.maxNodes ?? 60_000;
  const [x0, y0, z0] = world.min;
  const [x1, y1, z1] = world.max;
  const grid = new CellGrid(world.min, world.max);
  const cellKey = (p: Vec3) => grid.key(p);
  const inBox = (p: Vec3) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1 && p[2] >= z0 && p[2] <= z1;
  // The world does not change during a search: every lookup is made once per cell
  const free = grid.test((p) => inBox(p) && !world.occupied(p) && !avoid.has(cellKey(p)));
  const foreign = grid.memo((p) => world.blockAt(p));
  const isWire = grid.test((p) => foreign(p)?.id === "minecraft:redstone_wire");
  const reacts = grid.test((p) => {
    if (eq(p, target)) return false;
    if (avoid.has(cellKey(p))) return true;
    const b = foreign(p);
    return !!b && REDSTONE_RELEVANT.has(b.id);
  });
  const isSolid = grid.test((p) => {
    const b = foreign(p);
    return !!b && conductsRedstone(b.id);
  });
  const powered = grid.test((p) => world.powered(p));
  /** An observer under the start cell, facing down, feeds the wire from below: the first dust may lie on it */
  const below = foreign(add(start, DOWN));
  const feeder = below?.id === "minecraft:observer" && below.facing === "down" ? add(start, DOWN) : undefined;
  /** A block already there can carry dust or a repeater: solid and not itself redstone */
  const usableSupport = (p: Vec3) => {
    if (feeder && eq(p, feeder)) return true;
    const b = foreign(p);
    return !!b && conductsRedstone(b.id) && !REDSTONE_RELEVANT.has(b.id) && !eq(p, target);
  };
  /** Would dust at p turn towards the foreign block at n (direction d from p)? */
  const connectsTo = (n: Vec3, d: HorizontalDir) => {
    const b = foreign(n);
    if (!b) return false;
    if (CONNECTS_ANY.test(b.id)) return true;
    if (b.id === "minecraft:repeater") return b.facing === d || b.facing === OPPOSITE[d];
    if (b.id === "minecraft:observer") return b.facing === d;
    return false;
  };
  const sourceCell = sourceDir ? cellKey(sub(start, DIR_VECTORS[sourceDir])) : undefined;
  /**
   * A target that conducts (a dropper, a dispenser) is a powered block once the wire powers it, and then it
   * activates its neighbours too: a second dropper beside it fires, the hopper on it locks. Then the wire must not
   * power the target itself, only a block beside it (pumpkin-carving-station on Fabric: the spare-shears dropper
   * beside the pumpkin dropper emptied its chest).
   */
  const targetBlock = foreign(target);
  const targetConducts = !!targetBlock && conductsRedstone(targetBlock.id);
  /**
   * A mechanism that conducts (dropper, dispenser) is activated by a powered block beside it; a plain block is not:
   * a torch or diode reading it sees only power into the block itself.
   */
  const targetActivated = targetConducts && REDSTONE_RELEVANT.has(targetBlock.id);
  // Dust powers a block only weakly, and a weakly powered block passes nothing to dust: another wire's dust beside
  // the target (a second input of a wired OR) stays as it is. A repeater powers it strongly.
  const targetQuiet = (from: Vec3, by: LevelElement["kind"]) =>
    !targetConducts || [...HORIZONTAL, "up" as const, "down" as const].every((d) => {
      const n = add(target, DIR_VECTORS[d]);
      return eq(n, from) || !reacts(n) || !!world.consumer?.(n) || (by === "dust" && foreign(n)?.id === "minecraft:redstone_wire");
    });
  const avoid = new Set((opts.avoid ?? []).map(cellKey));

  const pathOf = (n: Node | undefined): Node[] => {
    const out: Node[] = [];
    for (let x = n; x; x = x.parent) out.push(x);
    return out.reverse();
  };
  /** Cells and supports of the path ending at a node: filled once per expanded node into the same two sets */
  // The cells and supports of one path are marked (elements lie in the box, supports just below). Moving the marks
  // to another path only touches the nodes below the two paths' common ancestor: the search mostly expands
  // neighbours.
  const cellCount = new Uint16Array(grid.size);
  const supportCount = new Uint16Array(grid.size);
  const ownCells = { has: (k: number) => k >= 0 && cellCount[k]! > 0 };
  const ownSupports = { has: (k: number) => k >= 0 && supportCount[k]! > 0 };
  const markedPath: Node[] = [];
  const mark = (n: Node, by: 1 | -1) => {
    const p = n.el.pos;
    const k = cellKey(p);
    cellCount[k] = cellCount[k]! + by;
    const below = cellKey([p[0], p[1] - 1, p[2]]);
    if (below >= 0) supportCount[below] = supportCount[below]! + by;
    n.marked = by === 1;
  };
  const fillOwn = (last: Node | undefined) => {
    const added: Node[] = [];
    let x = last;
    for (; x && !x.marked; x = x.parent) added.push(x);
    while (markedPath.length && markedPath[markedPath.length - 1] !== x) mark(markedPath.pop()!, -1);
    for (let i = added.length - 1; i >= 0; i--) {
      mark(added[i]!, 1);
      markedPath.push(added[i]!);
    }
  };

  /**
   * The checks on an element that do not depend on the cell its signal goes to next: run once per expanded node
   * (`validNext` adds the rest). The path before the element is in ownCells and ownSupports.
   */
  const validBase = (el: LevelElement): boolean => {
    const p = el.pos;
    const sup = add(p, DOWN);
    if (!free(p) && !eq(p, start)) return false;
    const onTarget = eq(sup, target);
    if (!free(sup) && !ownSupports.has(cellKey(sup)) && !usableSupport(sup) && !onTarget) return false;
    const pk = cellKey(p);
    if (ownCells.has(pk) || ownSupports.has(pk)) return false;
    // The support (powered by dust or holding a repeater) touches nothing that reacts. A support that does not
    // conduct (the observer feeding the wire) passes no power on.
    const conducts = foreign(sup) ? isSolid(sup) : true;
    if (el.kind === "dust" && !onTarget && conducts && !(world.sourceBlock && eq(sup, world.sourceBlock))) {
      for (const d of HORIZONTAL_DOWN) {
        const n = add(sup, DIR_VECTORS[d]);
        // Dust is the one neighbour a weakly powered block leaves alone: a wire may bridge another wire's dust
        if (reacts(n) && !(isWire(n) && !avoid.has(cellKey(n)))) return false;
      }
    }
    if (el.kind === "repeater") {
      // Nothing foreign locks it from the side
      for (const d of HORIZONTAL) {
        if (d === el.towards || d === OPPOSITE[el.towards]) continue;
        const n = add(p, DIR_VECTORS[d]);
        const b = foreign(n);
        if (b && (b.id === "minecraft:repeater" || b.id === "minecraft:comparator") && b.facing === d) return false;
      }
      return true;
    }
    // Dust: no foreign power in (the start cell is meant to be powered)
    return eq(p, start) || !powered(p);
  };

  /** The checks on a dust element that depend on both neighbours: `prev` (or the source) and `next` */
  const validNext = (el: LevelElement, prev: Vec3 | undefined, next: Vec3): boolean => {
    if (el.kind === "repeater") return true;
    const p = el.pos;
    const nextKey = cellKey(next);
    const prevKey = prev ? cellKey(prev) : sourceCell;
    const allowed = (k: number) => k === nextKey || k === prevKey;
    const roofed = isSolid(add(p, UP));
    for (const d of HORIZONTAL) {
      const n = add(p, DIR_VECTORS[d]);
      if (allowed(cellKey(n))) continue;
      // No connection to foreign or own dust/components beside, above-diagonal or below-diagonal
      if (connectsTo(n, d) || ownCells.has(cellKey(n))) return false;
      const above = add(n, UP);
      if (!roofed && (isWire(above) || ownCells.has(cellKey(above))) && !allowed(cellKey(above))) return false;
      const under = add(n, DOWN);
      if (!isSolid(n) && (isWire(under) || ownCells.has(cellKey(under)))) {
        if (!allowed(cellKey(under))) return false;
      }
    }
    // Where this dust points: along its line (or everywhere for a lone end): nothing that reacts there
    const pointed: Vec3[] = [];
    const conn = [prev, next].filter((x): x is Vec3 => !!x && x[1] === p[1]);
    if (conn.length === 1) pointed.push(add(p, sub(p, conn[0]!)));
    if (conn.length === 0) for (const d of HORIZONTAL) pointed.push(add(p, DIR_VECTORS[d]));
    for (const c of pointed) if (!allowed(cellKey(c)) && reacts(c)) return false;
    return true;
  };

  // Every element costs at least 2, one per cell of distance
  const h = (p: Vec3) => 2 * (Math.abs(p[0] - target[0]) + Math.abs(p[1] - target[1]) + Math.abs(p[2] - target[2]) - 1);
  const open: Node[] = [];
  const push = (n: Node) => {
    // Binary heap on f
    open.push(n);
    let i = open.length - 1;
    while (i > 0) {
      const pi = (i - 1) >> 1;
      if (open[pi]!.f <= open[i]!.f) break;
      [open[pi], open[i]] = [open[i]!, open[pi]!];
      i = pi;
    }
  };
  const pop = (): Node | undefined => {
    const top = open[0];
    const last = open.pop();
    if (open.length && last) {
      open[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < open.length && open[l]!.f < open[m]!.f) m = l;
        if (r < open.length && open[r]!.f < open[m]!.f) m = r;
        if (m === i) break;
        [open[m], open[i]] = [open[i]!, open[m]!];
        i = m;
      }
    }
    return top;
  };
  // A state is dominated by one at the same place that got there no dearer with no less strength
  const seen = new Array<Array<{ g: number; out: number }> | undefined>(grid.size * 8);
  const add0 = (el: LevelElement, dir: HorizontalDir, out: number, g: number, parent: Node | undefined) => {
    const k = cellKey(el.pos) * 8 + (el.kind === "dust" ? 0 : 4) + DIR_INDEX[dir];
    const list = seen[k];
    if (list) {
      if (list.some((x) => x.g <= g && x.out >= out)) return;
      // Drop the states the new one dominates, in place
      let w = 0;
      for (const x of list) if (!(x.g >= g && x.out <= out)) list[w++] = x;
      list.length = w;
      list.push({ g, out });
    } else seen[k] = [{ g, out }];
    push({ el, dir, out, g, f: g + h(el.pos), parent });
  };

  // Start: dust in the start cell, or a repeater pointing away from a diode source
  if (free(start)) {
    for (const d of HORIZONTAL) add0({ pos: start, kind: "dust" }, d, strength0, 2, undefined);
    if (sourceDir) add0({ pos: start, kind: "repeater", towards: sourceDir, delay: 1 }, sourceDir, 15, 4, undefined);
  } else {
    return { ok: false, message: `wire: the start cell (${start.join(",")}) is occupied.` };
  }

  /**
   * The whole wire as it would be built: no element on a support or on a cell a dust stair needs free, and no
   * support where an element is (a support under the last dust once landed on an earlier dust of the same wire).
   */
  const consistent = (path: readonly Node[]): boolean => {
    const els = path.map((n) => key(n.el.pos));
    const supports = path.map((n) => add(n.el.pos, DOWN)).filter((p) => free(p) && !eq(p, target)).map(key);
    const clear: string[] = [];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!.el.pos;
      const b = path[i]!.el.pos;
      if (b[1] > a[1]) clear.push(key(add(a, UP)));
      if (b[1] < a[1]) clear.push(key(add(b, UP)));
    }
    const built = new Set([...els, ...supports]);
    return built.size === els.length + new Set(supports).size && !clear.some((c) => built.has(c));
  };

  let nodes = 0;
  while (open.length && nodes < maxNodes) {
    const cur = pop()!;
    nodes++;
    const prevPos = cur.parent?.el.pos;
    // Every check below is on the current element, with the path before it
    fillOwn(cur.parent);
    const base = validBase(cur.el);
    const nextTried = new Map<number, boolean>();
    const valid = (next: Vec3) => {
      if (!base) return false;
      const k = cellKey(next);
      let ok = nextTried.get(k);
      if (ok === undefined) nextTried.set(k, (ok = validNext(cur.el, prevPos, next)));
      return ok;
    };
    // Goal: this element points into the target
    const towards = (d: HorizontalDir) => eq(add(cur.el.pos, DIR_VECTORS[d]), target);
    // Dust points into the target if it runs straight at it. Dust that arrives by a stair has that one connection,
    // so it is a line along the stair's direction too, not a cross: it points into the target only straight ahead
    const ahead = (d: HorizontalDir) => !!prevPos && cur.el.pos[0] - prevPos[0] === DIR_VECTORS[d][0] && cur.el.pos[2] - prevPos[2] === DIR_VECTORS[d][2];
    const aim =
      cur.el.kind === "repeater"
        ? cur.el.towards
        : HORIZONTAL.find((d) => towards(d) && (prevPos ? ahead(d) : !sourceDir || sourceDir === d));
    if (aim && towards(aim) && cur.out >= 1 && targetQuiet(cur.el.pos, cur.el.kind) && valid(target) && consistent(pathOf(cur))) {
      return finish(pathOf(cur), opts.minDelayTicks ?? 0);
    }
    // Or dust lying on the target powers it from above
    if (cur.el.kind === "dust" && eq(cur.el.pos, add(target, UP)) && cur.out >= 1 && targetQuiet(cur.el.pos, cur.el.kind) && valid(add(cur.el.pos, DIR_VECTORS[cur.dir])) && consistent(pathOf(cur))) {
      return finish(pathOf(cur), opts.minDelayTicks ?? 0);
    }
    // Or dust lying on a block beside the target: that block is powered and activates the target, which stays an
    // unpowered block itself
    if (cur.el.kind === "dust" && cur.out >= 1 && targetActivated) {
      const sup = add(cur.el.pos, DOWN);
      const beside = HORIZONTAL.some((d) => eq(add(sup, DIR_VECTORS[d]), target)) || eq(add(sup, DOWN), target);
      const solid = free(sup) || usableSupport(sup);
      if (beside && solid && !eq(sup, target) && valid(sup) && consistent(pathOf(cur))) {
        return finish(pathOf(cur), opts.minDelayTicks ?? 0);
      }
    }
    const moves: Array<{ el: LevelElement; dir: HorizontalDir; out: number; cost: number }> = [];
    const dirs = cur.el.kind === "repeater" ? [cur.el.towards] : HORIZONTAL.filter((d) => !prevPos || !eq(add(cur.el.pos, DIR_VECTORS[d]), prevPos));
    for (const d of dirs) {
      const flat = add(cur.el.pos, DIR_VECTORS[d]);
      if (cur.el.kind === "repeater" || cur.out >= 2) moves.push({ el: { pos: flat, kind: "dust" }, dir: d, out: cur.el.kind === "repeater" ? 15 : cur.out - 1, cost: 2 });
      moves.push({ el: { pos: flat, kind: "repeater", towards: d, delay: 1 }, dir: d, out: 15, cost: 4 });
      if (cur.el.kind === "dust" && cur.out >= 2) {
        // Up: the next dust sits on a block beside this one; nothing solid above this dust
        const up = add(flat, UP);
        if (free(add(cur.el.pos, UP))) moves.push({ el: { pos: up, kind: "dust" }, dir: d, out: cur.out - 1, cost: 3 });
        // Down: the cell beside stays air
        const down = add(flat, DOWN);
        if (free(flat)) moves.push({ el: { pos: down, kind: "dust" }, dir: d, out: cur.out - 1, cost: 3 });
      }
    }
    for (const m of moves) {
      if (!inBox(m.el.pos)) continue;
      if (eq(m.el.pos, target)) continue;
      // Dust on top of the target: its support is the target itself
      if (eq(m.el.pos, add(target, UP)) && m.el.kind === "dust") {
        if (!valid(m.el.pos)) continue;
        add0(m.el, m.dir, m.out, cur.g + m.cost, cur);
        continue;
      }
      // Validate the current element now that its successor is known, and the new one as far as possible
      if (!valid(m.el.pos)) continue;
      if (!free(m.el.pos)) continue;
      add0(m.el, m.dir, m.out, cur.g + m.cost, cur);
    }
  }
  return { ok: false, message: nodes >= maxNodes ? `wire: no route within ${maxNodes} nodes.` : "wire: no route (blocked, or every way would touch foreign redstone)." };

  function finish(path: readonly Node[], minDelay: number): WireResult {
    let elements = path.map((n) => n.el);
    // Supports to place: not where a block already carries the element
    const supports = elements.map((e) => add(e.pos, DOWN)).filter((p) => free(p) && !eq(p, target));
    const clear: Vec3[] = [];
    for (let i = 1; i < elements.length; i++) {
      const a = elements[i - 1]!.pos;
      const b = elements[i]!.pos;
      if (b[1] > a[1]) clear.push(add(a, UP));
      if (b[1] < a[1]) clear.push(add(b, UP));
    }
    const ticks = (els: readonly WireElement[]) => els.reduce((t, e) => t + (e.kind === "repeater" ? 2 * e.delay : 0), 0);
    // Delay: first lengthen repeaters, then turn straight dust into repeaters
    const raise = () => {
      for (let i = 0; i < elements.length && ticks(elements) < minDelay; i++) {
        const e = elements[i]!;
        if (e.kind === "repeater" && e.delay < 4) {
          elements = elements.map((x, j) => (j === i ? { ...e, delay: Math.min(4, e.delay + Math.ceil((minDelay - ticks(elements)) / 2)) as 1 | 2 | 3 | 4 } : x));
        }
      }
    };
    raise();
    for (let i = 1; i < elements.length - 1 && ticks(elements) < minDelay; i++) {
      const e = elements[i]!;
      const a = elements[i - 1]!.pos;
      const c = elements[i + 1]!.pos;
      if (e.kind !== "dust" || a[1] !== e.pos[1] || c[1] !== e.pos[1]) continue;
      const d = HORIZONTAL.find((x) => eq(sub(e.pos, a), DIR_VECTORS[x]) && eq(sub(c, e.pos), DIR_VECTORS[x]));
      if (!d) continue;
      elements = elements.map((x, j) => (j === i ? { pos: e.pos, kind: "repeater" as const, towards: d, delay: 1 as const } : x));
      raise();
    }
    if (ticks(elements) < minDelay) return { ok: false, message: `wire: the shortest wire delays ${ticks(elements)} game ticks, ${minDelay} asked for – too short a path for that delay.` };
    // Strength at the target
    let s = strength0;
    for (const e of elements) s = e.kind === "repeater" ? 15 : e === elements[0] ? s : s - 1;
    return { ok: true, elements, supports, clear, delayTicks: ticks(elements), strength: s };
  }
}
