/**
 * Static flow model (stage 1): computes what flows through an assembly from the
 * components' rate declarations – no simulation, in milliseconds.
 *
 * Covers: item rates per port, bottlenecks, storage fill times, required
 * inputs, lost items (outputs without a receiver).
 * Does not cover: timing, redstone logic, random variation. The tests do.
 */

import type { Diagnostic, RateBasis, RateDecl, ResolvedAssembly } from "@redstack/core";

export * from "./dynamic.js";
export * from "./dynamic-assembly.js";

export type ItemRates = Readonly<Record<string, number>>;

export interface PortFlow {
  readonly instanceId: string;
  readonly port: string;
  readonly items: ItemRates;
  readonly totalPerHour: number;
}

export interface Bottleneck {
  readonly instanceId: string;
  readonly from: string;
  readonly to: string;
  readonly inflowPerHour: number;
  readonly capacityPerHour: number;
  /** > 1 means items back up */
  readonly utilization: number;
}

export interface SinkStatus {
  readonly instanceId: string;
  readonly port: string;
  readonly inflowPerHour: number;
  readonly capacityItems: number;
  readonly hoursToFull: number;
}

export interface FlowAnalysis {
  readonly ports: ReadonlyMap<string, PortFlow>;
  readonly bottlenecks: readonly Bottleneck[];
  readonly sinks: readonly SinkStatus[];
  /** What the assembly needs from outside (e.g. bone meal, fuel) */
  readonly inputsPerHour: ItemRates;
  /** What arrives in storage */
  readonly storedPerHour: ItemRates;
  /** What converters use up (e.g. bone meal turned into kelp) */
  readonly convertedPerHour: ItemRates;
  /** Items that enter the design from outside (supply chests) */
  readonly externalItems: ReadonlySet<string>;
  /** Where the numbers come from – "estimate" means backed by neither game mechanics nor measurement */
  readonly bases: ReadonlySet<RateBasis>;
  /** Every from → to with declared limits: all reasons, the lowest (binding) first */
  readonly limits: readonly LimitReport[];
  readonly diagnostics: readonly Diagnostic[];
}

export interface LimitReport {
  readonly instanceId: string;
  readonly from: string;
  readonly to: string;
  readonly entries: ReadonlyArray<{ readonly perHour: number; readonly reason: string }>;
}

function addRates(a: Record<string, number>, b: ItemRates, k = 1): void {
  for (const [item, r] of Object.entries(b)) a[item] = (a[item] ?? 0) + r * k;
}

function total(r: ItemRates): number {
  return Object.values(r).reduce((s, x) => s + x, 0);
}

const portKey = (instanceId: string, port: string) => `${instanceId}.${port}`;

