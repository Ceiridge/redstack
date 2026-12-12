/**
 * Static checks (stage 0). Run in milliseconds, before any simulation.
 */

import type { ResolvedAssembly } from "./assembly.js";
import { REDSTONE_RELEVANT } from "./blocks.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type Dir, type Rotation, type Vec3, add, key, rotateVec, sub } from "./geometry.js";
import { type BlockRegistry, accepts } from "./registry.js";
import { dustConnections, dustPoints, isContainer } from "./routing.js";
import { checkExtent } from "./extent.js";
import { checkStyle } from "./style-checks.js";

export interface CheckOptions {
  /** Enables block-state and material checks */
  readonly registry?: BlockRegistry;
}

export function runChecks(a: ResolvedAssembly, options: CheckOptions = {}): Diagnostic[] {
  // Findings a component accepted at a cell (with its reason) become info
  const accepted = new Map<string, string>();
  for (const i of a.instances.values()) {
    for (const n of i.template.accepted ?? []) accepted.set(`${n.code}@${key(add(i.origin, rotateVec(n.at, i.rotation)))}`, n.reason);
  }
  const judged = (d: Diagnostic): Diagnostic => {
    const reason = d.at ? accepted.get(`${d.code}@${key(d.at)}`) : undefined;
    return reason ? { ...d, severity: "info", message: `${d.message} Accepted: ${reason}` } : d;
  };
  return [
    ...a.diagnostics,
    ...checkConnections(a),
    ...checkUnconnected(a),
    ...checkCrosstalk(a),
    ...checkSupport(a),
    ...checkChestPairs(a),
    ...checkVibrations(a, options.registry),
    ...checkExtent(a),
    ...checkLoneDust(a),
    ...checkWaterTightness(a),
    ...checkBuffers(a),
    ...checkBuildByHand(a),
    ...checkStyle(a),
    ...(options.registry ? [...checkBlockStates(a, options.registry), ...checkMaterials(a, options.registry)] : []),
  ].map(judged);
}

const NEEDS_FLOOR = new Set(["repeater", "comparator", "redstone_wire", "redstone_torch", "rail", "powered_rail", "detector_rail", "activator_rail"]);

/**
 * Blocks that pop off without a block below them: dust, repeaters, comparators, standing torches, rails,
 * and levers or buttons on a floor. A block on the assembly's lowest layer rests on the ground.
 */
export function checkSupport(a: ResolvedAssembly): Diagnostic[] {
  let lowest = Infinity;
  for (const b of a.blocks.values()) lowest = Math.min(lowest, b.pos[1]);
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    const name = b.block.id.replace(/^minecraft:/, "");
    const floor = NEEDS_FLOOR.has(name) || ((name === "lever" || name.endsWith("_button")) && b.block.props["face"] === "floor");
    if (!floor || b.pos[1] === lowest || a.blocks.has(key(add(b.pos, [0, -1, 0])))) continue;
    out.push({ severity: "error", code: "unsupported", message: `${b.instanceId}: ${name} has no block below it and pops off.`, at: b.pos, instances: [b.instanceId] });
  }
  return out;
}

const CLOCKWISE: Readonly<Record<string, Dir>> = { north: "east", east: "south", south: "west", west: "north" };
const COUNTER_CLOCKWISE: Readonly<Record<string, Dir>> = { north: "west", west: "south", south: "east", east: "north" };

/**
 * Double chests whose halves do not join: a `left` half joins the chest clockwise of its facing, a `right` half the
 * one counter-clockwise (vanilla `ChestBlock.getConnectedDirection`). The partner must be the same block, face the
 * same way and be the other half; otherwise the game shows two single chests with half the room. Two towers of
 * "double" chests in the pumpkin carving station filled only one half each: their left and right were swapped.
 */
