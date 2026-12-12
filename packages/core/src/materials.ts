/**
 * Materials: a component asks for "a fence" or "any solid block", not for one
 * hard-coded block. Each slot has a tag that describes what is acceptable and a
 * default. Assemblies can override slots by role (e.g. to build with cheaper
 * blocks); the static checks verify overrides against the tag when a block
 * registry is available.
 *
 * Tags are vanilla block tags ("#minecraft:fences") or redstack tags
 * ("#redstack:solid") that a BlockRegistry defines from block properties.
 * "#redstack:opaque" and "#redstack:window" are curated block classes
 * (block-classes.ts): every block in one behaves the same where a farm can
 * tell, so palettes may swap them (palette.ts).
 */

export interface MaterialSlot {
  /** Role name used for overrides, e.g. "breaker" or "support" */
  readonly role: string;
  /** Acceptable blocks: "#namespace:tag", or an explicit list of block ids */
  readonly accepts: string | readonly string[];
  /** Block used when nothing is overridden */
  readonly default: string;
  readonly description?: string;
  /**
   * An older role whose override still applies when this role has none (e.g. "wall" falls back to
   * "solid"), so assemblies written before the role was split keep their choice.
   */
  readonly fallback?: string;
}

export function material(
  role: string,
  accepts: string | readonly string[],
  defaultId: string,
  description?: string,
  options: { readonly fallback?: string } = {},
): MaterialSlot {
  return { role, accepts, default: namespaced(defaultId), ...(description ? { description } : {}), ...(options.fallback ? { fallback: options.fallback } : {}) };
}

/** The same slot with another default block, e.g. a smooth-stone floor: `withDefault(M.floor, "smooth_stone")`. */
export function withDefault(slot: MaterialSlot, defaultId: string): MaterialSlot {
  return { ...slot, default: namespaced(defaultId) };
}

/** The block a slot gets under these overrides: its own role, then its fallback role, then the default. */
export function chooseMaterial(slot: MaterialSlot, choices: MaterialChoices): string {
  return choices[slot.role] ?? (slot.fallback ? choices[slot.fallback] : undefined) ?? slot.default;
}

/** Whether a value is a material slot (as opposed to a block or a block id). */
export function isMaterialSlot(x: unknown): x is MaterialSlot {
  return typeof x === "object" && x !== null && "role" in x && "accepts" in x && "default" in x;
}

/** Role → block id */
export type MaterialChoices = Readonly<Record<string, string>>;

export function namespaced(id: string): string {
  return id.includes(":") ? id : `minecraft:${id}`;
}

/** Common slots. Components may define their own with `material(...)`. */
export const M = {
  /** Holds water back while items cross a dry cell. */
  streamSign: material("streamSign", "#minecraft:wall_signs", "oak_wall_sign"),
  /**
   * Any full, solid, non-falling block without a block entity. Too coarse for new code: the tag also
   * admits non-conductors (glowstone), immovable blocks (obsidian), wool and ice. Use one of the
   * roles below; palettes never restyle "solid".
   */
  solid: material("solid", "#redstack:solid", "minecraft:stone", "full solid block"),
  /** Floors and the base layer: what players and items stand on. Opaque conductor (#redstack:opaque). */
  floor: material("floor", "#redstack:opaque", "minecraft:stone", "opaque full block (floor)", { fallback: "solid" }),
  /** Walls that enclose water, items or players. Opaque conductor. */
  wall: material("wall", "#redstack:opaque", "minecraft:stone", "opaque full block (wall)", { fallback: "solid" }),
  /** Pillars and beams that carry the build. Opaque conductor. */
  frame: material("frame", "#redstack:opaque", "minecraft:stone", "opaque full block (frame)", { fallback: "solid" }),
  /**
   * Blocks that carry or pass on something: under or behind dust, repeaters, comparators, torches,
   * levers, rails; under sand or a hopper. Opaque conductor with sturdy faces.
   */
  support: material("support", "#redstack:opaque", "minecraft:stone", "opaque full block that conducts (support)", { fallback: "solid" }),
  /** A block that marks something for the player (the switch, the input). Opaque conductor. */
  accent: material("accent", "#redstack:opaque", "minecraft:stone", "opaque full block (accent)", { fallback: "solid" }),
  /** See-through full blocks that let light pass and do not conduct (#redstack:window). */
  window: material("window", "#redstack:window", "minecraft:glass", "glass or stained glass (window)", { fallback: "glass" }),
  /** Blocks that cactus can stand on */
  cactusSoil: material("cactusSoil", "#minecraft:sand", "minecraft:sand", "sand or red sand"),
  /** Thin blocks that break cactus growth without blocking falling items much */
  cactusBreaker: material("cactusBreaker", "#minecraft:fences", "minecraft:oak_fence", "any fence"),
  /** Full blocks that are see-through (for windows and visual checks) */
  glass: material("glass", "#redstack:glass", "minecraft:glass", "any glass block"),
} as const;
