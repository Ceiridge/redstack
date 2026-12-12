/**
 * Block registry: facts about blocks (properties, tags, shape, colour).
 *
 * The core only defines the interface; @redstack/nucleation implements it from
 * Nucleation's built-in block table. Everything that needs block facts takes a
 * registry as an optional argument, so the core stays dependency-free.
 */

import { CLASS_TAGS } from "./block-classes.js";

export interface BlockInfo {
  readonly id: string;
  /** Official definition kind, e.g. "minecraft:fence" */
  readonly kind: string;
  readonly tags: readonly string[];
  /** Property name → allowed values */
  readonly properties: Readonly<Record<string, readonly string[]>>;
  readonly defaultState: Readonly<Record<string, string>>;
  /** Occupies the whole cell */
  readonly fullCube: boolean;
  readonly hasBlockEntity: boolean;
  /** Average texture colour [r, g, b] */
  readonly color: readonly [number, number, number];
  /** Light level the block emits (0–15), if the registry knows it */
  readonly lightEmission?: number;
  /** Lets light through (glass, leaves, …), if the registry knows it */
  readonly transparent?: boolean;
}

export interface BlockRegistry {
  readonly id: string;
  info(id: string): BlockInfo | undefined;
  /** Block ids carrying a tag ("#minecraft:fences" or "minecraft:fences", or a redstack tag) */
  withTag(tag: string): readonly string[];
}

/** Whether `id` satisfies a material's `accepts` (tag or list). The curated class tags need no registry. */
export function accepts(registry: BlockRegistry | undefined, accepted: string | readonly string[], id: string): boolean {
  if (typeof accepted !== "string") return accepted.includes(id);
  const curated = CLASS_TAGS[accepted.replace(/^#/, "")];
  if (curated) return curated.includes(id);
  if (!registry) throw new Error(`Checking ${id} against ${accepted} needs a block registry.`);
  return registry.withTag(accepted).includes(id);
}
