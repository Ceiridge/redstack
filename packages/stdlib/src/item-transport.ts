import { B, type ComponentBuilder, M, type PortRef, type Vec3, component, hopperItemsPerHour, mirrored } from "@redstack/core";
import { reference14 } from "./shulker.js";
import { TorchClock, torchClockPeriod } from "./redstone.js";

/**
 * A one-wide water stream along +z on a solid floor, walls on both sides and a roof, for loose items.
 * A source starts every eight cells; the cell before it is a dry joint (a wall sign over packed ice)
 * that the items slide across, as in the kelp stem row's stream. Items dropped onto cell 0 (or carried
 * in from z=-1, with `back: false`) leave at z = length (`out`), where something must take them (a lift, a pocket).
 *
 * `taps`: cells whose floor is a hopper that puts the items into the container below (`tap0`, …), the first
 * ones first; `end`: the stream ends at a wall instead of an output; `open`: cells left without a roof.
 *
 * With `gate`, an open fence gate at z = length keeps the water in and the items fall below it (`out` is
 * then the cell under the gate). Use it for a drop down a shaft: items do not sink through a column of
 * falling water but float at its top (35 stacks of bone blocks stuck there in `kelp-factory-v2-2`).
 */
export const FlatStream = component(
  {
    name: "FlatStream",
    description: "One-wide water stream for loose items, a new source every eight cells. Input: in. Output: out.",
    status: "draft",
    params: { length: 16, roof: true, gate: false, back: true, end: false, taps: [] as readonly number[], item: "minecraft:shulker_box", roofFrom: 1, pitch: 8, phase: 0, open: [] as readonly number[], contents: 1 },
  },
  (c, { length, roof, gate, back, end, taps, item, roofFrom, pitch, phase, open, contents }) => {
    if (!Number.isSafeInteger(length) || length < 1) throw new Error("FlatStream: use a positive integer for length.");
    if (!Number.isInteger(pitch) || pitch < 3 || pitch > 8) throw new Error("FlatStream: pitch (cells from one source to the next) must be 3 … 8.");
    // `pitch`, `phase`: a source every `pitch` cells from cell `phase` on; the cell before each source is the joint.
    // Shorter than 8 lets the joints sit where nothing drops in from above (a dropped item stays on a dry joint).
    const isJoint = (z: number) => (((z - phase) % pitch) + pitch) % pitch === pitch - 1;
    const isSource = (z: number) => (((z - phase) % pitch) + pitch) % pitch === 0 || z === 0;
    if (taps.some((z) => !Number.isInteger(z) || z < 0 || z >= length || isJoint(z))) throw new Error("FlatStream: taps must be cells 0 … length-1 that are no joints.");
    const solid = () => c.materialBlock(M.wall);
    const tapped = new Set(taps);
    for (let z = 0; z < length; z++) {
      const joint = isJoint(z);
      if (joint) c.block(B.of(c.material(M.streamSign), { facing: "east" })).at([0, 0, z]);
      else if (isSource(z)) c.block(B.water()).at([0, 0, z]);
      else c.keepClear([0, 0, z]);
      // A tap: a hopper in the floor picks the items up that pass over it and puts them into the cell below
      c.block(joint ? B.of("packed_ice") : tapped.has(z) ? B.hopper().outputTo("down") : c.materialBlock(M.floor)).at([0, -1, z]);
      for (const x of [-1, 1]) c.block(solid()).at([x, 0, z]);
      // `roofFrom`: the first cells stay open, e.g. under a lift's exit that drops onto cell 0 and walls its east side
      // `open`: cells without a roof, where a player drops items in (`drop`)
      if (roof && z >= Math.max(1, roofFrom) && !open.includes(z)) c.block(solid()).at([0, 1, z]);
      // Without a roof the walls are two high: items dropped in from above landed on a one-high wall's edge
      if (!roof) for (const x of [-1, 1]) c.block(solid()).at([x, 1, z]);
    }
    // The first cell's back: without it the source flows out backwards and takes the items along (lift-to-lane).
    // `back: false` leaves it open for a stream that carries items in from z = -1.
    if (back) c.block(solid()).at([0, 0, -1]);
    // The first cell has no roof: items fall into it from the cell above, too
    c.input("in", [[0, 0, 0], [0, 1, 0]], { item, description: "Loose items dropped onto the first cell." });
    c.contract({ startup: "Let the water settle before dropping items.", full: "spill", mechanisms: ["water"],
      endpoints: { in: { role: "pickup", item } } });
    if (open.length) c.input("drop", open.map((z): [number, number, number] => [0, 1, z]), { item, optional: true, description: "Loose items dropped through the open roof." });
    if (gate) {
      c.block(B.of("oak_fence_gate", { facing: "south", open: true, in_wall: false, powered: false })).at([0, 0, length]);
      for (const p of [[-1, 0, length], [1, 0, length], [0, 0, length + 1], [0, 1, length]] as const) c.block(solid()).at(p);
      c.keepClear([0, -1, length]);
      c.output("out", [0, -1, length], { item, description: "Loose items falling below the end gate." });
    } else if (end) {
      // A closed end: what no tap took waits at the end wall (the last tap should lie right before it)
      c.block(solid()).at([0, 0, length]);
    } else c.output("out", [0, 0, length], { item, description: "Loose items leaving the stream's end." });
    for (const [i, z] of taps.entries()) c.output(`tap${i}`, [0, -2, z], { item, description: `Items the floor hopper at cell ${z} takes, into the container below it.` });
    const inputs = open.length ? ["in", "drop"] : ["in"];
    if (taps.length) {
      const outlets = taps.map((_, i) => `tap${i}`);
      c.splitFlow(inputs, outlets, hopperItemsPerHour(c.env) * contents, end && !gate ? undefined : "out");
    } else if (!end || gate) c.splitFlow(inputs, ["out"], 72_000 * contents);
  },
);

