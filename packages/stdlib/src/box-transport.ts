import {
  B, DIR_VECTORS, M, type ComponentBuilder, type HorizontalDir, type Vec3, add, component, eq,
  hopperItemsPerHour, mirrored, normalizeRotation, rotateVec, steps, sub,
} from "@redstack/core";
import { mechanicsFor } from "@redstack/mechanics";
import { type FixedPort, type SupplyLane, atPorts } from "./infrastructure.js";
import { BubbleLift, FlatStream } from "./item-transport.js";
import { Chest, DoubleChest, SupplyChest } from "./logistics.js";
import { planPacking } from "./packing.js";
import { FastShulkerLoader } from "./shulker.js";

const box = "minecraft:shulker_box";

/** Cap the end of an incoming stream and catch its contents below the last water cell. */
export const StreamCatch = component(
  { name: "StreamCatch", status: "draft", params: { item: "minecraft:cobblestone" } },
  (c, { item }) => {
    for (const p of [[-1, 0, 0], [1, 0, 0], [0, 0, 1]] as const) c.block(M.wall).at(p);
    c.group("blockEntries", c.block(B.hopper().outputTo("down")).at([0, -1, 0]));
    c.input("in", [0, 0, 0], { item });
    c.output("out", [0, -2, 0], { item });
    c.contract({ startup: "Connect the outlet before starting the stream.", full: "spill",
      endpoints: { blockEntries: { role: "buffer", item } } });
    c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic", "One catching hopper.");
  },
);

export interface BoxLift {
  /** X/Z of the lift column, in line with the loader. */
  column: readonly [number, number];
  chest: Vec3;
  /** Leave a clear cell above a recessed chest and approach it from the side. */
  recessed?: boolean;
  /** Walls to build where adjoining machinery does not already enclose the empty-box shaft. */
  walls?: readonly HorizontalDir[];
  fall?: 1 | 2;
}

function boxShaft(f: ComponentBuilder, supply: FixedPort, top: number, walls: readonly HorizontalDir[] = ["east", "west", "south", "north"]) {
  const [x, y, z] = supply.at;
  if (!Number.isSafeInteger(top) || top < y + 3) throw new Error("Raise the empty-box inlet above the catch hopper.");
  f.group("shaftHopper", f.block(B.hopper().outputTo("down")).above(supply.at, 2));
  for (let h = y + 3; h <= top; h++) {
    const p: Vec3 = [x, h, z];
    f.keepClear(p);
    for (const dir of walls) f.block(M.window).at(add(p, DIR_VECTORS[dir]));
  }
  const hole: Vec3 = [x, top, z];
  f.group("shaftTop", hole);
  return hole;
}

/** The column fixes the stream direction. The chest fixes the top run's handedness and height. */
function liftBoxes(f: ComponentBuilder, from: FixedPort, lift: BoxLift, item: string, capacity: number) {
  const { column: [x, z], chest, recessed } = lift;
  const [dx, , dz] = sub([x, 0, z], from.at);
  const length = Math.abs(dx) + Math.abs(dz) - 1; // the lift owns the entry joint
  if ((dx && dz) || length < 1) throw new Error("Place the lift at least two cells from the loader on the same axis.");
  const turn = dx > 0 ? 3 : dx < 0 ? 1 : dz < 0 ? 2 : 0;
  const streamY = from.at[1] - ((lift.fall ?? 2) - 1);
  const base: Vec3 = [x, streamY - 1, z];
  const [side, , along] = rotateVec(sub(chest, base), normalizeRotation(-turn));
  if (Math.abs(side) !== 2 || (recessed ? !along : along !== 0)) throw new Error("Put the chest two cells beside the lift, offset along the stream only for recessed access.");
  const stream = f.add(FlatStream, { length, item: box, contents: capacity }).rotated(turn).attach("in", from, (lift.fall ?? 2) - 1);
  const column = atPorts(f.add(side < 0 ? mirrored(BubbleLift) : BubbleLift, {
    item: box, contents: capacity, entry: "joint", height: chest[1] + (recessed ? 1 : 2) - base[1],
    into: !recessed ? "down" : along < 0 ? "north" : "south",
  }), base, turn);
  f.connect(stream.port("out"), column.port("in"));
  column.instance.group("boxLiftExit", "out");
  f.group("liftHopper", column.hoppers());
  const delivery = f.add(Chest, { stackSize: capacity, item }).at(chest).group("delivered", "in");
  const out = column.port("out");
  if (eq(out.at, chest)) f.connect(out, delivery.port("in"));
  else f.route(out, delivery.port("in"));
  if (recessed) f.keepClear(add(chest, steps("up")));
}

