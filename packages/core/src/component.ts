/**
 * Components – the one building concept of redstack.
 *
 * A component has blocks, ports, a rate model, and may contain other
 * components (children) whose ports it can connect and re-export. A farm is
 * just a component at the top (see Assembly), so designs compose without
 * limit: a cell, a row of cells, a farm of rows, a base of farms.
 *
 * Blocks are placed through relations (`above`, `inFrontOf`, …) and children
 * dock onto each other through ports (`attach`, `to`), so coordinates are only
 * needed where geometry is genuinely irregular.
 */

import { type Block, type BlockSpec, block as makeBlock, mirrorBlock, rotateBlock } from "./blocks.js";
import type { Diagnostic } from "./diagnostics.js";
import type { MachineContract } from "./contracts.js";
import type { LabelDecl } from "./labels.js";
import { type Environment, VANILLA_26_3, hopperItemsPerHour } from "./environment.js";
import {
  type Dir,
  type HorizontalDir,
  type RelDir,
  type Rotation,
  type Vec3,
  DIR_VECTORS,
  OPPOSITE,
  add,
  isRelDir,
  key,
  normalizeRotation,
  relToLocal,
  rotateVec,
  sub,
} from "./geometry.js";
import { type MaterialChoices, type MaterialSlot, chooseMaterial, isMaterialSlot } from "./materials.js";
import { type CrosstalkBlock, type CrosstalkWorld, crosstalkAround } from "./crosstalk.js";
import { type FreeItem, type LayoutEnd, type LayoutLink, type LayoutPlacement, type LayoutSolution, type LayoutWeights, solveLayout } from "./layout.js";
import { type HopperCell, type RouteResult, type RoutingWorld, conductsRedstone, dustPoweredCells, hopperSplit, hopperTarget, hopperTree, poweredCells, routeHoppers } from "./routing.js";
import { M } from "./materials.js";
import { type WireOptions, routeWire } from "./wiring.js";
import { type WaterChannel, planWaterChannel } from "./water-route.js";

// ---------- Ports and rates ----------

/**
 * Port kinds. "items" and "fluid" are for farms, "signal" and "bus" for
 * redstone logic. New kinds can be added here without touching the rest.
 */
export type PortKind = "items" | "fluid" | "signal" | "bus";
export type PortDirection = "in" | "out";

export interface PortDef {
  readonly name: string;
  readonly direction: PortDirection;
  readonly kind: PortKind;
  /**
   * in:  cells that accept something (e.g. the hoppers of a collection belt).
   * out: target cells that something is delivered to (e.g. the block below a hopper).
   * A connection is geometrically valid if all targets of the output lie on
   * cells of the input.
   */
  readonly cells: readonly Vec3[];
  /** Bit width of bus ports */
  readonly width?: number;
  /** Optional item filter, e.g. "minecraft:cactus" */
  readonly item?: string;
  /** May stay unconnected without a warning */
  readonly optional?: boolean;
  readonly description?: string;
}

/** Where a number comes from; needed to compare model and measurement later. */
export type RateBasis = "game-mechanic" | "measured" | "estimate";

/** A headline figure of a build: an item it delivers or an operator puts in, per hour. */
export interface DatasheetEntry {
  readonly kind: "delivers" | "needs";
  readonly item: string;
  readonly perHour: number;
  readonly basis: RateBasis;
  /** Where the number comes from, e.g. the test that measured it */
  readonly note?: string;
}

/**
 * How long a signal takes from an input port to an output port of a component, in game ticks: the shortest and
 * longest over all input changes (a torch turns on and off in the same time, a dust line takes none). Static timing
 * analysis (timing.ts) adds these along connections.
 */
export interface DelayDecl {
  readonly from: string;
  readonly to: string;
  readonly minTicks: number;
  readonly maxTicks: number;
  readonly basis: RateBasis;
  readonly note?: string;
}

interface RateMeta {
  readonly basis: RateBasis;
  readonly note?: string;
}

export type RateDecl =
  | (RateMeta & {
      readonly type: "produces";
      readonly port: string;
      readonly item: string;
      readonly perHour: number;
      /** Brought in from outside the design (a chest a player refills): an input for the economy, not a product */
      readonly external?: boolean;
    })
  | (RateMeta & { readonly type: "passes"; readonly from: string; readonly to: string; readonly maxPerHour: number;
      readonly share?: number; readonly excessAbove?: number; readonly pool?: readonly string[]; readonly afterCrafts?: boolean })
  | (RateMeta & { readonly type: "stores"; readonly port: string; readonly capacityItems: number })
  /**
   * Uses up `item`. Without `port` it is bought in from outside (an input for the economy). With `port`, the items
   * arriving there are used up (e.g. tools that wear out); they come from upstream, which counts them.
   */
  | (RateMeta & { readonly type: "consumes"; readonly item: string; readonly perHour: number; readonly port?: string })
  /** Turns `input` arriving at `from` into `output` at `to` (e.g. bone meal → kelp), at most maxPerHour inputs */
  | (RateMeta & {
      readonly type: "converts";
      readonly from: string;
      readonly to: string;
      readonly input: string;
      readonly output: string;
      readonly outputPerInput: number;
      readonly maxPerHour: number;
      /** Further outputs per input at other ports (4 seeds per carved pumpkin, split over two hoppers) */
      readonly byproducts?: ReadonlyArray<{ readonly to: string; readonly item: string; readonly perInput: number }>;
    })
  /**
   * One reason why `from → to` (a passes or converts) cannot go faster, with its own rate: clicks, a busy time, the
   * hoppers that take a byproduct away. The flow uses the lowest; the report lists all, the binding one first.
   */
  | (RateMeta & { readonly type: "limit"; readonly from: string; readonly to: string; readonly perHour: number; readonly reason: string })
  /**
   * A recipe with several ingredients, each arriving at its own port: crafts
   * per hour are set by the scarcest ingredient (inflow ÷ amount per craft),
   * at most maxCraftsPerHour.
   */
  | (RateMeta & {
      readonly type: "crafts";
      readonly inputs: ReadonlyArray<{ readonly from: string; readonly item: string; readonly perCraft: number }>;
      readonly to: string;
      readonly output: string;
      readonly outputPerCraft: number;
      readonly maxCraftsPerHour: number;
      readonly share?: number;
    });

/** A game event a component makes at a cell, with the vibration frequency sculk sensors hear it as. */
export interface SoundDecl {
  readonly event: string;
  readonly frequency: number;
  readonly at: Vec3;
}

/** A sculk sensor at a cell that reacts to one frequency within `radius` blocks. */
export interface ListenerDecl {
  readonly frequency: number;
  readonly radius: number;
  readonly at: Vec3;
}

/** Maturity of a component. Only "game-tested" and above count as working. */
export type ComponentStatus =
  | "draft" // sketched only
  | "unverified" // complete, never tested in-game
  | "game-tested" // automated test on a test server passes
  | "server-verified"; // additionally confirmed on the target server

// ---------- Templates (the result of building a component) ----------

export interface PlacedBlock {
  readonly pos: Vec3;
  readonly block: BlockSpec;
}

/** A port of this component or of one of its children (`child` undefined = this component). */
export interface PortEndpoint {
  readonly child?: string;
  readonly port: string;
}

export interface ChildTemplate {
  readonly id: string;
  readonly template: ComponentTemplate;
  /** Position and rotation in the parent's frame */
  readonly origin: Vec3;
  readonly rotation: Rotation;
  /** How the design places the child; missing for the wires and hopper routes the routers generate */
  readonly placedBy?: PlacedBy;
}

/**
 * How a child got its place: what pins it when something moves (`redstack squeeze`).
 * - `at`: a position of its own. `offset`: relative to the child `from`.
 * - `attach`: docked onto a port of the child `to` (`to()`, `attach`), or of the parent itself when `to` is missing.
 * - `free`: placed by the layout search.
 */
export type PlacedBy =
  | { readonly kind: "at" }
  | { readonly kind: "offset"; readonly from: string }
  | { readonly kind: "attach"; readonly to?: string }
  | { readonly kind: "free" };

/**
 * A variant of a design for one `resolve()`, as `redstack squeeze` tries them: children placed with `.at` moved by
 * an offset, and a box for the layout search. Only the top level (the assembly's own children) is affected.
 */
export interface DesignVariant {
  /** Offsets for children placed with `.at`, by child id; whatever is docked onto them moves along */
  readonly moves?: Readonly<Record<string, Vec3>>;
  /** Replaces the layout's `box` (see LayoutOptions) */
  readonly layoutBox?: { readonly min: Vec3; readonly max: Vec3 };
}

export interface MaterialUse {
  readonly slot: MaterialSlot;
  readonly id: string;
}

export interface ComponentTemplate {
  readonly typeName: string;
  readonly status: ComponentStatus;
  readonly params: Readonly<Record<string, unknown>>;
  readonly blocks: readonly PlacedBlock[];
  /** Cells that must stay free (growth space, fall paths, neighbours of a cactus …) */
  readonly clear: readonly Vec3[];
  /** Own ports */
  readonly ports: ReadonlyMap<string, PortDef>;
  /** Ports re-exported from children */
  readonly exposed: ReadonlyMap<string, Required<PortEndpoint>>;
  /**
   * Bus ports made of children's signal ports (`c.bus`), bit 0 first. A connection between two such buses is a
   * connection per bit; their `portView` entry is a port of kind "bus" with one cell per bit.
   */
  readonly buses?: ReadonlyMap<string, ReadonlyArray<Required<PortEndpoint>>>;
  /** Own and exposed ports, with cells in this component's frame */
  readonly portView: ReadonlyMap<string, PortDef>;
  readonly children: readonly ChildTemplate[];
  readonly connections: ReadonlyArray<{ readonly from: PortEndpoint; readonly to: PortEndpoint }>;
  readonly rates: readonly RateDecl[];
  readonly materials: readonly MaterialUse[];
  readonly notes: readonly string[];
  readonly groups?: ReadonlyMap<string, readonly Vec3[]>;
  readonly contract?: MachineContract;
  readonly locatedNotes?: readonly BlockNote[];
  /** Stationary hopper minecarts centred at the foot of these cells. */
  readonly hopperCarts?: readonly Vec3[];
  /** Game events the component makes, with their vibration frequency, e.g. shearing where a player carves */
  readonly sounds?: readonly SoundDecl[];
  /** Calibrated sculk sensors: where they listen, for which frequency, how far */
  readonly listeners?: readonly ListenerDecl[];
  /**
   * Blocks known to be needed although a short test may not show it (they guard against rare events, such as an
   * item drifting off a plate once in a while). Tools that remove blocks to shrink a design keep them.
   */
  readonly essential?: ReadonlyArray<{ readonly at: Vec3; readonly reason: string }>;
  /** Containers and controls an operator handles, with the item an item frame next to them shows (see labels.ts) */
  readonly labels?: readonly LabelDecl[];
  /** Where people look: the AFK player's cell, the chests an operator opens. Decoration goes near them. */
  readonly viewpoints?: ReadonlyArray<{ readonly at: Vec3; readonly kind: "player" | "operator" }>;
  /** What the build delivers and what an operator puts in, per hour (see `delivers`, `needs`) */
  readonly datasheet?: readonly DatasheetEntry[];
  /** Signal delays from input to output ports, in game ticks (see `delay`) */
  readonly delays?: readonly DelayDecl[];
  /** Static-check findings judged acceptable here, with the reason (see `accept`) */
  readonly accepted?: ReadonlyArray<{ readonly code: string; readonly at: Vec3; readonly reason: string }>;
  /** Problems found while building, positions in this component's frame */
  readonly diagnostics: readonly Diagnostic[];
}

// ---------- Component types ----------

export interface BuildContext {
  readonly env: Environment;
  /** Material overrides by role */
  readonly materials: MaterialChoices;
}

export const DEFAULT_CONTEXT: BuildContext = { env: VANILLA_26_3, materials: {} };

export interface ComponentSpec<P extends object = Record<string, unknown>> {
  readonly type: ComponentType<P>;
  readonly params: Partial<P>;
}

/**
 * A component type. Call it to choose parameters: `HopperLine({ length: 16 })`.
 * Pass the type itself to use the defaults.
 */
export interface ComponentType<P extends object = Record<string, unknown>> {
  (params?: Partial<P>): ComponentSpec<P>;
  readonly componentName: string;
  readonly description: string;
  readonly status: ComponentStatus;
  readonly defaults: Readonly<P>;
  instantiate(params?: Partial<P>, ctx?: BuildContext): ComponentTemplate;
}

export interface ComponentOptions<P extends object> {
  readonly name: string;
  readonly description?: string;
  readonly status?: ComponentStatus;
  /** Parameters with their defaults */
  readonly params?: P;
}

/**
 * Defines a component.
 *
 *   export const Chest = component({ name: "Chest", status: "game-tested" }, (c) => {
 *     const chest = c.block(B.chest());
 *     c.input("in", chest);
 *     c.stores("in", 27 * 64, "game-mechanic");
 *   });
 */
