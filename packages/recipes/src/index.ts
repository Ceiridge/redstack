/**
 * Minecraft's recipes as item conversions, read from the game's own data
 * (plus the game mechanics in mechanics.ts that the data does not hold):
 * `data/minecraft/recipe/*.json` and `data/minecraft/tags/item/*.json` in the
 * server jar (versions/<v>/server-<v>.jar). Nothing is copied into the
 * repository; the jar the test server runs is the source.
 *
 * Covered: crafting (shaped, shapeless, transmute), smelting, blasting,
 * smoking, campfire cooking, stonecutting, smithing upgrades, firework
 * rockets (flight 1), brewing (potions as "minecraft:potion{strength}"),
 * villager and wandering-trader trades (trades.ts). Left out, because the result is the same item with
 * other components or needs a player's choice: banner and book copies, dyed
 * leather, armour trims, map extending, decorated pots, repair,
 * trades that give randomly enchanted items or maps.
 *
 * Fuels and compost probabilities come from the versioned mechanics dump.
 * Crafting remainders follow Minecraft Wiki "Item remainder".
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Conversion, ConversionInput, Fuel } from "@redstack/economy";
import { fuels, MECHANICS_VERSION } from "@redstack/mechanics";
import { zipTexts } from "./zip.js";

import { mechanics } from "./mechanics.js";
import { miningConversions } from "./sources.js";
import { parseTrade } from "./trades.js";
import { piglinBarter } from "./barter.js";
import { type EntityLoot, entityLoot } from "./entity-loot.js";
import { type CraftGrid, ingredientGrid } from "./grids.js";

export * from "./zip.js";
export * from "./mechanics.js";
export * from "./trades.js";
export * from "./sources.js";
export * from "./events.js";
export * from "./patterns.js";
export * from "./entity-loot.js";
export * from "./grids.js";

export type RecipeKind = "crafting" | "smelting" | "blasting" | "smoking" | "campfire" | "stonecutting" | "smithing" | "brewing";

export interface GameData {
  readonly version: string;
  readonly conversions: readonly Conversion[];
  /** Item tags, resolved to item ids */
  readonly tags: ReadonlyMap<string, readonly string[]>;
  /** Every item id that appears in a recipe, a tag or as a block with a loot table */
  readonly items: ReadonlySet<string>;
  /** Recipe types left out, with how many recipes each */
  readonly skipped: ReadonlyMap<string, number>;
  /** Occupied slots for single-ingredient recipes. Slot zero is top left. */
  readonly grids: ReadonlyMap<string, readonly [string, string, string]>;
  readonly ingredientGrids: ReadonlyMap<string, CraftGrid>;
  readonly entityLoot: EntityLoot;
  /** Raw block and interaction loot by table id, e.g. minecraft:blocks/wheat. */
  readonly lootTables: ReadonlyMap<string, string>;
}

/** Continuous furnace operation. Fast furnaces halve the burn ticks before use. */
export const FUELS: readonly Fuel[] = fuels;

/** Blaze powder per brew (one powder fuels 20 brews; game mechanic) */
export const BREWS_PER_BLAZE_POWDER = 1 / 20;

/** Potions differ only by their contents: "minecraft:potion" + "minecraft:strength" → "minecraft:potion{strength}" */
export function potionId(item: string, potion: string): string {
  return `${item}{${potion.replace(/^minecraft:/, "")}}`;
}

/** Crafting leaves these behind in the grid */
export const CRAFTING_REMAINDERS: Readonly<Record<string, string>> = {
  "minecraft:water_bucket": "minecraft:bucket",
  "minecraft:lava_bucket": "minecraft:bucket",
  "minecraft:milk_bucket": "minecraft:bucket",
  "minecraft:powder_snow_bucket": "minecraft:bucket",
  "minecraft:honey_bottle": "minecraft:glass_bottle",
  "minecraft:dragon_breath": "minecraft:glass_bottle",
};

