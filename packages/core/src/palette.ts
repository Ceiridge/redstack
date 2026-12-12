/**
 * Palettes: a look for a whole build, chosen at export time, that does not change how it works.
 *
 * Components ask for blocks by role (`c.block(M.wall)`); the block remembers its role. A palette
 * maps roles to blocks and `applyPalette` swaps the blocks of those roles in a resolved assembly.
 * Geometry picks a variant within a role (pillars on outside corners, a base course on the lowest
 * layer, a cap where nothing is above, a mix for texture) – never another kind of block.
 *
 * Safety: a block is swapped only for a block of the same class (block-classes.ts): an opaque
 * conductor for an opaque conductor, glass for glass. So conductivity, sturdy faces, transparency,
 * light, piston behaviour, gravity, block entities, friction, spawning and vibrations stay as they
 * were. Wood burns: within reach of lava or fire a block keeps its own id. A note block's instrument
 * (and so its block state, which observers see) depends on the block below it: blocks above and below
 * note blocks keep their id. Blocks without a role,
 * roles the palette does not name, and blocks outside every class keep their id. `checkStyle`
 * (style-checks.ts) verifies the result again.
 */

import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { FIRE_REACH, FIRE_SOURCES, type BlockClass, behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { type Vec3, add, key } from "./geometry.js";
import { M, type MaterialSlot, namespaced } from "./materials.js";

export interface PaletteEntry {
  /** The block for this role */
  readonly block: string;
  /** On outside vertical edges (open to two sides at a right angle, the role going on above or below): pillars */
  readonly corner?: string;
  /** On the lowest layer of the build: a base course */
  readonly base?: string;
  /** With nothing above it and open to a side: the cap along the top edge of a wall or roof */
  readonly top?: string;
  /** Texture: [block, share] pairs that replace `block` on that share of its cells (fixed by position) */
  readonly mix?: ReadonlyArray<readonly [string, number]>;
}

export interface Palette {
  readonly name: string;
  readonly description: string;
  /** Role → block. Roles the palette leaves out keep their blocks. */
  readonly roles: Readonly<Record<string, PaletteEntry>>;
  /** The light decoration puts where people look: "lantern" (default) or "soul_lantern" */
  readonly light?: "lantern" | "soul_lantern";
}

/** Roles a palette may restyle, with the class their blocks must belong to. */
export const STYLED_ROLES: Readonly<Record<string, BlockClass>> = Object.fromEntries(
  ([M.floor, M.wall, M.frame, M.support, M.accent, M.window] as const satisfies readonly MaterialSlot[]).map((s) => [
    s.role,
    s.accepts === "#redstack:window" ? "window" : "opaque",
  ]),
);

/** Every block an entry can place. */
export function entryBlocks(entry: PaletteEntry): string[] {
  return [entry.block, entry.corner, entry.base, entry.top, ...(entry.mix ?? []).map(([id]) => id)].filter((x): x is string => x !== undefined).map(namespaced);
}

/**
 * Problems with a palette: roles it may not style, blocks outside the role's class, bad mix shares.
 * Empty when the palette is safe to apply.
 */
export function paletteProblems(p: Palette): string[] {
  const out: string[] = [];
  for (const [role, entry] of Object.entries(p.roles)) {
    const cls = STYLED_ROLES[role];
    if (!cls) {
      out.push(`role "${role}" cannot be styled (styled roles: ${Object.keys(STYLED_ROLES).join(", ")})`);
      continue;
    }
    for (const id of entryBlocks(entry)) {
      const b = behaviourOf(id);
      if (!b) out.push(`${role}: ${id} is in no block class, so nothing says it behaves like the blocks it would replace`);
      else if (b.class !== cls) out.push(`${role}: ${id} is a ${b.class} block, the role needs ${cls} blocks`);
    }
    const shares = (entry.mix ?? []).map(([, s]) => s);
    if (shares.some((s) => !(s > 0 && s < 1)) || shares.reduce((x, y) => x + y, 0) >= 1) out.push(`${role}: mix shares must be between 0 and 1 and sum to less than 1`);
  }
  return out;
}

/** Checks a palette and returns it; throws with every problem otherwise. */
export function definePalette(p: Palette): Palette {
  const problems = paletteProblems(p);
  if (problems.length) throw new Error(`Palette "${p.name}" is not safe: ${problems.join("; ")}.`);
  return p;
}

/** Cells whose block a palette must not change: above and below note blocks (the instrument). */
export function pinnedCells(a: ResolvedAssembly): Set<string> {
  const out = new Set<string>();
  for (const b of a.blocks.values()) {
    if (b.block.id !== "minecraft:note_block") continue;
    out.add(key(add(b.pos, [0, -1, 0])));
    out.add(key(add(b.pos, [0, 1, 0])));
  }
  return out;
}

/** Whether a block at `pos` is within reach of a fire source. */
export function nearFire(fires: readonly Vec3[], pos: Vec3): boolean {
  return fires.some(
    (f) => Math.abs(pos[0] - f[0]) <= FIRE_REACH.side && Math.abs(pos[2] - f[2]) <= FIRE_REACH.side && pos[1] - f[1] <= FIRE_REACH.up && f[1] - pos[1] <= FIRE_REACH.down,
  );
}

/** A number in [0, 1) fixed by the position (for the texture mix). */
function cellNoise(p: Vec3): number {
  let h = (Math.imul(p[0], 0x27d4eb2d) ^ Math.imul(p[1], 0x165667b1) ^ Math.imul(p[2], 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000;
}

/** The variant of an entry for a cell, by geometry. */
function variant(entry: PaletteEntry, pos: Vec3, a: ResolvedAssembly, role: string, lowest: number): string {
  const open = (d: Vec3) => !a.blocks.has(key(add(pos, d)));
  const sameRole = (d: Vec3) => a.blocks.get(key(add(pos, d)))?.block.role === role;
  // A pillar: an outside vertical edge that goes on above or below (not a corner of a single course)
  const edge = (open([1, 0, 0]) || open([-1, 0, 0])) && (open([0, 0, 1]) || open([0, 0, -1]));
  if (entry.corner && edge && (sameRole([0, 1, 0]) || sameRole([0, -1, 0]))) return entry.corner;
  if (entry.base && pos[1] === lowest) return entry.base;
  if (entry.top && open([0, 1, 0]) && (open([1, 0, 0]) || open([-1, 0, 0]) || open([0, 0, 1]) || open([0, 0, -1]))) return entry.top;
  let u = cellNoise(pos);
  for (const [id, share] of entry.mix ?? []) {
    if (u < share) return id;
    u -= share;
  }
  return entry.block;
}

/**
 * The assembly in the palette's look. Only blocks with a role the palette names change, each to a
 * block of its own class; restyled blocks remember their old id (`restyledFrom`). An info finding
 * says how many blocks changed and why others kept their id.
 */
export function applyPalette(a: ResolvedAssembly, palette: Palette): ResolvedAssembly {
  const problems = paletteProblems(palette);
  if (problems.length) throw new Error(`Palette "${palette.name}" is not safe: ${problems.join("; ")}.`);
  let lowest = Infinity;
  const fires: Vec3[] = [];
  for (const b of a.blocks.values()) {
    lowest = Math.min(lowest, b.pos[1]);
    if (FIRE_SOURCES.has(b.block.id)) fires.push(b.pos);
  }
  const pinned = pinnedCells(a);
  const kept = { unclassified: 0, fire: 0, note: 0 };
  let restyled = 0;
  const blocks = new Map<string, ResolvedBlock>();
  for (const [k, b] of a.blocks) {
    const entry = b.block.role ? palette.roles[b.block.role] : undefined;
    if (!entry) {
      blocks.set(k, b);
      continue;
    }
    if (pinned.has(k)) {
      kept.note++;
      blocks.set(k, b);
      continue;
    }
    const own = behaviourOf(b.block.id);
    const id = namespaced(variant(entry, b.pos, a, b.block.role!, lowest));
    const next = behaviourOf(id);
    if (!own || !next || own.class !== next.class) {
      // An override put a block of another kind into this role: leave it as it is
      kept.unclassified++;
      blocks.set(k, b);
      continue;
    }
    if (next.flammable && !own.flammable && nearFire(fires, b.pos)) {
      kept.fire++;
      blocks.set(k, b);
      continue;
    }
    if (id !== b.block.id) restyled++;
    blocks.set(k, { ...b, block: { id, props: {}, ...(b.block.role ? { role: b.block.role } : {}) }, restyledFrom: b.restyledFrom ?? b.block.id });
  }
  const notes = [
    kept.fire ? `${kept.fire} kept their block because wood would burn near lava or fire` : "",
    kept.note ? `${kept.note} kept their block because a note block's instrument depends on it` : "",
    kept.unclassified ? `${kept.unclassified} kept their block because it is in no block class or in another one` : "",
  ].filter(Boolean);
  const info: Diagnostic = {
    severity: "info",
    code: "palette",
    message: `Palette "${palette.name}": ${restyled} blocks restyled, none added${notes.length ? `; ${notes.join("; ")}` : ""}.`,
  };
  return { ...a, blocks, diagnostics: [...a.diagnostics, info] };
}