/**
 * Item elevator: soul sand under a column of water sources (a bubble column) lifts loose items to the
 * top. There the column opens to +x under a roof: the top cell's current pushes the items two cells
 * along, onto a hopper that passes them down into `out` (a container). A hopper right on top of the
 * column caught nothing: the items rose into its funnel below the rim and stuck (`elevator-hopper-top`).
 * Measured with shulker boxes, 24 blocks up: 573 of 600 per hour arrived (`elevator-side`).
 *
 * Items enter at the bottom cell (0,1,0) from the -z side (`in`), e.g. from the end of a stream.
 *
 * `exit: "gate"`: no hopper (one hopper passes 9,000 items/h): the top stream runs three cells, an open fence
 * gate at its end holds the water back, the items pass it and fall into the cell below it (`out`, (3, h-1, 0)),
 * e.g. down a dry shaft into a lane's inlet pocket.
 *
 * `hole`: the roof over the second run cell stays open (`drop`): items a player drops in there ride the run to the exit.
 *
 * `entrySide: "front"`: the entry is on the +x side, under the top run (a stream that arrives along the run's axis,
 * from the side the items leave at the top). `cage: false` (gate exit): the cell under the gate gets no walls, for a
 * caller whose own blocks surround it (a lane's inlet pocket right under the gate). `into` (hopper exit): where the
 * top hopper puts the items, `down` (a container under it) or `north`/`south` (a container beside it, e.g. a chest set
 * into a floor that a player opens from above).
 *
 * `contents`: items the flow model counts per carried item, e.g. 1,728 for full shulker boxes of a 64-stack item (the
 * loaders count the items inside their boxes).
 */
