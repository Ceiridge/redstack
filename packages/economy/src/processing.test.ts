import assert from "node:assert/strict";
import { it } from "node:test";
import { type Conversion, type Process, type Quote, type Workshop, evaluatePlan, farmChain, optimizePlan,
  processingSteps, sizeWorkshop, stationKey, workshopSeconds } from "./index.js";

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

it("shares operator time between a built station and player conversions", () => {
  const mining: Conversion = { id: "pick", kind: "mining", automatic: false, inputs: [{ options: ["ore"], count: 1 }],
    outputs: { gem: 2.2 }, player: { actions: ["place", "break"], ticks: 20, basis: "estimate" } };
  const quotes = { ore: { buyPrice: 1 }, gem: { sellPrice: 5 }, kelp: { sellPrice: 1 } };
  assert.equal(model([mining], quotes, { stations: {} }).processes.size, 1);
  const ctx = model([mining], quotes, { stations: {}, playerMinutes: 10 });
  const job = [...ctx.processes.values()].find(p => p.recipe)!;
  assert.equal(job.recipe?.station, "player");
  near(solve(ctx).objective, 6900);
  ctx.processes.set(farm.id, { ...farm, site: { needsPlayerNearby: true, occupiesPlayer: true } });
  near(solve(ctx).objective, 6000);
  const entries = [farm, job].map(p => ({ processId: p.id, siteId: "s", count: 1 }));
  assert.ok(evaluatePlan({ entries }, ctx).diagnostics.some(d => d.code === "processor-capacity"));
});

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
  const [labor] = sizeWorkshop([...ctx.processes.values()], r.plan);
  assert.equal(labor!.station, "player");
  assert.equal(labor!.jobs.length, 2);
  assert.equal(labor!.machines, 1);
  near(labor!.playerMinutes!, 1);
  near(labor!.utilization, 1 / 60);
  const bad = evaluatePlan({ entries: r.plan.entries.map(e => ({ ...e, count: e.count * 2 })) }, ctx);
  assert.ok(bad.diagnostics.some(d => d.code === "processor-capacity"));
  assert.ok(bad.diagnostics.some(d => d.code === "supply-limit"));
  assert.throws(() => model([hand], {}, { stations: { stonecutting: 1 } }), /needs a player/);
  assert.throws(() => model([hand], {}, { stations: { typo: 1 } }), /Unsupported processor/);
  assert.throws(() => model([hand], {}, { stations: {}, handSeconds: { stonecutting: -1 } }), /cycle time/);
});

it("sizes each stage of a tag line even when both jobs fit one pooled crafter-hour", () => {
  const nuggets: Conversion = { ...pack, id: "nuggets", inputs: [{ options: ["ingot"], count: 1 }], outputs: { nugget: 9 } };
  const tags: Conversion = { ...pack, id: "tags", outputs: { tag: 1 },
    inputs: [{ options: ["paper"], count: 1 }, { options: ["nugget"], count: 1 }] };
  const ctx = model([nuggets, tags], {
    ingot: { buyPrice: 1 }, paper: { buyPrice: 1, maxBuyPerHour: 2646 }, tag: { sellPrice: 2 },
  }, { stations: { crafting: 1 } });
  const r = solve(ctx);
  const [size] = sizeWorkshop([...ctx.processes.values()], r.plan);
  near(r.evaluation.netItemsPerHour.tag!, 2646);
  assert.equal(size!.station, "crafting");
  assert.equal(size!.machines, 2);
  near(size!.secondsPerHour, 294 * 4 + 2646 * 0.8);
  near(size!.utilization, size!.secondsPerHour / 7200);
  assert.ok(size!.jobs.every(j => j.basis === "estimate" && j.machines === 1));
  const [shared] = sizeWorkshop([...ctx.processes.values()], r.plan, ctx.sites);
  assert.equal(shared!.machines, 1);
  near(shared!.utilization, size!.secondsPerHour / 3600);
  assert.ok(shared!.jobs.every(j => j.machines === undefined));
});

