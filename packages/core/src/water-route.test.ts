import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  B, DIR_VECTORS, M, OPPOSITE, VANILLA_26_3, add, assembly, eq, key, rotateVec, runChecks,
  type BlockSpec, type Dir, type RoutingWorld, type Vec3,
} from "./index.js";
import { planWaterChannel, type WaterChannel } from "./water-route.js";

const start: Vec3 = [0, 0, 0];
const sink: Vec3 = [20, -3, 0];
const directions = ["north", "south", "east", "west", "down"] as const;

/** Reconstruct the path from the actual blocks and reservations, without the planner's search state. */
function trace(channel: WaterChannel) {
  const blocks = new Map(channel.blocks.map(({ pos, block }) => [key(pos), block]));
  const at = (p: Vec3) => blocks.get(key(p));
  assert.equal(blocks.size, channel.blocks.length);
  assert.ok(!at(channel.receiver));
  const lane = new Set(channel.clear.map(key));
  assert.equal(lane.size, channel.clear.length);
  assert.ok(lane.delete("0,1,0"), "reserve the inlet");
  for (const [k, block] of blocks) {
    assert.ok(!lane.has(k), `blocked lane ${k}`);
    if (block.id === "minecraft:water" || block.id.endsWith("_wall_sign")) lane.add(k);
  }
  const path = [start];
  const visited = new Set<string>();
  while (true) {
    const p = path.at(-1)!;
    visited.add(key(p));
    const onward: Vec3[] = [];
    for (const d of directions) {
      const n = add(p, DIR_VECTORS[d]);
      if (lane.has(key(n))) {
        if (!visited.has(key(n))) onward.push(n);
      } else if (!eq(n, channel.receiver)) {
        assert.ok(at(n), `leak at ${key(n)}`);
      }
    }
    if (eq(add(p, DIR_VECTORS.down), channel.receiver)) {
      assert.deepEqual(onward, []);
      break;
    }
    assert.equal(onward.length, 1, `branch or dead end at ${key(p)}`);
    path.push(onward[0]!);
  }
  assert.equal(visited.size, lane.size);
  let distance = 0;
  for (const [i, p] of path.entries()) {
    const prev = path[i - 1];
    const cell = at(p);
    if (cell?.id.endsWith("_wall_sign")) {
      const facing = cell.props["facing"] as Dir;
      assert.equal(cell.props["waterlogged"], false);
      assert.equal(at(add(p, DIR_VECTORS[OPPOSITE[facing]]))?.role, "wall");
      assert.equal(at(add(p, DIR_VECTORS.down))?.id, "minecraft:packed_ice");
      assert.equal(at(path[i + 1]!)?.id, "minecraft:water");
      const before = path[i - 2]!, after = path[i + 2]!;
      assert.equal(Math.max(Math.abs(before[0] - after[0]), Math.abs(before[2] - after[2])), 4);
    } else if (cell?.id === "minecraft:water") {
      if (prev) assert.ok(at(prev)?.id.endsWith("_wall_sign"));
      distance = 0;
    } else if (prev && p[1] < prev[1]) {
      assert.equal(p[1], prev[1] - 1);
      assert.equal(path[i + 1]![1], p[1], "no deep waterfalls");
      distance = 0;
    } else {
      assert.ok(++distance <= 7, `dry cell ${key(p)}`);
    }
  }
  return path;
}

