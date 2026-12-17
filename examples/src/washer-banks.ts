import { B, component, hopperItemsPerHour, M } from "@redstack/core";

const columns = 14;
const capacity = (levels: number) => 54 * columns * levels;

// The east half is on the transfer line. Leave the west half clear for the aisle.
const Column = component({
  name: "WasherColumn", status: "game-tested", params: { levels: 12, supply: false, item: "" },
}, (c, { levels, supply, item }) => {
  const bins = supply ? "dyedBins" : "plainBins";
  for (let i = 0; i < levels; i++) {
    const east = c.block(B.chest().with({ facing: "south", type: "left" })).at([0, -2 * i, 0]);
    const west = c.block(B.chest().with({ facing: "south", type: "right" })).nextTo(east, "west");
    c.group(bins, [east, west]);
    if (i + 1 < levels) c.block(B.hopper().outputTo("down")).below(east);
  }
  c.group(supply ? "intake" : "delivery", c.cells(() => true));
  c.contract({ startup: supply ? "Load empty dyed boxes." : "Empty the output column.", full: "hold", endpoints: {
    [bins]: { role: supply ? "supply" : "delivery", item, slots: 27, stack: 1 },
  } });
});

export const WasherSupply = component({
  name: "WasherSupply", status: "game-tested", params: { levels: 12, item: "minecraft:green_shulker_box", requests: Infinity },
}, (c, { levels, item, requests }) => {
  // The feeder's own hopper draws from the first column.
  c.row(Column, columns, [0, 0, -1], { levels, supply: true, item })[0]!.at([0, 2 * levels - 1, 0]);
  c.group("intake", c.line(B.hopper().outputTo("south"), [0, 0, -1], "north", columns - 1));
  c.output("out", [0, 0, 0], { item, external: true, rate: {
    perHour: Math.min(hopperItemsPerHour(c.env), requests), basis: "game-mechanic", note: `${capacity(levels)} slots feeding one hopper line on demand.`,
  } });
});

export const WasherStore = component({
  name: "WasherStore", status: "game-tested", params: { levels: 12, item: "minecraft:shulker_box" },
}, (c, { levels, item }) => {
  // Keep the original comparator on the receiving chest. Below the line a
  // second hopper per column pulls boxes off until that column backs up.
  const left = c.origin(B.chest().with({ facing: "south", type: "right" }));
  const right = c.block(B.chest().with({ facing: "south", type: "left" })).nextTo(left, "east");
  c.line(i => B.hopper().outputTo(i === columns - 1 ? "down" : "north"), left.down, "north", columns);
  c.line(B.hopper().outputTo("down"), [0, -2, 0], "north", columns);
  c.row(Column, columns, [0, 0, -1], { levels, item })[0]!.at([0, -3, 0]);
  c.group("delivery", c.cells(() => true));
  c.group("plainBins", [left, right]);
  c.input("in", [left, right]);
  c.stores("in", capacity(levels), "game-mechanic", "Count only rack chests. The receiving chest and hoppers are reserve.");
});

export const WasherAccess = component({
  name: "WasherAccess", status: "game-tested", params: { levels: 12 },
}, (c, { levels }) => {
  // One ladder serves both banks. Each landing reaches three double chests per column.
  const bottom = -3 - 2 * levels;
  const top = 2 * levels - 4;
  c.line(M.frame, [-6, bottom, -1], "up", top - bottom + 3);
  c.block(M.floor).at([-5, bottom, -1]);
  c.line(B.of("ladder", { facing: "east", waterlogged: false }), [-5, bottom + 1, -1], "up", top - bottom + 2);
  c.line(M.floor, [-2, -1, -1], "west", 3);
  for (let i = 0; i < levels / 3; i++) {
    for (const [y, x, z] of [[2 + 6 * i, -3, 0], [-9 - 6 * i, -2, 1]] as const) {
      c.fill(([side, , at]) => side === x && (at === -1 || at === -10) ? B.of("sea_lantern") : M.floor,
        [-4, y, z], [x, y, z - columns + 1]);
    }
  }
});
