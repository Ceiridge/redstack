import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIR_VECTORS, type Dir, type ResolvedAssembly, type Vec3, add, assembly, key, runChecks } from "@redstack/core";
import { registry } from "@redstack/nucleation";
import { SmokerPair, pairPathCells, pairStacksPerSmoker } from "./index.js";

const at = (r: ResolvedAssembly, p: Vec3) => r.blocks.get(key(p))?.block;
const errors = (r: ResolvedAssembly) => runChecks(r, { registry }).filter((d) => d.severity === "error");
const pair = (cells: number, tiers: number) => assembly("pair", (c) => void c.add(SmokerPair, { cells, tiers }).at([0, 0, 0])).resolve();
const facing = (r: ResolvedAssembly, p: Vec3) => at(r, p)?.props["facing"] as Dir | undefined;

/** Where items in the hopper at `p` can go next: the container it faces, and a hopper below that pulls from it */
function next(r: ResolvedAssembly, p: Vec3): Vec3[] {
  const out: Vec3[] = [];
  const f = facing(r, p);
  if (f) out.push(add(p, DIR_VECTORS[f]));
  const below = add(p, [0, -1, 0]);
  if (at(r, below)?.id === "minecraft:hopper") out.push(below);
  return out.filter((q) => /hopper|smoker|barrel|crafter/.test(at(r, q)?.id ?? ""));
}

function reach(r: ResolvedAssembly, from: Vec3): Set<string> {
  const seen = new Set<string>();
  const todo = [from];
  while (todo.length) {
    const p = todo.pop()!;
    if (seen.has(key(p))) continue;
    seen.add(key(p));
    const id = at(r, p)?.id;
    if (id === "minecraft:hopper") todo.push(...next(r, p));
    // A hopper under a barrel pulls from it
    else if (id === "minecraft:barrel" && at(r, add(p, [0, -1, 0]))?.id === "minecraft:hopper") todo.push(add(p, [0, -1, 0]));
  }
  return seen;
}

describe("SmokerPair", () => {
  for (const [cells, tiers] of [[1, 2], [5, 2], [12, 2], [10, 4]] as const) {
    it(`${cells} cells, ${tiers} tiers: valid, four smokers per cell, each under ${tiers} barrels with one intake hopper each`, () => {
      const r = pair(cells, tiers);
      assert.deepEqual(errors(r), []);
      const smokers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker");
      assert.equal(smokers.length, 4 * cells);
      for (const s of smokers) {
        const barrels = Array.from({ length: tiers }, (_, k): Vec3 => [s.pos[0], -2 * k - 1, s.pos[2]]);
        for (const b of barrels) {
          assert.equal(at(r, b)?.id, "minecraft:barrel", `barrel at ${key(b)}`);
          // The intake hopper beside it (towards the lane) points into it; the lane cell above that hopper is open water or pane
          const inward = s.pos[0] === 0 || s.pos[0] === 5 ? 1 : -1;
          const hopper = add(b, [inward, 0, 0]);
          assert.equal(at(r, hopper)?.id, "minecraft:hopper");
          assert.deepEqual(add(hopper, DIR_VECTORS[facing(r, hopper)!]), b);
        }
        // Kelp from the top barrel reaches the smoker's input slot (straight down)
        assert.ok(reach(r, [s.pos[0], -1, s.pos[2]]).has(key(s.pos)), `the column over ${key(s.pos)} reaches it`);
      }
    });
  }

  it("gives every inlet pocket a current: the cell under the gate is open, the source beside it", () => {
    const r = pair(5, 4);
    for (const [y, z] of [[0, -1], [-2, 5], [-4, -1], [-6, 5]] as const) {
      for (const [pocket, source] of [[3, 4], [5, 4]] as const) {
        assert.equal(at(r, [pocket, y, z]), undefined, `pocket (${pocket},${y},${z}) is open`);
        // The shared source is a waterlogged chest: a plain source cell between two pockets has no current, and items
        // that overshot the pocket stayed in it (Horizon, kelp-station-pocket-compact-20)
        assert.equal(at(r, [source, y, z])?.id, "minecraft:chest");
        assert.equal(at(r, [source, y, z])?.props["waterlogged"], true);
        assert.equal(at(r, [pocket, y - 1, z])?.id, "minecraft:packed_ice");
        // Water falling into the pocket would push items down, not west: nothing but a gate or the caller's lift above it
        if (y < 0) assert.equal(at(r, [pocket, y + 1, z])?.id, "minecraft:oak_fence_gate");
      }
    }
  });

  it("feeds every fuel branch from the coal column (U lines) and every smoker's blocks to the collection outlet", () => {
    const r = pair(7, 2);
    const S1 = -5;
    for (const x of [0, 8]) {
      const fed = reach(r, [x, 1, -1]);
      const branches = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper" && b.pos[1] === S1 - 1 && (x === 0 ? b.pos[0] <= 2 : b.pos[0] >= 6));
      assert.equal(branches.length, 2 * 7);
      for (const b of branches) assert.ok(fed.has(key(b.pos)), `branch ${key(b.pos)} gets coal`);
      // Never into a kelp input hopper
      assert.ok(![...fed].some((k) => k.startsWith(`${x},${S1},`) && k !== `${x},${S1},-1`));
    }
    const out = r.instances.get("SmokerPair#1")!.ports.get("out")!.absCells[0]!;
    for (const s of [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker")) {
      // Output hopper → line → crafter; the crafter's hopper in front → collection → the outlet
      const line = reach(r, add(s.pos, [0, -1, 0]));
      const crafter = [...line].map((k) => k.split(",").map(Number) as unknown as Vec3).find((p) => at(r, p)?.id === "minecraft:crafter")!;
      assert.ok(crafter, `smoker ${key(s.pos)} reaches a crafter`);
      const front = add(crafter, DIR_VECTORS[String(at(r, crafter)!.props["orientation"]).split("_")[0] as Dir]);
      // The collection's last hopper, which points into the outlet cell
      assert.ok(reach(r, front).has(key(add(out, [0, 0, 1]))), `crafter ${key(crafter)} reaches the outlet`);
    }
  });

  it("holds 80 stacks per smoker with two tiers and rejects shapes it cannot build", () => {
    assert.equal(pairStacksPerSmoker(2), 80);
    assert.equal(pairStacksPerSmoker(4), 154);
    assert.deepEqual(pairPathCells(10, 2), { water: 34, lift: 7 });
    assert.throws(() => pair(13, 2), /cells must be/);
    assert.throws(() => pair(5, 3), /even number/);
  });
});
