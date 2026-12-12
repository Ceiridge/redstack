/**
 * What makes a design big: the layers on the outside of its bounding box that hold few blocks but a large slice of
 * the box. A builder digs out and walks the whole box, so a layer with three blocks that adds a tenth of the volume
 * is where a redesign saves the most. Compactness is a goal of its own: a smaller farm is faster to build.
 */

import type { ResolvedAssembly } from "./assembly.js";
import type { Diagnostic } from "./diagnostics.js";
import { type Vec3, key } from "./geometry.js";

export interface ExtentLayer {
  /** "x min", "y max" … */
  readonly side: string;
  /** The layer's coordinate on that axis */
  readonly at: number;
  /** Blocks and kept-clear cells in the layer */
  readonly cells: number;
  /** Cells of the box that go away if the layer were empty */
  readonly boxCells: number;
  /** Top-level parts the layer's blocks belong to, with their counts */
  readonly parts: Readonly<Record<string, number>>;
}

export interface ExtentReport {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly volume: number;
  readonly blocks: number;
  /** Outer layers, the emptiest share of their slice first */
  readonly layers: readonly ExtentLayer[];
}

const AXES = ["x", "y", "z"] as const;

export function extentReport(a: ResolvedAssembly): ExtentReport {
  const cells = new Map<string, { pos: Vec3; part: string }>();
  for (const c of a.clear.values()) cells.set(key(c.pos), { pos: c.pos, part: "kept clear" });
  for (const b of a.blocks.values()) cells.set(key(b.pos), { pos: b.pos, part: b.instanceId.split("/")[0]! });
  const all = [...cells.values()];
  const min = [0, 1, 2].map((i) => Math.min(...all.map((c) => c.pos[i]!))) as unknown as Vec3;
  const max = [0, 1, 2].map((i) => Math.max(...all.map((c) => c.pos[i]!))) as unknown as Vec3;
  const size = [0, 1, 2].map((i) => max[i]! - min[i]! + 1);
  const volume = size[0]! * size[1]! * size[2]!;
  const layers: ExtentLayer[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const end of ["min", "max"] as const) {
      const at = end === "min" ? min[axis]! : max[axis]!;
      const inLayer = all.filter((c) => c.pos[axis] === at);
      const parts: Record<string, number> = {};
      for (const c of inLayer) parts[c.part] = (parts[c.part] ?? 0) + 1;
      layers.push({ side: `${AXES[axis]} ${end}`, at, cells: inLayer.length, boxCells: volume / size[axis]!, parts });
    }
  }
  layers.sort((p, q) => p.cells / p.boxCells - q.cells / q.boxCells);
  return { min, max, volume, blocks: a.blocks.size, layers };
}

/**
 * Info findings for outer layers that are nearly empty: at most `share` of their slice is used (default 5 %).
 * They say which parts hold the layer and how much of the box it would save.
 */
export function checkExtent(a: ResolvedAssembly, share = 0.05): Diagnostic[] {
  if (a.blocks.size === 0) return [];
  const r = extentReport(a);
  return r.layers
    .filter((l) => l.cells / l.boxCells <= share)
    .map((l) => ({
      severity: "info" as const,
      code: "extent",
      message: `${l.side} = ${l.at}: ${l.cells} cell(s) (${Object.entries(l.parts).map(([p, n]) => `${p} ${n}`).join(", ")}) hold ${l.boxCells} of the box's ${r.volume} cells (${Math.round((100 * l.boxCells) / r.volume)} %). Moving them inward makes the build smaller.`,
    }));
}