describe("water path search", () => {
  it("routes past alternating barriers in all four directions with steps and supported dry joints", () => {
    for (const rotation of [0, 1, 2, 3] as const) {
      const turn = (p: Vec3) => rotateVec(p, rotation);
      const receiver = turn(sink);
      const blocked = new Set([key(receiver)]);
      for (let y = 0; y >= -2; y--) for (let z = 0; z <= 4; z++) {
        blocked.add(key(turn([6, y, -z])));
        blocked.add(key(turn([14, y, z])));
      }
      const world: RoutingWorld = {
        min: [-25, -3, -25], max: [25, 1, 25],
        occupied: (p) => blocked.has(key(p)),
        blockAt: (p) => eq(p, receiver) ? "minecraft:hopper" : undefined,
        pushTarget: () => undefined,
      };
      const find = () => planWaterChannel(world, start, receiver, {
        floor: B.of("bricks").withRole("floor"), wall: B.of("stone").withRole("wall"),
      });
      const channel = find();
      assert.ok(channel);
      assert.deepEqual(find(), channel);
      assert.equal(channel.bends, 4);
      assert.equal(channel.signs, 1);
      assert.equal(channel.drops, 2);
      for (const p of [...channel.clear, ...channel.blocks.map((b) => b.pos)]) assert.ok(!blocked.has(key(p)));
      const path = trace(channel);
      assert.equal(path.length, 31); // 20 forward, 8 sideways, 2 down, plus the inlet.
    }
  });

  it("moves a step to pass under an obstacle and keeps the lower floor free of obstacles", () => {
    const r = assembly("step", (c) => {
      const tap = c.block(B.hopper()).at([10, -2, 0]);
      c.block(M.frame).at([6, 0, 0]);
      c.keepClear([2, -2, 0]);
      c.route(start, tap.pos, { via: "water", margin: 0 });
    }).resolve();
    assert.deepEqual(runChecks(r).filter((d) => d.severity === "error" || ["waterfall", "leaky-water"].includes(d.code)), []);
    assert.equal(r.blocks.get("2,-1,0")?.block.role, "floor");
    assert.ok(r.clear.has("6,-1,0"));
    assert.equal(r.instances.get("WaterRoute#1")?.template.params["drops"], 1);
  });

  it("respects the detour margin, wall and floor reservations, and the complete layout box", () => {
    const build = (margin: number, obstruction: Vec3) => assembly("tight", (c) => {
      const tap = c.block(B.hopper()).at([10, -1, 0]);
      c.keepClear(obstruction);
      c.route(start, tap.pos, { via: "water", margin });
    });
    for (const p of [[5, 0, 0], [5, -1, 0], [5, 0, 1]] as const) {
      assert.equal(build(0, p).resolve().diagnostics[0]?.code, "route-failed");
      const room = build(2, p);
      assert.ok(room.resolve().instances.has("WaterRoute#1"));
      const tight = room.resolve({ layoutBox: { min: [-1, -1, -1], max: [11, 1, 1] } });
      assert.equal(tight.diagnostics[0]?.code, "route-failed");
      assert.equal(tight.blocks.size, 1, "failed search placed partial blocks");
    }
  });

  it("tries other input hoppers without extending the margin to a distant disabled one", () => {
    const build = (margin: number) => assembly("alternative", (c) => {
      const usable = c.block(B.hopper()).at([10, -1, 0]);
      const disabled = c.block(B.hopper().with({ enabled: false })).at([0, -1, 8]);
      c.input("in", [disabled, usable]);
      c.fill(M.frame, [5, 0, -4], [5, 0, 0]);
      c.route(start, c.port("in"), { via: "water", margin });
    }).resolve();
    assert.equal(build(0).diagnostics[0]?.code, "route-failed");
    const selected = build(2).instances.get("WaterRoute#1")!.ports.get("out")!;
    assert.deepEqual(selected.absCells, [[10, -1, 0]]);
  });
});

