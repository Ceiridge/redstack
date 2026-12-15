/**
 * Visualisation: data model, isometric SVG renderer (debug view) and a
 * standalone interactive HTML viewer with an optional textured 3D view.
 *
 * The model combines blocks, instances, port flows, bottlenecks and findings
 * with locations, so design, flow model and measurements can be shown in one
 * picture. Block colours and shapes come from a BlockRegistry, not from a
 * hard-coded list.
 */

import { type BlockInfo, type BlockRegistry, type DatasheetEntry, type Diagnostic, type ResolvedAssembly, type Vec3, add, formatBlock, manualFields, rotateVec } from "@redstack/core";
import { type FlowAnalysis, requiredInputs } from "@redstack/flow";
import { type BlockStyle, type RenderOptions, type Shape, renderSvg } from "./render.js";

export { type BlockStyle, type RenderOptions, type Shape, renderSvg } from "./render.js";
export { type HtmlOptions, figureDirection, toHtml } from "./viewer.js";

export interface VizModel {
  readonly schemaVersion: 1;
  readonly name: string;
  readonly blocks: ReadonlyArray<{ pos: Vec3; block: string; instance: string; style?: BlockStyle }>;
  readonly instances: ReadonlyArray<{ id: string; type: string; status: string; origin: Vec3; rotation: number }>;
  readonly edges: ReadonlyArray<{
    from: string;
    to: string;
    perHour: number;
    /** Utilisation of the source if it is a bottleneck (> 1 = items back up before it) */
    utilization?: number;
    cells: readonly Vec3[];
  }>;
  readonly highlights: ReadonlyArray<{ at: Vec3; severity: Diagnostic["severity"]; message: string; code?: string }>;
  /** Short summary lines, e.g. yield and storage fill time */
  readonly summary: readonly string[];
  /**
   * What an operator needs, in assembly coordinates: the assembly's own notes, notes placed at a block
   * (`c.note(text, at)`) and the open ports. A note repeated in several copies of a part is listed once.
   */
  readonly operation?: readonly string[];
  /** The assembly's own notes that are not placed at a block: general instructions */
  readonly generalNotes?: readonly string[];
  readonly guide?: ReadonlyArray<{ title: string; text: string; links: readonly { label: string; at: Vec3 }[] }>;
  /** Headline figures the assembly declares (`c.delivers`, `c.needs`) */
  readonly datasheet?: readonly DatasheetEntry[];
  /** The in-game test the figures were checked with, if one was given */
  readonly test?: TestSummary;
  /** Everything else: notes of nested parts, levers, supply and storage ports. Shown collapsed. */
  readonly details?: readonly string[];
  /** One marker per operator note, grouped by block; a note repeated in copies of a part lists its other places in `also`. */
  readonly notePins?: ReadonlyArray<{ at: Vec3; messages: readonly string[]; also?: readonly Vec3[] }>;
  /**
   * Item frames that label operator containers (`c.label`): the cell each hangs in, where it faces, the block it
   * hangs on and the item it shows
   */
  readonly frames?: ReadonlyArray<{ at: Vec3; facing: "north" | "east" | "south" | "west"; on: Vec3; item: string }>;
  /** Item icons as data URLs (PNG from the resource pack), by item id, for the frames */
  readonly icons?: Readonly<Record<string, string>>;
  /** What it takes to build: size in blocks (X, Y, Z) and the items to place, most first */
  readonly build?: {
    readonly size: Vec3;
    readonly blocks: number;
    /** Cells of the bounding box (blocks and cells kept clear): what is dug out underground */
    readonly dig: number;
    readonly materials: ReadonlyArray<{ item: string; count: number }>;
    /** Steps besides placing blocks: containers to fill by hand, block data to set (crafter slots …), item frames to hang */
    readonly handSteps: number;
  };
}

/**
 * The items a player places for a block state: a wall torch is a torch, dust is redstone, a water source a
 * water bucket (a waterlogged block needs one too), a double slab two slabs. Blocks nobody places (bubble
 * columns, piston heads, air) need nothing.
 */
