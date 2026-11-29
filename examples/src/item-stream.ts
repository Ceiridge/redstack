import { B, assembly } from "@redstack/core";
import { ItemStream, PlayerPickup, type StreamJoint } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const item = "minecraft:cobblestone";
const perHour = 72_000;

export function streamTest(joint: StreamJoint) {
  const r = assembly(`item-stream-${joint}`, (c) => {
    const channel = c.add(ItemStream, { joint }).at([0, 0, 0]);
    c.output("feed", [0, 0, 0], { item, rate: { perHour, basis: "game-mechanic", note: "200 test items per 200 game ticks" } });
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
    feeds: [{ at: [0.49, 0, 0], item, perHour, everyTicks: 200 }],
    measure: { player: true, items: [item] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.01 }, { type: "no-ground-items" }],
  });
}

export default ItemStream;
