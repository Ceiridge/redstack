import { B, M, assembly, component, groupCells, hopperItemsPerHour } from "@redstack/core";
import { Chest } from "@redstack/stdlib";
import { scenario } from "@redstack/testing";

const item = "minecraft:stone";
const count = 16;

/** Deliberately route around three sides of a square. The output chest
 * already touches the first hopper. The spare wall gives a second edit. */
const Detour = component({ name: "Detour" }, c => {
  const first = c.origin(B.hopper().outputTo("right"));
  const bend = c.block(B.hopper().outputTo("forward")).rightOf(first);
  const last = c.block(B.hopper().outputTo("left")).inFrontOf(bend);
  c.group("stock", c.block(B.chest()).above(first));
  c.block(M.wall).rightOf(bend);
  c.output("out", last.neighbor("left"), {
    item, external: true, rate: { perHour: hopperItemsPerHour(c.env), basis: "game-mechanic", note: "Capacity with a full supply chest." },
  });
});

const design = assembly("trim-demo", f => {
  f.add(Detour).at([0, 0, 1]).to(Chest).internal();
});

export const scenarios = {
  production: () => {
    const a = design.resolve();
    return scenario(a, {
      durationTicks: 200, sampleEveryTicks: 200, repeats: 2,
      actions: [{ type: "insert", at: groupCells(a, "stock")[0]!, item, count }],
      expectations: [
        { type: "stock-range", item, min: count, max: count, at: "end" },
        { type: "no-ground-items" }, { type: "no-stuck-hoppers" },
      ],
    });
  },
};

export default design;
