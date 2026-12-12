/**
 * Static timing analysis: the counterpart of the flow model for signals. Components declare how long a signal
 * takes from an input port to an output port (`c.delay`), wires report the delay of their repeaters, and
 * connections add nothing. Over that graph this module finds, for every end point, the shortest and longest delay
 * from every start point in game ticks, the slowest path, and start points that reach an end along paths of
 * different delay (reconvergent paths: the end may glitch until the slowest one arrives).
 */

import type { ResolvedAssembly } from "./assembly.js";
import type { Diagnostic } from "./diagnostics.js";
import type { Vec3 } from "./geometry.js";

/** A signal port in the analysis, named by the port of the top level that exposes it if there is one */
export interface TimingPoint {
  readonly instanceId: string;
  readonly port: string;
  /** The top level's port name, or "instance.port" */
  readonly label: string;
  readonly at?: Vec3;
}

export interface PathTiming {
  readonly from: TimingPoint;
  readonly minTicks: number;
  readonly maxTicks: number;
  /** The distinct longest-delay totals of the paths from `from` (more than one: reconvergent paths) */
  readonly pathTicks: readonly number[];
}

export interface EndTiming {
  readonly end: TimingPoint;
  /** Fastest change from any start point */
  readonly minTicks: number;
  /** When the end has settled after any input change */
  readonly maxTicks: number;
  /** The slowest path, start to end, as instance ids (wires included) */
  readonly critical: readonly string[];
  readonly from: readonly PathTiming[];
}

export interface TimingAnalysis {
  readonly starts: readonly TimingPoint[];
  readonly ends: readonly EndTiming[];
  /** Ports on a loop (feedback): not analysed */
  readonly loops: readonly string[];
}

interface Edge {
  readonly to: string;
  readonly min: number;
  readonly max: number;
}

/** At most this many distinct path delays are kept per start and port; enough to see reconvergence */
const MAX_DISTINCT = 32;

const nodeKey = (instanceId: string, port: string) => `${instanceId}\u0000${port}`;

/** Whether any component (not only generated wires) declares a delay: the analysis says nothing otherwise */
export function hasTiming(a: ResolvedAssembly): boolean {
  return [...a.instances.values()].some((i) => i.template.typeName !== "Wire" && (i.template.delays?.length ?? 0) > 0);
}

