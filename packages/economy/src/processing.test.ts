import assert from "node:assert/strict";
import { it } from "node:test";
import { type Conversion, type Process, type Quote, type Workshop, evaluatePlan, farmChain, optimizePlan, processingSteps, workshopSeconds } from "./index.js";

const farm: Process = { id: "farm", name: "Farm", inputsPerHour: {}, outputsPerHour: { kelp: 900 }, site: { needsPlayerNearby: true } };
const smoker: Conversion = { id: "smoke", kind: "smoking", inputs: [{ options: ["kelp"], count: 1 }],
  outputs: { dried: 1 }, smelts: 1, ticks: 100, automatic: true };
const pack: Conversion = { id: "pack", kind: "crafting", inputs: [{ options: ["dried"], count: 9 }], outputs: { block: 1 }, automatic: true };
const workshop = { stations: { smoking: 1, crafting: 1 } };
const prices = { coal: { buyPrice: 8, maxBuyPerHour: 90 }, block: { sellPrice: 90 }, kelp: { sellPrice: 1 } };

function model(conversions: Conversion[], market: Record<string, Partial<Quote>> = prices, w: Workshop = workshop) {
  const quotes = new Map(Object.entries(market).map(([item, q]) => [item, { item, asOf: new Date(0), source: "test", channel: "shop", ...q }]));
  const steps = processingSteps([farm], conversions, [{ item: "coal", smelts: 8 }, { item: "block", smelts: 20.005 }], quotes, w);
  const site = { id: "s", name: "s", kind: "afk" as const, needsAccount: true, processingSeconds: workshopSeconds(w) };
  return { processes: new Map([farm, ...steps].map(p => [p.id, p])), sites: new Map([["s", site]]), accounts: 1, quotes };
}
const solve = (ctx: ReturnType<typeof model>) => optimizePlan(ctx, { maxCountPerProcess: 1 });
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-6, `${x} != ${y}`);

it("chooses the farm, fuel and two stations together, then sells the unprocessed surplus", () => {
  const r = solve(model([smoker, pack]));
  near(r.evaluation.profitPerHour, 80 * 90 + 180 - 90 * 8);
  near(r.evaluation.netItemsPerHour.block!, 80);
  near(r.evaluation.sites[0]!.processingSeconds!.smoking!, 3600);
  assert.ok(r.optimal);
  const limited = solve(model([smoker, pack], { ...prices, coal: { buyPrice: 8, maxBuyPerHour: 45 } }));
  // With scarce coal the smoker can use some of the output as fuel.
  near(limited.evaluation.netItemsPerHour.block!, 80 - 360 / 20);
  near(limited.evaluation.netItemsPerHour.coal!, -45);
});

it("chooses direct sale when processing destroys value and splits orders from bulk", () => {
  const ctx = model([smoker, pack], { ...prices, kelp: { sellPrice: 25, maxSellPerHour: 100, bulkPrice: 10 } });
  const r = solve(ctx);
  near(r.evaluation.profitPerHour, 100 * 25 + 800 * 10);
  assert.equal(r.plan.entries.length, 1);
  assert.throws(() => optimizePlan(ctx, { maxCountPerProcess: 1, demand: { block: 81 } }), /infeasible/);
  near(optimizePlan(ctx, { maxCountPerProcess: 1, demand: { block: 80 } }).evaluation.netItemsPerHour.block!, 80);
});

it("limits shared hand time across competing recipes and uses both ingredient alternatives", () => {
  const hand: Conversion = { id: "cut", kind: "stonecutting", automatic: false, outputs: { cut: 2 },
    inputs: [{ options: ["a", "b"], count: 1 }] };
  const ctx = model([hand, { ...hand, id: "other", outputs: { other: 1 } }], {
    a: { buyPrice: 1, maxBuyPerHour: 10 }, b: { buyPrice: 2 }, cut: { sellPrice: 5 }, other: { sellPrice: 8 },
  }, { stations: {}, handSeconds: { stonecutting: 2 }, playerMinutes: 1 });
  const r = solve(ctx);
  near(r.evaluation.profitPerHour, 300 - 10 - 40);
  const bad = evaluatePlan({ entries: r.plan.entries.map(e => ({ ...e, count: e.count * 2 })) }, ctx);
  assert.ok(bad.diagnostics.some(d => d.code === "processor-capacity"));
  assert.ok(bad.diagnostics.some(d => d.code === "supply-limit"));
  assert.throws(() => model([hand], {}, { stations: { stonecutting: 1 } }), /needs a player/);
  assert.throws(() => model([hand], {}, { stations: { typo: 1 } }), /Unsupported processor/);
  assert.throws(() => model([hand], {}, { stations: {}, handSeconds: { stonecutting: -1 } }), /cycle time/);
});

