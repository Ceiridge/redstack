import { B, M, type ComponentBuilder, type Environment, type Instance, type PortRef, type Vec3, component, hopperItemsPerHour, mirrored } from "@redstack/core";
import { BulkIntake } from "./bulk-stock.js";
import { DropperElevator } from "./dropper-elevator.js";
import { DoubleChest, SupplyChest } from "./logistics.js";
import { FastShulkerLoader, ShulkerLoader } from "./shulker.js";

const box = "minecraft:shulker_box";
const capacity = 27 * 64;

export interface Product {
  name: string;
  item: string;
  perHour: number;
  stackSize?: number;
}

/** Size each product separately. A slow input cannot borrow capacity from a different product. */
export function planPacking(env: Environment, products: readonly Product[], hours: number) {
  if (!products.length || !Number.isFinite(hours) || hours <= 0 || new Set(products.map(p => p.name)).size !== products.length) {
    throw new Error("Specify distinct products and positive service hours.");
  }
  const lanes = products.map(p => {
    const size = p.stackSize ?? 64;
    if (![1, 16, 64].includes(size) || !(p.perHour > 0) || !Number.isFinite(p.perHour)) throw new Error(`Check the stack size and rate for ${p.item}.`);
    const feeds = Math.ceil(p.perHour / hopperItemsPerHour(env));
    const boxesPerHour = p.perHour / (27 * size);
    const loaders = Array.from({ length: Math.ceil(feeds / 2) }, (_, i) => feeds - 2 * i > 1 ? "fast" as const : "single" as const);
    // Each loader keeps its own partial box at the shift boundary.
    const rates = loaders.map((_, i) => Math.min(p.perHour - 2 * i * hopperItemsPerHour(env), 2 * hopperItemsPerHour(env)) / (27 * size));
    const boxes = rates.reduce((n, rate) => n + Math.ceil(hours * rate), 0);
    return { ...p, capacity: 27 * size, boxesPerHour, boxes, feeds, loaders, rates };
  });
  const boxes = lanes.reduce((n, lane) => n + lane.boxes, 0);
  return { lanes, boxes, doubleChests: Math.ceil(boxes / 54) };
}

/** Place the selected loaders. The caller supplies one independent input port per hopper lane. */
export function loadProduct(f: ComponentBuilder, product: Product, feeds: readonly PortRef[], positions: readonly Vec3[], hours: number) {
  const lane = planPacking(f.env, [product], hours).lanes[0]!;
  if (feeds.length !== lane.feeds || positions.length !== lane.loaders.length) {
    throw new Error(`${product.name}: provide ${lane.feeds} feed ports and ${lane.loaders.length} loader positions.`);
  }
  return lane.loaders.map((kind, i) => {
    const loader = (kind === "fast" ? f.add(FastShulkerLoader, { boxesReused: true }) : f.add(ShulkerLoader, { boxesReused: true })).at(positions[i]!);
    f.route(feeds[2 * i]!, loader.port(kind === "fast" ? "inWest" : "in"));
    if (kind === "fast") f.route(feeds[2 * i + 1]!, loader.port("inSouth"));
    const perHour = lane.rates[i]!;
    if (perHour * hours > 54) throw new Error(`${product.name}: choose a shorter service interval or add storage.`);
    const supply = f.add(SupplyChest, { item: box, perHour, double: perHour * hours > 27 }).attach("out", loader.port("boxes"));
    const delivery = f.add(DoubleChest, { stackSize: lane.capacity, item: product.item }).attach("in", loader.port("out"));
    delivery.group(`${product.name}Delivery`, "in");
    return { loader, supply, delivery };
  });
}

/** Finish an assembly that already exposes its loaders' supply and packed output ports. */
export function pack(f: ComponentBuilder, core: Instance, products: readonly Product[], options: {
  hours: number; layout: "separate" | "carving-console"; internal?: boolean;
}) {
  const plan = planPacking(f.env, products, options.hours);
  if (plan.lanes.some(p => p.loaders.length !== 1)) throw new Error("Use loadProduct for parallel loaders.");
  if (options.layout === "separate") {
    for (const p of plan.lanes) {
      if (p.boxes > 54) throw new Error(`${p.name}: empty the double chest more often.`);
      const supply = f.add(SupplyChest, { item: box, perHour: p.boxesPerHour, double: p.boxes > 27 }).rotated(2).attach("out", core.port(`${p.name}Supply`));
      if (options.internal) supply.internal();
      f.add(DoubleChest, { stackSize: p.capacity, item: p.item }).rotated(2).attach("in", core.port(p.name)).group(`${p.name}Delivery`, "in");
    }
  } else {
    if (plan.boxes > 50 || products.length !== 2 || !["seeds", "carved"].every(n => plan.lanes.some(p => p.name === n && p.capacity === capacity))) {
      throw new Error("The carving console needs both 64-stack products and must be emptied before box 51.");
    }
    const supply = f.add(BoxIntake).offsetFrom(core, [0, 0, 0]);
    const hopper = f.add(CollectFull).offsetFrom(core, [0, 0, 0]);
    for (const { name } of products) {
      f.connect(supply.port(name), core.port(`${name}Supply`));
      f.connect(core.port(name), hopper.port(name));
    }
    const lift = f.add(mirrored(DropperElevator), { contents: capacity }).attach("in", hopper.port("out"));
    f.connect(lift.port("out"), f.add(FullBoxes, { items: products.map(p => p.item) }).offsetFrom(core, [0, 0, 0]).port("in"));
    f.add(BulkIntake, { item: box, perHour: 0 }).attach("out", supply.port("in"));
  }
  return plan;
}

