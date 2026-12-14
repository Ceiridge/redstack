import { behaviourOf } from "./block-classes.js";
import { B, type BlockSpec } from "./blocks.js";
import { type HorizontalDir, type Vec3, DIR_VECTORS, add, eq, key } from "./geometry.js";
import { M, namespaced } from "./materials.js";
import type { RoutingWorld } from "./routing.js";

/** The receiving hopper already occupies the last floor cell. */
export interface WaterChannel {
  blocks: { pos: Vec3; block: BlockSpec }[];
  clear: Vec3[];
  receiver: Vec3;
  /** Priority taps in flow order, before the final receiver. */
  taps: readonly Vec3[];
  bends: number;
  drops: number;
  signs: number;
  length: number;
}

/** One id for both parts, or a block with its material role for each part. */
export type ChannelBlocks = string | { readonly floor: BlockSpec; readonly wall: BlockSpec };

const sides = ["north", "south", "east", "west"] as const;
const { up, down } = DIR_VECTORS;
const reach = 7;
const searchBudget = 50_000;

interface Cell {
  readonly pos: Vec3;
  readonly kind: "source" | "flow" | "sign" | "step";
  /** Horizontal distance since the last source or step. A sign is dry. */
  readonly run: number;
  readonly passed: number;
  readonly cost: number;
  readonly dir?: HorizontalDir;
  readonly parent?: Cell;
}

/** No crossings or side contacts: they bypass joints and let water run backwards. */
function touchesEarlierRun(cur: Cell, next: Vec3): boolean {
  for (let n = cur.parent; n; n = n.parent) {
    if (Math.abs(n.pos[0] - next[0]) + Math.abs(n.pos[2] - next[2]) <= 1) return true;
  }
  return false;
}

/** Each neighbour must be available for either the lane or its wall, even at a bend. */
function clearance(world: RoutingWorld, start: Vec3, receivers: readonly Vec3[]) {
  const cache = new Map<string, boolean>();
  const outlets = new Set(receivers.flatMap((p) => {
    const target = world.pushTarget(p);
    return target ? [key(target)] : [];
  }));
  const floors = new Set(receivers.map(key));
  const free = (p: Vec3) => p.every((v, i) => v >= world.min[i]! && v <= world.max[i]!) &&
    !world.occupied(p) && !world.blockAt(p);
  return (pos: Vec3): boolean => {
    const k = key(pos);
    const cached = cache.get(k);
    if (cached !== undefined) return cached;
    const floor = add(pos, down);
    const above = add(pos, up);
    const feeder = world.pushTarget(above);
    // A powered floor next to the hopper can lock it. Keep its outlet open too.
    const beside = sides.some((d) => floors.has(key(add(floor, DIR_VECTORS[d]))));
    const fits = free(pos) && sides.every((d) => free(add(pos, DIR_VECTORS[d]))) &&
      (floors.has(key(floor)) || (free(floor) && !outlets.has(key(floor)) && !(beside && world.powered?.(floor)))) &&
      (eq(pos, start) || !feeder || !eq(feeder, pos)) && world.blockAt(above) !== "minecraft:water";
    cache.set(k, fits);
    return fits;
  };
}

/**
 * Bounded A* with integer cost buckets. Keep the heading and water state:
 * the shortest way to a cell may leave too little water to reach the next straight.
 * Pruning equivalent states ignores old footprints, so the search is heuristic.
 */
