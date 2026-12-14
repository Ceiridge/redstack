import assert from "node:assert/strict";
import { it } from "node:test";
import { feedDue, sprintWatch } from "./index.js";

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