export interface PackingLine {
  at: Vec3;
  item: string;
  hours: number;
  /** Independent outlets, in priority order. A loose stream needs an end cap before routing. */
  feeds: readonly { from: FixedPort; perHour: number; stream?: boolean }[];
  mirror?: boolean;
  /** Local chests, a shared stream with external empty-box distribution, or a lift and return shaft. */
  delivery: "local" | "stream" | BoxLift;
  minimumSlots?: number;
}

/** One two-feed loader. Use one line per independent module, including its partial box at service time. */
export function packingLine(f: ComponentBuilder, opts: PackingLine) {
  const { item, at, delivery, feeds, hours, minimumSlots = 1 } = opts;
  const perHour = feeds.reduce((sum, feed) => sum + feed.perHour, 0);
  const limit = hopperItemsPerHour(f.env);
  if (!feeds.length || feeds.some(feed => !(feed.perHour > 0 && feed.perHour <= limit)) || perHour > 2 * limit) {
    throw new Error(`${item}: use positive feeds up to ${limit}/h each and ${2 * limit}/h per loader.`);
  }
  const stackSize = mechanicsFor(f.env.minecraft).itemFacts(item).maxStackSize;
  if (item.endsWith("shulker_box")) throw new Error("A shulker box cannot contain another shulker box.");
  if (delivery === "stream" && stackSize !== 64) throw new Error("External box consumption assumes 64 items per stack. Use a reusable box return.");
  const { boxes, boxesPerHour, capacity } = planPacking(f.env, [{ name: item, item, perHour, stackSize }], hours).lanes[0]!;
  const plan = { item, boxes, boxesPerHour, capacity };
  const slots = Math.max(plan.boxes, minimumSlots);
  const lifted = typeof delivery === "object";
  if (!Number.isSafeInteger(minimumSlots) || minimumSlots < 1 || (delivery !== "stream" && slots > (lifted ? 27 : 54))) {
    throw new Error(`${item}: need ${slots} box slots. Shorten the service interval or use a shared stream.`);
  }
  const loader = atPorts(f.add(opts.mirror ? mirrored(FastShulkerLoader) : FastShulkerLoader, {
    drop: delivery !== "local", boxesReused: delivery !== "stream", fallTo: lifted ? delivery.fall ?? 2 : 2,
  }), at);
  loader.instance.group("boxExit", "out").group("loaderBoxHoppers", "boxes");
  f.group("loaderHoppers", loader.hoppers());
  // Prefer the nearest free hopper. An aligned feed needs no routed blocks.
  const inputs = ["inSouth", "inWest"].map(name => ({ port: loader.port(name), load: 0, sources: [] as FixedPort[] }));
  // The router reserves paths in order. Keep the priority of the first feed on each input.
  const assigned = new Set<typeof inputs[number]>();
  for (const feed of feeds) {
    let source = feed.from;
    if (feed.stream) {
      const caught = atPorts(f.add(StreamCatch, { item }), source.at);
      f.connect(source, caught.port("in"));
      source = caught.port("out");
    }
    const distance = (p: FixedPort) => sub(p.at, source.at).reduce((sum, n) => sum + Math.abs(n), 0);
    const input = inputs.filter(i => i.load + feed.perHour <= limit && !i.sources.some(s => eq(s.at, i.port.at)))
      .sort((a, b) => a.load - b.load || distance(a.port) - distance(b.port))[0];
    if (!input) throw new Error(`${item}: no filling hopper has room for ${feed.perHour}/h. Split the feed or add a loader.`);
    input.load += feed.perHour;
    input.sources.push(source);
    assigned.add(input);
  }
  for (const { port, sources } of assigned) {
    if (sources.length > 1) f.collect(sources, port);
    else if (eq(sources[0]!.at, port.at)) f.connect(sources[0]!, port);
    else f.route(sources[0]!, port);
  }
  const supply = loader.port("boxes");
  const out = loader.port("out");
  if (lifted) liftBoxes(f, out, delivery, item, plan.capacity);
  if (delivery !== "stream") {
    const double = slots > 27;
    f.add(SupplyChest, { item: box, perHour: 0, double }).attach("out", supply).group("boxChests", "supplyBins");
    if (!lifted) f.add(double ? DoubleChest : Chest, { stackSize: plan.capacity, item }).attach("in", out).group("delivered", "in");
  }
  const hole = lifted ? boxShaft(f, supply, delivery.chest[1] + Number(!!delivery.recessed), delivery.walls) : undefined;
  return { supply, out, hole, plan, shared: delivery === "stream" };
}

