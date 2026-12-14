import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly, component, groupCells, mirrored } from "./index.js";

it("keeps local groups and port aliases on rotated, mirrored and internal children", () => {
  const Part = component({ name: "Part" }, c => {
    const slot = c.block(B.chest()).at([2, 1, 0]);
    c.group("stock", [slot, slot]);
    c.input("in", slot);
  });
  const Pair = component({ name: "Pair" }, c => {
    c.add(Part).at([1, 0, 0]).group("feed", "in");
    c.add(Part).at([5, 0, 0]);
  });
  const a = assembly("line", f => f.add(mirrored(Pair)).rotated(1).at([10, 0, 0]).internal()).resolve();
  assert.deepEqual(groupCells(a, "stock"), [[10, 1, -3], [10, 1, -7]]);
  assert.deepEqual(groupCells(a, "feed"), [[10, 1, -3]]);
  assert.throws(() => groupCells(a, "missing"), /no cells/);
});
