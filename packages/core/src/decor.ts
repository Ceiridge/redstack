/**
 * Decoration: a few extra blocks where people look, in the palette's blocks. It is optional and small: a framed
 * floor around the AFK player, a lantern at each place people look (the light also stops mobs spawning there) and a
 * trim along the edge of the front face: the side of the build's box that the places people look are nearest to.
 *
 * Rules, so that decoration never changes how a farm works and never makes it bigger:
 * - Only empty cells inside the build's bounding box (the room is dug out anyway).
 * - Never in cells kept clear, in port cells, in cells that redstone powers, next to a redstone component or a
 *   sculk sensor, next to a slime or honey block (a moving machine would drag it along), or right above a container
 *   or hopper (it would close a chest and stop items falling in).
 * - Floors and trim only from the palette's opaque roles, lights only lanterns (on a block or the ground under the box, or hanging
 *   under a full block where nothing near can carry one); neither occludes vibrations.
 * - At most `budget` × the number of blocks (default 10 %). Lights come first, then the floor, then the trim; the trim
 *   grows edge by edge (bottom, then the sides, then the top), each edge whole or not at all: it never stops halfway
 *   along an edge, and never hangs a top edge without its sides.
 * Confirm a decorated design with its game test like any other change.
 */

import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { behaviourOf } from "./block-classes.js";
import { type BlockSpec, REDSTONE_RELEVANT } from "./blocks.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type Dir, type Vec3, add, key, rotateVec } from "./geometry.js";
import { namespaced } from "./materials.js";
import type { Palette } from "./palette.js";
import { isContainer, poweredCells } from "./routing.js";

export interface DecorOptions {
  /** Extra blocks at most, as a share of the build's blocks (default 0.1) */
  readonly budget?: number;
  /** Half the width of the framed floor around the AFK player (default 2: a 5 × 5 floor) */
  readonly apronRadius?: number;
}

const ALL: readonly Dir[] = ["north", "east", "south", "west", "up", "down"];
/** Blocks that react to a neighbour (vibrations, items falling in) or drag it along (sticky blocks of a machine) */
const SENSITIVE = /sculk_sensor|copper_bulb|^minecraft:hopper$|slime_block|honey_block/;

/** The build's bounding box (blocks and cells kept clear): the room that is dug out. */
export interface Box {
  readonly lo: Vec3;
  readonly hi: Vec3;
}

export function buildBox(a: ResolvedAssembly): Box {
  const lo: number[] = [Infinity, Infinity, Infinity];
  const hi: number[] = [-Infinity, -Infinity, -Infinity];
  const grow = (p: Vec3) => p.forEach((v, i) => ((lo[i] = Math.min(lo[i]!, v)), (hi[i] = Math.max(hi[i]!, v))));
  for (const b of a.blocks.values()) grow(b.pos);
  for (const c of a.clear.values()) grow(c.pos);
  return { lo: [lo[0]!, lo[1]!, lo[2]!], hi: [hi[0]!, hi[1]!, hi[2]!] };
}

/** A side of the box: the plane x = lo/hi (axis 0) or z = lo/hi (axis 2) */
export interface Face {
  readonly dir: "north" | "east" | "south" | "west";
  readonly axis: 0 | 2;
  readonly at: number;
}

const SIDES: ReadonlyArray<Face["dir"]> = ["north", "east", "south", "west"];

function faceOf(box: Box, dir: Face["dir"]): Face {
  if (dir === "north") return { dir, axis: 2, at: box.lo[2] };
  if (dir === "south") return { dir, axis: 2, at: box.hi[2] };
  if (dir === "west") return { dir, axis: 0, at: box.lo[0] };
  return { dir, axis: 0, at: box.hi[0] };
}

/**
 * The front: the vertical side of the box that the places people look are nearest to. Each place votes for its
 * nearest side; most votes win, then the smaller summed distance, then north, east, south, west.
 */
