/**
 * Item conversions that are game mechanics, not recipes: composting,
 * bone meal on tall flowers, stripping logs, hardening concrete,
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
import { compostChances, itemFacts } from "@redstack/mechanics";

const mc = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);

const COPPER_STAGES = ["", "exposed_", "weathered_", "oxidized_"] as const;

export function mechanics(tags: ReadonlyMap<string, readonly string[]>, items: ReadonlySet<string>, mud: readonly string[] = []): Conversion[] {
  const out: Conversion[] = [];
  // CauldronInteractions.shulkerBoxInteraction consumes one water level.
  // Use only empty boxes: transmuteCopy preserves the original contents.
  const dyed = tags.get(mc("shulker_boxes"))?.filter(i => i.endsWith("_shulker_box"));
  if (dyed?.length) out.push({
    id: "mechanic:wash_shulker_box", kind: "washing", automatic: false, basis: "game-mechanic",
    player: { actions: ["wash"], ticks: 16, basis: "measured", ref: "docs/experiments/box-washer.md#full-shifts" },
    inputs: [{ options: dyed, count: 1 }], outputs: { [mc("shulker_box")]: 1 },
    note: "Wash an empty dyed box in a water cauldron by hand. Refill from a local water source every three uses.",
  });
  if (mud.length) {
    if (mud.some(i => typeof i !== "string" || !items.has(i))) throw new Error("Check convertible_to_mud: expected direct block item IDs.");
    out.push({ id: "mechanic:wet_dirt", kind: "wetting", inputs: [
      { options: mud, count: 1 }, { options: ["minecraft:potion{water}"], count: 1 }],
      outputs: { "minecraft:mud": 1, "minecraft:glass_bottle": 1 }, automatic: false, basis: "game-mechanic",
      note: "PotionItem.useOn: place dirt, apply a water bottle to the top or side and break the mud by hand." });
  }
  if (items.has(mc("rooted_dirt"))) out.push({ id: "mechanic:hoe_rooted_dirt", kind: "tilling",
    inputs: [{ options: [mc("rooted_dirt")], count: 1 }, { options: [mc("iron_hoe")], count: 1 / itemFacts("iron_hoe").maxDamage }],
    outputs: { "minecraft:dirt": 1, "minecraft:hanging_roots": 1 }, automatic: false, mixed: true, basis: "game-mechanic",
    note: "HoeItem: till rooted dirt with an unenchanted iron hoe. Break the dirt by hand." });
  // Composting: the first item into an empty composter always adds a layer, then 6 more chance rolls, then 1 bone meal
  for (const [item, p] of Object.entries(compostChances)) {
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

  // Bone meal on a sunflower, lilac, rose bush or peony drops one of it (dispenser: automatic)
  for (const f of ["sunflower", "lilac", "rose_bush", "peony"]) {
    out.push({ id: `mechanic:bone_meal_on/${f}`, kind: "bone-meal", inputs: [{ options: ["minecraft:bone_meal"], count: 1 }], outputs: { [mc(f)]: 1 }, automatic: true, basis: "game-mechanic", note: "Dispenser with bone meal facing the tall flower" });
  }

  // Shears on a pumpkin, by a player only: a dispenser with shears harvests beehives and shears entities, nothing
  // else (ShearsDispenseItemBehavior, 26.3; experiment dispenser-shears-pumpkin: shears unused, no seeds)
  out.push({ id: "mechanic:carve_pumpkin", kind: "shearing", inputs: [
    { options: ["minecraft:pumpkin"], count: 1 },
    { options: ["minecraft:shears"], count: 1 / itemFacts("shears").maxDamage },
  ], outputs: { "minecraft:carved_pumpkin": 1, "minecraft:pumpkin_seeds": 4 }, automatic: false, mixed: true, basis: "game-mechanic", note: "A player with unenchanted shears; dispensers cannot" });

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
      if (["copper_block", "cut_copper"].includes(base)) {
        out.push({ id: `mechanic:scrape/${next.slice(10)}`, kind: "scraping", inputs: [
          { options: [next], count: 1 }, { options: [mc("iron_axe")], count: 1 / itemFacts("iron_axe").maxDamage },
          { options: [mc("iron_pickaxe")], count: 1 / itemFacts("iron_pickaxe").maxDamage }],
          outputs: { [from]: 1 }, automatic: false, basis: "game-mechanic",
          note: "AxeItem: scrape one oxidation stage and mine the block. Use unenchanted iron tools." });
      }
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