const COOKING: Readonly<Record<string, { kind: RecipeKind; ticks: number; automatic: boolean }>> = {
  "minecraft:smelting": { kind: "smelting", ticks: 200, automatic: true },
  "minecraft:blasting": { kind: "blasting", ticks: 100, automatic: true },
  "minecraft:smoking": { kind: "smoking", ticks: 100, automatic: true },
  // A campfire takes food only from a player's hand
  "minecraft:campfire_cooking": { kind: "campfire", ticks: 600, automatic: false },
};

type Json = Record<string, unknown>;

/** Resolves raw tag files ("#minecraft:x" references, optional entries) to item ids */
export function resolveTags(raw: ReadonlyMap<string, readonly unknown[]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const visit = (tag: string, stack: Set<string>): string[] => {
    const done = out.get(tag);
    if (done) return done;
    if (stack.has(tag)) throw new Error(`Item tag ${tag} contains itself.`);
    const values = raw.get(tag);
    if (!values) throw new Error(`Unknown item tag ${tag}.`);
    stack.add(tag);
    const items = new Set<string>();
    for (const v of values) {
      const id = typeof v === "string" ? v : (v as { id?: unknown }).id;
      const required = typeof v === "object" && v !== null ? (v as { required?: boolean }).required !== false : true;
      if (typeof id !== "string") throw new Error(`Item tag ${tag}: unreadable entry ${JSON.stringify(v)}.`);
      if (id.startsWith("#")) {
        if (!raw.has(id.slice(1)) && !required) continue;
        for (const i of visit(id.slice(1), stack)) items.add(i);
      } else items.add(id);
    }
    stack.delete(tag);
    const list = [...items];
    out.set(tag, list);
    return list;
  };
  for (const tag of raw.keys()) visit(tag, new Set());
  return out;
}

function options(ingredient: unknown, tags: ReadonlyMap<string, readonly string[]>, where: string): string[] {
  if (typeof ingredient === "string") {
    if (!ingredient.startsWith("#")) return [ingredient];
    const t = tags.get(ingredient.slice(1));
    if (!t) throw new Error(`${where}: unknown item tag ${ingredient}.`);
    return [...t];
  }
  if (Array.isArray(ingredient)) return [...new Set(ingredient.flatMap((i) => options(i, tags, where)))];
  throw new Error(`${where}: unreadable ingredient ${JSON.stringify(ingredient)}.`);
}

function result(r: Json, where: string): { item: string; count: number } {
  const res = r.result as { id?: unknown; count?: unknown } | undefined;
  if (!res || typeof res.id !== "string") throw new Error(`${where}: no result.`);
  return { item: res.id, count: typeof res.count === "number" ? res.count : 1 };
}

/** Merges inputs that take the same items (a shaped key used twice, the same item in two slots) */
function merge(inputs: readonly ConversionInput[]): ConversionInput[] {
  const by = new Map<string, ConversionInput>();
  for (const i of inputs) {
    const key = [...i.options].sort().join("|");
    const was = by.get(key);
    by.set(key, { options: i.options, count: (was?.count ?? 0) + i.count });
  }
  return [...by.values()];
}

function craftingOutputs(main: { item: string; count: number }, inputs: readonly ConversionInput[]): Record<string, number> {
  const outputs: Record<string, number> = { [main.item]: main.count };
  for (const i of inputs) {
    // A remainder comes back only if every option leaves the same one
    const left = new Set(i.options.map((o) => CRAFTING_REMAINDERS[o]));
    const [only] = left;
    if (left.size === 1 && only !== undefined) outputs[only] = (outputs[only] ?? 0) + i.count;
  }
  return outputs;
}