export function analyzeTiming(a: ResolvedAssembly): TimingAnalysis {
  const edges = new Map<string, Edge[]>();
  const incoming = new Map<string, number>();
  const nodes = new Map<string, { instanceId: string; port: string }>();
  const node = (instanceId: string, port: string) => {
    const k = nodeKey(instanceId, port);
    if (!nodes.has(k)) {
      nodes.set(k, { instanceId, port });
      incoming.set(k, incoming.get(k) ?? 0);
    }
    return k;
  };
  const link = (from: string, to: string, min: number, max: number) => {
    edges.set(from, [...(edges.get(from) ?? []), { to, min, max }]);
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
  };
  const signal = (instanceId: string, port: string) => a.instances.get(instanceId)?.ports.get(port)?.kind === "signal";
  for (const inst of a.instances.values()) {
    for (const d of inst.template.delays ?? []) {
      if (!signal(inst.id, d.from) || !signal(inst.id, d.to)) continue;
      link(node(inst.id, d.from), node(inst.id, d.to), d.minTicks, d.maxTicks);
    }
  }
  for (const c of a.connections) {
    if (!signal(c.from.instanceId, c.from.port) || !signal(c.to.instanceId, c.to.port)) continue;
    link(node(c.from.instanceId, c.from.port), node(c.to.instanceId, c.to.port), 0, 0);
  }

  const labels = exposedLabels(a);
  // Topological order (Kahn); what is left over lies on a loop
  const order: string[] = [];
  const indeg = new Map(incoming);
  const queue = [...nodes.keys()].filter((k) => (indeg.get(k) ?? 0) === 0);
  while (queue.length) {
    const k = queue.shift()!;
    order.push(k);
    for (const e of edges.get(k) ?? []) {
      indeg.set(e.to, indeg.get(e.to)! - 1);
      if (indeg.get(e.to) === 0) queue.push(e.to);
    }
  }
  const loops = [...nodes.keys()].filter((k) => !order.includes(k));

  const point = (k: string): TimingPoint => {
    const n = nodes.get(k)!;
    const label = labels.get(k) ?? `${n.instanceId.slice(n.instanceId.lastIndexOf("/") + 1)}.${n.port}`;
    const at = a.instances.get(n.instanceId)?.ports.get(n.port)?.absCells[0];
    return { instanceId: n.instanceId, port: n.port, label, ...(at ? { at } : {}) };
  };
  const startKeys = order.filter((k) => (incoming.get(k) ?? 0) === 0 && (edges.get(k)?.length ?? 0) > 0);
  // Ends: inputs that take the signal in (a probe, a lamp) and outputs the top level exposes; an unconnected output
  // inside (a spare fan-out port) is no end
  const direction = (k: string) => {
    const n = nodes.get(k)!;
    return a.instances.get(n.instanceId)?.ports.get(n.port)?.direction;
  };
  const endKeys = order.filter((k) => (edges.get(k)?.length ?? 0) === 0 && (incoming.get(k) ?? 0) > 0 && (direction(k) === "in" || labels.has(k)));

  // Per start: shortest and longest arrival, the distinct path totals, and the predecessor on the longest path
  const perStart = new Map<string, Map<string, { min: number; max: number; totals: Set<number>; prev?: string }>>();
  for (const s of startKeys) {
    const reach = new Map<string, { min: number; max: number; totals: Set<number>; prev?: string }>([[s, { min: 0, max: 0, totals: new Set([0]) }]]);
    for (const k of order) {
      const here = reach.get(k);
      if (!here) continue;
      for (const e of edges.get(k) ?? []) {
        const next = reach.get(e.to);
        const totals = new Set([...(next?.totals ?? []), ...[...here.totals].map((t) => t + e.max)].slice(0, MAX_DISTINCT));
        const max = here.max + e.max;
        reach.set(e.to, {
          min: Math.min(next?.min ?? Infinity, here.min + e.min),
          max: Math.max(next?.max ?? -Infinity, max),
          totals,
          ...(next && next.max >= max ? (next.prev ? { prev: next.prev } : {}) : { prev: k }),
        });
      }
    }
    perStart.set(s, reach);
  }

  const ends: EndTiming[] = [];
  for (const e of endKeys) {
    const from: PathTiming[] = [];
    let worst: { start: string; max: number } | undefined;
    for (const s of startKeys) {
      const r = perStart.get(s)!.get(e);
      if (!r) continue;
      from.push({ from: point(s), minTicks: r.min, maxTicks: r.max, pathTicks: [...r.totals].sort((x, y) => x - y) });
      if (!worst || r.max > worst.max) worst = { start: s, max: r.max };
    }
    if (!from.length || !worst) continue;
    const critical: string[] = [];
    const reach = perStart.get(worst.start)!;
    for (let k: string | undefined = e; k; k = reach.get(k)?.prev) {
      const id = nodes.get(k)!.instanceId;
      if (critical[0] !== id) critical.unshift(id);
    }
    ends.push({
      end: point(e),
      minTicks: Math.min(...from.map((f) => f.minTicks)),
      maxTicks: worst.max,
      critical,
      from,
    });
  }
  return { starts: startKeys.map(point), ends, loops: loops.map((k) => point(k).label) };
}

