import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { placementOrder } from "@redstack/backend-fabric";
import { placementConflicts, sub, type Vec3 } from "@redstack/core";
import { serverPreflight } from "@redstack/stdlib";
import { loadAssembly } from "./assembly-io.js";
import { settlementPlan } from "./settle.js";
import { moduleTarget, targets } from "./targets.js";
import type { Options } from "./help.js";

function cli(args: string[], cwd?: string) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("./main.js", import.meta.url)), ...args],
    { cwd, encoding: "utf8", env: { ...process.env, REDSTACK_CACHE: cwd, REDSTACK_RCON_PASSWORD: "" } });
  assert.equal(status, 0, stderr);
  return stdout;
}

it("offers focused help and lists the shared hub suite without a running game", () => {
  const help = cli(["test", "-h"]);
  assert.match(help, /--reuse/);
  assert.doesNotMatch(help, /--palette/);
  assert.equal(cli(["help", "test"]), help);
  const tests = JSON.parse(cli(["list", "hub", "-j"])) as { name: string }[];
  assert.ok(tests.some(t => t.name === "hub2-day"));
  assert.ok(tests.every(t => t.name.startsWith("hub2-")));
  assert.deepEqual(JSON.parse(cli(["test", "compact-moss", "--list", "-j"])), [{ name: "compact-moss", kind: "scenario" }]);
});

it("lists only production farms and resolves their named test suites", async () => {
  const rows = JSON.parse(cli(["list", "-j"])) as { name: string; tests: boolean }[];
  const all = await targets("compare", "all", [], {});
  assert.deepEqual(rows.map(r => moduleTarget(r.name)).sort(), [all.target, ...all.rest].sort());
  const designs = new Set<string>();
  for (const { name, tests } of rows) {
    assert.doesNotMatch(name, /stationStack|^pumpkin-carving-hub$|kelp-factory|demo|bench|scenarios/);
    const design = await loadAssembly(moduleTarget(name));
    assert.ok(!designs.has(design.name), `duplicate design: ${name}`);
    designs.add(design.name);
    if (!tests) continue;
    const suite = await targets("list", name, [], {});
    const mod = await import(pathToFileURL(suite.target).href) as { scenarios: Record<string, unknown> };
    const names = suite.rest.length ? suite.rest : Object.keys(mod.scenarios);
    assert.ok(names.length && names.every(n => typeof mod.scenarios[n] === "function"), name);
  }
});

it("keeps tests on the selected farm variant", async () => {
  const packed = await targets("list", moduleTarget("sugar-cane-shuttle#packed"), [], {});
  assert.deepEqual(packed.rest, ["shuttle-packed-shift"]);
  await assert.rejects(targets("test", "sugar-cane-shuttle#eight", packed.rest, {}), /Choose tests/);
  await assert.rejects(targets("list", "kelp-smoker-station#stationCompact2", [], {}), /Unknown test variant/);
});

