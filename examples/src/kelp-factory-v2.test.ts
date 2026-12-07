import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ResolvedAssembly, formatBlock } from "@redstack/core";
import { kelpFactoryV2 } from "./kelp-factory-v2.js";
import addModule from "./kelp-factory-v2-add-module.js";

const cells = (r: ResolvedAssembly) => new Map([...r.blocks].map(([k, b]) => [k, formatBlock(b.block)]));

describe("kelp factory v2: one more module", () => {
  // Litematica's "Replace: All" sets every cell of the schematic's box, air included
  const slice = cells(addModule.resolve());
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const k of slice.keys()) k.split(",").map(Number).forEach((v, i) => { lo[i] = Math.min(lo[i]!, v); hi[i] = Math.max(hi[i]!, v); });

  for (const n of [1, 2]) {
    it(`turns ${n} modules into ${n + 1}, pasted ${16 * (n - 1)} blocks further east`, () => {
      const got = cells(kelpFactoryV2(n).resolve());
      const dx = 16 * (n - 1);
      for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
        const v = slice.get(`${x},${y},${z}`);
        if (v) got.set(`${x + dx},${y},${z}`, v);
        else got.delete(`${x + dx},${y},${z}`);
      }
      const want = cells(kelpFactoryV2(n + 1).resolve());
      const differ = [...new Set([...got.keys(), ...want.keys()])].filter((k) => got.get(k) !== want.get(k));
      assert.deepEqual(differ, []);
    });
  }
});