function search(start: Vec3, goal: Vec3, taps: readonly Vec3[], fits: (p: Vec3) => boolean): Cell[] | undefined {
  const open = new Map<number, Cell[]>();
  const best = new Map<string, number>();
  const waypoints = taps.map((p) => add(p, up));
  const order = new Map(waypoints.map((p, i) => [key(p), i]));
  // Include all later legs. Otherwise reaching a tap makes a good path look
  // more expensive than every possible detour on the preceding leg.
  const remaining = new Array<number>(waypoints.length + 1);
  remaining[waypoints.length] = 0;
  for (let i = waypoints.length - 1; i >= 0; i--) {
    const p = waypoints[i]!;
    const next = waypoints[i + 1] ?? goal;
    remaining[i] = remaining[i + 1]! + Math.abs(next[0] - p[0]) + Math.abs(next[2] - p[2]);
  }
  const state = (n: Cell) => `${key(n.pos)}:${n.dir}:${n.kind}:${n.run}:${n.passed}`;
  // Each remaining step adds at most seven cells. A dry joint adds nine
  // (sign, source and seven flowing cells). Include only unavoidable signs.
  const estimate = (n: Cell) => {
    const target = waypoints[n.passed] ?? goal;
    const dx = Math.abs(target[0] - n.pos[0]);
    const dz = Math.abs(target[2] - n.pos[2]);
    const available = reach - n.run + reach * (n.pos[1] - goal[1]);
    const distance = dx + dz + remaining[n.passed]!;
    const joints = Math.max(0, Math.ceil((distance - available) / (reach + 2)));
    const perpendicular = n.dir && (DIR_VECTORS[n.dir][0] === 0 ? dx : dz);
    return 8 * distance + joints + ((dx && dz) || perpendicular ? 2 : 0);
  };
  let rank = Infinity;
  const offer = (n: Cell) => {
    if (n.pos[1] < (waypoints[n.passed] ?? goal)[1]) return;
    const tap = order.get(key(n.pos));
    if (tap !== undefined) {
      // Shallow water can trap overflow in the bowl of a full hopper.
      if (tap !== n.passed || n.kind !== "flow" || n.run > 3) return;
      n = { ...n, passed: n.passed + 1 };
    }
    const id = state(n);
    if ((best.get(id) ?? Infinity) <= n.cost) return;
    best.set(id, n.cost);
    const priority = n.cost + estimate(n);
    rank = Math.min(rank, priority);
    const bucket = open.get(priority) ?? [];
    bucket.push(n);
    open.set(priority, bucket);
  };
  offer({ pos: start, kind: "source", run: 0, cost: 0, passed: 0 });
  let budget = searchBudget;
  while (open.size && budget-- > 0) {
    while (!open.has(rank)) rank++;
    const bucket = open.get(rank)!;
    const cur = bucket.pop()!;
    if (!bucket.length) open.delete(rank);
    if (cur.cost !== best.get(state(cur))) continue;
    if (eq(cur.pos, goal)) {
      if (cur.kind !== "flow" || cur.passed !== taps.length) continue;
      const path: Cell[] = [];
      for (let n: Cell | undefined = cur; n; n = n.parent) path.push(n);
      return path.reverse();
    }
    for (const dir of sides) {
      const turn = cur.dir !== undefined && cur.dir !== dir;
      if (turn && cur.kind !== "flow") continue;
      const pos = add(cur.pos, DIR_VECTORS[dir]);
      if (!fits(pos) || touchesEarlierRun(cur, pos)) continue;
      const cost = cur.cost + 8 + (turn ? 2 : 0);
      const next = { pos, cost, dir, parent: cur, passed: cur.passed };
      if (cur.kind === "sign") {
        offer({ ...next, kind: "source", run: 0 });
        continue;
      }
      if (!turn && cur.kind === "flow") {
        // Two straight moves into the sign and two out. Leave room to gain speed.
        if (cur.run >= 3) offer({ ...next, kind: "sign", run: -1, cost: cost + 1 });
        // Water must reach the upper lip. The lower cell starts a fresh run.
        if (cur.pos[1] > goal[1] && cur.run < reach) {
          const lower = add(pos, down);
          if (fits(lower)) offer({ ...next, pos: lower, kind: "step", run: 0 });
        }
      }
      if (cur.run < reach) offer({ ...next, kind: "flow", run: cur.run + 1 });
    }
  }
}