export const BubbleLift = component(
  {
    name: "BubbleLift",
    description: "Bubble column item elevator with a side exit over a hopper. Input: in (bottom, from -z). Output: out (container under the hopper).",
    status: "draft",
    params: { height: 24, item: "minecraft:shulker_box", exit: "hopper" as "hopper" | "gate", entry: "open" as "open" | "joint", hole: false, entrySide: "back" as "back" | "front", cage: true, into: "down" as "down" | "north" | "south", contents: 1 },
  },
  (c, { height, item, exit, entry, hole, entrySide, cage, into, contents }) => {
    if (!Number.isSafeInteger(height) || height < 3) throw new Error("BubbleLift: use a height of at least 3.");
    const glass = () => c.materialBlock(M.window);
    // The entry cell beside the bottom water cell, and the two walls beside the entry cell
    const front = entrySide === "front";
    const inCell: [number, number, number] = front ? [1, 1, 0] : [0, 1, -1];
    const inFloor: [number, number, number] = [inCell[0], 0, inCell[2]];
    const inSides: ReadonlyArray<[number, number, number]> = front ? [[1, 1, 1], [1, 1, -1]] : [[1, 1, -1], [-1, 1, -1]];
    c.block(B.of("soul_sand")).at([0, 0, 0]);
    for (let y = 1; y <= height; y++) {
      c.block(B.water()).at([0, y, 0]);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (y === 1 && dx === inCell[0] && dz === inCell[2]) continue;
        if (y === height && dx === 1) continue;
        c.block(glass()).at([dx, y, dz]);
      }
    }
    // Top run along +x under a roof: two cells to keep clear, then the hopper's cell (hopper exit) or a third
    // cell and the gate (gate exit: the gate sits three cells out, so that a lane's pocket under it clears the column)
    const run = exit === "gate" ? 3 : 2;
    // `hole`: no roof over the second run cell, so a player can drop items into the run from above
    for (let x = 0; x <= run; x++) {
      if (hole && x === 2) c.keepClear([x, height + 1, 0]);
      else c.block(glass()).at([x, height + 1, 0]);
    }
    for (let x = 1; x <= run; x++) {
      if (!(exit === "gate" && x === run)) c.keepClear([x, height, 0]);
      for (const dz of [1, -1]) c.block(glass()).at([x, height, dz]);
    }
    c.block(glass()).at([run + 1, height, 0]);
    if (exit === "gate") {
      // The flowing top cells carry the items through the open gate; they fall into the cell below it
      c.block(B.of("oak_fence_gate", { facing: "east", open: true, in_wall: false, powered: false })).at([run, height, 0]);
      if (cage) {
        c.block(glass()).at([2, height - 1, 0]);
        c.keepClear([run, height - 1, 0]);
        for (const p of [[run + 1, height - 1, 0], [run, height - 1, 1], [run, height - 1, -1]] as const) c.block(glass()).at(p);
      }
    } else c.block(B.hopper().outputTo(into)).at([2, height - 1, 0]);
    // The entry cell: floor and side walls, or the stream's water (and the items) would fall past the column.
    // Open, the column's water flows out into it and pushes the items back: 6,600 charcoal stayed in front of
    // the column on Fabric and on Horizon (lift-to-lane). `entry: "joint"` makes it a dry joint instead, a sign
    // (it holds the water back, items pass it) over packed ice that the items slide across into the column.
    if (entry === "joint") {
      // A wall sign hangs on the glass beside the entry cell
      c.block(B.of(c.material(M.streamSign), { facing: front ? "south" : "east" })).at(inCell);
      c.block(B.of("packed_ice")).at(inFloor);
    } else {
      c.keepClear(inCell);
      c.block(glass()).at(inFloor);
    }
    for (const p of inSides) c.block(glass()).at(p);
    c.input("in", inCell, { item, description: `Loose items carried into the bottom cell from ${front ? "+x" : "-z"}.` });
    c.contract({ startup: "Fill the column with water sources.", full: "spill", mechanisms: ["water"],
      endpoints: { in: { role: "pickup", item } } });
    if (hole) c.input("drop", [2, height + 1, 0], { item, optional: true, description: "Loose items dropped through the hole in the roof into the run." });
    if (exit === "gate") {
      c.output("out", [3, height - 1, 0], { item, description: "Loose items falling below the top gate." });
      c.splitFlow(hole ? ["in", "drop"] : "in", ["out"], 72_000 * contents);
    } else {
      const target: [number, number, number] = into === "down" ? [2, height - 2, 0] : [2, height - 1, into === "north" ? -1 : 1];
      c.output("out", target, { item, description: "The hopper at the top puts the items into a container here." });
      if (hole) c.splitFlow(["in", "drop"], ["out"], hopperItemsPerHour(c.env) * contents);
      else c.passes("in", "out", hopperItemsPerHour(c.env) * contents, "game-mechanic", `One top hopper${contents > 1 ? ` (full boxes of ${contents})` : ""}.`);
    }
  },
);