/** Names of the top level's ports, by the port that owns their cells */
function exposedLabels(a: ResolvedAssembly): Map<string, string> {
  const out = new Map<string, string>();
  const root = a.instances.get(a.name);
  if (!root) return out;
  const childPath = (parent: string, id: string) => (parent === a.name ? id : `${parent}/${id}`);
  const resolve = (path: string, port: string, depth: number): { instanceId: string; port: string } | undefined => {
    const t = a.instances.get(path)?.template;
    if (!t || depth > 32) return undefined;
    if (t.ports.has(port)) return { instanceId: path, port };
    const exp = t.exposed.get(port);
    return exp ? resolve(childPath(path, exp.child), exp.port, depth + 1) : undefined;
  };
  // A bus of children's signal ports (`c.bus`): its bits, labelled name[k]
  const bits = (path: string, port: string, depth: number): Array<{ instanceId: string; port: string } | undefined> | undefined => {
    const t = a.instances.get(path)?.template;
    if (!t || depth > 32) return undefined;
    const bus = t.buses?.get(port);
    if (bus) return bus.map((b) => resolve(childPath(path, b.child), b.port, depth + 1));
    const exp = t.ports.has(port) ? undefined : t.exposed.get(port);
    return exp ? bits(childPath(path, exp.child), exp.port, depth + 1) : undefined;
  };
  for (const name of root.template.portView.keys()) {
    const r = resolve(a.name, name, 0);
    if (r) out.set(nodeKey(r.instanceId, r.port), name);
    else bits(a.name, name, 0)?.forEach((b, k) => b && out.set(nodeKey(b.instanceId, b.port), `${name}[${k}]`));
  }
  return out;
}

/**
 * Timing findings, when the design declares delays:
 * - `timing` (info): when each end point settles, the fastest change and the slowest path.
 * - `timing-glitch` (warning): a start point reaches an end along paths of different delay; the end may change
 *   more than once (glitch) until the slowest path arrives. Harmless where the output is read after it settles;
 *   accept it there (`c.accept("timing-glitch", cell, reason)`).
 * - `timing-loop` (info): ports on a feedback loop, which the analysis skips.
 */
export function checkTiming(a: ResolvedAssembly): Diagnostic[] {
  if (!hasTiming(a)) return [];
  const t = analyzeTiming(a);
  const out: Diagnostic[] = [];
  // The slowest path names its parts by instance id; wires that add no delay are left out
  const step = (id: string) => {
    const t = a.instances.get(id)?.template;
    return !(t?.typeName === "Wire" && t.params["delayTicks"] === 0);
  };
  for (const e of t.ends) {
    out.push({
      severity: "info",
      code: "timing",
      ...(e.end.at ? { at: e.end.at } : {}),
      instances: [e.end.instanceId],
      message: `${a.name}: ${e.end.label} settles after ${e.maxTicks} game ticks (fastest change ${e.minTicks}); slowest path ${e.critical.filter(step).join(" → ")}.`,
    });
    // One warning per end, naming every start that reaches it along paths of different delay
    const uneven = e.from.filter((f) => f.pathTicks.length > 1);
    if (uneven.length) {
      const list = uneven.map((f) => `${f.from.label} (${f.pathTicks.join(", ")})`).join("; ");
      out.push({
        severity: "warning",
        code: "timing-glitch",
        ...(e.end.at ? { at: e.end.at } : {}),
        instances: [e.end.instanceId, ...uneven.map((f) => f.from.instanceId)],
        message: `${e.end.label}: ${list} reach${uneven.length === 1 ? "es" : ""} it along paths of different delay (game ticks), so it may change more than once before it settles after ${Math.max(...uneven.map((f) => f.maxTicks))} ticks (a glitch). Read it after it settles, or even out the paths with repeaters.`,
      });
    }
  }
  if (t.loops.length) {
    out.push({ severity: "info", code: "timing-loop", message: `Timing analysis skips ports on a feedback loop: ${t.loops.slice(0, 8).join(", ")}${t.loops.length > 8 ? " …" : ""}.` });
  }
  return out;
}
