import type { Diagnostic, RateBasis, ResolvedAssembly } from "@redstack/core";
import type { DynamicBuffer, DynamicFlow, DynamicLink, DynamicPulse } from "./dynamic.js";

export interface DynamicAssemblyOptions {
  /** Assumed capacity for ports without a stores declaration. Default 64 items. */
  readonly bufferCapacity?: number;
  /** Assumed delay per pass and connection. Default one tick. */
  readonly delayTicks?: number;
  /** Keys use the same instanceId.port format as analyzeFlow. */
  readonly initial?: Readonly<Record<string, number>>;
  /** End automatic production before this tick. */
  readonly inputUntilTick?: number;
}

export interface DynamicAssemblyFlow extends DynamicFlow {
  readonly inputs: readonly DynamicPulse[];
  readonly drains: readonly DynamicPulse[];
  readonly bases: ReadonlySet<RateBasis>;
  readonly diagnostics: readonly Diagnostic[];
}

/** Adapt a single-item transport network. Never infer stock from an external supply rate. */
export function dynamicFlowFromAssembly(a: ResolvedAssembly, options: DynamicAssemblyOptions = {}): DynamicAssemblyFlow {
  const buffers = new Map<string, DynamicBuffer>();
  const links: DynamicLink[] = [];
  const inputs: DynamicPulse[] = [];
  const drains: DynamicPulse[] = [];
  const bases = new Set<RateBasis>(["estimate"]);
  const diagnostics: Diagnostic[] = [];
  const external = new Map<string, number>();
  const routed = new Set<string>();
  let item: string | undefined;

  function checkItem(id: string, name: string) {
    item ??= name;
    if (item !== name) throw new Error(`${id}: model one item at a time. Found ${item} and ${name}.`);
  }
  function period(rate: number, id: string) {
    if (rate < 0 || !Number.isFinite(rate)) throw new Error(`${id}: use a finite nonnegative rate.`);
    return 72_000 / rate;
  }
  function checkPort(id: string) {
    if (!buffers.has(id)) throw new Error(`${id}: use a resolved item port for dynamic flow.`);
  }
  function route(from: string, to: string, rate: number) {
    checkPort(from);
    checkPort(to);
    if (routed.has(from)) throw new Error(`${from}: specify the split policy with explicit dynamic links.`);
    routed.add(from);
    if (rate === 0) {
      diagnostics.push({
        severity: "warning", code: "dynamic-closed", instances: [from.slice(0, from.lastIndexOf("."))],
        message: `${from}->${to} has a zero rate. The model omits this link and keeps stock upstream.`,
      });
      return;
    }
    const speed = rate === Infinity ? { batch: buffers.get(from)!.capacity } : { everyTicks: period(rate, from) };
    links.push({ id: `${from}->${to}`, from, to, delayTicks: options.delayTicks ?? 1, ...speed });
  }

  for (const { id, ports } of a.instances.values()) {
    for (const port of ports.values()) {
      if (port.kind !== "items") continue;
      const key = `${id}.${port.name}`;
      if (port.item) checkItem(key, port.item);
      buffers.set(key, { id: key, capacity: options.bufferCapacity ?? 64, initial: options.initial?.[key] });
    }
  }
  if (!buffers.size) throw new Error(`${a.name}: declare item ports for dynamic flow.`);
  for (const key of Object.keys(options.initial ?? {})) checkPort(key);
  for (const { id, template: { rates } } of a.instances.values()) {
    for (const r of rates) {
      bases.add(r.basis);
      switch (r.type) {
        case "produces": {
          const buffer = `${id}.${r.port}`;
          checkPort(buffer);
          checkItem(buffer, r.item);
          const everyTicks = period(r.perHour, buffer);
          if (r.external) {
            if (external.has(buffer)) throw new Error(`${buffer}: declare one external supply rate per port.`);
            external.set(buffer, r.perHour);
            diagnostics.push({
              severity: "info", code: "dynamic-external", instances: [id],
              message: `${buffer} limits transfers. Set initial stock or add input batches to supply items.`,
            });
          } else if (r.perHour > 0) {
            inputs.push({ buffer, amount: 1, everyTicks, untilTick: options.inputUntilTick });
          }
          break;
        }
        case "stores": {
          const key = `${id}.${r.port}`;
          checkPort(key);
          buffers.set(key, { ...buffers.get(key)!, capacity: r.capacityItems, storage: true });
          break;
        }
        case "passes": {
          if (r.pool?.length || r.share !== undefined || r.excessAbove !== undefined || r.afterCrafts) {
            throw new Error(`${id}.${r.from}: model shared taps and overflow with explicit dynamic links.`);
          }
          let rate = r.maxPerHour;
          for (const l of rates) {
            if (l.type === "limit" && l.from === r.from && l.to === r.to) rate = Math.min(rate, l.perHour);
          }
          route(`${id}.${r.from}`, `${id}.${r.to}`, rate);
          break;
        }
        case "consumes": {
          if (!r.port) throw new Error(`${id}: declare a port for dynamic consumption of ${r.item}.`);
          const buffer = `${id}.${r.port}`;
          checkPort(buffer);
          checkItem(buffer, r.item);
          const everyTicks = period(r.perHour, buffer);
          if (r.perHour > 0) drains.push({ buffer, amount: 1, everyTicks });
          break;
        }
        case "limit":
          break;
        case "crafts":
        case "converts":
          throw new Error(`${id}: dynamic flow cannot infer ${r.type}. Model a single transport stage.`);
      }
    }
  }
  for (const { from, to } of a.connections) {
    const src = `${from.instanceId}.${from.port}`;
    const dst = `${to.instanceId}.${to.port}`;
    if (buffers.has(src) || buffers.has(dst)) route(src, dst, external.get(src) ?? Infinity);
  }
  for (const { id, ports } of a.instances.values()) {
    for (const port of ports.values()) {
      const key = `${id}.${port.name}`;
      if (port.kind !== "items" || routed.has(key) || buffers.get(key)?.storage || drains.some(d => d.buffer === key)) continue;
      diagnostics.push({
        severity: "warning", code: "dynamic-dead-end", instances: [id],
        message: `${key} retains items. Add a link, drain or storage declaration.`,
      });
    }
  }
  return { item, buffers: [...buffers.values()], links, inputs, drains, bases, diagnostics };
}