export function analyzeFlow(a: ResolvedAssembly): FlowAnalysis {
  const diagnostics: Diagnostic[] = [];
  const bases = new Set<RateBasis>();
  const outFlows = new Map<string, ItemRates>();
  const inFlows = new Map<string, ItemRates>();
  const bottlenecks: Bottleneck[] = [];
  const converted: Record<string, number> = {};
  const external = new Set<string>();
  const visiting = new Set<string>();

  // Index connections by target and source port
  const incoming = new Map<string, Array<{ instanceId: string; port: string }>>();
  const outgoingCount = new Map<string, number>();
  for (const c of a.connections) {
    const toK = portKey(c.to.instanceId, c.to.port);
    const list = incoming.get(toK) ?? [];
    list.push(c.from);
    incoming.set(toK, list);
    const fromK = portKey(c.from.instanceId, c.from.port);
    outgoingCount.set(fromK, (outgoingCount.get(fromK) ?? 0) + 1);
  }

  const rates = (id: string) => a.instances.get(id)?.template.rates ?? [];
  function recipe(id: string, r: Extract<RateDecl, { type: "crafts" }>) {
    const supply = new Map<string, number>();
    const need = new Map<string, number>();
    for (const i of r.inputs) {
      supply.set(i.item, (supply.get(i.item) ?? 0) + (inFlow(id, i.from)[i.item] ?? 0));
      need.set(i.item, (need.get(i.item) ?? 0) + i.perCraft);
    }
    const possible = Math.min(...[...need].map(([item, n]) => supply.get(item)! / n)) * (r.share ?? 1);
    return { need, supply, possible, crafts: Math.min(possible, r.maxCraftsPerHour) };
  }
  /** The declared maximum of from → to, lowered by every limit on it; each limited pair is reported once */
  const limits: LimitReport[] = [];
  const effectiveMax = (id: string, from: string, to: string, declared: number, note: string | undefined): number => {
    const own = rates(id).filter((x): x is Extract<RateDecl, { type: "limit" }> => x.type === "limit" && x.from === from && x.to === to);
    if (own.length === 0) return declared;
    const entries = [{ perHour: declared, reason: note ?? "declared maximum" }, ...own.map((l) => ({ perHour: l.perHour, reason: l.reason }))].sort((p, q) => p.perHour - q.perHour);
    if (!limits.some((l) => l.instanceId === id && l.from === from && l.to === to)) limits.push({ instanceId: id, from, to, entries });
    return entries[0]!.perHour;
  };

  function outFlow(id: string, port: string): ItemRates {
    const k = portKey(id, port);
    const cached = outFlows.get(k);
    if (cached) return cached;
    if (visiting.has(k)) {
      diagnostics.push({ severity: "error", code: "flow-cycle", message: `Cycle in the flow at ${k}.`, instances: [id] });
      return {};
    }
    visiting.add(k);
    const acc: Record<string, number> = {};
    for (const r of rates(id)) {
      if (r.type === "produces" && r.port === port) {
        acc[r.item] = (acc[r.item] ?? 0) + r.perHour;
        if (r.external) external.add(r.item);
        bases.add(r.basis);
      }
      if (r.type === "passes" && r.to === port) {
        bases.add(r.basis);
        const inflow = { ...inFlow(id, r.from) };
        for (const source of r.pool ?? []) addRates(inflow, inFlow(id, source));
        if (r.afterCrafts) {
          for (const craft of rates(id)) {
            if (craft.type !== "crafts" || !craft.inputs.some(i => i.from === r.from)) continue;
            const { supply, need, crafts } = recipe(id, craft);
            for (const { item, from } of craft.inputs) {
              if (from !== r.from || !supply.get(item)) continue;
              const share = (inFlow(id, from)[item] ?? 0) / supply.get(item)!;
              inflow[item] = Math.max(0, (inflow[item] ?? 0) - crafts * need.get(item)! * share);
            }
          }
        }
        const available = total(inflow);
        const t = Math.max(0, available - (r.excessAbove ?? 0)) * (r.share ?? 1);
        const max = effectiveMax(id, r.from, r.to, r.maxPerHour, r.note);
        if (t > max) {
          bottlenecks.push({ instanceId: id, from: r.from, to: r.to, inflowPerHour: t, capacityPerHour: max, utilization: t / max });
        }
        if (available > 0) addRates(acc, inflow, Math.min(t, max) / available);
      }
      if (r.type === "converts" && r.to === port) {
        bases.add(r.basis);
        const t = inFlow(id, r.from)[r.input] ?? 0;
        const max = effectiveMax(id, r.from, r.to, r.maxPerHour, r.note);
        if (t > max) {
          bottlenecks.push({ instanceId: id, from: r.from, to: r.to, inflowPerHour: t, capacityPerHour: max, utilization: t / max });
        }
        acc[r.output] = (acc[r.output] ?? 0) + Math.min(t, max) * r.outputPerInput;
        converted[r.input] = (converted[r.input] ?? 0) + Math.min(t, max);
      }
      if (r.type === "converts" && r.to !== port) {
        // Byproducts leave at other ports, at the same pace as the main output
        for (const b of r.byproducts ?? []) {
          if (b.to !== port) continue;
          const t = inFlow(id, r.from)[r.input] ?? 0;
          acc[b.item] = (acc[b.item] ?? 0) + Math.min(t, effectiveMax(id, r.from, r.to, r.maxPerHour, r.note)) * b.perInput;
        }
      }
      if (r.type === "crafts" && r.to === port) {
        bases.add(r.basis);
        // Pool each item over its ports, then the scarcest ingredient sets the pace
        const { need, possible, crafts } = recipe(id, r);
        if (possible > r.maxCraftsPerHour) {
          bottlenecks.push({
            instanceId: id,
            from: r.inputs.map((i) => i.from).join("+"),
            to: r.to,
            inflowPerHour: possible,
            capacityPerHour: r.maxCraftsPerHour,
            utilization: possible / r.maxCraftsPerHour,
          });
        }
        acc[r.output] = (acc[r.output] ?? 0) + crafts * r.outputPerCraft;
        for (const [item, n] of need) converted[item] = (converted[item] ?? 0) + crafts * n;
      }
    }
    visiting.delete(k);
    // Several receivers: split evenly (approximation)
    const n = outgoingCount.get(k) ?? 0;
    const result = n > 1 ? Object.fromEntries(Object.entries(acc).map(([i, r]) => [i, r / n])) : acc;
    outFlows.set(k, result);
    return result;
  }

  function inFlow(id: string, port: string): ItemRates {
    const k = portKey(id, port);
    const cached = inFlows.get(k);
    if (cached) return cached;
    const acc: Record<string, number> = {};
    for (const src of incoming.get(k) ?? []) addRates(acc, outFlow(src.instanceId, src.port));
    inFlows.set(k, acc);
    return acc;
  }

  for (const inst of a.instances.values()) {
    for (const p of inst.ports.values()) {
      if (p.kind !== "items" && p.kind !== "fluid") continue;
      if (p.direction === "out") outFlow(inst.id, p.name);
      else inFlow(inst.id, p.name);
    }
  }

  // Storage, dead ends, lost items
  const sinks: SinkStatus[] = [];
  const stored: Record<string, number> = {};
  const inputs: Record<string, number> = {};
  for (const inst of a.instances.values()) {
    const rs = inst.template.rates;
    for (const r of rs) {
      if (r.type === "consumes") {
        // Used up at a port: like a converter's input, it counts as bought when the supplier is external
        if (!r.port) inputs[r.item] = (inputs[r.item] ?? 0) + r.perHour;
        else converted[r.item] = (converted[r.item] ?? 0) + Math.min(inFlow(inst.id, r.port)[r.item] ?? 0, r.perHour);
        bases.add(r.basis);
      }
      if (r.type === "stores") {
        bases.add(r.basis);
        const inflow = inFlow(inst.id, r.port);
        const t = total(inflow);
        addRates(stored, inflow);
        sinks.push({
          instanceId: inst.id,
          port: r.port,
          inflowPerHour: t,
          capacityItems: r.capacityItems,
          hoursToFull: t > 0 ? r.capacityItems / t : Number.POSITIVE_INFINITY,
        });
      }
    }
    for (const p of inst.ports.values()) {
      if (p.kind !== "items" && p.kind !== "fluid") continue;
      const k = portKey(inst.id, p.name);
      if (p.direction === "in") {
        const t = total(inFlows.get(k) ?? {});
        const handled = rs.some(
          (r) =>
            ((r.type === "passes" || r.type === "converts") && r.from === p.name) ||
            (r.type === "passes" && r.pool?.includes(p.name)) ||
            (r.type === "crafts" && r.inputs.some((i) => i.from === p.name)) ||
            (r.type === "stores" && r.port === p.name) ||
            (r.type === "consumes" && r.port === p.name),
        );
        if (t > 0 && !handled) {
          diagnostics.push({
            severity: "warning",
            code: "flow-dead-end",
            message: `${k} accepts ${t.toFixed(1)} items/h but passes them nowhere (no passes/stores declaration).`,
            instances: [inst.id],
          });
        }
      } else {
        const t = total(outFlows.get(k) ?? {});
        if (t > 0 && !(outgoingCount.get(k) ?? 0)) {
          diagnostics.push({
            severity: "warning",
            code: "flow-spill",
            message: `${k} outputs ${t.toFixed(1)} items/h but nothing receives them. They are lost.`,
            instances: [inst.id],
          });
        }
      }
    }
  }

  const ports = new Map<string, PortFlow>();
  for (const [k, items] of [...outFlows, ...inFlows]) {
    const i = k.lastIndexOf(".");
    ports.set(k, { instanceId: k.slice(0, i), port: k.slice(i + 1), items, totalPerHour: total(items) });
  }

  if (bases.has("estimate")) {
    diagnostics.push({
      severity: "info",
      code: "flow-estimate",
      message: "At least one rate is an estimate. Treat the result as provisional until measured.",
    });
  }

  return { ports, bottlenecks, sinks, inputsPerHour: inputs, storedPerHour: stored, convertedPerHour: converted, externalItems: external, bases, limits, diagnostics };
}

