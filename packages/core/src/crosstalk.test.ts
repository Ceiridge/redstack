import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type CrosstalkBlock, type CrosstalkWorld, crosstalkAround, findCrosstalk } from "./crosstalk.js";
import { type Vec3, key } from "./geometry.js";

const world = (blocks: CrosstalkBlock[], signal: Array<[string, Vec3]> = []): CrosstalkWorld => {
  const at = new Map(blocks.map((b) => [key(b.pos), b]));
  const ports = new Set(signal.map(([id, c]) => `${id}@${key(c)}`));
  return { at: (p) => at.get(key(p)), onSignalPort: (id, c) => ports.has(`${id}@${key(c)}`) };
};
const b = (instanceId: string, pos: Vec3, id: string, props: Record<string, string> = {}): CrosstalkBlock => ({ pos, instanceId, block: { id: `minecraft:${id}`, props } });

describe("crosstalk rules", () => {
  // A's dust lies on stone; the stone is powered, and so is whatever reacts beside it
  const dust = b("A", [0, 1, 0], "redstone_wire");
  const stone = b("A", [0, 0, 0], "stone");

  it("finds a foreign hopper beside a block another part's dust powers", () => {
    const hopper = b("B", [1, 0, 0], "hopper", { facing: "down" });
    const w = world([dust, stone, hopper]);
    for (const at of [dust, stone, hopper]) {
      assert.deepEqual(crosstalkAround(w, at).map((c) => [c.kind, c.a.instanceId, c.b.instanceId]), [["conductor", "A", "B"]], `seen from ${key(at.pos)}`);
    }
    // The check leaves conductor paths to the layout search: hand-made designs use them on purpose
    assert.deepEqual(findCrosstalk(w, [dust, stone, hopper]), []);
  });

  it("ignores the part's own hopper, a declared signal input and dust beside a weakly powered block", () => {
    assert.deepEqual(crosstalkAround(world([dust, stone, b("A", [1, 0, 0], "hopper")]), dust), []);
    const hopper = b("B", [1, 0, 0], "hopper");
    assert.deepEqual(crosstalkAround(world([dust, stone, hopper], [["B", [0, 0, 0]]]), dust), [], "B takes its signal at the stone");
    // Dust beside the stone, not under the dust (that would join the two)
    const side = b("A", [-1, 0, 0], "redstone_wire");
    const other = b("B", [1, 0, 0], "redstone_wire");
    const w = world([side, b("A", [-1, -1, 0], "glass"), stone, other, b("B", [1, -1, 0], "glass")]);
    assert.deepEqual(crosstalkAround(w, side), [], "dust powers the stone only weakly");
  });

  it("finds dust beside a block a repeater powers strongly", () => {
    const repeater = b("A", [0, 0, 1], "repeater", { facing: "south" }); // input from the south, output north into the stone
    const other = b("B", [-1, 0, 0], "redstone_wire");
    assert.deepEqual(crosstalkAround(world([repeater, stone, other]), other).map((c) => c.kind), ["conductor"]);
  });

  it("finds a foreign hopper that lone dust points into", () => {
    const glassDust = [b("A", [0, 0, 0], "glass"), dust];
    const hopper = b("B", [1, 1, 0], "hopper");
    const w = world([...glassDust, hopper]);
    assert.deepEqual(crosstalkAround(w, hopper).map((c) => c.kind), ["touch"]);
    assert.equal(findCrosstalk(w, [...glassDust, hopper]).length, 1);
  });
});
