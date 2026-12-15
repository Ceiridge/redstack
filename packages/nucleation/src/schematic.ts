import {
  B,
  type ComponentBuilder,
  type ComponentStatus,
  type ComponentType,
  type ExportOptions,
  type ExportResult,
  type HorizontalDir,
  type ItemFrame,
  type ItemSlot,
  type Placed,
  type ResolvedAssembly,
  type ResolvedBlock,
  type SchematicFormat,
  type SchematicReader,
  type SchematicWriter,
  type Vec3,
  component,
  formatBlock,
  blockEntitySnbt,
  framePosition,
} from "@redstack/core";
import { Schematic } from "nucleation";
import { readBytes, wasmBytes } from "./bytes.js";

/**
 * Version note: from data version 5006 (Minecraft 26.3 according to
 * Nucleation) the block palette is written as {id, properties}, before that as
 * {Name, Properties}. Litematica's web preview reads the 26.3 files.
 */

const b64ToBytes = (b64: string) => new Uint8Array(Buffer.from(b64, "base64"));

/** Data version that Nucleation writes without conversion. */
export function nativeDataVersion(): number {
  return Schematic.canonicalDataVersion();
}

/** Builds a Nucleation schematic from a resolved assembly. Caller must call clearContents() when done. */
export function toNucleationSchematic(assembly: ResolvedAssembly, meta: { author?: string; description?: string } = {}): Schematic {
  const s = Schematic.create(assembly.name);
  if (meta.author) s.setAuthor(meta.author);
  if (meta.description) s.setDescription(meta.description);
  // prepareBlock accepts plain IDs only. Index the complete state and NBT so
  // adjacent containers can have different contents, even with the same facing.
  const palette = new Map<string, number>();
  const positions: number[] = [], indices: number[] = [];
  for (const { block, pos } of assembly.blocks.values()) {
    const state = formatBlock(block) + blockEntitySnbt(block);
    if (!palette.has(state)) palette.set(state, palette.size);
    positions.push(...pos);
    indices.push(palette.get(state)!);
  }
  if (s.setBlocksIndexed(positions, indices, JSON.stringify([...palette.keys()])) !== indices.length) {
    s.clearContents();
    throw new Error("Nucleation did not place every block.");
  }
  for (const [x, y, z] of assembly.hopperCarts ?? []) {
    s.addEntityFromSnbt(`{id:"minecraft:hopper_minecart",Pos:[${x + 0.5}d,${y}d,${z + 0.5}d],Motion:[0d,0d,0d]}`);
  }
  const frames = assembly.frames ?? [];
  if (frames.length) {
    // Litematica keeps an entity's position relative to the region's corner, and a hanging entity's `block_pos` too
    // (LitematicaSchematic#takeEntitiesFromWorld). Nucleation moves `Pos` into the region but writes `block_pos` as
    // given; its region starts at the lowest block or entity cell.
    const lo = [Infinity, Infinity, Infinity];
    for (const p of [...[...assembly.blocks.values()].map((b) => b.pos), ...frames.map((f) => f.at)]) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, p[k]!);
    for (const f of frames) s.addEntityFromSnbt(itemFrameSnbt(f, [f.at[0] - lo[0]!, f.at[1] - lo[1]!, f.at[2] - lo[2]!]));
  }
  return s;
}

/** `Direction#get3DDataValue`, the `Facing` byte of an item frame */
const FACING_BYTE: Readonly<Record<HorizontalDir, number>> = { north: 2, south: 3, west: 4, east: 5 };
const BYTE_FACING = new Map(Object.entries(FACING_BYTE).map(([d, b]) => [b, d as HorizontalDir]));

/**
 * An item frame as entity SNBT, as `ItemFrame#addAdditionalSaveData` writes it in 26.1.2 (data version 4790) and
 * 26.3: `Facing` (byte), `Item` ({id, count}), `ItemRotation`, `ItemDropChance`, `Fixed`, `Invisible`, and
 * `block_pos` (`BlockAttachedEntity`), here relative to the region (`blockPos`). `Pos` is absolute; Nucleation makes
 * it relative. Not fixed: a player hangs a normal frame by hand, and the test server should see the same.
 */
export function itemFrameSnbt(f: ItemFrame, blockPos: Vec3): string {
  const pos = framePosition(f);
  return `{id:"minecraft:item_frame",Pos:[${pos.map((v) => `${v}d`).join(",")}],Facing:${FACING_BYTE[f.facing]}b,block_pos:[I;${blockPos.join(",")}],Item:{id:"${f.item}",count:1},ItemRotation:0b,ItemDropChance:1.0f,Fixed:0b,Invisible:0b}`;
}

