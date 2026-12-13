import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { deflateSync } from "node:zlib";
import { parseNbt, readRegionBlocks } from "./nbt.js";

/** A minimal NBT writer for the tests: compounds, lists, strings, ints, bytes and long arrays */
type W = { t: 1; v: number } | { t: 3; v: number } | { t: 8; v: string } | { t: 9; e: number; v: W[] } | { t: 10; v: Record<string, W> } | { t: 12; v: bigint[] };
function write(root: Record<string, W>): Buffer {
  const out: number[] = [];
  const u16 = (n: number) => out.push((n >> 8) & 255, n & 255);
  const i32 = (n: number) => out.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const str = (s: string) => {
    const b = Buffer.from(s, "utf8");
    u16(b.length);
    out.push(...b);
  };
  const payload = (w: W): void => {
    if (w.t === 1) out.push(w.v & 255);
    else if (w.t === 3) i32(w.v);
    else if (w.t === 8) str(w.v);
    else if (w.t === 9) {
      out.push(w.e);
      i32(w.v.length);
      for (const x of w.v) payload(x);
    } else if (w.t === 10) {
      for (const [k, x] of Object.entries(w.v)) {
        out.push(x.t);
        str(k);
        payload(x);
      }
      out.push(0);
    } else {
      i32(w.v.length);
      for (const l of w.v) {
        const b = Buffer.alloc(8);
        b.writeBigInt64BE(BigInt.asIntN(64, l));
        out.push(...b);
      }
    }
  };
  out.push(10);
  str("");
  payload({ t: 10, v: root });
  return Buffer.from(out);
}

const S = (v: string): W => ({ t: 8, v });
const C = (v: Record<string, W>): W => ({ t: 10, v });

describe("NBT and region files", () => {
  it("parses compounds, lists and numbers", () => {
    const nbt = parseNbt(write({ a: { t: 3, v: -5 }, b: S("x"), c: { t: 9, e: 8, v: [S("p"), S("q")] } }));
    assert.deepEqual(nbt, { a: -5, b: "x", c: ["p", "q"] });
  });

  it("reads blocks from a 26.3 region file: plain-string and mixed palettes", () => {
    // One section at y 0 … 15 of chunk (0,0): 4 bits per entry, 16 entries per long. The palette mixes a state
    // without properties ({"": id}) and one with ({id, properties}), as 26.3 writes it.
    const palette: W = { t: 9, e: 10, v: [C({ "": S("minecraft:air") }), C({ id: S("minecraft:observer"), properties: C({ facing: S("west") }) }), C({ "": S("minecraft:stone") })] };
    const data = new Array<bigint>(256).fill(0n);
    // index = y·256 + z·16 + x: (1,2,3) → observer (1), (0,0,0) → stone (2)
    const set = (x: number, y: number, z: number, v: number) => {
      const i = (y << 8) | (z << 4) | x;
      data[i >> 4] = data[i >> 4]! | (BigInt(v) << BigInt((i & 15) * 4));
    };
    set(1, 2, 3, 1);
    set(0, 0, 0, 2);
    const plain: W = { t: 9, e: 8, v: [S("minecraft:air")] };
    const chunk = write({
      sections: {
        t: 9,
        e: 10,
        v: [C({ Y: { t: 1, v: 0 }, block_states: C({ palette, data: { t: 12, v: data } }) }), C({ Y: { t: 1, v: 1 }, block_states: C({ palette: plain }) })],
      },
    });
    const body = deflateSync(chunk);
    const file = Buffer.alloc(8192 + 4096 * Math.ceil((body.length + 5) / 4096));
    file.writeUInt8(2, 2); // chunk (0,0): sector 2, …
    file.writeUInt8(Math.ceil((body.length + 5) / 4096), 3);
    file.writeUInt32BE(body.length + 1, 8192);
    file.writeUInt8(2, 8196); // zlib
    body.copy(file, 8197);
    const dir = mkdtempSync(join(tmpdir(), "redstack-region-"));
    writeFileSync(join(dir, "r.0.0.mca"), file);
    const blocks = readRegionBlocks(dir, [0, 0, 0], [3, 20, 3]);
    assert.equal(blocks.get("1,2,3"), "minecraft:observer[facing=west]");
    assert.equal(blocks.get("0,0,0"), "minecraft:stone");
    assert.equal(blocks.size, 2);
  });

  it("fails on a region folder that does not exist instead of reading an empty world", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "redstack-region-")), "missing");
    assert.throws(() => readRegionBlocks(dir, [0, 0, 0], [3, 20, 3]), /No region folder.*REDSTACK_WORLD_DIR/);
  });
});

describe("itemSnbt", () => {
  // A scenario drops worn shears onto a plate ("minecraft:shears[damage=236]"); the id alone would be no item at all
  it("turns command-syntax components into an item entity's components", async () => {
    const { itemSnbt } = await import("./index.js");
    assert.equal(itemSnbt("minecraft:shears", 1), '{id:"minecraft:shears",count:1}');
    assert.equal(itemSnbt("minecraft:shears[damage=236]", 1), '{id:"minecraft:shears",count:1,components:{"minecraft:damage":236}}');
    assert.throws(() => itemSnbt("minecraft:shears[damage]", 1), /no value/);
  });
});