it("combines split runs by setup before rounding and keeps sites, ingredients, quantities and returns separate", () => {
  const base: Process = { ...farm, id: "a", inputsPerHour: { plank: 3, iron: 1 }, outputsPerHour: { tool: 1 },
    recipe: { id: "tool", station: "crafting", seconds: 1, basis: "estimate" } };
  const same = { ...base, id: "b", inputsPerHour: { iron: 1, plank: 3 } };
  const other = { ...base, id: "c", inputsPerHour: { iron: 1, wood: 3 } };
  assert.equal(stationKey(base), stationKey(same));
  assert.notEqual(stationKey(base), stationKey({ ...base, inputsPerHour: { iron: 3, plank: 1 } }));
  assert.notEqual(stationKey(base), stationKey({ ...base, outputsPerHour: { tool: 1, bottle: 1 } }));
  const entries = [
    { processId: "a", siteId: "north", count: 3600.5 },
    { processId: "b", siteId: "north", count: 3599.5 + 1e-10 },
    { processId: "c", siteId: "north", count: 0.5 },
    { processId: "a", siteId: "south", count: 3600.01 },
    { processId: "c", siteId: "south", count: 0 },
    { processId: farm.id, siteId: "east", count: 1 },
  ];
  const rows = sizeWorkshop([farm, base, same, other], { entries });
  assert.deepEqual(rows.map(x => [x.siteId, x.machines]), [["north", 3], ["south", 2]]);
  near(rows[0]!.jobs[0]!.runsPerHour, 7200);
  near(rows[0]!.utilization, 7200.5 / 10800);
  assert.throws(() => sizeWorkshop([farm], { entries }), /Unknown process/);
  assert.throws(() => sizeWorkshop([base], { entries: [{ ...entries[0]!, count: -1 }] }), /run count/);
});

it("uses a measured per-recipe cycle before the kind rate and keeps yield provenance separate", () => {
  const w: Workshop = { stations: { crafting: 1 }, seconds: { crafting: 4 },
    recipeSeconds: { pack: { seconds: 6, ref: "test fixture: 100 runs in 600 s" } } };
  const ctx = model([{ ...pack, basis: "game-data" }], { dried: { buyPrice: 1 }, block: prices.block }, w);
  const r = solve(ctx);
  near(r.evaluation.netItemsPerHour.block!, 600);
  const job = sizeWorkshop([...ctx.processes.values()], r.plan)[0]!.jobs[0]!;
  assert.equal(job.basis, "measured");
  assert.equal(job.ref, "test fixture: 100 runs in 600 s");
  assert.equal(job.yieldBasis, "game-data");
  assert.throws(() => model([pack], {}, { ...w, recipeSeconds: { unknown: 2 } }), /Unknown recipe/);
  assert.throws(() => model([pack], {}, { ...w, recipeSeconds: { pack: 0 } }), /cycle time/);
  assert.throws(() => model([pack], {}, { ...w, recipeSeconds: { pack: { seconds: 1, ref: " " } } }), /measurement/);
});

it("charges player time for capped trades only, even when base trades share the same ID", () => {
  const base: Conversion = { id: "offer", kind: "trading", automatic: false,
    inputs: [{ options: ["kelp", "dried"], count: 1 }], outputs: { gem: 1 } };
  const offer = { ...base, maxRunsPerHour: 7 };
  const market = { gem: { sellPrice: 9 }, dried: { buyPrice: 1 } };
  const w: Workshop = { stations: {}, playerMinutes: 1, handSeconds: { trading: 2 }, recipeSeconds: { offer: 5 } };
  const ctx = model([base, offer, { ...base, maxRunsPerHour: 0 }, { ...base, maxRunsPerHour: Infinity }], market, w);
  const jobs = [...ctx.processes.values()].filter(p => p.recipe);
  assert.equal(jobs.length, 2);
  assert.ok(jobs.every(p => p.recipe!.maxRunsPerHour === 7 && p.site.needsPlayerNearby && p.recipe!.basis === "estimate"));
  const r = solve(ctx);
  near(r.evaluation.netItemsPerHour.gem!, 7);
  near(r.evaluation.sites[0]!.processingSeconds!.player!, 35);
  assert.equal(model([offer], market, { ...w, playerMinutes: 0 }).processes.size, 1);
  assert.equal(model([offer], market, { ...w, handSeconds: {} }).processes.size, 1);
  assert.throws(() => model([offer], market, { stations: { trading: 1 } }), /needs a player/);
});

