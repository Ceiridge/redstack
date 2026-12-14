import {
  add, DIR_VECTORS, downstream, eq, interfaces, isContainer, key, OPPOSITE, physicalEvidence,
  type Diagnostic, type ResolvedAssembly, type Vec3,
} from "@redstack/core";
import { storagePositions, verify, type Action, type Checks, type Placement, type Scenario } from "./index.js";

type Part = ReturnType<typeof interfaces>[number];
type Endpoint = Part["endpoints"][number];
const sides = ["north", "east", "south", "west"] as const;
const wait = (ticks: number): Action => ({ type: "wait", ticks });
const insert = (at: Vec3, item: string, count: number, stack = 64): Action => ({ type: "insert", at, item, count, stack });
const typed = (e: Endpoint) => "item" in e.spec ? e.spec.item : undefined;
const unique = (cells: Vec3[]) => [...new Map(cells.map(p => [key(p), p])).values()];
const paths = (a: ResolvedAssembly, p: Part) =>
  downstream(a, p.id, p.ports.filter(q => q.kind === "items" && q.direction === "out").map(q => q.name));

export interface StressOptions {
  /** File-safe prefix. */
  readonly name?: string;
  readonly placement?: Placement;
  /** Exact swaps per run. Default: up to 48 within delivery capacity. */
  readonly swaps?: number;
  readonly repeats?: number;
  /** Empty boxes to drop at a shared return inlet. Default: at most 110 within its inventory capacity. */
  readonly boxStock?: number;
}

export interface StressProbe {
  readonly name: string;
  readonly kind: "swaps" | "transport" | "supply" | "intake" | "drain";
  readonly stage: string;
  readonly path: readonly string[];
  readonly at: Vec3;
  readonly item: string;
  readonly box?: string;
  readonly evidence: typeof physicalEvidence[keyof typeof physicalEvidence];
}

export interface StressPlan {
  readonly suite: Record<string, () => Scenario>;
  readonly probes: StressProbe[];
  readonly missing: Diagnostic[];
}

/** Exercise installed mechanisms in situ. Paired injections bypass just one stage at a time.
 * The work happens in preparation; count the final stock, never a rate over the drain interval. */