export function itemsFor(id: string, props: Readonly<Record<string, unknown>>): Array<[string, number]> {
  const name = id.replace(/^minecraft:/, "");
  const out: Array<[string, number]> = [];
  if (props["waterlogged"] === true) out.push(["water_bucket", 1]);
  if (["air", "cave_air", "void_air", "bubble_column", "piston_head", "moving_piston", "fire"].includes(name)) return out;
  if (name === "water") return [["water_bucket", 1]];
  if (name === "water_cauldron" && Number(props["level"]) === 3) return [["cauldron", 1], ["water_bucket", 1]];
  if (name === "lava") return [["lava_bucket", 1]];
  if (name === "kelp_plant") return [...out, ["kelp", 1]];
  if (name === "redstone_wire") return [...out, ["redstone", 1]];
  if (name === "tripwire") return [...out, ["string", 1]];
  if (name.endsWith("_slab") && props["type"] === "double") return [...out, [name, 2]];
  const wall = name.match(/^(.*)_wall_(torch|sign|hanging_sign|banner|head|skull|fan)$/);
  if (wall) return [...out, [`${wall[1]}_${wall[2]}`, 1]];
  if (name === "wall_torch") return [...out, ["torch", 1]];
  return [...out, [name, 1]];
}

/** Block kinds drawn as something other than a cube. */
const SHAPE_BY_KIND: Readonly<Record<string, Shape>> = {
  "minecraft:fence": "post",
  "minecraft:wall": "post",
  "minecraft:iron_bars": "post",
  "minecraft:end_rod": "post",
  "minecraft:slab": "slab",
  "minecraft:carpet": "flat",
  "minecraft:wool_carpet": "flat",
  "minecraft:redstone_wire": "flat",
  "minecraft:rail": "flat",
  "minecraft:powered_rail": "flat",
  "minecraft:detector_rail": "flat",
  "minecraft:pressure_plate": "flat",
  "minecraft:weighted_pressure_plate": "flat",
  "minecraft:cactus": "inset",
  "minecraft:chest": "inset",
  "minecraft:ender_chest": "inset",
  "minecraft:trapped_chest": "inset",
};

