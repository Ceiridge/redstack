/**
 * Decoration: a few extra blocks where people look, in the palette's blocks. It is optional and small: a framed
 * floor around the AFK player and a lantern at each place people look (the light also stops mobs spawning there).
 *
 * Rules, so that decoration never changes how a farm works and never makes it bigger:
 * - Only empty cells inside the build's bounding box (the room is dug out anyway).
 * - Never in cells kept clear, in port cells, in cells that redstone powers, next to a redstone component or a
 *   sculk sensor, or right above a container or hopper (it would close a chest and stop items falling in).
 * - Floors only from the palette's opaque roles, lights only lanterns; neither occludes vibrations.
 * - At most `budget` × the number of blocks (default 10 %).
 * Confirm a decorated design with its game test like any other change.
 */

import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { REDSTONE_RELEVANT } from "./blocks.js";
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
const SENSITIVE = /sculk_sensor|copper_bulb|^minecraft:hopper$/;

/** Cells decoration may use, given the design as it is. */
export function decorFreeCells(a: ResolvedAssembly): (p: Vec3) => boolean {
  const lo: number[] = [Infinity, Infinity, Infinity];
  const hi: number[] = [-Infinity, -Infinity, -Infinity];
  const grow = (p: Vec3) => p.forEach((v, i) => ((lo[i] = Math.min(lo[i]!, v)), (hi[i] = Math.max(hi[i]!, v))));
  for (const b of a.blocks.values()) grow(b.pos);
  for (const c of a.clear.values()) grow(c.pos);
  const ports = new Set<string>();
  for (const i of a.instances.values()) for (const port of i.ports.values()) for (const c of port.absCells) ports.add(key(c));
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
  const place = (p: Vec3, id: string, role?: string) => {
    if (added.size >= budget || added.has(key(p)) || !free(p)) return false;
    added.set(key(p), { pos: p, block: { id: namespaced(id), props: {}, ...(role ? { role } : {}) }, instanceId: "decor" });
    return true;
  };
  const solidAt = (p: Vec3) => {
    const b = a.blocks.get(key(p)) ?? added.get(key(p));
    return !!b && !/lantern|carpet|torch|wire|rail|plate|_sign|button|lever/.test(b.block.id);
  };

  // One lantern near each place people look, on something solid, two blocks away, unless one is near already.
  // Lanterns go first (on what is built), the floor takes the rest of the budget, then lanterns that still lack
  // a stand go onto the new floor.
  const lanterns: Vec3[] = [];
  const light = (v: { at: Vec3 }) => {
    if (lanterns.some((l) => Math.hypot(l[0] - v.at[0], l[1] - v.at[1], l[2] - v.at[2]) <= 4)) return;
    const spots: Vec3[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) spots.push([v.at[0] + dx, v.at[1] + dy, v.at[2] + dz]);
    const dist = (p: Vec3) => Math.abs(Math.hypot(p[0] - v.at[0], p[2] - v.at[2]) - 2) + Math.abs(p[1] - v.at[1]);
    for (const p of spots.sort((x, y) => dist(x) - dist(y))) {
      if (solidAt(add(p, DIR_VECTORS.down)) && place(p, palette.light ?? "lantern")) {
        lanterns.push(p);
        return;
      }
    }
  };
  for (const v of views) light(v);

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
  for (const v of views) light(v);

  const info: Diagnostic = { severity: "info", code: "decor", message: `Decoration: ${added.size} blocks added (budget ${budget}), near ${views.length} place(s) people look.` };
  return { ...a, blocks: new Map([...a.blocks, ...added]), diagnostics: [...a.diagnostics, info] };
}