it("accepts named examples and explicit paths, and keeps previews away from published files", async () => {
  assert.equal(moduleTarget("./custom.js#wide"), "./custom.js#wide");
  assert.match(moduleTarget("sugar-cane-shuttle#eight"), /sugar-cane-shuttle\.js#eight$/);
  const opts: Options = {};
  await targets("all", "station", [], opts);
  assert.equal(opts.out, join("out", "preview", "pumpkin-carving-station-filtered.litematic"));
  const generated: Options = {};
  await targets("all", "craft:chest@oak_planks", [], generated);
  assert.equal(generated.out, join("out", "preview", "craft-chest-oak_planks.litematic"));
  const washer: Options = {};
  await targets("render", "box-washer", [], washer);
  assert.equal(washer.out, join("out", "preview", "box-washer.html"));
  const shuttle: Options = {};
  await targets("all", "sugar-cane-shuttle#packed", [], shuttle);
  assert.equal(shuttle.out, join("out", "preview", "sugar-cane-shuttle-packed.litematic"));
  const short = await targets("test", "hopper-line-throughput", [], {});
  assert.deepEqual(short, await targets("test", "scenarios", ["hopper-line-throughput"], {}));
});

it("keeps every shuttle docked during settlement while letting source water flow", async () => {
  const target = moduleTarget("sugar-cane-shuttle#eight");
  const assembly = (await loadAssembly(target)).resolve();
  const { placement } = await settlementPlan(target);
  const order = placementOrder({ assembly, placement });
  const engines = order.filter(b => b.block.block.id === "minecraft:observer");
  assert.equal(engines.length, 16);
  assert.ok(engines.every(b => b.strict));
  assert.ok(order.some(b => b.block.block.id === "minecraft:water" && !b.strict));
});

it("fits the carving station, packed shuttle and shears line around one operator", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, async () => {
  const afk: Vec3 = [0, 100, 0];
  const parts = [["station", afk], ["sugar-cane-shuttle", [-34, 100, 14]], ["craft:shears", [-10, 100, 0]]] as const;
  const placements = await Promise.all(parts.map(async ([name, origin]) => {
    const assembly = (await loadAssembly(moduleTarget(name))).resolve();
    const coverage = serverPreflight(assembly, { origin, afkSpot: sub(afk, origin), simulationDistance: 3 });
    assert.equal(coverage.uncoveredChunks, 0, name);
    return { assembly, origin };
  }));
  assert.deepEqual(serverPreflight(placements[0]!.assembly).afkSpot, [0, 0, 0]);
  assert.deepEqual(placementConflicts(placements), []);
});

it("ranks by net profit per enclosing volume and limits service by the first empty input", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-density-"));
  try {
    writeFileSync(join(dir, "market.csv"), [
      "item,worth,order_price,order_open,order_per_day",
      "paper,,425,100000,500000", "gold_ingot,15,2200,100000,480000",
      "apple,,2000,100000,48000", "golden_apple,,22400,5000,48000",
    ].join("\n"));
    const rows = JSON.parse(cli(["compare", "sugar-cane-shuttle#packed", "craft:golden_apple", "station",
      "--density", "--top", "--market", "market.csv", "--json"], dir));
    assert.equal(rows[0].name, "craft:golden_apple");
    assert.ok(rows[0].profitPerHour < rows[1].profitPerHour);
    assert.equal(rows[0].profitPerVolume, 2408000 / (7 * 6 * 9));
    assert.equal(rows[0].unattendedHours, 54 * 64 / 8000);
    assert.equal(rows[1].unattendedHours, 5);
    assert.equal(rows[2].profitPerVolume, undefined);
    assert.ok(rows[2].errors.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("caps finite purchases by the highest open bid and ignores deliveries to cheaper buyers", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-band-"));
  try {
    writeFileSync(join(dir, "market.csv"), [
      "item,worth,order_price,order_open,order_per_day",
      "iron_ingot,15,1500,10000,24000", "shears,12,200,1000,",
    ].join("\n"));
    for (const day of [11, 12]) {
      const time = `2026-12-${day}T08:00:00Z`;
      const ingot = (slot: number, price: number, n: number) => ({ slot, id: "minecraft:iron_ingot", count: 1,
        tooltip: ["Iron Ingots", `$ ${price} each`, `${day === 11 ? 0 : n}/10000 Delivered`] });
      writeFileSync(join(dir, `${day}.jsonl`), [
        { time, title: "Orders (Page 1)", items: [{ slot: 1, id: "minecraft:shears", count: 1,
          tooltip: ["Shears", "$ 10.2K each", "6/832 Delivered"] }] },
        { time, title: "Orders (Page 2)", items: [ingot(1, 2000, 144), ingot(2, 1500, 9600)] },
      ].map(p => JSON.stringify(p)).join("\n"));
    }
    const report = JSON.parse(cli(["find", "craft:shears", "--market", "market.csv", "--previous", "11.jsonl",
      "--capture", "12.jsonl", "--json"], dir));
    const batch = report.snapshot.batches[0];
    assert.equal(batch.sold, 3);
    assert.equal(batch.inputs[0].price, 2000.01 * 1.02);
    assert.equal(batch.withoutTopTier, 3 * 12 - batch.cost);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("compares the full catalog, a shared smoker workshop and finite orders against the same market", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-find-"));
  try {
    writeFileSync(join(dir, "market.csv"), [
      "item,worth,order_price,order_open,order_per_day",
      "paper,,430,500000,2334392", "sugar_cane,60,381,500000,1552534", "pumpkin,72,81,500000,16788971",
      "pumpkin_seeds,24,,,", "kelp,24,47,84749416,", "coal_block,330,925,773094,", "dried_kelp_block,750,,,",
      "iron_ingot,15,1500,10000,16422", "shears,12,200,1000,", "name_tag,600,,,",
      "ominous_bottle,,1100,90000,", "totem_of_undying,750,15400,80000,", "saddle,1500,,,", "redstone,150,,,",
    ].join("\n"));
    writeFileSync(join(dir, "orders.jsonl"), JSON.stringify({ title: "Orders (Page 1)", time: "2026-12-11T16:24:13Z",
      items: [{ slot: 1, id: "minecraft:shears", count: 1, tooltip: ["Shears", "$ 10.2K each", "6/832 Delivered"] }] }));
    const report = JSON.parse(cli(["find", "--market", "market.csv", "--assume", "kelp=47@57600,coal_block=925@720",
      "--capture", "orders.jsonl", "--json"], dir));
    assert.ok(report.layouts.some((l: { id: string }) => l.id === "kelp-smoker-station-compact-80-5h"));
    const layouts = new Map<string, { blocks: number; setupPlacements: number; serviceHours: number; outputHours: number }>(
      report.layouts.map((l: { id: string }) => [l.id, l]));
    assert.ok(!layouts.has("sugar-cane-shuttle-20x3"));
    assert.equal(layouts.get("sugar-cane-shuttle-20x8-tower-11-planted")!.serviceHours, 0.25);
    const packed = layouts.get("sugar-cane-shuttle-20x8-packed-planted")!;
    assert.equal(packed.blocks, 24248);
    assert.equal(packed.setupPlacements, 0);
    assert.equal(packed.serviceHours, 5);
    assert.ok(packed.outputHours > 6);
    assert.equal(layouts.get("raid-farm-2b-shulkers-45r")!.serviceHours, 5);
    // At 15-minute service the tower can sell the whole modelled crop.
    const paper = 7056 * 430;
    assert.equal(report.baseline.combined.profitPerHour, paper);
    assert.equal(report.scenario.combined.optimal, true);
    assert.ok(Math.abs(report.scenario.combined.profitPerHour - (paper + 1359336)) < 1e-6);
    assert.ok(Math.abs(report.scenario.workshopOnly.profitPerHour - 1359336) < 1e-6);
    assert.equal(report.snapshot.batches[0].sold, 342);
    assert.equal(report.snapshot.batches[0].profit, 2441880);
    assert.equal(report.snapshot.batches[0].jobs[0].craft, "craft:shears");
    assert.equal(report.snapshot.batches[0].volume, 100);
    assert.equal(report.snapshot.batches[0].windowProfitPerHourPerVolume, 24418.8);
    const ideas = JSON.parse(cli(["find", "--ideas", "--market", "market.csv", "--assume", "ominous_bottle=1100@34",
      "--sell", "totem_of_undying=18500@120", "--lifetime", "6", "--json"], dir));
    assert.ok(ideas.ideas.some((s: {method: string}) => s.method === "sweep-cart"));
    assert.ok(ideas.layouts.every((s: {basis: string}) => s.basis.startsWith("estimate")));
    assert.equal(ideas.scenario.recommended.modules.length, 1);
    assert.equal(ideas.scenario.recommended.modules[0].processId, "raid:hard/2");
    assert.equal(ideas.scenario.recommended.modules[0].count, 1);
    assert.ok(ideas.scenario.recommended.build.windowProfit > 1e7);
    assert.equal(ideas.baseline.recommended.purchases["minecraft:ominous_bottle"], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("generates both loader probes and simulates a two-input production stop", () => {
  const probes = JSON.parse(cli(["stress", "hub", "--list", "-j"])) as { name: string }[];
  assert.equal(probes.filter(p => p.name.includes("swaps")).length, 2);
  const stock = "name-tag-hub-2.supply:minecraft:paper=60,name-tag-hub-2.supply:minecraft:copper_nugget=40";
  const { byItem } = JSON.parse(cli(["simulate", "name-tag-hub", "--ticks", "5000", "--stock", stock]));
  assert.equal(byItem["minecraft:name_tag"].delivered, 40);
  assert.equal(byItem["minecraft:paper"].buffered, 20);
});

it("excludes remote builds and keeps missing input prices off the profit frontier", () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-workshop-"));
  try {
    const prices = fileURLToPath(new URL("../../../examples/prices/workshop.json", import.meta.url));
    const [row] = JSON.parse(cli(["compare", "box-washer", "compact-moss", "--prices", prices, "-j"], dir));
    assert.equal(row.pareto, false);
    assert.equal(row.profitPerHour, undefined);
    assert.match(row.errors[0], /shulker_box/);
    writeFileSync(join(dir, "plan.json"), JSON.stringify({
      prices, accounts: 1, farms: [{ module: moduleTarget("compact-moss"), origins: { site: [256, 90, 0] } }],
      sites: [{ id: "site", kind: "afk", needsAccount: true, simulationDistance: 3, afk: [0, 90, 0] }],
    }));
    const plan = JSON.parse(cli(["optimize", "plan.json", "-j"], dir));
    assert.match(plan.excluded[0].reason, /outside simulation distance/);
    assert.deepEqual(plan.plan.entries, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("selects only the better conflicting assembly while retaining both at a separate site", () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-placement-"));
  try {
    const prices = fileURLToPath(new URL("../../../examples/prices/workshop.json", import.meta.url));
    const sites = ["near", "far"].map((id, i) => ({ id, kind: "afk", needsAccount: true,
      simulationDistance: 4, afk: [i * 500, 100, 0] }));
    writeFileSync(join(dir, "plan.json"), JSON.stringify({
      prices, accounts: 2, sites, farms: [
        { module: moduleTarget("compact-moss"), origins: { near: [0, 90, 0], far: [500, 90, 0] } },
        { module: moduleTarget("cactus-farm"), origins: { near: [0, 90, 0], far: [532, 90, 0] } },
      ],
    }));
    const { plan, conflicts } = JSON.parse(cli(["optimize", "plan.json", "-j"], dir));
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].site, "near");
    assert.equal(conflicts[0].code, "placement-conflict");
    assert.deepEqual(plan.entries.map((e: { siteId: string; processId: string }) => `${e.siteId}:${e.processId}`).sort(),
      ["far:cactus-farm-16", "far:compact-moss", "near:compact-moss"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("writes a usable viewer without a resource pack and compares the exported file", () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-cli-"));
  try {
    const report = JSON.parse(cli(["all", "cactus-farm", "-j"], dir));
    assert.ok(report.flow && Array.isArray(report.diagnostics));
    const html = readFileSync(join(dir, "out/cactus-farm.html"), "utf8");
    const model = /unpack\("([^"]+)"\)\).arrayBuffer/.exec(html)?.[1];
    assert.ok(model);
    assert.equal(gunzipSync(Buffer.from(model, "base64")).toString("ascii", 0, 4), "glTF");
    const diff = JSON.parse(cli(["diff", "cactus-farm", "out/cactus-farm.litematic", "-j"], dir));
    assert.deepEqual(diff.changes, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
