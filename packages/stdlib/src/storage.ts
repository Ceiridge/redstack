/**
 * Storage that fills from the top: double chests stacked with hoppers between them.
 */

import { B, M, component } from "@redstack/core";

/**
 * Double chests facing east, stacked `levels` high with two hoppers between each pair, so the top chest passes what
 * it cannot hold down to the next. The top chest's right half is the input at the origin, its left half is north of
 * it. With `window`, glass above the left half closes the floor there; a chest opens with air above it too.
 *
 * Ports: `in` (items): the top chest. Holds 54 stacks per level.
 */
export const ChestTower = component(
  {
    name: "ChestTower",
    description: "Double chests stacked with hoppers between them; fills from the top. In: the top chest.",
    status: "game-tested",
    params: { levels: 2, stackSize: 64, window: false, item: "" },
  },
  (c, { levels, stackSize, window, item }) => {
    if (!Number.isInteger(levels) || levels < 1) throw new Error("ChestTower: levels must be a whole number ≥ 1.");
    for (let level = 0; level < levels; level++) {
      const y = -2 * level;
      c.block(B.chest().with({ facing: "east", type: "right" })).at([0, y, 0]);
      c.block(B.chest().with({ facing: "east", type: "left" })).at([0, y, -1]);
      if (level === levels - 1) continue;
      c.block(B.hopper().outputTo("down")).at([0, y - 1, 0]);
      c.block(B.hopper().outputTo("down")).at([0, y - 1, -1]);
    }
    if (window) c.block(M.window).at([0, 1, -1]);
    c.group("towerStorage", c.cells(b => b.id === "minecraft:chest" || b.id === "minecraft:hopper"));
    c.group("bins", c.cells(b => b.id === "minecraft:chest"));
    c.contract({ startup: "Feed the upper chest. Leave the lids clear.", full: "hold",
      endpoints: { bins: item ? { role: "delivery", item, stack: stackSize, slots: 27 } : { role: "buffer" } } });
    c.input("in", [[0, 0, 0], [0, 0, -1]]);
    c.viewpoint([0, 0, 0], "operator");
    // `item`: what the operator takes out, in an item frame at the top chest
    if (item) c.label([[0, 0, 0], [0, 0, -1]], item);
    c.stores("in", 54 * levels * stackSize, "game-mechanic", `${levels} double chests`);
  },
);
