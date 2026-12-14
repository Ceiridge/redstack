import { B, type RelDir, component, hopperItemsPerHour } from "@redstack/core";

/**
 * Hopper chain. Every hopper accepts items from above (collection belt);
 * items move forward and leave the last hopper forwards or downwards.
 * In-game (26.3): 9,000 items/h measured, exactly the modelled rate.
 */
export const HopperLine = component(
  {
    name: "HopperLine",
    description: "Hopper chain as a collection belt. Input: the top of every hopper. Output: in front of or below the last one.",
    status: "game-tested",
    params: { length: 8, exit: "forward" as Extract<RelDir, "forward" | "down"> },
  },
  (c, { length, exit }) => {
    if (length < 1) throw new Error("HopperLine: length must be >= 1.");
    const hoppers = c.line((i) => B.hopper().outputTo(i === length - 1 ? exit : "forward"), [0, 0, 0], "forward", length);
    c.input("in", hoppers, { description: "items from above into any hopper" });
    c.contract({ startup: "Feed the first hopper.", full: "hold", endpoints: { in: { role: "buffer" } } });
    c.output("out", hoppers[length - 1]!.neighbor(exit));
    c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic", "a chain is as fast as one hopper");
  },
);

/** Single chest as storage. `item`: what the operator takes out, shown in an item frame (`c.label`). */
export const Chest = component(
  { name: "Chest", description: "Single chest as storage (27 slots).", status: "game-tested", params: { stackSize: 64, item: "", rejects: false } },
  (c, { stackSize, item, rejects }) => {
    c.input("in", c.block(B.chest()));
    c.viewpoint([0, 0, 0], "operator");
    if (item) c.label([0, 0, 0], item);
    c.stores("in", 27 * stackSize, "game-mechanic", `27 slots × ${stackSize}`);
    if (rejects) c.contract({ startup: "Empty the reject chest.", full: "hold", endpoints: { in: { role: "rejects" } } });
    else storageContract(c, item, stackSize);
  },
);

/** Double chest as storage (54 slots); input into either half. `item`: what the operator takes out, shown in an item frame. */
export const DoubleChest = component(
  { name: "DoubleChest", description: "Double chest as storage (54 slots).", status: "game-tested", params: { stackSize: 64, item: "" } },
  (c, { stackSize, item }) => {
    // facing south: the left half (seen from the front) is the east one
    const a = c.block(B.chest().with({ facing: "south", type: "right" })).at([0, 0, 0]);
    const b = c.block(B.chest().with({ facing: "south", type: "left" })).at([1, 0, 0]);
    c.input("in", [a, b]);
    c.viewpoint(a, "operator");
    if (item) c.label([a, b], item);
    c.stores("in", 54 * stackSize, "game-mechanic", `54 slots × ${stackSize}`);
    storageContract(c, item, stackSize);
  },
);

/**
 * A chest that hoppers below it can pull from, refilled from outside the farm
 * (by a player, or by a test). Its rate is the most it can deliver; the
 * economy counts what the farm actually uses of it as a purchased input.
 */
export const SupplyChest = component(
  {
    name: "SupplyChest",
    description: "Chest refilled from outside, feeding the block below it (hoppers pull from containers above).",
    status: "game-tested",
    params: { item: "minecraft:cobblestone", perHour: 1_000_000, double: false, role: "supply" as "supply" | "fuel" | "boxes", stack: 64 },
  },
  (c, { item, perHour, double, role, stack }) => {
    // `double`: a second half east of it; the hopper below one half draws from both
    const chest = c.block(double ? B.chest().with({ facing: "south", type: "right" }) : B.chest());
    const other = double ? c.block(B.chest().with({ facing: "south", type: "left" })).nextTo(chest, "east") : undefined;
    c.group("supplyBins", other ? [chest, other] : chest);
    c.contract({ startup: `Fill with ${item}.`, full: "hold", endpoints: {
      supplyBins: item.endsWith("shulker_box") ? { role: "boxes", item, slots: 27, stack: 1 } : { role, item, slots: 27, stack },
    } });
    c.note(`Fill this chest with ${item}.`, chest);
    c.label(other ? [chest, other] : chest, item);
    c.viewpoint(chest, "operator");
    c.output("out", chest.down, {
      item,
      external: true,
      rate: { perHour, basis: "estimate", note: "refilled from outside; limited by what pulls from it" },
    });
  },
);

function storageContract(c: import("@redstack/core").ComponentBuilder, item: string, stack: number) {
  const packed = [1, 16, 64].some(size => stack === 27 * size);
  c.contract({ startup: "Leave the output empty.", full: "hold", endpoints: {
    in: item ? { role: "delivery", item, slots: 27, stack: packed ? stack / 27 : stack, packed } : { role: "buffer" },
  } });
}
