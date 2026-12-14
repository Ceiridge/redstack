/**
 * Labels: an item frame with the right item next to every container an operator fills, empties or sets up by hand
 * (`c.label(cells, item)`), so whoever runs the farm sees what goes where. Frames are entities: they come out in the
 * schematic, the viewer and the test server, but are not blocks.
 *
 * Where a frame may hang (Minecraft 26.3 game code, unobfuscated names):
 * - `ItemFrame#survives`: the frame's cell must hold nothing it collides with (`hasLevelCollision` on its box) and the
 *   block behind it must be solid (`BlockState#isSolid`: collision box at least 0.73 on average, e.g. full blocks,
 *   chests, hoppers, barrels, droppers). Frames here hang in an empty cell, on a container or a full block.
 * - `BlockAttachedEntity#move` / `#push`: anything that moves a frame breaks it, and `#tick` drops it within 100 game
 *   ticks once its block is gone. So never in or on a piston's push line.
 * - `ComparatorBlock#getInputSignal`: a comparator reads an item frame through a conductor (the frame two cells in
 *   front of it, facing the same way). So never on a block with a comparator behind it facing the frame.
 * - Hoppers (`HopperBlockEntity#getItemsAtAndAbove`, `#getEntityContainer`) take only item entities and `Container`
 *   entities, and items do not collide with frames; a frame changes no item path. Still, frames stay out of cells that
 *   items or players use: cells kept clear (click rays, fall paths, water), port cells, the cell a hopper, dropper,
 *   dispenser or crafter puts items into (a dispenser that places a block there would pop the frame) and the cell
 *   above a hopper.
 * - Vibrations: `HangingEntityItem#useOn` emits `entity_place` (14) when a player hangs a frame, `ItemFrame#interact`
 *   and `#hurtServer` emit `block_change` (11) when an item goes in, is turned or knocked out, and
 *   `BlockAttachedEntity#kill` emits `entity_die` (15) when the frame breaks. A frame may not hang where a sculk sensor
 *   that listens to 11 or 14 hears it (declared listeners, and every plain sensor within 8 blocks). Breaking it (15) is
 *   reported as info near calibrated sensors: a sensor deafened with 15 hears it.
 * The frequencies are fixed here, as the core has no game tables; a stdlib test checks them against
 * `@redstack/mechanics`.
 */

import type { ResolvedAssembly } from "./assembly.js";
import { behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type HorizontalDir, type Rotation, type Vec3, add, key, rotateDir, rotateVec, scale, sub } from "./geometry.js";
import { isContainer } from "./routing.js";

/** A label as a component declares it, in its frame */
export interface LabelDecl {
  /** The container's cells (both halves of a double chest) */
  readonly cells: readonly Vec3[];
  /** The item to show; without it, the item the container is built with (a reference dropper's) */
  readonly item?: string;
  /**
   * A frame placed by hand instead of by the search: the cell it hangs in and where it faces. For a slice of a
   * larger build (an extension piece), which takes over the frames the whole build placed.
   */
  readonly frame?: { readonly at: Vec3; readonly facing: HorizontalDir };
}

/** An item frame: an entity hanging in a cell, on the block behind it */
export interface ItemFrame {
  /** The cell the frame hangs in (the entity's `block_pos`) */
  readonly at: Vec3;
  /** Where the frame faces: away from the block it hangs on */
  readonly facing: HorizontalDir;
  readonly item: string;
  /** The block it hangs on: `at` minus one step in `facing` */
  readonly on: Vec3;
  /** The container it labels */
  readonly labels: readonly Vec3[];
  /** The instance that declared the label */
  readonly instanceId: string;
}

/** Game events of an item frame with their vibration frequencies (see the file comment) */
export const FRAME_EVENTS = {
  placed: { event: "minecraft:entity_place", frequency: 14 },
  turned: { event: "minecraft:block_change", frequency: 11 },
  broken: { event: "minecraft:entity_die", frequency: 15 },
} as const;