/**
 * Metered input: an operator empties whole inventories into chests; droppers put the items into a stream one at a
 * time, as fast as hoppers take them. Dropped straight onto a supply lane, an inventory passed the lane's taps (a
 * tap takes what fits into its five slots) and went to the overflow, and what waited longer than five minutes in
 * front of the lift despawned: 3,600 of 7,600 paper (name-tag-factory-2-startup, Horizon).
 *
 * Frame: the stream runs along +z at x = 0, y = 0 over cells 0 … droppers (the source at cell 0), roofed, with a
 * back wall at z = -1; items leave at (0, 0, droppers + 1) (`out`, e.g. a bubble lift's entry). West of cells
 * 1 … droppers a dropper faces the stream, a hopper above it and a chest above that (pairs make double chests: `in`). A torch
 * clock (period 12, the fastest TorchClock) south-west of the row fires all droppers through dust on the blocks
 * behind them: the dust runs straight along z, so it points into neither the droppers' hoppers nor anything else.
 * Saved off with its lever: saved running, the clock was dead after the blocks were placed (name-tag-factory-1).
 * Rate: 6,000 items/h per dropper (the hopper above it could pass 9,000). `contents`: items the flow model counts per
 * metered item (1,728 for full shulker boxes), as for BubbleLift. `operator: false`: hoppers fill the chests, not a
 * player (no note, no frame).
 */
export const MeteredInput = component(
  {
    name: "MeteredInput",
    description: "Chests, hoppers and clocked droppers that meter loose items into a stream. Input: in (the chests). Output: out.",
    status: "draft",
    params: { droppers: 2, item: "minecraft:paper", contents: 1, operator: true },
  },
  (c, { droppers, item, contents, operator }) => {
    // Cell 0 is the source and cells 1 … droppers flow: in the source's still water the items stayed put
    // (name-tag-factory-1 with one dropper and no flowing cell). Seven cells run from one source.
    if (!Number.isSafeInteger(droppers) || droppers < 1 || droppers > 6) throw new Error("MeteredInput: use 1 to 6 droppers.");
    const solid = () => c.materialBlock(M.wall);
    const chests: Array<[number, number, number]> = [];
    for (let z = 0; z <= droppers; z++) {
      if (z === 0) c.block(B.water()).at([0, 0, z]);
      else c.keepClear([0, 0, z]);
      c.block(solid()).at([0, -1, z]);
      c.block(solid()).at([1, 0, z]);
      c.block(solid()).at([0, 1, z]);
      if (z === 0) {
        c.block(solid()).at([-1, 0, z]);
        continue;
      }
      // Dropper, its hopper, its chest; the clock line's block behind the dropper with the dust on it
      c.block(B.of("minecraft:dropper", { facing: "east", triggered: false })).at([-1, 0, z]);
      c.block(B.hopper().outputTo("down")).at([-1, 1, z]);
      const pair = droppers - (droppers % 2);
      const type = z > pair ? "single" : z % 2 === 1 ? "right" : "left";
      c.block(B.of("minecraft:chest", { facing: "west", type, waterlogged: false })).at([-1, 2, z]);
      chests.push([-1, 2, z]);
      c.block(solid()).at([-2, 0, z]);
      c.block(B.of("minecraft:redstone_wire")).at([-2, 1, z]);
    }
    c.block(solid()).at([0, 0, -1]);
    // The clock: its output repeater at (-3, 1, 0) powers the dust at (-2, 1, 0), which turns south along the row
    c.add(TorchClock, { period: 12 }).at([-5, 1, 0]);
    c.block(solid()).at([-2, 0, 0]);
    c.block(B.of("minecraft:redstone_wire")).at([-2, 1, 0]);
    // Hold: power into the clock's block holds the clock (TorchClock's hold), its output low
    c.input("hold", [-5, 1, 0], { kind: "signal", optional: true, description: "Power into the clock's block stops the droppers, e.g. while the lane behind overflows." });
    c.input("in", chests, { item, description: "Chests to empty an inventory into." });
    if (operator) c.contract({ startup: "Stock the chests and release the clock.", full: "unknown",
      endpoints: { in: { role: "supply", item, slots: 27, stack: item.endsWith("shulker_box") ? 1 : 64 } } });
    else c.contract({ startup: "Connect the supply before releasing the clock.", full: "unknown",
      endpoints: { in: { role: "buffer", item } } });
    c.output("out", [0, 0, droppers + 1], { item, description: "Loose items leaving the stream." });
    const perHour = droppers * Math.min(hopperItemsPerHour(c.env), 72_000 / torchClockPeriod(12));
    c.passes("in", "out", perHour * contents, "game-mechanic", `${droppers} dropper(s), one item per clock pulse each, fed by one hopper each${contents > 1 ? ` (full boxes of ${contents})` : ""}`);
    if (operator) {
      c.note(`Empty inventories of ${item.replace("minecraft:", "").replace(/_/g, " ")} into these chests: up to ${perHour.toLocaleString("en-US")} per hour go on.`, chests[0]);
      c.viewpoint(chests[0]!, "operator");
      // One frame per double chest (a last single chest gets its own)
      for (let n = 0; n < chests.length; n += 2) c.label(chests.slice(n, n + 2), item);
    } else c.accept("unlabelled-container", chests, "a buffer that hoppers fill; nobody opens it");
    c.note("Switch this lever on once to start the droppers.", [-5, 2, 0]);
  },
);

