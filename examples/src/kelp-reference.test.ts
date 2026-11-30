import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { DIR_VECTORS, type Dir, add, key } from "@redstack/core";
import { nucleationReader, readHopperMinecarts } from "@redstack/nucleation";

const directory = process.env["REDSTACK_BENCHMARKS"] ?? resolve(import.meta.dirname, "../benchmarks");
const file = resolve(directory, "3504-smoker-dried-kelp-farm-ultra-compact.litematic");

test("ulmic's local 3504-smoker reference: count working faces, repeated decks and packing stations", {
  skip: existsSync(file) ? false : "Optional third-party schematic is not installed.",
}, () => {
  const bytes = readFileSync(file);
  const blocks = nucleationReader.read(bytes, "litematic");
  assert.deepEqual([0, 1, 2].map((axis) => {
    const coords = blocks.map((b) => b.pos[axis]!);
    return Math.max(...coords) - Math.min(...coords) + 1;
  }), [35, 30, 45]);
  const incoming = new Map<string, number>();
  for (const { block, pos } of blocks) {
    if (!block.startsWith("minecraft:hopper[")) continue;
    const facing = /facing=(\w+)/.exec(block)?.[1] as Dir;
    const target = key(add(pos, DIR_VECTORS[facing]));
    incoming.set(target, 1 + (incoming.get(target) ?? 0));
  }
  const ofKind = (id: string) => blocks.filter((b) => b.block.split("[")[0] === `minecraft:${id}`);
  assert.equal(ofKind("kelp").length + ofKind("kelp_plant").length, 0);
  const smokers = ofKind("smoker");
  const presses = ofKind("crafter");
  for (let deck = 0; deck < 6; deck++) {
    const floor = smokers.filter((b) => b.pos[1] === deck * 4 + 1);
    for (let bank = 0; bank < 8; bank++) {
      assert.equal(floor.filter((b) => b.pos[0] === 4 * bank + 1).length, 36);
      assert.equal(floor.filter((b) => b.pos[0] === 4 * bank + 2).length, 37);
    }
    assert.equal(presses.filter((b) => b.pos[1] === deck * 4).length, 8);
  }
  assert.equal(smokers.length, 3504);
  assert.equal(presses.length, 48);
  assert.ok(presses.every((b) => incoming.get(key(b.pos)) === 2));
  const boxes = ofKind("shulker_box");
  assert.equal(boxes.length, 4);
  assert.ok(boxes.every((b) => incoming.get(key(b.pos)) === 3));
  assert.equal(readHopperMinecarts(bytes, "litematic").length, 0);
});