/** A plain sculk sensor hears every vibration within 8 blocks (`SculkSensorBlockEntity`); a calibrated one 16 */
const PLAIN_SENSOR_RADIUS = 8;
const CALIBRATED_SENSOR_RADIUS = 16;
/** Blocks a piston moves at most */
const PUSH_LIMIT = 12;

const SIDES: readonly HorizontalDir[] = ["north", "east", "south", "west"];
/** Blocks whose items an operator handles: the static check asks for a label at these */
const OPERATOR_CONTAINER = /^minecraft:(chest|trapped_chest|barrel|hopper|dropper|dispenser|([a-z_]+_)?shulker_box)$/;
/** Blocks that put items or blocks into the cell they face */
const OUTPUTS = /^minecraft:(hopper|dropper|dispenser|crafter)$/;
const PISTON = /^minecraft:(sticky_)?piston$/;
const AIR = /^minecraft:(cave_|void_)?air$/;

/** Whether a frame survives on this block (`BlockState#isSolid`), for the blocks redstack knows to be solid */
export function holdsFrame(id: string): boolean {
  return (isContainer(id) && !/^minecraft:(brewing_stand|composter|decorated_pot|chiseled_bookshelf|jukebox)$/.test(id)) || behaviourOf(id) !== undefined;
}

const abs = (i: { origin: Vec3; rotation: Rotation }, v: Vec3) => add(i.origin, rotateVec(v, i.rotation));
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const short = (id: string) => id.replace(/^minecraft:/, "");

export interface ResolvedLabel {
  readonly cells: readonly Vec3[];
  readonly item?: string;
  readonly frame?: { readonly at: Vec3; readonly facing: HorizontalDir };
  readonly instanceId: string;
}

/** Every label of the assembly in absolute cells, with its item (the declared one, or the container's contents) */
export function resolvedLabels(a: ResolvedAssembly): ResolvedLabel[] {
  const out: ResolvedLabel[] = [];
  for (const i of a.instances.values()) {
    for (const l of i.template.labels ?? []) {
      const cells = l.cells.map((c) => abs(i, c));
      const built = cells.flatMap((c) => a.blocks.get(key(c))?.block.items ?? [])[0]?.id;
      const item = l.item ?? built;
      const frame = l.frame ? { at: abs(i, l.frame.at), facing: rotateDir(l.frame.facing, i.rotation) as HorizontalDir } : undefined;
      out.push({ cells, ...(item ? { item } : {}), ...(frame ? { frame } : {}), instanceId: i.id });
    }
  }
  return out;
}

/**
 * Why a frame may not hang at `at` facing `facing`, or undefined if it may. `frames`: the other frames (one frame per
 * cell). Rules in the file comment.
 */
export type FrameRule = (at: Vec3, facing: HorizontalDir, frames?: ReadonlySet<string>) => string | undefined;

