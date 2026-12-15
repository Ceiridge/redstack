/**
 * Redstone building blocks: clocks, edge detection, and a pulse counter for
 * tests. Periods are in game ticks (20 per second); a repeater delay of n is
 * 2n game ticks, a torch switches in 2.
 */

import { B, M, component } from "@redstack/core";

const wire = () => B.of("minecraft:redstone_wire", {});

/** Subtract clock. The lever supplies 15; a delayed side repeater subtracts 15. Fabric: periods 8–20 ticks. */
export const ComparatorClock = component(
  { name: "ComparatorClock", status: "game-tested", params: { delay: 2 as 1 | 2 | 3 | 4, remote: false } },
  (c, { delay, remote }) => {
    if (![1, 2, 3, 4].includes(delay)) throw new Error("ComparatorClock: use a repeater delay from 1 to 4.");
    const solid = M.support;
    // The switch's block is the accent: the operator finds the lever by its colour
    const input = c.block(M.accent).at([-1, 0, 0]);
    if (remote) c.input("enable", input, { kind: "signal", description: "Hold high to run." });
    else {
      c.group("clockLever", c.block(B.of("minecraft:lever", { face: "floor", powered: false })).above(input));
      c.contract({ startup: "Switch the lever on to start.", full: "unknown",
        endpoints: { clockLever: { role: "control", startPowered: true } } });
    }
    const comparator = c.block(B.comparator("subtract").signalTowards("east")).at([0, 0, 0]);
    c.block(solid).below(comparator);
    c.block(solid).at([1, 0, 0]);
    for (const pos of [[1, 0, 1], [1, 0, 2], [0, 0, 2]] as const) {
      c.block(solid).below(c.block(wire()).at(pos));
    }
    c.block(solid).below(c.block(B.repeater(delay).signalTowards("north")).at([0, 0, 1]));
    const out = c.block(B.repeater(1).signalTowards("east")).at([2, 0, 0]);
    c.block(solid).below(out);
    c.output("out", out.neighbor("east"), { kind: "signal", description: `Square wave, period ${4 + 4 * delay} game ticks. ${remote ? "Enable high" : "Lever on"} starts it.` });
  },
);

/** One item alternates between opposed hoppers. Fabric 26.3: 14 game ticks per cycle (5,130 pulses/h sampled). */
export const HopperClock = component({ name: "HopperClock", status: "game-tested" }, (c) => {
  const solid = M.support;
  c.block(B.hopper().outputTo("east")).at([0, 0, 0]);
  c.block(B.hopper().outputTo("west").containing(["minecraft:cobblestone", 1])).at([1, 0, 0]);
  const hold = c.block(M.accent).at([2, 0, 0]);
  c.group("clockLever", c.block(B.of("minecraft:lever", { face: "floor", powered: true })).above(hold));
  c.contract({ startup: "Seed one item. Release the lever.", full: "unknown",
    endpoints: { clockLever: { role: "control", startPowered: false } } });
  const read = c.block(B.comparator("compare").signalTowards("north")).at([0, 0, -1]);
  c.block(solid).below(read);
  const out = c.block(B.repeater(1).signalTowards("north")).at([0, 0, -2]);
  c.block(solid).below(out);
  c.output("out", out.neighbor("north"), { kind: "signal", description: "One pulse per round trip, period 14 ticks on vanilla 26.3. Lever on holds the clock." });
});

/** A repeater holds a short pulse high for at least its delay. Fabric 26.3: a 2-tick observer pulse gave 8 ticks at delay 4. */
export const PulseExtender = component(
  { name: "PulseExtender", status: "game-tested", params: { delay: 4 as 1 | 2 | 3 | 4 } },
  (c, { delay }) => {
    if (![1, 2, 3, 4].includes(delay)) throw new Error("PulseExtender: use a repeater delay from 1 to 4.");
    const diode = c.block(B.repeater(delay).signalTowards("east")).at([0, 0, 0]);
    c.block(M.support).below(diode);
    c.input("in", diode, { kind: "signal", description: "Power the repeater from the west." });
    c.contract({ startup: "Power the input repeater.", full: "unknown", endpoints: { out: { role: "probe" } } });
    c.output("out", diode.neighbor("east"), { kind: "signal", description: `Delay ${2 * delay} game ticks; minimum high time ${2 * delay} game ticks.` });
  },
);

/** Period a TorchClock really runs at for a requested period: 4 + 4 × (loop delay in repeater ticks), at least 12. */
export function torchClockPeriod(requested: number): number {
  return 4 + 4 * torchClockLoopDelay(requested);
}

function torchClockLoopDelay(requested: number): number {
  return Math.max(2, Math.ceil((requested - 4) / 4));
}

/**
 * Torch clock: a torch on a block, its signal led back into that block
 * through a loop of repeaters. It carries exactly one state, so it can never
 * run with two pulses in it, and stops cleanly when its block is powered.
 *
 * Output: a square wave, high for half the period, through the repeater at
 * `out` (east). Period: 4 + 4 × loop delay game ticks, 12 at the least
 * (shorter would burn the torch out); asked for another period, it takes the
 * next one it can do (`torchClockPeriod`).
 *
 * Switch: a lever on top of the torch's block. On holds the clock (output
 * low); the clock is saved switched off – flip the lever to start it, and it
 * starts with one clean edge. `hold`: power into that block from the west
 * holds it too. `lock`: a repeater or comparator pointing into the side of the
 * output repeater freezes the output where it is (a gate).
 *
 * Measured (Fabric, 26.3): periods 12, 20, 36 and 100 game ticks gave
 * 5,987, 3,600, 1,990 and 720 pulses/h (= 72,000 / period).
 */
