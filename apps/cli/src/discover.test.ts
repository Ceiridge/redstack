import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { it } from "node:test";
import { assembly } from "@redstack/core";
import type { Process, Quote } from "@redstack/economy";
import { type FarmSource, gameDataFromFiles, playerSources } from "@redstack/recipes";
import { evaluateExpectations, scenario, summarize } from "@redstack/testing";
import { availableScrap, discover, killSource, measuredReference, suppliedSources } from "./discover-command.js";
import { scenarioKey } from "./test-cache-key.js";
import { loadScenarios } from "./test-command.js";
import { moduleTarget } from "./targets.js";

const cane = "minecraft:sugar_cane", paper = "minecraft:paper";
const game = gameDataFromFiles("26.3", new Map([
  ["data/minecraft/recipe/paper.json", JSON.stringify({ type: "minecraft:crafting_shaped", key: { X: cane },
    pattern: ["XXX"], result: { id: paper, count: 3 } })],
  ["data/minecraft/loot_table/entities/creeper.json", JSON.stringify({ type: "minecraft:entity",
    pools: [{ rolls: 1, entries: [{ type: "minecraft:item", name: "minecraft:gunpowder" }] }] })],
]));
const s: FarmSource = { id: "trial", name: "Trial", unit: "plant", inputsPerHour: {}, outputsPerHour: { [cane]: 10 },
  basis: "estimate", evidence: "synthetic harvest", requirements: [] };
const reference: Process = { id: "built", name: "Built", site: { needsPlayerNearby: true },
  inputsPerHour: {}, outputsPerHour: { [paper]: 40 } };
const price = (item: string, sellPrice: number, maxSellPerHour?: number): Quote =>
  ({ item, sellPrice, maxSellPerHour, channel: "fixture", source: "fixture", asOf: new Date(0) });
const quotes = new Map([[cane, price(cane, 2)], [paper, price(paper, 4, 55)]]);
const workshop = { stations: { crafting: 1 } };

it("discovers a supplied player job once even in a large site study", () => {
  const [source] = playerSources({ ...game, conversions: [{
    id: "pick", kind: "mining", inputs: [{ options: ["minecraft:diamond_ore"], count: 1 }],
    outputs: { "minecraft:diamond": 2.2 }, automatic: false,
    player: { actions: ["place", "break"], ticks: 12, basis: "estimate" },
  }] });
  const market = new Map([
    ["minecraft:diamond_ore", { ...price("minecraft:diamond_ore", 0), buyPrice: 1 }],
    ["minecraft:diamond", price("minecraft:diamond", 5)],
  ]);
  const row = discover([source!], game, market, workshop, { units: 200, recovery: 1, hours: 1 }).candidates[0]!;
  assert.equal(row.maxUnits, 1);
  assert.equal(row.playerActionsPerHour, 12000);
  assert.ok(Math.abs(row.profitPerHour! - 60000) < 1e-6);
});

it("keeps the operator's packing recipe on a market with over 300 alternatives", () => {
  const other = Array.from({ length: 301 }, (_, i) => ({
    id: `other:${i}`, kind: "crafting", automatic: true, inputs: [{ options: ["minecraft:stone"], count: 1 }],
    outputs: { "minecraft:stone_bricks": 1 },
  }));
  const market = new Map(quotes);
  market.set("minecraft:stone", { ...price("minecraft:stone", 0), buyPrice: 1 });
  market.set("minecraft:stone_bricks", price("minecraft:stone_bricks", 5));
  const study = discover([{ ...s, occupiesPlayer: true }], { ...game, conversions: [...other, ...game.conversions] },
    market, workshop, { units: 10, recovery: 1, hours: 1, goal: paper, rate: 10 });
  assert.equal(study.winner, "trial");
  assert.equal(study.optimal, false);
  assert.equal(study.candidates[0]?.profitPerHour, 40);
});

it("finds a new source, sizes actual crafting and sells raw surplus when the premium tier fills", () => {
  const report = discover([s], game, quotes, workshop, { units: 10, recovery: 0.8, hours: 2, benchmark: reference });
  assert.equal(report.unitsToBeat, 6);
  const candidate = report.candidates[0]!;
  assert.equal(candidate.units, 10);
  assert.equal(candidate.collection[cane], 80);
  assert.equal(candidate.profitPerHour, 270);
  assert.equal(candidate.marketBalance.find(q => q.item === paper)?.premium, 55);
  assert.equal(candidate.marketBalance.reduce((n, q) => n + q.valuePerHour, 0), 270);
  assert.equal(candidate.directWithoutTarget, 160);
  assert.equal(candidate.jobs[0]?.machine?.outputs[paper], 9000);
  assert.equal(candidate.machines[0]?.machines, 1);
  assert.equal(candidate.packing?.boxes, 2);
  assert.equal(candidate.marginVsBenchmark, 110);
});