/** One recipe file as a conversion, or the recipe type it was skipped for */
export function parseRecipe(id: string, r: Json, tags: ReadonlyMap<string, readonly string[]>): Conversion | { skipped: string } {
  const type = String(r.type);
  const where = `recipe ${id}`;
  const conv = (kind: RecipeKind, inputs: ConversionInput[], outputs: Record<string, number>, extra: Partial<Conversion> = {}): Conversion => ({
    id,
    kind,
    inputs,
    outputs,
    automatic: kind === "crafting" || kind === "smelting" || kind === "blasting" || kind === "smoking" || kind === "brewing",
    basis: "game-data",
    ...extra,
  });

  switch (type) {
    case "minecraft:crafting_shaped": {
      const key = r.key as Record<string, unknown>;
      const counts = new Map<string, number>();
      for (const row of r.pattern as string[]) for (const ch of row) if (ch !== " ") counts.set(ch, (counts.get(ch) ?? 0) + 1);
      const inputs = merge([...counts].map(([ch, n]) => {
        if (!(ch in key)) throw new Error(`${where}: pattern symbol "${ch}" has no key.`);
        return { options: options(key[ch], tags, where), count: n };
      }));
      return conv("crafting", inputs, craftingOutputs(result(r, where), inputs));
    }
    case "minecraft:crafting_shapeless": {
      const inputs = merge((r.ingredients as unknown[]).map((i) => ({ options: options(i, tags, where), count: 1 })));
      return conv("crafting", inputs, craftingOutputs(result(r, where), inputs));
    }
    case "minecraft:crafting_transmute": {
      // Without a result item the input keeps its type and only its components change (map cloning)
      if (typeof (r.result as { id?: unknown } | undefined)?.id !== "string") return { skipped: `${type} (same item)` };
      const inputs = merge([
        { options: options(r.input, tags, where), count: 1 },
        { options: options(r.material, tags, where), count: 1 },
      ]);
      return conv("crafting", inputs, craftingOutputs(result(r, where), inputs));
    }
    case "minecraft:crafting_special_firework_rocket": {
      // Flight duration 1: one paper, one gunpowder, no star → 3 rockets
      const inputs = [
        { options: options(r.shell, tags, where), count: 1 },
        { options: options(r.fuel, tags, where), count: 1 },
      ];
      return conv("crafting", inputs, { [result(r, where).item]: result(r, where).count });
    }
    case "minecraft:smelting":
    case "minecraft:blasting":
    case "minecraft:smoking":
    case "minecraft:campfire_cooking": {
      const c = COOKING[type]!;
      // 26.3 stores base time. AbstractFurnaceBlockEntity#getTotalCookTime
      // divides by cooking/speed_default (predicate block/fast_cooking).
      const speed = c.kind === "blasting" || c.kind === "smoking" ? 2 : 1;
      const ticks = typeof r.cookingtime === "number" ? Math.ceil(r.cookingtime / speed) : c.ticks;
      const res = result(r, where);
      return conv(c.kind, [{ options: options(r.ingredient, tags, where), count: 1 }], { [res.item]: res.count }, {
        ticks,
        automatic: c.automatic,
        ...(c.kind === "campfire" ? {} : { smelts: ticks / c.ticks }),
      });
    }
    case "minecraft:stonecutting": {
      const res = result(r, where);
      return conv("stonecutting", [{ options: options(r.ingredient, tags, where), count: 1 }], { [res.item]: res.count });
    }
    case "minecraft:brewing": {
      // A brewing stand takes three bottles per reagent; one blaze powder fuels 20 brews
      const input = r.input as { item?: string; potion_contents?: { potions?: unknown } };
      const output = r.output as { id?: string; components?: { "minecraft:potion_contents"?: { potion?: string } } };
      const from = input.potion_contents?.potions;
      const to = output.components?.["minecraft:potion_contents"]?.potion;
      if (typeof input.item !== "string" || typeof from !== "string" || from.startsWith("#") || typeof output.id !== "string" || typeof to !== "string") {
        throw new Error(`${where}: unreadable brewing recipe.`);
      }
      const reagent = (r.reagent as { item?: unknown }).item;
      const ingredients = options(reagent, tags, where);
      return conv("brewing", [
        { options: [potionId(input.item, from)], count: 3 },
        { options: ingredients, count: 1 },
        { options: ["minecraft:blaze_powder"], count: BREWS_PER_BLAZE_POWDER },
      ], craftingOutputs({ item: potionId(output.id, to), count: 3 }, [{ options: ingredients, count: 1 }]), { ticks: 400, automatic: true });
    }
    case "minecraft:smithing_transform": {
      const inputs = merge([r.template, r.base, r.addition].map((i) => ({ options: options(i, tags, where), count: 1 })));
      const res = result(r, where);
      return conv("smithing", inputs, { [res.item]: res.count });
    }
    default:
      return { skipped: type };
  }
}

