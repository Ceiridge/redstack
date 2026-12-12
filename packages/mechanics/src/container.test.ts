import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTAINER_SLOTS, containerSignal, itemFacts, minItemsForSignal, stacksOf } from "./index.js";

test("a barrel of 64-stack items reads the classic table: 1 item gives 1, 1728 (full) gives 15", () => {
  const barrel = CONTAINER_SLOTS["minecraft:barrel"]!;
  assert.deepEqual(
    Array.from({ length: 16 }, (_, s) => minItemsForSignal(s, barrel, 64)),
    [0, 1, 124, 247, 371, 494, 618, 741, 864, 988, 1111, 1235, 1358, 1482, 1605, 1728],
  );
  // One item less than a step stays on the step below
  assert.equal(containerSignal(stacksOf(123, 64), barrel), 1);
  assert.equal(containerSignal(stacksOf(124, 64), barrel), 2);
  assert.equal(containerSignal(stacksOf(1727, 64), barrel), 14);
});

test("unstackable items fill a slot each: 27 make a barrel read 15, 2 make it read 2", () => {
  const shovel = itemFacts("minecraft:wooden_shovel").maxStackSize;
  assert.equal(shovel, 1);
  assert.equal(minItemsForSignal(2, 27, shovel), 2);
  assert.equal(minItemsForSignal(15, 27, shovel), 27);
  assert.equal(minItemsForSignal(8, 5, 64), 160);
});

test("the float steps are exact at fullness 1/2 (864 items read 8, not 7)", () => {
  // 864 / 1728 = 0.5 exactly; 0.5 × 14 = 7, + 1
  assert.equal(containerSignal(stacksOf(864, 64), 27), 8);
  assert.equal(containerSignal([{ count: 32, maxStackSize: 64 }, { count: 16, maxStackSize: 16 }], 3), 8);
});

test("refuses stacks that do not fit", () => {
  assert.throws(() => containerSignal([{ count: 65, maxStackSize: 64 }], 27), /does not fit/);
  assert.throws(() => containerSignal(stacksOf(64 * 6, 64), 5), /do not fit/);
  assert.throws(() => minItemsForSignal(16, 27, 64), /not 0–15/);
});