export const TorchClock = component(
  {
    name: "TorchClock",
    description: "Torch clock with a lever (saved off) and a lockable output. Output: out (east). Inputs: hold (west), lock (sides of the output repeater).",
    status: "game-tested",
    params: { period: 20, on: false, remote: false },
  },
  (c, { period, on, remote }) => {
    const solid = () => c.materialBlock(M.support);
    const delay = torchClockLoopDelay(period);
    const m = Math.max(1, Math.ceil(delay / 8));
    const delays = Array.from({ length: 2 * m }, (_, i) => Math.floor(delay / (2 * m)) + (i < delay % (2 * m) ? 1 : 0)) as Array<1 | 2 | 3 | 4>;
    const actual = 4 + 4 * delay;

    c.block(M.accent).at([0, 0, 0]);
    if (!remote) c.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: !on })).at([0, 1, 0]);
    if (remote) c.input("brake", [0, 0, 0], { kind: "signal", description: "Hold high for off; low starts a clean cycle." });
    else if (on) c.contract({ startup: "The clock starts on placement.", full: "unknown", endpoints: { out: { role: "probe" } } });
    else {
      c.group("clockLever", [0, 1, 0]);
      c.contract({ startup: "Release the lever to start the clock.", full: "unknown",
        endpoints: { clockLever: { role: "control", startPowered: false } } });
    }
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: on })).at([1, 0, 0]);
    // Output repeater, then the loop north and back into the block
    c.block(B.repeater(1).signalTowards("east")).at([2, 0, 0]);
    c.block(solid()).at([2, -1, 0]);
    for (let i = 0; i < m; i++) {
      c.block(B.repeater(delays[i]!).signalTowards("north")).at([1, 0, -1 - i]);
      c.block(solid()).at([1, -1, -1 - i]);
      c.block(B.repeater(delays[m + i]!).signalTowards("south")).at([0, 0, -1 - i]);
      c.block(solid()).at([0, -1, -1 - i]);
    }
    for (const x of [1, 0]) {
      c.block(wire()).at([x, 0, -1 - m]);
      c.block(solid()).at([x, -1, -1 - m]);
    }

    c.output("out", [3, 0, 0], { kind: "signal", description: `square wave, period ${actual} game ticks (${actual / 2} high)` });
    c.input("hold", [-1, 0, 0], { kind: "signal", optional: true, description: "power into the clock's block holds it (output low)" });
    c.input("lock", [[2, 0, 1], [2, 0, -1]], { kind: "signal", optional: true, description: "a diode pointing into the output repeater's side freezes the output" });
    const startup = remote ? "release the remote brake to start" : `saved ${on ? "running" : "off – flip the lever on top to start"}`;
    c.note(`Period ${actual} game ticks (${(72_000 / actual).toFixed(0)} pulses/h); ${startup}.`);
  },
);

/**
 * Edge detector: an observer watching a note block. Powering or unpowering
 * the note block changes its state, so every edge of the input level becomes
 * a 2-game-tick pulse at the observer's back. (The note block plays a sound
 * on each rising edge; use any block with a "powered" state otherwise.)
 *
 * Input: `in`, the note block (power it from any side but the observer's).
 * Output: `out`, a pulse into the block behind the observer (east).
 */
export const EdgeDetector = component(
  {
    name: "EdgeDetector",
    description: "Observer watching a note block: each edge of the input becomes a 2-tick pulse. Input: in (west). Output: out (east).",
    status: "game-tested",
    params: {},
  },
  (c) => {
    c.block(B.of("minecraft:note_block", { instrument: "harp", note: 0, powered: false })).at([0, 0, 0]);
    // Watching the note block (west), output east
    c.block(B.observer().watching("west")).at([1, 0, 0]);
    c.input("in", [0, 0, 0], { kind: "signal", description: "level into the note block" });
    c.contract({ startup: "Start with a low input. Both edges give pulses.", full: "unknown", endpoints: { out: { role: "probe" } } });
    c.output("out", [2, 0, 0], { kind: "signal", description: "2-game-tick pulse on every edge of the input" });
  },
);

/**
 * Pulse counter for tests: a dropper full of items that drops one into a
 * chest on every rising edge of its input. Items per hour in the chest =
 * pulses per hour. Holds 576 items.
 */
export const PulseCounter = component(
  {
    name: "PulseCounter",
    description: "Test fixture: one item into the chest per rising edge. Input: in (the dropper itself).",
    status: "game-tested",
    params: { item: "minecraft:cobblestone" },
  },
  (c, { item }) => {
    const dropper = c.block(B.of("minecraft:dropper", { facing: "east", triggered: false }).containing([item, 9 * 64])).at([0, 0, 0]);
    c.block(B.chest()).at([1, 0, 0]);
    c.input("in", dropper, { kind: "signal", description: "power into the dropper" });
    c.contract({ startup: "Stock the dropper before counting rising edges.", full: "unknown", endpoints: { in: { role: "probe" } } });
  },
);

