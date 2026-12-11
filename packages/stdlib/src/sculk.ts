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
    description: "Calibrated sculk sensor tuned by a barrel to one vibration frequency. Out: south. Deafen: the block behind it.",
    status: "game-tested",
    params: { hears: "shear", source: "west" as "west" | "east" },
  },
  (c, { hears, source }) => {
    const frequency = vibrationFrequency(hears);
    if (frequency > 13) throw new Error(`SculkListener: ${hears} has frequency ${frequency}; 14 and 15 are kept for deafening.`);
    const side = source === "west" ? -1 : 1;
    const sensor = c.block(B.of("minecraft:calibrated_sculk_sensor", { facing: "south", power: 0, sculk_sensor_phase: "inactive", waterlogged: false })).at([0, 0, 0]);
    c.listens(sensor, { frequency, radius: timing.calibratedSculkSensor.listenerRadius });
    // X must conduct: the comparator powers it strongly, and the sensor reads that power
    const back = c.block(c.material(M.solid)).at([0, 0, -1]);
    const comparator = c.block(B.comparator().signalTowards(source === "west" ? "east" : "west")).at([side, 0, -1]);
    c.block(c.material(M.solid)).below(comparator);
    const stacks = stacksForSignal(frequency, 27);
    const barrel = c.block(B.of("minecraft:barrel", { facing: "up", open: false }).containing(["minecraft:cobblestone", stacks * 64])).at([2 * side, 0, -1]);
    const alike = gameEventIds().filter((e) => vibrationFrequency(e) === frequency).map((e) => e.replace("minecraft:", ""));
    c.note(`Barrel: exactly ${stacks} full stacks of any item (comparator ${frequency}: the sensor hears only ${alike.join(", ")}).`, barrel);
    c.output("out", [0, 0, 1], { kind: "signal", optional: true, description: `${CALIBRATED_SENSOR_ACTIVE_TICKS}-tick pulse when the sensor hears frequency ${frequency}` });
    c.input("deafen", back, { kind: "signal", optional: true, description: "strong power 14–15 into the sensor's back: deaf to the machine" });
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
    params: { hears: "shear" },
  },
  (c, { hears }) => {
    const solid = c.material(M.solid);
    const dust = (p: Vec3) => c.block(solid).below(c.block(B.of("minecraft:redstone_wire")).at(p));
    c.add(SculkListener, { hears, source: "west" }).at([0, 0, -1]);
    c.add(SculkListener, { hears, source: "east" }).at([1, 0, 0]).rotated(1);
    const bulb = c.block(B.of("minecraft:waxed_copper_bulb", { lit: false, powered: false })).at([1, 0, -1]);

    // B is deaf while Q is lit: a comparator reads Q and a repeater puts 15 into B's back
    const readQ = c.block(B.comparator().signalTowards("east")).nextTo(bulb, "east");
    c.block(solid).below(readQ);
    for (const p of [[3, 0, -1], [4, 0, -1], [4, 0, 0]] as Vec3[]) dust(p);
    c.block(solid).below(c.block(B.repeater(1).signalTowards("west")).at([3, 0, 0]));

    // A is deaf while Q is unlit: a comparator reads Q into K, the torch on K inverts it, a repeater puts 15 into A's back
    const readQInverted = c.block(B.comparator().signalTowards("north")).nextTo(bulb, "north");
    c.block(solid).below(readQInverted);
    const k = c.block(solid).nextTo(readQInverted, "north");
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "north", lit: true })).nextTo(k, "north");
    dust([0, 0, -4]);
    const repeaterA = c.block(B.repeater(1).signalTowards("south")).at([0, 0, -3]);
    c.block(solid).below(repeaterA);

    // The repeater in A's line switches once per detection: an observer on it gives one pulse each time
    const observer = c.block(B.observer().watching("down")).above(repeaterA);
    // Both sensors power the cell at the origin (each sensor's own `out`)
    c.output("out", [0, 0, 0], { kind: "signal", description: `powered ${CALIBRATED_SENSOR_ACTIVE_TICKS} game ticks per detection` });
    c.output("pulse", observer.up, { kind: "signal", description: "2-game-tick pulse per detection" });
  },
);
