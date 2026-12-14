import assert from "node:assert/strict";
import { it } from "node:test";
import { interfaces, runChecks, VANILLA_26_3 } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import large, { caneHarvest, small } from "./cane-harvest.js";

const CANE = "minecraft:sugar_cane";

for (const [make, plants] of [[small, 6], [large, 13]] as const) {
  it(`${plants} plants share one raw-cane delivery and one stop control`, () => {
    const r = make().resolve();
    const flow = analyzeFlow(r);
    assert.deepEqual([...runChecks(r), ...flow.diagnostics].filter(d => d.severity !== "info"), []);
    assert.deepEqual(Object.keys(flow.storedPerHour), [CANE]);
    assert.deepEqual(flow.inputsPerHour, {});
    assert.equal(flow.sinks.length, 1);
    const endpoints = interfaces(r).flatMap(i => i.endpoints);
    assert.deepEqual(endpoints.filter(e => e.spec.role === "control").map(e => e.spec),
      [{ role: "control", startPowered: false }]);
    assert.equal(endpoints.filter(e => e.spec.role === "delivery" && e.spec.item === CANE).length, 1);

    const roots = [...r.blocks.values()].filter(b => b.block.id === CANE);
    assert.equal(roots.length, plants);
    for (const { pos: [x, y, z] } of roots) {
      assert.equal(r.blocks.get(`${x},${y - 1},${z}`)?.block.id, "minecraft:mud");
      assert.equal(r.blocks.get(`${x},${y - 2},${z}`)?.block.id, "minecraft:hopper");
      for (const height of [1, 2]) assert.ok(r.clear.has(`${x},${y + height},${z}`));
    }
  });
}

it("rejects fractional rows and plants past the last powered drive block", () => {
  for (const n of [0, 1.5, 14, NaN]) assert.throws(() => caneHarvest(n), /1 to 13/);
});

it("models the server's growth settings and the capacity of the shared belt", () => {
  const rate = (settings: Partial<typeof VANILLA_26_3>) =>
    analyzeFlow(caneHarvest(13, { ...VANILLA_26_3, ...settings }).resolve()).storedPerHour[CANE];
  assert.equal(rate({ randomTickSpeed: 6 }), 2 * rate({})!);
  assert.equal(rate({ growthModifiers: { sugar_cane: 50 } }), rate({})! / 2);
  assert.equal(rate({ hopperTransferTicks: 7_200 }), 10);
});

// Sample only random ticks that hit a growing tip. On the first third block,
// the whole row fires. Shorter plants keep their age only if still one block tall.
it("predicts shared-sweep losses across all supported widths within 1% of the growth ceiling", () => {
  let seed = 31248;
  const hits = 2_000_000;
  for (let plants = 1; plants <= 13; plants++) {
    const ages = new Uint8Array(plants);
    let harvested = 0;
    for (let i = 0; i < hits; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const tip = Math.floor(seed / 2 ** 32 * plants);
      if (++ages[tip]! < 32) continue;
      for (let j = 0; j < plants; j++) {
        if (ages[j]! < 16) continue;
        harvested += Math.floor(ages[j]! / 16);
        ages[j] = 0;
      }
    }
    const ceiling = plants * 72_000 * 3 / 4096 / 16;
    const modeled = analyzeFlow(caneHarvest(plants).resolve()).storedPerHour[CANE]!;
    assert.ok(Math.abs(modeled / ceiling - harvested * 16 / hits) < 0.01, `${plants} plants`);
  }
});
