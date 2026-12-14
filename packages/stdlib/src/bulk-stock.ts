import { B, M, type ComponentBuilder, type Instance, type Vec3, component, hopperItemsPerHour } from "@redstack/core";

export const BulkIntake = component({ name: "DropSpot", params: { item: "minecraft:pumpkin", perHour: 0 } }, (c, { item, perHour }) => {
  c.output("out", [0, 0, 0], { item, external: true, rate: { perHour, basis: "estimate", note: "Average operator supply." } });
  c.viewpoint([0, 0, 0], "operator");
  c.contract({ startup: "Drop the stock into the receiver.", full: "spill", endpoints: { out: { role: "intake", item } } });
});

export function stockLoads(stacks: number, burst = 352): number[] {
  if (![stacks, burst].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Specify positive whole stacks and burst size.");
  return Array.from({ length: Math.ceil(stacks / burst) }, (_, i) => Math.min(burst, stacks - i * burst));
}

/** Level water ring. The carving profile shares walls with the box intake and clears the sensor. */
export function bulkStock(f: ComponentBuilder, core: Instance, options: {
  item: string; stacks: number; perHour: number; offset: Vec3; port: string;
}) {
  const { item, stacks, perHour, offset, port } = options;
  if (stacks > 960 || perHour > hopperItemsPerHour(f.env) || !(perHour > 0)) throw new Error("The stock ring supports 960 stacks and one output hopper. Add another lane.");
  const loads = stockLoads(stacks);
  const ring = f.add(Helix, { stock: true, item }).offsetFrom(core, offset);
  f.route(ring.port("out"), core.port(port), { internal: true });
  f.add(BulkIntake, { item, perHour }).attach("out", ring.port("in"));
  return { ring, loads };
}

/** Chest halves above a common line. The final hopper faces east into the receiver. */
export function stockBank(f: ComponentBuilder, opts: {
  stacks: number; outlet: Vec3; group: string; width: number; depth: number; barrels?: boolean;
}) {
  const { stacks, outlet: [x, y, z], group, width, depth } = opts;
  if (![stacks, width, depth].every(n => Number.isSafeInteger(n) && n > 0) || stacks > 27 * width * depth) {
    throw new Error("Increase the stock bank width or depth to fit the requested stacks.");
  }
  const bins = Math.ceil(stacks / 27);
  const shapes = Array.from({ length: Math.min(width, bins) }, (_, i) => ({ w: i + 1, d: Math.ceil(bins / (i + 1)) }))
    .filter(p => p.d <= depth).sort((a, b) => a.w * a.d - b.w * b.d || a.d + a.w - b.d - b.w);
  const { w, d } = shapes[0]!;
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
    const type = j % 2 ? "right" : j === d - 1 ? "single" : "left";
    const bin = opts.barrels ? B.of("barrel", { facing: "up", open: false }) : B.chest().with({ facing: "east", type });
    const at: Vec3 = [x - w + i + 1, y + 1, z - d + j + 1];
    const chest = f.block(bin).at(at);
    f.group(group, chest);
    f.block(B.hopper().outputTo(i === w - 1 && j < d - 1 ? "south" : "east")).below(chest);
  }
  return { width: w, depth: d, stacks: w * d * 27, hoppers: w * d };
}

