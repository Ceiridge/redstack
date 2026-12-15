import { M, type Instance, type ResolvedAssembly, component, downstream, groupCells, isContainer, mirrored, operatorArea } from "@redstack/core";
import { itemFacts, timing } from "@redstack/mechanics";
import { PulseFeeder, SettleChute } from "./chute.js";
import { StrayCatcher, WhitelistFilter } from "./item-transport.js";
import { AfkClicker } from "./player.js";
import { CALIBRATED_SENSOR_ACTIVE_TICKS, SculkPair } from "./sculk.js";
import { FastShulkerLoader, ShulkerLoader } from "./shulker.js";

/** Measured with held use (one click per four ticks); docs/experiments/pumpkin-carving.md. */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;
export const carvingProducts = [
  { name: "seeds", item: "minecraft:pumpkin_seeds", perHour: 4 * PUMPKINS_PER_HOUR },
  { name: "carved", item: "minecraft:carved_pumpkin", perHour: PUMPKINS_PER_HOUR },
] as const;

export function carvingSensorLinks(a: ResolvedAssembly) {
  return groupCells(a, "quietSensors").map((at, i) => ({
    at, label: `Sensor ${i + 1}`, note: "Build the floor, piston and glass sides first. Use a water bucket on this sensor to silence its clicks.",
  }));
}

/** Player at the origin facing east. The caller supplies pumpkins and boxes and collects both outputs. */
export const CarvingCore = component(
  {
    name: "CarvingCore",
    status: "game-tested",
    params: { storage: "shulkers" as "shulkers" | "chests" | "filtered", stockChest: true, tuning: "barrel" as "dust" | "barrel", selfFill: false, console: false },
  },
  (c, { storage, stockChest, tuning, selfFill, console }) => {
    const filtered = storage === "filtered";
    const player = c.add(AfkClicker, {
      clearTicks: CALIBRATED_SENSOR_ACTIVE_TICKS + timing.piston.extendTicks,
      exits: filtered ? { product: "none", dropsWest: "north", dropsDown: "none" } : {},
    }).at([0, 0, 0]);
    player.group("seedsPath", "dropCollectors");
    if (!filtered) player.group("carvedPath", "productCollector");
    const ears = c.add(SculkPair, { hears: "shear", tuning, waterlogged: filtered }).attach("out", player.port("trigger"));
    const pumpkins = c.add(PulseFeeder, { item: "minecraft:pumpkin", chest: stockChest, sharedInput: console, pulsesPerHour: PUMPKINS_PER_HOUR }).attach("out", player.port("offhand"));
    c.wire(ears.port("pulse"), pumpkins.port("fire"), { margin: 6 });
    // The pumpkin dropper closes the north side of the spare's drop cell.
    const chute = c.add(SettleChute, {
      item: "minecraft:shears", perHour: PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, double: storage !== "chests", north: false, startPaused: filtered, westLever: console,
    }).attach("out", player.port("mainhand"));
    chute.group("sparePlate", "out").group("toolPause", "pause");
    c.expose("pause", chute.port("pause"));
    c.expose("pumpkins", pumpkins.port("stock"));
    c.contract({ startup: "Load pumpkins and shears. Prepare both hands before holding use.", full: "unknown", mechanisms: ["player"],
      endpoints: { pumpkins: { role: "intake", item: "minecraft:pumpkin" }, ...(storage !== "chests" && {
        carvedPath: { role: "probe" as const, item: carvingProducts[1].item },
        seedsPath: { role: "probe" as const, item: carvingProducts[0].item },
      }) } });
    // Trace the two products in this component's frame, including generated hopper routes.
    // Purity probes include the dispenser and reference inventory; throughput counts only hoppers and filling boxes.
    const inventory = (loaders?: { seeds: Instance; carved: Instance }) => {
      if (loaders) for (const [name, part] of Object.entries(loaders)) {
        part.group(`${name}Box`, "filling").group(`${name}Dispenser`, "boxDispenser");
        c.expose(`${name}Supply`, part.port("boxes"));
        c.expose(name, part.port("out"));
      }
      const { core } = operatorArea(c);
      const containers = [...core.blocks.values()].filter(b => isContainer(b.block.id));
      c.group("carvingHoppers", containers.filter(b => b.block.id === "minecraft:hopper").map(b => b.pos));
      if (loaders) {
        const path = (ports: string[]) => {
          const parts = downstream(core, player.id, ports);
          return containers.filter(b => parts.has(b.instanceId)).map(b => b.pos);
        };
        c.group("carvedPath", path(["product"]));
        c.group("seedsPath", path(["dropsWest", "dropsDown"]));
      }
    };
    if (storage === "chests") {
      for (const port of ["product", "dropsWest", "dropsDown"]) c.expose(port, player.port(port));
      inventory();
      return;
    }

    if (filtered) {
      const filter = { path: false, reference: "minecraft:cake", selfFill };
      const north = mirrored(WhitelistFilter);
      // Keep the filter lock out of quasi-connectivity range of the loader piston.
      // Its upper face supports the unpowered cake instead (hub2-chunk-reload).
      const west = c.add(WhitelistFilter, filter).attach("in", player.port("dropsWest"));
      const down = c.add(WhitelistFilter, { ...filter, sharedCakeFloor: true }).rotated(2).attach("in", player.port("dropsDown"));
      const product = c.add(north, { ...filter, item: "minecraft:carved_pumpkin" }).rotated(2).attach("in", player.port("product"));
      west.group("westFilter", "filter:minecraft:pumpkin_seeds");
      down.group("downFilter", "filter:minecraft:pumpkin_seeds");
      // Stop the lower wire from climbing onto the product filter.
      c.block(M.support).at([2, -1, -2]);
      c.accept("dust-cut", [2, -2, -2], "Keep the seed and product filters electrically separate (hub2-first and hub2-strays).");
      const loader = { boxesReused: true, reference: "minecraft:cake" };
      const seeds = c.add(FastShulkerLoader, { ...loader, sealed: true }).rotated(2).at([0, -5, -1]);
      const carved = c.add(mirrored(ShulkerLoader), { ...loader, compact: true }).rotated(2).at([4, -5, 0]);
      c.route(west.port("out"), seeds.port("inWest"));
      c.route(down.port("out"), seeds.port("inSouth"));
      c.route(product.port("out"), carved.port("in"));
      c.expose("rest", player.port("dropsWestRest"));
      inventory({ seeds, carved });
      return;
    }

    // Keep the 2026-12-12 loader positions. A catcher beside the gap can trap a broken box under its rim.
    const seeds = c.add(FastShulkerLoader, { boxesReused: true, sealed: true }).rotated(2).at([0, -4, -1]);
    const catchers = [[1, -5, 0], [1, -4, -2]] as const;
    c.group("catchers", catchers);
    c.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "east" }).at(catchers[0]);
    c.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "north" }).at(catchers[1]);
    c.route(player.port("dropsWest"), seeds.port("inWest"), { drains: [catchers[0]] });
    c.route(player.port("dropsDown"), seeds.port("inSouth"), { drains: [catchers[1]] });
    const carved = c.add(ShulkerLoader, { boxesReused: true }).rotated(2).at([5, -4, 0]);
    c.route(player.port("product"), carved.port("in"));
    inventory({ seeds, carved });
  },
);
