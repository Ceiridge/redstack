import { type ResolvedAssembly, flatten } from "./assembly.js";
import { B, type BlockSpec } from "./blocks.js";
import { behaviourOf } from "./block-classes.js";
import { type ComponentBuilder } from "./component.js";
import { DIR_VECTORS, type Vec3, add, isDir, key } from "./geometry.js";
import { M, type MaterialSlot } from "./materials.js";

/** Snapshot placement, including generated transport. Refresh after adding machinery. */
export function operatorArea(f: ComponentBuilder) {
  const snapshot = () => flatten(f.finish("draft", {}), f.name, f.env);
  const core = snapshot();
  const taken = new Set([...core.blocks.keys(), ...core.clear.keys()]);
  const place = (p: Vec3, block: BlockSpec | MaterialSlot) => {
    if (taken.has(key(p))) return false;
    f.block(block).at(p);
    taken.add(key(p));
    return true;
  };
  const refresh = () => {
    const r = snapshot();
    for (const k of r.blocks.keys()) taken.add(k);
    for (const k of r.clear.keys()) taken.add(k);
  };
  const occupy = (build: (p: ComponentBuilder) => void) => {
    build(f);
    refresh();
  };
  const floor = ([x0, y, z0]: Vec3, [x1, z1]: readonly [number, number], role = M.floor) => {
    refresh();
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) place([x, y, z], role);
  };
  const light = (at: Vec3) => {
    const base = add(at, [0, -1, 0]);
    if (taken.has(key(at)) || taken.has(key(base))) throw new Error(`Leave room for the light at ${key(at)} and its support.`);
    place(base, M.frame);
    place(at, B.of("lantern", { hanging: false, waterlogged: false }));
  };
  return { core, occupy, place, floor, light };
}

/** Share the survival click point with the game backend. Wall controls sit against their support. */
export function useAim(a: ResolvedAssembly, at: Vec3, from: Vec3): Vec3 {
  const { face, facing } = a.blocks.get(key(at))?.block.props ?? {};
  const dy = face === "floor" ? 0.15 : face === "ceiling" ? 0.85 : 0.5;
  const side = face === "wall" && typeof facing === "string" && isDir(facing) ? DIR_VECTORS[facing] : undefined;
  const shift = (i: 0 | 2) => !side ? 0 : side[i] ? -side[i] * 0.4375 : Math.sign(from[i] - at[i]) * 0.15;
  return add(at, [0.5 + shift(0), dy, 0.5 + shift(2)]);
}

/** Split the ray at the edges of the hopper rim. The opening above the basin stays clear. */
function hitsRim(eye: Vec3, d: readonly number[], cell: Vec3, start: number, end: number) {
  const cuts = [start, end];
  for (const axis of [0, 1, 2] as const) {
    if (!d[axis]) continue;
    for (const edge of axis === 1 ? [10, 11] : [2, 14]) {
      const t = (cell[axis] + edge / 16 - eye[axis]) / d[axis]!;
      if (t > start && t < end) cuts.push(t);
    }
  }
  cuts.sort((a, b) => a - b);
  for (let i = 1; i < cuts.length; i++) {
    const t = (cuts[i - 1]! + cuts[i]!) / 2;
    const pos = (axis: 0 | 1 | 2) => (eye[axis] + d[axis]! * t - cell[axis]) * 16;
    if (pos(1) >= 10 && (pos(1) < 11 || pos(0) < 2 || pos(0) > 14 || pos(2) < 2 || pos(2) > 14)) return true;
  }
  return false;
}

/** Search a connected single-level aisle. Partial blocks still need the in-game click test. */
export function operatorSpot(a: ResolvedAssembly, opts: {
  entry: Vec3; targets: readonly (Vec3 | { aim: Vec3 })[]; reach?: number; avoidPickup?: readonly Vec3[]; standingSpace?: readonly [number, number];
}): Vec3 {
  const at = (p: Vec3) => a.blocks.get(key(p))?.block;
  const solid = (p: Vec3) => !!behaviourOf(at(p)?.id ?? "");
  const clear = (p: Vec3) => solid(add(p, [0, -1, 0])) && (!at(p) || at(p)?.id === "minecraft:redstone_wire")
    && !at(add(p, [0, 1, 0])) && !opts.avoidPickup?.some(q => Math.abs(q[0] - p[0]) <= 1 &&
      Math.abs(q[2] - p[2]) <= 1 && q[1] >= p[1] - 1 && q[1] <= p[1] + 2);
  const [width, depth] = opts.standingSpace ?? [1, 1];
  if (![width, depth].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Specify a positive standing area.");
  const targets = opts.targets.map(target => {
    const end = "aim" in target ? target.aim : add(target, [0.5, 0.5, 0.5]);
    const p: Vec3 = [Math.floor(end[0]), Math.floor(end[1]), Math.floor(end[2])];
    const b = at(p);
    if (!b || (b.id.endsWith("chest") && behaviourOf(at(add(p, [0, 1, 0]))?.id ?? "")?.class === "opaque")) {
      throw new Error(`Check the target and chest lid at ${key(p)}.`);
    }
    const control = !("aim" in target) && (b.id === "minecraft:lever" || b.id.endsWith("_button"));
    return { cell: key(p), aim: (from: Vec3) => control ? useAim(a, p, from) : end };
  });
  const queue = [opts.entry], seen = new Set<string>();
  let best: Vec3 | undefined, cost = Infinity;
  for (const p of queue) {
    if (seen.has(key(p))) continue;
    seen.add(key(p));
    if (!clear(p)) continue;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]] as const) queue.push(add(p, d));
    let fits = true;
    for (let x = 0; x < width; x++) for (let z = 0; z < depth; z++) fits &&= clear(add(p, [x, 0, z]));
    if (!fits) continue;
    const eye = add(p, [0.5, 1.62, 0.5]);
    const distances = targets.map(({ cell, aim }) => {
      const end = aim(p);
      const d = end.map((v, i) => v - eye[i]!);
      const length = Math.hypot(...d);
      if (length > (opts.reach ?? 4.5)) return Infinity;
      // Sample each interval between crossings, including short diagonal clips of a cube.
      const crossings = [0, 1];
      eye.forEach((v, i) => {
        const w = end[i]!;
        for (let n = Math.floor(Math.min(v, w)) + 1; n < Math.max(v, w); n++) crossings.push((n - v) / d[i]!);
      });
      crossings.sort((a, b) => a - b);
      for (let j = 1; j < crossings.length; j++) {
        if (crossings[j] === crossings[j - 1]) continue;
        const t = (crossings[j]! + crossings[j - 1]!) / 2;
        const k = eye.map((v, i) => Math.floor(v + d[i]! * t)).join();
        if (k === cell) break;
        const hit = a.blocks.get(k);
        if (hit && (behaviourOf(hit.block.id) || (hit.block.id === "minecraft:hopper" &&
            hitsRim(eye, d, hit.pos, crossings[j - 1]!, crossings[j]!)))) return Infinity;
      }
      return length;
    });
    const score = Math.max(0, ...distances);
    if (score < cost) { cost = score; best = p; }
  }
  if (!best) throw new Error("No reachable operator spot. Check entry, sight lines, standing space and pickup paths.");
  return best;
}