/** Count bought feed only when a converter uses it. A supply chest states a capacity, not a purchase rate. */
export function requiredInputs(flow: FlowAnalysis): Record<string, number> {
  const inputs: Record<string, number> = { ...flow.inputsPerHour };
  for (const [item, rate] of Object.entries(flow.convertedPerHour)) {
    if (flow.externalItems.has(item) && rate > 0) inputs[item] = (inputs[item] ?? 0) + rate;
  }
  return inputs;
}

/** Compact text report, e.g. for the CLI or as context for an AI. */
export function formatFlowReport(f: FlowAnalysis): string {
  const lines: string[] = [];
  const fmt = (n: number) => (Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 1 }) : "∞");
  lines.push("Yield (into storage):");
  for (const [item, r] of Object.entries(f.storedPerHour)) lines.push(`  ${item}: ${fmt(r)}/h`);
  const inputs = requiredInputs(f);
  if (Object.keys(inputs).length) {
    lines.push("Required inputs:");
    for (const [item, r] of Object.entries(inputs)) lines.push(`  ${item}: ${fmt(r)}/h`);
  }
  lines.push(f.bottlenecks.length ? "Bottlenecks:" : "Bottlenecks: none");
  for (const b of f.bottlenecks) {
    lines.push(`  ${b.instanceId} ${b.from}→${b.to}: ${fmt(b.inflowPerHour)}/h in, max ${fmt(b.capacityPerHour)}/h (${fmt(b.utilization * 100)}%)`);
  }
  if (f.limits.length) lines.push("Limits (the lowest binds):");
  for (const l of f.limits) {
    lines.push(`  ${l.instanceId} ${l.from}→${l.to}:`);
    for (const [i, e] of l.entries.entries()) lines.push(`    ${i === 0 ? "binds" : "     "} ${fmt(e.perHour)}/h – ${e.reason}`);
  }
  lines.push("Storage:");
  for (const s of f.sinks) {
    const time = s.hoursToFull < 0.1 ? `${fmt(3600 * s.hoursToFull)} s` : `${fmt(s.hoursToFull)} h`;
    lines.push(`  ${s.instanceId}: ${fmt(s.inflowPerHour)}/h, full after ${time}`);
  }
  return lines.join("\n");
}
