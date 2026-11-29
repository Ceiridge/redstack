import { B, type Vec3, assembly } from "@redstack/core";
import { ComparatorClock, HopperClock, PulseCounter, PulseExtender, TorchClock } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const item = "minecraft:cobblestone";

/** A diode feeds the receiver. One wall crossing and one vertical leg drive the counter above. */
export function observerWireScenario() {
  const a = assembly("observer-wire", (c) => {
    const clock = c.add(TorchClock, { period: 40 }).at([0, 0, 0]);
    c.fill(B.stone(), [5, -1, -2], [5, 5, 2]);
    const counter = c.add(PulseCounter).at([7, 4, 0]);
    c.wire(clock.port("out"), counter.port("in"), { via: "observers" });
  }).resolve();
  return scenario(a, {
    durationTicks: 2_000, warmupTicks: 400, sampleEveryTicks: 400,
    actions: [{ type: "use", at: [0, 1, 0] }],
    measure: { containers: [[8, 4, 0]], items: [item] },
    expectations: [{ type: "rate-at-least", item, perHour: 3_550 }, { type: "rate-at-most", item, perHour: 3_650 }],
  });
}

export function clockScenario(kind: "comparator" | "hopper", delay: 1 | 2 | 3 | 4 = 2) {
  const hopper = kind === "hopper";
  const pos: Vec3 = hopper ? [0, 0, -3] : [3, 0, 0];
  const a = assembly(hopper ? "hopper-clock" : `comparator-clock-${delay}`, (c) => {
    const clock = hopper ? c.add(HopperClock) : c.add(ComparatorClock, { delay });
    c.connect(clock.at([0, 0, 0]).port("out"), c.add(PulseCounter).at(pos).port("in"));
  }).resolve();
  const period = hopper ? 14 : 4 + 4 * delay;
  return scenario(a, {
    durationTicks: 2_000, warmupTicks: 400, sampleEveryTicks: 400,
    actions: [{ type: "use", at: hopper ? [2, 1, 0] : [-1, 1, 0] }],
    measure: { containers: [[pos[0] + 1, 0, pos[2]]], items: [item] },
    expectations: [
      { type: "rate-at-least", item, perHour: 72_000 / period * 0.98 },
      { type: "rate-at-most", item, perHour: 72_000 / period * 1.02 },
    ],
  });
}

/** Count the two output edges from one short input. Their spacing gives the output width. */
export function extenderScenario() {
  const a = assembly("pulse-extender", (c) => {
    c.block(B.stone()).at([2, -1, 0]);
    c.block(B.of("minecraft:lever", { face: "floor", powered: false })).at([2, 0, 0]);
    c.block(B.of("minecraft:iron_trapdoor")).at([3, 0, 0]);
    c.block(B.observer().watching("west")).at([4, 0, 0]);
    const extender = c.add(PulseExtender).at([5, 0, 0]);
    c.input("pickup", c.block(B.of("minecraft:iron_trapdoor")).at([6, 0, 0]), { kind: "signal" });
    c.connect(extender.port("out"), c.port("pickup"));
    c.block(B.observer().watching("west")).at([7, 0, 0]);
    c.add(PulseCounter).at([8, 0, 0]);
  }).resolve();
  return scenario(a, {
    durationTicks: 40, sampleEveryTicks: 1,
    actions: [{ type: "wait", ticks: 80 }, { type: "use", at: [2, 0, 0] }],
    measure: { containers: [[9, 0, 0]], items: [item] },
    expectations: [{ type: "arrival-pair", item, spacingTicks: 8 }],
  });
}