export function component<P extends object = Record<string, never>>(
  options: ComponentOptions<P>,
  build: (c: ComponentBuilder, params: P) => void,
): ComponentType<P> {
  const defaults = (options.params ?? {}) as P;
  const status = options.status ?? "draft";
  const type = ((params?: Partial<P>): ComponentSpec<P> => ({ type, params: params ?? {} })) as ComponentType<P>;
  Object.defineProperties(type, {
    componentName: { value: options.name, enumerable: true },
    description: { value: options.description ?? "", enumerable: true },
    status: { value: status, enumerable: true },
    defaults: { value: defaults, enumerable: true },
    instantiate: {
      value(params?: Partial<P>, ctx: BuildContext = DEFAULT_CONTEXT): ComponentTemplate {
        const p = { ...defaults, ...(params ?? {}) } as P;
        const b = new ComponentBuilder(options.name, ctx);
        build(b, p);
        return b.finish(status, p as Record<string, unknown>);
      },
    },
  });
  return type;
}

const MIRROR_SIDE: Readonly<Record<HorizontalDir, HorizontalDir>> = { north: "north", south: "south", east: "west", west: "east" };

/** Mirror of a point or cell across the x axis */
const mx = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

/**
 * The mirror image of a template (east ↔ west), children included. Mirroring
 * commutes with rotation as M·R(r) = R(−r)·M, so a child at origin o with
 * rotation r becomes a mirrored child at M·o with rotation −r.
 */
