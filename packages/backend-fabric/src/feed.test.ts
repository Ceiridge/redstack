import assert from "node:assert/strict";
import { it } from "node:test";
import { feedDue } from "./index.js";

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
