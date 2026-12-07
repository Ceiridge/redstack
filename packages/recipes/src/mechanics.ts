/**
 * Item conversions that are game mechanics, not recipes: composting, piglin
 * bartering, bone meal on tall flowers, stripping logs, hardening concrete,
 * oxidising copper, carving pumpkins, filling buckets.
 *
 * The game's data files do not hold these, so they are written down here
 * with their source (basis "game-mechanic": expected values of the game's
 * rules, Minecraft Wiki as of 2026, not measured here unless stated).
 * Farms that turn space and time into items (moss, kelp, mobs) are not
 * conversions: they are redstack assemblies with measured rates.
 *
 * Brewing and villager trades are game data (index.ts, trades.ts). Not
 * covered: enchanting (random results).
 */

import type { Conversion } from "@redstack/economy";

const mc = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);

/** Composter chance per item (Minecraft Wiki "Composter"). Tags first, single items override them. */
const COMPOST: ReadonlyArray<readonly [number, readonly string[]]> = [
  [0.3, ["#leaves", "#saplings", "beetroot_seeds", "dried_kelp", "glow_lichen", "short_grass", "hanging_roots", "kelp", "mangrove_roots", "melon_seeds", "moss_carpet", "pink_petals", "pitcher_pod", "pumpkin_seeds", "seagrass", "small_dripleaf", "sweet_berries", "torchflower_seeds", "wheat_seeds", "pale_moss_carpet", "pale_hanging_moss"]],
  [0.5, ["cactus", "dried_kelp_block", "flowering_azalea_leaves", "glow_berries", "melon_slice", "nether_sprouts", "sugar_cane", "tall_grass", "twisting_vines", "vine", "weeping_vines"]],
  [0.65, ["#small_flowers", "apple", "azalea", "beetroot", "big_dripleaf", "carrot", "cocoa_beans", "fern", "large_fern", "lily_pad", "melon", "moss_block", "brown_mushroom", "red_mushroom", "nether_wart", "potato", "pumpkin", "carved_pumpkin", "crimson_fungus", "warped_fungus", "crimson_roots", "warped_roots", "sea_pickle", "shroomlight", "spore_blossom", "wheat", "pale_moss_block", "sunflower", "lilac", "rose_bush", "peony"]],
  [0.85, ["baked_potato", "bread", "cookie", "flowering_azalea", "hay_block", "brown_mushroom_block", "red_mushroom_block", "mushroom_stem", "nether_wart_block", "warped_wart_block", "pitcher_plant", "torchflower"]],
  [1, ["cake", "pumpkin_pie"]],
];

/** Expected drops per gold ingot (Java Edition bartering table, total weight 459). Items that differ only by components are left out. */
const BARTER: ReadonlyArray<readonly [string, number, number, number]> = [
  // item, weight, min, max
  ["iron_nugget", 10, 10, 36],
  ["ender_pearl", 10, 2, 4],
  ["string", 20, 3, 9],
  ["quartz", 20, 5, 12],
  ["obsidian", 40, 1, 1],
  ["crying_obsidian", 40, 1, 3],
  ["fire_charge", 40, 1, 1],
  ["leather", 40, 2, 4],
  ["soul_sand", 40, 2, 8],
  ["nether_brick", 40, 2, 8],
  ["spectral_arrow", 40, 6, 12],
  ["gravel", 40, 8, 16],
  ["blackstone", 40, 8, 16],
];
const BARTER_WEIGHT = 459;

const COPPER_STAGES = ["", "exposed_", "weathered_", "oxidized_"] as const;

