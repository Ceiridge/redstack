/**
 * The signal strength a comparator reads from a container, as the game computes it (Minecraft 26.3,
 * `AbstractContainerMenu.getRedstoneSignalFromContainer`, read from the bytecode):
 *
 *   fullness = Σ over occupied slots (count / maxStackSize), in float, / containerSize
 *   signal   = Mth.lerpDiscrete(fullness, 0, 15) = floor(fullness × 14) + (fullness > 0 ? 1 : 0)
 *
 * Every step is float (32-bit) arithmetic; `Math.fround` reproduces it, so the item counts at the steps are exact.
 * Any item at all gives 1; only a full container gives 15.
 */

/** One occupied slot: how many items and the item's stack size (64, 16 or 1) */
export interface SlotFill {
  readonly count: number;
  readonly maxStackSize: number;
}

/** Slots of the containers a comparator reads (barrel, chest and shulker box 27, dropper and dispenser 9, hopper 5) */
export const CONTAINER_SLOTS: Readonly<Record<string, number>> = {
  "minecraft:barrel": 27,
  "minecraft:chest": 27,
  "minecraft:trapped_chest": 27,
  "minecraft:shulker_box": 27,
  "minecraft:dispenser": 9,
  "minecraft:dropper": 9,
  "minecraft:hopper": 5,
};

/** The comparator signal (0–15) of a container with `slots` slots holding these stacks */
export function containerSignal(fill: readonly SlotFill[], slots: number): number {
  if (!Number.isInteger(slots) || slots < 1) throw new Error(`containerSignal: ${slots} is not a slot count.`);
  if (fill.length > slots) throw new Error(`containerSignal: ${fill.length} stacks do not fit into ${slots} slots.`);
  let sum = 0;
  for (const s of fill) {
    if (!Number.isInteger(s.count) || s.count < 0 || s.count > s.maxStackSize) throw new Error(`containerSignal: a stack of ${s.count} does not fit a stack size of ${s.maxStackSize}.`);
    if (s.count > 0) sum = Math.fround(sum + Math.fround(s.count / s.maxStackSize));
  }
  const fullness = Math.fround(sum / slots);
  return Math.floor(Math.fround(fullness * 14)) + (fullness > 0 ? 1 : 0);
}

/** `total` items of one kind, filled slot by slot (full stacks first, as `containing` does) */
export function stacksOf(total: number, maxStackSize: number): SlotFill[] {
  const out: SlotFill[] = [];
  for (let left = total; left > 0; left -= maxStackSize) out.push({ count: Math.min(maxStackSize, left), maxStackSize });
  return out;
}

/**
 * The fewest items of one kind (stack size `maxStackSize`) that make a container with `slots` slots read `signal`:
 * 0 for 0, 1 for 1, and for 15 a full container.
 */
export function minItemsForSignal(signal: number, slots: number, maxStackSize: number): number {
  if (!Number.isInteger(signal) || signal < 0 || signal > 15) throw new Error(`minItemsForSignal: signal ${signal} is not 0–15.`);
  const capacity = slots * maxStackSize;
  // The signal grows with the count, so a binary search finds the first count that reaches it
  let lo = 0;
  let hi = capacity;
  if (containerSignal(stacksOf(capacity, maxStackSize), slots) < signal) throw new Error(`minItemsForSignal: ${slots} slots cannot reach ${signal}.`);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (containerSignal(stacksOf(mid, maxStackSize), slots) >= signal) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