it("cannot credit a target beyond the actual crafter or a missing input", () => {
  const study = { units: 2000, hours: 1, recovery: 1, goal: paper, rate: 9001 };
  assert.equal(discover([s], game, quotes, workshop, study).winner, null);
  const two = discover([s], game, quotes, { stations: { crafting: 2 } }, study);
  assert.equal(two.winner, "trial");
  assert.equal(two.candidates[0]?.machines[0]?.machines, 2);
  const fed = { ...s, inputsPerHour: { "minecraft:bone_meal": 1 } };
  assert.equal(discover([fed], game, quotes, workshop, { ...study, rate: 0 }).winner, null);
});

it("caps the whole site by manual harvest actions before comparing direct sales and processing", () => {
  const picked = { ...s, playerActionsPerHour: 12 };
  const study = { units: 200, recovery: 1, hours: 2, handActions: 35 };
  const row = discover([picked], game, quotes, workshop, study).candidates[0]!;
  assert.equal(row.units, 2);
  assert.equal(row.playerActionsPerHour, 24);
  assert.equal(row.directWithoutTarget, 40);
  assert.equal(discover([picked], game, quotes, workshop, { ...study, handActions: 0 }).winner, null);
});

it("treats a supplied kill rate as one site and refuses unknown kill profiles", () => {
  const gunpowder = "minecraft:gunpowder";
  const site = killSource(game, "creeper=120");
  const market = new Map([[gunpowder, price(gunpowder, 3)]]);
  const row = discover([site], game, market, workshop, { units: 30, hours: 1, recovery: 0.75 }).candidates[0]!;
  assert.equal(row.units, 1);
  assert.equal(row.profitPerHour, 270);
  assert.throws(() => killSource(game, "creeper=0"), /positive/);
  assert.throws(() => killSource(game, "unknown=10"), /supported/);
});

it("throttles fed crops to the supplier's net surplus and retains its costs", () => {
  const meal = "minecraft:bone_meal";
  const supplier = { ...reference, outputsPerHour: { [meal]: 320 }, inputsPerHour: { power: 12 } };
  const crop = { ...s, id: "source:kelp/bonemeal", inputsPerHour: { [meal]: 3600 }, outputsPerHour: { kelp: 3600 } };
  const [fed] = suppliedSources([crop, s], supplier, 100);
  assert.equal(fed?.supply.cropUnits, 1);
  assert.equal(fed?.outputsPerHour.kelp, 320);
  assert.deepEqual(fed?.inputsPerHour, { power: 12 });
  assert.throws(() => suppliedSources([s], supplier, 1), /compatible/);
});

