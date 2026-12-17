import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { type FarmSource, farmSources, gameDataFromFiles, loadGameData, miningConversions } from "./index.js";
import { fortuneStations } from "@redstack/mechanics";

const randomTicks = 52.734375; // Expected selections per block per hour, Java defaults.
const loot = "data/minecraft/loot_table/";
const item = (name: string) => ({ type: "minecraft:item", name: `minecraft:${name}` });
const pool = (entry: unknown) => ({ rolls: 1, entries: [entry] });
const block = (...pools: unknown[]) => JSON.stringify({ type: "minecraft:block", pools });
const fixture = (files: Record<string, string>) => gameDataFromFiles("26.3",
  new Map(Object.entries(files).map(([id, text]) => [`${loot}${id}.json`, text])));

function find(rows: FarmSource[], id: string) {
  const row = rows.find(r => r.id === `source:${id}`);
  assert.ok(row, `Missing ${id}`);
  return row;
}

function close(actual: number | undefined, expected: number) {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

test("mature crop loot selects one branch, keeps unenchanted binomial rolls and reserves the next seed", () => {
  const mature = { type: "minecraft:match_block", blocks: "minecraft:wheat", state: { age: "7" } };
  const seeds = item("wheat_seeds");
  const game = fixture({
    "blocks/wheat": block(
      pool({ type: "minecraft:alternatives", children: [{ ...item("wheat"), condition: mature }, seeds] }),
      { condition: mature, ...pool({ ...seeds, modifier: {
        type: "minecraft:apply_bonus", enchantment: "minecraft:fortune",
        formula: "minecraft:binomial_with_bonus_count", parameters: { extra: 2, probability: 0.25 },
      } }) },
    ),
  });
  const rows = farmSources(game);
  const natural = find(rows, "wheat");
  assert.deepEqual(natural.inputsPerHour, {});
  assert.deepEqual(natural.outputsPerHour, { "minecraft:wheat": randomTicks / 21, "minecraft:wheat_seeds": randomTicks / 42 });
  assert.equal(natural.basis, "game-mechanic");
  const fast = find(rows, "wheat/bonemeal");
  assert.equal(fast.basis, "estimate");
  assert.equal(fast.inputsPerHour["minecraft:bone_meal"], 3600);
  // Of the 64 possible first three feeds, 40 finish after two, 23 after three and one needs four.
  close(fast.outputsPerHour["minecraft:wheat"], 3600 * 64 / (40 * 2 + 23 * 3 + 4));
});

test("a missing seed drop becomes a purchase, and a missing table never implies a self-drop", () => {
  const game = fixture({
    "blocks/wheat": block(pool(item("wheat"))),
    "blocks/cactus": block(pool(item("cactus"))),
    "blocks/unrelated": "not a supported table",
    "blocks/torchflower_crop": block(pool(item("torchflower_seeds"))),
  });
  const rows = farmSources(game);
  assert.deepEqual(find(rows, "wheat").inputsPerHour, { "minecraft:wheat_seeds": randomTicks / 21 });
  assert.deepEqual(find(rows, "cactus").outputsPerHour, { "minecraft:cactus": randomTicks / 16 });
  assert.deepEqual(rows.map(s => s.id).sort(), ["source:cactus", "source:wheat", "source:wheat/bonemeal"]);
  assert.deepEqual(farmSources(fixture({})), []);
  assert.throws(() => farmSources({ ...game, version: "26.4" }), /Review growth rules/);
});

test("unknown conditions, weighted pools and nonlinear counts fail with the table id", () => {
  for (const bad of [
    { ...pool(item("kelp")), condition: { type: "minecraft:location_check" } },
    { ...pool(item("kelp")), conditions: [] },
    { rolls: 1, entries: [item("kelp"), item("stick")] },
    pool({ ...item("kelp"), modifier: { type: "minecraft:unknown" } }),
    pool({ ...item("kelp"), modifier: [
      { type: "minecraft:set_count", count: { type: "minecraft:uniform", min: 1, max: 5 } },
      { type: "minecraft:limit_count", limit: { max: 3 } },
    ] }),
  ]) {
    assert.throws(() => farmSources(fixture({ "blocks/kelp": block(bad) })), /minecraft:blocks\/kelp.*Unsupported/);
  }
});

test("berry picking uses the interaction loot and starts from age one", () => {
  const game = fixture({
    "blocks/sweet_berry_bush": block(pool(item("stick"))),
    "harvest/sweet_berry_bush": JSON.stringify({ type: "minecraft:block_interact", pools: [
      pool(item("sweet_berries")), pool({ ...item("sweet_berries"),
        condition: { type: "minecraft:match_block", blocks: "minecraft:sweet_berry_bush", state: { age: "3" } } }),
    ] }),
  });
  const rows = farmSources(game);
  for (const age of [2, 3]) {
    const row = find(rows, `sweet_berries_age_${age}`);
    assert.deepEqual(row.outputsPerHour, { "minecraft:sweet_berries": randomTicks / 5 });
    assert.deepEqual(row.inputsPerHour, {});
    assert.match(row.evidence, /harvest\/sweet_berry_bush/);
  }
});

const server = process.env.REDSTACK_SERVER_DIR ?? resolve(import.meta.dirname, "../../../../redstack-server");
const jar = process.env.REDSTACK_GAME_JAR ?? resolve(server, "server/versions/26.3/server-26.3.jar");

test("Fortune selects non-Silk drops and scales the count before the ore bonus", () => {
  const tables = new Map([["minecraft:blocks/diamond_ore", block(pool({
    type: "minecraft:alternatives", children: [
      { ...item("diamond_ore"), condition: "minecraft:tool/can_silk_touch" },
      { ...item("diamond"), modifier: { type: "minecraft:apply_bonus", enchantment: "minecraft:fortune", formula: "minecraft:ore_drops" } },
    ],
  }))]]);
  for (const [level, mean] of [1, 4 / 3, 7 / 4, 2.2].entries()) {
    const [mine] = miningConversions(tables, level);
    close(mine?.outputs["minecraft:diamond"], mean);
    assert.equal(mine?.player?.enchantments?.fortune, level);
  }
  assert.throws(() => miningConversions(tables, 4));
});

test("Java 26.3: one player consumes placed ore and earns drops and XP", t => {
  if (!process.env.REDSTACK_GAME_JAR && !existsSync(jar)) return t.skip("Set REDSTACK_GAME_JAR to server-26.3.jar.");
  const game = loadGameData(jar);
  const mines = game.conversions.filter(c => c.kind === "mining");
  assert.equal(mines.length, 18);
  const mine = (ore: string) => mines.find(c => c.inputs[0]?.options.includes(ore))!;
  for (const s of Object.values(fortuneStations)) {
    const c = mine(s.ore);
    assert.deepEqual(c.inputs, [{ options: [s.ore], count: 1 }]);
    assert.deepEqual(c.outputs, { [s.item]: s.mean });
    assert.equal(c.automatic, false);
    assert.equal(c.player?.wear, 0.25);
    assert.equal(c.player?.ticks, s.ticks);
  }
  assert.deepEqual(mine(fortuneStations.diamond.ore).player?.xp, [3, 7]);
  assert.deepEqual(mine(fortuneStations.redstone.ore).player?.xp, [1, 5]);
  assert.deepEqual(mine("minecraft:copper_ore").player?.xp, [0, 0]);
  close(mine("minecraft:copper_ore").outputs["minecraft:raw_copper"], 7.7);
  close(mine("minecraft:lapis_ore").outputs["minecraft:lapis_lazuli"], 14.3);
  close(mine("minecraft:nether_gold_ore").outputs["minecraft:gold_nugget"], 8.8);
  close(miningConversions(game.lootTables, 0).find(c => c.id.endsWith("/redstone_ore"))?.outputs["minecraft:redstone"], 4.5);
});

test("Java 26.3 jar: net harvest, feed demand, multiple drops and per-unit growth", t => {
  if (!process.env.REDSTACK_GAME_JAR && !existsSync(jar)) return t.skip("Set REDSTACK_GAME_JAR to server-26.3.jar.");
  const rows = farmSources(loadGameData(jar));
  assert.equal(rows.length, 41);
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.equal(new Set(rows.flatMap(r => Object.keys(r.outputsPerHour))).size, 28);
  for (const row of rows) {
    assert.ok(row.unit && row.requirements.length && Object.keys(row.outputsPerHour).length);
    assert.match(row.evidence, /Java 26\.3: .*Loot: minecraft:/);
    for (const rates of [row.inputsPerHour, row.outputsPerHour]) {
      for (const [id, rate] of Object.entries(rates)) {
        assert.match(id, /^minecraft:/);
        assert.ok(Number.isFinite(rate) && rate > 0);
        assert.ok(!(id in row.inputsPerHour && id in row.outputsPerHour));
      }
    }
    if (row.id.endsWith("/bonemeal")) {
      assert.equal(row.basis, "estimate");
      assert.equal(row.inputsPerHour["minecraft:bone_meal"], 3600);
    } else assert.equal(row.basis, "game-mechanic");
  }
  const output = (id: string, key = id) => find(rows, id).outputsPerHour[`minecraft:${key}`];
  close(output("wheat", "wheat_seeds"), randomTicks / 21 * 3 * 0.5714286);
  close(output("potatoes", "potato"), randomTicks / 21 * (1 + 3 * 0.5714286));
  close(output("potatoes", "poisonous_potato"), randomTicks / 21 * 0.02);
  close(output("beetroots", "beetroot"), randomTicks / 13.5);
  close(output("beetroots/bonemeal", "beetroot"), 900);
  close(output("nether_wart"), randomTicks / 30 * 2);
  close(output("cocoa", "cocoa_beans"), randomTicks / 10 * 2);
  // Only the center and corners stay tilled after repeated harvests.
  close(output("pumpkin"), randomTicks / 4);
  close(output("melon", "melon_slice"), randomTicks / 4 * 5);
  assert.equal(rows.filter(r => r.playerActionsPerHour === 0).length, 19);
  close(find(rows, "clay").playerActionsPerHour!, 2 * randomTicks * 0.17578125);
  close(find(rows, "wheat").playerActionsPerHour!, randomTicks / 21);
  close(output("bamboo"), randomTicks / 3);
  close(output("bamboo/bonemeal", "bamboo"), 5400);
  close(output("kelp"), randomTicks * 0.14);
  close(output("sugar_cane"), randomTicks / 16);
  close(output("cactus_and_flower", "cactus_flower"), randomTicks / 160);
  close(output("twisting_vines/bonemeal", "twisting_vines"), 3600 * (1 + 0.826) * 0.33);
  close(output("sweet_berries_age_3", "sweet_berries"), randomTicks / 10 * 2.5);
  close(output("cave_vines", "glow_berries"), randomTicks * 0.1 * 0.11);
  close(output("sea_pickle/bonemeal", "sea_pickle"), 10800);
  close(output("amethyst_cluster", "amethyst_shard"), randomTicks / 120 * 2);
  close(output("clay", "clay_ball"), 4 * randomTicks * 0.17578125);
  assert.deepEqual(find(rows, "pitcher_crop/bonemeal").inputsPerHour, { "minecraft:pitcher_pod": 900, "minecraft:bone_meal": 3600 });
  assert.deepEqual(find(rows, "pitcher_crop/bonemeal").outputsPerHour, { "minecraft:pitcher_plant": 900 });
  assert.deepEqual(find(rows, "mangrove_propagule").inputsPerHour, { "minecraft:bone_meal": randomTicks / 4 });
  for (const id of ["cactus", "sugar_cane", "nether_wart", "pumpkin", "melon"]) {
    assert.ok(!rows.some(row => row.id === `source:${id}/bonemeal`));
  }
});