export function frontFace(box: Box, views: readonly Vec3[]): Face | undefined {
  if (!views.length) return undefined;
  const faces = SIDES.map((d) => faceOf(box, d));
  const dist = (f: Face, v: Vec3) => Math.abs(v[f.axis] - f.at);
  const votes = faces.map(() => 0);
  const sums = faces.map((f) => views.reduce((s, v) => s + dist(f, v), 0));
  for (const v of views) {
    const ds = faces.map((f) => dist(f, v));
    votes[ds.indexOf(Math.min(...ds))]!++;
  }
  const order = faces.map((_, i) => i).sort((i, j) => votes[j]! - votes[i]! || sums[i]! - sums[j]! || i - j);
  return faces[order[0]!];
}

/**
 * The edges of a face, in the order the trim takes them: bottom, the two sides, top. Corners belong to the bottom
 * and top edges.
 */
export function faceEdges(box: Box, f: Face): { readonly bottom: Vec3[]; readonly sides: Vec3[]; readonly top: Vec3[]; readonly corners: Vec3[] } {
  const b = f.axis === 0 ? 2 : 0;
  const cell = (along: number, y: number): Vec3 => (f.axis === 0 ? [f.at, y, along] : [along, y, f.at]);
  const bottom: Vec3[] = [];
  const top: Vec3[] = [];
  const sides: Vec3[] = [];
  for (let u = box.lo[b]!; u <= box.hi[b]!; u++) {
    bottom.push(cell(u, box.lo[1]));
    if (box.hi[1] > box.lo[1]) top.push(cell(u, box.hi[1]));
  }
  for (let y = box.lo[1] + 1; y < box.hi[1]; y++) {
    sides.push(cell(box.lo[b]!, y));
    if (box.hi[b]! > box.lo[b]!) sides.push(cell(box.hi[b]!, y));
  }
  const ends = box.hi[b]! > box.lo[b]! ? [box.lo[b]!, box.hi[b]!] : [box.lo[b]!];
  const corners = ends.flatMap((u) => (box.hi[1] > box.lo[1] ? [cell(u, box.lo[1]), cell(u, box.hi[1])] : [cell(u, box.lo[1])]));
  return { bottom, sides, top, corners };
}

/** Cells decoration may use, given the design as it is. */
export function decorFreeCells(a: ResolvedAssembly): (p: Vec3) => boolean {
  const { lo, hi } = buildBox(a);
  const ports = new Set<string>();
  for (const i of a.instances.values()) for (const port of i.ports.values()) for (const c of port.absCells) ports.add(key(c));
  // Item frames hang in empty cells: decoration keeps out of them
  for (const f of a.frames ?? []) ports.add(key(f.at));
  const powered = poweredCells(a.blocks.values(), { pulses: true });
  const idAt = (p: Vec3) => a.blocks.get(key(p))?.block.id;
  return (p: Vec3) => {
    if (p.some((v, i) => v < lo[i]! || v > hi[i]!)) return false;
    const k = key(p);
    if (a.blocks.has(k) || a.clear.has(k) || ports.has(k) || powered.has(k)) return false;
    for (const d of ALL) {
      const id = idAt(add(p, DIR_VECTORS[d]));
      if (id && (REDSTONE_RELEVANT.has(id) || SENSITIVE.test(id))) return false;
    }
    const below = idAt(add(p, DIR_VECTORS.down));
    return !(below && (isContainer(below) || below === "minecraft:hopper"));
  };
}

