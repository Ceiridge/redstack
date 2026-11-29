import { REDSTONE_RELEVANT } from "./blocks.js";
import { DIR_VECTORS, OPPOSITE, type Dir, type Vec3, add, eq, key } from "./geometry.js";
import type { WireOptions, WireResult, WireWorld } from "./wiring.js";

const axes = [["west", "east"], ["down", "up"], ["north", "south"]] as const;
const directions = axes.flat();
const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;
type Element = { kind: "receiver"; pos: Vec3 } | { kind: "observer"; pos: Vec3; watching: Dir };

/**
 * Try the six shortest rectilinear paths. An iron trapdoor receives power at
 * the start and behind a conducting wall. An observer can watch the side of
 * the preceding observer at a bend. Its output still points straight ahead.
 */
export function observerWire(world: WireWorld, start: Vec3, target: Vec3, opts: WireOptions): WireResult {
  const avoid = new Set(opts.avoid?.map(key));
  const within = (p: Vec3) => p.every((n, i) => n >= world.min[i]! && n <= world.max[i]!);
  const occupied = (p: Vec3) => !within(p) || world.occupied(p) || avoid.has(key(p));
  const watched = (p: Vec3) => directions.some((dir) => {
    const b = world.blockAt(add(p, DIR_VECTORS[dir]));
    return b?.id === "minecraft:observer" && b.facing === OPPOSITE[dir];
  });
  const reacts = (p: Vec3) => {
    const b = world.blockAt(p);
    return avoid.has(key(p)) || (b && (REDSTONE_RELEVANT.has(b.id) || /door|lamp|gate|rail|bell|bulb|tnt/.test(b.id)));
  };
  const safeWall = (p: Vec3, before: Vec3, after: Vec3) => {
    const b = world.blockAt(p);
    // No block registry in core. Only relay through known passive full conductors.
    return b && /^minecraft:(stone|cobblestone|deepslate|cobbled_deepslate|bricks|stone_bricks|dirt|\w+_(planks|concrete|wool))$/.test(b.id)
      && !avoid.has(key(p)) && !world.powered(p) && directions.every((dir) => {
      const n = add(p, DIR_VECTORS[dir]);
      return eq(n, before) || eq(n, after) || !reacts(n);
    });
  };
  const distance = start.reduce((sum, n, i) => sum + Math.abs(n - target[i]!), 0);
  if (![...start, ...target].every(Number.isSafeInteger) || distance > (opts.maxNodes ?? 60_000)) {
    return { ok: false, message: "Observer wire: endpoints must be integer cells within the search budget." };
  }
  if (occupied(start) || watched(start)) return { ok: false, message: "Observer wire: the input receiver needs an unwatched free cell." };
  for (const order of orders) {
    const path: { pos: Vec3; dir: Dir }[] = [];
    let pos = start;
    for (const axis of order) {
      const dir = axes[axis][target[axis] > start[axis] ? 1 : 0];
      while (pos[axis] !== target[axis]) {
        pos = add(pos, DIR_VECTORS[dir]);
        path.push({ pos, dir });
      }
    }
    const elements: Element[] = [{ kind: "receiver", pos: start }];
    const clear: Vec3[] = [];
    let delayTicks = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const step = path[i]!;
      const next = path[i + 1]!;
      if (occupied(step.pos) || watched(step.pos)) break;
      elements.push({ kind: "observer", pos: step.pos, watching: OPPOSITE[step.dir] });
      delayTicks += 2;
      const output = add(step.pos, DIR_VECTORS[step.dir]);
      if (eq(output, target)) {
        if (delayTicks < (opts.minDelayTicks ?? 0)) break;
        return { ok: true, elements, delayTicks, strength: 15, supports: [], clear };
      }
      if (!occupied(output)) {
        if (!eq(output, next.pos)) clear.push(output);
        continue;
      }
      const receiver = path[i + 2];
      if (!eq(output, next.pos) || !receiver || receiver.dir !== step.dir || eq(receiver.pos, target)
          || occupied(receiver.pos) || watched(receiver.pos) || world.powered(receiver.pos) || !safeWall(output, step.pos, receiver.pos)) break;
      for (const dir of directions) {
        const neighbor = add(output, DIR_VECTORS[dir]);
        if (!occupied(neighbor) && !eq(neighbor, receiver.pos) && !eq(neighbor, step.pos)) clear.push(neighbor);
      }
      elements.push({ kind: "receiver", pos: receiver.pos });
      i += 2;
    }
  }
  return { ok: false, message: "Observer wire: no shortest axis-ordered route with the requested delay and safe outputs." };
}
