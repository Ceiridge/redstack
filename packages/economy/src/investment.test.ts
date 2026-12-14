import assert from "node:assert/strict";
import { it } from "node:test";
import { type EvaluationContext, type Process, recommend } from "./index.js";

const farm = (id: string, rate: number): Process => ({ id, name: id, site: { needsPlayerNearby: true },
  inputsPerHour: {}, outputsPerHour: { goods: rate } });
const setup = (ps: Process[]): EvaluationContext => ({
  processes: new Map(ps.map(p => [p.id, p])), accounts: 1,
  sites: new Map([["base", { id: "base", name: "site", kind: "afk", needsAccount: true,
    processingSeconds: { crafting: 7200 }, machineLimits: { crafting: 2 } }]]),
  quotes: new Map([["goods", { item: "goods", sellPrice: 1, maxSellPerHour: 175, channel: "shop", source: "fixture", asOf: new Date(0) }]]),
});
const prefs = { lifetime: 10, blocksPerHour: 10, costPerBlock: 1, volumeScale: 100, stackScale: 200 };
const size = (p: Process) => ({ blocks: p.id === "large" ? 45 : 12, volume: p.id === "large" ? 90 : 28, area: 10, basis: "fixture" });
const handling = { perItem: () => 1 };

it("keeps a feasible seed at the node limit and rejects partial, duplicated and unstartable alternatives", () => {
  const loop = { ...farm("loop", 175), inputsPerHour: { catalyst: 1 }, outputsPerHour: { catalyst: 1, goods: 175 } };
  const ctx = setup([farm("small", 40), loop]);
  const entry = { processId: "small", siteId: "base", count: 1 };
  const r = recommend(ctx, { maxCountPerProcess: 1, maxNodes: 1 }, size, prefs, handling, [
    { entries: [entry] }, { entries: [entry, entry] }, { entries: [{ ...entry, count: 1.5 }] },
    { entries: [{ ...entry, processId: "loop" }] },
  ]);
  assert.deepEqual(r.best.plan.entries, [entry]);
  assert.equal(r.certified, false);
  assert.throws(() => recommend(ctx, { maxCountPerProcess: 1 }, p => ({ ...size(p), blocks: 0.1 }), prefs, handling), /footprint/);
});

it("keeps a standalone business when the installed portfolio cannot be built in time", () => {
  const ctx = setup([farm("large", 140), farm("small", 40)]);
  const seed = { entries: ["large", "small"].map(processId => ({ processId, siteId: "base", count: 1 })) };
  const r = recommend(ctx, { maxCountPerProcess: 1, maxNodes: 1 }, size, { ...prefs, lifetime: 3 }, handling, [seed]);
  assert.equal(r.certified, false);
  assert.deepEqual(r.best.plan.entries, [seed.entries[1]]);
  assert.equal(r.metrics.windowProfit, 60);
});

it("optimizes opportunity value against exhaustive portfolios including saturation, unsold items and not building", () => {
  const ctx = setup([farm("large", 140), farm("small", 40)]);
  for (const lifetime of [0.5, 2, 5, 10, 50]) for (const volumeScale of [10, 100, 10000]) {
    let best = 0;
    for (let a = 0; a <= 6; a++) for (let b = 0; b <= 6; b++) {
      const blocks = 45 * a + 12 * b, volume = 90 * a + 28 * b, items = 140 * a + 40 * b;
      const time = Math.max(0, lifetime - blocks / 10);
      best = Math.max(best, (time * Math.min(175, items) - blocks) / (lifetime + time * (volume / volumeScale + items / 200)));
    }
    const result = recommend(ctx, { maxCountPerProcess: 6 }, size, { ...prefs, lifetime, volumeScale }, handling);
    assert.ok(result.certified);
    assert.ok(Math.abs(result.metrics.score - best) < 1e-5, `${lifetime}h, ${volumeScale} m³`);
  }
});

it("charges whole dedicated machines and external transfers, including when a recipe runs part-time", () => {
  const p = { ...farm("craft", 1), recipe: { id: "job", station: "crafting", seconds: 36, basis: "estimate" as const } };
  const ctx = setup([p]);
  const r = recommend(ctx, { maxCountPerProcess: 1 }, size, { ...prefs, lifetime: 100 }, { ...handling, limit: 161 });
  assert.equal(r.metrics.blocks, 24);
  assert.equal(r.metrics.volume, 56);
  assert.equal(r.metrics.buildCost, 24);
  assert.equal(r.best.evaluation.profitPerHour, 161);
  assert.ok(Math.abs(r.metrics.windowProfit - (97.6 * 161 - 24)) < 1e-8);
  assert.throws(() => recommend(ctx, { maxCountPerProcess: 1 }, size, { ...prefs, stackScale: 0 }, handling), /stackScale/);
});
