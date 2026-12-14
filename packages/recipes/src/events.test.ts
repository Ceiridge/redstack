import assert from "node:assert/strict";
import { it } from "node:test";
import { fallDamage, raidPrinciple } from "@redstack/mechanics";
import { hardRaidSources, loadGameData, planting, populationLoot, principles, renewableSources, spawnerSource } from "./index.js";

it("finds the high strip and a safe mean repeat period without a build", () => {
  const plan = raidPrinciple();
  assert.deepEqual(plan.strip.cells, [[-2, -3], [-2, -2], [-2, -1], [-2, 0]]);
  assert.ok(plan.strip.miss < 1e-5);
  assert.ok(fallDamage(plan.fall) >= 100);
  assert.equal(plan.period, 4352);
  assert.ok(plan.period > plan.cycle.minPeriod);
});

it("finds a periodic water cover at the four-roots-per-water bound and reserves full collection lanes", () => {
  const { rows, plants } = planting("water", 5, 5);
  assert.equal(plants, 20);
  for (let z = 0; z < 5; z++) for (let x = 0; x < 5; x++) {
    if (rows[z]![x] === "#") assert.ok([rows[z]![(x + 1) % 5], rows[z]![(x + 4) % 5],
      rows[(z + 1) % 5]![x], rows[(z + 4) % 5]![x]].includes("."));
  }
  assert.equal(planting("clear", 4, 4).plants, 8);
  assert.equal(planting("two-wide", 7, 1).plants, 2);
  assert.throws(() => planting("clear", 1, 2), /No clear/);
});

it("joins Hard waves and spawner cycles to vanilla environmental loot with no player drops", {
  skip: !process.env.REDSTACK_GAME_JAR && "Set REDSTACK_GAME_JAR to the 26.3 game JAR.",
}, () => {
  const game = loadGameData(process.env.REDSTACK_GAME_JAR!);
  const wash = game.conversions.find(c => c.kind === "washing")!;
  assert.equal(wash.automatic, false);
  assert.equal(wash.inputs[0]!.options.length, 16);
  assert.ok(!wash.inputs[0]!.options.includes("minecraft:shulker_box"));
  assert.deepEqual(wash.outputs, { "minecraft:shulker_box": 1 });
  const wet = game.conversions.find(c => c.id === "mechanic:wet_dirt")!;
  assert.deepEqual(wet.inputs[0]!.options, ["minecraft:dirt", "minecraft:coarse_dirt", "minecraft:rooted_dirt"]);
  assert.equal(wet.outputs["minecraft:glass_bottle"], 1);
  assert.equal(wet.automatic, false);
  assert.equal(game.conversions.find(c => c.id === "mechanic:scrape/oxidized_copper")!.outputs["minecraft:weathered_copper"], 1);
  const [one, two] = hardRaidSources(game);
  const n = 72000 / 4352;
  assert.equal(two!.inputsPerHour["minecraft:ominous_bottle"], 2 * n);
  assert.equal(two!.outputsPerHour["minecraft:totem_of_undying"], 8 * n);
  assert.equal(two!.outputsPerHour["minecraft:saddle"], 6.5 * n);
  assert.ok(Math.abs(two!.outputsPerHour["minecraft:redstone"]! - 45 * n) < 1e-6);
  assert.ok(Math.abs(one!.outputsPerHour["minecraft:totem_of_undying"]! - 7.4 * n) < 1e-6);
  assert.equal(two!.outputsPerHour["minecraft:emerald"], undefined);
  assert.equal(populationLoot(game, { skeleton: 30, creeper: 80 }).outputs["minecraft:bone"], 30);
  assert.equal(spawnerSource(game, "skeleton").outputsPerHour["minecraft:bone"], 4 * 72000 / 500.5);
  assert.equal(renewableSources(game).find(s => s.id === "event:lava_bucket")!.inputsPerHour["minecraft:bucket"], 72000 * 3 / 4096 * 15 / 256);
  const designs = principles(game);
  assert.equal(new Set(designs.map(d => d.source.id)).size, designs.length);
  for (const d of designs) assert.ok(d.size.volume >= d.size.blocks + 2 * d.units, `No growth space: ${d.source.id}`);
  assert.ok(designs.some(d => d.method === "shuttle-stream" && d.units === 140));
  assert.ok(!designs.some(d => d.source.harvestBlock === "wheat"));
});
