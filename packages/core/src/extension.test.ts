import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly, extension } from "./index.js";

it("detects changed contents, reports replaced inventories and rejects a bad repeat", () => {
  const make = (n: number) => assembly("store", f => {
    for (let x = 0; x < n; x++) f.block(B.chest().containing(["minecraft:stone", x === n - 1 ? 2 : 1])).at([x, 0, 0]);
  });
  const e = extension(make(1), make(2));
  assert.equal(e.replace, "All");
  assert.deepEqual(e.inventories, [[0, 0, 0]]);
  e.verify(make(2).resolve(), make(3).resolve(), [1, 0, 0]);
  assert.throws(() => e.verify(make(2).resolve(), make(3).resolve()), /mismatch/);
});

it("refuses to promise removal outside the exported block bounds", () => {
  const at = (x: number) => assembly("move", f => f.block(B.stone()).at([x, 0, 0]));
  assert.throws(() => extension(at(0), at(1)), /mismatch/);
});