export function checkChestPairs(a: ResolvedAssembly): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    const type = b.block.props["type"];
    const facing = String(b.block.props["facing"]);
    if (!/(^|:)(trapped_)?chest$/.test(b.block.id) || (type !== "left" && type !== "right") || !CLOCKWISE[facing]) continue;
    const toward = (type === "left" ? CLOCKWISE : COUNTER_CLOCKWISE)[facing]!;
    const other = a.blocks.get(key(add(b.pos, DIR_VECTORS[toward])));
    const fits = other && other.block.id === b.block.id && other.block.props["facing"] === facing && other.block.props["type"] === (type === "left" ? "right" : "left");
    if (fits) continue;
    out.push({
      severity: "error",
      code: "chest-pair",
      message: `${b.instanceId}: the ${type} half of a chest facing ${facing} at (${b.pos.join(",")}) joins the chest to its ${toward}, and there is no matching ${type === "left" ? "right" : "left"} half facing ${facing}. Swap left and right, or place the partner there.`,
      at: b.pos,
      instances: [b.instanceId],
    });
  }
  return out;
}

const WET_BLOCKS = new Set(["minecraft:water", "minecraft:kelp", "minecraft:kelp_plant", "minecraft:seagrass", "minecraft:tall_seagrass", "minecraft:bubble_column"]);

/**
 * Water that carries items must be closed on every side and below: by a block, by more of the same
 * water, or by a declared port (an intended outlet). Water in the game flows out of an open side, and
 * loose items leave with it. A hopper is no wall for items: below its rim it is a narrow funnel, and
 * items slip past it. Open fence gates are item paths too (water stays out, items pass), so their sides
 * are checked as well. Wet cells are water blocks, waterlogged blocks and kelp, plus the cells to keep
 * clear that this water flows into (sideways or down).
 */
const WATER_FLOW: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]];

/** Wet cells: water, waterlogged blocks and kelp, plus the cells to keep clear that this water flows into. */
function wetCells(a: ResolvedAssembly): Map<string, Vec3> {
  const wet = new Map<string, Vec3>();
  for (const b of a.blocks.values()) if (WET_BLOCKS.has(b.block.id) || b.block.props["waterlogged"] === true) wet.set(key(b.pos), b.pos);
  const queue = [...wet.values()];
  while (queue.length) {
    const p = queue.pop()!;
    for (const d of WATER_FLOW) {
      const n = add(p, d);
      const k = key(n);
      if (wet.has(k) || !a.clear.has(k) || a.blocks.has(k)) continue;
      wet.set(k, n);
      queue.push(n);
    }
  }
  return wet;
}

export function checkWaterTightness(a: ResolvedAssembly): Diagnostic[] {
  const portCells = new Set<string>();
  for (const i of a.instances.values()) for (const p of i.ports.values()) for (const c of p.absCells) portCells.add(key(c));
  const wet = wetCells(a);
  const paths = new Map<string, Vec3>();
  for (const b of a.blocks.values()) if (b.block.id.endsWith("_fence_gate") && b.block.props["open"] === true) paths.set(key(b.pos), b.pos);
  const flow = WATER_FLOW;
  const out: Diagnostic[] = [];
  // Falling water: three or more cells to keep clear above each other, water flowing down through them.
  // Loose items do not sink through it; they float at its top (bone blocks stuck over a 12-block shaft).
  // A drop of one cell, from a stream's end into a pocket or onto a hopper, works.
  const falling = (p: Vec3) => wet.has(key(p)) && a.clear.has(key(p)) && !a.blocks.has(key(p));
  for (const p of wet.values()) {
    if (!falling(p) || falling(add(p, [0, 1, 0]))) continue;
    let run = 1;
    while (falling(add(p, [0, -run, 0]))) run++;
    if (run >= 3) out.push({ severity: "warning", code: "waterfall", message: `Water falls ${run - 1} cells down from (${key(p)}): loose items float at its top instead of sinking. Keep the drop dry (an open fence gate holds the water back).`, at: p });
  }
  const seen = new Set<string>();
  const report = (code: string, at: Vec3, message: string) => {
    if (seen.has(code + key(at))) return;
    seen.add(code + key(at));
    out.push({ severity: "warning", code, message, at });
  };
  for (const [cells, what] of [[wet, "Water"], [paths, "An open gate"]] as const) {
    for (const p of cells.values()) {
      // A port cell is checked too: water in a stream's first cell flowed out of its open back, and the items
      // with it (lift-to-lane). Only its neighbours that are ports themselves count as intended outlets.
      for (const d of what === "Water" ? flow : flow.slice(0, 4)) {
        const n = add(p, d);
        const k = key(n);
        if (wet.has(k)) continue;
        if (portCells.has(k)) {
          // A port is an intended outlet, but water flowing into an empty port cell with nothing under it falls on
          const under = add(n, [0, -1, 0]);
          if (what === "Water" && d[1] === 0 && !a.blocks.has(k) && !a.clear.has(k) && !a.blocks.has(key(under)) && !a.clear.has(key(under)) && !portCells.has(key(under))) {
            report("leaky-water", n, `Water at (${key(p)}) flows into the port cell (${k}), which has nothing under it: water and items fall there.`);
          }
          continue;
        }
        const b = a.blocks.get(k);
        if (!b) {
          if (a.clear.has(k)) continue;
          report("leaky-water", n, `${what} at (${key(p)}) is open towards (${k}): water flows out there and loose items leave.`);
        } else if (b.block.id === "minecraft:hopper" && d[1] === 0) {
          report("hopper-wall", n, `The hopper at (${k}) is a side wall of ${what === "Water" ? "water" : "an open gate"} at (${key(p)}): items slip past below its rim. Use a full block.`);
        }
      }
    }
  }
  return out;
}