/** The placement rules for one assembly (precomputed: call the result for each candidate). */
export function frameRules(a: ResolvedAssembly): FrameRule {
  const ports = new Map<string, string>();
  for (const i of a.instances.values()) for (const p of i.ports.values()) for (const c of p.absCells) ports.set(key(c), `${i.id}.${p.name}`);
  const fed = new Map<string, string>();
  const pushed = new Map<string, string>();
  for (const b of a.blocks.values()) {
    // A crafter's front is the first part of its orientation ("north_up")
    const f = b.block.id === "minecraft:crafter" ? String(b.block.props["orientation"] ?? "").split("_")[0] : b.block.props["facing"];
    if (typeof f !== "string" || !(f in DIR_VECTORS)) continue;
    const step = DIR_VECTORS[f as keyof typeof DIR_VECTORS];
    if (OUTPUTS.test(b.block.id)) fed.set(key(add(b.pos, step)), `the cell the ${short(b.block.id)} at (${b.pos.join(",")}) puts items into`);
    if (b.block.id === "minecraft:hopper") fed.set(key(add(b.pos, [0, 1, 0])), `the intake above the hopper at (${b.pos.join(",")})`);
    if (PISTON.test(b.block.id)) {
      // The head's cell, every block in the line it pushes and the cell the last one moves into
      let c = add(b.pos, step);
      for (let n = 0; n <= PUSH_LIMIT; n++) {
        pushed.set(key(c), `the push line of the ${short(b.block.id)} at (${b.pos.join(",")})`);
        if (!a.blocks.has(key(c))) break;
        c = add(c, step);
      }
    }
  }
  const listeners: Array<{ at: Vec3; frequency: number; radius: number; who: string }> = [];
  for (const i of a.instances.values()) for (const l of i.template.listeners ?? []) listeners.push({ at: abs(i, l.at), frequency: l.frequency, radius: l.radius, who: i.id });
  const plain = [...a.blocks.values()].filter((b) => b.block.id === "minecraft:sculk_sensor").map((b) => b.pos);
  const heard = [FRAME_EVENTS.placed, FRAME_EVENTS.turned];

  return (at, facing, frames) => {
    const on = sub(at, DIR_VECTORS[facing]);
    const k = key(at);
    const here = a.blocks.get(k);
    if (here && !AIR.test(here.block.id)) return `${short(here.block.id)} in the cell`;
    if (frames?.has(k)) return "another frame in the cell";
    const support = a.blocks.get(key(on));
    if (!support || !holdsFrame(support.block.id)) return support ? `${short(support.block.id)} does not hold a frame` : "nothing to hang on";
    const clear = a.clear.get(k);
    if (clear) return `kept clear for ${clear.instances.join(", ")}`;
    if (ports.has(k)) return `port cell of ${ports.get(k)}`;
    if (fed.has(k)) return fed.get(k);
    if (pushed.has(k)) return pushed.get(k);
    if (pushed.has(key(on))) return `hangs on a block in ${pushed.get(key(on))}`;
    // A comparator behind the support, facing it, reads the frame through it
    const behind = a.blocks.get(key(sub(on, DIR_VECTORS[facing])));
    if (behind?.block.id === "minecraft:comparator" && behind.block.props["facing"] === facing) return `the comparator at (${behind.pos.join(",")}) would read it`;
    for (const l of listeners) {
      const e = heard.find((x) => x.frequency === l.frequency);
      if (e && dist(at, l.at) <= l.radius) return `${l.who} hears ${short(e.event)} (frequency ${e.frequency}) here`;
    }
    const s = plain.find((p) => dist(at, p) <= PLAIN_SENSOR_RADIUS);
    if (s) return `the sculk sensor at (${s.join(",")}) hears it`;
    return undefined;
  };
}

/** The build's room: blocks and cells kept clear (as decor.ts) */
function box(a: ResolvedAssembly): { lo: Vec3; hi: Vec3 } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const grow = (p: Vec3) => p.forEach((v, n) => ((lo[n] = Math.min(lo[n]!, v)), (hi[n] = Math.max(hi[n]!, v))));
  for (const b of a.blocks.values()) grow(b.pos);
  for (const c of a.clear.values()) grow(c.pos);
  return { lo: lo as unknown as Vec3, hi: hi as unknown as Vec3 };
}

/**
 * Hangs one frame per label. Candidates: every side face of the container's blocks (of the blocks beside it for a
 * control such as a lever, which holds no frame), then of the blocks right above and below it. Among the allowed ones
 * it prefers a face inside the build's box (outside it, a frame of an underground build hangs in the rock), a chest's
 * front, a face with room in front of it, and a face towards the nearest place people look (`viewpoint`). A label without an allowed face is a `label-no-face` warning
 * with the reason for each face: a layout finding, nothing is forced.
 */