export function mirrorTemplate(t: ComponentTemplate): ComponentTemplate {
  const portDef = (d: PortDef): PortDef => ({ ...d, cells: d.cells.map(mx) });
  return {
    ...t,
    blocks: t.blocks.map((b) => ({ pos: mx(b.pos), block: mirrorBlock(b.block) })),
    ...(t.groups && { groups: new Map([...t.groups].map(([name, cells]) => [name, cells.map(mx)])) }),
    clear: t.clear.map(mx),
    ...(t.hopperCarts && { hopperCarts: t.hopperCarts.map(mx) }),
    ports: new Map([...t.ports].map(([n, d]) => [n, portDef(d)])),
    portView: new Map([...t.portView].map(([n, d]) => [n, portDef(d)])),
    children: t.children.map((c) => ({ ...c, origin: mx(c.origin), rotation: normalizeRotation(-c.rotation), template: mirrorTemplate(c.template) })),
    notes: [...t.notes, "mirrored (east ↔ west)"],
    ...(t.locatedNotes ? { locatedNotes: t.locatedNotes.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    ...(t.sounds ? { sounds: t.sounds.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    ...(t.listeners ? { listeners: t.listeners.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    ...(t.essential ? { essential: t.essential.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    ...(t.viewpoints ? { viewpoints: t.viewpoints.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    ...(t.labels ? { labels: t.labels.map((n) => ({ ...n, cells: n.cells.map(mx), ...(n.frame ? { frame: { at: mx(n.frame.at), facing: MIRROR_SIDE[n.frame.facing] } } : {}) })) } : {}),
    ...(t.accepted ? { accepted: t.accepted.map((n) => ({ ...n, at: mx(n.at) })) } : {}),
    diagnostics: t.diagnostics.map((d) => (d.at ? { ...d, at: mx(d.at) } : d)),
  };
}

/**
 * A component's mirror image as a component of its own:
 * `c.add(mirrored(KelpBonemealCore))`. Ports, rates and parameters stay the
 * same; geometry and block states are mirrored east ↔ west. Mirrored
 * redstone usually behaves the same, but not always (update order depends
 * on position) – test it in-game before trusting it.
 */
export function mirrored<P extends object>(type: ComponentType<P>): ComponentType<P> {
  const name = `${type.componentName}Mirrored`;
  const m = ((params?: Partial<P>): ComponentSpec<P> => ({ type: m, params: params ?? {} })) as ComponentType<P>;
  Object.defineProperties(m, {
    componentName: { value: name, enumerable: true },
    description: { value: `${type.description} (mirrored)`, enumerable: true },
    status: { value: type.status === "draft" ? "draft" : "unverified", enumerable: true },
    defaults: { value: type.defaults, enumerable: true },
    instantiate: {
      value(params?: Partial<P>, ctx?: BuildContext): ComponentTemplate {
        return { ...mirrorTemplate(type.instantiate(params, ctx)), typeName: name, status: m.status };
      },
    },
  });
  return m;
}

// ---------- Building blocks ----------

/** A block, a block id, or a material slot (the slot's block, marked with its role for palettes) */
type BlockArg = BlockSpec | string | MaterialSlot;
type CellArg = Placed | Vec3;
type CellsArg = CellArg | ReadonlyArray<CellArg>;

const isVec3 = (x: unknown): x is Vec3 => Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === "number");
const toCells = (arg: CellsArg): Vec3[] =>
  (arg instanceof Placed || isVec3(arg) ? [arg as CellArg] : [...(arg as ReadonlyArray<CellArg>)]).map((x) =>
    x instanceof Placed ? x.pos : x,
  );
const dirVec = (d: RelDir | Dir): Vec3 => DIR_VECTORS[isRelDir(d) ? relToLocal(d) : d];

const HORIZONTAL: readonly RelDir[] = ["forward", "right", "back", "left"];
const ALL: readonly RelDir[] = [...HORIZONTAL, "up", "down"];

/** Handle to a block inside a component. */
export class Placed {
  #pos: Vec3 | undefined;
  readonly block: BlockSpec;
  readonly #owner: ComponentBuilder;

  constructor(owner: ComponentBuilder, block: BlockSpec) {
    this.#owner = owner;
    this.block = block;
  }

  get pos(): Vec3 {
    // The first block whose position is needed, while no block is placed yet, is the anchor at (0,0,0)
    if (!this.#pos && this.#owner._nothingPlaced()) this.at([0, 0, 0]);
    if (!this.#pos) throw new Error(`${this.#owner.name}: block ${this.block.id} has no position yet.`);
    return this.#pos;
  }

  get isPositioned(): boolean {
    return this.#pos !== undefined;
  }

  at(pos: Vec3): this {
    if (this.#pos) throw new Error(`${this.#owner.name}: block ${this.block.id} is already placed.`);
    this.#pos = pos;
    this.#owner._register(this);
    return this;
  }

  /** Places this block next to `other`, `n` steps in direction `dir` (local). */
  nextTo(other: CellArg, dir: RelDir | Dir, n = 1): this {
    const base = other instanceof Placed ? other.pos : other;
    const v = dirVec(dir);
    return this.at(add(base, [v[0] * n, v[1] * n, v[2] * n]));
  }
  above(other: CellArg, n = 1): this {
    return this.nextTo(other, "up", n);
  }
  below(other: CellArg, n = 1): this {
    return this.nextTo(other, "down", n);
  }
  inFrontOf(other: CellArg, n = 1): this {
    return this.nextTo(other, "forward", n);
  }
  behind(other: CellArg, n = 1): this {
    return this.nextTo(other, "back", n);
  }
  leftOf(other: CellArg, n = 1): this {
    return this.nextTo(other, "left", n);
  }
  rightOf(other: CellArg, n = 1): this {
    return this.nextTo(other, "right", n);
  }
  offsetFrom(other: CellArg, offset: Vec3): this {
    return this.at(add(other instanceof Placed ? other.pos : other, offset));
  }

  /** The neighbouring cell in a direction (local), e.g. a hopper's target cell. */
  neighbor(dir: RelDir | Dir, n = 1): Vec3 {
    const v = dirVec(dir);
    return add(this.pos, [v[0] * n, v[1] * n, v[2] * n]);
  }
  get up(): Vec3 {
    return this.neighbor("up");
  }
  get down(): Vec3 {
    return this.neighbor("down");
  }

  /** Neighbouring cells: the four horizontal ones, or all six. */
  neighbors(which: "horizontal" | "all" = "horizontal"): Vec3[] {
    return (which === "horizontal" ? HORIZONTAL : ALL).map((d) => this.neighbor(d));
  }
}

// ---------- Children ----------

export interface PortRef {
  /** undefined = a port of the component being built */
  readonly instance: Instance | undefined;
  readonly port: string;
}

type PlacementSpec =
  | { kind: "none" }
  | { kind: "at"; pos: Vec3 }
  | { kind: "offset"; from: Instance; offset: Vec3 }
  | { kind: "attach"; myPort: string; target: PortRef; cellIndex: number }
  | ({ kind: "free" } & FreeOptions);

type ChildPlacement = { readonly origin: Vec3; readonly rotation: Rotation };

/** Options for placing an instance by the layout search. */
export interface FreeOptions {
  /** Also search the east-west reflection of this part (including nested components). */
  readonly mirror?: boolean;
  /** Origin constraints, in the parent's frame. Distance is Manhattan distance. */
  readonly below?: Instance;
  readonly near?: Instance;
  readonly maxDistance?: number;
  /** Allowed quarter turns (default all four) */
  readonly rotations?: readonly number[];
  /** Box for the instance's origin (default: around the fixed parts) */
  readonly within?: { readonly min: Vec3; readonly max: Vec3 };
}

export interface DockOptions {
  /** Output port of this instance (default: its only output of a matching kind) */
  readonly from?: string;
  /** Input port of the new instance (default: its only input of a matching kind) */
  readonly into?: string;
  /** Which input cell to dock onto (default 0) */
  readonly cellIndex?: number;
}

export interface BlockNote {
  readonly text: string;
  readonly at: Vec3;
  /** Link to a general instruction on the same template. */
  readonly step?: { readonly index: number; readonly title: string; readonly label: string; readonly setupOnly: boolean };
}

/** The assembly supplies its own operator instructions. Keep player positions and all mechanical data. */
function internalTemplate(t: ComponentTemplate): ComponentTemplate {
  return {
    ...t, labels: [], notes: [], locatedNotes: [],
    viewpoints: (t.viewpoints ?? []).filter((v) => v.kind !== "operator"),
    children: t.children.map((child) => ({ ...child, template: internalTemplate(child.template) })),
  };
}

/** Handle to a child component. */
export class Instance {
  readonly id: string;
  readonly #base: ComponentTemplate;
  #reflection?: ComponentTemplate;
  /** @internal */ _reflected = false;
  get template(): ComponentTemplate {
    return this._reflected ? this.#reflection ??= mirrorTemplate(this.#base) : this.#base;
  }
  readonly #parent: ComponentBuilder;
  /** @internal */ _placement: PlacementSpec = { kind: "none" };
  /** @internal */ _rotation: Rotation | undefined;
  /** @internal */ _internal = false;
  readonly #aliases = new Map<string, readonly Vec3[]>();

  /** Give a local group or port a role in the parent, independent of placement order. */
  group(name: string, local: string): this {
    const cells = this.template.groups?.get(local) ?? this.template.portView.get(local)?.cells;
    if (!cells?.length || this.#aliases.has(name) || this.template.groups?.has(name)) {
      throw new Error(`${this.id}: check group name "${name}" and source "${local}".`);
    }
    this.#aliases.set(name, cells);
    return this;
  }

  /** @internal */
  _placedTemplate(): ComponentTemplate {
    const t = this._internal ? internalTemplate(this.template) : this.template;
    const groups = new Map(t.groups);
    for (const [name, cells] of this.#aliases) groups.set(name, this._reflected ? cells.map(([x, y, z]) => [-x, y, z] as Vec3) : cells);
    return this.#aliases.size ? { ...t, groups } : t;
  }

  constructor(parent: ComponentBuilder, id: string, template: ComponentTemplate) {
    this.#parent = parent;
    this.id = id;
    this.#base = template;
  }

  /**
   * Leaves position and rotation to the layout search (see ComponentBuilder.layout):
   * it finds a place where nothing overlaps, connections touch and routes fit,
   * as compactly as it can.
   */
  free(opts: FreeOptions = {}): this {
    if (opts.maxDistance !== undefined && (!opts.near || !Number.isSafeInteger(opts.maxDistance) || opts.maxDistance < 0)) throw new Error("Specify near and a nonnegative maxDistance.");
    for (const ref of [opts.near, opts.below]) if (ref && (ref === this || ref.#parent !== this.#parent)) throw new Error("Choose another part of this assembly as the anchor.");
    this._placement = { kind: "free", ...opts };
    return this;
  }

  at(pos: Vec3): this {
    this._placement = { kind: "at", pos };
    return this;
  }

  /** Use the parent's notes, item frames and operator viewpoints instead of this part's own. */
  internal(): this {
    this._internal = true;
    return this;
  }

  rotated(quarterTurnsClockwise: number): this {
    this._rotation = normalizeRotation(quarterTurnsClockwise);
    return this;
  }

  /** Offset relative to another instance, in that instance's frame. */
  offsetFrom(other: Instance, offset: Vec3): this {
    this._placement = { kind: "offset", from: other, offset };
    return this;
  }

  /**
   * Docks one of this instance's ports onto another port and records the connection.
   * Own input to an output: the output's target cell becomes own input cell [cellIndex].
   * Own output to an input: own target cell becomes the input's cell [cellIndex].
   */
  attach(myPort: string, target: PortRef, cellIndex = 0): this {
    this.port(myPort);
    this._placement = { kind: "attach", myPort, target, cellIndex };
    return this;
  }

  port(name: string): PortRef {
    if (!this.template.portView.has(name)) {
      const names = [...this.template.portView.keys()].join(", ") || "none";
      throw new Error(`${this.id} (${this.template.typeName}) has no port "${name}". Ports: ${names}.`);
    }
    return { instance: this, port: name };
  }

  /** The only port in a direction (optionally of a kind), or an error that lists the candidates. */
  onlyPort(direction: PortDirection, kind?: PortKind): PortDef {
    const candidates = [...this.template.portView.values()].filter((p) => p.direction === direction && (!kind || p.kind === kind));
    if (candidates.length !== 1) {
      throw new Error(
        `${this.id}: expected exactly one ${direction}put${kind ? ` of kind ${kind}` : ""}, found ${candidates.length} (${candidates.map((p) => p.name).join(", ") || "none"}). Name it explicitly.`,
      );
    }
    return candidates[0]!;
  }

  /**
   * Adds a component after this one and docks it: this instance's output feeds
   * the new instance's input. Returns the new instance, so pipelines read left to right:
   *
   *   c.add(SupplyChest).to(HopperLine({ length: 8 })).to(Chest)
   */
  to<P extends object>(next: ComponentType<P> | ComponentSpec<P>, options: DockOptions = {}): Instance {
    const out = options.from ? this.template.portView.get(options.from) : this.onlyPort("out");
    if (!out || out.direction !== "out") throw new Error(`${this.id}: "${options.from}" is not an output.`);
    const inst = this.#parent.add(next);
    const into = options.into ?? inst.onlyPort("in", out.kind).name;
    return inst.attach(into, this.port(out.name), options.cellIndex ?? 0);
  }
}

// ---------- Builder ----------

export interface PortOptions {
  readonly kind?: PortKind;
  readonly item?: string;
  readonly width?: number;
  readonly optional?: boolean;
  readonly description?: string;
}

export interface OutputOptions extends PortOptions {
  /** Shorthand for `produces(port, item, perHour, basis, note)`; needs `item` */
  readonly rate?: { readonly perHour: number; readonly basis: RateBasis; readonly note?: string };
  /** The items come from outside the design (refilled by a player), see `produces` */
  readonly external?: boolean;
}

/** Where a route starts or ends: a port, or a cell in this component's frame. */
export type RouteEnd = PortRef | Vec3;

export interface RouteOptions {
  /** The parent supplies the operator notes, as for an internal child component. */
  readonly internal?: boolean;
  /** Water takes loose items from above to a hopper beneath a level or downhill channel. */
  readonly via?: "hoppers" | "water";
  /** Water only: reject a single receiving hopper below this nominal transfer rate. */
  readonly minPerHour?: number;
  /** Id of the generated child (default HopperRoute#n / HopperCollector#n) */
  readonly id?: string;
  /** Search margin for detours (default 4). Water adds one cell for the walls. */
  readonly margin?: number;
  /**
   * Cells of hoppers that may sit under a route hopper: catchers (`StrayCatcher`) that pull only a stray item out of
   * the route. Any other foreign hopper there would drain the route, so the router avoids it.
   */
  readonly drains?: readonly Vec3[];
}

interface RouteRequest {
  readonly kind: "route" | "collect" | "distribute";
  readonly from: readonly RouteEnd[];
  readonly to: readonly RouteEnd[];
  readonly opts: RouteOptions;
}

/** All blocks and reserved cells of a template and its children, turned by `rotation`, relative to its origin. */
export function templateShape(t: ComponentTemplate, rotation: Rotation): TemplateShape {
  const cached = SHAPES.get(t)?.[rotation];
  if (cached) return cached;
  const blocks: Array<{ pos: Vec3; block: BlockSpec }> = [];
  const clear: Vec3[] = [];
  const visit = (tt: ComponentTemplate, origin: Vec3, rot: Rotation) => {
    const toFrame = (v: Vec3) => add(origin, rotateVec(v, rot));
    for (const b of tt.blocks) blocks.push({ pos: toFrame(b.pos), block: rotateBlock(b.block, rot) });
    for (const c of tt.clear) clear.push(toFrame(c));
    for (const c of tt.children) visit(c.template, toFrame(c.origin), normalizeRotation(rot + c.rotation));
  };
  visit(t, [0, 0, 0], rotation);
  const shape = { blocks, clear };
  const perRotation = SHAPES.get(t) ?? [];
  perRotation[rotation] = shape;
  SHAPES.set(t, perRotation);
  return shape;
}

type TemplateShape = { readonly blocks: ReadonlyArray<{ readonly pos: Vec3; readonly block: BlockSpec }>; readonly clear: readonly Vec3[] };
/** Templates are immutable, so their flattened shapes can be cached. */
const SHAPES = new WeakMap<ComponentTemplate, TemplateShape[]>();

/**
 * A template's blocks with the part that places each (a path below the template, "" for its own blocks, as
 * `resolve()` names instances), and the cells of each part's signal ports: what the crosstalk rules need.
 */
type TemplateParts = {
  readonly blocks: ReadonlyArray<{ readonly pos: Vec3; readonly block: BlockSpec; readonly part: string }>;
  readonly signals: ReadonlyArray<{ readonly part: string; readonly cell: Vec3 }>;
};
const PARTS = new WeakMap<ComponentTemplate, TemplateParts[]>();

function templateParts(t: ComponentTemplate, rotation: Rotation): TemplateParts {
  const cached = PARTS.get(t)?.[rotation];
  if (cached) return cached;
  const blocks: Array<TemplateParts["blocks"][number]> = [];
  const signals: Array<TemplateParts["signals"][number]> = [];
  const visit = (tt: ComponentTemplate, part: string, origin: Vec3, rot: Rotation) => {
    const toFrame = (v: Vec3) => add(origin, rotateVec(v, rot));
    for (const b of tt.blocks) blocks.push({ pos: toFrame(b.pos), block: rotateBlock(b.block, rot), part });
    for (const p of tt.ports.values()) if (p.kind === "signal") for (const c of p.cells) signals.push({ part, cell: toFrame(c) });
    for (const c of tt.children) visit(c.template, part ? `${part}/${c.id}` : c.id, toFrame(c.origin), normalizeRotation(rot + c.rotation));
  };
  visit(t, "", [0, 0, 0], rotation);
  const parts = { blocks, signals };
  const perRotation = PARTS.get(t) ?? [];
  perRotation[rotation] = parts;
  PARTS.set(t, perRotation);
  return parts;
}

const ROUTE_LABELS = { route: "HopperRoute", collect: "HopperCollector", distribute: "HopperSplitter" } as const;

interface RoutedRequest {
  readonly req: RouteRequest;
  readonly label: string;
  readonly hoppers?: readonly HopperCell[];
  readonly channel?: WaterChannel;
  readonly starts?: readonly Vec3[];
  readonly error?: string;
  readonly unplaced?: boolean;
  readonly at?: Vec3;
}

export interface LayoutOptions {
  readonly maxSize?: Vec3;
  readonly maxBlocks?: number;
  readonly maxFrames?: number;
  /** Defaults: volume 1, routed hoppers 5, footprint and height 0. */
  readonly weights?: LayoutWeights;
  /** Default box for free instances' origins */
  readonly within?: { readonly min: Vec3; readonly max: Vec3 };
  /** How far a routed free instance may be from its partner, per axis (default 4) */
  readonly routeRadius?: number;
  /** Search budget in nodes (default 5,000) */
  readonly maxNodes?: number;
  /**
   * The parts the search places, the cells they keep clear and the hoppers the router lays stay inside this box
   * (inclusive). Without it the objective alone keeps the layout compact; with it a smaller box is a hard limit,
   * at the price of more hoppers if need be (`redstack squeeze` finds such boxes).
   */
  readonly box?: { readonly min: Vec3; readonly max: Vec3 };
}

export class ComponentBuilder {
  readonly name: string;
  readonly ctx: BuildContext;
  readonly #placed: Placed[] = [];
  readonly #byKey = new Map<string, Placed>();
  readonly #all: Placed[] = [];
  readonly #clear = new Map<string, Vec3>();
  readonly #ports = new Map<string, PortDef>();
  readonly #exposed = new Map<string, PortRef>();
  readonly #buses = new Map<string, { readonly refs: readonly PortRef[]; readonly description?: string }>();
  readonly #children: Instance[] = [];
  readonly #connections: Array<{ from: PortRef; to: PortRef }> = [];
  readonly #rates: RateDecl[] = [];
  readonly #notes: string[] = [];
  readonly #groups = new Map<string, Vec3[]>();
  #contract?: MachineContract;
  readonly #locatedNotes: BlockNote[] = [];
  readonly #hopperCarts: Vec3[] = [];
  readonly #sounds: SoundDecl[] = [];
  readonly #listeners: ListenerDecl[] = [];
  readonly #essential: Array<{ at: Vec3; reason: string }> = [];
  readonly #viewpoints: Array<{ at: Vec3; kind: "player" | "operator" }> = [];
  readonly #labels: LabelDecl[] = [];
  readonly #accepted: Array<{ code: string; at: Vec3; reason: string }> = [];
  readonly #datasheet: DatasheetEntry[] = [];
  readonly #delays: DelayDecl[] = [];
  readonly #materials: MaterialUse[] = [];
  readonly #counters = new Map<string, number>();
  readonly #routes: RouteRequest[] = [];
  readonly #wires: Array<{ from: RouteEnd; to: RouteEnd; opts: WireOptions & { readonly id?: string; readonly margin?: number } }> = [];
  #layoutOpts: LayoutOptions = {};
  readonly #freePlaced = new Map<string, ChildPlacement>();
  /** The variant of the current finish() (`redstack squeeze`), empty otherwise */
  #variant: DesignVariant = {};

  /** The box the layout search and the hopper router keep to, if any (a squeeze variant's, else the design's) */
  get #layoutBox(): { readonly min: Vec3; readonly max: Vec3 } | undefined {
    return this.#variant.layoutBox ?? this.#layoutOpts.box;
  }

  constructor(name: string, ctx: BuildContext = DEFAULT_CONTEXT) {
    this.name = name;
    this.ctx = ctx;
  }

  /** The environment this component is built for (version, server settings). */
  get env(): Environment {
    return this.ctx.env;
  }

  /** The block chosen for a material slot: the assembly's override for its role, or the default. */
  material(slot: MaterialSlot): string {
    const id = chooseMaterial(slot, this.ctx.materials);
    if (!this.#materials.some((m) => m.slot.role === slot.role)) this.#materials.push({ slot, id });
    return id;
  }

  /**
   * The block for a material slot, marked with the slot's role so a palette can restyle it
   * (`c.block(M.wall)` does the same). Use it for full blocks where any block of the slot's class would do.
   */
  materialBlock(slot: MaterialSlot): Block {
    return makeBlock(this.material(slot)).withRole(slot.role);
  }

  #spec(b: BlockArg): BlockSpec {
    if (typeof b === "string") return makeBlock(b);
    return isMaterialSlot(b) ? this.materialBlock(b) : b;
  }

  // ----- blocks -----

  /**
   * Creates a block; its position follows via .at(...) or a relation. The
   * first block that is needed before any other is placed becomes the anchor
   * at (0,0,0), so `c.block(B.sand()).above(c.block(B.stone()))` just works.
   */
  block(spec: BlockArg): Placed {
    const p = new Placed(this, this.#spec(spec));
    this.#all.push(p);
    return p;
  }

  /** Shorthand for a block at (0,0,0). */
  origin(spec: BlockArg): Placed {
    return this.block(spec).at([0, 0, 0]);
  }

  /** `count` blocks in a straight line, starting at `start`. `spec` may depend on the index. */
  line(spec: BlockArg | ((i: number) => BlockArg), start: CellArg, dir: RelDir | Dir, count: number): Placed[] {
    const s = start instanceof Placed ? start.pos : start;
    const v = dirVec(dir);
    const out: Placed[] = [];
    for (let i = 0; i < count; i++) {
      out.push(this.block(typeof spec === "function" ? spec(i) : spec).at(add(s, [v[0] * i, v[1] * i, v[2] * i])));
    }
    return out;
  }

  /** Fills the box between two corners (inclusive). */
  fill(spec: BlockArg | ((pos: Vec3) => BlockArg), from: Vec3, to: Vec3): Placed[] {
    const out: Placed[] = [];
    const [x0, x1] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])];
    const [y0, y1] = [Math.min(from[1], to[1]), Math.max(from[1], to[1])];
    const [z0, z1] = [Math.min(from[2], to[2]), Math.max(from[2], to[2])];
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const pos: Vec3 = [x, y, z];
          out.push(this.block(typeof spec === "function" ? spec(pos) : spec).at(pos));
        }
    return out;
  }

  /** Marks cells that must stay free. The checks report anything placed there. */
  keepClear(...cells: CellsArg[]): void {
    for (const arg of cells) for (const c of toCells(arg)) this.#clear.set(key(c), c);
  }

  /** @internal */
  _nothingPlaced(): boolean {
    return this.#placed.length === 0 && this.#clear.size === 0;
  }

  /** @internal called by Placed */
  _register(p: Placed): void {
    if (p.block.id === "minecraft:air") {
      this.#clear.set(key(p.pos), p.pos);
      return;
    }
    const k = key(p.pos);
    const existing = this.#byKey.get(k);
    if (existing) {
      throw new Error(`${this.name}: cell (${k}) is occupied twice: ${existing.block.id} and ${p.block.id}.`);
    }
    this.#byKey.set(k, p);
    this.#placed.push(p);
  }

  // ----- children -----

  /** Adds a child component: `c.add(HopperLine({ length: 8 }))` or `c.add(HopperLine, { length: 8 })`. */
  add<P extends object>(type: ComponentType<P> | ComponentSpec<P>, params?: Partial<P>, id?: string): Instance {
    const spec: ComponentSpec<P> = typeof type === "function" ? type(params) : { type: type.type, params: { ...type.params, ...params } };
    const name = spec.type.componentName;
    const n = (this.#counters.get(name) ?? 0) + 1;
    this.#counters.set(name, n);
    const childId = id ?? `${name}#${n}`;
    if (this.#children.some((c) => c.id === childId)) throw new Error(`${this.name}: duplicate child id "${childId}".`);
    const inst = new Instance(this, childId, spec.type.instantiate(spec.params, this.ctx));
    this.#children.push(inst);
    return inst;
  }

  /** A row of identical components. Place the first yourself; the others follow every `step` in its frame. */
  row<P extends object>(type: ComponentType<P> | ComponentSpec<P>, count: number, step: Vec3, params?: Partial<P>): Instance[] {
    if (count < 1) throw new Error(`${this.name}: row count must be >= 1.`);
    const first = this.add(type, params);
    const out = [first];
    for (let i = 1; i < count; i++) out.push(this.add(type, params).offsetFrom(first, [step[0] * i, step[1] * i, step[2] * i]));
    return out;
  }

  /** Connects an output to an input without moving anything. */
  connect(from: PortRef, to: PortRef): void {
    this.#connections.push({ from, to });
  }

  /** A port of the component being built, for connections to children. */
  port(name: string): PortRef {
    if (!this.#ports.has(name)) throw new Error(`${this.name}: no own port "${name}".`);
    return { instance: undefined, port: name };
  }

  /** Re-exports a child's port as a port of this component. */
  expose(name: string, ref: PortRef): void {
    if (!ref.instance) throw new Error(`${this.name}: expose needs a child port.`);
    if (this.#ports.has(name) || this.#exposed.has(name) || this.#buses.has(name)) throw new Error(`${this.name}: port "${name}" already exists.`);
    this.#exposed.set(name, ref);
  }

  /**
   * A bus port from children's signal ports, bit 0 first: one port of kind "bus" whose cells are the bits' cells.
   * `connect` between two buses of equal width connects bit by bit; each bit keeps its own timing and geometry
   * checks. Every bit must be a signal port with one cell, all in the same direction.
   */
  bus(name: string, refs: readonly PortRef[], opts: { readonly description?: string } = {}): void {
    if (this.#ports.has(name) || this.#exposed.has(name) || this.#buses.has(name)) throw new Error(`${this.name}: port "${name}" already exists.`);
    if (refs.length === 0) throw new Error(`${this.name}: bus "${name}" needs at least one bit.`);
    const defs = refs.map((r, k) => {
      if (!r.instance) throw new Error(`${this.name}: bus "${name}" bit ${k} must be a child's port.`);
      const d = r.instance.template.portView.get(r.port);
      if (!d) throw new Error(`${this.name}: bus "${name}" bit ${k}: ${r.instance.id} has no port "${r.port}".`);
      if (d.kind !== "signal" || d.cells.length !== 1) throw new Error(`${this.name}: bus "${name}" bit ${k}: ${r.instance.id}.${r.port} must be a signal port with one cell.`);
      return d;
    });
    if (new Set(defs.map((d) => d.direction)).size > 1) throw new Error(`${this.name}: bus "${name}" mixes inputs and outputs.`);
    this.#buses.set(name, { refs, ...(opts.description ? { description: opts.description } : {}) });
  }

  /** A stationary cart can share a cell with a block pushed over it. */
  hopperCart(at: Vec3): void {
    this.#hopperCarts.push(at);
  }

  // ----- solved layout -----

  /**
   * Settings for the layout search that places instances marked `free()`.
   * The search runs when the component is finished, before the router.
   */
  layout(opts: LayoutOptions): void {
    for (const v of [...(opts.maxSize ?? []), opts.maxBlocks, opts.maxFrames]) {
      if (v !== undefined && (!Number.isSafeInteger(v) || v < 0)) throw new Error("Layout budgets must be nonnegative integers.");
    }
    this.#layoutOpts = opts;
  }

  /** @internal Also check the final build after routing, labels and decoration. */
  get layoutLimits(): LayoutOptions { return this.#layoutOpts; }

  /**
   * With `via: "water"`, feed loose items from above and place the receiving hopper at least one block lower.
   * By default, connects an output to an input with hoppers that the router places and
   * orients: the shortest chain through free space that does not drain or
   * feed anything else. Solved when the component is finished, after all
   * children are placed. `from`: an output port (the chain starts in the cell
   * it outputs into) or a start cell; `to`: an input port or a container cell.
   */
  route(from: RouteEnd, to: RouteEnd, opts: RouteOptions = {}): void {
    if (opts.minPerHour !== undefined && opts.via !== "water") throw new Error("minPerHour needs via: 'water'.");
    this.#routes.push({ kind: "route", from: [from], to: [to], opts });
  }

  /** Merges several outputs into one input with a hopper tree (see `route`). */
  collect(from: readonly RouteEnd[], to: RouteEnd, opts: Omit<RouteOptions, "via" | "minPerHour"> = {}): void {
    if (from.length === 0) throw new Error(`${this.name}: collect needs at least one source.`);
    this.#routes.push({ kind: "collect", from, to: [to], opts });
  }

  /**
   * Feeds several inputs from one output with a branching hopper network:
   * a branch hopper sits below a network hopper and pulls from it, so items
   * split between the branches (see `route`). For supply lines, e.g. bone
   * meal to dispensers. With via: "water", pass one single-hopper port per tap
   * in priority order. A full tap lets loose items continue to the next one.
   */
  distribute(from: RouteEnd, to: readonly RouteEnd[], opts: RouteOptions = {}): void {
    if (to.length === 0) throw new Error(`${this.name}: distribute needs at least one target.`);
    if (opts.minPerHour !== undefined && opts.via !== "water") throw new Error("minPerHour needs via: 'water'.");
    this.#routes.push({ kind: "distribute", from: [from], to, opts });
  }

  /**
   * Connects a signal output to a signal input with redstone that the wire
   * router lays: dust on support blocks, repeaters where the signal would
   * die, dust stairs for height. It touches nothing it should not power and
   * picks up no foreign power (see wiring.ts). `minDelayTicks`: at least this
   * delay in game ticks. Solved before the hopper routes, which then keep
   * away from it. The delay is in the generated child's notes.
   */
  wire(from: RouteEnd, to: RouteEnd, opts: WireOptions & { readonly id?: string; readonly margin?: number } = {}): void {
    this.#wires.push({ from, to, opts });
  }

  // ----- own ports and rates -----

  input(name: string, cells: CellsArg, opts: PortOptions = {}): void {
    this.#addPort({ name, direction: "in", kind: opts.kind ?? "items", cells: toCells(cells), ...withoutKind(opts) });
  }

  output(name: string, targets: CellsArg, opts: OutputOptions = {}): void {
    const { rate, external, ...rest } = opts;
    this.#addPort({ name, direction: "out", kind: rest.kind ?? "items", cells: toCells(targets), ...withoutKind(rest) });
    if (rate) {
      if (!rest.item) throw new Error(`${this.name}: output "${name}" with a rate needs an item.`);
      this.produces(name, rest.item, rate.perHour, rate.basis, rate.note, external ? { external } : {});
    }
  }

  /**
   * Items appear at an output: grown, generated – or, with `external`, put in
   * from outside (a supply chest), which the economy then counts as an input.
   */
  produces(port: string, item: string, perHour: number, basis: RateBasis, note?: string, opts: { readonly external?: boolean } = {}): void {
    this.#rates.push({ type: "produces", port, item, perHour, basis, ...(note ? { note } : {}), ...(opts.external ? { external: true } : {}) });
  }

  passes(from: string, to: string, maxPerHour: number, basis: RateBasis, note?: string): void {
    this.#rates.push({ type: "passes", from, to, maxPerHour, basis, ...(note ? { note } : {}) });
  }

  /** Steady-state estimate for identical taps after their buffers fill. */
  splitFlow(input: string | readonly string[], taps: readonly string[], capacity: number, overflow?: string): void {
    const sources = typeof input === "string" ? [input] : input;
    if (!sources.length || new Set(sources).size !== sources.length || !taps.length || !(capacity > 0)
      || new Set(taps).size !== taps.length || (overflow && taps.includes(overflow))) {
      throw new Error("Specify distinct inputs, taps and overflow, and positive capacity.");
    }
    const from = sources[0]!, pool = sources.slice(1);
    for (const to of taps) this.#rates.push({ type: "passes", from, pool, to, share: 1 / taps.length,
      maxPerHour: capacity, basis: "estimate", note: "Equal demand after priming." });
    if (overflow) this.#rates.push({ type: "passes", from, pool, to: overflow, excessAbove: capacity * taps.length,
      maxPerHour: Infinity, basis: "estimate", note: "Supply above the combined tap capacity." });
  }

  /** Remainder of a dedicated ingredient input after all shared recipes have run. */
  craftOverflow(from: string, to: string): void {
    this.#rates.push({ type: "passes", from, to, afterCrafts: true, maxPerHour: Infinity, basis: "estimate" });
  }

  /** Operator input at the cells of a physical receiver. */
  supply(name: string, at: CellsArg, to: PortRef, item: string, perHour: number): void {
    this.output(name, at, { item, external: true, rate: { perHour, basis: "estimate", note: "Planned operator supply." } });
    this.connect(this.port(name), to);
  }

  /** One shared measured output, including every half of a double chest. */
  receive(name: string, at: CellsArg, sources: readonly PortRef[], capacity: number): void {
    if (!sources.length || !(capacity > 0)) throw new Error(`${name}: specify a source and positive storage capacity.`);
    this.input(name, at);
    this.group(name, at);
    this.stores(name, capacity, "game-mechanic");
    for (const source of sources) this.connect(source, this.port(name));
  }

  stores(port: string, capacityItems: number, basis: RateBasis, note?: string): void {
    this.#rates.push({ type: "stores", port, capacityItems, basis, ...(note ? { note } : {}) });
  }

  /**
   * Input items at `from` become output items at `to`: e.g. bone meal fed to a
   * dispenser becomes kelp. Limited to `maxPerHour` inputs; the flow model
   * then follows the supply, so an underfed machine shows up as a bottleneck.
   */
  converts(
    from: string,
    to: string,
    conversion: {
      readonly input: string;
      readonly output: string;
      readonly outputPerInput?: number;
      readonly maxPerHour: number;
      readonly byproducts?: ReadonlyArray<{ readonly to: string; readonly item: string; readonly perInput: number }>;
    },
    basis: RateBasis,
    note?: string,
  ): void {
    const { input, output, maxPerHour, byproducts } = conversion;
    this.#rates.push({
      type: "converts", from, to, input, output, outputPerInput: conversion.outputPerInput ?? 1, maxPerHour, basis,
      ...(byproducts?.length ? { byproducts } : {}),
      ...(note ? { note } : {}),
    });
  }

  /** A reason why `from → to` cannot go faster (see RateDecl "limit"). */
  limit(from: string, to: string, perHour: number, basis: RateBasis, reason: string): void {
    this.#rates.push({ type: "limit", from, to, perHour, basis, reason });
  }

  /**
   * A recipe with several ingredients. Each input names its port, its item and
   * how many it takes per craft; several inputs may share an item (the same
   * ingredient fed from several sides): they are pooled.
   */
  crafts(
    inputs: ReadonlyArray<{ readonly from: string; readonly item: string; readonly perCraft: number }>,
    to: string,
    craft: { readonly output: string; readonly outputPerCraft?: number; readonly maxCraftsPerHour: number; readonly share?: number },
    basis: RateBasis,
    note?: string,
  ): void {
    if (inputs.length === 0) throw new Error(`${this.name}: crafts needs at least one input.`);
    if (new Set(inputs.map(i => `${i.from}:${i.item}`)).size !== inputs.length) throw new Error("Combine repeated ingredients at one port into a single perCraft amount.");
    if (craft.share !== undefined && !(craft.share > 0 && craft.share <= 1)) throw new Error("Use an input share in (0, 1].");
    for (const { from, item } of inputs) {
      const used = this.#rates.reduce((sum, r) => r.type === "crafts" && r.inputs.some(i => i.from === from && i.item === item)
        ? sum + (r.share ?? 1) : sum, 0);
      if (used + (craft.share ?? 1) > 1 + 1e-10) throw new Error(`The recipes at ${from} allocate more than 100% of ${item}.`);
    }
    this.#rates.push({
      type: "crafts",
      inputs,
      to,
      output: craft.output,
      outputPerCraft: craft.outputPerCraft ?? 1,
      maxCraftsPerHour: craft.maxCraftsPerHour,
      ...(craft.share !== undefined && { share: craft.share }),
      basis,
      ...(note ? { note } : {}),
    });
  }

  consumes(item: string, perHour: number, basis: RateBasis, note?: string, opts: { readonly port?: string } = {}): void {
    this.#rates.push({ type: "consumes", item, perHour, basis, ...(note ? { note } : {}), ...(opts.port ? { port: opts.port } : {}) });
  }

  /**
   * A headline figure: what the build delivers per hour, e.g. `c.delivers("minecraft:dried_kelp_block", 11_480,
   * "measured", "kelp-factory-v2-2-long, Fabric")`. The viewer shows it on top. The flow model does not use it: it
   * states the result, where `produces` and `passes` model how it comes about.
   */
  delivers(item: string, perHour: number, basis: RateBasis, note?: string): void {
    this.#datasheet.push({ kind: "delivers", item, perHour, basis, ...(note ? { note } : {}) });
  }

  /**
   * The signal delay from input port `from` to output port `to`, in game ticks: one number, or the shortest and
   * longest over all input changes. Take it from the game tables (@redstack/mechanics: a torch toggles in
   * `redstoneTorch.toggleDelayTicks`) and measure it with a scenario. Static timing analysis adds the delays
   * along connections (wires report their own), so a design knows when its outputs settle.
   */
  delay(from: string, to: string, ticks: number | { readonly min: number; readonly max: number }, basis: RateBasis, note?: string): void {
    const minTicks = typeof ticks === "number" ? ticks : ticks.min;
    const maxTicks = typeof ticks === "number" ? ticks : ticks.max;
    if (!(minTicks >= 0 && maxTicks >= minTicks)) throw new Error(`${this.name}: delay ${from} → ${to} needs 0 ≤ min ≤ max (got ${minTicks}, ${maxTicks}).`);
    this.#delays.push({ from, to, minTicks, maxTicks, basis, ...(note ? { note } : {}) });
  }

  /** A headline figure: what an operator puts in per hour (see `delivers`). */
  needs(item: string, perHour: number, basis: RateBasis, note?: string): void {
    this.#datasheet.push({ kind: "needs", item, perHour, basis, ...(note ? { note } : {}) });
  }

  /** An optional block or local cell locates the instruction in the compiled viewer. */
  /**
   * Declares a game event this component makes at a cell (e.g. "shear", frequency 6, where a player carves), so the
   * checks can tell which sculk sensors hear it. Take the frequency from @redstack/mechanics.
   */
  sound(event: string, frequency: number, at: CellArg): void {
    this.#sounds.push({ event, frequency, at: toCells(at)[0]! });
  }

  /** Declares a calibrated sculk sensor that reacts to `frequency` within `radius` blocks of the cell. */
  listens(at: CellArg, opts: { readonly frequency: number; readonly radius: number }): void {
    this.#listeners.push({ ...opts, at: toCells(at)[0]! });
  }

  /**
   * Marks blocks as needed even when a short test runs fine without them, with the reason (e.g. "stops the rare
   * sideways kick of a dropped item; docs/experiments/x.md"). `redstack shrink` never removes them.
   */
  essential(cells: CellsArg, reason: string): void {
    for (const at of toCells(cells)) this.#essential.push({ at, reason });
  }

  /**
   * Marks where people look: `player` for the AFK player's (feet) cell, `operator` for a chest or input they use.
   * Optional decoration (`decor`) goes near these cells.
   */
  viewpoint(at: CellArg, kind: "player" | "operator"): void {
    this.#viewpoints.push({ at: toCells(at)[0]!, kind });
  }

  /**
   * Labels a container (or a control) that the operator fills, empties or sets up by hand: an item frame showing
   * `item` hangs next to it, on a free face chosen when the design is resolved (labels.ts has the rules, from the
   * game code). `cells`: the container's blocks, both halves of a double chest. Without `item`, the frame shows what
   * the container is built with (a reference dropper's items).
   *
   * `frame` fixes the frame instead (the cell it hangs in and where it faces), e.g. for a slice of a larger build.
   *
   *   c.label(chest, "minecraft:pumpkin");
   *   c.label(referenceDropper);
   */
  label(cells: CellsArg, item?: string, opts: { readonly frame?: { readonly at: CellArg; readonly facing: HorizontalDir } } = {}): void {
    const list = toCells(cells);
    if (!list.length) throw new Error(`${this.name}: a label needs at least one cell.`);
    const frame = opts.frame ? { at: toCells(opts.frame.at)[0]!, facing: opts.frame.facing } : undefined;
    this.#labels.push({ cells: list, ...(item ? { item: item.includes(":") ? item : `minecraft:${item}` } : {}), ...(frame ? { frame } : {}) });
  }

  /** Operating instructions refer to local groups so the same part works in any orientation. */
  contract(spec: MachineContract): void {
    if (this.#contract || !spec.startup.trim()) throw new Error(`${this.name}: specify one contract with startup instructions.`);
    if (spec.service && (!Number.isFinite(spec.service.hours) || spec.service.hours <= 0 || !spec.service.reason.trim())) {
      throw new Error(`${this.name}: specify positive service hours and a reason for the interval.`);
    }
    const pickup = spec.service?.measuredPickup;
    if (pickup && (!pickup.source.trim() || !Object.keys(pickup.counts).length ||
      Object.values(pickup.counts).some(n => !Number.isFinite(n) || n < 0))) {
      throw new Error(`${this.name}: give nonnegative pickup counts and cite the measurement.`);
    }
    this.#contract = spec;
  }

  /** Publish local cells for operation, testing and service, including on internal parts. */
  group(name: string, cells: CellsArg): void {
    const list = toCells(cells);
    if (!name.trim() || !list.length) throw new Error(`${this.name}: give the group a name and at least one cell.`);
    const group = this.#groups.get(name) ?? [];
    group.push(...list);
    this.#groups.set(name, group);
  }

  /** Select the component's own blocks, excluding children. */
  cells(where: (block: BlockSpec, at: Vec3) => boolean): Vec3[] {
    return this.#placed.filter(p => where(p.block, p.pos)).map(p => p.pos);
  }

  note(text: string, at?: CellArg): void {
    if (at) this.#locatedNotes.push({ text, at: toCells(at)[0]! });
    else this.#notes.push(text);
  }

  /** A short instruction with links to the blocks used in this step. */
  operate(title: string, text: string, links: readonly { label: string; at: CellArg; note: string }[], options: { setupOnly?: boolean } = {}): void {
    if (!links.length) throw new Error(`${this.name}: link "${title}" to a block or use note() for general instructions.`);
    const index = this.#notes.push(text) - 1;
    for (const { label, at, note } of links) {
      this.#locatedNotes.push({ at: toCells(at)[0]!, text: note, step: { index, title, label, setupOnly: options.setupOnly ?? false } });
    }
  }

  /**
   * Marks a static-check finding at these cells as judged acceptable, e.g.
   * `c.accept("hopper-wall", hopper, "items move away from it")`. The check
   * then reports it as info with the reason instead of a warning.
   */
  accept(code: string, cells: CellsArg, reason: string): void {
    for (const at of toCells(cells)) this.#accepted.push({ code, at, reason });
  }

  #addPort(def: PortDef): void {
    if (this.#ports.has(def.name) || this.#exposed.has(def.name) || this.#buses.has(def.name)) throw new Error(`${this.name}: port "${def.name}" already exists.`);
    if (def.cells.length === 0) throw new Error(`${this.name}: port "${def.name}" has no cells.`);
    if (def.kind === "bus" && !(def.width && def.width > 0)) throw new Error(`${this.name}: bus port "${def.name}" needs a width.`);
    this.#ports.set(def.name, def);
  }

  // ----- finish -----

  /** @internal Builds the template: checks blocks, places children, resolves port views. */
  finish(status: ComponentStatus, params: Record<string, unknown>, variant: DesignVariant = {}): ComponentTemplate {
    for (const [id, offset] of Object.entries(variant.moves ?? {})) {
      const child = this.#children.find((c) => c.id === id);
      if (!child) throw new Error(`${this.name}: cannot move "${id}": no such child. Children: ${this.#children.map((c) => c.id).join(", ")}.`);
      if (child._placement.kind !== "at") throw new Error(`${this.name}: cannot move "${id}": only children placed with .at move; it is placed by ${child._placement.kind}.`);
      if (offset.length !== 3 || !offset.every(Number.isInteger)) throw new Error(`${this.name}: move of "${id}" must be three whole numbers.`);
    }
    if (this.#all[0] && !this.#all[0].isPositioned && this._nothingPlaced()) void this.#all[0].pos;
    const stillUnplaced = this.#all.filter((p) => !p.isPositioned);
    if (stillUnplaced.length > 0) {
      throw new Error(`${this.name}: ${stillUnplaced.length} block(s) without position (${stillUnplaced.map((p) => p.block.id).join(", ")}).`);
    }
    for (const r of this.#rates) {
      if (r.type === "passes") for (const n of r.pool ?? []) {
        if (!this.#ports.has(n)) throw new Error(`${this.name}: unknown pooled input "${n}".`);
      }
      const used =
        r.type === "passes" || r.type === "limit"
          ? [r.from, r.to]
          : r.type === "converts"
          ? [r.from, r.to, ...(r.byproducts ?? []).map((b) => b.to)]
          : r.type === "crafts"
            ? [...r.inputs.map((i) => i.from), r.to]
            : r.type === "consumes"
              ? (r.port ? [r.port] : [])
              : [r.port];
      for (const n of used) if (!this.#ports.has(n)) throw new Error(`${this.name}: rate refers to unknown port "${n}".`);
    }

    // finish() may run more than once (resolve() twice): start from the design as written, not from the last
    // layout, and name generated routes and wires afresh
    this.#freePlaced.clear();
    const counters = new Map(this.#counters);
    this.#variant = variant;
    try {
      return this.#finishPlaced(status, params);
    } finally {
      for (const child of this.#children) child._reflected = false;
      this.#variant = {};
      this.#counters.clear();
      for (const [k, v] of counters) this.#counters.set(k, v);
    }
  }

  #finishPlaced(status: ComponentStatus, params: Record<string, unknown>): ComponentTemplate {
    const diagnostics: Diagnostic[] = [];
    let placed = this.#placeChildren();
    if (this.#children.some((c) => c._placement.kind === "free")) {
      this.#solveLayout(placed, diagnostics);
      placed = this.#placeChildren();
    }
    for (const inst of this.#children) {
      if (!placed.has(inst.id) && !(inst._placement.kind === "free" && diagnostics.some((d) => d.code === "layout-failed"))) {
        diagnostics.push({
          severity: "error",
          code: "unplaced",
          message: `${inst.id} could not be placed (no anchor or circular dependency).`,
          instances: [inst.id],
        });
      }
    }
    const children: ChildTemplate[] = [];
    for (const inst of this.#children) {
      const p = placed.get(inst.id);
      if (p) children.push({ id: inst.id, template: inst._placedTemplate(), origin: p.origin, rotation: p.rotation, placedBy: placedBy(inst._placement) });
    }

    const wired = this.#solveWires(children, diagnostics);
    children.push(...wired.children);
    const routed = this.#solveRoutes(children, diagnostics);
    children.push(...routed.children);

    // Port view: own ports plus exposed child ports, in this frame
    const portView = new Map<string, PortDef>(this.#ports);
    const exposed = new Map<string, Required<PortEndpoint>>();
    for (const [name, ref] of this.#exposed) {
      const child = children.find((c) => c.id === ref.instance!.id);
      const def = ref.instance!.template.portView.get(ref.port)!;
      exposed.set(name, { child: ref.instance!.id, port: ref.port });
      if (!child) continue;
      const toFrame = (v: Vec3) => add(child.origin, rotateVec(v, child.rotation));
      portView.set(name, { ...def, name, cells: def.cells.map(toFrame) });
    }
    const buses = new Map<string, Array<Required<PortEndpoint>>>();
    for (const [name, bus] of this.#buses) {
      const cells: Vec3[] = [];
      for (const ref of bus.refs) {
        const child = children.find((c) => c.id === ref.instance!.id);
        const def = ref.instance!.template.portView.get(ref.port)!;
        if (child) cells.push(add(child.origin, rotateVec(def.cells[0]!, child.rotation)));
      }
      const first = bus.refs[0]!.instance!.template.portView.get(bus.refs[0]!.port)!;
      buses.set(name, bus.refs.map((r) => ({ child: r.instance!.id, port: r.port })));
      portView.set(name, { name, direction: first.direction, kind: "bus", width: bus.refs.length, cells, ...(bus.description ? { description: bus.description } : {}) });
    }

    const endpoint = (r: PortRef): PortEndpoint => (r.instance ? { child: r.instance.id, port: r.port } : { port: r.port });
    const connections = [...this.#connections];
    const routeConnections = [...wired.connections, ...routed.connections];
    for (const inst of this.#children) {
      const pl = inst._placement;
      if (pl.kind !== "attach") continue;
      const mine = inst.template.portView.get(pl.myPort)!;
      const me: PortRef = { instance: inst, port: pl.myPort };
      connections.push(mine.direction === "in" ? { from: pl.target, to: me } : { from: me, to: pl.target });
    }

    return {
      typeName: this.name,
      status,
      params,
      blocks: this.#placed.map((p) => ({ pos: p.pos, block: p.block })),
      clear: [...this.#clear.values()],
      ports: new Map(this.#ports),
      exposed,
      ...(buses.size ? { buses } : {}),
      portView,
      children,
      connections: [...connections.map((c) => ({ from: endpoint(c.from), to: endpoint(c.to) })), ...routeConnections],
      rates: [...this.#rates],
      materials: [...this.#materials],
      notes: [...this.#notes],
      ...(this.#groups.size && { groups: new Map(this.#groups) }),
      ...(this.#contract && { contract: this.#contract }),
      locatedNotes: [...this.#locatedNotes],
      ...(this.#hopperCarts.length && { hopperCarts: [...this.#hopperCarts] }),
      ...(this.#sounds.length ? { sounds: [...this.#sounds] } : {}),
      ...(this.#listeners.length ? { listeners: [...this.#listeners] } : {}),
      ...(this.#essential.length ? { essential: [...this.#essential] } : {}),
      ...(this.#viewpoints.length ? { viewpoints: [...this.#viewpoints] } : {}),
      ...(this.#labels.length ? { labels: [...this.#labels] } : {}),
      accepted: [...this.#accepted],
      datasheet: [...this.#datasheet],
      ...(this.#delays.length ? { delays: [...this.#delays] } : {}),
      diagnostics,
    };
  }

  /** Everything in this frame for the given children: own blocks, children's blocks (recursively), clear cells. */
  #occupancy(children: readonly ChildTemplate[]): { blocks: Map<string, { pos: Vec3; block: BlockSpec }>; clear: Set<string> } {
    const blocks = new Map<string, { pos: Vec3; block: BlockSpec }>();
    const clear = new Set<string>();
    for (const p of this.#placed) blocks.set(key(p.pos), { pos: p.pos, block: p.block });
    for (const c of this.#clear.values()) clear.add(key(c));
    for (const c of children) {
      const shape = templateShape(c.template, c.rotation);
      for (const b of shape.blocks) {
        const pos = add(c.origin, b.pos);
        blocks.set(key(pos), { pos, block: b.block });
      }
      for (const cl of shape.clear) clear.add(key(add(c.origin, cl)));
    }
    return { blocks, clear };
  }

  /** Port cells in this frame, for an own port or a placed child's port. */
  #portCells(children: readonly ChildTemplate[], ref: PortRef, direction?: PortDirection): readonly Vec3[] | undefined {
    const what = (d: PortDirection) => (d === "in" ? "target" : "source");
    if (!ref.instance) {
      const def = this.#ports.get(ref.port);
      if (def && direction && def.direction !== direction) throw new Error(`${this.name}: route ${what(direction)} "${ref.port}" is an ${def.direction}put.`);
      return def?.cells;
    }
    const child = children.find((c) => c.id === ref.instance!.id);
    const def = ref.instance.template.portView.get(ref.port);
    if (!child || !def) return undefined;
    if (direction && def.direction !== direction) {
      throw new Error(`${this.name}: route ${what(direction)} ${ref.instance.id}.${ref.port} is an ${def.direction}put.`);
    }
    return def.cells.map((v) => add(child.origin, rotateVec(v, child.rotation)));
  }

  /**
   * Runs the router for every route request, in order, against the given
   * placement of the children. No side effects, so the layout search can call
   * it for every candidate layout.
   */
  #routeAll(children: readonly ChildTemplate[]): RoutedRequest[] {
    const results: RoutedRequest[] = [];
    if (this.#routes.length === 0) return results;
    const { blocks, clear } = this.#occupancy(children);
    // Channel floors and walls can conduct power to later routes.
    let powered = poweredCells(blocks.values());
    const pushTargetOf = (b: { pos: Vec3; block: BlockSpec } | undefined): Vec3 | undefined => {
      if (!b || !["minecraft:hopper", "minecraft:dropper", "minecraft:dispenser"].includes(b.block.id)) return undefined;
      const f = b.block.props["facing"];
      return typeof f === "string" && f in DIR_VECTORS ? add(b.pos, DIR_VECTORS[f as Dir]) : undefined;
    };
    const pushers = new Map<string, Vec3[]>();
    const addPusher = (b: { pos: Vec3; block: BlockSpec }) => {
      const t = pushTargetOf(b);
      if (t) pushers.set(key(t), [...(pushers.get(key(t)) ?? []), b.pos]);
    };
    for (const b of blocks.values()) addPusher(b);
    const cellsOf = (end: RouteEnd, direction: PortDirection) => (Array.isArray(end) ? [end as Vec3] : this.#portCells(children, end as PortRef, direction));

    for (const req of this.#routes) {
      const starts = req.from.map((f) => cellsOf(f, "out")?.[0]);
      const targetSets = req.to.map((t) => cellsOf(t, "in"));
      const label = req.opts.via === "water" ? "WaterRoute" : ROUTE_LABELS[req.kind];
      if (starts.some((x) => !x) || targetSets.some((t) => !t?.length)) {
        results.push({ req, label, unplaced: true, error: `${label}: an end is not placed (unplaced child?).` });
        continue;
      }
      const targets = targetSets.flatMap((t) => t!);
      // Search box: the route's ends plus a margin for detours
      const m = req.opts.margin ?? 4;
      const ends = [...(starts as Vec3[]), ...targets];
      const lo = [0, 1, 2].map((i) => Math.min(...ends.map((p) => p[i]!)));
      const hi = [0, 1, 2].map((i) => Math.max(...ends.map((p) => p[i]!)));
      // Within the layout's box, if there is one; the ends themselves may lie outside it
      const box = this.#layoutBox;
      const min = lo.map((v, i) => Math.min(v, Math.max(v - m, box?.min[i] ?? -Infinity))) as unknown as Vec3;
      const max = hi.map((v, i) => Math.max(v, Math.min(v + m, box?.max[i] ?? Infinity))) as unknown as Vec3;
      const world: RoutingWorld = {
        occupied: (p) => blocks.has(key(p)) || clear.has(key(p)),
        powered: (p) => powered.has(key(p)),
        blockAt: (p) => blocks.get(key(p))?.block.id,
        pushTarget: (p) => pushTargetOf(blocks.get(key(p))),
        pushersInto: (p) => pushers.get(key(p)) ?? [],
        min,
        max,
      };
      if (req.opts.via === "water") {
        const distribute = req.kind === "distribute";
        const taps = distribute ? targets.slice(0, -1) : [];
        const start = starts[0]!;
        const capacity = hopperItemsPerHour(this.env);
        const demand = req.opts.minPerHour ?? 0;
        const port = (end: RouteEnd) => {
          if (isVec3(end)) return undefined;
          return end.instance ? end.instance.template.portView.get(end.port) : this.#ports.get(end.port);
        };
        const from = port(req.from[0]!);
        const destinations = req.to.map(port);
        const items = new Set([from, ...destinations].map((p) => p?.item).filter(Boolean));
        if ((from && (from.kind !== "items" || from.cells.length !== 1)) || items.size > 1 ||
            destinations.some((to) => to && (to.kind !== "items" || (distribute && to.cells.length !== 1)))) {
          results.push({ req, label, error: "WaterRoute: use one loose-item output cell and compatible item inputs. Give distribute one hopper per input.", at: start });
          continue;
        }
        if (!Number.isSafeInteger(m) || m < 0) {
          results.push({ req, label, error: "WaterRoute: use a nonnegative integer margin.", at: start });
          continue;
        }
        if (!Number.isFinite(capacity) || capacity <= 0) {
          results.push({ req, label, error: "WaterRoute: check hopperAmount and hopperTransferTicks. The hopper needs a positive transfer rate.", at: start });
          continue;
        }
        if (!Number.isFinite(demand) || demand < 0 || demand > capacity) {
          results.push({ req, label, error: `WaterRoute: one hopper can transfer ${capacity}/h. Set minPerHour between 0 and ${capacity} (requested ${demand}/h).`, at: start });
          continue;
        }
        const solid = {
          floor: makeBlock(chooseMaterial(M.floor, this.ctx.materials)).withRole(M.floor.role),
          wall: makeBlock(chooseMaterial(M.wall, this.ctx.materials)).withRole(M.wall.role),
        };
        const sign = chooseMaterial(M.streamSign, this.ctx.materials);
        let best: WaterChannel | undefined;
        const enabledTap = (p: Vec3) => String(blocks.get(key(p))?.block.props["enabled"]) !== "false";
        for (const target of targets.slice(taps.length)) {
          if (!enabledTap(target) || !taps.every(enabledTap)) continue;
          // Each candidate gets its own margin. The box also constrains walls and inlet clearance.
          const channelWorld: RoutingWorld = {
            ...world,
            min: start.map((v, i) => Math.max((distribute ? lo[i]! : Math.min(v, target[i]!)) - m - 1, box?.min[i] ?? -Infinity)) as unknown as Vec3,
            max: start.map((v, i) => Math.min((distribute ? hi[i]! : Math.max(v, target[i]!)) + m + 1, box?.max[i] ?? Infinity)) as unknown as Vec3,
          };
          const candidate = planWaterChannel(channelWorld, start, target, solid, sign, taps);
          if (candidate && (!best || candidate.blocks.length < best.blocks.length)) best = candidate;
        }
        if (best) {
          for (const b of best.blocks) blocks.set(key(b.pos), b);
          for (const p of best.clear) clear.add(key(p));
          powered = poweredCells(blocks.values());
          results.push({ req, label, channel: best, starts: [start] });
        } else results.push({ req, label, error: "WaterRoute: no level or downhill channel found. Check the inlet, unlocked hopper, materials and clearance. Allow room for walls and straight joints.", at: start });
        continue;
      }
      const feeds = (starts as Vec3[]).map((p) => add(p, [0, 1, 0]));
      let best: RouteResult | undefined;
      if (req.kind === "distribute") {
        // One cell per target (the first); every target must be served
        best = hopperSplit(world, starts[0]!, targetSets.map((t) => t![0]!), feeds);
      } else {
        // Several target cells (e.g. a hopper line): try each, keep the shortest
        for (const t of targets) {
          const r = req.kind === "route" ? routeHoppers(world, starts[0]!, t, feeds, req.opts.drains) : hopperTree(world, starts as Vec3[], t, feeds);
          if (r.ok && (!best?.ok || r.hoppers.length < best.hoppers.length)) best = r;
          else if (!best) best = r;
        }
      }
      if (!best?.ok) {
        results.push({ req, label, error: `${label}: ${best?.message ?? "no route"}`, at: starts[0]! });
        continue;
      }
      // Later routes see this one as foreign hoppers
      for (const h of best.hoppers) {
        const b = { pos: h.pos, block: makeBlock("hopper", { facing: h.facing, enabled: true }) };
        blocks.set(key(h.pos), b);
        addPusher(b);
      }
      results.push({ req, label, hoppers: best.hoppers, starts: starts as Vec3[] });
    }
    return results;
  }

  /** Lays the requested wires, one after another, each seeing the ones before. */
  #solveWires(
    children: readonly ChildTemplate[],
    diagnostics: Diagnostic[],
  ): { children: ChildTemplate[]; connections: Array<{ from: PortEndpoint; to: PortEndpoint }> } {
    const out = { children: [] as ChildTemplate[], connections: [] as Array<{ from: PortEndpoint; to: PortEndpoint }> };
    if (this.#wires.length === 0) return out;
    const { blocks, clear } = this.#occupancy(children);
    const endpointOf = (end: RouteEnd): PortEndpoint | undefined =>
      Array.isArray(end) ? undefined : (end as PortRef).instance ? { child: (end as PortRef).instance!.id, port: (end as PortRef).port } : { port: (end as PortRef).port };
    const cellOf = (end: RouteEnd, direction: PortDirection) => (Array.isArray(end) ? (end as Vec3) : this.#portCells(children, end as PortRef, direction)?.[0]);
    const support = this.material(M.support);
    for (const w of this.#wires) {
      const label = "Wire";
      const start = cellOf(w.from, "out");
      const target = cellOf(w.to, "in");
      if (!start || !target) {
        diagnostics.push({ severity: "error", code: "wire-failed", message: `${label}: an end is not placed (unplaced child?).` });
        continue;
      }
      // The source: a diode or an observer next to the start cell pointing into it gives the direction (an observer
      // faces what it watches and outputs at its back, so it points into the start cell like a diode). A torch
      // powers the start cell from any side but the block it hangs on, a block with a lever on it powers it as a
      // strongly powered block.
      let sourceDir: "north" | "east" | "south" | "west" | undefined;
      for (const d of ["north", "east", "south", "west"] as const) {
        const behind = add(start, DIR_VECTORS[OPPOSITE[d]]);
        const b = blocks.get(key(behind));
        if (!b) continue;
        const facing = b.block.props["facing"];
        if (["minecraft:repeater", "minecraft:comparator", "minecraft:observer"].includes(b.block.id) && facing === OPPOSITE[d]) sourceDir = d;
        if (b.block.id === "minecraft:redstone_torch" || (b.block.id === "minecraft:redstone_wall_torch" && facing !== OPPOSITE[d])) sourceDir = d;
        const lever = blocks.get(key(add(behind, [0, 1, 0])));
        if (conductsRedstone(b.block.id) && lever?.block.id === "minecraft:lever" && lever.block.props["face"] === "floor") sourceDir = d;
      }
      // A block under the start cell that a diode powers feeds the wire from below
      const below = add(start, [0, -1, 0]);
      const belowBlock = blocks.get(key(below));
      const fedFromBelow =
        !!belowBlock &&
        conductsRedstone(belowBlock.block.id) &&
        (["north", "east", "south", "west"] as const).some((d) => {
          const n = blocks.get(key(add(below, DIR_VECTORS[d])));
          return !!n && ["minecraft:repeater", "minecraft:comparator"].includes(n.block.id) && n.block.props["facing"] === d;
        });
      // Dust only picks up strong power; levels need no more. Observer chains carry pulses and keep the wide view.
      const powered = w.opts.via === "observers" ? poweredCells(blocks.values(), { pulses: true }) : dustPoweredCells(blocks.values());
      // The target component's own blocks beside the target are meant to react to it (a torch on the input block)
      const owned = new Set<string>();
      if (!Array.isArray(w.to)) {
        const ref = w.to as PortRef;
        const child = ref.instance ? children.find((c) => c.id === ref.instance!.id) : undefined;
        if (child) for (const b of templateShape(child.template, child.rotation).blocks) owned.add(key(add(child.origin, b.pos)));
        else if (!ref.instance) for (const p of this.#placed) owned.add(key(p.pos));
      }
      const m = w.opts.margin ?? 6;
      const min: Vec3 = [0, 1, 2].map((i) => Math.min(start[i]!, target[i]!) - m) as unknown as Vec3;
      const max: Vec3 = [0, 1, 2].map((i) => Math.max(start[i]!, target[i]!) + m) as unknown as Vec3;
      const r = routeWire(
        {
          occupied: (p) => blocks.has(key(p)) || clear.has(key(p)),
          blockAt: (p) => {
            const b = blocks.get(key(p));
            if (!b) return undefined;
            const f = b.block.props["facing"];
            return typeof f === "string" ? { id: b.block.id, facing: f } : { id: b.block.id };
          },
          powered: (p) => powered.has(key(p)),
          consumer: (p) => owned.has(key(p)),
          ...(fedFromBelow ? { sourceBlock: below } : {}),
          min,
          max,
        },
        start,
        target,
        sourceDir,
        w.opts,
      );
      if (!r.ok) {
        diagnostics.push({ severity: "error", code: "wire-failed", message: r.message, at: start });
        if (w.opts.stopOnFailure) {
          const rest = this.#wires.length - this.#wires.indexOf(w) - 1;
          if (rest) diagnostics.push({ severity: "error", code: "wire-skipped", message: `${rest} later wire(s) not laid: the wire at (${start.join(",")}) failed and asked to stop there.` });
          break;
        }
        continue;
      }
      const n = (this.#counters.get(label) ?? 0) + 1;
      this.#counters.set(label, n);
      const id = w.opts.id ?? `${label}#${n}`;
      const wireBlocks: Array<{ pos: Vec3; block: BlockSpec }> = [
        ...r.supports.map((pos) => ({ pos, block: makeBlock(support.replace("minecraft:", "")).withRole(M.support.role) })),
        ...r.elements.map((e) => ({
          pos: e.pos,
          block:
            e.kind === "dust"
              ? makeBlock("redstone_wire", {})
              : e.kind === "observer" ? makeBlock("observer", { facing: e.watching, powered: false })
              : e.kind === "receiver" ? makeBlock("iron_trapdoor", {})
              : makeBlock("repeater", { facing: OPPOSITE[e.towards], delay: e.delay, locked: false, powered: false }),
        })),
      ];
      for (const b of wireBlocks) blocks.set(key(b.pos), b);
      for (const c of r.clear) clear.add(key(c));
      // An end given as a cell has no port to connect to
      const inPort: PortDef = { name: "in", direction: "in", kind: "signal", cells: [start], description: "wire start", ...(Array.isArray(w.from) ? { optional: true } : {}) };
      const outPort: PortDef = {
        name: "out",
        direction: "out",
        kind: "signal",
        cells: [target],
        description: `${w.opts.via === "observers" ? "2-tick pulse on each edge; " : ""}${r.delayTicks} game ticks, strength ${r.strength}`,
        ...(Array.isArray(w.to) ? { optional: true } : {}),
      };
      const ports = new Map([
        ["in", inPort],
        ["out", outPort],
      ]);
      out.children.push({
        id,
        origin: [0, 0, 0],
        rotation: 0,
        template: {
          typeName: label,
          status: "game-tested",
          params: { elements: r.elements.length, delayTicks: r.delayTicks },
          contract: { startup: "Connect the receiver before sending a pulse.", full: "unknown", endpoints: { out: { role: "probe" } } },
          blocks: wireBlocks,
          clear: r.clear,
          ports,
          exposed: new Map(),
          portView: ports,
          children: [],
          connections: [],
          rates: [],
          materials: [],
          notes: [`${r.elements.length} element(s) laid by the wire router; delay ${r.delayTicks} game ticks, strength ${r.strength} at the target`],
          ...(w.opts.via === "observers" ? {} : { delays: [{ from: "in", to: "out", minTicks: r.delayTicks, maxTicks: r.delayTicks, basis: "game-mechanic" as const, note: "repeaters on the wire" }] }),
          diagnostics: [],
        },
      });
      const fromEp = endpointOf(w.from);
      if (fromEp) out.connections.push({ from: fromEp, to: { child: id, port: "in" } });
      const toEp = endpointOf(w.to);
      if (toEp) out.connections.push({ from: { child: id, port: "out" }, to: toEp });
    }
    return out;
  }

  /** Turns the routed requests into generated child components and their connections. */
  #solveRoutes(
    children: readonly ChildTemplate[],
    diagnostics: Diagnostic[],
  ): { children: ChildTemplate[]; connections: Array<{ from: PortEndpoint; to: PortEndpoint }> } {
    const out = { children: [] as ChildTemplate[], connections: [] as Array<{ from: PortEndpoint; to: PortEndpoint }> };
    const endpointOf = (end: RouteEnd): PortEndpoint | undefined =>
      Array.isArray(end) ? undefined : (end as PortRef).instance ? { child: (end as PortRef).instance!.id, port: (end as PortRef).port } : { port: (end as PortRef).port };
    for (const r of this.#routeAll(children)) {
      const { req, label } = r;
      if ((!r.hoppers && !r.channel) || !r.starts) {
        diagnostics.push({ severity: "error", code: "route-failed", message: r.error ?? `${label}: no route`, ...(r.at ? { at: r.at } : {}) });
        continue;
      }
      const n = (this.#counters.get(label) ?? 0) + 1;
      this.#counters.set(label, n);
      const id = req.opts.id ?? `${label}#${n}`;
      const hoppers = r.hoppers ?? [];
      const exits = r.channel ? [...r.channel.taps, r.channel.receiver] : hoppers.map(hopperTarget).filter((t) => !hoppers.some((h) => key(h.pos) === key(t)));
      const inPort: PortDef = { name: "in", direction: "in", kind: "items", cells: r.starts, description: r.channel ? "Loose items from above" : "routed hoppers" };
      const outPort: PortDef = { name: "out", direction: "out", kind: "items", cells: exits };
      const ports = new Map([
        ["in", inPort],
        ["out", outPort],
      ]);
      out.children.push({
        id,
        origin: [0, 0, 0],
        rotation: 0,
        template: {
          typeName: label,
          status: r.channel ? "unverified" : "game-tested",
          params: r.channel ? { length: r.channel.length, bends: r.channel.bends, drops: r.channel.drops, signs: r.channel.signs, receivers: exits.length } : { hoppers: hoppers.length },
          blocks: r.channel?.blocks ?? hoppers.map((h) => ({ pos: h.pos, block: makeBlock("hopper", { facing: h.facing, enabled: true }) })),
          clear: r.channel?.clear ?? [],
          ...(hoppers.length ? { groups: new Map([["routeInventory", hoppers.map(h => h.pos)]]) } : {}),
          contract: r.channel
            ? { startup: "Let the stream settle before loading it.", mechanisms: ["water"], full: "spill", endpoints: { in: { role: "pickup" } } }
            : { startup: "Feed the upstream hopper.", full: "hold", endpoints: hoppers.length ? { routeInventory: { role: "buffer" } } : {} },
          ports,
          exposed: new Map(),
          portView: ports,
          children: [],
          connections: [],
          rates: [
            { type: "passes", from: "in", to: "out", maxPerHour: hopperItemsPerHour(this.ctx.env),
              basis: r.channel ? "estimate" : "game-mechanic", note: r.channel ? "Budget one hopper for the stream. Taps take priority in flow order." : "solved hopper route; as fast as one hopper" },
          ],
          materials: r.channel ? [M.floor, M.wall, M.streamSign].map((slot) => ({ slot, id: chooseMaterial(slot, this.ctx.materials) })) : [],
          notes: req.opts.internal ? [] : r.channel ? ["Feed loose items into the first water source from above."] : [`${hoppers.length} hopper(s) placed by the router`],
          diagnostics: [],
        },
      });
      for (const f of req.from) {
        const ep = endpointOf(f);
        if (ep) out.connections.push({ from: ep, to: { child: id, port: "in" } });
      }
      for (const t of req.to) {
        const toEp = endpointOf(t);
        if (toEp) out.connections.push({ from: { child: id, port: "out" }, to: toEp });
      }
    }
    return out;
  }

  /**
   * Places the free children with the layout search: no overlaps, reserved
   * space kept, connected ports touching, routes possible – and as compact and
   * hopper-cheap as the search finds within its budget.
   */
  #solveLayout(fixed: ReadonlyMap<string, { origin: Vec3; rotation: Rotation }>, diagnostics: Diagnostic[]): void {
    const free = this.#children.filter((c) => c._placement.kind === "free");
    if (free.length === 0) return;
    const mirrors = free.filter(c => c._placement.kind === "free" && c._placement.mirror);
    const combinations = 2 ** mirrors.length;
    const budget = this.#layoutOpts.maxNodes ?? 5000;
    if (combinations > Math.min(256, budget)) throw new Error("Too many mirror combinations. Group components or narrow the mirror search.");
    const reflect = (mask: number) => mirrors.forEach((c, i) => { c._reflected = !!(mask & (1 << i)); });
    let best: { mask: number; solution: LayoutSolution } | undefined;
    let nodes = 0, exhaustive = true;
    for (let mask = 0; mask < combinations; mask++) {
      reflect(mask);
      const solution = this.#layoutTrial(fixed, free, Math.floor(budget / combinations));
      nodes += solution.nodes;
      exhaustive &&= solution.placements ? solution.optimal : solution.impossible;
      if (solution.placements && (!best || solution.cost < best.solution.cost)) best = { mask, solution };
    }
    reflect(best?.mask ?? 0);
    if (!best) {
      const names = free.map(f => f.id).join(", ");
      diagnostics.push({ severity: "error", code: "layout-failed", message: exhaustive
        ? `No layout exists for ${names}: check constraints, overlap, connections and routes.`
        : `No layout found for ${names} within ${nodes} search nodes; raise maxNodes or narrow the boxes (within).` });
      return;
    }
    const sol = best.solution;
    for (const [id, p] of sol.placements) this.#freePlaced.set(id, p);
    const reflected = mirrors.filter(c => c._reflected).map(c => c.id);
    diagnostics.push({ severity: "info", code: "layout",
      message: `Layout: ${free.length} component(s) placed, volume ${sol.volume}, ${sol.hoppers} routed hopper(s), ${nodes} search nodes – ${exhaustive ? "optimal for the objective" : "best found within the search budget, not proven optimal"}.${reflected.length ? ` Mirrored: ${reflected.join(", ")}.` : ""}` });
  }

  #layoutTrial(fixed: ReadonlyMap<string, ChildPlacement>, free: Instance[], maxNodes: number) {

    // Rigid groups: everything docked onto a free instance (directly or
    // through others) moves and turns with it. Placements relative to the
    // group's root, per rotation of the root.
    const memberOf = new Map<string, Instance>(); // member id → root
    const relative = new Map<string, Map<Rotation, Map<string, ChildPlacement>>>();
    for (const root of free) {
      const perRotation = new Map<Rotation, Map<string, ChildPlacement>>();
      for (const rot of [0, 1, 2, 3] as const) {
        const rel = new Map<string, ChildPlacement>([[root.id, { origin: [0, 0, 0], rotation: rot }]]);
        for (let progress = true; progress; ) {
          progress = false;
          for (const inst of this.#children) {
            if (rel.has(inst.id) || fixed.has(inst.id) || inst._placement.kind === "free") continue;
            const pl = inst._placement;
            const dep = pl.kind === "offset" ? pl.from : pl.kind === "attach" ? pl.target.instance : undefined;
            if (!dep || !rel.has(dep.id)) continue;
            const r = this.#tryPlace(inst, rel as Map<string, { origin: Vec3; rotation: Rotation }>, () => undefined);
            if (r) {
              rel.set(inst.id, r);
              progress = true;
            }
          }
        }
        perRotation.set(rot, rel);
      }
      relative.set(root.id, perRotation);
      for (const id of perRotation.get(0)!.keys()) memberOf.set(id, root);
    }
    const instById = new Map(this.#children.map((c) => [c.id, c]));
    const placedChildren = (roots: ReadonlyMap<string, ChildPlacement>): ChildTemplate[] => {
      const out: ChildTemplate[] = [];
      for (const inst of this.#children) {
        const f = fixed.get(inst.id);
        if (f) out.push({ id: inst.id, template: inst.template, origin: f.origin, rotation: f.rotation });
      }
      for (const [rootId, p] of roots) {
        for (const [id, rel] of relative.get(rootId)!.get(p.rotation)!) {
          out.push({ id, template: instById.get(id)!.template, origin: add(p.origin, rel.origin), rotation: rel.rotation });
        }
      }
      return out;
    };
    const base = this.#occupancy(placedChildren(new Map()));

    const allFixed = [...base.blocks.values()].map((b) => b.pos);
    const lo = [0, 1, 2].map((i) => Math.min(0, ...allFixed.map((p) => p[i]!)));
    const hi = [0, 1, 2].map((i) => Math.max(0, ...allFixed.map((p) => p[i]!)));
    const groupShape = (root: Instance, rotation: Rotation) => {
      const blocks: Vec3[] = [];
      const clear: Vec3[] = [];
      const ports = new Map<string, Vec3[]>();
      for (const [id, rel] of relative.get(root.id)!.get(rotation)!) {
        const t = instById.get(id)!.template;
        const sh = templateShape(t, rel.rotation);
        for (const b of sh.blocks) blocks.push(add(rel.origin, b.pos));
        for (const c of sh.clear) clear.push(add(rel.origin, c));
        for (const [name, def] of t.portView) {
          ports.set(id === root.id ? name : `${id}:${name}`, def.cells.map((v) => add(rel.origin, rotateVec(v, rel.rotation))));
        }
      }
      return { blocks, clear, ports };
    };
    const span = free.reduce((n, inst) => {
      const s = groupShape(inst, 0).blocks;
      return n + Math.max(1, ...[0, 1, 2].map((i) => Math.max(...s.map((p) => p[i]!)) - Math.min(...s.map((p) => p[i]!)) + 1));
    }, 0);
    const items: FreeItem[] = free.map((inst) => {
      const pl = inst._placement as Extract<PlacementSpec, { kind: "free" }>;
      const options = (pl.rotations ?? [0, 1, 2, 3]).map((r) => {
        const rotation = normalizeRotation(r);
        return { rotation, shape: groupShape(inst, rotation) };
      });
      const within = pl.within ?? this.#layoutOpts.within;
      return {
        id: inst.id,
        options,
        min: within?.min ?? [lo[0]! - span, lo[1]! - span, lo[2]! - span],
        max: within?.max ?? [hi[0]! + span, hi[1]! + span, hi[2]! + span],
      };
    });

    // Links: connections and routes that involve a free group
    const fixedChildren = placedChildren(new Map());
    const end = (r: RouteEnd): LayoutEnd | undefined => {
      if (Array.isArray(r)) return { cells: [r as Vec3] };
      const ref = r as PortRef;
      const root = ref.instance ? memberOf.get(ref.instance.id) : undefined;
      if (root) return { item: root.id, port: root === ref.instance ? ref.port : `${ref.instance!.id}:${ref.port}` };
      const cells = this.#portCells(fixedChildren, ref);
      return cells ? { cells } : undefined;
    };
    const links: LayoutLink[] = [];
    const link = (kind: LayoutLink["kind"], a: RouteEnd, b: RouteEnd) => {
      const from = end(a);
      const to = end(b);
      const same = from && to && "item" in from && "item" in to && from.item === to.item;
      if (from && to && !same && ("item" in from || "item" in to)) links.push({ kind, from, to });
    };
    for (const c of this.#connections) link("touch", c.from, c.to);
    for (const r of this.#routes) for (const f of r.from) for (const t of r.to) link("route", f, t);

    const safe = this.#crosstalkGuard(fixedChildren, relative, instById);
    const { maxBlocks, maxSize } = this.#layoutOpts;
    return solveLayout({
      fixedBlocks: allFixed,
      maxSize,
      fixedClear: [...base.clear].map((k) => k.split(",").map(Number) as unknown as Vec3),
      items,
      links,
      ...(this.#layoutOpts.weights ? { weights: this.#layoutOpts.weights } : {}),
      ...(this.#layoutOpts.routeRadius !== undefined ? { routeRadius: this.#layoutOpts.routeRadius } : {}),
      maxNodes,
      ...(this.#layoutBox ? { box: this.#layoutBox } : {}),
      admissible: (id, placements) => {
        const origin = (item: Instance) => {
          const root = memberOf.get(item.id);
          if (!root) return fixed.get(item.id)?.origin;
          const p = placements.get(root.id);
          return p && add(p.origin, relative.get(root.id)!.get(p.rotation)!.get(item.id)!.origin);
        };
        for (const item of free) {
          const pl = item._placement;
          if (pl.kind !== "free" || (!pl.below && !pl.near)) continue;
          const here = placements.get(item.id)?.origin;
          if (!here) continue;
          const above = pl.below && origin(pl.below), near = pl.near && origin(pl.near);
          if (above && here[1] >= above[1]) return false;
          if (near && here.reduce((n, v, i) => n + Math.abs(v - near[i]!), 0) > (pl.maxDistance ?? 4)) return false;
        }
        return safe(id, placements);
      },
      evaluate: (placements) => {
        const routed = this.#routeAll(placedChildren(placements)).filter((r) => !r.unplaced);
        if (routed.some((r) => !r.hoppers && !r.channel)) return undefined;
        const hoppers = routed.flatMap((r) => r.hoppers ?? []);
        const cells = routed.flatMap((r) => r.channel ? [...r.channel.blocks.map((b) => b.pos), ...r.channel.clear] : []);
        if (maxBlocks !== undefined) {
          let blocks = allFixed.length + hoppers.length + routed.reduce((n, r) => n + (r.channel?.blocks.length ?? 0), 0);
          for (const [id, p] of placements) {
            const shape = items.find(i => i.id === id)!.options.find(o => o.rotation === p.rotation)!.shape;
            blocks += shape.blocks.length;
          }
          if (blocks > maxBlocks) return undefined;
        }
        return { hoppers: hoppers.length, cells: [...hoppers.map((h) => h.pos), ...cells] };
      },
    });
  }

  /**
   * The layout search's crosstalk rule: a free group may not go where its redstone acts on a block of another part,
   * or another part's redstone on one of its blocks (crosstalk.ts, the rules of the `possible-crosstalk` check plus
   * power through a block between them). Pairs within one group, or among the fixed parts, are the design's own
   * business. Incremental: only the new group's blocks are looked at, against the fixed parts and the groups placed.
   */
  #crosstalkGuard(
    fixedChildren: readonly ChildTemplate[],
    relative: ReadonlyMap<string, ReadonlyMap<Rotation, ReadonlyMap<string, ChildPlacement>>>,
    instById: ReadonlyMap<string, Instance>,
  ): (item: string, placements: ReadonlyMap<string, LayoutPlacement>) => boolean {
    type Part = CrosstalkBlock & { readonly group: string };
    const FIXED = "";
    const partId = (child: string, part: string) => (part ? `${child}/${part}` : child);
    // Fixed parts, and this component's own blocks (part "")
    const fixed = new Map<string, Part>();
    const fixedSignals = new Set<string>(); // "part@cell"
    for (const p of this.#placed) fixed.set(key(p.pos), { pos: p.pos, block: p.block, instanceId: "", group: FIXED });
    for (const p of this.#ports.values()) if (p.kind === "signal") for (const c of p.cells) fixedSignals.add(`@${key(c)}`);
    for (const c of fixedChildren) {
      const parts = templateParts(c.template, c.rotation);
      for (const b of parts.blocks) {
        const pos = add(c.origin, b.pos);
        fixed.set(key(pos), { pos, block: b.block, instanceId: partId(c.id, b.part), group: FIXED });
      }
      for (const s of parts.signals) fixedSignals.add(`${partId(c.id, s.part)}@${key(add(c.origin, s.cell))}`);
    }
    // A group's parts relative to its root's origin, per rotation of the root
    const groupParts = new Map<string, { blocks: Array<Omit<Part, "group">>; signals: Array<{ id: string; cell: Vec3 }> }>();
    const partsOf = (root: string, rotation: Rotation) => {
      const k = `${root}|${rotation}`;
      let g = groupParts.get(k);
      if (!g) {
        g = { blocks: [], signals: [] };
        for (const [id, rel] of relative.get(root)!.get(rotation)!) {
          const parts = templateParts(instById.get(id)!.template, rel.rotation);
          for (const b of parts.blocks) g.blocks.push({ pos: add(rel.origin, b.pos), block: b.block, instanceId: partId(id, b.part) });
          for (const s of parts.signals) g.signals.push({ id: partId(id, s.part), cell: add(rel.origin, s.cell) });
        }
        groupParts.set(k, g);
      }
      return g;
    };
    return (item, placements) => {
      const placed = new Map<string, Part>();
      const signals = new Set<string>();
      for (const [root, p] of placements) {
        const g = partsOf(root, p.rotation);
        for (const b of g.blocks) {
          const pos = add(p.origin, b.pos);
          placed.set(key(pos), { ...b, pos, group: root });
        }
        for (const s of g.signals) signals.add(`${s.id}@${key(add(p.origin, s.cell))}`);
      }
      const world: CrosstalkWorld<Part> = {
        at: (p) => fixed.get(key(p)) ?? placed.get(key(p)),
        onSignalPort: (id, cell) => fixedSignals.has(`${id}@${key(cell)}`) || signals.has(`${id}@${key(cell)}`),
      };
      for (const b of placed.values()) {
        if (b.group !== item) continue;
        for (const c of crosstalkAround(world, b)) {
          if (c.a.group !== item || c.b.group !== item || (c.kind === "conductor" && c.via.group !== item)) return false;
        }
      }
      return true;
    };
  }

  #placeChildren(): Map<string, { origin: Vec3; rotation: Rotation }> {
    const placed = new Map<string, { origin: Vec3; rotation: Rotation }>();
    if (this.#children.length > 0 && this.#children.every((c) => c._placement.kind !== "at")) {
      const first = this.#children.find((c) => c._placement.kind === "none");
      if (first) first._placement = { kind: "at", pos: [0, 0, 0] };
    }
    const ownPortCells = (name: string): readonly Vec3[] | undefined => this.#ports.get(name)?.cells;

    let progress = true;
    while (progress) {
      progress = false;
      for (const inst of this.#children) {
        if (placed.has(inst.id)) continue;
        const r = this.#tryPlace(inst, placed, ownPortCells);
        if (r) {
          placed.set(inst.id, r);
          progress = true;
        }
      }
    }
    return placed;
  }

  #tryPlace(
    inst: Instance,
    placed: Map<string, { origin: Vec3; rotation: Rotation }>,
    ownPortCells: (name: string) => readonly Vec3[] | undefined,
  ): { origin: Vec3; rotation: Rotation } | undefined {
    const pl = inst._placement;
    switch (pl.kind) {
      case "none":
        return undefined;
      case "free":
        return this.#freePlaced.get(inst.id);
      case "at":
        return { origin: add(pl.pos, this.#variant.moves?.[inst.id] ?? [0, 0, 0]), rotation: inst._rotation ?? 0 };
      case "offset": {
        const base = placed.get(pl.from.id);
        if (!base) return undefined;
        return { origin: add(base.origin, rotateVec(pl.offset, base.rotation)), rotation: inst._rotation ?? base.rotation };
      }
      case "attach": {
        const myDef = inst.template.portView.get(pl.myPort)!;
        let targetDef: PortDef | undefined;
        let toFrame: (v: Vec3) => Vec3;
        let rotation: Rotation;
        if (pl.target.instance) {
          const other = placed.get(pl.target.instance.id);
          if (!other) return undefined;
          targetDef = pl.target.instance.template.portView.get(pl.target.port);
          toFrame = (v) => add(other.origin, rotateVec(v, other.rotation));
          rotation = inst._rotation ?? other.rotation;
        } else {
          const cells = ownPortCells(pl.target.port);
          targetDef = this.#ports.get(pl.target.port);
          if (!cells) return undefined;
          toFrame = (v) => v;
          rotation = inst._rotation ?? 0;
        }
        if (!targetDef) throw new Error(`${this.name}: attach target port "${pl.target.port}" not found.`);
        if (myDef.direction === targetDef.direction) {
          throw new Error(`${this.name}: attach ${inst.id}.${pl.myPort} onto a port with the same direction (${myDef.direction}).`);
        }
        // Anchor cell: own input → the output's first target cell; own output → the input's cell [cellIndex]
        const myLocal = myDef.direction === "in" ? myDef.cells[pl.cellIndex] : myDef.cells[0];
        const targetLocal = myDef.direction === "in" ? targetDef.cells[0] : targetDef.cells[pl.cellIndex];
        if (!myLocal || !targetLocal) throw new Error(`${this.name}: attach cell index ${pl.cellIndex} does not exist.`);
        return { origin: sub(toFrame(targetLocal), rotateVec(myLocal, rotation)), rotation };
      }
    }
  }
}

function placedBy(pl: PlacementSpec): PlacedBy {
  switch (pl.kind) {
    case "offset":
      return { kind: "offset", from: pl.from.id };
    case "attach":
      return pl.target.instance ? { kind: "attach", to: pl.target.instance.id } : { kind: "attach" };
    case "free":
      return { kind: "free" };
    default:
      return { kind: "at" };
  }
}

function withoutKind<T extends { kind?: PortKind }>(o: T): Omit<T, "kind"> {
  const { kind: _kind, ...rest } = o;
  return rest;
}