/** Slots a container offers to items coming in (a furnace-like block: the one slot a hopper fills). */
const SLOTS: Readonly<Record<string, number>> = { hopper: 5, chest: 27, trapped_chest: 27, barrel: 27, dropper: 9, dispenser: 9, crafter: 9 };
/** Containers that use up or hand on items rather than pass them to a hopper: a distribution network ends there. */
const CONSUMERS = new Set(["furnace", "blast_furnace", "smoker", "crafter", "composter", "brewing_stand", "dispenser", "dropper"]);

function stackSize(item: string | undefined): number {
  if (!item) return 64;
  if (/shulker_box$/.test(item)) return 1;
  if (/(ender_pearl|snowball|egg|bucket|_sign|_banner)$/.test(item)) return 16;
  return 64;
}

/**
 * Distribution networks: one source feeding two or more consumers (smokers, crafters, dispensers, …)
 * through hoppers, or through hoppers that pick items out of one body of water. A hopper keeps what
 * passes while it has room, so the consumers near the source fill first, and the last one is supplied
 * for certain only once every container of the network is full. Reports that amount (info): it is the
 * first fill an operator must put in, and what a short test must prefill to measure the running state.
 * Measured: 19 empty shulker boxes per loader (lane tap, box hopper, dispenser) before the next loader
 * got any; about 99,000 charcoal per 144-smoker stack.
 */
