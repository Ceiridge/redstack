import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, M, type Palette, type ResolvedAssembly, type ResolvedBlock, type Vec3, applyDecor, assembly, buildBox, faceEdges, frontFace, key } from "./index.js";

const palette: Palette = {
  name: "test",
  description: "test",
  roles: { floor: { block: "minecraft:deepslate_tiles" }, frame: { block: "minecraft:polished_deepslate" }, accent: { block: "minecraft:waxed_cut_copper" } },
};
const added = (a: ResolvedAssembly): ResolvedBlock[] => [...a.blocks.values()].filter((b) => b.instanceId === "decor");
const lights = (a: ResolvedAssembly) => added(applyDecor(a, palette, { budget: 1 })).filter((b) => b.block.id.endsWith("lantern"));

const cells = (bs: readonly ResolvedBlock[]) => bs.map((b) => key(b.pos)).sort();
const sorted = (ps: readonly Vec3[]) => ps.map(key).sort();

/**
 * A wall at the back (z = 4, x 0 … 6, y 0 … 4) and a front at z = 0 that the operator at (3, 3, 0) is nearest to.
 * On the front face: a block at the corner (0, 0, 0), a chest at (6, 1, 0), a repeater behind (2, 4, 0) and a cell
 * kept clear at the corner (6, 4, 0). No floor and nothing to hang from near the operator: no lantern.
 */
const room = () =>
  assembly("room", (f) => {
    for (let x = 0; x <= 6; x++) for (let y = 0; y <= 4; y++) f.block(M.wall).at([x, y, 4]);
    f.block(M.wall).at([0, 0, 0]);
    f.block(B.chest()).at([6, 1, 0]);
    f.block(B.repeater(1).signalTowards("east")).at([2, 4, 1]);
    f.keepClear([6, 4, 0]);
    f.viewpoint([3, 3, 0], "operator");
  }).resolve();

describe("decoration: trim on the front face", () => {
  it("the front is the side the places people look are nearest to; most votes, then the smaller distance", () => {
    const box = { lo: [0, 0, 0] as Vec3, hi: [10, 3, 6] as Vec3 };
    assert.equal(frontFace(box, []), undefined);
    assert.equal(frontFace(box, [[5, 1, 0]])!.dir, "north");
    assert.equal(frontFace(box, [[9, 1, 3]])!.dir, "east");
    // Two votes for the west side beat one for the south side
    assert.equal(frontFace(box, [[0, 1, 2], [1, 1, 4], [5, 1, 6]])!.dir, "west");
    // One vote each: the smaller summed distance wins (west: 0 + 5, south: 4 + 2)
    assert.equal(frontFace(box, [[0, 1, 2], [5, 1, 4]])!.dir, "west");
    assert.equal(frontFace(box, [[1, 1, 2], [5, 1, 5]])!.dir, "south");
    assert.deepEqual(frontFace(box, [[10, 0, 3]]), { dir: "east", axis: 0, at: 10 });
  });

  it("a face's edges: bottom, the two sides between them, top; the corners on bottom and top", () => {
    const box = { lo: [0, 0, 0] as Vec3, hi: [2, 3, 5] as Vec3 };
    const e = faceEdges(box, { dir: "west", axis: 0, at: 0 });
    assert.deepEqual(sorted(e.bottom), sorted([0, 1, 2, 3, 4, 5].map((z): Vec3 => [0, 0, z])));
    assert.deepEqual(sorted(e.top), sorted([0, 1, 2, 3, 4, 5].map((z): Vec3 => [0, 3, z])));
    assert.deepEqual(sorted(e.sides), sorted([[0, 1, 0], [0, 2, 0], [0, 1, 5], [0, 2, 5]]));
    assert.deepEqual(sorted(e.corners), sorted([[0, 0, 0], [0, 3, 0], [0, 0, 5], [0, 3, 5]]));
  });

  it("frames the front's edge in free cells only: the frame block, the accent on the corners", () => {
    const plain = room();
    const d = applyDecor(plain, palette, { budget: 1 });
    const box = buildBox(plain);
    assert.deepEqual(box, { lo: [0, 0, 0], hi: [6, 4, 4] });
    const trim = added(d);
    // Bottom: all but the built corner. Sides: x = 0 whole; at x = 6 the chest, nothing on it, the cell above that.
    // Top: not beside the repeater at (2, 4, 1), not in the cell kept clear.
    const expected: Vec3[] = [
      [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0], [5, 0, 0], [6, 0, 0],
      [0, 1, 0], [0, 2, 0], [0, 3, 0], [6, 3, 0],
      [0, 4, 0], [1, 4, 0], [3, 4, 0], [4, 4, 0], [5, 4, 0],
    ];
    assert.deepEqual(cells(trim), sorted(expected));
    for (const b of trim) {
      const corner = (b.pos[0] === 0 || b.pos[0] === 6) && (b.pos[1] === 0 || b.pos[1] === 4);
      assert.equal(b.block.id, corner ? "minecraft:waxed_cut_copper" : "minecraft:polished_deepslate", key(b.pos));
      assert.equal(b.block.role, corner ? "accent" : "frame");
    }
    // Everything that was there is unchanged
    for (const [k, b] of plain.blocks) assert.equal(d.blocks.get(k), b);
    assert.match(d.diagnostics.at(-1)!.message, /trim on the north face: 15/);
  });

  it("stays within the budget and grows edge by edge from the bottom, each edge whole or not at all", () => {
    const plain = room();
    // 39 blocks: 20 % allows 8, enough for the bottom (6) but not the sides as well (4 more)
    assert.deepEqual(cells(added(applyDecor(plain, palette, { budget: 0.2 }))), sorted([1, 2, 3, 4, 5, 6].map((x): Vec3 => [x, 0, 0])));
    // 10 % (4 blocks): the bottom does not fit, and the sides do not go on without it
    assert.equal(added(applyDecor(plain, palette)).length, 0);
    // 30 % (12): bottom and sides, not the top (5 more)
    assert.equal(added(applyDecor(plain, palette, { budget: 0.3 })).length, 10);
  });

  it("keeps away from what a block could disturb: redstone, sculk sensors, sticky blocks, containers below", () => {
    const a = assembly("t", (f) => {
      for (let x = 0; x <= 8; x++) f.block(M.wall).at([x, 0, 3]);
      f.block(M.wall).at([8, 2, 3]);
      f.block(B.of("minecraft:honey_block")).at([2, 0, 1]);
      f.block(B.of("minecraft:sculk_sensor")).at([4, 0, 1]);
      f.block(B.of("minecraft:observer", { facing: "up" })).at([6, 0, 1]);
      f.block(B.hopper()).at([8, 0, 0]);
      f.viewpoint([4, 1, 0], "operator");
    }).resolve();
    const trim = cells(added(applyDecor(a, palette, { budget: 1 })));
    for (const k of ["2,0,0", "4,0,0", "6,0,0", "7,0,0", "8,1,0"]) assert.ok(!trim.includes(k), `${k} is next to a honey block, a sensor, an observer or a hopper, or on a hopper`);
    assert.ok(trim.includes("0,0,0") && trim.includes("3,0,0"), "free cells of the bottom edge get the trim");
  });
});

