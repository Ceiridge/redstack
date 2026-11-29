import { B, assembly } from "@redstack/core";
import { ItemStream, PlayerPickup, type StreamJoint } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const item = "minecraft:cobblestone";
const perHour = 72_000;

export function streamTest(joint: StreamJoint) {
  const r = assembly(`item-stream-${joint}`, (c) => {
    const channel = c.add(ItemStream, { joint }).at([0, 0, 0]);
    c.output("feed", channel.onlyPort("in").cells, { item, rate: { perHour, basis: "game-mechanic", note: "200 test items per 200 game ticks" } });
    c.connect(c.port("feed"), channel.port("in"));
    const [out] = channel.onlyPort("out").cells;
    const [x, y, z] = out!;
    c.fill(B.stone(), [x, y - 1, z], [x + 1, y - 1, z + 1]);
    c.fill(B.stone(), [x, y, z + 2], [x + 1, y, z + 2]);
    for (const side of [-1, 2]) c.line(B.stone(), [side, y, z], "south", 2);
    c.connect(channel.port("out"), c.add(PlayerPickup, {}, "receiver").at([x, y, z + 1]).port("in"));
  }).resolve();
  const sink = r.instances.get("receiver")!;
  return scenario(r, {
    world: { afkSpot: sink.origin },
    requires: ["items", "block-updates", "fake-player"],
    durationTicks: 2400, warmupTicks: 400, sampleEveryTicks: 200,
    repeats: 3,
    actions: [{ type: "wait", ticks: 120 }],
    // Spawn at x=0.99. Each item's hitbox straddles the seam at x=1.
    feeds: [{ at: joint === "trapdoor" ? [4, 0, 0] : [0.49, 0, 0], item, perHour, everyTicks: 200 }],
    measure: { player: true, items: [item] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.01 }, { type: "no-ground-items" }],
  });
}

export default ItemStream;

/** Count a finite pulse after the level channel and its receiver have drained. */
export function waterRouteScenario() {
  const r = assembly("water-route", (c) => {
    const receiver = c.block(B.hopper().outputTo("down")).at([-6, -1, 17]);
    const store = c.block(B.chest()).below(receiver);
    c.route([0, 0, 0], receiver.pos, { via: "water" });
    c.input("store", store);
    c.stores("store", 27 * 64, "game-mechanic");
  }).resolve();
  return scenario(r, {
    durationTicks: 3_200, sampleEveryTicks: 400,
    actions: [{ type: "wait", ticks: 160 }, { type: "drop", at: [0, 0, 0], item, count: 256 }],
    measure: { items: [item] },
    expectations: [{ type: "rate-at-least", item, perHour: 256 * 72_000 / 3_208 }, { type: "no-ground-items" }],
  });
}