export function checkBuffers(a: ResolvedAssembly): Diagnostic[] {
  const idAt = (p: Vec3) => a.blocks.get(key(p))?.block.id;
  const short = (id: string) => id.replace(/^minecraft:/, "");
  const container = (p: Vec3) => {
    const id = idAt(p);
    return id !== undefined && isContainer(id);
  };
  const next = (p: Vec3): Vec3[] => {
    const b = a.blocks.get(key(p))!;
    if (CONSUMERS.has(short(b.block.id))) return [];
    const out: Vec3[] = [];
    const f = b.block.props["facing"];
    if (b.block.id === "minecraft:hopper" && typeof f === "string" && f in DIR_VECTORS) {
      const t = add(p, DIR_VECTORS[f as Dir]);
      if (container(t)) out.push(t);
    }
    const below = add(p, [0, -1, 0]);
    if (idAt(below) === "minecraft:hopper") out.push(below);
    return out;
  };
  // Union-find over cell keys: wet cells of one body of water, and the entries and containers they reach
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const union = (x: string, y: string) => {
    const [rx, ry] = [find(x), find(y)];
    if (rx !== ry) parent.set(rx, ry);
  };
  // Loose items move through water and through the cells kept clear (falling, sliding): one connected space
  // is one source. Diagonal neighbours count: a two-wide lane hands its items across where its wet half changes sides.
  const open = wetCells(a);
  for (const [k, c] of a.clear) if (!a.blocks.has(k)) open.set(k, c.pos);
  const around: Vec3[] = [];
  for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) if (dx || dz) around.push([dx, 0, dz]);
  for (const [k, p] of open) {
    find(k);
    for (const d of [...around, [0, 1, 0], [0, -1, 0]] as Vec3[]) {
      const n = key(add(p, d));
      if (open.has(n)) union(k, n);
    }
  }
  // Entries: hoppers with no container above them. They pick up loose items from the cell above (through a
  // pane too: items riding beside it reach over the hopper) or are fed by a port.
  const reached = new Map<string, string[]>();
  const feeds = new Set<string>();
  const entryAt = new Map<string, Vec3>();
  for (const b of a.blocks.values()) {
    if (b.block.id !== "minecraft:hopper") continue;
    const above = add(b.pos, [0, 1, 0]);
    if (container(above)) continue;
    const start = key(b.pos);
    entryAt.set(start, b.pos);
    find(start);
    // The cell above belongs to the network: a port there names its item
    feeds.add(key(above));
    union(start, key(above));
    if (/(_pane|iron_bars)$/.test(idAt(above) ?? "")) {
      for (const d of around) {
        const n = key(add(above, d));
        if (open.has(n)) union(start, n);
      }
    }
    const cells: string[] = [];
    const queue = [b.pos];
    const seen = new Set([start]);
    while (queue.length) {
      const p = queue.pop()!;
      const k = key(p);
      cells.push(k);
      // Entries that share a hopper share a network; a consumer (a smoker fed kelp from above and fuel from
      // the side) belongs to each network that feeds it, and joins none
      if (!CONSUMERS.has(short(idAt(p)!))) union(start, k);
      for (const n of next(p)) if (!seen.has(key(n))) {
        seen.add(key(n));
        queue.push(n);
      }
    }
    reached.set(start, cells);
  }
  const items = new Map<string, string>();
  for (const i of a.instances.values()) for (const port of i.ports.values()) {
    if (port.direction === "in" && port.kind === "items" && port.item) for (const c of port.absCells) items.set(key(c), port.item);
  }
  // Each network: its entries' containers, and the items the ports in its space or at its containers declare
  const networks = new Map<string, { at: Vec3; cells: Set<string>; items: Map<string, number> }>();
  for (const [start, cells] of reached) {
    const r = find(start);
    let n = networks.get(r);
    if (!n) networks.set(r, (n = { at: entryAt.get(start)!, cells: new Set(), items: new Map() }));
    for (const c of cells) n.cells.add(c);
  }
  for (const [k, item] of items) {
    const n = networks.get(find(k));
    if (n && (open.has(k) || feeds.has(k) || n.cells.has(k))) n.items.set(item, (n.items.get(item) ?? 0) + 1);
  }
  // Report each kind of network once, with the number of copies
  const kinds = new Map<string, Vec3[]>();
  const count = (ids: string[]) => {
    const m = new Map<string, number>();
    for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    return [...m].map(([id, c]) => `${c} ${id}`).join(", ");
  };
  for (const n of networks.values()) {
    const ids = [...n.cells].map((k) => short(a.blocks.get(k)!.block.id));
    const consumers = ids.filter((id) => CONSUMERS.has(id));
    if (consumers.length < 2) continue;
    const slots = ids.reduce((s, id) => s + (SLOTS[id] ?? (/shulker_box$/.test(id) ? 27 : 1)), 0);
    const item = [...n.items].sort((x, y) => y[1] - x[1])[0]?.[0];
    const amount = `${slots.toLocaleString("en-US")} slots${item ? ` = ${(slots * stackSize(item)).toLocaleString("en-US")} ${short(item)}` : " (×64 items of a stackable item)"}`;
    const sig = `: ${count(consumers)} behind ${ids.length} containers (${count(ids)}) with ${amount}. Hoppers keep what passes while they have room, so the consumers nearest the source fill first; the last one is supplied for certain once the network is full. Plan that much as the first fill, and prefill it in tests that measure the running rate.`;
    kinds.set(sig, [...(kinds.get(sig) ?? []), n.at]);
  }
  return [...kinds].map(([sig, at]) => {
    const [first, ...rest] = at;
    const copies = rest.length ? ` (×${at.length}: the same from ${rest.slice(0, 4).map((p) => `(${key(p)})`).join(", ")}${rest.length > 4 ? ", …" : ""})` : "";
    return { severity: "info" as const, code: "buffer", message: `Distribution from (${key(first!)})${sig}${copies}`, at: first! };
  });
}