const lootPrefix = "data/minecraft/loot_table/";

/** Parses recipe, tag and loot files given by path inside the jar (data/minecraft/…) */
export function gameDataFromFiles(version: string, files: ReadonlyMap<string, string>, moreItems: Iterable<string> = []): GameData {
  if (version !== MECHANICS_VERSION) throw new Error(`Use a server-${MECHANICS_VERSION}.jar with the installed fuel and compost tables. Got ${version}.`);
  const tagPrefix = "data/minecraft/tags/item/";
  const recipePrefix = "data/minecraft/recipe/";
  const raw = new Map<string, unknown[]>();
  const lootTables = new Map<string, string>();
  for (const [path, text] of files) {
    if (!path.endsWith(".json")) continue;
    if (path.startsWith(`${lootPrefix}blocks/`) || path.startsWith(`${lootPrefix}harvest/`)) {
      lootTables.set(`minecraft:${path.slice(lootPrefix.length, -5)}`, text);
    }
    if (!path.startsWith(tagPrefix)) continue;
    raw.set(`minecraft:${path.slice(tagPrefix.length, -5)}`, (JSON.parse(text) as { values: unknown[] }).values);
  }
  const tags = resolveTags(raw);
  const conversions: Conversion[] = [];
  const grids = new Map<string, [string, string, string]>();
  const ingredientGrids = new Map<string, CraftGrid>();
  const skipped = new Map<string, number>();
  for (const [path, text] of files) {
    if (!path.startsWith(recipePrefix) || !path.endsWith(".json")) continue;
    const id = `minecraft:${path.slice(recipePrefix.length, -5)}`;
    const raw = JSON.parse(text) as Json;
    const c = parseRecipe(id, raw, tags);
    if ("skipped" in c) skipped.set(c.skipped, (skipped.get(c.skipped) ?? 0) + 1);
    else {
      conversions.push(c);
      if (raw.type === "minecraft:crafting_shaped" || raw.type === "minecraft:crafting_shapeless") {
        const grid = ingredientGrid(c, raw, i => options(i, tags, id));
        ingredientGrids.set(id, grid);
        if (c.inputs.length === 1) grids.set(id, [grid[0].replaceAll("A", "X"), grid[1].replaceAll("A", "X"), grid[2].replaceAll("A", "X")]);
      }
    }
  }
  // The imbue recipe copies potion contents. A generic arrow price must
  // never turn a water bottle into an expensive effect.
  const arrowText = files.get(`${recipePrefix}tipped_arrow.json`);
  if (arrowText) {
    const recipe = JSON.parse(arrowText) as Json;
    if (recipe.type === "minecraft:crafting_imbue" && recipe.source === "minecraft:lingering_potion" && recipe.material === "minecraft:arrow") {
      const main = result(recipe, "tipped_arrow");
      const sources = new Set(conversions.flatMap(c => Object.keys(c.outputs)).filter(i => i.startsWith("minecraft:lingering_potion{")));
      for (const source of sources) {
        const effect = source.slice(source.indexOf("{") + 1, -1);
        conversions.push({
          id: `minecraft:tipped_arrow/${effect}`, kind: "crafting", automatic: true, basis: "game-data",
          inputs: [{ options: [source], count: 1 }, { options: [recipe.material], count: 8 }],
          outputs: { [potionId(main.item, effect)]: main.count },
        });
      }
      if (sources.size) skipped.delete(recipe.type);
    }
  }
  const barter = files.get("data/minecraft/loot_table/gameplay/piglin_bartering.json");
  if (barter) conversions.push(piglinBarter(barter));
  const tradePrefix = "data/minecraft/villager_trade/";
  for (const [path, text] of files) {
    if (!path.startsWith(tradePrefix) || !path.endsWith(".json")) continue;
    const c = parseTrade(path.slice(tradePrefix.length, -5), JSON.parse(text) as Json);
    if ("skipped" in c) skipped.set(c.skipped, (skipped.get(c.skipped) ?? 0) + 1);
    else conversions.push(c);
  }
  conversions.push(...miningConversions(lootTables));
  const items = new Set<string>([...[...tags.values()].flat(), ...moreItems]);
  // Blocks outside the recipes and tags still appear in the price sheet.
  for (const id of lootTables.keys()) {
    if (id.startsWith("minecraft:blocks/")) items.add(id.replace("minecraft:blocks/", "minecraft:"));
  }
  for (const c of conversions) {
    for (const i of c.inputs) for (const o of i.options) items.add(o);
    for (const o of Object.keys(c.outputs)) items.add(o);
  }
  const mud = files.get("data/minecraft/tags/block/convertible_to_mud.json");
  conversions.push(...mechanics(tags, items, mud ? (JSON.parse(mud) as { values: string[] }).values : []));
  for (const c of conversions) for (const slot of c.inputs) for (const item of slot.options) items.add(item);
  for (const fuel of FUELS) items.add(fuel.item);
  conversions.sort((a, b) => a.id.localeCompare(b.id));
  const loot = entityLoot(files);
  for (const drop of loot.drops) for (const item of Object.keys(drop.outputs)) items.add(item);
  return { version, conversions, tags, skipped, items, grids, ingredientGrids, lootTables, entityLoot: loot };
}

