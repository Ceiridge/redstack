import assert from "node:assert/strict";
import { it } from "node:test";
import { assembly, B, placementConflicts, type Vec3 } from "./index.js";

it("allows a shared wall and empty space, but not blocks in another farm's reserved path", () => {
  const origin: Vec3 = [-100, 64, 32];
  const aisle = (name: string) => assembly(name, c => {
    c.block(B.stone()).at([0, 0, 0]);
    c.keepClear([0, 1, 0], [0, 2, 0]);
  }).resolve();
  const a = { assembly: aisle("A"), origin };
  const b = { assembly: aisle("B"), origin };
  assert.deepEqual(placementConflicts([a, b]), []);
  const conflicts = placementConflicts([a, b, { assembly: aisle("C"), origin: [-100, 65, 32] }]);
  assert.deepEqual(conflicts.map(c => c.instances), [["A", "C"], ["B", "C"]]);
  assert.deepEqual(conflicts[0]!.at, [-100, 65, 32]);
});

it("keeps labels accessible and reports only one collision per pair", () => {
  const origin: Vec3 = [0, 80, 0];
  const bin = assembly("bin", c => {
    c.block(B.chest()).at([0, 0, 0]);
    c.label([0, 0, 0], "minecraft:paper");
  }).resolve();
  const at = bin.frames![0]!.at;
  const wall = assembly("wall", c => { c.block(B.stone()).at(at); }).resolve();
  const duplicate = { ...bin, name: "duplicate" };
  assert.equal(placementConflicts([{ assembly: bin, origin }, { assembly: duplicate, origin }]).length, 1);
  const conflict = placementConflicts([{ assembly: bin, origin }, { assembly: wall, origin }]);
  assert.match(conflict[0]!.message, /frame/);
});
