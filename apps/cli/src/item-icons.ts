/**
 * Item icons for the viewer's item frames, from a resource pack (the client jar): the item definition
 * (assets/minecraft/items/<id>.json) names a model, the model (or a parent) names its textures, and the icon is the
 * first of layer0 (flat items: shears, seeds), front, side, all, particle, as a PNG data URL. Block items show a side
 * texture, which is what an item frame shows of them from the front too.
 */

import { type ZipEntry, zipEntries, zipRead } from "@redstack/recipes";

const PREFERRED = ["layer0", "front", "side", "all", "particle"];

interface Model {
  readonly parent?: string;
  readonly textures?: Readonly<Record<string, string>>;
}

function modelOf(def: unknown): string | undefined {
  if (!def || typeof def !== "object") return undefined;
  const o = def as Record<string, unknown>;
  for (const k of ["model", "base"]) if (typeof o[k] === "string") return o[k] as string;
  for (const v of Object.values(o)) {
    const found = Array.isArray(v) ? v.map(modelOf).find(Boolean) : modelOf(v);
    if (found) return found;
  }
  return undefined;
}

/** Icons as data URLs by item id; items without a texture in the pack are left out. */
export function itemIcons(jar: Buffer, items: readonly string[]): Record<string, string> {
  const entries = new Map<string, ZipEntry>(zipEntries(jar).map((e) => [e.name, e]));
  const read = (name: string) => {
    const e = entries.get(name);
    return e ? zipRead(jar, e) : undefined;
  };
  const json = <T>(name: string): T | undefined => {
    const b = read(name);
    return b ? (JSON.parse(b.toString("utf8")) as T) : undefined;
  };
  const path = (ref: string) => ref.replace(/^minecraft:/, "");
  const out: Record<string, string> = {};
  for (const item of new Set(items)) {
    const id = path(item);
    // The first model an item definition names (a select or condition definition nests them)
    let ref = modelOf(json<unknown>(`assets/minecraft/items/${id}.json`)) ?? `item/${id}`;
    // The textures of the model and its parents, the nearest first
    const textures: Record<string, string> = {};
    for (let depth = 0; depth < 8 && ref; depth++) {
      const model = json<Model>(`assets/minecraft/models/${path(ref)}.json`);
      if (!model) break;
      for (const [k, v] of Object.entries(model.textures ?? {})) if (!(k in textures)) textures[k] = v;
      ref = model.parent ?? "";
    }
    const key = PREFERRED.find((k) => textures[k] && !textures[k]!.startsWith("#")) ?? Object.keys(textures).find((k) => !textures[k]!.startsWith("#"));
    const png = key ? read(`assets/minecraft/textures/${path(textures[key]!)}.png`) : undefined;
    if (png) out[item] = `data:image/png;base64,${png.toString("base64")}`;
  }
  return out;
}
