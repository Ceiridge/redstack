/**
 * Sculk building blocks: a calibrated sculk sensor tuned to one vibration frequency, and a pair of them that take
 * turns, so a machine can react to one kind of sound faster than one sensor's busy time allows.
 *
 * Facts (docs/experiments/pumpkin-carving.md, Fabric 26.3):
 * - A calibrated sensor reads the frequency it listens to from the signal at its back (the side opposite `facing`).
 *   0 means "hear everything"; 1–15 means only that frequency.
 * - It outputs on every side except its back and strongly powers the block below it.
 * - It is active for 10 game ticks and then deaf for 10 more.
 */

import { B, M, type Vec3, component } from "@redstack/core";
import { gameEventIds, timing, vibrationFrequency } from "@redstack/mechanics";
import { containerSignal } from "./shulker.js";

/** Game ticks a calibrated sensor stays active, then deaf (game code; measured in docs/experiments/pumpkin-carving.md) */
export const CALIBRATED_SENSOR_ACTIVE_TICKS = timing.calibratedSculkSensor.activeTicks;
export const CALIBRATED_SENSOR_COOLDOWN_TICKS = timing.calibratedSculkSensor.cooldownTicks;

/**
 * Whole stacks (of a 64-stack item) in a container of `slots` slots whose comparator signal is `signal`, chosen
 * with the most items to spare on both sides: a few items more or less still give the same signal.
 */
export function stacksForSignal(signal: number, slots: number): number {
  let best: { stacks: number; margin: number } | undefined;
  for (let stacks = 1; stacks <= slots; stacks++) {
    if (containerSignal([[stacks * 64, 64]], slots) !== signal) continue;
    let below = 0;
    while (containerSignal([[stacks * 64 - below - 1, 64]], slots) === signal) below++;
    let above = 0;
    while (stacks * 64 + above + 1 <= slots * 64 && containerSignal([[stacks * 64 + above + 1, 64]], slots) === signal) above++;
    const margin = Math.min(below, above);
    if (!best || margin > best.margin) best = { stacks, margin };
  }
  if (!best) throw new Error(`No number of whole stacks gives comparator signal ${signal} in ${slots} slots.`);
  return best.stacks;
}

/**
 * A calibrated sculk sensor that hears one game event (`hears`, e.g. "shear") and every other event with the same
 * vibration frequency (for shear: entity_interact). The sensor is at the origin, facing south: its back is the block
 * X north of it. A barrel with whole stacks and a comparator put the frequency into X from the `source` side.
 *
 * Ports:
 * - `out` (signal): the block south of the sensor, which it powers when it hears the sound. It also powers east,
 *   west, up and down.
 * - `deafen` (signal, optional): X. Strong power of 14 or 15 into X (a repeater or comparator pointing at it) tunes
 *   the sensor to frequencies 14/15 (entity placed, died, explosion), which a quiet machine never makes.
 */
export const SculkListener = component(
  {
    name: "SculkListener",
    description: "Calibrated sculk sensor tuned by a barrel or a dust line. Out: south. Deafen: the block behind it.",
    status: "game-tested",
    params: { hears: "shear", source: "west" as "west" | "east", tuning: "barrel" as "barrel" | "dust" | "external", waterlogged: false },
  },
  (c, { hears, source, tuning, waterlogged }) => {
    const frequency = vibrationFrequency(hears);
    if (frequency > 13) throw new Error(`SculkListener: ${hears} has frequency ${frequency}; 14 and 15 are kept for deafening.`);
    const side = source === "west" ? -1 : 1;
    const sensor = c.block(B.of("minecraft:calibrated_sculk_sensor", { facing: "south", power: 0, sculk_sensor_phase: "inactive", waterlogged })).at([0, 0, 0]);
    if (waterlogged) c.group("quietSensors", sensor);
    c.listens(sensor, { frequency, radius: timing.calibratedSculkSensor.listenerRadius });
    // X must conduct: the comparator powers it strongly, and the sensor reads that power
    const back = c.block(M.support).at([0, 0, -1]);
    if (tuning === "dust") {
      const length = 16 - frequency;
      const line = c.line(() => B.of("redstone_wire"), [side, 0, -1], source, length);
      for (const wire of line) c.block(M.support).below(wire);
      c.block(B.of("redstone_block")).nextTo(line[length - 1]!, source);
    } else if (tuning === "barrel") {
      const comparator = c.block(B.comparator().signalTowards(source === "west" ? "east" : "west")).at([side, 0, -1]);
      c.block(M.support).below(comparator);
      const stacks = stacksForSignal(frequency, 27);
      const barrel = c.block(B.of("minecraft:barrel", { facing: "up", open: false }).containing(["minecraft:cobblestone", stacks * 64])).at([2 * side, 0, -1]);
      c.group("tuningBarrels", barrel);
      const alike = gameEventIds().filter((e) => vibrationFrequency(e) === frequency).map((e) => e.replace("minecraft:", ""));
      c.label(barrel);
      c.note(`Barrel: exactly ${stacks} full stacks of any item (comparator ${frequency}: the sensor hears only ${alike.join(", ")}).`, barrel);
    }
    c.output("out", [0, 0, 1], { kind: "signal", optional: true, description: `${CALIBRATED_SENSOR_ACTIVE_TICKS}-tick pulse when the sensor hears frequency ${frequency}` });
    c.input("deafen", back, { kind: "signal", optional: true, description: "strong power 14–15 into the sensor's back: deaf to the machine" });
    c.contract({ startup: `Set frequency ${frequency} before starting.`, full: "unknown", endpoints: { out: { role: "probe" } } });
  },
);

