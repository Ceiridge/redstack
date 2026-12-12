/**
 * Squeezing a design: move whole parts one cell at a time towards the middle while they stay connected, so the box a
 * builder digs out gets smaller. The static part lives here: which parts can move at all, and a greedy search over
 * moves that the checks accept. `@redstack/testing` confirms the result in the game.
 *
 * What may move (the assembly's own children only):
 * - A part placed with `.at`, together with everything docked onto it (`to()`, `attach`, `offsetFrom`) and every
 *   part a `connect` ties to it: one unit. Routed hoppers and wires are laid again after every move.
 * - Parts the layout search places (`free()`) are not moved by hand: the search runs again after every move, and a
 *   smaller box for it (`layoutBox`) is a move of its own.
 *
 * What pins a unit:
 * - It holds the design's origin (the anchor): scenarios, notes and the AFK spot use its coordinates.
 * - It is docked onto or connected to a port of the assembly itself.
 * - It touches a block the assembly places by hand: such blocks often work with it without a port (a hopper that
 *   feeds it), and a move would silently cut them off.
 * - The caller names it (`fixed`).
 */

import type { ResolvedAssembly } from "./assembly.js";
import { runChecks } from "./checks.js";
import type { DesignVariant } from "./component.js";
import { type Vec3, add, key } from "./geometry.js";

export interface SqueezePart {
  /** A child of the assembly, or the assembly's name for the blocks it places by hand */
  readonly id: string;
  readonly how: "at" | "offset" | "attach" | "connect" | "free" | "hand";
  /** Index of its movable unit, if it can move */
  readonly unit?: number;
  /** What it moves with, or why it cannot move */
  readonly why: string;
  /** What pins it, in short; missing if it can move */
  readonly pin?: "anchor" | "kept fixed" | "assembly port" | "hand-placed blocks" | "layout search" | "nothing placed with .at";
}

export interface SqueezeUnit {
  /** Children that move together */
  readonly members: readonly string[];
  /** The members placed with `.at`: their offsets are what changes in the source */
  readonly anchors: readonly string[];
}

export interface SqueezeUnits {
  readonly units: readonly SqueezeUnit[];
  readonly parts: readonly SqueezePart[];
  /** True if the layout search places some parts, so a smaller layout box is worth trying */
  readonly searched: boolean;
}

/** The child of the assembly that an instance belongs to (its first path segment), or undefined for the root */
function topOf(a: ResolvedAssembly, instanceId: string): string | undefined {
  return instanceId === a.name ? undefined : instanceId.split("/")[0]!;
}

