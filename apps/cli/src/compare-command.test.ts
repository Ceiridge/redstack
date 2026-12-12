import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { paretoFront } from "./compare-command.js";

describe("compare", () => {
  it("marks the candidates no other beats on profit, blocks and box", () => {
    const rows = [
      { name: "big earner", profitPerHour: 700, blocks: 180, volume: 600 },
      { name: "small", profitPerHour: 640, blocks: 74, volume: 432 },
      { name: "worse in every way", profitPerHour: 600, blocks: 90, volume: 500 },
      { name: "same as small", profitPerHour: 640, blocks: 74, volume: 432 },
    ];
    assert.deepEqual(paretoFront(rows), [true, true, false, true]);
  });

  it("keeps a bigger build on the front when it runs longer unattended", () => {
    const rows = [
      { profitPerHour: 644, blocks: 178, volume: 600, unattendedHours: 5.2 },
      { profitPerHour: 644, blocks: 74, volume: 432, unattendedHours: 0.8 },
    ];
    assert.deepEqual(paretoFront(rows), [true, true]);
  });
});
