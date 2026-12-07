import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ResolvedAssembly, formatBlock } from "@redstack/core";
import { PITCH, nameTagHub } from "./name-tag-hub.js";
import { addCellSlice } from "./name-tag-hub-add-cell.js";

const cells = (r: ResolvedAssembly) => new Map([...r.blocks].map(([k, b]) => [k, formatBlock(b.block)]));

/** Litematica's "Replace: All": every cell of the slice's box is set, air included */
function paste(target: Map<string, string>, slice: Map<string, string>, dx: number) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const k of slice.keys()) k.split(",").map(Number).forEach((v, i) => { lo[i] = Math.min(lo[i]!, v); hi[i] = Math.max(hi[i]!, v); });
  for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
    const v = slice.get(`${x},${y},${z}`);
    if (v) target.set(`${x + dx},${y},${z}`, v);
    else target.delete(`${x + dx},${y},${z}`);
  }
}

describe("name tag hub: one more cell", () => {
  const general = cells(addCellSlice(2).resolve());
  for (const n of [2, 3, 4]) {
    it(`turns ${n} cells into ${n + 1} with the general slice, pasted ${PITCH * (n - 2)} blocks further east`, () => {
      const got = cells(nameTagHub(n).resolve());
      paste(got, general, PITCH * (n - 2));
      const want = cells(nameTagHub(n + 1).resolve());
      assert.deepEqual([...new Set([...got.keys(), ...want.keys()])].filter((k) => got.get(k) !== want.get(k)), []);
    });
  }
  it("turns 1 cell into 2 with its own slice", () => {
    const got = cells(nameTagHub(1).resolve());
    paste(got, cells(addCellSlice(1).resolve()), 0);
    const want = cells(nameTagHub(2).resolve());
    assert.deepEqual([...new Set([...got.keys(), ...want.keys()])].filter((k) => got.get(k) !== want.get(k)), []);
  });
});