export function placeFrames(a: ResolvedAssembly): { frames: ItemFrame[]; diagnostics: Diagnostic[] } {
  const rule = frameRules(a);
  const used = new Set<string>();
  const frames: ItemFrame[] = [];
  const diagnostics: Diagnostic[] = [];
  const views = [...a.instances.values()].flatMap((i) => (i.template.viewpoints ?? []).map((v) => abs(i, v.at)));
  const labels = resolvedLabels(a);
  const labelled = new Set(labels.flatMap((l) => l.cells.map(key)));
  const { lo, hi } = box(a);
  // Frames placed by hand first: the search keeps out of their cells. checkLabels judges them.
  for (const label of labels) if (label.frame) used.add(key(label.frame.at));
  for (const label of labels) {
    const where = label.cells[0]!;
    if (!label.item) {
      diagnostics.push({ severity: "warning", code: "label-no-item", at: where, instances: [label.instanceId], message: `${label.instanceId}: the label at (${where.join(",")}) names no item and the container holds none. Name it: c.label(cells, item).` });
      continue;
    }
    if (label.frame) {
      const { at, facing } = label.frame;
      frames.push({ at, facing, item: label.item, on: sub(at, DIR_VECTORS[facing]), labels: label.cells, instanceId: label.instanceId });
      continue;
    }
    const own = new Set(label.cells.map(key));
    const view = views.filter((v) => !own.has(key(v))).sort((x, y) => dist(x, where) - dist(y, where))[0];
    const candidates: Array<{ on: Vec3; facing: HorizontalDir; score: number }> = [];
    const why: string[] = [];
    // A control that holds no frame (a lever) is labelled on a block beside it
    const holds = (c: Vec3) => holdsFrame(a.blocks.get(key(c))?.block.id ?? "");
    const near = (offsets: readonly Vec3[], penalty: number) =>
      label.cells.flatMap((c) => offsets.map((o) => add(c, o))).filter((c) => !own.has(key(c)) && !labelled.has(key(c))).map((on) => ({ on, penalty }));
    const supports = [
      ...label.cells.filter(holds).map((c) => ({ on: c, penalty: 0 })),
      ...(label.cells.some(holds) ? [] : near(SIDES.map((d) => DIR_VECTORS[d]), 1)),
      ...near([[0, 1, 0], [0, -1, 0]], 2),
    ];
    for (const { on, penalty } of supports) {
      for (const facing of SIDES) {
        const at = add(on, DIR_VECTORS[facing]);
        const no = rule(at, facing, used);
        if (no) {
          if (penalty < 2) why.push(`${facing} of (${on.join(",")}): ${no}`);
          continue;
        }
        const block = a.blocks.get(key(on))?.block;
        const front = block && /chest|barrel/.test(block.id) && block.props["facing"] === facing ? -1 : 0;
        const room = a.blocks.has(key(add(at, DIR_VECTORS[facing]))) ? 1 : 0;
        const toward = view ? (() => {
          const d = sub(view, on);
          const n = Math.hypot(d[0], d[2]) || 1;
          const s = DIR_VECTORS[facing];
          return -(d[0] * s[0] + d[2] * s[2]) / n;
        })() : 0;
        // Outside the build's box a frame hangs in the rock around a dug-out room: only if nothing inside is free
        const outside = at.some((v, n) => v < lo[n]! || v > hi[n]!) ? 4 : 0;
        candidates.push({ on, facing, score: penalty + front + room + toward + outside });
      }
    }
    const best = candidates.reduce<(typeof candidates)[number] | undefined>((b, c) => (!b || c.score < b.score - 1e-9 ? c : b), undefined);
    if (!best) {
      diagnostics.push({
        severity: "warning",
        code: "label-no-face",
        at: where,
        instances: [label.instanceId],
        message: `${label.instanceId}: no face for the ${short(label.item)} frame of the container at (${where.join(",")}) – ${why.join("; ")}. Leave a side of it (or of the block above or below it) open.`,
      });
      continue;
    }
    const at = add(best.on, DIR_VECTORS[best.facing]);
    used.add(key(at));
    frames.push({ at, facing: best.facing, item: label.item, on: best.on, labels: label.cells, instanceId: label.instanceId });
  }
  // Breaking a frame makes frequency 15, which a calibrated sensor deafened with 15 hears
  const sensors = [...a.blocks.values()].filter((b) => b.block.id === "minecraft:calibrated_sculk_sensor").map((b) => b.pos);
  const heard = frames.filter((f) => sensors.some((s) => dist(f.at, s) <= CALIBRATED_SENSOR_RADIUS));
  if (heard.length) {
    diagnostics.push({
      severity: "info",
      code: "frame-vibration",
      at: heard[0]!.at,
      message: `${heard.length} item frame(s) hang within ${CALIBRATED_SENSOR_RADIUS} blocks of a calibrated sculk sensor. Hanging one (frequency ${FRAME_EVENTS.placed.frequency}) or turning its item (${FRAME_EVENTS.turned.frequency}) is not heard here, but breaking one (${FRAME_EVENTS.broken.frequency}) is heard by a sensor deafened with 15: do not break frames while the machine runs.`,
    });
  }
  return { frames, diagnostics };
}

