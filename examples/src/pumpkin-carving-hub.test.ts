import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runChecks } from "@redstack/core";
import { registry } from "@redstack/nucleation";
import { mechanicsFor } from "@redstack/mechanics";
import { analyzeFlow } from "@redstack/flow";
import { DEFAULT_CELLS, PUMPKINS_PER_HOUR, carvingHub, pumpkinCarvingHub, stockStacks, stockTaps } from "./pumpkin-carving-hub.js";

describe("pumpkin carving hub", () => {
  it("taps: 14, 24 and 30 for 8, 14 and 18 cells; joints every 8 cells of flow get none", () => {
    for (const [cells, taps] of [[8, 14], [14, 24], [18, 30]] as const) {
      const t = stockTaps(cells);
      assert.equal(t.upper.length + t.lower.length, taps, `${cells} cells`);
    }
    assert.ok(!stockTaps(18).upper.includes(7) && !stockTaps(18).upper.includes(15));
  });

  it("the default stock holds more than a day of pumpkins", () => {
    assert.equal(DEFAULT_CELLS, 18);
    assert.ok((stockStacks(DEFAULT_CELLS) * 64) / PUMPKINS_PER_HOUR > 24);
  });

  it("passes the checks with the game's mechanics (no cut dust stair, every chest opens) and delivers 4,500 carved/h", () => {
    for (const cells of [8, 14, 18]) {
      const r = pumpkinCarvingHub({ cells }).resolve();
      const errors = runChecks(r, { registry, mechanics: mechanicsFor("26.3") }).filter((d) => d.severity === "error");
      assert.deepEqual(errors.map((d) => d.message), [], `${cells} cells`);
      const flow = analyzeFlow(r);
      assert.ok(Math.abs((flow.storedPerHour["minecraft:carved_pumpkin"] ?? 0) - PUMPKINS_PER_HOUR) < 1, `${cells} cells`);
    }
  });

  it("labels: pumpkins at the drop holes, empty boxes, full boxes, shears and the pause lever", () => {
    const r = carvingHub.resolve();
    const LABEL_FINDINGS = new Set(["unlabelled-container", "label-no-face", "label-no-item", "frame-forbidden"]);
    assert.deepEqual(runChecks(r).filter((d) => LABEL_FINDINGS.has(d.code)).map((d) => d.message), []);
    const items = new Set((r.frames ?? []).map((f) => f.item.replace("minecraft:", "")));
    for (const item of ["pumpkin", "shulker_box", "shears"]) assert.ok(items.has(item), item);
    const lever = [...r.blocks.values()].find((b) => b.block.id === "minecraft:lever" && b.instanceId.startsWith("SettleChute"))!.pos;
    assert.ok((r.frames ?? []).some((f) => f.labels.some((c) => c.join() === lever.join())));
  });
});
