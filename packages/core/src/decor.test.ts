import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, M, type Palette, type ResolvedAssembly, type ResolvedBlock, applyDecor, assembly, key } from "./index.js";

const palette: Palette = {
  name: "test",
  description: "test",
  roles: { floor: { block: "minecraft:deepslate_tiles" }, frame: { block: "minecraft:polished_deepslate" }, accent: { block: "minecraft:waxed_cut_copper" } },
};
const added = (a: ResolvedAssembly): ResolvedBlock[] => [...a.blocks.values()].filter((b) => b.instanceId === "decor");
const lights = (a: ResolvedAssembly) => added(applyDecor(a, palette, { budget: 1 })).filter((b) => b.block.id.endsWith("lantern"));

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