/** The item frames of a schematic: the cell each hangs in, where it faces and its item (other entities are left out). */
export function readItemFrames(bytes: Uint8Array, format: SchematicFormat): Array<{ at: Vec3; facing: HorizontalDir; item: string }> {
  const schematic = parseSchematic(bytes, format);
  try {
    return schematicFrames(schematic);
  } finally {
    schematic.clearContents();
  }
}

/** @internal */
export function schematicFrames(schematic: Schematic) {
  const out: Array<{ at: Vec3; facing: HorizontalDir; item: string }> = [];
  for (const snbt of JSON.parse(schematic.getEntitiesSnbtJson()) as string[]) {
    const fields = snbtFields(snbt);
    if (fields.get("id")?.replace(/["']/g, "") !== "minecraft:item_frame") continue;
    const pos = splitTopLevel(fields.get("Pos")!.slice(1, -1)).map((v) => Number.parseFloat(v));
    const facing = BYTE_FACING.get(Number.parseInt(fields.get("Facing") ?? "", 10));
    const item = snbtFields(fields.get("Item") ?? "{}").get("id")?.replace(/["']/g, "");
    if (!facing || !item || pos.length !== 3) throw new Error(`Item frame without facing, item or position: ${snbt}`);
    out.push({ at: pos.map(Math.floor) as unknown as Vec3, facing, item });
  }
  return out;
}

export const nucleationWriter: SchematicWriter = {
  id: "nucleation",
  write(assembly: ResolvedAssembly, options: ExportOptions): ExportResult {
    const s = toNucleationSchematic(assembly, options);
    try {
      switch (options.format) {
        case "litematic": {
          if (options.targetDataVersion === undefined || options.targetDataVersion === nativeDataVersion()) {
            return { bytes: readBytes(s.toLitematicBytes()), losses: [] };
          }
          const r = JSON.parse(s.toLitematicForVersionJson(options.targetDataVersion)) as { data_b64: string; loss: unknown[] };
          return { bytes: b64ToBytes(r.data_b64), losses: r.loss.map((l) => JSON.stringify(l)) };
        }
        case "schem":
          if (options.targetDataVersion !== undefined) throw new Error("schem export with a target version is not wired up yet.");
          return { bytes: readBytes(s.toSchematicBytes()), losses: [] };
        case "nbt":
          throw new Error("Structure block export (.nbt) is not wired up yet.");
      }
    } finally {
      s.clearContents();
    }
  },
};

export interface ReadBlock {
  readonly pos: Vec3;
  readonly block: string;
  /** Block entity as SNBT */
  readonly nbt?: string;
}

/** @internal */
export function parseSchematic(bytes: Uint8Array, format: SchematicFormat): Schematic {
  const data = wasmBytes(bytes);
  if (format === "litematic") return Schematic.fromLitematic(data);
  if (format === "schem") return Schematic.fromSchematic(data);
  throw new Error(`Import of ${format} is not wired up yet.`);
}

/** Positions and velocities in the file's coordinate frame. Inventories and UUIDs are not copied. */
export function readHopperMinecarts(bytes: Uint8Array, format: SchematicFormat): Array<{ at: Vec3; motion: Vec3 }> {
  const schematic = parseSchematic(bytes, format);
  try {
    const entities = JSON.parse(schematic.getEntitiesJson()) as Array<{
      id: string; position: Vec3; nbt: { Motion?: { List: { Double: number }[] } };
    }>;
    return entities.filter((e) => e.id === "minecraft:hopper_minecart").map((e) => {
      const v = e.nbt.Motion?.List;
      return { at: e.position, motion: [v?.[0]?.Double ?? 0, v?.[1]?.Double ?? 0, v?.[2]?.Double ?? 0] };
    });
  } finally {
    schematic.clearContents();
  }
}

export const nucleationReader: SchematicReader = {
  id: "nucleation",
  read(bytes, format) {
    const s = parseSchematic(bytes, format);
    try {
      return schematicBlocks(s);
    } finally {
      s.clearContents();
    }
  },
};

/** @internal */
export function schematicBlocks(s: Schematic): ReadBlock[] {
  const list = JSON.parse(s.getNonAirBlocksJson()) as Array<{
    x: number;
    y: number;
    z: number;
    name: string;
    properties: Record<string, string> | Array<[string, string]>;
  }>;
  const entities = new Map<string, string>();
  for (const e of JSON.parse(s.getAllBlockEntitiesSnbtJson()) as Array<{ position: [number, number, number]; snbt: string }>) {
    entities.set(e.position.join(","), e.snbt);
  }
  return list.map((b) => {
    const nbt = entities.get([b.x, b.y, b.z].join(","));
    return {
      pos: [b.x, b.y, b.z] as const,
      block: formatBlock({ id: b.name, props: Array.isArray(b.properties) ? Object.fromEntries(b.properties) : b.properties }),
      ...(nbt ? { nbt } : {}),
    };
  });
}

/** Fields of a block entity that describe its position or transient state, not the design */
const TRANSIENT_FIELDS = new Set(["x", "y", "z", "id", "Id", "Pos", "keepPacked", "TransferCooldown", "crafting_ticks_remaining", "triggered", "BurnTime", "CookTime", "CookTimeTotal", "cooking_time_spent", "cooking_total_time", "lit_time_remaining", "lit_total_time", "RecipesUsed"]);
/** Fields the game reads as int arrays; Nucleation prints them as plain lists */
const INT_ARRAY_FIELDS = new Set(["disabled_slots"]);

/** Splits an SNBT compound or list body at top-level commas. */
function splitTopLevel(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") depth--;
    else if (ch === "," && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = body.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/** Top-level key → value (SNBT) of a compound. */
export function snbtFields(snbt: string): Map<string, string> {
  const t = snbt.trim();
  const out = new Map<string, string>();
  if (!t.startsWith("{") || !t.endsWith("}")) return out;
  for (const part of splitTopLevel(t.slice(1, -1))) {
    // The key ends at the first colon outside quotes
    let i = 0;
    let quote: string | undefined;
    for (; i < part.length; i++) {
      const ch = part[i]!;
      if (quote) {
        if (ch === quote) quote = undefined;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ":") break;
    }
    const key = part.slice(0, i).trim().replace(/^["']|["']$/g, "");
    out.set(key, part.slice(i + 1).trim());
  }
  return out;
}

/**
 * Items and further fields of a block entity. Items with components (a
 * filled shulker box in a chest) are kept as raw SNBT under `Items`, so
 * nothing is lost; plain ones become item slots.
 */
export function blockEntityFields(snbt: string): { items: ItemSlot[]; data: Record<string, string> } {
  const fields = snbtFields(snbt);
  const items: ItemSlot[] = [];
  const data: Record<string, string> = {};
  for (const [k, v] of fields) {
    if (TRANSIENT_FIELDS.has(k)) continue;
    if (k === "components" && v.replace(/\s/g, "") === "{}") continue;
    if (k === "Items" && v.startsWith("[")) {
      const entries = splitTopLevel(v.slice(1, -1)).map(snbtFields);
      const plain = entries.every((e) => !e.has("components") || e.get("components")!.replace(/\s/g, "") === "{}");
      if (plain) {
        for (const e of entries) {
          items.push({
            slot: Number.parseInt(e.get("Slot") ?? "0", 10),
            id: (e.get("id") ?? "").replace(/^["']|["']$/g, ""),
            count: Number.parseInt(e.get("count") ?? e.get("Count") ?? "1", 10),
          });
        }
        continue;
      }
    }
    data[k] = INT_ARRAY_FIELDS.has(k) && /^\[\s*-?\d/.test(v) && !v.startsWith("[I;") ? `[I;${v.slice(1)}` : v;
  }
  return { items, data };
}

/** Format from a file name. */
export function formatOf(fileName: string): SchematicFormat {
  if (/\.litematic$/i.test(fileName)) return "litematic";
  if (/\.schem$/i.test(fileName)) return "schem";
  if (/\.nbt$/i.test(fileName)) return "nbt";
  throw new Error(`Unknown schematic format: ${fileName}`);
}

function parseBlockString(s: string): { id: string; props: Record<string, string> } {
  const m = /^([^[]+)(?:\[(.*)\])?$/.exec(s);
  if (!m) throw new Error(`Cannot parse block "${s}".`);
  const props: Record<string, string> = {};
  for (const kv of (m[2] ?? "").split(",").filter(Boolean)) {
    const [k, v] = kv.split("=");
    if (k && v !== undefined) props[k] = v;
  }
  return { id: m[1]!, props };
}

export interface SchematicComponentOptions {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly format: SchematicFormat;
  readonly status?: ComponentStatus;
  readonly description?: string;
  /**
   * Declare ports and rates on the imported blocks. `find` returns the blocks
   * with a given id (or matching a predicate), in the imported design's frame
   * with its lowest corner at (0,0,0).
   */
  readonly setup?: (c: ComponentBuilder, find: (match: string | ((block: string) => boolean)) => Placed[]) => void;
  /** Leave out blocks (position in the design's frame, lowest corner at 0,0,0), e.g. a storage hall to replace */
  readonly exclude?: (pos: Vec3, block: string) => boolean;
  /** Import the block but omit its saved inventory or other data when this returns false. */
  readonly includeBlockEntity?: (pos: Vec3, block: string) => boolean;
}

/**
 * Turns an existing schematic into a component, e.g. to benchmark a proven
 * farm on the test server or to compose it with other components.
 */
export function schematicComponent(o: SchematicComponentOptions): ComponentType {
  const blocks = nucleationReader.read(o.bytes, o.format);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  for (const b of blocks) for (let k = 0; k < 3; k++) min[k] = Math.min(min[k]!, b.pos[k]!);
  return component({ name: o.name, status: o.status ?? "unverified", description: o.description ?? "" }, (c) => {
    const placed: Array<{ p: Placed; block: string }> = [];
    for (const b of blocks) {
      const pos: Vec3 = [b.pos[0] - min[0], b.pos[1] - min[1], b.pos[2] - min[2]];
      if (o.exclude?.(pos, b.block)) continue;
      const { id, props } = parseBlockString(b.block);
      let spec = B.of(id, props);
      if (b.nbt && (o.includeBlockEntity?.(pos, b.block) ?? true)) {
        const { items, data } = blockEntityFields(b.nbt);
        if (items.length) spec = spec.withSlots(items);
        if (Object.keys(data).length) spec = spec.withData(data);
      }
      const p = c.block(spec).at(pos);
      placed.push({ p, block: b.block });
    }
    const find = (match: string | ((block: string) => boolean)) =>
      placed
        .filter(({ block }) => (typeof match === "string" ? block === match || block.startsWith(`${match}[`) : match(block)))
        .map(({ p }) => p);
    o.setup?.(c, find);
  });
}

/** Reattach the design's ports, rates and labels to the file's actual blocks, in world-relative design coordinates. */
export function readSnapshot(design: ResolvedAssembly, bytes: Uint8Array): ResolvedAssembly {
  const blocks = new Map<string, ResolvedBlock>();
  for (const b of nucleationReader.read(bytes, "litematic")) {
    const k = b.pos.join();
    const original = design.blocks.get(k);
    const { id, props } = parseBlockString(b.block);
    const { items, data } = blockEntityFields(b.nbt ?? "");
    if (original ? original.block.id !== id && !(original.block.id === "minecraft:water" && id === "minecraft:bubble_column") : id !== "minecraft:water") {
      throw new Error(`Unexpected ${id} at (${k}) in the exported file. Expected ${original?.block.id ?? "air"}.`);
    }
    if (id === "minecraft:comparator" && props["powered"] === "true" && !(Number(data["OutputSignal"]) > 0)) {
      throw new Error(`Missing comparator output at (${k}). Export with --settle.`);
    }
    const block = { id, props, ...(items.length ? { items } : {}), ...(Object.keys(data).length ? { data } : {}) };
    blocks.set(k, { block, pos: b.pos, instanceId: original?.instanceId ?? design.name });
  }
  for (const [k, b] of design.blocks) {
    if (!blocks.has(k) && !/^minecraft:(cave_|void_)?air$/.test(b.block.id)) throw new Error(`Missing ${b.block.id} at (${k}) in the exported file.`);
  }
  const frameKey = (f: Pick<ItemFrame, "at" | "facing" | "item">) => `${f.at.join()} ${f.facing} ${f.item}`;
  const actual = readItemFrames(bytes, "litematic").map(frameKey).sort();
  if (actual.join(";") !== (design.frames ?? []).map(frameKey).sort().join(";")) throw new Error("Item frames differ from the design.");
  if (design.hopperCarts?.length) {
    const expected = design.hopperCarts.map(([x, y, z]) => [x + 0.5, y, z + 0.5, 0, 0, 0].join()).sort();
    const carts = readHopperMinecarts(bytes, "litematic").map(c => [...c.at, ...c.motion].join()).sort();
    if (expected.join(";") !== carts.join(";")) throw new Error("Stationary hopper minecarts differ from the design.");
  }
  return { ...design, blocks };
}
