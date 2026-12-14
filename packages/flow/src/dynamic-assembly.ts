import { interfaces, key, type Diagnostic, type RateBasis, type ResolvedAssembly } from "@redstack/core";
import type { DynamicBuffer, DynamicFlow, DynamicLink, DynamicPulse, DynamicRecipe, RecipeAmount } from "./dynamic.js";

export interface DynamicAssemblyOptions {
  /** Assumed capacity for ports without a stores declaration. Default 64 items. */
  readonly bufferCapacity?: number;
  /** Assumed delay per pass, recipe and connection. Default one tick. */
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

/** Adapt installed ports, recipes and inventories. Rates alone never create external stock. */
export function dynamicFlowFromAssembly(a: ResolvedAssembly, options: DynamicAssemblyOptions = {}):
  DynamicAssemblyFlow & { readonly recipes: readonly DynamicRecipe[] } {
  const buffers = new Map<string, DynamicBuffer>();
  const links: DynamicLink[] = [];
  const recipes: DynamicRecipe[] = [];
  const inputs: DynamicPulse[] = [];
  const drains: DynamicPulse[] = [];
  const bases = new Set<RateBasis>(["estimate"]);
  const diagnostics: Diagnostic[] = [];
  const external = new Map<string, number>();
  const routed = new Set<string>();
  const products = new Set<string>();
  const defaults = new Map<string, Set<string>>();

  function product(id: string, name: string) {
    checkPort(id);
    products.add(name);
    const items = defaults.get(id) ?? new Set<string>();
    items.add(name);
    defaults.set(id, items);
  }
  function period(rate: number, id: string) {
    if (rate < 0 || !Number.isFinite(rate)) throw new Error(`${id}: use a finite nonnegative rate.`);
    return 72_000 / rate;
  }
  function checkPort(id: string) {
    if (!buffers.has(id)) throw new Error(`${id}: use a resolved item port for dynamic flow.`);
  }
  function closed(id: string, instance: string) {
    diagnostics.push({
      severity: "warning", code: "dynamic-closed", instances: [instance],
      message: `${id} has a zero rate. The model omits this step and keeps stock upstream.`,
    });
  }
  function route(from: string, to: string, rate: number, policy: Pick<DynamicLink, "keep" | "tap"> = {}) {
    checkPort(from);
    checkPort(to);
    if (routed.has(from) && !policy.tap && policy.keep === undefined) {
      throw new Error(`${from}: specify the split policy with explicit dynamic links.`);
    }
    routed.add(from);
    if (rate === 0) {
      closed(`${from}->${to}`, from.slice(0, from.lastIndexOf(".")));
      return;
    }
    const speed = rate === Infinity ? { batch: buffers.get(from)!.capacity } : { everyTicks: period(rate, from) };
    links.push({ id: `${from}->${to}`, from, to, delayTicks: options.delayTicks ?? 1, ...policy, ...speed });
  }

  for (const { id, ports } of a.instances.values()) {
    for (const port of ports.values()) {
      if (port.kind !== "items") continue;
      const key = `${id}.${port.name}`;
      buffers.set(key, { id: key, capacity: options.bufferCapacity ?? 64, initial: options.initial?.[key] });
      if (port.item) product(key, port.item);
    }
  }
  if (!buffers.size) throw new Error(`${a.name}: declare item ports for dynamic flow.`);
  for (const key of Object.keys(options.initial ?? {})) checkPort(key);
  for (const { id, template: { rates } } of a.instances.values()) {
    function limited(from: string, to: string, max: number) {
      for (const l of rates) {
        if (l.type === "limit" && l.from === from && l.to === to) max = Math.min(max, l.perHour);
      }
      return max;
    }
    function amount(port: string, item: string, amount: number): RecipeAmount {
      const buffer = `${id}.${port}`;
      product(buffer, item);
      return { buffer, item, amount };
    }
    const ingredients = new Set<string>();
    const splits = new Set<string>();
    for (const r of rates) {
      bases.add(r.basis);
      switch (r.type) {
        case "produces": {
          const buffer = `${id}.${r.port}`;
          product(buffer, r.item);
          const everyTicks = period(r.perHour, buffer);
          if (r.external) {
            if (external.has(buffer)) throw new Error(`${buffer}: declare one external supply rate per port.`);
            external.set(buffer, r.perHour);
          } else if (r.perHour > 0) {
            inputs.push({ buffer, item: r.item, amount: 1, everyTicks, untilTick: options.inputUntilTick });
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
          const from = `${id}.${r.from}`;
          if (r.share !== undefined || r.excessAbove !== undefined) {
            if (splits.has(from)) break;
            splits.add(from);
            const taps = rates.filter(t => t.type === "passes" && t.from === r.from && t.share !== undefined);
            const count = taps.length;
            let source = from;
            if (r.pool?.length) {
              // One queue in front of the taps so each tap's rate applies once
              // across all inlets, including drops from above the stream.
              source = `${from}:pool`;
              if (buffers.has(source)) throw new Error(`${source}: rename the port to leave room for the tap pool.`);
              buffers.set(source, { id: source, capacity: options.bufferCapacity ?? 64 });
              for (const port of [r.from, ...r.pool]) route(`${id}.${port}`, source, Infinity);
            }
            for (const [index, t] of taps.entries()) {
              if (t.type !== "passes" || t.share !== 1 / count) throw new Error(`${from}: use equal splitFlow taps.`);
              route(source, `${id}.${t.to}`, limited(t.from, t.to, t.maxPerHour), { tap: { index, count } });
            }
            for (const t of rates) if (t.type === "passes" && t.from === r.from && t.excessAbove !== undefined) {
              route(source, `${id}.${t.to}`, t.maxPerHour, { keep: count });
              diagnostics.push({ severity: "info", code: "dynamic-overflow", instances: [id],
                message: `${source} keeps one waiting item per tap before sending excess to ${id}.${t.to}.` });
            }
            break;
          }
          let keep: number | undefined;
          if (r.afterCrafts) {
            // A steady-state remainder has no event time. Retain one batch per recipe.
            keep = 0;
            for (const c of rates) if (c.type === "crafts") {
              for (const input of c.inputs) if (input.from === r.from) keep += Math.ceil(input.perCraft);
            }
            diagnostics.push({ severity: "info", code: "dynamic-overflow", instances: [id],
              message: `${id}.${r.from} retains up to ${keep} items for crafting before overflow.` });
          }
          route(from, `${id}.${r.to}`, limited(r.from, r.to, r.maxPerHour), { keep });
          break;
        }
        case "consumes": {
          if (!r.port) throw new Error(`${id}: declare a port for dynamic consumption of ${r.item}.`);
          const buffer = `${id}.${r.port}`;
          product(buffer, r.item);
          const everyTicks = period(r.perHour, buffer);
          if (r.perHour > 0) {
            drains.push({ buffer, item: r.item, amount: 1, everyTicks });
            diagnostics.push({ severity: "info", code: "dynamic-independent-drain", instances: [id],
              message: `${buffer} drains ${r.item} on a timer. Use a recipe input to make production depend on it.` });
          }
          break;
        }
        case "limit":
          break;
        case "crafts":
        case "converts": {
          const inputs = r.type === "crafts" ? r.inputs.map(i => amount(i.from, i.item, i.perCraft))
            : [amount(r.from, r.input, 1)];
          const outputs = r.type === "crafts" ? [amount(r.to, r.output, r.outputPerCraft)]
            : [amount(r.to, r.output, r.outputPerInput), ...(r.byproducts ?? []).map(b => amount(b.to, b.item, b.perInput))];
          const rate = r.type === "crafts" ? r.maxCraftsPerHour : limited(r.from, r.to, r.maxPerHour);
          for (const i of inputs) ingredients.add(i.buffer);
          const name = `${inputs.map(i => i.buffer).join("+")}->${id}.${r.to}`;
          if (rate === 0) closed(name, id);
          else recipes.push({ id: name, inputs, outputs, everyTicks: period(rate, name),
            delayTicks: options.delayTicks ?? 1, share: r.type === "crafts" ? r.share : undefined });
          break;
        }
      }
    }
    for (const buffer of ingredients) routed.add(buffer);
  }
  // Match physical inventories only within their owning instance. A supply
  // chest's output targets the receiver below it, not the chest cells.
  for (const { id, endpoints, rates } of interfaces(a)) {
    for (const { name, cells, spec } of endpoints) {
      if (!("slots" in spec)) continue;
      const delivery = spec.role === "delivery";
      const slot = (spec.stack ?? 64) * (delivery && spec.packed ? 27 : 1);
      const capacity = cells.length * spec.slots * slot;
      const positions = new Set(cells.map(key));
      const ports = [...a.instances.get(id)!.ports.values()].filter(p => p.kind === "items" && p.direction === "in"
        && (p.name === name || p.absCells.some(pos => positions.has(key(pos)))));
      let port = ports.length === 1 ? ports[0]!.name : undefined;
      if (!delivery && !port) {
        const sources = rates.flatMap(r => r.type === "produces" && r.external && r.item === spec.item ? [r.port] : []);
        const bins = endpoints.filter(e => "slots" in e.spec && e.spec.role !== "delivery" && e.spec.item === spec.item);
        if (sources.length === 1 && bins.length === 1) port = sources[0];
      }
      if (!port) {
        diagnostics.push({ severity: "warning", code: "dynamic-unmapped-inventory", instances: [id],
          message: `${id}.${name} has no unique item port. Set its inventory capacity and stock explicitly.` });
        continue;
      }
      const buffer = `${id}.${port}`;
      const b = buffers.get(buffer)!;
      product(buffer, spec.item);
      if (delivery) {
        const limit = b.storage ? Math.min(b.capacity, capacity) : capacity;
        buffers.set(buffer, { ...b, storage: true, capacity: limit, itemsPerSlot: limit % slot ? undefined : slot });
        for (const item of spec.shared ?? []) product(buffer, item);
      } else {
        const contents = cells.flatMap(cell => a.blocks.get(key(cell))?.block.items ?? []);
        if (contents.some(i => i.id !== spec.item)) throw new Error(`${id}.${name}: expected only ${spec.item} in supply stock.`);
        buffers.set(buffer, { ...b, capacity, initial: b.initial ?? contents.reduce((sum, i) => sum + i.count, 0) });
      }
    }
  }
  for (const buffer of external.keys()) {
    const b = buffers.get(buffer)!;
    diagnostics.push({ severity: "info", code: "dynamic-external", instances: [buffer.slice(0, buffer.lastIndexOf("."))],
      message: `${buffer} starts with ${b.initial ?? 0}/${b.capacity}. Add input batches to refill it.` });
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
  const item = products.size === 1 ? [...products][0] : undefined;
  const installed = [...buffers.values()].map(b => {
    const names = defaults.get(b.id);
    const single = names?.size === 1 ? [...names][0] : item;
    if (b.initial && products.size && !single) throw new Error(`${b.id}: use item-labelled input pulses for mixed or unknown stock.`);
    return { ...b, item: single };
  });
  return { item, buffers: installed, links, recipes, inputs, drains, bases, diagnostics };
}