/** Where a metered inputLift puts its hold input (the cell a signal must reach to stop its droppers) */
export function meteredHold(pocket: Vec3, entry: "north" | "south", floor: number, metered: number): Vec3 {
  const [x, , z] = pocket;
  const s = entry === "south" ? 1 : -1;
  const o = z + s * (2 + metered);
  // MeteredInput's clock block, frame (-5, 1, 0), turned by 180° for a south entry
  return entry === "south" ? [x + 2, floor + 3, o] : [x - 8, floor + 3, o];
}

/**
 * An input from the floor up to a lane's inlet pocket: a two-cell stream (the operator drops the items onto its
 * first cell), a bubble lift with a joint entry and a gate exit three cells west of the pocket, and a dry shaft
 * from the exit down to the pocket. Measured with charcoal: 79,848 of 80,000/h on Horizon, 76,153 on Fabric
 * (lift-to-lane). Returns the cell to drop the items into.
 */
export function inputLift(
  f: ComponentBuilder,
  occupy: (build: (p: ComponentBuilder) => void) => void,
  place: (p: Vec3, block: ReturnType<typeof B.glass>) => void,
  pocket: Vec3,
  item: string,
  entry: "north" | "south",
  /** Height of the operator's floor: the lift starts one above it */
  floor: number,
  /** Droppers of a MeteredInput in place of the two-cell stream: the operator fills chests instead of dropping items */
  metered = 0,
  flow?: { to: PortRef; perHour: number },
): Vec3 {
  const [x, y, z] = pocket;
  const base = floor + 1;
  // The exit falls at (3, height-1, 0): one above the pocket or higher
  const height = Math.max(3, y + 2 - base);
  const lift: Vec3 = [x - 3, base, z];
  // Entry from the south: the lift mirrored and turned around is the lift flipped along z
  const s = entry === "south" ? 1 : -1;
  occupy((p) => {
    const l = { height, item, exit: "gate" as const, entry: "joint" as const };
    const column = entry === "south" ? p.add(mirrored(BubbleLift), l).at(lift).rotated(2) : p.add(BubbleLift, l).at(lift);
    const inlet = metered ? p.add(MeteredInput, { droppers: metered, item }).at([x - 3, base + 1, z + s * (2 + metered)])
      : p.add(FlatStream, { length: 2, item }).at([x - 3, base + 1, z + 3 * s]);
    inlet.rotated(entry === "south" ? 2 : 0);
    if (flow && p === f) {
      const at: Vec3 = metered ? [x - 3 + s, base + 3, z + s * (1 + metered)] : [x - 3, base + 1, z + 3 * s];
      p.supply(`supply:${item}`, at, inlet.port("in"), item, flow.perHour);
      p.connect(inlet.port("out"), column.port("in"));
      p.connect(column.port("out"), flow.to);
    }
  });
  if (base + height - 2 > y) occupy(p => {
    for (let yy = base + height - 2; yy > y; yy--) p.keepClear([x, yy, z]);
  });
  for (let yy = base + height - 2; yy > y; yy--) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) place([x + dx, yy, z + dz], f.materialBlock(M.window));
  }
  // The first chest of a metered input (its chests stand west of the stream, east once turned), else the drop cell
  if (metered) return [x - 3 + s, base + 3, z + s * (1 + metered)];
  return [x - 3, base + 1, z + 3 * s];
}

