import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIR_VECTORS, type Dir, type ResolvedAssembly, type Vec3, add, assembly, key, runChecks } from "@redstack/core";
import { registry } from "@redstack/nucleation";
import { KelpStemRow, SMOKERS_PER_LINE, STEMS_PER_GROUP, SmokerBank, SmokerStack, stemZ } from "./index.js";

const at = (r: ResolvedAssembly, p: Vec3) => r.blocks.get(key(p))?.block;
const isWater = (r: ResolvedAssembly, p: Vec3) => {
  const b = at(r, p);
  return !!b && (b.id === "minecraft:water" || b.props["waterlogged"] === true || /kelp/.test(b.id));
};
const errors = (r: ResolvedAssembly) => runChecks(r, { registry }).filter((d) => d.severity === "error");

describe("KelpStemRow", () => {
  it("leaves a joint slice after every group of stems", () => {
    assert.deepEqual([0, 6, 7, 13, 14].map(stemZ), [0, 6, 8, 14, 16]);
    assert.equal(STEMS_PER_GROUP, 7);
  });

  for (const stems of [1, 7, 9, 14]) {
    it(`${stems} stems: valid blocks, one dispenser per side and stem`, () => {
      const r = assembly("row", (c) => void c.add(KelpStemRow, { stems }).at([0, 0, 0])).resolve();
      assert.deepEqual(errors(r), []);
      const dispensers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:dispenser");
      assert.equal(dispensers.length, 2 * stems);
      for (const d of dispensers) {
        // Each dispenser faces the stem and has a hopper feeding it from outside
        const facing = d.block.props["facing"] as Dir;
        assert.match(at(r, add(d.pos, DIR_VECTORS[facing]))!.id, /kelp/);
        const feeder = at(r, add(d.pos, [-DIR_VECTORS[facing][0], 0, 0]))!;
        assert.equal(feeder.id, "minecraft:hopper");
        assert.equal(feeder.props["facing"], facing);
      }
    });
  }

  it("keeps every dosing-lane cell away from the kelp (kelp counts as a water source)", () => {
    const r = assembly("row", (c) => void c.add(KelpStemRow, { stems: 14 }).at([0, 0, 0])).resolve();
    for (const b of r.blocks.values()) {
      if (!/kelp/.test(b.block.id)) continue;
      for (const dx of [-1, 1]) {
        const side = at(r, add(b.pos, [dx, 0, 0]));
        assert.ok(!side || !isWater(r, add(b.pos, [dx, 0, 0])), `water beside the stem at ${key(b.pos)}`);
      }
    }
  });

  it("keeps the kelp stream on a solid floor (flowing water does not spread over water)", () => {
    const r = assembly("row", (c) => void c.add(KelpStemRow, { stems: 14 }).at([0, 0, 0])).resolve();
    const stream = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:water" && b.pos[0] === 2 && b.pos[1] > 10);
    assert.ok(stream.length >= 3);
    for (const s of stream) assert.ok(!isWater(r, add(s.pos, [0, -1, 0])), `water under the stream source at ${key(s.pos)}`);
  });
});

describe("SmokerBank", () => {
  for (const cells of [12, 24, 31]) {
    it(`${cells} cells: every output line ends in a crafter beside the bank`, () => {
      const r = assembly("bank", (c) => void c.add(SmokerBank, { cells }).at([0, 0, 0])).resolve();
      assert.deepEqual(errors(r), []);
      const smokers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker");
      assert.equal(smokers.length, 2 * cells);
      const crafters = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:crafter");
      assert.equal(crafters.length, 2 * Math.ceil(cells / SMOKERS_PER_LINE));
      // Follow every output hopper to its crafter, at most one line long
      for (const s of smokers) {
        let p = add(s.pos, [0, -1, 0]);
        for (let step = 0; ; step++) {
          const b = at(r, p)!;
          if (b.id === "minecraft:crafter") break;
          assert.equal(b.id, "minecraft:hopper", `line from ${key(s.pos)} breaks at ${key(p)}`);
          assert.ok(step < SMOKERS_PER_LINE);
          p = add(p, DIR_VECTORS[b.props["facing"] as Dir]);
        }
      }
    });
  }

});

describe("SmokerStack", () => {
  for (const layers of [1, 2, 3, 6]) {
    it(`${layers} layers: valid blocks; every smoker feeds a line that ends in a crafter, every crafter a column`, () => {
      const r = assembly("stack", (c) => void c.add(SmokerStack, { layers }).at([0, 0, 0])).resolve();
      assert.deepEqual(errors(r), []);
      const all = [...r.blocks.values()];
      assert.equal(all.filter((b) => b.block.id === "minecraft:smoker").length, 24 * layers);
      for (const s of all.filter((b) => b.block.id === "minecraft:smoker")) {
        let p = add(s.pos, [0, -1, 0]);
        for (let step = 0; ; step++) {
          const b = at(r, p)!;
          if (b.id === "minecraft:crafter") break;
          assert.equal(b.id, "minecraft:hopper", `line from ${key(s.pos)} breaks at ${key(p)}`);
          assert.ok(step < SMOKERS_PER_LINE);
          p = add(p, DIR_VECTORS[b.props["facing"] as Dir]);
        }
        // The crafter faces a column hopper that leads down to the bottom
        const facing = String(at(r, p)!.props["orientation"]).split("_")[0] as Dir;
        let q = add(p, DIR_VECTORS[facing]);
        while (at(r, q)?.id === "minecraft:hopper") q = add(q, DIR_VECTORS[at(r, q)!.props["facing"] as Dir]);
        assert.equal(q[1], -4 * (layers - 1) - 3, `column from ${key(p)} ends at ${key(q)}`);
      }
    });
  }

  it("drops each layer's surplus into the next layer's inlet and passes fuel down", () => {
    const r = assembly("stack", (c) => void c.add(SmokerStack, { layers: 3 }).at([0, 0, 0])).resolve();
    for (const k of [1, 2]) {
      // Pocket far cell of layer k lies under the drop of layer k-1
      const z = k % 2 === 1 ? 12 : -1;
      assert.equal(at(r, [4, -4 * k + 2, z])?.id, "minecraft:water");
      for (const y of [-4 * k + 4, -4 * k + 3]) assert.equal(at(r, [4, y, z]), undefined);
      // Transfer: hopper under the upper layer's last branch, into the lower layer's first fuel hopper
      const zt = k % 2 === 1 ? 11 : 0;
      for (const ox of [-1, 2]) {
        assert.equal(at(r, [ox, -4 * k + 3, zt])?.props["facing"], "down");
        assert.equal(at(r, [ox, -4 * k + 2, zt])?.props["facing"], "down");
      }
    }
  });
});