/** The corner bench uses a descending spiral. The store turns on ice at constant height. */
export const Helix = component(
  {
    name: "Helix", status: "game-tested",
    params: { side: 8, stock: false, item: "minecraft:pumpkin" },
    description: "Four water runs. Open gates drop to the next source, or ice joints close a level stock ring.",
  },
  (c, { side, stock, item }) => {
    if (!Number.isInteger(side) || side < 3 || side > 8) throw new Error("Helix: use a side of 3 to 8 cells.");
    if (stock && side !== 8) throw new Error("Helix: the stock ring needs eight cells per side.");
    const walls = new Map<string, Vec3>();
    const occupied = new Set<string>();
    const reserve = (p: Vec3) => {
      occupied.add(p.join());
      return p;
    };
    const wall = (p: Vec3) => walls.set(p.join(), p);
    const directions = ["east", "south", "west", "north"] as const;
    for (let turn = 0; turn < 4; turn++) {
      const pos = (i: number, dy = 0, offset = 0): Vec3 => {
        let x = i, z = offset;
        for (let j = 0; j < turn; j++) [x, z] = [side - z, x];
        return [x, stock ? dy : dy - turn, z];
      };
      c.block(B.water()).at(reserve(pos(0)));
      wall(pos(-1));
      for (let i = 0; i < side; i++) {
        // The dry gate has no sideways current. Only the next water source needs an end wall.
        if (!stock || i !== side - 1) wall(pos(i, 0, -1));
        if (i || (!stock && !turn)) wall(pos(i, 0, 1));
        if (stock && i === side - 1) {
          c.block(B.of("oak_fence_gate", { facing: directions[turn]!, open: true, powered: false, in_wall: false })).at(reserve(pos(i)));
          c.block(B.of("packed_ice")).at(reserve(pos(i, -1)));
          continue;
        }
        if (i) c.keepClear(reserve(pos(i)));
        if (!stock) c.block(M.floor).at(pos(i, -1));
        else if (turn || i) {
          // On the east side the sensor wiring occupies the barrel layer. Bridge it with chests.
          const tap = reserve(pos(i, -1));
          if (turn === 1 && i >= 3) {
            if (i === 6) c.block(B.of("packed_ice")).at(tap);
            else c.block(B.hopper().outputTo("west")).at(tap);
          } else if (turn === 2 && i <= 1) {
            c.block(B.hopper().outputTo("south")).at(tap);
          } else {
            c.block(B.hopper().outputTo("down")).at(tap);
            const bin = reserve(pos(i, -2));
            if (turn === 1 && (i === 1 || i === 2)) {
              c.block(B.chest().with({ facing: "east", type: i === 1 ? "left" : "right" })).at(bin);
            } else if ((turn === 0 && i > 1) || (turn === 2 && i === 3)) {
              const facing = turn === 0 ? "east" : "west";
              c.block(B.chest().with({ facing, type: "right" })).at(bin);
              c.block(B.chest().with({ facing, type: "left" })).at(pos(i, -2, -1));
            } else c.block(B.of("barrel", { facing: "up", open: false })).at(bin);
          }
        }
      }
      if (stock) continue;
      c.block(B.of("oak_fence_gate", { facing: turn % 2 ? "south" : "east", open: true, powered: false, in_wall: false })).at(reserve(pos(side)));
      wall(pos(side + 1));
      for (const dir of [-1, 1]) wall(pos(side, 0, dir));
    }
    if (stock) {
      const base = -7;
      const drain = (x: number, z: number, dir: "east" | "west" | "north" | "south" | "down", y = -3) =>
        c.block(B.hopper().outputTo(dir)).at(reserve([x, y, z]));
      // North and south meet under the west edge, two blocks from the feeder.
      for (let x = 1; x <= side; x++) drain(x, 0, x === 1 ? "south" : "west");
      // The tuning line powers the two cells at z = 2. Drain both lanes from z = 1.
      for (const x of [7, 8]) drain(x, 1, "north");
      // Two south taps share a chest beyond the tuning line.
      for (const x of [7, 8]) c.block(B.chest().with({ facing: "north", type: x === 7 ? "left" : "right" })).at([x, -1, 9]);
      for (const x of [6, 7]) drain(x, 9, "west", -2);
      drain(1, 1, "south");
      drain(1, 2, "west");
      for (let x = 1; x <= 6; x++) drain(x, side, "west");
      for (let z = 2; z <= side; z++) drain(0, z, z < 5 ? "south" : z === 5 ? "east" : "north");
      // The first bridge drains north. The next two join the feeder from above.
      for (const z of [2, 3]) c.block(B.chest().with({ facing: "east", type: z === 2 ? "left" : "right" })).at([7, -1, z]);
      drain(7, 2, "north", -2);
      c.block(B.of("barrel", { facing: "up", open: false })).at([7, -2, 1]);
      for (const z of [4, 5]) {
        for (const x of [6, 7]) c.block(B.chest().with({ facing: "north", type: x === 6 ? "left" : "right" })).at([x, -1, z]);
        drain(6, z, "west", -2);
      }
      drain(5, 4, "south", -2);
      for (let x = 5; x >= 2; x--) drain(x, 5, x === 2 ? "down" : "west", -2);
      c.block(B.of("soul_sand")).at([0, base - 1, 0]);
      for (let y = base; y < 0; y++) {
        c.block(B.water()).at(reserve([0, y, 0]));
        for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) wall([x, y, z]);
      }
      c.block(B.of("oak_fence_gate", { facing: "north", open: true, powered: false, in_wall: false })).at(reserve([0, base, 1]));
      c.block(B.of("packed_ice")).at(reserve([0, base - 1, 1]));
      wall([-1, base, 1]);
      wall([1, base, 1]);
      // A trough below the west slot keeps the loose stacks out of pickup range.
      for (let z = 2; z <= 5; z++) {
        if (z === 5) c.block(B.water()).at([0, base, z]);
        else c.keepClear([0, base, z]);
        wall([0, base - 1, z]);
        wall([-1, base, z]);
        // The box intake forms the east wall for the first three cells.
        if (z >= 5) wall([1, base, z]);
      }
      wall([0, base, 6]);
      for (const [x, z] of [[-1, 5], [0, 4], [0, 6]] as const) wall([x, base + 1, z]);
      c.input("in", [0, base + 2, 5], { item });
      c.group("taps", c.cells((b, p) => b.id === "minecraft:hopper" && p[1] === -1));
      c.group("bulkStock", c.cells(b => /hopper|chest|barrel/.test(b.id)));
      c.group("bulkBins", c.cells(b => /chest|barrel/.test(b.id)));
      c.contract({ startup: "Let the water settle. Load through the drop point.", full: "spill", mechanisms: ["water"],
        endpoints: { in: { role: "intake", item }, bulkBins: { role: "bulk", item, slots: 27 }, taps: { role: "buffer", item } } });
      c.output("out", [1, -3, 5], { item });
      c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic", "one common hopper line");
    } else {
      c.input("in", [0, 0, 0], { item });
      c.contract({ startup: "Wait for the water to settle before loading the spiral.", full: "spill", mechanisms: ["water"],
        endpoints: { in: { role: "intake", item }, out: { role: "pickup", item } } });
      c.output("out", [0, -4, 0], { item });
      c.passes("in", "out", hopperItemsPerHour(c.env), "estimate", "limited by the single test collector");
    }
    for (const [key, p] of walls) if (!occupied.has(key)) {
      const [x, y, z] = p;
      const post = stock && !y && ((x === -1 || x === side + 1) && (z === 0 || z === side)
        || (z === -1 || z === side + 1) && (x === 0 || x === side));
      // Glass leaves the south double chest free to open.
      c.block(post && z !== side + 1 ? M.accent : M.window).at(p);
    }
  },
);
