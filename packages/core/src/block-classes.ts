/**
 * Block classes: curated sets of full blocks that behave the same wherever a
 * farm can tell the difference. A palette may swap a block only for another
 * block of the same class (palette.ts).
 *
 * The block registry knows shape, block entities, light and tags, but not
 * redstone conductivity, piston behaviour, friction or flammability. So the
 * classes are lists, written down here and cross-checked against the
 * registry in the nucleation tests.
 *
 * Every block in "opaque" is a full cube with sturdy faces that
 *   - conducts redstone (dust, repeaters, comparators power it; torches stand on it),
 *   - moves normally with pistons (pushed and pulled, sticks to slime and honey, is not sticky itself),
 *   - does not fall (no sand, gravel, concrete powder),
 *   - has no block entity, emits no light, blocks all light,
 *   - lets mobs spawn on it, has normal friction (no ice, slime, honey, soul sand),
 *   - does not change by itself (no unwaxed copper, grass, moss, coral, ice),
 *   - does not occlude or dampen vibrations (no wool) and makes none (no amethyst),
 *   - does not interact with water (no sponge, magma, soul sand).
 * Wood blocks are in "opaque" as well, but burn: palettes keep them away from fire (style-checks.ts).
 *
 * Every block in "window" is a full cube that lets light through, does not
 * conduct, moves normally with pistons, lets no mob spawn on it and has no
 * block entity (glass and the stained glasses; not tinted glass, which blocks light).
 */

export type BlockClass = "opaque" | "window";

export interface BlockBehaviour {
  readonly class: BlockClass;
  /** Catches fire from lava or fire nearby */
  readonly flammable: boolean;
}

const COLORS = [
  "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
  "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black",
] as const;

const COPPER_STAGES = ["", "exposed_", "weathered_", "oxidized_"] as const;

/** Opaque conductors that do not burn. */
export const STONE_LIKE: readonly string[] = [
  "stone", "cobblestone", "mossy_cobblestone", "smooth_stone",
  "stone_bricks", "mossy_stone_bricks", "cracked_stone_bricks", "chiseled_stone_bricks",
  "andesite", "polished_andesite", "diorite", "polished_diorite", "granite", "polished_granite",
  "deepslate", "cobbled_deepslate", "polished_deepslate", "deepslate_bricks", "cracked_deepslate_bricks",
  "deepslate_tiles", "cracked_deepslate_tiles", "chiseled_deepslate",
  "tuff", "polished_tuff", "tuff_bricks", "chiseled_tuff", "chiseled_tuff_bricks",
  "calcite", "dripstone_block",
  "blackstone", "polished_blackstone", "polished_blackstone_bricks", "cracked_polished_blackstone_bricks", "chiseled_polished_blackstone",
  "basalt", "polished_basalt", "smooth_basalt",
  "bricks", "mud_bricks", "packed_mud",
  "terracotta", ...COLORS.map((c) => `${c}_terracotta`),
  ...COLORS.map((c) => `${c}_concrete`),
  "quartz_block", "smooth_quartz", "quartz_bricks", "chiseled_quartz_block", "quartz_pillar",
  "sandstone", "smooth_sandstone", "cut_sandstone", "chiseled_sandstone",
  "red_sandstone", "smooth_red_sandstone", "cut_red_sandstone", "chiseled_red_sandstone",
  "prismarine", "prismarine_bricks", "dark_prismarine",
  "end_stone", "end_stone_bricks", "purpur_block", "purpur_pillar",
  "nether_bricks", "red_nether_bricks", "cracked_nether_bricks", "chiseled_nether_bricks",
  // Nether wood does not burn
  "crimson_planks", "warped_planks", "crimson_stem", "warped_stem", "stripped_crimson_stem", "stripped_warped_stem",
  "crimson_hyphae", "warped_hyphae", "stripped_crimson_hyphae", "stripped_warped_hyphae",
  // Only waxed copper: unwaxed copper oxidises, and each step is a block change an observer sees
  ...COPPER_STAGES.flatMap((s) => [`waxed_${s}copper${s ? "" : "_block"}`, `waxed_${s}cut_copper`, `waxed_${s}chiseled_copper`]),
].map((id) => `minecraft:${id}`);

const WOODS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak"] as const;

/** Opaque conductors that burn. */
export const WOOD_LIKE: readonly string[] = [
  ...WOODS.flatMap((w) => [`${w}_planks`, `${w}_log`, `stripped_${w}_log`, `${w}_wood`, `stripped_${w}_wood`]),
  "bamboo_planks", "bamboo_mosaic",
].map((id) => `minecraft:${id}`);

/** See-through full blocks that let light pass and do not conduct. */
export const WINDOW_LIKE: readonly string[] = ["glass", ...COLORS.map((c) => `${c}_stained_glass`)].map((id) => `minecraft:${id}`);

const BEHAVIOUR = new Map<string, BlockBehaviour>([
  ...STONE_LIKE.map((id) => [id, { class: "opaque", flammable: false }] as const),
  ...WOOD_LIKE.map((id) => [id, { class: "opaque", flammable: true }] as const),
  ...WINDOW_LIKE.map((id) => [id, { class: "window", flammable: false }] as const),
]);

/** How a block behaves, if it is in a curated class; undefined for every other block. */
export function behaviourOf(id: string): BlockBehaviour | undefined {
  return BEHAVIOUR.get(id.includes(":") ? id : `minecraft:${id}`);
}

/** The curated classes as tags, for material slots: "#redstack:opaque", "#redstack:window". */
export const CLASS_TAGS: Readonly<Record<string, readonly string[]>> = {
  "redstack:opaque": [...STONE_LIKE, ...WOOD_LIKE],
  "redstack:window": WINDOW_LIKE,
};

/** Blocks that set fire to flammable blocks nearby. */
export const FIRE_SOURCES: ReadonlySet<string> = new Set(["minecraft:lava", "minecraft:fire", "minecraft:soul_fire"]);

/**
 * Lava sets fire to the air next to a flammable block up to 2 cells up and 2 to the side
 * (LavaFluid.randomTick), so a block up to 3 cells away can catch fire; the box adds one cell of
 * margin. A flammable block is safe outside this box around every fire source.
 */
export const FIRE_REACH = { side: 4, up: 4, down: 1 } as const;