const BoxIntake = component({ name: "BoxIntake", status: "game-tested", params: {} }, (c) => {
  // The hopper below the inlet pulls first. Overflow travels north around the filters.
  c.block(B.hopper().outputTo("north")).at([-2, -2, -1]);
  c.block(B.hopper().outputTo("north")).at([-2, -2, -2]);
  // The product filter powers its dust support and locks the hopper at (3,-2,-3).
  for (let x = -2; x <= 2; x++) c.block(B.hopper().outputTo(x === 2 ? "north" : "east")).at([x, -2, -3]);
  for (let x = 2; x <= 4; x++) c.block(B.hopper().outputTo(x === 4 ? "south" : "east")).at([x, -2, -4]);
  for (const x of [4, 5]) c.block(B.hopper().outputTo("east")).at([x, -2, -3]);
  for (let z = -3; z < 0; z++) c.block(B.hopper().outputTo("south")).at([6, -2, z]);
  for (const x of [6, 5]) c.block(B.hopper().outputTo("west")).at([x, -2, 0]);
  c.block(B.hopper().outputTo("down")).at([4, -2, 0]);
  c.block(B.hopper().outputTo("south")).at([-2, -3, -1]);
  for (const x of [-2, -1]) c.block(B.hopper().outputTo("east")).at([x, -3, 0]);
  c.block(B.chest().with({ facing: "west" })).at([0, -3, 0]);
  c.input("in", [-2, -1, -1], { item: box });
  c.contract({ startup: "Return only empty boxes.", full: "spill", endpoints: { in: { role: "intake", item: box } } });
  c.output("seeds", [0, -4, 0], { item: box });
  c.output("carved", [4, -3, 0], { item: box });
  c.splitFlow("in", ["seeds", "carved"], hopperItemsPerHour(c.env));
});

const CollectFull = component({ name: "CollectFull", status: "game-tested", params: {} }, (c) => {
  for (let x = 4; x >= 0; x--) c.block(B.hopper().outputTo("west")).at([x, -7, -3]);
  c.block(B.hopper().outputTo("north")).at([4, -7, -2]);
  c.block(B.hopper().outputTo("north")).at([-1, -7, -3]);
  c.input("seeds", [0, -7, -3], { item: box });
  c.group("returnLine", c.cells(b => b.id === "minecraft:hopper"));
  c.contract({ startup: "Leave the return line empty.", full: "hold", endpoints: { returnLine: { role: "buffer", item: box } } });
  c.input("carved", [4, -7, -2], { item: box });
  c.output("out", [-1, -7, -4], { item: box });
  for (const name of ["seeds", "carved"]) c.passes(name, "out", hopperItemsPerHour(c.env) * capacity, "game-mechanic", "one hopper of full boxes");
});

const FullBoxes = component({ name: "FullBoxes", status: "game-tested", params: { items: [] as string[] } }, (c, { items }) => {
  const chest = [-1, -2].map((x) => c.block(B.chest().with({ facing: "south", type: x === -1 ? "left" : "right" })).at([x, 1, -4]));
  c.input("in", chest, { item: box });
  c.group("delivered", chest);
  c.contract({ startup: "Empty the output before releasing the feeder.", full: "hold", endpoints: {
    delivered: { role: "delivery", item: items[0]!, shared: items.slice(1), packed: true, slots: 27 },
  } });
  c.stores("in", 54 * capacity, "game-mechanic", "54 full boxes");
  c.label(chest, box);
  // Read through the wall. At 51 boxes the lamp holds the feeder pulse line high.
  c.block(M.support).at([-1, 1, -3]);
  c.block(M.support).below(c.block(B.comparator().signalTowards("south")).at([-1, 1, -2]));
  c.block(M.support).below(c.block(B.comparator().signalTowards("east")).at([-2, 1, -2]));
  c.block(M.support).below(c.block(B.of("cake", { bites: 0 })).at([-3, 1, -2]));
  c.block(B.of("redstone_lamp")).at([-1, 1, -1]);
  c.block(B.of("redstone_wire", { north: "side", south: "side", east: "side", west: "side" })).at([-1, 2, -1]);
});