/** Reads recipes, item tags and loot from a vanilla server jar (versions/<v>/server-<v>.jar) */
export function loadGameData(jarPath: string): GameData {
  const zip = readFileSync(jarPath);
  const files = zipTexts(zip, [
    "data/minecraft/recipe/", "data/minecraft/tags/item/", "data/minecraft/villager_trade/",
    "data/minecraft/tags/block/convertible_to_mud.json",
    `${lootPrefix}gameplay/piglin_bartering.json`, `${lootPrefix}blocks/`, `${lootPrefix}harvest/`, `${lootPrefix}entities/`, "version.json",
  ]);
  if (![...files.keys()].some((k) => k.startsWith("data/minecraft/recipe/"))) {
    throw new Error(`${jarPath} has no recipes. Use the game jar in versions/<v>/server-<v>.jar, not the launcher jar.`);
  }
  const metadata = files.get("version.json");
  const version = (metadata && (JSON.parse(metadata) as { id?: string }).id) ?? /server-([^/\\]+)\.jar$/.exec(jarPath)?.[1] ?? "unknown";
  return gameDataFromFiles(version, files);
}

/**
 * Finds the game jar: $REDSTACK_GAME_JAR, else the newest
 * versions/<v>/server-<v>.jar of the Fabric test server
 * ($REDSTACK_SERVER_DIR, default ../redstack-server).
 */
export function findGameJar(env: NodeJS.ProcessEnv, cwd: string): string {
  if (env.REDSTACK_GAME_JAR) {
    if (!existsSync(env.REDSTACK_GAME_JAR)) throw new Error(`REDSTACK_GAME_JAR=${env.REDSTACK_GAME_JAR} does not exist.`);
    return env.REDSTACK_GAME_JAR;
  }
  const dir = join(env.REDSTACK_SERVER_DIR ?? join(cwd, "..", "redstack-server"), "server", "versions");
  const versions = existsSync(dir) ? readdirSync(dir).filter((v) => existsSync(join(dir, v, `server-${v}.jar`))) : [];
  if (!versions.length) {
    throw new Error(`No game jar found in ${dir}. Set up the test server (pnpm server setup ../redstack-server) or set REDSTACK_GAME_JAR.`);
  }
  versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const v = versions[versions.length - 1]!;
  return join(dir, v, `server-${v}.jar`);
}

/** "minecraft:sugar_cane" → "Sugar Cane" (the server jar has no language files) */
export function itemName(id: string): string {
  return id
    .replace(/^minecraft:/, "")
    .split("_")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}