/** How to draw a block, from its registry facts. */
export function blockStyle(info: BlockInfo): BlockStyle {
  const [r, g, b] = info.color;
  const hex = `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
  const liquid = info.kind === "minecraft:liquid";
  const seeThrough = info.tags.includes("minecraft:impermeable") || info.kind.includes("leaves");
  const shape: Shape = SHAPE_BY_KIND[info.kind] ?? (info.fullCube ? "cube" : "inset");
  return {
    // Water and lava textures are tinted in game; their average texture colour is grey
    color: liquid && info.id === "minecraft:water" ? "#3f76e4" : hex,
    shape,
    ...(liquid ? { opacity: 0.6 } : seeThrough ? { opacity: 0.45 } : {}),
    solid: shape === "cube" && !liquid && !seeThrough,
  };
}

export interface VizOptions {
  /** Count the blocks the player places before water flows and other block updates run. */
  readonly buildSource?: ResolvedAssembly;
  /** Colours and shapes from block facts; without it blocks get stable fallback colours */
  readonly registry?: BlockRegistry;
  /** A test report's result, shown with the headline figures */
  readonly test?: TestSummary;
  /** Item icons as data URLs by item id, for the item frames (see VizModel.icons) */
  readonly icons?: Readonly<Record<string, string>>;
}

/** What the viewer shows of a test report (see @redstack/testing's TestReport). */
export interface TestSummary {
  readonly measuredOnly?: boolean;
  readonly scenario: string;
  readonly backend: string;
  readonly passed: boolean;
  /** Mean measured rate per item */
  readonly measuredPerHour: Readonly<Record<string, number>>;
  /** Game ticks of the first run */
  readonly ticks: number;
  readonly runs: number;
  readonly comparison?: {
    readonly before: TestHeadline;
    readonly after: TestHeadline;
    readonly rows: readonly { label: string; before: number | null; after: number | null; change: number | null }[];
  };
}

type TestHeadline = Pick<TestSummary, "scenario" | "backend" | "passed" | "measuredOnly" | "ticks" | "runs">;

export function toVizModel(a: ResolvedAssembly, flow?: FlowAnalysis, diagnostics: readonly Diagnostic[] = [], options: VizOptions = {}): VizModel {
  // Utilisation belongs to the throttled output of a bottlenecked component
  const util = new Map<string, number>();
  for (const b of flow?.bottlenecks ?? []) util.set(`${b.instanceId}.${b.to}`, b.utilization);

  const highlights: Array<VizModel["highlights"][number]> = diagnostics
    .filter((d): d is Diagnostic & { at: Vec3 } => d.at !== undefined)
    .map((d) => ({ at: d.at, severity: d.severity, message: d.message, code: d.code }));
  for (const b of flow?.bottlenecks ?? []) {
    // Mark the last accepting cell: that is where the backlog shows up first in a belt
    const cells = a.instances.get(b.instanceId)?.ports.get(b.from)?.absCells ?? [];
    const at = cells[cells.length - 1];
    if (at) {
      highlights.push({
        at,
        severity: "warning",
        code: "bottleneck",
        message: `Bottleneck in ${b.instanceId}: ${Math.round(b.inflowPerHour)}/h arrive, ${Math.round(b.capacityPerHour)}/h pass (${Math.round(b.utilization * 100)}%)`,
      });
    }
  }

  const summary: string[] = [];
  if (flow) {
    const inputs = Object.entries(requiredInputs(flow));
    for (const [item, r] of inputs) summary.push(`${item.replace("minecraft:", "")}: ${r.toFixed(1)}/h required from outside`);
    if (!inputs.length) summary.push("No recurring input in the flow model.");
  }
  for (const [item, r] of Object.entries(flow?.storedPerHour ?? {})) summary.push(`${item.replace("minecraft:", "")}: ${r.toFixed(1)}/h into storage`);
  for (const s of flow?.sinks ?? []) {
    summary.push(`${s.instanceId} full after ${Number.isFinite(s.hoursToFull) ? `${s.hoursToFull.toFixed(1)} h` : "never"}`);
  }

  const styles = new Map<string, BlockStyle | undefined>();
  const operation = new Set<string>();
  const general = new Set<string>();
  const guide: { title: string; text: string; links: { label: string; at: Vec3 }[] }[] = [];
  const datasheet: DatasheetEntry[] = [];
  const details = new Set<string>();
  // Operator notes by text, with every place they occur (copies of one part repeat them)
  const located = new Map<string, Vec3[]>();
  const locate = (text: string, at: Vec3) => {
    const places = located.get(text);
    if (!places) located.set(text, [at]);
    else if (!places.some((p) => p.join() === at.join())) places.push(at);
  };
  for (const i of a.instances.values()) {
    for (const p of i.ports.values()) {
      const rates = i.template.rates;
      const supply = rates.find((r) => r.type === "produces" && r.port === p.name && r.external);
      const storage = rates.some((r) => r.type === "stores" && r.port === p.name);
      const exposed = a.openPorts.some((e) => e.instanceId === i.id && e.port === p.name);
      if (!supply && !storage && !exposed) continue;
      const label = storage ? "Collect" : supply ? "Supply outlet" : p.kind === "signal" ? "Signal" : p.direction === "in" ? "Input" : "Output";
      const item = p.item ?? (supply?.type === "produces" ? supply.item : undefined);
      const text = `${label}: ${p.name}${item ? ` — ${item}` : ""}.${p.description ? ` ${p.description}` : ""}`;
      const cell = p.absCells.find((v) => a.blocks.has(v.join(",")));
      if (exposed && cell) locate(text, cell);
      else details.add(`${i.id}.${text.replace(/\.( |$)/, ` at ${p.absCells.map((v) => `(${v.join(", ")})`).join(", ")}.$1`)}`);
    }
    for (const note of i.template.notes) (i.parent ? details : operation).add(i.parent ? `${i.id} at (${i.origin.join(", ")}): ${note}` : note);
    if (!i.parent) for (const note of i.template.notes) general.add(note);
    if (!i.parent) datasheet.push(...(i.template.datasheet ?? []));
    if (!i.parent) for (const text of i.template.notes) guide.push({ title: "", text, links: [] });
    for (const note of i.template.locatedNotes ?? []) {
      const at = add(i.origin, rotateVec(note.at, i.rotation));
      locate(note.text, at);
      if (!i.parent && note.step) {
        const step = guide[note.step.index]!;
        step.title = note.step.title;
        step.links.push({ label: note.step.label, at });
      }
    }
    for (const block of i.template.blocks) {
      if (block.block.id !== "minecraft:lever") continue;
      const pos = add(i.origin, rotateVec(block.pos, i.rotation));
      details.add(`Lever at (${pos.join(", ")}), saved ${String(block.block.props["powered"]) === "true" ? "powered" : "unpowered"}.`);
    }
  }
  const byCell = new Map<string, { at: Vec3; messages: string[] }>();
  for (const [text, places] of located) {
    const at = places[0]!;
    const more = places.length > 1 ? ` (×${places.length}: the same at ${places.slice(1).map((p) => `(${p.join(", ")})`).join(", ")})` : "";
    operation.add(`(${at.join(", ")}): ${text}${more}`);
    for (const pos of places) {
      const pinned = byCell.get(pos.join());
      if (pinned) pinned.messages.push(text);
      else byCell.set(pos.join(), { at: pos, messages: [text] });
    }
  }
  // Share a number only when the entire note matches. A second message at one copy
  // must not erase the other locations or give their links the number zero.
  const notePins = new Map<string, { at: Vec3; messages: string[]; also?: Vec3[] }>();
  for (const pin of byCell.values()) {
    const key = JSON.stringify(pin.messages);
    const first = notePins.get(key);
    if (first) (first.also ??= []).push(pin.at);
    else notePins.set(key, pin);
  }
  for (const pin of notePins.values()) {
    if (pin.also) pin.messages = pin.messages.map((text) => `${text} (×${pin.also!.length + 1})`);
  }
  const styleFor = (id: string) => {
    if (!options.registry) return undefined;
    if (!styles.has(id)) {
      const info = options.registry.info(id);
      styles.set(id, info ? blockStyle(info) : undefined);
    }
    return styles.get(id);
  };

  return {
    schemaVersion: 1,
    name: a.name,
    blocks: [...a.blocks.values()].map((b) => {
      const style = styleFor(b.block.id);
      return { pos: b.pos, block: formatBlock(b.block), instance: b.instanceId, ...(style ? { style } : {}) };
    }),
    instances: [...a.instances.values()].map((i) => ({
      id: i.id,
      type: i.template.typeName,
      status: i.template.status,
      origin: i.origin,
      rotation: i.rotation,
    })),
    edges: a.connections.map((c) => {
      const fromK = `${c.from.instanceId}.${c.from.port}`;
      const toK = `${c.to.instanceId}.${c.to.port}`;
      const u = util.get(fromK);
      return {
        from: fromK,
        to: toK,
        perHour: flow?.ports.get(fromK)?.totalPerHour ?? 0,
        ...(u !== undefined ? { utilization: u } : {}),
        cells: a.instances.get(c.from.instanceId)?.ports.get(c.from.port)?.absCells ?? [],
      };
    }),
    highlights,
    summary,
    operation: [...operation],
    generalNotes: [...general],
    datasheet,
    ...(options.test ? { test: options.test } : {}),
    details: [...details],
    notePins: [...notePins.values()],
    ...(guide.some((s) => s.links.length) ? { guide } : {}),
    ...(a.frames?.length ? { frames: a.frames.map((f) => ({ at: f.at, facing: f.facing, on: f.on, item: f.item })) } : {}),
    ...(a.frames?.length && options.icons
      ? { icons: Object.fromEntries([...new Set(a.frames.map((f) => f.item))].filter((i) => options.icons![i]).map((i) => [i, options.icons![i]!])) }
      : {}),
    build: buildInfo(options.buildSource ?? a),
  };
}

function buildInfo(a: ResolvedAssembly): NonNullable<VizModel["build"]> {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const counts = new Map<string, number>();
  let blocks = 0;
  let handSteps = 0;
  const grow = (p: Vec3) => {
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i]!, p[i]!);
      hi[i] = Math.max(hi[i]!, p[i]!);
    }
  };
  for (const c of a.clear.values()) grow(c.pos);
  for (const b of a.blocks.values()) {
    grow(b.pos);
    blocks++;
    if (b.block.items?.length || manualFields(b.block).length) handSteps++;
    for (const [item, n] of itemsFor(b.block.id, b.block.props)) counts.set(item, (counts.get(item) ?? 0) + n);
  }
  // Item frames: hung by hand, one item in each
  for (const f of a.frames ?? []) {
    handSteps++;
    for (const item of ["item_frame", f.item.replace(/^minecraft:/, "")]) counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  const size: Vec3 = blocks ? [hi[0]! - lo[0]! + 1, hi[1]! - lo[1]! + 1, hi[2]! - lo[2]! + 1] : [0, 0, 0];
  const materials = [...counts].map(([item, count]) => ({ item, count })).sort((x, y) => y.count - x.count || x.item.localeCompare(y.item));
  return { size, blocks, dig: size[0] * size[1] * size[2], materials, handSteps };
}

/** Standalone SVG, e.g. for documentation. */
export function toSvg(model: VizModel, options: RenderOptions = {}): string {
  return renderSvg(model, options);
}

