/** NBT and region files of the test server's world, to read a whole area without a command per block. */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, inflateSync } from "node:zlib";

export type NbtValue = number | bigint | string | NbtValue[] | { [key: string]: NbtValue } | Int8Array | Int32Array | BigInt64Array;

/** Parses uncompressed big-endian NBT: the root compound's payload. */
export function parseNbt(buf: Uint8Array): { [key: string]: NbtValue } {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 0;
  const str = () => {
    const n = view.getUint16(p);
    p += 2;
    const s = new TextDecoder().decode(buf.subarray(p, p + n));
    p += n;
    return s;
  };
  const payload = (type: number): NbtValue => {
    switch (type) {
      case 1: return view.getInt8(p++);
      case 2: { const v = view.getInt16(p); p += 2; return v; }
      case 3: { const v = view.getInt32(p); p += 4; return v; }
      case 4: { const v = view.getBigInt64(p); p += 8; return v; }
      case 5: { const v = view.getFloat32(p); p += 4; return v; }
      case 6: { const v = view.getFloat64(p); p += 8; return v; }
      case 7: { const n = view.getInt32(p); p += 4; const v = Int8Array.from(buf.subarray(p, p + n)); p += n; return v; }
      case 8: return str();
      case 9: {
        const t = view.getInt8(p++);
        const n = view.getInt32(p);
        p += 4;
        return Array.from({ length: n }, () => payload(t));
      }
      case 10: {
        const o: { [key: string]: NbtValue } = {};
        for (;;) {
          const t = view.getInt8(p++);
          if (t === 0) return o;
          const k = str();
          o[k] = payload(t);
        }
      }
      case 11: { const n = view.getInt32(p); p += 4; const v = new Int32Array(n); for (let i = 0; i < n; i++, p += 4) v[i] = view.getInt32(p); return v; }
      case 12: { const n = view.getInt32(p); p += 4; const v = new BigInt64Array(n); for (let i = 0; i < n; i++, p += 8) v[i] = view.getBigInt64(p); return v; }
      default: throw new Error(`NBT: unknown tag type ${type} at byte ${p}.`);
    }
  };
  const root = view.getInt8(p++);
  if (root !== 10) throw new Error("NBT: the root is not a compound.");
  str();
  return payload(10) as { [key: string]: NbtValue };
}

/**
 * A block state in a chunk palette. Before 26.x: {Name, Properties}. In 26.3: a plain string when no state in the
 * palette has properties; otherwise a mixed list, where a state without properties is wrapped as
 * {"": "minecraft:air"} and one with properties is {id, properties}.
 */
type PaletteEntry = string | { readonly [key: string]: NbtValue };

function paletteBlock(e: PaletteEntry): string {
  // A palette of states without properties only is a plain list of strings
  if (typeof e === "string") return e;
  const id = (e[""] ?? e["id"] ?? e["Name"]) as string | undefined;
  if (typeof id !== "string") throw new Error(`Region file: unreadable palette entry ${JSON.stringify(Object.keys(e))}.`);
  const props = Object.entries((e["properties"] ?? e["Properties"] ?? {}) as Record<string, string>).map(([k, v]) => `${k}=${v}`).join(",");
  return props ? `${id}[${props}]` : id;
}

/**
 * Blocks of the saved world between `lo` and `hi` (world coordinates, inclusive), read straight from the region
 * files after `/save-all flush`: "minecraft:id[k=v,…]" by "x,y,z", air left out. One file read per region instead
 * of one `/info block` per cell (0.3–0.5 s each on Carpet).
 */
export function readRegionBlocks(regionDir: string, lo: readonly number[], hi: readonly number[]): Map<string, string> {
  // A missing folder is a wrong path (a relative default read from another working folder), not an empty world:
  // reading nothing would settle every block to air and write an empty schematic.
  if (!existsSync(regionDir)) throw new Error(`No region folder at ${regionDir}: set REDSTACK_WORLD_DIR to the test server's overworld folder.`);
  const out = new Map<string, string>();
  const files = new Map<string, Uint8Array | undefined>();
  for (let cx = lo[0]! >> 4; cx <= hi[0]! >> 4; cx++)
    for (let cz = lo[2]! >> 4; cz <= hi[2]! >> 4; cz++) {
      const name = `r.${cx >> 5}.${cz >> 5}.mca`;
      if (!files.has(name)) files.set(name, existsSync(join(regionDir, name)) ? readFileSync(join(regionDir, name)) : undefined);
      const file = files.get(name);
      if (!file) continue;
      const head = 4 * ((cx & 31) + (cz & 31) * 32);
      const sector = (file[head]! << 16) | (file[head + 1]! << 8) | file[head + 2]!;
      if (!sector) continue;
      const at = sector * 4096;
      const length = new DataView(file.buffer, file.byteOffset).getUint32(at);
      const kind = file[at + 4]!;
      const body = file.subarray(at + 5, at + 4 + length);
      const raw = kind === 2 ? inflateSync(body) : kind === 1 ? gunzipSync(body) : kind === 3 ? body : undefined;
      if (!raw) throw new Error(`Region ${name}: chunk compression ${kind} is not supported (set region-file-compression=deflate).`);
      const chunk = parseNbt(raw);
      for (const sec of (chunk["sections"] ?? []) as Array<{ Y: number; block_states?: { palette: PaletteEntry[]; data?: BigInt64Array } }>) {
        const y0 = sec.Y * 16;
        if (y0 > hi[1]! || y0 + 15 < lo[1]! || !sec.block_states) continue;
        const palette = sec.block_states.palette.map(paletteBlock);
        const data = sec.block_states.data;
        const bits = Math.max(4, Math.ceil(Math.log2(palette.length)));
        const perLong = Math.floor(64 / bits);
        const mask = (1n << BigInt(bits)) - 1n;
        for (let y = Math.max(y0, lo[1]!); y <= Math.min(y0 + 15, hi[1]!); y++)
          for (let z = Math.max(cz * 16, lo[2]!); z <= Math.min(cz * 16 + 15, hi[2]!); z++)
            for (let x = Math.max(cx * 16, lo[0]!); x <= Math.min(cx * 16 + 15, hi[0]!); x++) {
              let id = palette[0]!;
              if (data && palette.length > 1) {
                const i = ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);
                const word = BigInt.asUintN(64, data[Math.floor(i / perLong)]!);
                id = palette[Number((word >> BigInt((i % perLong) * bits)) & mask)]!;
              }
              if (!/^minecraft:(cave_|void_)?air$/.test(id)) out.set(`${x},${y},${z}`, id);
            }
      }
    }
  return out;
}
