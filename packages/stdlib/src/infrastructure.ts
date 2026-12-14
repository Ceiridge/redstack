import {
  B, M, type ComponentBuilder, type Instance, type PortRef, type Rotation, type Vec3,
  add, hopperItemsPerHour, mirrored, normalizeRotation, operatorArea, rotateVec, steps, sub,
} from "@redstack/core";
import { mechanicsFor } from "@redstack/mechanics";
import { BulkIntake } from "./bulk-stock.js";
import { BubbleLift, FlatStream, inputLift } from "./item-transport.js";
import { TapLane } from "./kelp-factory.js";
import { SupplyChest } from "./logistics.js";

/** Port in the builder's frame. `at` selects the physical tap; connections still use the whole port. */
export interface FixedPort extends PortRef {
  readonly at: Vec3;
}

/** Install a fixed part once and read even its exposed ports in the same frame as the transport. */
export function atPorts(instance: Instance, origin: Vec3, rotation: Rotation = 0) {
  instance.at(origin).rotated(rotation);
  const transform = (p: Vec3) => add(origin, rotateVec(p, rotation));
  return {
    instance,
    port(name: string, index = 0): FixedPort {
      const ref = instance.port(name);
      const cell = instance.template.portView.get(name)!.cells[index];
      if (!cell) throw new Error(`${instance.id}.${name}: no cell ${index}.`);
      return { ...ref, at: transform(cell) };
    },
    hoppers: () => instance.template.blocks.filter(b => b.block.id === "minecraft:hopper").map(b => transform(b.pos)),
  };
}

/** Size a column from its usable slots, including the stock already held by the machine. */
export function stockLevels(opts: {
  perHour: number; hours: number; stack?: number; baseSlots: number; slotsPerLevel: number; multiple?: number; minimum?: number;
}) {
  const { perHour, hours, stack = 64, baseSlots, slotsPerLevel, multiple = 1, minimum = 0 } = opts;
  if (![1, 16, 64].includes(stack) || !(perHour > 0 && hours >= 0 && Number.isFinite(perHour * hours))
    || ![baseSlots, minimum, slotsPerLevel, multiple].every(n => Number.isSafeInteger(n) && n >= 0) || !slotsPerLevel || !multiple) {
    throw new Error("Check stock demand, hours, stack size and slots per level.");
  }
  const levels = (perHour * hours / stack - baseSlots) / slotsPerLevel;
  return multiple * Math.ceil(Math.max(minimum, levels) / multiple);
}

/** Feed parallel headers equally. A drop port needs a transfer hopper in its empty cell. */
export function supplyHeaders(f: ComponentBuilder, targets: readonly FixedPort[], opts: {
  item: string; perHour: number; group: string; double?: boolean; transferGroups?: readonly string[];
}) {
  const perHour = opts.perHour / targets.length;
  if (!(perHour > 0 && perHour <= hopperItemsPerHour(f.env))) throw new Error(`${opts.item}: provide enough supply headers for ${opts.perHour}/h.`);
  const stack = mechanicsFor(f.env.minecraft).itemFacts(opts.item).maxStackSize;
  for (const target of targets) {
    if (opts.transferGroups) {
      const transfer = f.block(B.hopper().outputTo("down")).at(target.at);
      for (const group of opts.transferGroups) f.group(group, transfer);
    }
    const chest = f.add(SupplyChest, { item: opts.item, perHour, stack, double: opts.double ?? false }).at(add(target.at, steps("up")));
    chest.group(opts.group, "supplyBins");
    f.connect(chest.port("out"), target);
  }
}

/** Close an intake loop. A falling overflow needs a return stream; a flowing one already reaches the joint. */
export function carouselIntake(f: ComponentBuilder, opts: {
  item: string; perHour: number; group: string; inlet: FixedPort; overflow: FixedPort;
  entry: "fall" | "flow"; rotation: Rotation; dropHeight?: 1 | 2;
}) {
  const { item, perHour, inlet, overflow, entry, rotation } = opts;
  const fall = entry === "fall";
  const dropHeight = fall ? opts.dropHeight ?? 1 : 0;
  const base = overflow.at[1] - dropHeight - 1;
  const height = inlet.at[1] + 1 - base;
  const column = add(inlet.at, rotateVec([-3, -height + 1, 0], rotation));
  if (fall) {
    const start = add(overflow.at, steps("down", dropHeight));
    const [dx, , dz] = rotateVec(sub(column, start), normalizeRotation(-rotation));
    if (dx || dz < 2) throw new Error(`${item}: align the return stream with the lift and leave a cell for the joint.`);
    // The flow model is acyclic: the overflow is a physical return, never a second supply.
    f.add(FlatStream, { length: dz - 1, roofFrom: 2, item }).at(start).rotated(rotation);
  }
  const lift = atPorts(f.add(BubbleLift, {
    height, item, exit: "gate", entry: "joint", hole: true, entrySide: fall ? "back" : "front", cage: fall,
  }), column, rotation);
  if (!fall) f.connect(overflow, lift.port("in"));
  f.connect(lift.port("out"), inlet);
  f.add(BulkIntake, { item, perHour }).attach("out", lift.port("drop")).group(opts.group, "out");
  return lift.port("drop").at;
}