export function stressTests(a: ResolvedAssembly, options: StressOptions = {}): StressPlan {
  const { name = "stress", placement, repeats = 3, swaps, boxStock } = options;
  if (!/^[\w][\w.-]*$/.test(name) || ![repeats, swaps ?? 1, boxStock ?? 1].every(n => Number.isSafeInteger(n) && n > 0) ||
      repeats > 100 || (boxStock ?? 1) > 1000) throw new Error("Specify a file-safe name, 1–100 repeats and positive whole counts (at most 1,000 spare boxes).");
  const result: StressPlan = { suite: {}, probes: [], missing: [] };
  const parts = interfaces(a);
  const at = (p: Vec3) => a.blocks.get(key(p))?.block;
  const empty = (p: Vec3) => isContainer(at(p)?.id ?? "") && !at(p)?.items?.length;
  const transfer = a.env.hopperTransferTicks;
  const missing = (p: Part, why: string) => result.missing.push({
    severity: "warning", code: "stress-unavailable", instances: [p.id], at: p.blocks[0],
    message: `${p.id}: ${why}`,
  });
  const addProbe = (probe: Omit<StressProbe, "name">, durationTicks: number, actions: () => Action[],
    containers: Vec3[], items: string[], groups: Record<string, Vec3[]>, checks: Checks) => {
    const id = `${name}-${probe.kind}-${1 + result.probes.filter(p => p.kind === probe.kind).length}`;
    result.probes.push({ ...probe, name: id });
    result.suite[id] = () => verify(a, {
      name: id, placement, requires: ["items", "redstone", "block-updates"], durationTicks, repeats,
      sampleEveryTicks: durationTicks, actions: [wait(200), ...actions()], measure: { containers, items, groups },
    }, { clean: true, ...checks });
  };
  const loaders = parts.filter(p => p.mechanisms.includes("loader"));
  const endpoints = parts.flatMap(p => p.endpoints);
  const storage = storagePositions(a);
  const working = (p: Part) => p.endpoints.filter(e => e.spec.role === "probe").flatMap(e => e.cells)
    .filter(c => at(c)?.id.endsWith("shulker_box"));
  const dispensers = (p: Part) => p.endpoints.filter(e => e.spec.role === "buffer").flatMap(e => e.cells)
    .filter(c => at(c)?.id === "minecraft:dispenser");
  for (const p of loaders) {
    const cells = working(p);
    const start = cells[0];
    const intake = p.endpoints.filter(e => e.spec.role === "intake").flatMap(e => e.cells);
    const spare = intake[0];
    if (!start || cells.length !== 1 || !spare || intake.length !== 1 || !empty(start) || !empty(spare) ||
        at(spare)?.id !== "minecraft:hopper" || dispensers(p).length !== 1 || !dispensers(p).every(empty)) {
      missing(p, "Declare one empty working box (probe), spare hopper (intake) and dispenser (buffer).");
      continue;
    }
    const box = at(start)!.id;
    const feeds = sides.flatMap(d => {
      const cell = add(start, DIR_VECTORS[d]);
      return at(cell)?.id === "minecraft:hopper" && at(cell)?.props.facing === OPPOSITE[d] ? [cell] : [];
    });
    const route = paths(a, p);
    const deliveries = parts.filter(t => route.has(t.id)).flatMap(t => t.endpoints)
      .filter(e => e.spec.role === "delivery" && e.spec.packed);
    const output = unique(deliveries.flatMap(e => e.cells));
    let delivery = deliveries[0]?.spec;
    // A standalone bench can terminate in an untyped storage chest. Use a known 64-stack tracer.
    if (!delivery && route.size === 1) {
      const store = parts.find(t => route.has(t.id));
      const cells = storage.filter(c => route.has(a.blocks.get(key(c))?.instanceId ?? ""));
      if (!store?.endpoints.some(e => e.spec.role === "delivery") && cells.length && cells.every(c => /:(chest|trapped_chest|barrel)$/.test(at(c)?.id ?? ""))) {
        output.push(...cells);
        delivery = { role: "delivery", packed: true, slots: 27, item: "minecraft:stone" };
      }
    }
    if (delivery?.role !== "delivery" || deliveries.length > 1 || !output.every(empty)) {
      missing(p, "Connect the loader to one initially empty packed delivery group.");
      continue;
    }
    const products = [delivery.item, ...delivery.shared ?? []];
    const markers = new Set(endpoints.filter(e => e.spec.role === "probe" && e.cells.some(c => eq(c, start))).map(typed));
    const candidates = products.filter(item => products.length === 1 || markers.has(item));
    const item = candidates[0];
    if (!item || candidates.length !== 1 || item === box) {
      missing(p, "Identify the working box with a unique product probe for shared delivery.");
      continue;
    }
    const path = [p.id, ...route];
    const capacity = delivery.slots * output.length;
    const count = swaps ?? Math.min(48, capacity);
    const stack = delivery.stack ?? 64;
    const size = 27 * stack;
    const every = Math.max(60, transfer * 4);
    const drain = Math.max(200, transfer * (route.size + 2) * 4);
    const common = { stage: p.id, path, item, box };
    // Test the same output with the loader bypassed. The injection must precede the chest.
    const next = unique(p.ports.filter(q => q.direction === "out" && q.kind === "items").flatMap(q => [...q.cells]));
    const inlet = next[0];
    if (inlet && next.length === 1 && at(inlet)?.id === "minecraft:hopper" && empty(inlet)) {
      const burst = Math.min(5, capacity);
      addProbe({ ...common, at: inlet, kind: "transport", evidence: physicalEvidence.lift }, Math.max(400, drain),
        () => [insert(inlet, box, burst, 1)], output, [box], { entry: [inlet] },
        { end: { [box]: burst, [`${box}@entry`]: 0 } });
    } else if (inlet && next.length === 1 && (!at(inlet) || at(inlet)?.id === "minecraft:water")) {
      const burst = Math.min(5, capacity);
      addProbe({ ...common, at: inlet, kind: "transport", evidence: physicalEvidence.lift }, Math.max(600, drain),
        () => Array.from({ length: burst }, () => ({ type: "drop", at: inlet, item: box, count: 1 })),
        output, [box], {}, { end: { [box]: burst } });
    }
    if (!feeds.length || !feeds.every(empty)) {
      missing(p, "Aim an empty filling hopper into the working box for a real final arrival.");
      continue;
    }
    if (count > capacity || count * every + drain >= 6000) {
      missing(p, `Reduce swaps to fit ${capacity} delivery slots and finish before loose items despawn.`);
      continue;
    }
    addProbe({ ...common, at: start, kind: "swaps", evidence: physicalEvidence.corner }, drain, () => [
      ...Array.from({ length: count }, (_, i) => [
        insert(spare, box, 1, 1), insert(start, item, size - 1, stack),
        insert(feeds[i % feeds.length]!, item, 1, stack), wait(every),
      ]).flat(),
      // Zero contents cannot distinguish a fresh box from a piston head. Prove it accepts another item.
      insert(feeds[count % feeds.length]!, item, 1, stack),
    ], output, [box, item], { working: [start], dispenser: dispensers(p), feed: feeds },
      { end: { [box]: count, [item]: count * size, [`${item}@working`]: 1, [`${box}@dispenser`]: 0, [`${item}@feed`]: 0 },
        extra: [{ type: "full-boxes", item, box, itemsPerBox: size }] });
  }

  for (const p of parts) {
    const inputs = p.endpoints.filter(e => e.spec.role === "intake" && typed(e));
    if (!inputs.length) continue;
    for (const input of inputs) {
      const item = typed(input)!;
      const source = input.cells[0]!;
      if (item.endsWith("shulker_box")) {
        // Only a splitter with its own connected loaders is a return inlet. Upstream drop markers
        // and parent aliases can point at exactly the same cell.
        const targets = loaders.filter(t => a.connections.some(c => c.from.instanceId === p.id && c.to.instanceId === t.id));
        if (!targets.length || input.cells.length !== 1 || isContainer(at(source)?.id ?? "")) continue;
        const bins = targets.flatMap(dispensers);
        const stock = unique([...p.blocks.filter(c => isContainer(at(c)?.id ?? "")), ...bins,
          ...targets.flatMap(t => t.endpoints.filter(e => e.spec.role === "intake").flatMap(e => e.cells))]);
        const capacity = stock.reduce((n, c) => n + (at(c)?.id === "minecraft:hopper" ? 5 : at(c)?.id === "minecraft:dispenser" ? 9 :
          /:(chest|trapped_chest|barrel)$/.test(at(c)?.id ?? "") ? 27 : 0), 0);
        const count = boxStock ?? Math.min(110, capacity);
        if (targets.some(t => dispensers(t).length !== 1 || at(working(t)[0] ?? source)?.id !== item) ||
            !stock.every(empty) || count > capacity || count < bins.length * 9) {
          missing(p, "Check the empty return inventories and stock for nine boxes per dispenser.");
          continue;
        }
        // A self-filling 64-stack whitelist with a free pickup above it can exercise its
        // lock before boxes arrive. A command-only fill did not update the reader on Fabric.
        const prime: Action[] = [];
        const groups: Record<string, Vec3[]> = { dispensers: bins };
        const end: Record<string, number> = { [item]: count, [`${item}@dispensers`]: bins.length * 9 };
        const items = new Set([item]);
        for (const filter of parts.filter(t => t.mechanisms.includes("filter"))) {
          const route = paths(a, filter);
          if (!targets.some(t => route.has(t.id)) ||
              !filter.blocks.some(c => at(c)?.id === "minecraft:comparator" && at(c)?.props.mode === "subtract") ||
              !filter.blocks.some(c => at(c)?.id === "minecraft:cake" && Number(at(c)?.props.bites ?? 0) === 0)) continue;
          for (const e of filter.endpoints) {
            const product = typed(e);
            if (e.spec.role !== "buffer" || !product || !endpoints.some(({ spec }) => spec.role === "delivery" && spec.packed &&
                (spec.stack ?? 64) === 64 && [spec.item, ...spec.shared ?? []].includes(product))) continue;
            for (const cell of e.cells) {
              const above = add(cell, DIR_VECTORS.up);
              if (!empty(cell) || at(cell)?.id !== "minecraft:hopper" || at(above) || at(add(cell, DIR_VECTORS.down))?.id !== "minecraft:hopper") continue;
              const group = `filter${Object.keys(groups).length}`;
              groups[group] = [cell];
              items.add(product);
              end[`${product}@${group}`] = 319;
              prime.push(insert(cell, product, 318), { type: "drop", item: product, at: above, count: 1 });
            }
          }
        }
        addProbe({ stage: p.id, at: source, path: [p.id, ...targets.map(t => t.id)], item, kind: "supply", evidence: physicalEvidence.routes },
          Math.max(3000, (count + stock.length) * transfer * 2),
          () => [...prime, wait(100), ...Array.from({ length: count }, (): Action => ({ type: "drop", at: source, item, count: 1 }))],
          stock, [...items], groups, { end });
        continue;
      }
      if (!p.mechanisms.includes("water") || !p.endpoints.some(e => e.spec.role === "bulk" && typed(e) === item)) continue;
      const route = paths(a, p);
      const receivers = parts.filter(t => route.has(t.id));
      const taps = unique(p.endpoints.filter(e => e.spec.role === "buffer" && typed(e) === item).flatMap(e => e.cells));
      const destinations = receivers.flatMap(t => t.endpoints.filter(e => e.spec.role === "buffer" && typed(e) === item));
      const receiver = destinations[0]?.cells;
      if (input.cells.length !== 1 || !taps.length || destinations.length !== 1 || !receiver?.length ||
          ![...taps, ...receiver].every(empty) || !taps.every(c => at(c)?.id === "minecraft:hopper")) {
        missing(p, "Declare one bulk inlet, empty tap hoppers and one connected, typed feeder buffer.");
        continue;
      }
      const total = 4 * taps.length;
      const duration = Math.max(1500, (total + taps.length) * transfer * 2);
      const owner = a.blocks.get(key(receiver[0]!))!.instanceId;
      const after = downstream(a, owner, [...a.instances.get(owner)!.ports.keys()]);
      const path = [p.id, ...[...route].filter(id => !after.has(id))];
      const common = { path, stage: p.id, at: source, item, evidence: physicalEvidence.routes };
      addProbe({ ...common, kind: "intake" }, duration, () => [{ type: "drop", at: source, item, count: 64 }],
        [...receiver], [item], { taps }, { end: { [item]: 64, [`${item}@taps`]: 0 } });
      addProbe({ ...common, at: taps[0]!, kind: "drain" }, duration, () => taps.map(c => insert(c, item, 4)),
        [...receiver], [item], { taps }, { end: { [item]: total, [`${item}@taps`]: 0 } });
    }
  }
  return result;
}