/** Every block must exist, and every property and value must be valid for it. */
export function checkBlockStates(a: ResolvedAssembly, registry: BlockRegistry): Diagnostic[] {
  const out: Diagnostic[] = [];
  const reported = new Set<string>();
  for (const b of a.blocks.values()) {
    const info = registry.info(b.block.id);
    const problems: string[] = [];
    if (!info) problems.push(`unknown block ${b.block.id}`);
    else {
      for (const [prop, value] of Object.entries(b.block.props)) {
        const allowed = info.properties[prop];
        if (!allowed) problems.push(`${b.block.id} has no property "${prop}"`);
        else if (!allowed.includes(String(value))) problems.push(`${b.block.id}[${prop}=${String(value)}] is invalid (allowed: ${allowed.join(", ")})`);
      }
    }
    for (const p of problems) {
      const k = `${b.instanceId}|${p}`;
      if (reported.has(k)) continue;
      reported.add(k);
      out.push({ severity: "error", code: "invalid-block-state", message: `${b.instanceId}: ${p}.`, at: b.pos, instances: [b.instanceId] });
    }
  }
  return out;
}

/** Material overrides must satisfy the slot's tag or list. */
export function checkMaterials(a: ResolvedAssembly, registry: BlockRegistry): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const m of a.materials) {
    if (accepts(registry, m.slot.accepts, m.id)) continue;
    const what = typeof m.slot.accepts === "string" ? m.slot.accepts : m.slot.accepts.join(", ");
    out.push({
      severity: "error",
      code: "material-not-accepted",
      message: `${m.instanceId}: material "${m.slot.role}" = ${m.id} is not in ${what}.`,
      instances: [m.instanceId],
    });
  }
  return out;
}

/** Connections: direction, kind, bus width and geometry must match. */
export function checkConnections(a: ResolvedAssembly): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const c of a.connections) {
    const from = a.instances.get(c.from.instanceId)?.ports.get(c.from.port);
    const to = a.instances.get(c.to.instanceId)?.ports.get(c.to.port);
    const label = `${c.from.instanceId}.${c.from.port} → ${c.to.instanceId}.${c.to.port}`;
    if (!from || !to) {
      out.push({ severity: "error", code: "unknown-port", message: `Connection ${label}: port missing.` });
      continue;
    }
    if (from.direction !== "out" || to.direction !== "in") {
      out.push({ severity: "error", code: "port-direction", message: `Connection ${label}: must go from out to in.` });
    }
    if (from.kind !== to.kind) {
      out.push({ severity: "error", code: "port-kind", message: `Connection ${label}: kind ${from.kind} does not match ${to.kind}.` });
    }
    if (from.kind === "bus" && from.width !== to.width) {
      out.push({ severity: "error", code: "bus-width", message: `Connection ${label}: bus width ${from.width} ≠ ${to.width}.` });
    }
    if (from.item && to.item && from.item !== to.item) {
      out.push({ severity: "error", code: "item-filter", message: `Connection ${label}: delivers ${from.item}, expects ${to.item}.` });
    }
    // An output with several target cells may feed several inputs (a splitter):
    // every connection needs one of the target cells, and every target cell
    // needs a receiver among the output's connections.
    const accept = new Set(to.absCells.map(key));
    if (!from.absCells.some((t) => accept.has(key(t)))) {
      const t = from.absCells[0]!;
      out.push({
        severity: "error",
        code: "port-misaligned",
        message: `Connection ${label}: target cell (${t.join(",")}) is not on the input.`,
        at: t,
        instances: [c.from.instanceId, c.to.instanceId],
      });
    }
  }
  const receivers = new Map<string, Set<string>>();
  for (const c of a.connections) {
    const to = a.instances.get(c.to.instanceId)?.ports.get(c.to.port);
    const k = `${c.from.instanceId}.${c.from.port}`;
    const set = receivers.get(k) ?? new Set<string>();
    for (const cell of to?.absCells ?? []) set.add(key(cell));
    receivers.set(k, set);
  }
  for (const [k, accept] of receivers) {
    const [id, port] = [k.slice(0, k.lastIndexOf(".")), k.slice(k.lastIndexOf(".") + 1)];
    const from = a.instances.get(id)?.ports.get(port);
    for (const t of from?.absCells ?? []) {
      if (accept.has(key(t))) continue;
      out.push({
        severity: "error",
        code: "port-misaligned",
        message: `Output ${k}: target cell (${t.join(",")}) is on none of its receivers' inputs.`,
        at: t,
        instances: [id],
      });
    }
  }
  return out;
}

