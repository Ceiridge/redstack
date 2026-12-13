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

  it("buffer 2: two barrels over every smoker, the lane four rows higher, the overflow falls at exitTo below the exit stream", () => {
    const r = assembly("bank", (c) => void c.add(SmokerBank, { cells: 14, buffer: 2, exit: true, exitTo: 7 }).at([0, 0, 0])).resolve();
    assert.deepEqual(errors(r), []);
    const smokers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker");
    assert.equal(smokers.length, 28);
    for (const s of smokers) {
      for (let y = 1; y <= 5; y++) assert.equal(at(r, add(s.pos, [0, y, 0]))?.id, y % 2 === 1 ? "minecraft:hopper" : "minecraft:barrel");
    }
    // Fuel entry columns from the lane's row down to the lines
    for (const [x, z] of [[-1, -1], [2, 0]] as const) for (let y = 2; y <= 6; y++) assert.equal(at(r, [x, y, z])?.props["facing"], "down", `fuel column ${x},${y},${z}`);
    // Exit: gates at the lane's row, the stream at y = 4 beside the last barrels, the drop at (7, 3, 14)
    assert.equal(at(r, [0, 6, 14])?.id, "minecraft:oak_fence_gate");
    assert.equal(at(r, [0, 4, 14])?.id, "minecraft:water");
    assert.equal(at(r, [0, 4, 13])?.id, "minecraft:barrel");
    assert.equal(at(r, [7, 3, 14]), undefined);
    assert.equal(at(r, [8, 3, 14])?.id !== undefined, true);
  });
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

  for (const buffer of [1, 2]) {
    it(`buffer ${buffer}: barrels between lane and smoker, layers ${4 + 2 * buffer} apart; drops and fuel still reach the next layer`, () => {
      const P = 4 + 2 * buffer;
      const ly = 2 + 2 * buffer;
      const r = assembly("stack", (c) => void c.add(SmokerStack, { layers: 3, cells: 10, buffer }).at([0, 0, 0])).resolve();
      assert.deepEqual(errors(r), []);
      const all = [...r.blocks.values()];
      const smokers = all.filter((b) => b.block.id === "minecraft:smoker");
      assert.equal(smokers.length, 60);
      assert.equal(all.filter((b) => b.block.id === "minecraft:barrel").length, 60 * buffer);
      // Above every smoker: input hopper, then barrel and hopper pairs, the top hopper right under the lane
      for (const s of smokers) {
        for (let y = 1; y <= 1 + 2 * buffer; y++) assert.equal(at(r, add(s.pos, [0, y, 0]))?.id, y % 2 === 1 ? "minecraft:hopper" : "minecraft:barrel", `column over ${key(s.pos)} at +${y}`);
        const lane = at(r, add(s.pos, [0, ly, 0]));
        assert.ok(!lane || /glass_pane|water/.test(lane.id), `lane over ${key(s.pos)}`);
      }
      for (const k of [1, 2]) {
        const z = k % 2 === 1 ? 10 : -1;
        // The pocket far cell of layer k lies right under the drop of layer k-1
        assert.equal(at(r, [4, -P * k + ly, z])?.id, "minecraft:water");
        assert.equal(at(r, [4, -P * k + ly + 1, z]), undefined);
        assert.equal(at(r, [4, -P * k + ly + 2, z]), undefined);
        // The transfer hopper hands the fuel to a hopper column as high as the barrels
        const zt = k % 2 === 1 ? 9 : 0;
        for (const ox of [-1, 2]) for (let y = -P * k + 2; y <= -P * (k - 1) - 1; y++) assert.equal(at(r, [ox, y, zt])?.props["facing"], "down", `fuel ${ox},${y},${zt}`);
      }
      // The block columns end below the bottom layer
      const bottomHoppers = all.filter((b) => b.block.id === "minecraft:hopper" && b.pos[1] === -P * 2 - 2);
      assert.equal(bottomHoppers.length, 4);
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