it("overlaps the last compost insertion with ripening and sizes fractional expected yields", () => {
  const compost: Conversion = { id: "compost", kind: "composting", automatic: true, basis: "game-mechanic",
    inputs: [{ options: ["moss"], count: 1 + 6 / 0.65 }], outputs: { meal: 1 } };
  const market = { moss: { buyPrice: 1 }, meal: { sellPrice: 20 } };
  const stations = { composting: 1 };
  const r = solve(model([compost], market, { stations }));
  near(r.evaluation.netItemsPerHour.meal!, 72000 / (6 / 0.65 * 8 + 20));
  const slow = solve(model([compost], market, { stations, ticksPerSecond: 15, hopperTicks: 24 }));
  near(slow.evaluation.netItemsPerHour.meal!, 54000 / (24 * (1 + 6 / 0.65)));
  assert.throws(() => workshopSeconds({ stations, ticksPerSecond: 0 }), /ticksPerSecond/);
  assert.throws(() => workshopSeconds({ stations, hopperTicks: NaN }), /hopperTicks/);
});

it("limits cooking by the slowest of cook, fuel feed and drain, including fuel returns", () => {
  const quotes = model([smoker, pack], { coal: { buyPrice: 1 }, dried: { sellPrice: 1 } }).quotes;
  const run = (smelts: number, remainder?: string) => processingSteps([farm], [smoker], [
    { item: "coal", smelts, remainder }, { item: "coal", smelts, remainder },
  ], quotes, { stations: { smoking: 1 }, hopperTicks: 60 })[0]!.recipe!;
  assert.equal(run(8).basis, "game-mechanic");
  near(run(8).seconds, 5);
  assert.equal(run(0.5).basis, "estimate");
  near(run(0.5).seconds, 6);
  near(run(0.5, "container").seconds, 9);
  const fuels = [{ item: "coal", smelts: 8 }, { item: "coal", smelts: 8.005 }];
  assert.equal(processingSteps([farm], [smoker], fuels, quotes, { stations: { smoking: 1 } }).length, 1);
});

it("scales a continuous smoking and packing line by batch size rather than by final item count", () => {
  const { quotes } = model([smoker, pack]);
  const steps = processingSteps([farm], [smoker, pack], [{ item: "coal", smelts: 8 }], quotes, workshop);
  for (const blocks of [3200, 6400]) {
    const entries = steps.map(p => ({ processId: p.id, siteId: "factory", count: p.recipe!.id === "pack" ? blocks : 9 * blocks }));
    const rows = sizeWorkshop(steps, { entries });
    const line = rows.find(row => row.station === "smoking")!;
    const presses = rows.find(row => row.station === "crafting")!;
    assert.equal(line.machines, blocks === 3200 ? 40 : 80);
    assert.equal(presses.machines, blocks === 3200 ? 4 : 7);
    near(line.utilization, 1);
    near(presses.utilization, blocks / (presses.machines * 1000));
  }
});

it("cannot start a chain from the return of a fuel that burns for zero fast-furnace ticks", () => {
  const { quotes } = model([smoker, pack]);
  const fromReturn = { ...pack, inputs: [{ options: ["bucket"], count: 1 }] };
  const fuel = { item: "coal", smelts: 0.005, remainder: "bucket" };
  assert.deepEqual(processingSteps([farm], [smoker, fromReturn], [fuel], quotes, workshop), []);
});

it("collapses equivalent permutations before the option guard but keeps distinct mixes and their feed rates", () => {
  const input = { options: ["a", "b", "a"], count: 1 };
  const recipe = { ...pack, inputs: Array.from({ length: 9 }, () => input) };
  const ctx = model([recipe], { a: { buyPrice: 1 }, b: { buyPrice: 2 }, block: prices.block }, { stations: { crafting: 1 } });
  const variants = [...ctx.processes.values()].filter(p => p.recipe);
  assert.equal(variants.length, 10);
  near(variants.find(p => p.inputsPerHour.a === 9)!.recipe!.seconds, 3.6);
  near(variants.find(p => p.inputsPerHour.a === 5)!.recipe!.seconds, 2.2);
  const many = Array.from({ length: 301 }, (_, i) => `material${i}`);
  const market = Object.fromEntries(many.map(i => [i, { buyPrice: 1 }]));
  assert.throws(() => model([{ ...pack, inputs: [{ options: many, count: 1 }] }],
    { ...market, block: prices.block }, { stations: { crafting: 1 } }), /300 processing options at pack/);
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
  assert.ok(![...chain.processes.values()].some(p => p.recipe?.id === "trade"));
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