function build(path: Cell[], receiver: Vec3, taps: readonly Vec3[], floor: BlockSpec, wall: BlockSpec, sign: string): WaterChannel {
  const lane = new Map<string, Vec3>();
  const blocks = new Map<string, WaterChannel["blocks"][number]>();
  const clear: Vec3[] = [];
  let bends = 0, drops = 0, signs = 0;
  for (const { pos, dir, parent, kind } of path) {
    lane.set(key(pos), pos);
    if (parent?.dir && dir !== parent.dir) bends++;
    if (kind === "step") {
      drops++;
      const lip = add(pos, up);
      lane.set(key(lip), lip);
    }
    const below = add(pos, down);
    if (!eq(below, receiver) && !taps.some((t) => eq(t, below))) blocks.set(key(below), { pos: below, block: kind === "sign" ? B.of("packed_ice") : floor });
  }
  // The floor just before a step also closes the back of the lower run.
  for (const pos of lane.values()) {
    for (const dir of sides) {
      const side = add(pos, DIR_VECTORS[dir]);
      const k = key(side);
      if (!lane.has(k) && !blocks.has(k)) blocks.set(k, { pos: side, block: wall });
    }
  }
  // All supports first, then dry signs, then water. Backends can place with updates.
  for (const { pos, dir, kind } of path) {
    if (kind === "step") clear.push(add(pos, up));
    if (kind === "sign") {
      signs++;
      const facing = dir === "north" || dir === "south" ? "east" : "north";
      blocks.set(key(pos), { pos, block: B.of(sign, { facing, waterlogged: false }) });
    } else if (kind !== "source") clear.push(pos);
  }
  for (const { pos, kind } of path) if (kind === "source") blocks.set(key(pos), { pos, block: B.water() });
  return { receiver, taps, blocks: [...blocks.values()], clear, bends, drops, signs, length: path.length };
}

function foreignFeed(world: RoutingWorld, receiver: Vec3): boolean {
  if (world.pushersInto) return world.pushersInto(receiver).length > 0;
  return ([...sides, "up", "down"] as const).some((d) => {
    const target = world.pushTarget(add(receiver, DIR_VECTORS[d]));
    return target !== undefined && eq(target, receiver);
  });
}

/** Route loose items past ordered overflow taps to a final hopper. The box includes the walls and floor. */
export function planWaterChannel(world: RoutingWorld, start: Vec3, receiver: Vec3, solid: ChannelBlocks, sign = M.streamSign.default, taps: readonly Vec3[] = []): WaterChannel | undefined {
  const floor = typeof solid === "string" ? B.of(solid) : solid.floor;
  const wall = typeof solid === "string" ? B.of(solid) : solid.wall;
  const wood = /^minecraft:([a-z_]+)_wall_sign$/.exec(namespaced(sign))?.[1];
  if (!wood || !behaviourOf(`${wood}_planks`)) return;
  for (const block of [floor, wall]) {
    const type = behaviourOf(block.id);
    if (!type || ((block.role === M.floor.role || block.role === M.wall.role) && type.class !== "opaque")) return;
  }
  const goal = add(receiver, up);
  if (![...start, ...receiver].every(Number.isSafeInteger) || start[1] < goal[1]) return;
  if (start[0] === goal[0] && start[2] === goal[2]) return;
  const receivers = [...taps, receiver];
  if (new Set(receivers.map(key)).size !== receivers.length) return;
  let distance = 0;
  for (const [i, p] of receivers.entries()) {
    const previous = receivers[i - 1] ?? start;
    distance += Math.abs(previous[0] - p[0]) + Math.abs(previous[2] - p[2]);
    if (distance >= searchBudget) return;
    if (!p.every(Number.isSafeInteger) || p[1] < world.min[1] || p[1] > (receivers[i - 1]?.[1] ?? start[1] - 1)) return;
    if (world.blockAt(p) !== "minecraft:hopper" || world.powered?.(p) || foreignFeed(world, p)) return;
  }
  const above = add(start, up);
  const feeder = world.blockAt(above);
  if (feeder) {
    const target = world.pushTarget(above);
    if (feeder !== "minecraft:dropper" || !target || !eq(target, start)) return;
  }
  if (!feeder && above[1] > world.max[1]) return;
  const fits = clearance(world, start, receivers);
  if (!fits(goal) || !fits(start)) return;
  const path = search(start, goal, taps, fits);
  if (!path) return;
  const channel = build(path, receiver, taps, floor, wall, sign);
  if (!feeder) channel.clear.push(above);
  return channel;
}