/** The assembly with decoration in the palette's blocks; an info finding says how many blocks it added. */
export function applyDecor(a: ResolvedAssembly, palette: Palette, opts: DecorOptions = {}): ResolvedAssembly {
  const budget = Math.max(4, Math.ceil((opts.budget ?? 0.1) * a.blocks.size));
  const radius = opts.apronRadius ?? 2;
  const views = [...a.instances.values()].flatMap((i) => (i.template.viewpoints ?? []).map((v) => ({ kind: v.kind, at: add(i.origin, rotateVec(v.at, i.rotation)) })));
  const free = decorFreeCells(a);
  const added = new Map<string, ResolvedBlock>();
  const place = (p: Vec3, id: string, role?: string, props: BlockSpec["props"] = {}) => {
    if (added.size >= budget || added.has(key(p)) || !free(p)) return false;
    added.set(key(p), { pos: p, block: { id: namespaced(id), props, ...(role ? { role } : {}) }, instanceId: "decor" });
    return true;
  };
  // Below the box is the ground the room is dug into
  const box = buildBox(a);
  const ground = box.lo[1] - 1;
  const solidAt = (p: Vec3) => {
    if (p[1] === ground) return true;
    const b = a.blocks.get(key(p)) ?? added.get(key(p));
    return !!b && !/lantern|carpet|torch|wire|rail|plate|_sign|button|lever/.test(b.block.id);
  };

  // A lantern hangs only from a full block
  const fullAt = (p: Vec3) => {
    const b = a.blocks.get(key(p)) ?? added.get(key(p));
    return !!b && behaviourOf(b.block.id)?.class === "opaque";
  };

  // One lantern near each place people look, on something solid, two blocks away, unless one is near already.
  // Lanterns go first (on what is built), the floor takes the rest of the budget, then lanterns that still lack
  // a stand go onto the new floor, or hang under a full block where nothing can carry one (a hub in the air).
  const lanterns: Vec3[] = [];
  const light = (v: { at: Vec3 }, hang: boolean) => {
    if (lanterns.some((l) => Math.hypot(l[0] - v.at[0], l[1] - v.at[1], l[2] - v.at[2]) <= 4)) return;
    const spots: Vec3[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) spots.push([v.at[0] + dx, v.at[1] + dy, v.at[2] + dz]);
    const dist = (p: Vec3) => Math.abs(Math.hypot(p[0] - v.at[0], p[2] - v.at[2]) - 2) + Math.abs(p[1] - v.at[1]);
    spots.sort((x, y) => dist(x) - dist(y));
    const standing = spots.find((p) => solidAt(add(p, DIR_VECTORS.down)) && place(p, palette.light ?? "lantern"));
    const hanging = standing ?? (hang ? spots.find((p) => fullAt(add(p, DIR_VECTORS.up)) && place(p, palette.light ?? "lantern", undefined, { hanging: true })) : undefined);
    if (hanging) lanterns.push(hanging);
  };
  for (const v of views) light(v, false);

  // A framed floor around each AFK player, nearest cells first: the frame on the edge, the floor inside
  const floor = palette.roles["floor"]?.block;
  const frame = palette.roles["frame"]?.block ?? palette.roles["accent"]?.block;
  for (const v of views.filter((x) => x.kind === "player")) {
    const cells: Vec3[] = [];
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) cells.push([v.at[0] + dx, v.at[1] - 1, v.at[2] + dz]);
    const ring = (p: Vec3) => Math.max(Math.abs(p[0] - v.at[0]), Math.abs(p[2] - v.at[2]));
    cells.sort((p, q) => ring(p) - ring(q));
    for (const p of cells) {
      const edge = ring(p) === radius;
      const id = edge ? frame : floor;
      if (id) place(p, id, edge ? "frame" : "floor");
    }
  }
  for (const v of views) light(v, true);

  // Trim along the front face's edge: the frame block, the accent on the corners. It grows edge by edge from the
  // bottom (sill, sides, top), each edge whole or not at all; cells that are built or not free stay as they are.
  const front = frontFace(box, views.map((v) => v.at));
  let trim = 0;
  if (front && frame) {
    const edges = faceEdges(box, front);
    const corner = new Set(edges.corners.map(key));
    const accent = palette.roles["accent"]?.block;
    for (const edge of [edges.bottom, edges.sides, edges.top]) {
      const cells = edge.filter((p) => !added.has(key(p)) && free(p));
      if (added.size + cells.length > budget) break;
      for (const p of cells) {
        const id = corner.has(key(p)) && accent ? accent : frame;
        if (place(p, id, id === accent ? "accent" : "frame")) trim++;
      }
    }
  }

  const info: Diagnostic = { severity: "info", code: "decor", message: `Decoration: ${added.size} blocks added (budget ${budget}), near ${views.length} place(s) people look${front ? `; trim on the ${front.dir} face: ${trim}` : ""}.` };
  return { ...a, blocks: new Map([...a.blocks, ...added]), diagnostics: [...a.diagnostics, info] };
}
