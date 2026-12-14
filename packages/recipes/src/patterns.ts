import { mechanicsFor, raidPrinciple } from "@redstack/mechanics";
import type { Footprint } from "@redstack/economy";
import type { FarmSource, GameData } from "./index.js";
import { farmSources } from "./sources.js";
import { hardRaidSources } from "./events.js";

type Rule = "water" | "clear" | "two-wide" | "piston" | "open";
type Tile = { rows: string[]; plants: number; area: number };

/** Exhaust the periodic tiles. A set bit is a plant, its complement is
 * clearance, water or a machine aisle. Check edges against the next repeat. */
export function planting(rule: Rule, width: number, depth: number): Tile {
  const area = width * depth;
  if (![width, depth].every(n => Number.isSafeInteger(n) && n > 0) || area > 25) throw new Error("Use a tile with 1–25 cells.");
  const bit = (x: number, z: number) => 1 << ((x + width) % width + width * ((z + depth) % depth));
  const cells = Array.from({ length: area }, (_, i) => {
    const x = i % width, z = Math.floor(i / width);
    const sides = [bit(x - 1, z), bit(x + 1, z), bit(x, z - 1), bit(x, z + 1)];
    return { cell: 1 << i, sides: sides.reduce((a, b) => a | b),
      lane: bit(x - 1, z) | bit(x - 2, z) | bit(x + 1, z) | bit(x + 2, z), piston: bit(x - 1, z) };
  });
  const valid = (mask: number) => cells.every(c => {
    if (!(mask & c.cell)) return true;
    if (rule === "two-wide") return !(mask & c.lane);
    if (rule === "clear") return !(mask & c.sides);
    if (rule === "piston") return !(mask & c.piston);
    if (rule === "water") return (mask & c.sides) !== c.sides;
    return true;
  });
  // Every water cell serves at most four roots. A clear tile is an independent set.
  const upper = rule === "water" ? Math.floor(area * 4 / 5) : rule === "open" ? area :
    rule === "clear" ? Math.floor(area / 2) : depth * Math.floor(width / (rule === "two-wide" ? 3 : 2));
  for (let plants = upper; plants > 0; plants--) {
    // Enumerate masks with exactly this many set bits, lowest one first.
    for (let m = (1 << plants) - 1; m < 1 << area;) {
      if (valid(m)) return { area, plants, rows: Array.from({ length: depth }, (_, z) =>
        Array.from({ length: width }, (_, x) => m & bit(x, z) ? "#" : ".").join("")) };
      const low = m & -m, next = m + low;
      m = next | (((m ^ next) >>> 2) / low);
    }
  }
  throw new Error(`No ${rule} planting fits ${width}x${depth}.`);
}

export interface Principle {
  source: FarmSource;
  size: Footprint;
  tile?: Tile;
  method: string;
  units: number;
}

/** Estimate repeatable production units before choosing any layout.
 * The mechanism needs a renewable root, an automatic cut and a compatible collector. */
export function principles(game: GameData): Principle[] {
  const mc = mechanicsFor(game.version);
  const choices: Principle[] = [];
  for (const s of farmSources(game)) {
    if (s.playerActionsPerHour !== 0 || !s.harvestBlock || mc.blockFacts(s.harvestBlock).pushReaction !== "destroy") continue;
    const block = s.harvestBlock;
    const fed = !!s.inputsPerHour["minecraft:bone_meal"];
    const add = (tile: Tile, method: string, blocks: number, height: number, repeats: number, extraArea = 0, note = "") => {
      const units = tile.plants * repeats;
      const scale = (rates: FarmSource["outputsPerHour"], f: number) =>
        Object.fromEntries(Object.entries(rates).map(([id, n]) => [id, n * f]));
      const area = tile.area * repeats + extraArea;
      const outputsPerHour = scale(s.outputsPerHour, units);
      const inputsPerHour = scale(s.inputsPerHour, units);
      const feeds = Object.values(inputsPerHour).reduce((a, n) => a + Math.ceil(n / 9000), 0);
      const drains = Math.ceil(Object.values(outputsPerHour).reduce((a, b) => a + b, 0) / 9000);
      const lanes = feeds + drains;
      const size = { blocks: units * blocks + 12 * lanes, volume: area * height + 36 * lanes, area: area + 6 * lanes,
        basis: `estimate: ${blocks} placements/root, ${extraArea} extra floor cells, effective height ${height}, ${feeds} feed(s), ${drains} outlet(s). Excludes shared routing and bulk storage.` };
      choices.push({ tile, method, units, size, source: { ...s, id: `${s.id}/${method}`, unit: `${units} × ${s.unit}`,
        basis: "estimate", inputsPerHour, outputsPerHour,
        evidence: `${s.evidence} ${method}: ${drains} hopper outlets at 20 TPS.`,
        requirements: [note || s.requirements[0]!, ...s.requirements.slice(1), "Test trigger, collection and continuous reset before repeating the pattern."] } });
    };
    if (block === "cactus") {
      if (s.id === "source:cactus") add(planting("clear", 2, 2), "side-breaker", 4, 4, 16);
      continue;
    }
    if (block === "pumpkin" || block === "melon") {
      add({ rows: ["...", ".#.", "..."], area: 9, plants: 1 }, "four-mud-pistons", 55, 9, 4);
      continue;
    }
    if (!["sugar_cane", "bamboo", "kelp", "twisting_vines", "weeping_vines", "cave_vines"].includes(block)) continue;
    const wet = block === "kelp";
    const cane = block === "sugar_cane";
    const row = planting("piston", 2, 1);
    // The planting tile excludes the wiring, collector and access aisle.
    const repeat = fed ? 1 : 12;
    add(row, fed ? "feed-pulse" : "individual-observer", fed ? 22 : 17, 7, repeat, 4 * repeat);
    if (fed || wet || block.endsWith("vines")) continue;
    // A broad sweep trades collection risk for shared drive hardware.
    // Include docks and clearance. The 840-plant reference uses 66 m³ per root.
    const cut = cane ? "Keep two cane blocks above wet soil. Cut only the third block." : s.requirements[0]!;
    add(planting("two-wide", 3, 1), "shuttle-stream", 10, 22, 14 * 10, 0, `${cut} Push into two-wide streams.`);
    // Four tiles in a 10×10 field. Allow three cells around it for docks, turns and service.
    add(cane ? planting("water", 5, 5) : planting("open", 5, 5), "sweep-cart", 14, 12, 4, 16 ** 2 - 10 ** 2,
      `${cut} Sweep above rails. Check losses into water and cart unloading.`);
  }
  const raid = raidPrinciple();
  for (const source of hardRaidSources(game, raid)) choices.push({ source, units: 1, method: "raid-strip",
    size: { blocks: 800 + raid.glass, area: 420, volume: 52000, basis: `estimate: high strip, sorter and ${raid.glass} guide blocks` } });
  return choices;
}