export function checkUnconnected(a: ResolvedAssembly): Diagnostic[] {
  const used = new Set<string>(a.openPorts.map((p) => `${p.instanceId}.${p.port}`));
  for (const c of a.connections) {
    used.add(`${c.from.instanceId}.${c.from.port}`);
    used.add(`${c.to.instanceId}.${c.to.port}`);
  }
  const out: Diagnostic[] = [];
  for (const inst of a.instances.values()) {
    for (const p of inst.ports.values()) {
      if (!p.optional && !used.has(`${inst.id}.${p.name}`)) {
        out.push({
          severity: "warning",
          code: "unconnected-port",
          message: `${inst.id}.${p.name} (${p.direction}, ${p.kind}) is not connected.`,
          instances: [inst.id],
        });
      }
    }
  }
  return out;
}

/** Blocks that give off a signal (or move blocks) in every direction. */
const EMITS_ALL = new Set(
  [
    "redstone_wire",
    "redstone_torch",
    "redstone_wall_torch",
    "redstone_block",
    "lever",
    "stone_button",
    "target",
    "daylight_detector",
    "tripwire_hook",
    "sculk_sensor",
    "calibrated_sculk_sensor",
    "detector_rail",
  ].map((id) => `minecraft:${id}`),
);

/** Can block `b` act on the cell `other` next to it (power it, watch it, push it)? */
function acts(
  b: { pos: Vec3; block: { id: string; props: Readonly<Record<string, unknown>> } },
  other: Vec3,
  blockAt: (p: Vec3) => { readonly id: string; readonly facing?: string } | undefined,
): boolean {
  const id = b.block.id;
  // Dust powers the block below and the sides it points to
  if (id === "minecraft:redstone_wire") {
    const o = key(other);
    return o === key(add(b.pos, [0, -1, 0])) || dustPoints(b.pos, blockAt).some((d) => key(add(b.pos, DIR_VECTORS[d])) === o);
  }
  if (EMITS_ALL.has(id) || id.endsWith("_button") || id.endsWith("_pressure_plate")) return true;
  const facing = b.block.props["facing"];
  if (typeof facing !== "string" || !(facing in DIR_VECTORS)) return false;
  const front = key(add(b.pos, DIR_VECTORS[facing as Dir]));
  const back = key(sub(b.pos, DIR_VECTORS[facing as Dir]));
  const o = key(other);
  // Observers watch the front and pulse out of the back; repeaters and comparators take input
  // at the front and output at the back; pistons push to the front.
  if (id === "minecraft:observer" || id === "minecraft:repeater" || id === "minecraft:comparator") return o === front || o === back;
  if (id === "minecraft:piston" || id === "minecraft:sticky_piston") return o === front;
  return false;
}

/**
 * Crosstalk heuristic: redstone-relevant blocks of different instances that
 * touch each other. Warnings, not errors, since not every contact is a
 * problem. Quasi-connectivity and update chains across several blocks are not
 * detected – that is what the tests are for.
 */