/** The assembly with its labels hung as item frames (`frames`) and the placement findings added. */
export function withFrames(a: ResolvedAssembly): ResolvedAssembly {
  const { frames, diagnostics } = placeFrames(a);
  if (!frames.length && !diagnostics.length) return a;
  return { ...a, frames, diagnostics: [...a.diagnostics, ...diagnostics] };
}

/**
 * Static check:
 * - `unlabelled-container` (warning): a chest, barrel, hopper, dropper, dispenser or shulker box with an operator
 *   note or viewpoint at it, but no label: the operator cannot see what goes there.
 * - `frame-forbidden` (error): a frame where the rules above forbid it (it would change how the farm works).
 */
export function checkLabels(a: ResolvedAssembly): Diagnostic[] {
  const out: Diagnostic[] = [];
  const labelled = new Set(resolvedLabels(a).flatMap((l) => l.cells.map(key)));
  const marked = new Map<string, string>();
  for (const i of a.instances.values()) {
    for (const n of i.template.locatedNotes ?? []) {
      // A one-time calibration in the schematic is not an operating input.
      const k = key(abs(i, n.at));
      if (n.step?.setupOnly && a.blocks.get(k)?.block.items?.length) continue;
      marked.set(k, i.id);
    }
    for (const v of i.template.viewpoints ?? []) if (v.kind === "operator") marked.set(key(abs(i, v.at)), i.id);
  }
  for (const [k, who] of marked) {
    const b = a.blocks.get(k);
    if (!b || !OPERATOR_CONTAINER.test(b.block.id) || labelled.has(k)) continue;
    out.push({
      severity: "warning",
      code: "unlabelled-container",
      at: b.pos,
      instances: [b.instanceId],
      message: `${short(b.block.id)} at (${k}) has an operator note or viewpoint (${who}) but no label. Declare what goes in it: c.label(cells, item); an item frame then shows it.`,
    });
  }
  const rule = frameRules(a);
  const frames = a.frames ?? [];
  for (const f of frames) {
    const others = new Set(frames.filter((g) => g !== f).map((g) => key(g.at)));
    const no = rule(f.at, f.facing, others);
    if (no) out.push({ severity: "error", code: "frame-forbidden", at: f.at, instances: [f.instanceId], message: `The ${short(f.item)} frame at (${f.at.join(",")}) facing ${f.facing}: ${no}.` });
  }
  return out;
}

/** Entity position of a frame: the middle of its 1/16-block-thick box against the block it hangs on (`ItemFrame#createBoundingBox`). */
export function framePosition(f: Pick<ItemFrame, "at" | "facing">): Vec3 {
  return add(add(f.at, [0.5, 0.5, 0.5]), scale(DIR_VECTORS[f.facing], -0.46875));
}

/**
 * The frames of a whole build that hang on a slice of it (an extension piece), as labels with their frames fixed:
 * `for (const l of sliceLabels(whole, inSlice)) f.label(l.cells, l.item, { frame: l.frame })`. The slice keeps the
 * faces the whole build chose; alone, its cut edges would offer faces that the build around it closes.
 */
export function sliceLabels(whole: ResolvedAssembly, inSlice: (p: Vec3) => boolean): Array<{ cells: Vec3[]; item: string; frame: { at: Vec3; facing: HorizontalDir } }> {
  return (whole.frames ?? [])
    .filter((f) => inSlice(f.on) && whole.blocks.has(key(f.on)))
    .map((f) => {
      const cells = f.labels.filter(inSlice);
      return { cells: cells.length ? cells : [f.on], item: f.item, frame: { at: f.at, facing: f.facing } };
    });
}
