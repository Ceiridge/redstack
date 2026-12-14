import { B, component } from "@redstack/core";

/**
 * A two-way flying machine with harvesting blades between two docks (docs/experiments/sugar-cane-shuttle.md).
 *
 * Engine (8 blocks, travel along x): lower row y = 0: observer O1 (facing west), sticky piston P1 (facing east),
 * honey, honey; upper row y = 1: honey, honey, sticky piston P2 (facing west), observer O2 (facing east).
 * Blades (honey) on the lower row, the row that cuts: the front half (the two lower honey blocks, P2, O2) carries
 * `front` blades towards +z; the rear half (O1, P1, the two upper honey blocks) carries a step down at (0,1,-1)
 * and `back` blades towards -z. Each piston moves one half: at most 12 blocks, so front ≤ 8 and back ≤ 7.
 * Run the lower row at the height to cut: only the engine's upper row and the step pass above it.
 *
 * Probe-tested on Fabric 26.3 (examples/src/flying-machine-experiments.ts):
 * - Which observer sees a change decides the direction: a change in front of O1 (west) sends it east, in front of
 *   O2 (east) west. About 10 game ticks per block.
 * - Docks: obsidian before the leading half stops it; a trapdoor in the view of the arriving observer sends the
 *   machine back each time it opens or closes. Power the trapdoors (inputs `west`, `east`) with a square wave.
 * - Honey, not slime: moving slime blocks fling items up to 40 blocks away.
 *
 * Keep clear of movable blocks: every cell the blades sweep and every cell beside them (honey sticks to them and
 * the push exceeds 12 blocks: the machine stops). Plants, water and air are fine.
 */
export const HoneyShuttle = component(
  {
    name: "HoneyShuttle",
    description: "Two-way honey flying machine with blades on its upper row, docked at both ends. Inputs: west, east (each edge sends it off).",
    status: "draft",
    params: { travel: 16, front: 6, back: 6, westPowered: false, eastPowered: false },
  },
  (c, { travel, front, back, westPowered, eastPowered }) => {
    if (front < 0 || front > 8 || back < 0 || back > 7) throw new Error("HoneyShuttle: front must be 0 … 8 and back 0 … 7 (12 blocks per push).");
    if (!Number.isInteger(travel) || travel < 1) throw new Error("HoneyShuttle: travel is a positive number of blocks.");
    const honey = () => B.of("minecraft:honey_block");
    const obs = (facing: string) => B.of("minecraft:observer", { facing, powered: false });
    const sticky = (facing: string) => B.of("minecraft:sticky_piston", { facing, extended: false });
    c.block(obs("west")).at([0, 0, 0]);
    c.block(sticky("east")).at([1, 0, 0]);
    c.block(honey()).at([2, 0, 0]);
    c.block(honey()).at([3, 0, 0]);
    c.block(honey()).at([0, 1, 0]);
    c.block(honey()).at([1, 1, 0]);
    c.block(sticky("west")).at([2, 1, 0]);
    c.block(obs("east")).at([3, 1, 0]);
    for (let z = 1; z <= front; z++) c.block(honey()).at([3, 0, z]);
    if (back > 0) c.block(honey()).at([0, 1, -1]);
    for (let z = 1; z <= back; z++) c.block(honey()).at([0, 0, -z]);

    const east = 4 + travel;
    // Saved in the state their power gives them (`westPowered`, `eastPowered`): a trapdoor that flips when the
    // build settles sends the machine off before the field is finished
    const trapdoor = (powered: boolean) => B.of("minecraft:oak_trapdoor", { facing: "north", half: "bottom", open: powered, powered, waterlogged: false });
    // West dock: obsidian before the rear half's upper row, a trapdoor in O1's view
    c.block(B.of("minecraft:obsidian")).at([-1, 1, 0]);
    c.block(trapdoor(westPowered)).at([-1, 0, 0]);
    // East dock: obsidian before the front half's lower row, a trapdoor in O2's view
    c.block(B.of("minecraft:obsidian")).at([east, 0, 0]);
    c.block(trapdoor(eastPowered)).at([east, 1, 0]);

    // The swept volume: the lower row from -back to front, the upper row at z = 0 and the step at z = -1
    const swept = (x: number, y: number, z: number) => y === 0 ? z >= -back && z <= front : z === 0 || (z === -1 && back > 0);
    for (let x = 0; x < east; x++) {
      for (let z = -back; z <= front; z++) {
        for (const y of [0, 1]) {
          if (!swept(x, y, z)) continue;
          const own = x < 4 && ((y === 0 && (z === 0 || (x === 3 && z > 0) || (x === 0 && z < 0))) || (y === 1 && (z === 0 || (x === 0 && z === -1))));
          if (!own) c.keepClear([x, y, z]);
        }
      }
    }

    // The engine works by what the piston checks warn about elsewhere
    for (const p of [[1, 0, 0], [2, 1, 0]] as const) {
      c.accept("sticky-piston-drops", p, "the observer's pulse is shorter than the push: the piston leaves the half it pushed behind, which is how a flying machine moves");
    }
    c.accept("piston-blocked", [2, 1, 0], "the obsidian dock stops the machine: docked, the pushing piston cannot extend");
    c.input("west", [-2, 0, 0], { kind: "signal", description: "Power beside the west trapdoor: each edge sends a machine docked west to the east." });
    c.contract({ startup: "Clear the flight path and toggle the occupied dock.", full: "unknown",
      endpoints: { west: { role: "probe" }, east: { role: "probe" } } });
    c.input("east", [east + 1, 1, 0], { kind: "signal", description: "Power beside the east trapdoor: each edge sends a machine docked east to the west." });
    c.note(
      `Flying machine: ${travel} blocks between the docks, about ${travel * 10} game ticks per trip. Blades on the lower row from z = -${back} to ${front}. Nothing movable in or beside its path (honey sticks to it; glazed terracotta and obsidian do not stick). Build it docked at the west end, with the clocks off. Place the obsidian and trapdoors before the machine and its two observers last: an observer that sees a block placed in front of it sets the machine off.`,
      [0, 0, 0],
    );
  },
);
