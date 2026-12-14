import { B, M, type Vec3, assembly, component, hopperItemsPerHour } from "@redstack/core";
import { scenario } from "@redstack/testing";

const pumpkin = "minecraft:pumpkin";

/** One turn of a square spiral. Each gate ends one current directly over the next source. */
export const Helix = component(
  {
    name: "Helix",
    params: { side: 8 },
    description: "Four water runs stepping down at open gates. Input: top source. Output: last gate.",
  },
  (c, { side }) => {
    if (!Number.isInteger(side) || side < 3 || side > 8) throw new Error("Helix: use a side of 3 to 8 cells.");
    const walls = new Map<string, Vec3>();
    const wall = (p: Vec3) => walls.set(p.join(), p);
    for (let turn = 0; turn < 4; turn++) {
      const pos = (i: number, dy = 0, offset = 0): Vec3 => {
        let x = i, z = offset;
        for (let j = 0; j < turn; j++) [x, z] = [side - z, x];
        return [x, dy - turn, z];
      };
      c.block(B.water()).at(pos(0));
      wall(pos(-1));
      for (let i = 0; i < side; i++) {
        if (i) c.keepClear(pos(i));
        c.block(M.floor).at(pos(i, -1));
        // The last floor block of the preceding leg closes the source on the inside.
        wall(pos(i, 0, -1));
        if (turn === 0 || i > 0) wall(pos(i, 0, 1));
      }
      c.block(B.of("oak_fence_gate", { facing: turn % 2 ? "south" : "east", open: true, powered: false, in_wall: false })).at(pos(side));
      wall(pos(side + 1));
      for (const dir of [-1, 1]) wall(pos(side, 0, dir));
    }
    for (const p of walls.values()) c.block(M.window).at(p);
    c.input("in", [0, 0, 0], { item: pumpkin });
    c.output("out", [0, -4, 0], { item: pumpkin });
    c.passes("in", "out", hopperItemsPerHour(c.env), "estimate", "limited by the single test collector");
  },
);

export function helixCorner() {
  const r = assembly("helix-corner", (f) => {
    f.add(Helix).at([0, 0, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -4, 0]);
    for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) f.block(M.window).at([x, -4, z]);
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 300, warmupTicks: 0, sampleEveryTicks: 10,
    actions: [{ type: "wait", ticks: 80 }, { type: "drop", at: [0, 0, 0], item: pumpkin, count: 64 }],
    measure: { containers: [[0, -4, 0]], items: [pumpkin] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: 64, max: 64, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}