export function checkCrosstalk(a: ResolvedAssembly): Diagnostic[] {
  const out: Diagnostic[] = [];
  const seen = new Set<string>();
  // Instances connected through ports touch on purpose (a hopper route ending in its dispenser)
  const blockAt = (p: Vec3) => {
    const x = a.blocks.get(key(p));
    if (!x) return undefined;
    const f = x.block.props["facing"];
    return typeof f === "string" ? { id: x.block.id, facing: f } : { id: x.block.id };
  };
  // Signal ports declare intended contact: a block on another instance's signal port cell is wired there on purpose
  const signalCells = new Map<string, Set<string>>();
  for (const inst of a.instances.values()) {
    const cells = new Set<string>();
    for (const p of inst.ports.values()) if (p.kind === "signal") for (const c of p.absCells) cells.add(key(c));
    if (cells.size) signalCells.set(inst.id, cells);
  }
  const onSignalPort = (b: { instanceId: string }, pos: Vec3) => signalCells.get(b.instanceId)?.has(key(pos)) ?? false;
  const linked = new Set(a.connections.flatMap((c) => [`${c.from.instanceId}|${c.to.instanceId}`, `${c.to.instanceId}|${c.from.instanceId}`]));
  for (const b of a.blocks.values()) {
    if (!REDSTONE_RELEVANT.has(b.block.id)) continue;
    for (const v of Object.values(DIR_VECTORS)) {
      const n = a.blocks.get(key(add(b.pos, v)));
      if (!n || n.instanceId === b.instanceId || !REDSTONE_RELEVANT.has(n.block.id)) continue;
      const pair = [key(b.pos), key(n.pos)].sort().join("|");
      if (seen.has(pair)) continue;
      seen.add(pair);
      // hopper next to hopper across connected components is the normal case
      if (b.block.id === "minecraft:hopper" && n.block.id === "minecraft:hopper") continue;
      if (linked.has(`${b.instanceId}|${n.instanceId}`) && isContainer(b.block.id) && isContainer(n.block.id)) continue;
      if (onSignalPort(b, n.pos) || onSignalPort(n, b.pos)) continue;
      // Two blocks that only react to signals cannot disturb each other
      if (!acts(b, n.pos, blockAt) && !acts(n, b.pos, blockAt)) continue;
      out.push({
        severity: "warning",
        code: "possible-crosstalk",
        message: `${b.instanceId} (${b.block.id}) touches ${n.instanceId} (${n.block.id}). Check for crosstalk.`,
        at: b.pos,
        instances: [b.instanceId, n.instanceId],
      });
    }
    // Dust also joins dust one block higher or lower beside it, unless a block sits over the lower one
    // (name-tag-compact-2: one cell's threshold dust joined its neighbour's and held it "not ready")
    if (b.block.id !== "minecraft:redstone_wire") continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const up: Vec3 = [b.pos[0] + dx, b.pos[1] + 1, b.pos[2] + dz];
      const n = a.blocks.get(key(up));
      if (!n || n.block.id !== "minecraft:redstone_wire" || n.instanceId === b.instanceId) continue;
      if (a.blocks.has(key([b.pos[0], b.pos[1] + 1, b.pos[2]]))) continue;
      const pair = [key(b.pos), key(up)].sort().join("|");
      if (seen.has(pair) || onSignalPort(b, up) || onSignalPort(n, b.pos)) continue;
      seen.add(pair);
      out.push({
        severity: "warning",
        code: "possible-crosstalk",
        message: `${b.instanceId} (dust) joins ${n.instanceId}'s dust one block higher at (${up.join(",")}): nothing sits over it to part them.`,
        at: b.pos,
        instances: [b.instanceId, n.instanceId],
      });
    }
  }
  return out;
}

/**
 * Contents a schematic carries but a player building it does not get: Litematica places blocks, not the items in
 * a container or a crafter's disabled slots. Every such block needs an instruction at it (`c.note(text, at)`), or
 * whoever builds the farm by hand will not know about it (a crafter seeded with one nugget and one paper, its
 * other seven slots disabled).
 */
export function checkBuildByHand(a: ResolvedAssembly): Diagnostic[] {
  const noted = new Set<string>();
  for (const i of a.instances.values()) {
    for (const n of i.template.locatedNotes ?? []) noted.add(key(add(i.origin, rotateVec(n.at, i.rotation))));
  }
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    const items = b.block.items ?? [];
    const data = Object.keys(b.block.data ?? {});
    if ((!items.length && !data.length) || noted.has(key(b.pos))) continue;
    const what = [
      ...(items.length ? [`items ${items.map((x) => `${x.count} × ${x.id.replace("minecraft:", "")} in slot ${x.slot}`).join(", ")}`] : []),
      ...(data.length ? [data.join(", ")] : []),
    ].join("; ");
    out.push({
      severity: "warning",
      code: "build-by-hand",
      message: `${b.block.id.replace("minecraft:", "")} at (${b.pos.join(",")}) is built with ${what}, which a player placing the schematic does not get. Put an instruction at this block: c.note(text, at).`,
      at: b.pos,
      instances: [b.instanceId],
    });
  }
  return out;
}

