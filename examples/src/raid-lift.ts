import { B, M, assembly, component } from "@redstack/core";
import { VillageCore } from "./raid-farm.js";

/** Mount on the bed head. The last two signs stop water just inside the pen. */
export const depth = 106;
const lift = component({ name: "VillagerLift", status: "game-tested", params: { rise: depth } }, (c, { rise }) => {
  if (!Number.isInteger(rise) || rise < 5) throw new Error("Allow at least five blocks for the entrance and outlet.");
  const water = () => B.of("minecraft:water", { level: 0 });
  c.block(B.of("minecraft:soul_sand")).at([4, -rise, -1]);
  c.line(water, [4, 1 - rise, -1], "up", rise);
  for (const z of [-2, 0]) {
    c.line(M.window, [4, -rise, z], "up", rise + 3);
    for (const x of [3, 5]) c.line(M.window, [x, 0, z], "up", 3);
    if (z === -2) c.line(M.window, [2, 0, z], "up", 2);
    for (const x of [5, 6, 7]) c.line(M.window, [x, 1 - rise, z], "up", 2);
  }
  c.line(M.window, [3, -rise, -1], "up", rise);
  c.line(M.window, [5, 3 - rise, -1], "up", rise - 2);
  c.block(M.window).at([2, -1, -1]);
  c.line(M.window, [3, 3, -1], "east", 3);
  c.line(M.window, [6, 1, -1], "up", 2);
  c.block(water()).at([5, 1, -1]);
  c.keepClear([2, 0, -1], [3, 0, -1], [2, 1, -1], [3, 1, -1], [4, 1, -1]);
  // Enclosed boarding bay with a dry threshold. Push the passenger through both signs.
  c.line(M.floor, [5, -rise, -1], "east", 3);
  c.line(M.window, [6, 3 - rise, -1], "east", 2);
  for (const y of [1 - rise, 2 - rise]) c.block(B.of("minecraft:oak_wall_sign", { facing: "south", waterlogged: false })).at([5, y, -1]);
  c.block(M.window).at([7, 1 - rise, -1]);
  c.block(M.window).at([7, 2 - rise, -1]);
});

export default assembly("raid-villager-lift", f => {
  f.add(VillageCore, { entrance: true }).at([0, 0, 0]);
  f.add(lift).at([0, 0, 0]);
  f.operate("Fit the lift", "Align the bed heads. Leave the two east entrance blocks out of the farm. Keep the master brake on.", [
    { at: [1, 0, -1], label: "Water stop", note: "Put both signs inside the pen first. Keep the bed dry." },
    { at: [4, -depth, -1], label: "Lift foot", note: "Adjust the straight shaft to suit the site. Fill with source water. Fit soul sand last." },
    { at: [5, 1, -1], label: "Outlet", note: "Add this last water source above the column to push west." },
  ], { setupOnly: true });
  f.operate("Board and seal", "Use one adult villager. Remove the lift before the first raid.", [
    { at: [7, 1 - depth, -1], label: "Board here", note: "Open the east end into an enclosed path. Push the villager west through the signs. Close the end." },
    { at: [2, -1, -1], label: "Threshold", note: "Once the villager is past the signs, fill the two cells above this block with glass. Remove the two pen signs." },
    { at: [0, 0, 0], label: "Bed head", note: "Confirm the green claim particles. Drain the water, remove the temporary blocks and leave the pen sealed." },
  ], { setupOnly: true });
});
