/**
 * Named palettes (see palette.ts). Each follows the builders' rule of two or three main blocks,
 * one accent and a contrast in texture: smooth against rough, light against dark.
 */

import { type Palette, definePalette } from "./palette.js";

/** Dark: deepslate bricks with polished pillars, tiles below, copper as the accent. */
export const DEEPSLATE = definePalette({
  name: "deepslate",
  description: "Dark deepslate bricks, polished deepslate pillars and caps, tiled floors, a copper accent, cyan glass.",
  roles: {
    wall: { block: "deepslate_bricks", mix: [["cracked_deepslate_bricks", 0.12]], corner: "polished_deepslate", top: "polished_deepslate" },
    frame: { block: "polished_deepslate" },
    floor: { block: "deepslate_tiles", mix: [["cracked_deepslate_tiles", 0.1]] },
    support: { block: "polished_blackstone" },
    accent: { block: "waxed_cut_copper" },
    window: { block: "cyan_stained_glass" },
  },
  light: "soul_lantern",
});

/** Warm: timber framing – dark oak pillars, beams and rims, spruce planks between, a stone base. */
export const TIMBER = definePalette({
  name: "timber",
  description: "Spruce planks framed by dark oak pillars, rims and beams under the redstone, on a stone-brick base; copper accent. Wood near lava keeps its stone.",
  roles: {
    wall: { block: "spruce_planks", corner: "stripped_dark_oak_log", base: "stone_bricks", top: "dark_oak_planks" },
    frame: { block: "stripped_dark_oak_log" },
    floor: { block: "stone_bricks", mix: [["mossy_stone_bricks", 0.08], ["cracked_stone_bricks", 0.08]] },
    support: { block: "dark_oak_planks" },
    accent: { block: "waxed_cut_copper" },
    window: { block: "glass" },
  },
});

/** Light: quartz bricks and pillars on a grey tuff base, a teal copper accent. */
export const QUARTZ = definePalette({
  name: "quartz",
  description: "Quartz-brick walls between quartz pillars with smooth quartz rims, a polished tuff base and floors, teal copper accent, white glass.",
  roles: {
    wall: { block: "quartz_bricks", corner: "quartz_pillar", top: "smooth_quartz", base: "polished_tuff" },
    frame: { block: "quartz_pillar" },
    floor: { block: "polished_tuff" },
    support: { block: "polished_tuff" },
    accent: { block: "waxed_oxidized_cut_copper" },
    window: { block: "white_stained_glass" },
  },
});

export const PALETTES: Readonly<Record<string, Palette>> = { deepslate: DEEPSLATE, timber: TIMBER, quartz: QUARTZ };

/** A palette by name; throws with the known names otherwise. */
export function paletteNamed(name: string): Palette {
  const p = PALETTES[name];
  if (!p) throw new Error(`Unknown palette "${name}". Known palettes: ${Object.keys(PALETTES).join(", ")}.`);
  return p;
}
