import { component } from "@redstack/core";
import { itemFacts, timing } from "@redstack/mechanics";
import { PulseFeeder, SettleChute } from "./chute.js";
import { StrayCatcher } from "./item-transport.js";
import { AfkClicker } from "./player.js";
import { CALIBRATED_SENSOR_ACTIVE_TICKS, SculkPair } from "./sculk.js";
import { FastShulkerLoader, ShulkerLoader } from "./shulker.js";

/** Measured with held use (one click per four ticks); docs/experiments/pumpkin-carving.md. */
export const TICKS_PER_PUMPKIN = 16;
export const PUMPKINS_PER_HOUR = 72_000 / TICKS_PER_PUMPKIN;

/** Player at the origin facing east. The caller supplies pumpkins and boxes and collects both outputs. */
export const CarvingCore = component(
  {
    name: "CarvingCore",
    status: "game-tested",
    params: { storage: "shulkers" as "shulkers" | "chests", stockChest: true },
  },
  (c, { storage, stockChest }) => {
    const player = c.add(AfkClicker, { clearTicks: CALIBRATED_SENSOR_ACTIVE_TICKS + timing.piston.extendTicks }).at([0, 0, 0]);
    const ears = c.add(SculkPair, { hears: "shear" }).attach("out", player.port("trigger"));
    const pumpkins = c.add(PulseFeeder, { item: "minecraft:pumpkin", chest: stockChest }).attach("out", player.port("offhand"));
    c.wire(ears.port("pulse"), pumpkins.port("fire"), { margin: 6 });
    // The pumpkin dropper closes the north side of the spare's drop cell.
    const chute = c.add(SettleChute, {
      item: "minecraft:shears", perHour: PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, double: storage === "shulkers", north: false,
    }).attach("out", player.port("mainhand"));
    c.expose("pause", chute.port("pause"));
    c.expose("pumpkins", pumpkins.port("stock"));
    if (storage === "chests") {
      for (const port of ["product", "dropsWest", "dropsDown"]) c.expose(port, player.port(port));
      return;
    }

    // Keep the 2026-12-12 loader positions. A catcher beside the gap can trap a broken box under its rim.
    const seeds = c.add(FastShulkerLoader, { boxesReused: true, sealed: true }).rotated(2).at([0, -4, -1]);
    const catchers = [[1, -5, 0], [1, -4, -2]] as const;
    c.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "east" }).at(catchers[0]);
    c.add(StrayCatcher, { item: "minecraft:carved_pumpkin", facing: "north" }).at(catchers[1]);
    c.route(player.port("dropsWest"), seeds.port("inWest"), { drains: [catchers[0]] });
    c.route(player.port("dropsDown"), seeds.port("inSouth"), { drains: [catchers[1]] });
    const carved = c.add(ShulkerLoader, { boxesReused: true }).rotated(2).at([5, -4, 0]);
    c.route(player.port("product"), carved.port("in"));
    for (const [name, loader] of [["seeds", seeds], ["carved", carved]] as const) {
      c.expose(`${name}Supply`, loader.port("boxes"));
      c.expose(name, loader.port("out"));
    }
  },
);