describe("water route interfaces", () => {
  it("keeps all deep taps on a long stream across dry joints", () => {
    const r = assembly("long", (c) => {
      const taps = [2, 11, 20, 29, 34].map((x) => c.block(B.hopper()).at([x, -1, 0]).pos);
      c.distribute(start, taps, { via: "water" });
    }).resolve();
    const channel = r.instances.get("WaterRoute#1")!;
    assert.equal(channel.template.params["signs"], 3);
    assert.equal(channel.template.params["bends"], 0);
    assert.equal(channel.ports.get("out")!.absCells.length, 5);
  });

  it("uses every overflow tap in order and refuses duplicate, shallow or locked taps", () => {
    const route = (x: number, enabled = true) => assembly("taps", (c) => {
      if (x !== 7) c.block(B.hopper().with({ enabled })).at([x, -1, 0]);
      c.block(B.hopper()).at([7, -1, 0]);
      c.distribute(start, [[x, -1, 0], [7, -1, 0]], { via: "water", margin: 0 });
    }).resolve();
    const ok = route(2);
    assert.deepEqual(ok.instances.get("WaterRoute#1")?.ports.get("out")?.absCells, [[2, -1, 0], [7, -1, 0]]);
    for (const blocked of [route(7), route(4), route(2, false)]) {
      assert.equal(blocked.diagnostics[0]?.code, "route-failed");
      assert.ok(!blocked.instances.has("WaterRoute#1"));
    }
  });
  function intake(above: BlockSpec | undefined, hopper = B.hopper()) {
    return assembly("inlet", (c) => {
      if (above) c.block(above).at([0, 1, 0]);
      else c.keepClear([0, 1, 0]); // The feeder can reserve its own fall path.
      const tap = c.block(hopper).at([5, -1, 0]);
      c.route(start, tap.pos, { via: "water", margin: 0 });
    }).resolve();
  }

  it("accepts loose drops and a downward dropper but rejects solid caps and hopper feeds", () => {
    assert.ok(intake(undefined).instances.has("WaterRoute#1"));
    assert.ok(intake(B.dropper().outputTo("down")).instances.has("WaterRoute#1"));
    for (const b of [B.stone(), B.hopper(), B.dropper().outputTo("east"), B.of("dispenser", { facing: "down" })]) {
      assert.equal(intake(b).diagnostics[0]?.code, "route-failed");
    }
    assert.equal(intake(undefined, B.hopper().with({ enabled: false })).diagnostics[0]?.code, "route-failed");
    assert.equal(intake(undefined, B.hopper().outputTo("west")).diagnostics[0]?.code, "route-failed");
  });

  it("rejects foreign feeds and a new floor that would conduct power to the receiver", () => {
    for (const [p, b] of [
      [[3, 1, 0], B.dropper().outputTo("down")],
      [[6, -1, 0], B.hopper().outputTo("west")],
      [[4, -2, 0], B.of("redstone_block")],
    ] as const) {
      const r = assembly("foreign", (c) => {
        c.block(b).at(p);
        const tap = c.block(B.hopper()).at([5, -1, 0]);
        c.route(start, tap.pos, { via: "water", margin: 0 });
      }).resolve();
      assert.equal(r.diagnostics[0]?.code, "route-failed");
    }
  });

  it("checks item ports and a requested load against one hopper in this environment", () => {
    const build = (minPerHour: number, item = "minecraft:stone", kind: "signal" | "items" = "items") =>
      assembly("load", (c) => {
        c.output("feed", start, { item, kind });
        c.input("sink", c.block(B.hopper()).at([5, -1, 0]), { item: "minecraft:stone" });
        c.route(c.port("feed"), c.port("sink"), { via: "water", minPerHour });
      }, { env: { ...VANILLA_26_3, hopperAmount: 2, hopperTransferTicks: 20 } }).resolve();
    const route = build(7_200).instances.get("WaterRoute#1")!.template;
    const rate = route.rates[0]!;
    assert.ok(rate.type === "passes" && rate.maxPerHour === 7_200 && rate.basis === "estimate");
    assert.equal(route.status, "unverified");
    for (const demand of [-1, NaN, 7_201, Infinity]) assert.equal(build(demand).diagnostics[0]?.code, "route-failed");
    assert.equal(build(1, "minecraft:sand").diagnostics[0]?.code, "route-failed");
    assert.equal(build(1, undefined, "signal").diagnostics[0]?.code, "route-failed");
  });

  it("rejects unsuitable channel materials before placing blocks", () => {
    for (const [role, id] of [
      ["wall", "minecraft:hopper"], ["floor", "minecraft:sand"],
      ["streamSign", "minecraft:oak_sign"], ["streamSign", "minecraft:stone_wall_sign"],
    ] as const) {
      const r = assembly("materials", (c) => {
        const tap = c.block(B.hopper()).at([10, -1, 0]);
        c.route(start, tap.pos, { via: "water" });
      }, { materials: { [role]: id } }).resolve();
      assert.equal(r.diagnostics[0]?.code, "route-failed");
    }
  });
});
