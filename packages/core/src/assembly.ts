/**
 * Assembly: the top-level component of a design, plus resolution of the
 * component tree into absolute blocks, ports and connections.
 *
 *   const farm = assembly("cactus-farm", (f) => {
 *     f.add(CactusRow({ cells: 16 })).to(Chest);
 *   });
 *   const resolved = farm.resolve();
 */

import { type DecorOptions, applyDecor } from "./decor.js";
import { type BlockSpec, REDSTONE_RELEVANT, rotateBlock } from "./blocks.js";
import {
  type BuildContext,
  ComponentBuilder,
  type ComponentTemplate,
  DEFAULT_CONTEXT,
  type DesignVariant,
  type MaterialUse,
  type PlacedBy,
  type PortDef,
  type PortEndpoint,
} from "./component.js";
import type { Diagnostic } from "./diagnostics.js";
import type { Environment } from "./environment.js";
import { type ItemFrame, withFrames } from "./labels.js";
import { type Rotation, type Vec3, add, key, normalizeRotation, rotateVec } from "./geometry.js";
import type { MaterialChoices } from "./materials.js";
import { type Palette, applyPalette } from "./palette.js";
import { paletteNamed } from "./palettes.js";

export interface ResolvedPort extends PortDef {
  readonly instanceId: string;
  /** absolute cells */
  readonly absCells: readonly Vec3[];
}

export interface ResolvedInstance {
  /** Path in the component tree, e.g. "CactusRow#1/HopperLine#1" */
  readonly id: string;
  readonly template: ComponentTemplate;
  readonly origin: Vec3;
  readonly rotation: Rotation;
  /** Own ports only (exposed ports are resolved to the child that owns them) */
  readonly ports: ReadonlyMap<string, ResolvedPort>;
  readonly parent?: string;
  /** How its parent places it (see PlacedBy); missing for the root and for generated wires and routes */
  readonly placedBy?: PlacedBy;
}

export interface ResolvedBlock {
  readonly pos: Vec3;
  readonly block: BlockSpec;
  readonly instanceId: string;
  /** The block a palette replaced here (see palette.ts) */
  readonly restyledFrom?: string;
}

export interface Connection {
  readonly from: { readonly instanceId: string; readonly port: string };
  readonly to: { readonly instanceId: string; readonly port: string };
}

export interface ResolvedAssembly {
  readonly name: string;
  readonly env: Environment;
  readonly instances: ReadonlyMap<string, ResolvedInstance>;
  /** All blocks, keyed "x,y,z" */
  readonly blocks: ReadonlyMap<string, ResolvedBlock>;
  /** Cells that must stay free, with the instances that need them */
  readonly clear: ReadonlyMap<string, { readonly pos: Vec3; readonly instances: readonly string[] }>;
  /** Connections between ports that own cells (exposed ports resolved) */
  readonly connections: readonly Connection[];
  readonly materials: ReadonlyArray<MaterialUse & { readonly instanceId: string }>;
  /** Ports of the root that lead outside (they may stay unconnected) */
  readonly openPorts: ReadonlyArray<{ readonly instanceId: string; readonly port: string }>;
  readonly diagnostics: readonly Diagnostic[];
  /** Item frames hung for the labels (`c.label`) by `resolve()` (labels.ts): entities, not blocks */
  readonly frames?: readonly ItemFrame[];
  readonly hopperCarts?: readonly Vec3[];
}

/** Union over repeated parts; scope to one subtree when testing a single lane. */
export function groupCells(a: ResolvedAssembly, name: string, within?: string): Vec3[] {
  const cells = new Map<string, Vec3>();
  for (const i of a.instances.values()) {
    if (within && within !== i.id && !i.id.startsWith(`${within}/`)) continue;
    for (const p of i.template.groups?.get(name) ?? []) {
      const at = add(i.origin, rotateVec(p, i.rotation));
      cells.set(key(at), at);
    }
  }
  if (!cells.size) throw new Error(`${within ?? a.name}: no cells in group "${name}". Declare it with group().`);
  return [...cells.values()];
}

