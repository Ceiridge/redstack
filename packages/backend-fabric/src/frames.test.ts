import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { summonFrame } from "./index.js";

describe("item frames on the test server", () => {
  it("summons a frame where the schematic has it: in its cell, against its block, with its item", () => {
    const cmd = summonFrame({ at: [1, 2, 3], facing: "east", item: "minecraft:pumpkin", on: [0, 2, 3], labels: [[0, 2, 3]], instanceId: "x" }, [100, 64, 200]);
    // The entity sits 1/16 thick against the block west of its cell (ItemFrame#createBoundingBox); Facing east = 5
    assert.equal(cmd, 'summon minecraft:item_frame 101.03125 66.5 203.5 {Facing:5b,block_pos:[I;101,66,203],Item:{id:"minecraft:pumpkin",count:1},Fixed:0b}');
  });
});
