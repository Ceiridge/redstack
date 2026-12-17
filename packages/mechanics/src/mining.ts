// Java 26.3: DropExperienceBlock and RedStoneOreBlock. No Silk Touch.
export const oreXp: Readonly<Record<string, readonly [number, number]>> = {
  coal: [0, 2], copper: [0, 0], iron: [0, 0], gold: [0, 0], redstone: [1, 5],
  lapis: [2, 5], diamond: [3, 7], emerald: [3, 7], nether_gold: [0, 1], nether_quartz: [2, 5],
};

// Carpet held attack + four-tick use. See docs/experiments/fortune-station.md.
export const fortuneStations = {
  redstone: { ore: "minecraft:deepslate_redstone_ore", item: "minecraft:redstone", mean: 6, efficiency: 3, ticks: 56 / 3 },
  diamond: { ore: "minecraft:deepslate_diamond_ore", item: "minecraft:diamond", mean: 2.2, efficiency: 5, ticks: 32 / 3 },
} as const;

/** Place and mine one block on dry ground, with no status effects. */
export function miningCycle(block: string, fortune: number) {
  const station = fortune === 3 ? Object.values(fortuneStations).find(s => s.ore === block) : undefined;
  const efficiency = station?.efficiency ?? 5;
  const hardness = block.startsWith("minecraft:deepslate_") ? 4.5 : 3;
  // Netherite speed + Efficiency. Allow one start tick and five delay ticks.
  const estimate = Math.ceil(30 * hardness / (9 + efficiency ** 2 + 1)) + 6;
  return {
    actions: ["place", "break"], tool: "minecraft:netherite_pickaxe",
    enchantments: { fortune, efficiency, unbreaking: 3, mending: 1 },
    wear: 0.25, ticks: station?.ticks ?? estimate, basis: station ? "measured" : "estimate",
    ref: station ? "docs/experiments/fortune-station.md" : undefined,
  } as const;
}