describe("decoration: lanterns", () => {
  it("hang under a full block where nothing can carry one", () => {
    // A ceiling over the operator, nothing under the cells around them
    const a = assembly("t", (f) => {
      for (let x = 0; x <= 6; x++) for (let z = 0; z <= 6; z++) f.block(M.wall).at([x, 3, z]);
      f.block(M.wall).at([0, 0, 0]);
      f.viewpoint([3, 2, 3], "operator");
    }).resolve();
    const l = lights(a);
    assert.equal(l.length, 1);
    assert.equal(l[0]!.block.props["hanging"], true);
    assert.equal(l[0]!.pos[1], 2);
    assert.equal(a.blocks.get(key([l[0]!.pos[0], 3, l[0]!.pos[2]]))?.block.id, "minecraft:stone");
  });

  it("stand on a block where one can", () => {
    const a = assembly("t", (f) => {
      for (let x = 0; x <= 6; x++) for (let z = 0; z <= 6; z++) f.block(M.floor).at([x, 0, z]);
      f.block(M.wall).at([0, 2, 0]);
      f.viewpoint([3, 1, 3], "operator");
    }).resolve();
    const l = lights(a);
    assert.equal(l.length, 1);
    assert.deepEqual(l[0]!.block.props, {});
  });

  it("stand on the ground under the build's lowest layer: the room is dug into it", () => {
    const a = assembly("t", (f) => {
      f.block(M.wall).at([0, 0, 0]);
      f.block(M.wall).at([6, 3, 6]);
      f.viewpoint([3, 0, 3], "operator");
    }).resolve();
    const l = lights(a);
    assert.equal(l.length, 1);
    assert.equal(l[0]!.pos[1], 0);
    assert.deepEqual(l[0]!.block.props, {});
  });

  it("never stand on or beside a slime or honey block: a flying machine would drag them along", () => {
    // The only blocks near the operator are sticky
    const a = assembly("t", (f) => {
      f.block(B.of("minecraft:honey_block")).at([1, 0, 3]);
      f.block(B.of("minecraft:slime_block")).at([5, 0, 3]);
      f.block(M.wall).at([0, 2, 0]);
      // Two layers of air under them: no ground within reach
      f.block(M.wall).at([6, -2, 6]);
      f.viewpoint([3, 1, 3], "operator");
    }).resolve();
    assert.deepEqual(lights(a), []);
  });
});