/** A plain wall can belong to both neighbors. Stateful blocks and redstone cannot. */
export function canShareBlock(a: BlockSpec, b: BlockSpec): boolean {
  return a.id === b.id && !REDSTONE_RELEVANT.has(a.id) && !Object.keys(a.props).length && !Object.keys(b.props).length;
}

/** Trace paths from selected output ports. Stop at a shared receiver after visiting it once. */
export function downstream(a: ResolvedAssembly, source: string, ports: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [source];
  for (const id of queue) {
    for (const { from, to } of a.connections) {
      if (from.instanceId !== id || (id === source && !ports.includes(from.port))) continue;
      if (to.instanceId === source || seen.has(to.instanceId)) continue;
      seen.add(to.instanceId);
      queue.push(to.instanceId);
    }
  }
  return seen;
}

export interface AssemblyOptions {
  readonly env?: Environment;
  /** Material overrides by role, e.g. { cactusBreaker: "minecraft:spruce_fence" } */
  readonly materials?: MaterialChoices;
  /** The look of the export: a palette or its name ("deepslate", "timber", "quartz"; see palettes.ts) */
  readonly palette?: Palette | string;
}

/** A look (palette, decoration) and, for `redstack squeeze`, a variant of the design (moves, layout box) */
export interface ResolveOptions extends DesignVariant {
  /** Overrides the assembly's palette; `null` resolves without one */
  readonly palette?: Palette | string | null;
  /** Adds decoration in the palette's blocks where people look (needs a palette); see decor.ts */
  readonly decor?: boolean | DecorOptions;
}

// Workspace links can load the same package at several paths under --preserve-symlinks.
const assemblyBrand = Symbol.for("@redstack/core/Assembly");
export function isAssembly(value: unknown): value is Assembly {
  return typeof value === "object" && value !== null && assemblyBrand in value && value[assemblyBrand] === true;
}

/** The top-level component of a design. Has every builder method, plus `resolve()`. */
export class Assembly extends ComponentBuilder {
  readonly [assemblyBrand] = true;
  readonly palette: Palette | undefined;

  constructor(name: string, options: AssemblyOptions = {}) {
    const ctx: BuildContext = { env: options.env ?? DEFAULT_CONTEXT.env, materials: options.materials ?? {} };
    super(name, ctx);
    this.palette = typeof options.palette === "string" ? paletteNamed(options.palette) : options.palette;
  }

  resolve(options: ResolveOptions = {}): ResolvedAssembly {
    const variant = { ...(options.moves ? { moves: options.moves } : {}), ...(options.layoutBox ? { layoutBox: options.layoutBox } : {}) };
    const resolved = flatten(this.finish("draft", {}, variant), this.name, this.ctx.env);
    const chosen = options.palette === undefined ? this.palette : options.palette;
    // Frames last: they hang only in cells that stay empty, decoration included
    if (chosen === null || chosen === undefined) {
      if (options.decor) throw new Error("Decoration uses a palette's blocks: choose a palette too.");
      return this.#checkLimits(withFrames(resolved));
    }
    const palette = typeof chosen === "string" ? paletteNamed(chosen) : chosen;
    const styled = applyPalette(resolved, palette);
    return this.#checkLimits(withFrames(options.decor ? applyDecor(styled, palette, options.decor === true ? {} : options.decor) : styled));
  }

  #checkLimits(a: ResolvedAssembly): ResolvedAssembly {
    const { maxSize, maxBlocks, maxFrames } = this.layoutLimits;
    if (!maxSize && maxBlocks === undefined && maxFrames === undefined) return a;
    const diagnostics = [...a.diagnostics];
    const check = (what: string, value: number, limit?: number) => {
      if (limit !== undefined && value > limit) diagnostics.push({ severity: "error", code: "layout-budget",
        message: `${a.name}: ${what} ${value} exceeds ${limit}. Reduce the layout or raise the limit.` });
    };
    check("blocks", a.blocks.size, maxBlocks);
    check("frames", a.frames?.length ?? 0, maxFrames);
    if (maxSize) {
      const { min, max } = bounds(a);
      maxSize.forEach((n, i) => check("XYZ"[i]!, max[i]! - min[i]! + 1, n));
    }
    return { ...a, diagnostics };
  }
}