/** Catch a falling overflow immediately so that it cannot form a long waterfall. */
export function overflowChest(f: ComponentBuilder, outlet: FixedPort) {
  const hopper = f.block(B.hopper().outputTo("down")).at(add(outlet.at, steps("down")));
  return f.block(B.chest()).below(hopper).pos;
}

export interface SupplyLane {
  item: string;
  perHour: number;
  targets: readonly FixedPort[];
  entry: "north" | "south";
  mirror?: boolean;
  extraLength?: number;
  tapGroup?: string;
  /** Feed under an obstruction: taps push south along this shelf, then down into the targets. */
  shelf?: { y: number; z: number; group: string };
}

/** Straight shelf above a row of inputs. Keep its known bend clear of adjacent wiring. */
function shelfFeed(f: ComponentBuilder, shelf: NonNullable<SupplyLane["shelf"]>, target: FixedPort, index: number) {
  const { y, z, group } = shelf;
  const [x, ty, tz] = target.at;
  if (ty >= y || tz <= z) throw new Error(`${group}: put the shelf above and north of each input.`);
  const start: Vec3 = [x, y, z + 1];
  if (tz > z + 1) f.group(group, f.line(B.hopper().outputTo("south"), start, "south", tz - z - 1));
  f.group(group, f.line(B.hopper().outputTo("down"), [x, y, tz], "down", y - ty));
  const feed = `${group}${index}`;
  f.input(feed, start);
  f.output(`${feed}Out`, target.at);
  f.passes(feed, `${feed}Out`, hopperItemsPerHour(f.env), "game-mechanic");
  f.connect(f.port(`${feed}Out`), target);
  return f.port(feed);
}

/** Parallel eastbound water lanes with a common service end, one tap per receiver and a drain per lane. */
export function supplyLanes<K extends string>(f: ComponentBuilder, lanes: Record<K, SupplyLane>, opts: { lead: number; floor: number }) {
  const names = Object.keys(lanes) as K[];
  const xs = names.flatMap(k => lanes[k].targets.map(t => t.at[0]));
  if (!xs.length || !Number.isSafeInteger(opts.lead) || opts.lead < 0) throw new Error("Specify receivers and a nonnegative lane lead.");
  const start = Math.min(...xs) - opts.lead;
  // Leave one cell beyond the last tap to separate it from the overflow wall.
  const span = Math.max(...xs) + 2 - start;
  const installed = names.map(name => {
    const { targets, item, perHour, mirror, extraLength = 0, shelf, entry, tapGroup } = lanes[name];
    if (!targets.length || !(perHour > 0 && perHour <= targets.length * hopperItemsPerHour(f.env))) {
      throw new Error(`${item}: provide enough taps for ${perHour}/h.`);
    }
    const taps = targets.map(t => t.at[0] - start);
    const [, y, z] = targets[0]!.at;
    if (!Number.isSafeInteger(extraLength) || extraLength < 0 || new Set(taps).size !== taps.length ||
      (!shelf && targets.some(t => t.at[1] !== y || t.at[2] !== z))) {
      throw new Error(`${item}: align distinct taps on one row and check the extra lane length.`);
    }
    const origin: Vec3 = shelf ? [start, shelf.y + 1, shelf.z] : [start, y + 2, z];
    const lane = atPorts(f.add(mirror ? mirrored(TapLane) : TapLane, {
      item, length: span + extraLength, taps, perTap: hopperItemsPerHour(f.env),
      tapFacing: shelf ? (mirror ? "east" : "west") : "down",
    }), origin, 3);
    if (tapGroup) f.group(tapGroup, lane.hoppers());
    targets.forEach((t, i) => f.connect(lane.port(`tap${i}`), shelf ? shelfFeed(f, shelf, t, i) : t));
    const overflow = overflowChest(f, lane.port("overflow"));
    return { name, item, perHour, entry, inlet: lane.port("in", 2), overflow };
  });
  const area = operatorArea(f);
  const drops = {} as Record<K, Vec3>;
  for (const { name, item, perHour, entry, inlet } of installed) {
    drops[name] = inputLift(f, area.occupy, area.place, inlet.at, item, entry, opts.floor, 0, { to: inlet, perHour });
  }
  return { drops, overflow: installed.map(l => l.overflow), start, floor: area.floor };
}