/** Which parts move together, which are pinned and why. */
export function squeezeUnits(a: ResolvedAssembly, opts: { readonly fixed?: readonly string[] } = {}): SqueezeUnits {
  const top = [...a.instances.values()].filter((i) => i.parent === a.name);
  const placed = top.filter((i) => i.placedBy); // without: a generated wire or route
  const byId = new Map(placed.map((i) => [i.id, i]));
  const parent = new Map(placed.map((i) => [i.id, i.id]));
  const find = (x: string): string => {
    const p = parent.get(x)!;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  const union = (x: string, y: string) => parent.set(find(x), find(y));
  const toRoot = new Map<string, string>(); // part → why it is pinned to the assembly itself
  const tie = new Map<string, string>(); // part → what it moves with (for the report)
  for (const i of placed) {
    const p = i.placedBy!;
    if (p.kind === "attach" && p.to && byId.has(p.to)) {
      union(i.id, p.to);
      tie.set(i.id, `docked onto ${p.to}`);
    } else if (p.kind === "attach") toRoot.set(i.id, `docked onto a port of ${a.name} itself`);
    else if (p.kind === "offset" && byId.has(p.from)) {
      union(i.id, p.from);
      tie.set(i.id, `placed relative to ${p.from}`);
    }
  }
  const connected = new Set<string>(); // parts tied by `connect`, not by docking
  const docked = (x: string, y: string) => {
    const p = byId.get(x)!.placedBy!;
    return (p.kind === "attach" && p.to === y) || (p.kind === "offset" && p.from === y);
  };
  for (const c of a.connections) {
    const ends = [c.from.instanceId, c.to.instanceId].map((id) => topOf(a, id));
    // A connection through a generated route or wire pins nothing: it is laid again
    if (ends.some((t) => t !== undefined && !byId.has(t))) continue;
    const [x, y] = ends;
    if (x && y && x !== y && !docked(x, y) && !docked(y, x)) {
      union(x, y);
      connected.add(x);
      connected.add(y);
      if (!tie.has(y)) tie.set(y, `connected to ${x}`);
    } else if ((x && !y) || (y && !x)) toRoot.set((x ?? y)!, `connected to a port of ${a.name} itself`);
  }

  // Blocks the assembly places by hand, and the cells of each part
  const hand = new Set([...a.blocks.values()].filter((b) => b.instanceId === a.name).map((b) => key(b.pos)));
  const cellsOf = new Map<string, Vec3[]>();
  for (const b of a.blocks.values()) {
    const t = topOf(a, b.instanceId);
    if (t && byId.has(t)) cellsOf.set(t, [...(cellsOf.get(t) ?? []), b.pos]);
  }
  const NEIGHBOURS: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const touchesHand = (id: string) => {
    for (const p of cellsOf.get(id) ?? []) for (const d of NEIGHBOURS) if (hand.has(key(add(p, d)))) return add(p, d);
    return undefined;
  };

  const groups = new Map<string, string[]>();
  for (const i of placed) groups.set(find(i.id), [...(groups.get(find(i.id)) ?? []), i.id]);
  const atOrigin = placed.find((i) => i.placedBy!.kind === "at" && i.origin.every((v) => v === 0)) ?? placed.find((i) => i.placedBy!.kind === "at");
  const fixed = new Set(opts.fixed ?? []);
  for (const f of fixed) if (!byId.has(f)) throw new Error(`squeeze: no part "${f}" to keep fixed. Parts: ${placed.map((i) => i.id).join(", ")}.`);

  const units: SqueezeUnit[] = [];
  const parts: SqueezePart[] = [];
  for (const members of groups.values()) {
    const anchors = members.filter((m) => byId.get(m)!.placedBy!.kind === "at");
    const free = members.find((m) => byId.get(m)!.placedBy!.kind === "free");
    const touching = members.map((m) => ({ m, at: touchesHand(m) })).find((t) => t.at);
    const [pin, pinned]: [SqueezePart["pin"], string] | [undefined, undefined] = free
      ? ["layout search", `placed by the layout search${free === members[0] ? "" : ` with ${free}`}`]
      : atOrigin && members.includes(atOrigin.id)
        ? ["anchor", `anchor: ${atOrigin.id} holds the design's origin, which scenarios and notes use`]
        : members.some((m) => fixed.has(m))
          ? ["kept fixed", `kept fixed (${members.filter((m) => fixed.has(m)).join(", ")})`]
          : members.some((m) => toRoot.has(m))
            ? ["assembly port", toRoot.get(members.find((m) => toRoot.has(m))!)!]
            : touching
              ? ["hand-placed blocks", `touches a block ${a.name} places by hand at (${touching.at!.join(",")})`]
              : anchors.length === 0
                ? ["nothing placed with .at", "no part placed with .at"]
                : [undefined, undefined];
    const unit = pinned === undefined ? units.push({ members, anchors }) - 1 : undefined;
    for (const m of members) {
      const p = byId.get(m)!.placedBy!;
      const how: SqueezePart["how"] = connected.has(m) && p.kind === "at" ? "connect" : p.kind;
      const own = tie.get(m);
      const why = pinned ?? (members.length > 1 ? `moves with ${members.filter((x) => x !== m).join(", ")}` : "moves alone");
      parts.push({ id: m, how, ...(unit !== undefined ? { unit } : {}), why: own && pinned ? `${own}; ${why}` : own ?? why, ...(pin ? { pin } : {}) });
    }
  }
  if (hand.size) parts.push({ id: a.name, how: "hand", why: `${hand.size} block(s) placed by hand: they stay where the source puts them`, pin: "hand-placed blocks" });
  return { units, parts, searched: placed.some((i) => i.placedBy!.kind === "free") };
}

// ---------------------------------------------------------------------------------------------------------------
// The box and how full its faces are

export interface SqueezeBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

const FACES = ["x min", "x max", "y min", "y max", "z min", "z max"] as const;
export type BoxFace = (typeof FACES)[number];

/** Every block and kept-clear cell, with the child of the assembly it belongs to (the assembly's name for its own) */
function cellsByPart(a: ResolvedAssembly): Array<{ pos: Vec3; part: string }> {
  const out = new Map<string, { pos: Vec3; part: string }>();
  for (const c of a.clear.values()) out.set(key(c.pos), { pos: c.pos, part: `kept clear by ${topOf(a, c.instances[0]!) ?? a.name}` });
  for (const b of a.blocks.values()) out.set(key(b.pos), { pos: b.pos, part: topOf(a, b.instanceId) ?? a.name });
  return [...out.values()];
}

export function squeezeBox(a: ResolvedAssembly): SqueezeBox {
  const cells = cellsByPart(a).map((c) => c.pos);
  if (!cells.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  return {
    min: [0, 1, 2].map((i) => Math.min(...cells.map((c) => c[i]!))) as unknown as Vec3,
    max: [0, 1, 2].map((i) => Math.max(...cells.map((c) => c[i]!))) as unknown as Vec3,
  };
}

export const boxVolume = (b: SqueezeBox) => (b.max[0] - b.min[0] + 1) * (b.max[1] - b.min[1] + 1) * (b.max[2] - b.min[2] + 1);
export const boxSize = (b: SqueezeBox) => [0, 1, 2].map((i) => b.max[i]! - b.min[i]! + 1).join(" × ");

/** The parts that hold each outer layer of the box, with their cell counts */
export function faceHolders(a: ResolvedAssembly): Array<{ face: BoxFace; at: number; parts: Readonly<Record<string, number>> }> {
  const cells = cellsByPart(a);
  const box = squeezeBox(a);
  return FACES.map((face, n) => {
    const axis = Math.floor(n / 2);
    const at = n % 2 ? box.max[axis]! : box.min[axis]!;
    const parts: Record<string, number> = {};
    for (const c of cells) if (c.pos[axis] === at) parts[c.part] = (parts[c.part] ?? 0) + 1;
    return { face, at, parts };
  });
}

/** Volume first, then the cells on the six faces: fewer cells there means a face is closer to being empty */
export function squeezeScore(a: ResolvedAssembly): { readonly volume: number; readonly faceCells: number } {
  return { volume: boxVolume(squeezeBox(a)), faceCells: faceHolders(a).reduce((n, f) => n + Object.values(f.parts).reduce((x, y) => x + y, 0), 0) };
}

const better = (x: { volume: number; faceCells: number }, y: { volume: number; faceCells: number }) => x.volume < y.volume || (x.volume === y.volume && x.faceCells < y.faceCells);

// ---------------------------------------------------------------------------------------------------------------
// The search

/** Errors and warnings by code and the parts involved: a move must not add one (positions move, so they do not count) */
export function findingCounts(a: ResolvedAssembly): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of runChecks(a)) {
    if (d.severity === "info") continue;
    const k = `${d.code} ${[...(d.instances ?? [])].sort().join(",")}`;
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

const DIRS: ReadonlyArray<{ readonly name: string; readonly d: Vec3 }> = [
  { name: "+x", d: [1, 0, 0] }, { name: "-x", d: [-1, 0, 0] },
  { name: "+y", d: [0, 1, 0] }, { name: "-y", d: [0, -1, 0] },
  { name: "+z", d: [0, 0, 1] }, { name: "-z", d: [0, 0, -1] },
];

export interface SqueezeStep {
  readonly variant: DesignVariant;
  /** What changed from the step before */
  readonly change: string;
  readonly volume: number;
  readonly faceCells: number;
  readonly blocks: number;
}

export interface SqueezePlan {
  readonly units: SqueezeUnits;
  readonly before: SqueezeStep;
  /** Accepted steps in order; each has a smaller box, or the same box with fewer cells on its faces */
  readonly steps: readonly SqueezeStep[];
  /** The steps after which the box was smaller than before them: the designs worth a game test, smallest last */
  readonly checkpoints: readonly SqueezeStep[];
  /** Why the moves of the last round were not taken */
  readonly refused: ReadonlyArray<{ readonly change: string; readonly why: string }>;
  /** Who holds each face of the box at the end */
  readonly faces: ReturnType<typeof faceHolders>;
}

export interface SqueezePlanOptions {
  readonly fixed?: readonly string[];
  /** Rounds of the greedy search (default 40) */
  readonly maxSteps?: number;
  readonly log?: (message: string) => void;
}

function withMove(v: DesignVariant, anchors: readonly string[], d: Vec3): DesignVariant {
  const moves: Record<string, Vec3> = { ...(v.moves ?? {}) };
  for (const id of anchors) {
    const m = add(moves[id] ?? [0, 0, 0], d);
    if (m.every((x) => x === 0)) delete moves[id];
    else moves[id] = m;
  }
  return { ...(Object.keys(moves).length ? { moves } : {}), ...(v.layoutBox ? { layoutBox: v.layoutBox } : {}) };
}

/** The box with one face pulled in by a cell, within the variant's layout box if it has one */
function pulledIn(box: SqueezeBox, face: number, limit: SqueezeBox | undefined): SqueezeBox {
  const min = [...box.min] as [number, number, number];
  const max = [...box.max] as [number, number, number];
  const axis = Math.floor(face / 2);
  if (face % 2) max[axis] = max[axis]! - 1;
  else min[axis] = min[axis]! + 1;
  if (limit) for (let i = 0; i < 3; i++) {
    min[i] = Math.max(min[i]!, limit.min[i]!);
    max[i] = Math.min(max[i]!, limit.max[i]!);
  }
  return { min, max };
}

/**
 * Greedy: each round tries every movable unit one cell in each direction, and (when the layout search places parts)
 * a layout box with one face pulled in; it keeps the variant with the smallest box, then the fewest cells on the
 * faces, if that is better than now and adds no error or warning. `resolve` builds the design for a variant.
 */
export function squeezePlan(resolve: (v: DesignVariant) => ResolvedAssembly, opts: SqueezePlanOptions = {}): SqueezePlan {
  const log = opts.log ?? (() => {});
  const base = resolve({});
  const units = squeezeUnits(base, opts.fixed ? { fixed: opts.fixed } : {});
  const baseFindings = findingCounts(base);
  const step = (variant: DesignVariant, change: string, a: ResolvedAssembly): SqueezeStep => ({ variant, change, ...squeezeScore(a), blocks: a.blocks.size });
  const before = step({}, "as designed", base);
  let current = { s: before, a: base };
  const steps: SqueezeStep[] = [];
  let refused: Array<{ change: string; why: string }> = [];
  const name = (u: SqueezeUnit) => (u.members.length > 1 ? `${u.anchors.join(", ")} (with ${u.members.filter((m) => !u.anchors.includes(m)).join(", ")})` : u.anchors.join(", "));

  for (let round = 0; round < (opts.maxSteps ?? 40); round++) {
    const tries: Array<{ variant: DesignVariant; change: string }> = [];
    for (const u of units.units) for (const { name: dir, d } of DIRS) tries.push({ variant: withMove(current.s.variant, u.anchors, d), change: `move ${name(u)} ${dir}` });
    if (units.searched) {
      const box = squeezeBox(current.a);
      for (let f = 0; f < 6; f++) {
        const layoutBox = pulledIn(box, f, current.s.variant.layoutBox);
        tries.push({ variant: { ...current.s.variant, layoutBox }, change: `layout box without ${FACES[f]} = ${f % 2 ? box.max[Math.floor(f / 2)] : box.min[Math.floor(f / 2)]}` });
      }
    }
    refused = [];
    let best: { s: SqueezeStep; a: ResolvedAssembly } | undefined;
    for (const t of tries) {
      let a: ResolvedAssembly;
      try {
        a = resolve(t.variant);
      } catch (e) {
        refused.push({ change: t.change, why: e instanceof Error ? e.message : String(e) });
        continue;
      }
      const added = [...findingCounts(a)].find(([k, n]) => n > (baseFindings.get(k) ?? 0));
      if (added) {
        const d = runChecks(a).find((x) => x.severity !== "info" && `${x.code} ${[...(x.instances ?? [])].sort().join(",")}` === added[0]);
        refused.push({ change: t.change, why: `new ${d?.severity ?? "finding"} ${d?.code ?? added[0]}: ${d?.message ?? ""}` });
        continue;
      }
      const s = step(t.variant, t.change, a);
      if (!better(s, current.s)) {
        refused.push({ change: t.change, why: s.volume > current.s.volume ? `box grows to ${s.volume}` : s.volume === current.s.volume && s.faceCells >= current.s.faceCells ? "box and faces no better" : "not better" });
        continue;
      }
      if (!best || better(s, best.s)) best = { s, a };
    }
    if (!best) break;
    log(`${best.s.change}: box ${best.s.volume}, ${best.s.faceCells} cells on its faces, ${best.s.blocks} blocks`);
    steps.push(best.s);
    current = best;
  }
  const checkpoints: SqueezeStep[] = [];
  let smallest = before.volume;
  for (const s of steps) {
    if (s.volume < smallest) {
      checkpoints.push(s);
      smallest = s.volume;
    }
  }
  return { units, before, steps, checkpoints, refused, faces: faceHolders(current.a) };
}

/**
 * The squeeze as changes to the design source: new `.at` positions, and the layout box. `base` is the design as
 * written (its `.at` children's origins are their positions).
 */
export function squeezeEdits(base: ResolvedAssembly, v: DesignVariant): string[] {
  const out: string[] = [];
  for (const [id, d] of Object.entries(v.moves ?? {})) {
    const at = base.instances.get(id)?.origin;
    if (!at) throw new Error(`squeezeEdits: no part "${id}".`);
    out.push(`${id}: .at([${at.join(", ")}]) → .at([${add(at, d).join(", ")}])`);
  }
  if (v.layoutBox) out.push(`layout: f.layout({ …, box: { min: [${v.layoutBox.min.join(", ")}], max: [${v.layoutBox.max.join(", ")}] } })`);
  return out;
}
