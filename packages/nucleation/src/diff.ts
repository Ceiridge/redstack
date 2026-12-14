import { add, key, type ResolvedAssembly, type SchematicFormat, type Vec3 } from "@redstack/core";
import { Diff, type Schematic } from "nucleation";
import { parseSchematic, schematicBlocks, schematicFrames, snbtFields, toNucleationSchematic } from "./schematic.js";

type Source = ResolvedAssembly | { bytes: Uint8Array; format: SchematicFormat };
type Cell = { at: Vec3; state: string; data?: Record<string, string> };

function open(source: Source) {
  return "bytes" in source ? parseSchematic(source.bytes, source.format) : toNucleationSchematic(source);
}

function cells(s: Schematic, offset: Vec3) {
  const map = new Map<string, Cell>();
  for (const { pos, block, nbt } of schematicBlocks(s)) {
    const at = add(pos, offset);
    const fields = snbtFields(nbt ?? "");
    for (const name of ["Pos", "x", "y", "z"]) fields.delete(name);
    // Litematica adds a redundant type tag to block entities on disk.
    for (const name of ["Id", "id"]) {
      if (fields.get(name)?.replace(/^["']|["']$/g, "") === block.split("[")[0]) fields.delete(name);
    }
    const data = fields.size ? Object.fromEntries([...fields].sort(([a], [b]) => a.localeCompare(b))) : undefined;
    map.set(key(at), { at, state: block, data });
  }
  for (const f of schematicFrames(s)) {
    const at = add(f.at, offset);
    map.set(`${key(at)}:${f.facing}`, { at, state: `item_frame[${f.facing}]:${f.item}` });
  }
  return map;
}

/** Nucleation can infer a shift. Compare data separately: a filter refill need not change its block state. */
export function diffSchematics(before: Source, after: Source, align = false) {
  const a = open(before);
  let b: Schematic | undefined;
  try {
    b = open(after);
    const alignment = align
      ? JSON.parse(Diff.computeWithOpts(a, b, "exact", -1, -1, -1, -1, "none").summaryJson()) as { translate: Vec3; support: number }
      : undefined;
    const offset: Vec3 = alignment?.translate ?? [0, 0, 0];
    const old = cells(a, offset), next = cells(b, [0, 0, 0]);
    const counts = { added: 0, removed: 0, changed: 0, dataOnly: 0 };
    const changes = [];
    for (const k of new Set([...old.keys(), ...next.keys()])) {
      const from = old.get(k), to = next.get(k);
      const kind = !from ? "added" : !to ? "removed" : from.state !== to.state ? "changed" :
        JSON.stringify(from.data) !== JSON.stringify(to.data) ? "dataOnly" : undefined;
      if (!kind) continue;
      counts[kind]++;
      changes.push({ kind, at: (to ?? from)!.at, from, to });
    }
    return { offset, support: alignment?.support, counts, changes };
  } finally {
    b?.clearContents();
    a.clearContents();
  }
}