/** Each tap and the hopper below it hold one reserve of five boxes apiece. */
export function emptyBoxLane(lines: readonly ReturnType<typeof packingLine>[], entry: SupplyLane["entry"]): SupplyLane {
  if (!lines.length || lines.some(l => !l.shared)) throw new Error("Use stream delivery for every loader on the box lane.");
  return { item: box, entry, targets: lines.map(l => l.supply), tapGroup: "emptyBoxTaps",
    // Keep the overflow away from the last loader's dust.
    extraLength: 2, perHour: lines.reduce((sum, line) => sum + Math.ceil(line.plan.boxesPerHour), 0) };
}

/** Collect a row of falling full boxes westward, reserving room for future identical lines if requested. */
export function boxStream(f: ComponentBuilder, lines: readonly ReturnType<typeof packingLine>[], opts: {
  endX: number; minimumSlots?: number; group?: string;
}) {
  if (!lines.length) throw new Error("Provide at least one packing line.");
  const { plan: { item, capacity }, out: { at: [, y, z] } } = lines[0]!;
  const xs = lines.map(l => l.out.at[0]);
  if (lines.some(l => !l.shared || l.plan.item !== item || l.out.at[1] !== y || l.out.at[2] !== z)
    || new Set(xs).size !== xs.length || Math.min(...xs) <= opts.endX) throw new Error("Align same-product loaders east of the collector.");
  const start = Math.max(...xs) + 1;
  const length = start - opts.endX + 1;
  const open = xs.map(x => start - x);
  // A falling box stops on dry ice. Keep every drop and the last drain on water.
  const pitch = [8, 7, 6, 5, 4, 3].find(p => [...open, length - 1].every(i => (i + 1) % p));
  if (!pitch) throw new Error("Move a loader or the collector to clear the dry joints.");
  const slots = Math.max(opts.minimumSlots ?? 1, lines.reduce((sum, l) => sum + l.plan.boxes, 0));
  const taps: number[] = [];
  for (let i = length - 1; i > Math.max(...open) && taps.length * 54 < slots; i--) if ((i + 1) % pitch) taps.push(i);
  if (!Number.isSafeInteger(slots) || taps.length * 54 < slots) throw new Error(`Extend the collector west to fit ${slots} boxes.`);
  const full = atPorts(f.add(FlatStream, { length, pitch, roof: false, end: true, taps, open, contents: capacity }), [start, y - 1, z], 1);
  for (const line of lines) f.connect(line.out, full.port("drop"));
  const ports = taps.map((_, i) => full.port(`tap${i}`));
  const boxes = ports.flatMap(({ at }) => {
    const other = add(at, steps("back"));
    f.block(B.chest().with({ facing: "east", type: "left" })).at(at);
    f.block(B.chest().with({ facing: "east", type: "right" })).at(other);
    f.label([at, other], item);
    return [at, other];
  });
  f.receive(opts.group ?? "delivered", boxes, ports, boxes.length * 27 * capacity);
  return boxes;
}
