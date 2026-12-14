import assert from "node:assert/strict";
import { it } from "node:test";
import { countItemsInSnbt, feedDue, sprintWatch } from "./index.js";

it("counts single unstackables in filled raid boxes without counting unrelated component IDs", () => {
  const data = `[{components: {"minecraft:container": [{item: {id: "minecraft:saddle"}, slot: 0}, ` +
    `{item: {id: "minecraft:totem_of_undying"}, slot: 1}, {item: {count: 23, id: "minecraft:redstone"}, slot: 2}]}, ` +
    `count: 1, Slot: 0b, id: "minecraft:shulker_box"}, {components: {effect: {id: "other"}}, count: 1, Slot: 1b, id: "minecraft:stick"}]`;
  assert.deepEqual(countItemsInSnbt(data), [["minecraft:saddle", 1], ["minecraft:totem_of_undying", 1],
    ["minecraft:redstone", 23], ["minecraft:shulker_box", 1], ["minecraft:stick", 1]]);
});

it("allows a slow stock intake while game time advances, but stops a stalled sprint", async () => {
  const advancing = sprintWatch(8400, 0);
  assert.ok(await advancing(5_000, async () => assert.fail("Short sprints need no extra query")));
  assert.ok(await advancing(30_000, async () => 4000));
  assert.ok(await advancing(39_000, async () => 4600));
  assert.ok(await advancing(60_000, async () => 7000));
  assert.equal(await advancing(90_000, async () => 7000), false);
  assert.equal(await sprintWatch(8400, 0)(450_000, async () => 8100), false);
});

it("keeps a hopper-rate feed at 600 items over 4,800 ticks with an extra tick per sprint", () => {
  for (const interval of [20, 80, 400]) {
    let tick = 0, through = 0, items = 0;
    while (tick < 4800) {
      const deadline = Math.min(tick + interval, 4800);
      items += feedDue(9000, through, deadline);
      through = deadline;
      tick = deadline + 1;
    }
    assert.equal(items, 600);
  }
});
