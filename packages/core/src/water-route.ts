import { B, type BlockSpec } from "./blocks.js";
import { type Dir, type Vec3, DIR_VECTORS, add, key } from "./geometry.js";
import { type RoutingWorld, isContainer } from "./routing.js";
import { M } from "./materials.js";

/** One level channel, with a catcher already present in its floor. */
export interface WaterChannel {
  blocks: { pos: Vec3; block: BlockSpec }[];
  clear: Vec3[];
  receiver: Vec3;
}

const sides = ["north", "south", "east", "west"] as const;

/** Blocks of a channel's floor and walls: one id for both, or a block each (with their material roles). */
export type ChannelBlocks = string | { readonly floor: BlockSpec; readonly wall: BlockSpec };

/** Try both shortest axis orders. Each new source is isolated by a dry sign over ice. */
export function planWaterChannel(world: RoutingWorld, start: Vec3, receiver: Vec3, solid: ChannelBlocks, sign = M.streamSign.default): WaterChannel | undefined {
  const floorBlock = typeof solid === "string" ? B.of(solid) : solid.floor;
  const wallBlock = typeof solid === "string" ? B.of(solid) : solid.wall;
  if (start[1] !== receiver[1] + 1 || world.blockAt(receiver) !== "minecraft:hopper" || world.powered?.(receiver)) return;
  const above = add(start, [0, 1, 0]);
  const feeder = world.blockAt(above);
  if (feeder && isContainer(feeder)) {
    const target = world.pushTarget?.(above);
    if (feeder !== "minecraft:dropper" || !target || key(target) !== key(start)) return;
  }
  for (const order of [[0, 2], [2, 0]] as const) {
    const path: Vec3[] = [start];
    for (const axis of order) {
      const direction = Math.sign(receiver[axis] - start[axis]);
      for (let n = 0; n < Math.abs(receiver[axis] - start[axis]); n++) {
        path.push(add(path.at(-1)!, axis === 0 ? [direction, 0, 0] : [0, 0, direction]));
      }
    }
    if (path.length < 2) return;
    const sources = new Set([0]);
    const joints = new Map<number, Dir>();
    let source = 0;
    while (path.length - 1 - source > 7) {
      let dry = Math.min(source + 8, path.length - 3);
      for (; dry >= source + 2; dry--) {
        const before = path[dry - 2]!;
        const after = path[dry + 2]!;
        if (before[0] === after[0] || before[2] === after[2]) {
          joints.set(dry, before[0] === after[0] ? "east" : "north");
          break;
        }
      }
      if (!joints.has(dry)) break;
      source = dry + 1;
      sources.add(source);
    }
    if (path.length - 1 - source > 7) continue;
    const lane = new Set(path.map(key));
    const blocks = new Map<string, { pos: Vec3; block: BlockSpec }>();
    const clear: Vec3[] = [];
    const place = (pos: Vec3, block: BlockSpec) => blocks.set(key(pos), { pos, block });
    for (const [i, pos] of path.entries()) {
      const floor = add(pos, [0, -1, 0]);
      const facing = joints.get(i);
      if (facing) place(pos, B.of(sign, { facing }));
      else if (sources.has(i)) place(pos, B.water());
      else clear.push(pos);
      if (i < path.length - 1) place(floor, facing ? B.of("minecraft:packed_ice") : floorBlock);
      for (const dir of sides) {
        const wall = add(pos, DIR_VECTORS[dir]);
        if (!lane.has(key(wall))) place(wall, wallBlock);
      }
    }
    if (clear.every((p) => !world.occupied(p)) && [...blocks.values()].every((b) => !world.occupied(b.pos))) {
      // Place side supports before signs when a backend places the blocks with updates.
      const ordered = [...blocks.values()].sort((a, b) => Number(a.block.id.endsWith("_wall_sign")) - Number(b.block.id.endsWith("_wall_sign")));
      return { receiver, blocks: ordered, clear };
    }
  }
}