it("caps an installed smoker at the seconds available at its site", () => {
  const ctx = model([smoker, pack]);
  ctx.sites.get("s")!.processingSeconds = workshopSeconds(workshop, { smoking: 900 });
  near(solve(ctx).evaluation.netItemsPerHour.block!, 20);
  assert.throws(() => workshopSeconds(workshop, { smoking: 3601 }), /capacity/);
  assert.throws(() => workshopSeconds(workshop, { brewing: 600 }), /capacity/);
});

it("requires a nearby player for a farm even in a loaded chunk and cannot bootstrap missing fuel", () => {
  const ctx = model([smoker, pack], { block: prices.block, kelp: prices.kelp });
  assert.equal(ctx.processes.size, 1);
  ctx.sites.get("s")!.needsAccount = false;
  assert.deepEqual(solve(ctx).plan.entries, []);
  assert.equal(evaluatePlan({ entries: [{ processId: "farm", siteId: "s", count: 1 }] }, ctx).diagnostics[0]?.code, "needs-player");
});

it("does not start a farm using a supply available only from its own output", () => {
  const loop = { ...farm, inputsPerHour: { dried: 1 } };
  const ctx = model([smoker, pack]);
  assert.deepEqual(processingSteps([loop], [smoker], [{ item: "coal", smelts: 8 }], ctx.quotes, { stations: { smoking: 1 } }), []);
});

it("requires a real source for a two-farm loop even when a third farm could seed it", () => {
  const ctx = model([], { kelp: { sellPrice: 1 } }, { stations: {} });
  const grow = { ...farm, inputsPerHour: { meal: 1 }, outputsPerHour: { kelp: 10 } };
  const recycle = { ...farm, id: "recycle", inputsPerHour: { kelp: 1 }, outputsPerHour: { meal: 1 } };
  const seed = { ...farm, id: "seed", outputsPerHour: { meal: 0.1 } };
  for (const p of [grow, recycle, seed]) ctx.processes.set(p.id, p);
  const limited = optimizePlan(ctx, { maxCountPerProcess: 1, maxFarms: 2 });
  near(limited.objective, 0);
  const full = solve(ctx);
  near(full.objective, 9);
  assert.ok(full.plan.entries.some(e => e.processId === seed.id));
  ctx.processes.delete(seed.id);
  assert.throws(() => optimizePlan(ctx, { maxCountPerProcess: 1, demand: { kelp: 1 } }), /infeasible/);
});

it("credits the tested farm's own products but neither imported substitutes nor a separate profitable trade", () => {
  const alternative: Conversion = { ...pack, id: "substitute", inputs: [{ options: ["cheap"], count: 1 }] };
  const other = { ...alternative, id: "trade", outputs: { other: 1 } };
  const ctx = model([smoker, pack, alternative, other], {
    ...prices, cheap: { buyPrice: 1 }, dried: { buyPrice: 1 }, other: { sellPrice: 500 },
  });
  const chain = farmChain(farm, [...ctx.processes.values()].filter(p => p.recipe), ctx.quotes);
  const r = optimizePlan({ ...ctx, ...chain }, { maxCountPerProcess: 1, requireFarm: true });
  near(r.objective, 80 * 90 + 180 - 90 * 8);
  assert.equal(r.evaluation.netItemsPerHour.cheap, undefined);
  assert.throws(() => optimizePlan({ ...ctx, ...chain }, { maxCountPerProcess: 0, requireFarm: true }), /infeasible/);
});

it("charges a repeated ingredient and fuel once each and credits empty containers only at the sale limit", () => {
  const input = { count: 1, options: ["kelp"] };
  const recipe = { ...smoker, inputs: [input, input], ticks: 200, smelts: 2 };
  const ctx = model([recipe, pack], { lava: { buyPrice: 10, maxBuyPerHour: 4 }, bucket: { sellPrice: 1, maxSellPerHour: 2 }, dried: { sellPrice: 9 } });
  const steps = processingSteps([farm], [recipe], [{ item: "lava", smelts: 100, remainder: "bucket" }], ctx.quotes, { stations: { smoking: 1 } });
  const r = solve({ ...ctx, processes: new Map([farm, ...steps].map(p => [p.id, p])) });
  near(r.objective, 200 * 9 - 40 + 2);
  near(r.evaluation.netItemsPerHour.kelp!, 500);
  near(r.evaluation.unsoldPerHour.bucket!, 2);
});
