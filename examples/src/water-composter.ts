import { B, M, type ResolveOptions, type Vec3, assembly, hopperItemsPerHour } from "@redstack/core";
import { Chest, CompostCell, SupplyChest, TorchClock, mossCompost, torchClockPeriod } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

/** A clocked feeder and a composter. Move the composter; the water channel follows its input port. */
export function waterComposter(receiver: Vec3 = [12, -1, 6], recipe = mossCompost.block, period = 20) {
  return assembly("water-composter", (c) => {
    // A clock fires a dropper; a chest keeps it stocked through a hopper
    const clock = c.add(TorchClock, { period }).at([-3, 2, 0]);
    const dropper = c.block(B.dropper().outputTo("down")).at([0, 2, 0]);
    c.input("pulse", dropper, { kind: "signal" });
    c.connect(clock.port("out"), c.port("pulse"));
    const inlet = c.block(B.hopper().outputTo("down")).above(dropper);
    c.input("stock", inlet, { item: recipe.item });
    const supply = c.add(SupplyChest, { item: recipe.item, perHour: hopperItemsPerHour(c.env) }).at(inlet.up);
    c.connect(supply.port("out"), c.port("stock"));

    // Walls catch the dropper's sideways scatter; the clock closes the west side
    c.keepClear(dropper.down);
    for (const side of ["north", "south", "east"] as const) c.block(M.wall).nextTo(dropper.down, side);

    // One item per clock cycle: the flow model uses this rate, the in-game test checks it
    c.output("loose", dropper.neighbor("down", 2), { item: recipe.item });
    c.passes("stock", "loose", 72_000 / torchClockPeriod(period), "game-mechanic", "One item per clock cycle.");

    // The router lays a water channel to wherever the composter is
    const cell = c.add(CompostCell, { recipe }).at(receiver);
    c.route(c.port("loose"), cell.port("in"), { via: "water" });
    cell.to(Chest({ item: "minecraft:bone_meal" }));
    c.note("The lever on the clock holds the dropper off. Release it to feed the water channel.");
  });
}

/** `v`: a design variant (`redstack squeeze`) */
export function waterComposterScenario(v: ResolveOptions = {}) {
  return scenario(waterComposter().resolve(v), {
    requires: ["items", "block-updates", "redstone", "composting"],
    durationTicks: 20_000, warmupTicks: 2_000, sampleEveryTicks: 2_000, repeats: 3,
    actions: [{ type: "insert", at: [0, 4, 0], item: mossCompost.block.item, count: 1_400 }, { type: "use", at: [-3, 3, 0] }],
    measure: { items: ["minecraft:bone_meal"] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.10 }],
  });
}

export default waterComposter();
