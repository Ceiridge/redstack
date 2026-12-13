import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ResolvedAssembly, type Vec3, assembly, key } from "@redstack/core";
import { BubbleLift, FastShulkerLoader } from "./index.js";

const at = (r: ResolvedAssembly, p: Vec3) => r.blocks.get(key(p))?.block;

describe("BubbleLift options", () => {
  it("entrySide front: the entry joint under the top run; cage false: no walls around the gate's drop cell", () => {
    const r = assembly("lift", (c) => void c.add(BubbleLift, { height: 5, exit: "gate", entry: "joint", entrySide: "front", cage: false }).at([0, 0, 0])).resolve();
    assert.match(at(r, [1, 1, 0])!.id, /sign/);
    assert.equal(at(r, [1, 0, 0])?.id, "minecraft:packed_ice");
    assert.match(at(r, [0, 1, -1])!.id, /glass/);
    assert.equal(at(r, [3, 4, 1]), undefined);
    assert.deepEqual(r.instances.get("BubbleLift#1")!.ports.get("in")!.absCells, [[1, 1, 0]]);
  });

  it("into north: the top hopper fills a container beside it", () => {
    const r = assembly("lift", (c) => void c.add(BubbleLift, { height: 6, into: "north" }).at([0, 0, 0])).resolve();
    assert.equal(at(r, [2, 5, 0])?.props["facing"], "north");
    assert.deepEqual(r.instances.get("BubbleLift#1")!.ports.get("out")!.absCells, [[2, 5, -1]]);
  });
});

describe("FastShulkerLoader fallTo", () => {
  it("fallTo 1 leaves the cell under the gap to the caller; 2 keeps it free", () => {
    const loader = (fallTo: number) => assembly("l", (c) => void c.add(FastShulkerLoader, { drop: true, fallTo }).at([0, 0, 0])).resolve();
    assert.ok(loader(2).clear.has("0,-2,0"));
    assert.ok(!loader(1).clear.has("0,-2,0"));
    assert.ok(loader(1).clear.has("0,-1,0"));
    assert.deepEqual(loader(1).instances.get("FastShulkerLoader#1")!.ports.get("out")!.absCells, [[0, -2, 0]]);
    assert.throws(() => loader(3), /fallTo/);
  });
});
