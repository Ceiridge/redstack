import { B, M, type Vec3, assembly, hopperItemsPerHour } from "@redstack/core";
import { Chest, CompostCell, SupplyChest, TorchClock, mossCompost, torchClockPeriod } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

/** A clocked feeder and a composter. Move the composter; the channel follows its input port. */
export function waterComposter(receiver: Vec3 = [12, -1, 6], recipe = mossCompost.block, period = 20) {
  return assembly("water-composter", (c) => {
    const clock = c.add(TorchClock, { period }).at([-3, 2, 0]);
    const dropper = c.block(B.dropper().outputTo("down")).at([0, 2, 0]);
    c.input("pulse", dropper, { kind: "signal" });
    c.connect(clock.port("out"), c.port("pulse"));
    const inlet = c.block(B.hopper().outputTo("down")).above(dropper);
    c.input("stock", inlet, { item: recipe.item });
    const supply = c.add(SupplyChest, { item: recipe.item, perHour: hopperItemsPerHour(c.env) }).at(inlet.up);
    c.connect(supply.port("out"), c.port("stock"));
    c.keepClear(dropper.down);
    // The clock support closes the west side. Catch the dropper's sideways scatter on the other three.
    for (const wall of [[0, 1, -1], [0, 1, 1], [1, 1, 0]] as const) c.block(c.material(M.solid)).at(wall);
    c.output("loose", dropper.neighbor("down", 2), { item: recipe.item });
    c.passes("stock", "loose", 72_000 / torchClockPeriod(period), "game-mechanic", "One item per clock cycle when enabled.");
    const cell = c.add(CompostCell, { recipe }).at(receiver);
    c.route(c.port("loose"), cell.port("in"), { via: "water" });
    cell.to(Chest);
    c.note("The lever on the clock holds the dropper off. Release it to feed the water channel.");
  });
}

export function waterComposterScenario() {
  return scenario(waterComposter().resolve(), {
    requires: ["items", "block-updates", "redstone", "composting"],
    durationTicks: 20_000, warmupTicks: 2_000, sampleEveryTicks: 2_000, repeats: 3,
    actions: [{ type: "insert", at: [0, 4, 0], item: mossCompost.block.item, count: 1_400 }, { type: "use", at: [-3, 3, 0] }],
    measure: { items: ["minecraft:bone_meal"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.10 }],
  });
}

export default waterComposter();