/**
 * Takes a stray item out of a hopper path, so that it never reaches a shulker box: one part stack of a foreign item
 * keeps a box below comparator signal 15, and a loader that waits for 15 stops (docs/experiments/pumpkin-carving.md,
 * 2026-12-13).
 *
 * A hopper at the origin under a hopper of the path. Its first slot holds one `item`, the other four a full stack of
 * `filler`, so it can take only `item`: it pulls each stray out of the hopper above in the next game tick, as that
 * hopper waits at least 7 game ticks before it passes an item on (and passes its first stack first). It faces
 * `facing`, a cell without a container, so it never passes anything on. Up to 63 strays; empty it to one now and then.
 *
 * Place it under a hopper that passes its items sideways (a hopper below a hopper that passes them down is the next
 * hopper of the path), with no hopper under the catcher (that one would pull the catcher empty).
 */
export const StrayCatcher = component(
  {
    name: "StrayCatcher",
    description: "Primed hopper under a path hopper: pulls only one foreign item out of the path and keeps it.",
    status: "game-tested",
    params: { item: "minecraft:carved_pumpkin", filler: "minecraft:cobblestone", facing: "north" as "north" | "south" | "east" | "west" },
  },
  (c, { item, filler, facing }) => {
    const name = (id: string) => id.replace(/^minecraft:/, "").replace(/_/g, " ");
    const hopper = c.block(B.hopper().outputTo(facing).containing([item, 1], [filler, 64], [filler, 64], [filler, 64], [filler, 64])).at([0, 0, 0]);
    c.note(`By hand: 1 ${name(item)} in the first slot, a full stack of ${name(filler)} in each other slot. It pulls stray ${name(item)}s out of the hopper above and keeps them (up to 63); take them out, but leave 1, when you refill the station.`, hopper);
    c.label(hopper, item);
    c.essential([hopper], "takes stray items out of the path before they stop a shulker loader (docs/experiments/pumpkin-carving.md, 2026-12-13)");
    c.input("in", hopper.up, { item, optional: true, description: `the hopper above, whose stray ${name(item)}s it takes` });
    c.group("caught", hopper);
    c.contract({ startup: "Leave one target item in the catcher.", full: "overflow", mechanisms: ["filter"],
      endpoints: { caught: { role: "probe", item } } });
  },
);

/** Directions a hopper can pass items to sideways or down */
type HopperOut = "north" | "south" | "east" | "west" | "down";

/**
 * Whitelist at full hopper speed: a hopper path passes over it, it takes `item` out at up to 9,000 an hour and lets
 * everything else go on to `junk`. Nothing but `item` ever reaches `out`, also after the path stopped and started
 * again (docs/experiments/pumpkin-carving.md, 2026-12-13, whitelist). Built for shulker loaders, whose box reads full
 * only at signal 15: one foreign item in a box stops the loader for good.
 *
 * Frame: the path hopper L (0,2,0) passes everything towards `junk`. The filter hopper F (0,1,0) under it holds
 * 63 `item` and a full stack of `filler` in each other slot: it can take exactly one more `item` and nothing else,
 * and it pulls that one out of L in the game tick it arrives, before L passes it on (L waits 7–8 game ticks).
 * F faces its comparator C1 (0,1,1), so it passes nothing on itself. The hopper B (0,0,0) under F takes the extra
 * item out of F and passes it to `out`; B is locked unless F holds an extra item:
 * - C1 reads F: 14 with 63, 15 with 64. A dust W1 (0,1,2) on C1's output and a dust W2 (1,0,2) one lower carry it
 *   to the side of the comparator C2 (1,0,1): 14 or 15, minus one for W2.
 * - C2 subtracts that from its reference R (2,0,1), a dropper with signal 14: 1 while F holds 63, 0 with 64. C2
 *   powers C1's support S (0,0,1), and S locks B beside it.
 * - So B is unlocked from 4 game ticks after F took an item until 4 game ticks after B took it out: B takes exactly
 *   one item per item that F took. F never falls below 63, so its free room only ever fits `item`.
 * - No torch: a torch that inverts the signal goes out and on again with every item, 8 times in 64 game ticks at
 *   9,000 an hour, and a torch that switches 8 times within 60 game ticks burns out (`RedstoneTorchBlock`), which
 *   would leave B unlocked to empty F.
 * - F with fewer than 63 locks B until enough `item` came in; F with 64 unlocks it until F holds 63.
 *
 * `path: false` leaves L out: the caller's hopper above F, passing sideways, is the path (e.g. AfkClicker `exits`).
 *
 * Ports: `in` (L: items from above or from a hopper pointing into it; without L the filter's own cell), `out` (the cell B passes into, `out`
 * direction), `junk` (with L: the cell L passes into, `junk` direction: everything that is not `item`, and `item` only when
 * B cannot take it, e.g. when `out` stayed blocked until B is full). B holds its last item until the next one comes.
 *
 * Keep free: the cell (1,1,2) beside W1, over which W1 steps down to W2. S, W1's support (0,0,2) and the cells
 * next to W1 and W2 must not touch other redstone, hoppers or droppers (the crosstalk check reports it).
 */