export function mechanics(tags: ReadonlyMap<string, readonly string[]>, items: ReadonlySet<string>): Conversion[] {
  const out: Conversion[] = [];
  const expand = (ids: readonly string[]): string[] =>
    ids.flatMap((id) => {
      if (!id.startsWith("#")) return [mc(id)];
      const t = tags.get(mc(id.slice(1)));
      if (!t) throw new Error(`Mechanics: unknown item tag ${id}.`);
      return [...t];
    });

  // Composting: the first item into an empty composter always adds a layer, then 6 more chance rolls, then 1 bone meal
  const chance = new Map<string, number>();
  for (const [p, ids] of COMPOST) for (const item of expand(ids)) chance.set(item, p);
  for (const [item, p] of chance) {
    out.push({
      id: `mechanic:compost/${item.replace(/^minecraft:/, "")}`,
      kind: "composting",
      inputs: [{ options: [item], count: 1 + 6 / p }],
      outputs: { "minecraft:bone_meal": 1 },
      automatic: true,
      basis: "game-mechanic",
      note: `${Math.round(p * 100)} % per layer; 1 + 6/${p} items per bone meal when the composter is emptied every time`,
    });
  }

  out.push({
    id: "mechanic:barter",
    kind: "bartering",
    inputs: [{ options: ["minecraft:gold_ingot"], count: 1 }],
    outputs: Object.fromEntries(BARTER.map(([item, w, lo, hi]) => [mc(item), (w / BARTER_WEIGHT) * ((lo + hi) / 2)])),
    automatic: true,
    mixed: true,
    basis: "game-mechanic",
    note: "Expected drops per ingot; 39 of 459 weight (potions, water bottles, Soul Speed book and boots) are not counted. One barter takes 6 s per piglin",
  });

  // Bone meal on a sunflower, lilac, rose bush or peony drops one of it (dispenser: automatic)
  for (const f of ["sunflower", "lilac", "rose_bush", "peony"]) {
    out.push({ id: `mechanic:bone_meal_on/${f}`, kind: "bone-meal", inputs: [{ options: ["minecraft:bone_meal"], count: 1 }], outputs: { [mc(f)]: 1 }, automatic: true, basis: "game-mechanic", note: "Dispenser with bone meal facing the tall flower" });
  }

  // Shears on a pumpkin, by a player only: a dispenser with shears harvests beehives and shears entities, nothing
  // else (ShearsDispenseItemBehavior, 26.3; experiment dispenser-shears-pumpkin: shears unused, no seeds)
  out.push({ id: "mechanic:carve_pumpkin", kind: "shearing", inputs: [{ options: ["minecraft:pumpkin"], count: 1 }], outputs: { "minecraft:carved_pumpkin": 1, "minecraft:pumpkin_seeds": 4 }, automatic: false, mixed: true, basis: "game-mechanic", note: "A player with shears (238 uses); dispensers cannot" });

  // A dispenser fills a bucket from a water source
  out.push({ id: "mechanic:fill_water_bucket", kind: "bucket", inputs: [{ options: ["minecraft:bucket"], count: 1 }], outputs: { "minecraft:water_bucket": 1 }, automatic: true, basis: "game-mechanic" });

  // A dispenser fills a glass bottle from a water source: the start of every potion
  out.push({ id: "mechanic:fill_water_bottle", kind: "bucket", inputs: [{ options: ["minecraft:glass_bottle"], count: 1 }], outputs: { "minecraft:potion{water}": 1 }, automatic: true, basis: "game-mechanic" });

  // Axe on a log or stem: stripped (by hand; the axe wears)
  for (const item of items) {
    const base = item.replace(/^minecraft:/, "");
    const stripped = mc(`stripped_${base}`);
    if (!base.startsWith("stripped_") && items.has(stripped)) {
      out.push({ id: `mechanic:strip/${base}`, kind: "stripping", inputs: [{ options: [item], count: 1 }], outputs: { [stripped]: 1 }, automatic: false, basis: "game-mechanic", note: "Axe by hand" });
    }
  }

  // Concrete powder hardens next to water; mined back as concrete (by hand)
  for (const powder of tags.get("minecraft:concrete_powders") ?? []) {
    const concrete = powder.replace(/_powder$/, "");
    if (items.has(concrete)) {
      out.push({ id: `mechanic:harden/${concrete.replace(/^minecraft:/, "")}`, kind: "hardening", inputs: [{ options: [powder], count: 1 }], outputs: { [concrete]: 1 }, automatic: false, basis: "game-mechanic", note: "Place next to water, mine with a pickaxe" });
    }
  }

  // Copper oxidises one stage at a time while the chunk is loaded (random ticks: hours per stage)
  for (const item of items) {
    const base = item.replace(/^minecraft:/, "");
    if (COPPER_STAGES.slice(1).some((s) => base.startsWith(s)) || base.startsWith("waxed_")) continue;
    let from = item;
    for (const stage of COPPER_STAGES.slice(1)) {
      const next = mc(base === "copper_block" ? `${stage}copper` : `${stage}${base}`);
      if (!items.has(next)) break;
      out.push({ id: `mechanic:oxidise/${next.replace(/^minecraft:/, "")}`, kind: "oxidation", inputs: [{ options: [from], count: 1 }], outputs: { [next]: 1 }, automatic: true, basis: "game-mechanic", note: "Placed blocks age by random ticks; takes hours per stage" });
      from = next;
    }
  }
  return out;
}

/**
 * Items that common AFK farms produce: the first rows of a price sheet. A
 * starting list for valuation, not a claim about any farm's rate.
 */
export const COMMON_FARM_PRODUCTS: readonly string[] = [
  "cactus", "sugar_cane", "kelp", "dried_kelp", "dried_kelp_block", "bamboo", "pumpkin", "melon_slice", "melon", "wheat",
  "carrot", "potato", "beetroot", "sweet_berries", "glow_berries", "cocoa_beans", "nether_wart", "moss_block", "bone_meal",
  "bone", "rotten_flesh", "arrow", "string", "spider_eye", "gunpowder", "ender_pearl", "blaze_rod", "slime_ball",
  "magma_cream", "gold_nugget", "gold_ingot", "iron_ingot", "iron_nugget", "copper_ingot", "raw_copper", "cobblestone",
  "stone", "basalt", "obsidian", "white_wool", "honeycomb", "honey_bottle", "ink_sac", "glow_ink_sac", "feather",
  "leather", "egg", "prismarine_shard", "prismarine_crystals", "ghast_tear", "wither_skeleton_skull", "coal", "oak_log",
  "spruce_log", "birch_log", "ice", "snowball", "clay_ball", "sand", "gravel", "flint", "quartz", "blackstone",
  "netherrack", "tnt", "emerald", "totem_of_undying", "redstone", "glowstone_dust", "lapis_lazuli", "sea_pickle",
  "lily_pad", "shroomlight", "nether_wart_block", "warped_wart_block", "crimson_stem", "warped_stem", "brown_mushroom",
  "red_mushroom", "lava_bucket", "chicken", "beef", "porkchop", "rabbit_hide", "turtle_scute", "armadillo_scute",
  "ochre_froglight", "verdant_froglight", "pearlescent_froglight", "amethyst_shard", "pointed_dripstone", "sunflower",
  "lilac", "rose_bush", "peony", "paper", "name_tag",
].map((i) => `minecraft:${i}`);
