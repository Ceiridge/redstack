import { B, assembly } from "@redstack/core";
import { DeepWaterDistributor } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const item = "minecraft:tuff_slab";
export const slabStreamFeed = { item, perHour: 80_000, everyTicks: 80 };
export const slabStreamWindow = { durationTicks: 12_000, warmupTicks: 4_000, sampleEveryTicks: 1_000, repeats: 3 };

/** Count only slabs that crossed a tap into a box. Each box has room for the whole run at one hopper's rate. */
export function distributorScenario() {
  const a = assembly("deep-water-distributor", (c) => {
    const distributor = c.add(DeepWaterDistributor).at([0, 0, 0]);
    c.output("feed", [0, 0, 0], { item, rate: { perHour: slabStreamFeed.perHour, basis: "estimate" } });
    c.connect(c.port("feed"), distributor.port("in"));
    const outlets = distributor.onlyPort("out").cells;
    for (const [i, p] of outlets.entries()) {
      const port = `box${i + 1}`;
      c.input(port, c.block(B.of("minecraft:shulker_box")).at(p));
      c.stores(port, 27 * 64, "game-mechanic");
      c.connect(distributor.port("out"), c.port(port));
    }
  }).resolve();
  return scenario(a, {
    ...slabStreamWindow,
    feeds: [{ at: [0, 0, 0], ...slabStreamFeed }],
    measure: { items: [item] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.04 }, { type: "no-ground-items" }],
  });
}

export default DeepWaterDistributor;