export const WhitelistFilter = component(
  {
    name: "WhitelistFilter",
    description: "Lets only one item kind through at full hopper speed; everything else goes on to junk. Input: in. Outputs: out (the item), junk (the rest).",
    status: "game-tested",
    params: { item: "minecraft:pumpkin_seeds", filler: "minecraft:cobblestone", reference: "minecraft:cobblestone", out: "down" as Exclude<HopperOut, "south">, junk: "north" as Exclude<HopperOut, "down">, path: true, selfFill: false, sharedCakeFloor: false },
  },
  (c, { item, filler, reference, out, junk, path: withPath, selfFill, sharedCakeFloor }) => {
    const name = (id: string) => id.replace(/^minecraft:/, "").replace(/_/g, " ");
    const solid = () => c.materialBlock(M.support);
    const path = withPath ? c.block(B.hopper().outputTo(junk)).at([0, 2, 0]) : undefined;
    const empty = B.hopper().outputTo("south");
    const filter = c.block(selfFill ? empty : empty.containing([item, 63], [filler, 64], [filler, 64], [filler, 64], [filler, 64])).at([0, 1, 0]);
    const below = c.block(B.hopper().outputTo(out)).at([0, 0, 0]);
    c.group(`filter:${item}`, filter);
    c.contract({ startup: selfFill ? "Prime with the filter item before admitting mixed input." : "Check the filter stock first.",
      full: "overflow", mechanisms: ["filter"], endpoints: { [`filter:${item}`]: { role: "buffer", item } } });
    c.block(B.comparator("compare").signalTowards("south")).at([0, 1, 1]);
    const lock = c.block(solid()).at([0, 0, 1]);
    c.block(B.of("minecraft:redstone_wire", { north: "side", east: "side", south: "none", west: "none", power: 0 })).at([0, 1, 2]);
    c.block(solid()).at([0, 0, 2]);
    c.keepClear([1, 1, 2]);
    c.block(B.of("minecraft:redstone_wire", { north: "side", east: "none", south: "none", west: "up", power: 0 })).at([1, 0, 2]);
    c.block(solid()).at([1, -1, 2]);
    c.block(B.comparator("subtract").signalTowards("west")).at([1, 0, 1]);
    c.block(solid()).at([1, -1, 1]);
    reference14(c, [2, 0, 1], reference, "The comparator unlocks the hopper under the filter only while the filter holds 64.", sharedCakeFloor);
    if (selfFill) c.note(`Keep the first 320 items pure. The filter fills all five slots with ${name(item)}.`);
    else {
      c.note(`By hand: 63 ${name(item)} in the first slot of this hopper and a full stack of ${name(filler)} in each other slot. It then fits only ${name(item)}: it takes them out of the hopper above and lets everything else go on.`, filter);
      c.label(filter, item);
    }
    c.essential([filter, lock], "a whitelist: nothing but the filter's item reaches the output (docs/experiments/pumpkin-carving.md, 2026-12-13, whitelist)");
    if (path) {
      c.input("in", path, { description: "everything on the path: from above or from a hopper pointing into it" });
      c.output("junk", path.neighbor(junk), { optional: true, description: `everything but ${name(item)}` });
    } else c.input("in", filter, { description: "the cell of the filter hopper: it pulls from the path hopper above it, which must pass its items sideways" });
    c.output("out", below.neighbor(out), { item, description: `only ${name(item)}` });
    c.passes("in", "out", hopperItemsPerHour(c.env), "measured", "whitelist-full-speed (Fabric): 1,024 of 1,024 seeds at full hopper speed, 0 foreign items through");
  },
);