/** Creates an assembly and runs `build` on it. */
export function assembly(name: string, build: (a: Assembly) => void, options: AssemblyOptions = {}): Assembly {
  const a = new Assembly(name, options);
  build(a);
  return a;
}

/** Resolves a component tree into absolute positions. */
export function flatten(root: ComponentTemplate, name: string, env: Environment): ResolvedAssembly {
  const instances = new Map<string, ResolvedInstance>();
  const hopperCarts: Vec3[] = [];
  const blocks = new Map<string, ResolvedBlock>();
  const clear = new Map<string, { pos: Vec3; instances: string[] }>();
  const diagnostics: Diagnostic[] = [];
  const pending: Array<{ from: { path: string; ep: PortEndpoint }; to: { path: string; ep: PortEndpoint } }> = [];
  const materials: Array<MaterialUse & { instanceId: string }> = [];
  const templates = new Map<string, ComponentTemplate>();

  const childPath = (parent: string, id: string) => (parent === name ? id : `${parent}/${id}`);

  const visit = (t: ComponentTemplate, path: string, origin: Vec3, rot: Rotation, parent?: string, placedBy?: PlacedBy): void => {
    templates.set(path, t);
    const toAbs = (v: Vec3) => add(origin, rotateVec(v, rot));
    for (const cell of t.hopperCarts ?? []) hopperCarts.push(toAbs(cell));
    const ports = new Map<string, ResolvedPort>();
    for (const [n, def] of t.ports) ports.set(n, { ...def, instanceId: path, absCells: def.cells.map(toAbs) });
    instances.set(path, { id: path, template: t, origin, rotation: rot, ports, ...(parent ? { parent } : {}), ...(placedBy ? { placedBy } : {}) });

    for (const b of t.blocks) {
      const pos = toAbs(b.pos);
      const k = key(pos);
      const existing = blocks.get(k);
      if (existing && canShareBlock(existing.block, b.block)) continue;
      if (existing) {
        diagnostics.push({
          severity: "error",
          code: "overlap",
          message: `Cell (${k}) is occupied twice: ${existing.instanceId} (${existing.block.id}) and ${path} (${b.block.id}).`,
          at: pos,
          instances: [existing.instanceId, path],
        });
        continue;
      }
      blocks.set(k, { pos, block: rotateBlock(b.block, rot), instanceId: path });
    }
    for (const c of t.clear) {
      const pos = toAbs(c);
      const k = key(pos);
      const entry = clear.get(k) ?? { pos, instances: [] };
      entry.instances.push(path);
      clear.set(k, entry);
    }
    for (const d of t.diagnostics) {
      diagnostics.push({
        ...d,
        message: `${path}: ${d.message}`,
        ...(d.at ? { at: toAbs(d.at) } : {}),
        ...(d.instances ? { instances: d.instances.map((i) => childPath(path, i)) } : {}),
      });
    }
    for (const m of t.materials) materials.push({ ...m, instanceId: path });
    for (const c of t.connections) pending.push({ from: { path, ep: c.from }, to: { path, ep: c.to } });
    for (const child of t.children) {
      visit(child.template, childPath(path, child.id), toAbs(child.origin), normalizeRotation(rot + child.rotation), path, child.placedBy);
    }
  };
  visit(root, name, [0, 0, 0], 0);

  // Resolve a port reference to the instance that owns its cells
  const resolvePort = (path: string, port: string): { instanceId: string; port: string } | undefined => {
    const t = templates.get(path);
    if (!t) return undefined;
    if (t.ports.has(port)) return { instanceId: path, port };
    const exp = t.exposed.get(port);
    return exp ? resolvePort(childPath(path, exp.child), exp.port) : undefined;
  };
  const resolveEndpoint = (path: string, ep: PortEndpoint) => resolvePort(ep.child ? childPath(path, ep.child) : path, ep.port);

  // A bus made of children's signal ports (`c.bus`), possibly re-exported: its bits, resolved like ports
  const resolveBus = (path: string, port: string, depth = 0): Array<{ instanceId: string; port: string } | undefined> | undefined => {
    const t = templates.get(path);
    if (!t || depth > 32) return undefined;
    const bits = t.buses?.get(port);
    if (bits) return bits.map((b) => resolvePort(childPath(path, b.child), b.port));
    const exp = t.ports.has(port) ? undefined : t.exposed.get(port);
    return exp ? resolveBus(childPath(path, exp.child), exp.port, depth + 1) : undefined;
  };
  const busOf = (path: string, ep: PortEndpoint) => resolveBus(ep.child ? childPath(path, ep.child) : path, ep.port);

  const connections: Connection[] = [];
  for (const c of pending) {
    const fromBits = busOf(c.from.path, c.from.ep);
    const toBits = busOf(c.to.path, c.to.ep);
    if (fromBits || toBits) {
      const label = `${c.from.path}.${c.from.ep.child ? `${c.from.ep.child}.` : ""}${c.from.ep.port} → ${c.to.path}.${c.to.ep.child ? `${c.to.ep.child}.` : ""}${c.to.ep.port}`;
      if (!fromBits || !toBits) {
        diagnostics.push({ severity: "error", code: "port-kind", message: `Connection ${label}: a bus of signal ports connects only to another such bus.` });
      } else if (fromBits.length !== toBits.length) {
        diagnostics.push({ severity: "error", code: "bus-width", message: `Connection ${label}: bus width ${fromBits.length} ≠ ${toBits.length}.` });
      } else {
        fromBits.forEach((from, k) => {
          const to = toBits[k];
          if (from && to) connections.push({ from, to });
        });
      }
      continue;
    }
    const from = resolveEndpoint(c.from.path, c.from.ep);
    const to = resolveEndpoint(c.to.path, c.to.ep);
    if (from && to) connections.push({ from, to });
  }

  // Free cells must not hold blocks of other instances
  for (const [k, c] of clear) {
    const b = blocks.get(k);
    if (!b) continue;
    diagnostics.push({
      severity: "error",
      code: "reserved-cell",
      message: `Cell (${k}) must stay free for ${c.instances.join(", ")}, but ${b.instanceId} places ${b.block.id} there.`,
      at: c.pos,
      instances: [...c.instances, b.instanceId],
    });
  }

  const openPorts = [...root.portView.keys()]
    .map((p) => resolvePort(name, p))
    .filter((p): p is { instanceId: string; port: string } => p !== undefined);

  return { name, env, instances, blocks, clear, connections, materials, openPorts, diagnostics,
    ...(hopperCarts.length && { hopperCarts }) };
}

/** Bounding box of all blocks, free cells and port cells (inclusive). */
export function bounds(a: ResolvedAssembly): { min: Vec3; max: Vec3 } {
  const cells: Vec3[] = [...a.blocks.values()].map((b) => b.pos);
  for (const c of a.clear.values()) cells.push(c.pos);
  for (const i of a.instances.values()) for (const p of i.ports.values()) cells.push(...p.absCells);
  if (cells.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of cells) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, c[k]!);
      max[k] = Math.max(max[k]!, c[k]!);
    }
  }
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/** Block counts by id (without states) and installed hopper carts, most used first. */
export function billOfMaterials(a: ResolvedAssembly): Array<{ id: string; count: number }> {
  const counts = new Map<string, number>();
  for (const b of a.blocks.values()) counts.set(b.block.id, (counts.get(b.block.id) ?? 0) + 1);
  if (a.hopperCarts?.length) counts.set("minecraft:hopper_minecart", a.hopperCarts.length);
  return [...counts].map(([id, count]) => ({ id, count })).sort((x, y) => y.count - x.count || x.id.localeCompare(y.id));
}