/**
 * Every calibrated sculk sensor should hear exactly one source of its frequency. None: it never fires. More than
 * one: it fires for a neighbour too, e.g. two carving stations closer than 16 blocks, and then a station takes turns
 * at the wrong time. A sound reaches a sensor within its radius (between cell centres) unless a block on the straight
 * line between them occludes vibrations (wool; needs the registry for the tag).
 */
export function checkVibrations(a: ResolvedAssembly, registry?: BlockRegistry): Diagnostic[] {
  const abs = (i: { origin: Vec3; rotation: Rotation }, at: Vec3) => add(i.origin, rotateVec(at, i.rotation));
  const sounds = [...a.instances.values()].flatMap((i) => (i.template.sounds ?? []).map((s) => ({ ...s, at: abs(i, s.at), instanceId: i.id })));
  const occluding = (p: Vec3) => {
    const id = a.blocks.get(key(p))?.block.id;
    return !!id && !!registry?.info(id)?.tags.includes("minecraft:occludes_vibration_signals");
  };
  /** Cells the line between two cell centres passes through, the ends excluded, sampled every 1/16 block */
  const blocked = (from: Vec3, to: Vec3) => {
    const steps = Math.ceil(16 * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]));
    for (let n = 1; n < steps; n++) {
      const cell = [0, 1, 2].map((k) => Math.floor(from[k]! + 0.5 + ((to[k]! - from[k]!) * n) / steps)) as unknown as Vec3;
      if (key(cell) !== key(from) && key(cell) !== key(to) && occluding(cell)) return true;
    }
    return false;
  };
  const out: Diagnostic[] = [];
  for (const i of a.instances.values()) {
    for (const l of i.template.listeners ?? []) {
      const at = abs(i, l.at);
      const heard = sounds.filter(
        (s) => s.frequency === l.frequency && Math.hypot(s.at[0] - at[0], s.at[1] - at[1], s.at[2] - at[2]) <= l.radius && !blocked(s.at, at),
      );
      // One place may make several events of the same frequency; count places
      const places = new Map<string, string>();
      for (const s of heard) places.set(key(s.at), `${places.has(key(s.at)) ? `${places.get(key(s.at))}/` : ""}${s.event} at (${s.at.join(",")}) from ${s.instanceId}`);
      const where = [...places.values()];
      if (where.length === 1) continue;
      out.push({
        severity: "warning",
        code: "sculk-crosstalk",
        at,
        message: where.length === 0
          ? `${i.id}: no declared sound of frequency ${l.frequency} reaches it within ${l.radius} blocks; the sensor never fires.`
          : `${i.id} hears frequency ${l.frequency} from ${where.length} places: ${where.join("; ")}. Keep the sources more than ${l.radius} blocks apart, or put wool on the line between them.`,
      });
    }
  }
  return out;
}

/**
 * A dust that connects to nothing is a cross when a player places it (it powers all four sides), but pasted or set
 * by command it keeps the default state, a dot that powers only the block under it. The same design then works by
 * hand and fails in a test or a printed build, or the other way round (pumpkin carving station, 2026-12-12). Set its
 * sides explicitly: all "side" for a cross, all "none" for a dot.
 */
export function checkLoneDust(a: ResolvedAssembly): Diagnostic[] {
  const lookup = (p: Vec3) => {
    const b = a.blocks.get(key(p))?.block;
    if (!b) return undefined;
    const f = b.props["facing"];
    return typeof f === "string" ? { id: b.id, facing: f } : { id: b.id };
  };
  const out: Diagnostic[] = [];
  for (const b of a.blocks.values()) {
    if (b.block.id !== "minecraft:redstone_wire" || dustConnections(b.pos, lookup).length > 0) continue;
    const sides = ["north", "east", "south", "west"].map((d) => b.block.props[d]);
    if (sides.every((x) => x === "side") || sides.every((x) => x === "none")) continue;
    out.push({
      severity: "warning",
      code: "lone-dust",
      at: b.pos,
      message: `${b.instanceId}: a dust that connects to nothing is a cross when placed by hand but a dot when pasted. Set its sides: all "side" (powers four sides) or all "none" (only the block below).`,
    });
  }
  return out;
}