it("uses the same measured supply for the baseline and the crop with a shared scenario module", async t => {
  const root = resolve(import.meta.dirname, "../../..");
  const jar = process.env.REDSTACK_GAME_JAR ?? resolve(root, "../redstack-server/server/versions/26.3/server-26.3.jar");
  if (!existsSync(jar)) return t.skip("Set REDSTACK_GAME_JAR to the 26.3 game JAR.");
  const dir = mkdtempSync(join(tmpdir(), "redstack-supply-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "fixture.json");
  const trial = (await loadScenarios(moduleTarget("scenarios")))["compact-moss"]!();
  const meal = "minecraft:bone_meal";
  const runs = [299, 300, 301].map((n, run) => ({
    run, ticks: trial.durationTicks, wallClockMs: 42, events: [], measuredPerHour: { [meal]: n },
    samples: [{ tick: 0, stored: { [meal]: 0 } }, { tick: trial.durationTicks, stored: { [meal]: n } }],
  }));
  writeFileSync(file, JSON.stringify({
    trial: "compact-moss", scenario: trial.name, scenarioKey: scenarioKey(trial), backend: "fabric-carpet", schemaVersion: 1,
    startedAt: "2026-12-01T00:00:00Z", runs, summary: summarize(runs), expectations: evaluateExpectations(trial, runs), passed: true,
  }));
  const output = execFileSync(process.execPath, [join(import.meta.dirname, "main.js"), "discover", "source:kelp/bonemeal",
    "--supply", "compact-moss", "--report", file, "--prices", "examples/prices/workshop.json", "--json"],
    { cwd: root, env: { ...process.env, REDSTACK_GAME_JAR: jar }, encoding: "utf8", timeout: 30000 });
  const study = JSON.parse(output) as ReturnType<typeof discover>;
  assert.equal(study.benchmark?.outputs[meal], 300);
  assert.equal(study.candidates[0]?.outputs["minecraft:kelp"], 300);
});

it("keeps supplied equipment for recycling without manufacturing scrap and retains the better incumbent", () => {
  const tool = "minecraft:iron_axe";
  const smelts = [{ id: "scrap", kind: "smelting", inputs: [{ options: [tool, "minecraft:iron_sword"], count: 1 }],
    smelts: 1, outputs: { "minecraft:iron_nugget": 1 }, automatic: true, basis: "game-data" as const }];
  assert.equal(availableScrap(smelts, [reference], quotes).length, 0);
  const farm = { ...reference, outputsPerHour: { [tool]: 1 } };
  assert.deepEqual(availableScrap(smelts, [farm], quotes)[0]?.inputs[0]?.options, [tool]);
  const study = discover([s], game, quotes, workshop, { units: 2, recovery: 1, hours: 2, benchmark: reference });
  assert.equal(study.recommendation, reference.id);
  assert.equal(study.unitsToBeat, undefined);
});

it("uses repeated matching production evidence and rejects stale layouts, single random runs and altered summaries", () => {
  const design = assembly("trial", f => { f.block("stone").at([0, 0, 0]); }).resolve();
  const trial = scenario(design, { durationTicks: 72000, repeats: 3, requires: ["random-ticks"],
    expectations: [{ type: "rate-at-least", item: paper, perHour: 20 }] });
  const measure = (repeats: number) => {
    const runs = [30, 36, 33].slice(0, repeats).map((n, run) => ({
      run, ticks: 72000, wallClockMs: 42, events: [], measuredPerHour: { [paper]: n },
      samples: [{ tick: 0, stored: { [paper]: 0 } }, { tick: 72000, stored: { [paper]: n } }],
    }));
    return { schemaVersion: 1 as const, scenario: trial.name, scenarioKey: scenarioKey({ ...trial, repeats }), backend: "fabric-carpet",
      startedAt: "2026-12-01T00:00:00Z", runs, summary: summarize(runs), expectations: evaluateExpectations(trial, runs), passed: true };
  };
  const pass = measure(3);
  assert.equal(measuredReference(design, reference, trial, pass).outputsPerHour[paper], 33);
  assert.throws(() => measuredReference(design, reference, trial, { ...pass, scenarioKey: "stale" }), /fresh/);
  assert.throws(() => measuredReference(design, reference, trial, { ...pass, summary: {} }), /fresh/);
  assert.throws(() => measuredReference(design, reference, { ...trial, repeats: 1 }, measure(1)), /three/);
  const accelerated = { ...trial, world: { ...trial.world, gamerules: { random_tick_speed: 96 } } };
  assert.throws(() => measuredReference(design, reference, accelerated, {
    ...pass, scenarioKey: scenarioKey(accelerated),
  }), /3 random ticks/);
});

it("splits seven required crafters into checked four- and three-lane rows with separate outputs", () => {
  const pumpkin = "minecraft:pumpkin", seeds = "minecraft:pumpkin_seeds";
  const data = gameDataFromFiles("26.3", new Map([
    ["data/minecraft/recipe/pumpkin_seeds.json", JSON.stringify({ type: "minecraft:crafting_shapeless",
      ingredients: [pumpkin], result: { id: seeds, count: 4 } })],
  ]));
  const report = discover([{ ...s, outputsPerHour: { [pumpkin]: 13200 } }], data,
    new Map([[seeds, price(seeds, 24)]]), { stations: { crafting: 8 } }, { units: 1, hours: 5, recovery: 1 });
  const c = report.candidates[0]!;
  assert.equal(c.netPerHour?.[seeds], 52800);
  assert.deepEqual(c.jobs[0]?.builds.map(d => [d.target, d.outputs[seeds]]), [
    ["craft:pumpkin_seeds~4", 32000], ["craft:pumpkin_seeds~3", 24000],
  ]);
  assert.equal(c.feeds[pumpkin], 2);
  assert.equal(c.packing?.lanes[0]?.feeds, 6);
});
