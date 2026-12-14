import { B, type Block, M, type Vec3, component } from "@redstack/core";
import { SMOKERS_PER_LINE, smokerInventory } from "./kelp-factory.js";

const kelp = "minecraft:kelp";
const BLOCK = "minecraft:dried_kelp_block";

/** Stacks of kelp each smoker of a `SmokerPair` holds with `tiers` tiers: barrels, intake, drain, separator and input hoppers, the smoker's slot */
export function pairStacksPerSmoker(tiers: number): number {
  return tiers * (27 + 5) + (tiers - 1) * 5 + 5 + 5 + 1;
}

/** Lane cells of one tier and the cells an item crosses between tiers: for the lap model */
export function pairPathCells(cells: number, tiers: number): { readonly water: number; readonly lift: number } {
  // Per tier: the inlet (pocket and seam cell) and the lane; per transition the stream under the gates; the return
  // stream from the last exit to the lift; the lift's top run and gate
  return { water: tiers * (2 + cells) + (tiers - 1) * 3 + 4 + 3, lift: 2 * tiers + 3 };
}

/**
 * Two mirrored smoker modules side by side, each 4 wide with its own kelp lane, sharing the column between them
 * (x = 4). Built for density: per cell along z four smokers, and above each smoker `tiers` barrels, each filled by its
 * own intake hopper from a lane of its own (docs/designs/kelp-smoker-station.md, "compact").
 *
 * Module A (x = 0 … 3; B is its mirror image, x = 8 … 5). Per cell z = 0 … cells-1:
 *
 *   x:          0                 1 / 2                       3
 *   tier k, lane row y = -2k:
 *               wall (k = 0) /    pane lane: kelp rides the   wall / hopper down
 *               hopper down       seam, +z on even tiers,
 *               (drains the       -z on odd ones
 *               barrel above)
 *   intake row y = -2k-1:
 *               barrel            hopper → west / → east      barrel
 *   S0 = -2t:   hopper down       solid (a hopper under an    hopper down
 *                                 intake hopper would pull)
 *   S1:         input hopper      fuel line (U: +z at x = 1,  input hopper
 *                                 back -z at x = 2)
 *   S2:         smoker            fuel branch → smoker        smoker
 *   S3:         output line → -z  (free)                      output line → -z
 *
 * Ends: a tier's exit and the next tier's inlet share one slice (z = cells at the far end, z = -1 at the head): the
 * gates on the lane row, a stream one row lower that runs east over the next inlet and ends in an open fence gate at
 * x = 3. The items fall through it into the inlet pocket's single cell (x = 3), whose current comes from the water
 * source at x = 4 (shared with the mirror module): they slide west under a trapdoor until the inlet's waterlogged chest
 * stops them on the seam. A one-cell pocket with no source beside it would have no current: a source alone, or water
 * falling into the cell, pushes items nowhere sideways (FlowingFluid.getFlow), so they would stay in the pocket.
 *
 * The last tier (an even count of tiers) leaves at the head: under its gates a stream runs east and turns -z
 * (`exitWest`, `exitEast` at x = 3 and 5, z = -3), e.g. into a bubble lift that brings the kelp back over the top
 * inlet (`inWest`, `inEast`: the pocket cell at z = -1 and the cell above it, where a gate drops the kelp in).
 *
 * Fuel: a hopper column at the head (x = 0 and 8, z = -1) from y = 1 (`coalWest`, `coalEast`: drop coal blocks onto
 * it) down to S1, then into a U of hopper lines. Blocks: each output line ends in a crafter at the head (z = -1, S3)
 * that puts its blocks into a hopper line in front of it (z = -2); the lines meet at x = 4 and leave at (4, S3, -3)
 * (`out`). The crafters fire when the dust lying on them (S2, z = -1) is powered: `trigger`, a pulse into the dust at
 * x = 0 from z = -2 (an observer facing north there). The caller covers the head inlets (y = 1, z = -1, x = 1 … 7) and
 * provides the trigger.
 */