/**
 * Two calibrated sensors that take turns, so the pair hears a sound every 12 game ticks instead of every 24. Both
 * sit beside the cell they power (`out`), A north of it, B east of it. A waxed copper bulb Q between them toggles on
 * every detection: lit, a comparator deafens B; unlit, a torch deafens A. So exactly one sensor listens, whatever
 * state the bulb is built in, and the pair cannot deadlock (tested with sounds every 1–7 game ticks).
 *
 * Ports:
 * - `out` (signal): the cell both sensors power, e.g. a piston.
 * - `pulse` (signal): one 2-game-tick observer pulse per detection, from the observer's back (up).
 */
export const SculkPair = component(
  {
    name: "SculkPair",
    description: "Two calibrated sculk sensors taking turns: hears one sound every 12 game ticks. Out: the cell between them.",
    status: "game-tested",
    params: { hears: "shear", tuning: "barrel" as "barrel" | "dust", waterlogged: false },
  },
  (c, { hears, tuning, waterlogged }) => {
    const dust = (p: Vec3) => c.block(M.support).below(c.block(B.of("minecraft:redstone_wire")).at(p));
    const feed = tuning === "dust" ? "external" : "barrel";
    c.add(SculkListener, { hears, source: "west", tuning: feed, waterlogged }).at([0, 0, -1]);
    c.add(SculkListener, { hears, source: "east", tuning: feed, waterlogged }).at([1, 0, 0]).rotated(1);
    if (waterlogged) {
      // The caller supplies both floors and the shared output block.
      // Glass closes the exposed sides without conducting sensor power.
      c.block(M.window).at([-1, 0, -1]);
      c.block(M.window).at([1, 0, 1]);
    }
    if (tuning === "dust") {
      if (vibrationFrequency(hears) !== 6) throw new Error("SculkPair: the shared dust line needs frequency 6.");
      // Share the first five dusts. Keep the cell two above the piston free of powered dust.
      c.block(B.of("redstone_block")).at([0, 2, 2]);
      for (const [x, z] of [[1, 2], [1, 1], [1, 0], [2, 0], [3, 0]] as const) {
        c.block(M.window).below(c.block(B.of("redstone_wire")).at([x, 2, z]));
      }
      for (const x of [1, 2]) dust([x, 2, -2]);
      for (const z of [-2, -1, 1, 2]) dust([3, 2, z]);
      // Read the second line through a comparator to isolate B from the deafen signal.
      c.block(M.support).below(c.block(B.comparator().signalTowards("north")).at([2, 0, 1]));
      dust([3, 1, 3]);
      dust([2, 0, 3]);
      dust([2, 0, 2]);
    }
    const bulb = c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([1, 0, -1]);

    // B is deaf while Q is lit: a comparator reads Q and powers block S strongly; a lone dust beside S takes 15 from
    // S and puts it into B's back. It must be a cross: a player places a lone dust as a cross, but a command or a
    // paste gives the default state, a dot that powers only the block under it (then B never went deaf, and a bulb
    // built lit let both sensors hear the same carving and stop the station).
    const readQ = c.block(B.comparator().signalTowards("east")).nextTo(bulb, "east");
    c.block(M.support).below(readQ);
    c.block(M.support).nextTo(readQ, "east");
    c.block(M.support).below(c.block(B.of("minecraft:redstone_wire", { north: "side", east: "side", south: "side", west: "side", power: 0 })).at([3, 0, 0]));

    // A is deaf while Q is unlit: a comparator reads Q into K; the torch on K's west face is lit while Q is unlit
    // and powers the block above it strongly; a lone dust beside that block lies on A's back and puts 15 into it
    const readQInverted = c.block(B.comparator().signalTowards("north")).nextTo(bulb, "north");
    c.block(M.support).below(readQInverted);
    const k = c.block(M.support).nextTo(readQInverted, "north");
    const torch = c.block(B.of("minecraft:redstone_wall_torch", { facing: "west", lit: true })).nextTo(k, "west");
    c.block(M.support).above(torch);
    // A cross, as a player places a lone dust (see B's dust); its side outputs reach only empty cells
    c.block(B.of("minecraft:redstone_wire", { north: "side", east: "side", south: "side", west: "side", power: 0 })).at([0, 1, -2]);

    // The torch switches once per detection: an observer on it gives one pulse each time
    const observer = c.block(B.observer().watching("east")).nextTo(torch, "west");
    // Both sensors power the cell at the origin (each sensor's own `out`)
    c.output("out", [0, 0, 0], { kind: "signal", description: `powered ${CALIBRATED_SENSOR_ACTIVE_TICKS} game ticks per detection` });
    c.output("pulse", observer.neighbor("west"), { kind: "signal", description: "2-game-tick pulse per detection" });
    c.contract({ startup: "Tune both sensors to the same event.", full: "unknown", endpoints: { pulse: { role: "probe" } } });
  },
);