export const SmokerPair = component(
  {
    name: "SmokerPair",
    description: "Two mirrored 4-wide smoker modules with barrel tiers. Inputs: inWest, inEast (loose kelp), coalWest, coalEast (fuel), trigger. Outputs: out (dried kelp blocks), exitWest, exitEast (kelp no hopper took).",
    status: "game-tested",
    params: { cells: 10, tiers: 2, fuel: "minecraft:coal_block", itemsPerFuel: 80 },
  },
  (c, { cells, tiers, fuel, itemsPerFuel }) => {
    if (!Number.isSafeInteger(cells) || cells < 1 || cells > SMOKERS_PER_LINE) throw new Error(`SmokerPair: cells must be 1 … ${SMOKERS_PER_LINE} (one output line per smoker row).`);
    if (!Number.isSafeInteger(tiers) || tiers < 2 || tiers % 2 !== 0) throw new Error("SmokerPair: tiers must be an even number, at least 2 (the last tier leaves at the head).");
    const L = cells;
    const t = tiers;
    const S0 = -2 * t;
    const S1 = S0 - 1;
    const S2 = S0 - 2;
    const S3 = S0 - 3;
    const placed = new Set<string>();
    const solid = () => c.materialBlock(M.wall);
    const barrel = () => B.of("barrel", { facing: "up", open: false });
    const gate = (facing: string) => B.of("oak_fence_gate", { facing, open: true, in_wall: false, powered: false });

    for (const side of [0, 1] as const) {
      // Local x u (0 … 4, 4 = the shared column) and local directions; module B is the mirror image
      const X = (u: number) => (side === 0 ? u : 8 - u);
      const W = side === 0 ? "west" : "east";
      const E = side === 0 ? "east" : "west";
      const at = (u: number, y: number, z: number): Vec3 => [X(u), y, z];
      const put = (u: number, y: number, z: number, block: Block | (() => Block), group?: string) => {
        const p = at(u, y, z);
        const k = p.join(",");
        // The shared column is built once
        if (placed.has(k)) return;
        placed.add(k);
        const cell = c.block(typeof block === "function" ? block() : block).at(p);
        if (group) c.group(group, cell);
      };
      const clear = (u: number, y: number, z: number) => {
        const p = at(u, y, z);
        placed.add(p.join(","));
        c.keepClear(p);
      };
      const wall = (u: number, y: number, z: number) => put(u, y, z, solid);

      // Fuel column at the head: coal blocks dropped onto its top hopper (y = 1) go down to S1
      for (let y = 1; y >= S0; y--) put(0, y, -1, B.hopper().outputTo("down"));
      put(0, S1, -1, B.hopper().outputTo(E));
      put(1, S1, -1, B.hopper().outputTo("south"));
      wall(2, S1, -1);

      for (let k = 0; k < t; k++) {
        const y = -2 * k;
        const forward = k % 2 === 0;
        const zIn = forward ? -1 : L;
        const zOut = forward ? L : -1;
        const beyondIn = forward ? -2 : L + 1;
        const beyondOut = forward ? L + 1 : -2;
        const firstCell = forward ? 0 : L - 1;
        for (let z = 0; z < L; z++) {
          const i = forward ? z : L - 1 - z;
          const wet = Math.floor((i + 1) / 8) % 2 === 0 ? 1 : 2;
          for (const u of [1, 2]) {
            if (u !== wet) put(u, y, z, B.of("glass_pane"));
            else if ((i + 1) % 8 === 0) put(u, y, z, B.water());
            else clear(u, y, z);
          }
          // Leave only the last taps and their barrels empty in the farthest-tap test, not the drains above.
          const last = k === t - 1 && i === L - 1;
          for (const u of [0, 3]) {
            if (k === 0) wall(u, y, z);
            else put(u, y, z, B.hopper().outputTo("down"), "tapPrefill");
          }
          for (const u of [0, 3]) {
            put(u, y - 1, z, barrel, "smokerBarrels");
            c.group(last ? "lastBarrels" : "tapPrefill", at(u, y - 1, z));
          }
          put(1, y - 1, z, B.hopper().outputTo(W), last ? "lastTaps" : "tapPrefill");
          put(2, y - 1, z, B.hopper().outputTo(E), last ? "lastTaps" : "tapPrefill");
        }
        // Inlet: waterlogged chest (wet cell), trapdoor over packed ice (dry cell), the pocket's cell and its source
        put(1, y, zIn, B.chest().with({ waterlogged: true, facing: W }));
        c.accept("blocked-lid", at(1, y, zIn), "a waterlogged chest that stops items in the inlet; nobody opens it");
        put(2, y, zIn, B.of("iron_trapdoor", { half: "top", open: false, waterlogged: false, facing: "north", powered: false }));
        put(2, y - 1, zIn, B.of("packed_ice"));
        clear(3, y, zIn);
        put(3, y - 1, zIn, B.of("packed_ice"));
        // The shared source is a waterlogged chest. Water passes its 1/16 inset into both pockets, but an item that
        // overshoots the pocket cannot enter it. A plain source between two pockets has no current of its own, and
        // items that slid into it stayed there (docs/experiments/kelp-station-pocket.md).
        put(4, y, zIn, B.chest().with({ waterlogged: true, facing: "north" }));
        c.accept("blocked-lid", at(4, y, zIn), "a waterlogged chest as the shared water source; nobody opens it");
        wall(4, y - 1, zIn);
        wall(4, y, firstCell);
        wall(1, y - 1, zIn);
        if (zIn !== -1) wall(0, y, zIn);
        for (const u of [1, 2, 3, 4]) wall(u, y, beyondIn);
        // Above the source: the caller's cover at the head, the end of the transition stream elsewhere
        if (k > 0) wall(4, y + 1, zIn);

        // Exit: gates, stop walls
        put(1, y, zOut, gate(forward ? "south" : "north"));
        put(2, y, zOut, gate(forward ? "south" : "north"));
        for (const u of [1, 2]) wall(u, y, beyondOut);
        if (zOut !== -1) wall(0, y, zOut);
        wall(3, y, zOut);
        if (k === 0) for (const z of [zOut, beyondOut]) for (const u of [1, 2]) wall(u, y + 1, z);
        if (k < t - 1) {
          // Transition: a stream east under the gates, an open gate at x = 3 over the next tier's pocket
          put(1, y - 1, zOut, B.water());
          clear(2, y - 1, zOut);
          if (k === 0) c.group("firstTransition", at(2, y - 1, zOut));
          put(3, y - 1, zOut, gate(E));
          if (zOut !== -1) wall(0, y - 1, zOut);
          for (const u of [1, 2, 3]) wall(u, y - 1, beyondOut);
        } else {
          // Return: a stream east under the gates that turns -z at x = 3 and leaves at z = -3
          put(1, y - 1, -1, B.water(), "kelpOverflow");
          clear(2, y - 1, -1);
          clear(3, y - 1, -1);
          clear(3, y - 1, -2);
          for (const [u, yy, z] of [[1, y - 1, -2], [2, y - 1, -2], [4, y - 1, -1], [4, y - 1, -2], [3, y, -2]] as const) wall(u, yy, z);
          for (const [u, yy, z] of [[1, y - 2, -1], [2, y - 2, -1], [3, y - 2, -1], [3, y - 2, -2]] as const) wall(u, yy, z);
        }
      }
      c.accept("hopper-wall", [at(0, -2 * t + 1, -1), at(1, -2 * t + 1, 0), at(2, -2 * t + 1, 0)], "the return stream carries the kelp east, away from the fuel column and past the last intake hoppers' bowls");
      for (let k = 1; k < t; k++) {
        const y = -2 * k;
        const zOut = k % 2 === 1 ? L : -1;
        const z = zOut === L ? L - 1 : 0;
        c.accept("hopper-wall", [at(1, y + 1, z), at(2, y + 1, z), ...(zOut === -1 ? [at(0, y + 1, -1)] : [])], "the transition stream carries the kelp east at the water's surface, beside the intake hoppers' bowls, not under their rims");
        // Lower tiers: the drain hoppers beside the lane; the kelp rides the seam between the lane halves, a block away
        const cellsOf = Array.from({ length: L }, (_, z) => [at(0, y, z), at(3, y, z)]).flat();
        c.accept("hopper-wall", cellsOf, "the kelp rides the seam between the lane halves, a block away from these drain hoppers (as in SmokerStack's inlet)");
        c.accept("hopper-wall", [at(0, y, -1)], "the fuel column beside the lane's gates or inlet: the kelp moves along the seam, a block away");
      }
      c.accept("hopper-wall", [at(0, 0, -1)], "the fuel column beside the head inlet: the kelp slides west under the trapdoor and stops at the chest, a block away");

      // Smoker section
      for (let z = 0; z < L; z++) {
        for (const u of [0, 3]) {
          put(u, S0, z, B.hopper().outputTo("down"), "tapPrefill");
          put(u, S1, z, B.hopper().outputTo("down"), "tapPrefill");
          put(u, S2, z, B.of("smoker", { facing: u === 0 ? W : E, lit: false }), "smokers");
          put(u, S3, z, B.hopper().outputTo("north"), "smokerOutputs");
        }
        wall(1, S0, z);
        wall(2, S0, z);
        // The last-tap setup fills the whole input row, including the U line.
        put(1, S1, z, B.hopper().outputTo(z === L - 1 ? E : "south"), "tapPrefill");
        put(2, S1, z, B.hopper().outputTo("north"), "tapPrefill");
        put(1, S2, z, B.hopper().outputTo(W), "fuelBranches");
        put(2, S2, z, B.hopper().outputTo(E), "fuelBranches");
      }
      // Head: crafters at the output lines' ends (facing -z), dust on them, the collection line in front of them
      for (let u = 0; u <= 4; u++) {
        const crafter = u === 0 || u === 3;
        if (crafter) put(u, S3, -1, B.of("crafter", { orientation: "north_up", triggered: false, crafting: false }), "blockCrafters");
        else wall(u, S3, -1);
        put(u, S2, -1, B.of("redstone_wire"));
        put(u, S3, -2, B.hopper().outputTo(u === 4 ? "north" : E), crafter ? "blockEntries" : undefined);
      }
      // Walls of the head slice between the streams and the smoker section
      for (const u of [2, 3, 4]) wall(u, S1, -1);
      wall(4, S0, -1);
    }

    smokerInventory(c);
    c.input("inWest", [[3, 0, -1], [3, 1, -1]], { item: kelp, description: "Loose kelp falling into module A's head inlet pocket (through a gate above it)." });
    c.input("inEast", [[5, 0, -1], [5, 1, -1]], { item: kelp, description: "Loose kelp falling into module B's head inlet pocket." });
    c.output("exitWest", [3, S0 + 1, -3], { item: kelp, description: "Kelp module A's hoppers did not take, leaving the return stream towards -z." });
    c.output("exitEast", [5, S0 + 1, -3], { item: kelp, description: "Kelp module B's hoppers did not take." });
    c.input("coalWest", [0, 2, -1], { item: fuel, description: "Fuel dropped onto module A's fuel column." });
    c.input("coalEast", [8, 2, -1], { item: fuel, description: "Fuel dropped onto module B's fuel column." });
    c.input("trigger", [0, S2, -2], { kind: "signal", optional: true, description: "A pulse into the dust on the crafters (from z = -2 into x = 0), or the dust of a neighbouring pair through a repeater: every crafter fires on its rising edge." });
    c.output("out", [4, S3, -3], { item: BLOCK, description: "Dried kelp blocks leaving the collection line towards -z." });
    c.contract({ startup: "Prime both fuel branches. Supply both kelp inlets.", full: "overflow", mechanisms: ["water", "smelter", "crafter"],
      endpoints: { inWest: { role: "intake", item: kelp }, inEast: { role: "intake", item: kelp },
        coalWest: { role: "intake", item: fuel }, coalEast: { role: "intake", item: fuel }, out: { role: "probe", item: BLOCK } } });
    const perSide = 2 * cells;
    // Both sides have independent fuel. The closed return loop is not a second source of kelp.
    for (const side of ["West", "East"]) {
      c.crafts([{ from: `in${side}`, item: kelp, perCraft: 9 }, { from: `coal${side}`, item: fuel, perCraft: 9 / itemsPerFuel }],
        "out", { output: BLOCK, maxCraftsPerHour: perSide * 720 / 9 }, "game-mechanic", `${perSide} smokers × 720 kelp/h`);
    }
    c.note(`Each smoker holds ${pairStacksPerSmoker(t)} stacks of kelp in its column (${t} barrels): ${((pairStacksPerSmoker(t) * 64) / 720).toFixed(1)} hours of smoking. Each smoker has ${t} intake hoppers, one per tier.`);
  },
);
