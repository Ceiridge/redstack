import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { entityLoot } from "./entity-loot.js";
import { zipTexts } from "./zip.js";

const prefix = "data/minecraft/loot_table/entities/";
const item = { type: "minecraft:item", name: "minecraft:bone" };
const uniform = (min: number, max: number) => ({ type: "minecraft:uniform", min, max });

function table(...pools: unknown[]) {
  return new Map([[`${prefix}skeleton.json`, JSON.stringify({ type: "minecraft:entity", pools })]]);
}

test("rolls, pool chance and empty weights keep their denominators across repeated items", () => {
  const files = table({
    rolls: uniform(1, 3), condition: { type: "minecraft:random_chance", chance: 0.5 },
    entries: [
      { ...item, weight: 3, modifier: { type: "minecraft:set_count", count: uniform(-1, 1) } },
      item,
      { type: "minecraft:empty", weight: 4 },
    ],
  }, { rolls: 1, entries: [item] });
  // One effective roll: (3 * (0 + 0 + 1) / 3 + 1) / 8. The second pool always adds one.
  const { drops, skipped } = entityLoot(files);
  assert.deepEqual(drops[0]?.outputs, { "minecraft:bone": 1.25 });
  assert.deepEqual(skipped, {});
});

test("player gates exclude rare loot by default and use the unenchanted chance on request", () => {
  const files = table({
    rolls: 1,
    condition: { type: "minecraft:all_of", terms: [
      { type: "minecraft:killed_by_player" },
      { type: "minecraft:random_chance_with_enchanted_bonus", enchantment: "minecraft:looting",
        enchanted_chance: 0.1, unenchanted_chance: 0.025 },
    ] },
    entries: [item, { type: "minecraft:item", name: "minecraft:arrow" }],
  });
  assert.deepEqual(entityLoot(files).drops, []);
  const [player] = entityLoot(files, "player").drops;
  assert.deepEqual(player?.outputs, { "minecraft:bone": 0.0125, "minecraft:arrow": 0.0125 });
  assert.match(player!.requirements.join(" "), /player kill/);
});

test("unknown eligibility, components and count rules discard the whole affected pool only", () => {
  const pool = (other: unknown) => ({ rolls: 1, entries: [item, other] });
  const files = table(
    { rolls: 1, entries: [item] },
    pool({ ...item, condition: { type: "minecraft:inverted", term: { type: "unknown" } } }),
    pool({ ...item, condition: { type: "minecraft:random_chance", chance: 0.5 } }),
    pool({ ...item, components: { "minecraft:custom_name": "rare" } }),
    pool({ ...item, modifier: { type: "minecraft:set_potion", id: "minecraft:poison" } }),
    pool({ ...item, modifier: { type: "minecraft:furnace_smelt" } }),
    pool({ ...item, modifier: { type: "minecraft:set_count", count: uniform(4, 1) } }),
    pool({ ...item, weight: -1 }),
    { ...pool(item), functions: [] },
    { ...pool(item), condition: { type: "minecraft:random_chance", chance: 2 } },
  );
  const { drops, skipped } = entityLoot(files);
  assert.deepEqual(drops[0]?.outputs, { "minecraft:bone": 1 });
  assert.deepEqual(skipped, {
    condition: 1, "random-entry-condition": 1, entry: 1, modifier: 2,
    "number-provider": 1, weight: 1, pool: 1, probability: 1,
  });
});

test("only direct vanilla entity tables supply entity IDs", () => {
  const files = table({ rolls: 1, entries: [item] });
  const text = files.get(`${prefix}skeleton.json`)!;
  files.set(`${prefix}sheep/white.json`, text);
  files.set("data/minecraft/loot_table/blocks/stone.json", text);
  files.set(`${prefix}bad.json`, "{");
  files.set(`${prefix}empty.json`, '{"type":"minecraft:entity"}');
  files.set(`${prefix}other.json`, text.replace("minecraft:entity", "minecraft:block"));
  files.set(`${prefix}modified.json`, JSON.stringify({ ...JSON.parse(text), modifier: { type: "unknown" } }));
  const { drops, skipped } = entityLoot(files);
  assert.deepEqual(drops.map(d => d.id), ["minecraft:skeleton"]);
  assert.deepEqual(skipped, { subtable: 1, "invalid-json": 1, table: 2 });
});

const server = process.env.REDSTACK_SERVER_DIR ?? resolve(import.meta.dirname, "../../../../redstack-server");
const jar = process.env.REDSTACK_GAME_JAR ?? resolve(server, "server/versions/26.3/server-26.3.jar");

test("vanilla 26.3 server JAR: per-kill expectations and supported populations", t => {
  if (!process.env.REDSTACK_GAME_JAR && !existsSync(jar)) return t.skip("Set REDSTACK_GAME_JAR to server-26.3.jar.");
  const files = zipTexts(readFileSync(jar), [prefix, "version.json"]);
  assert.equal(JSON.parse(files.get("version.json")!).id, "26.3");
  assert.equal([...files.keys()].filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes("/")).length, 93);
  const { drops, skipped } = entityLoot(files);
  const mobs = new Map(drops.map(d => [d.id, d]));
  assert.equal(mobs.size, 56);
  assert.deepEqual(skipped, { pool: 1, condition: 5, entry: 1, subtable: 16 });
  assert.deepEqual(mobs.get("minecraft:creeper")?.outputs, { "minecraft:gunpowder": 1 });
  assert.deepEqual(mobs.get("minecraft:iron_golem")?.outputs, { "minecraft:iron_ingot": 4, "minecraft:poppy": 1 });
  assert.deepEqual(mobs.get("minecraft:slime")?.outputs, { "minecraft:slime_ball": 1 });
  assert.match(mobs.get("minecraft:slime")!.requirements.join(" "), /size = 1/);
  assert.deepEqual(mobs.get("minecraft:magma_cube")?.outputs, { "minecraft:magma_cream": 0.25 });
  assert.match(mobs.get("minecraft:magma_cube")!.requirements.join(" "), /size >= 2/);
  assert.deepEqual(mobs.get("minecraft:guardian")?.outputs, {
    "minecraft:prismarine_shard": 1, "minecraft:cod": 0.4, "minecraft:prismarine_crystals": 0.4,
  });
  assert.deepEqual(mobs.get("minecraft:wither_skeleton")?.outputs, { "minecraft:coal": 1 / 3, "minecraft:bone": 1 });
  assert.deepEqual(mobs.get("minecraft:shulker")?.outputs, { "minecraft:shulker_shell": 0.5 });
  assert.deepEqual(mobs.get("minecraft:zombified_piglin")?.outputs, { "minecraft:gold_nugget": 0.5, "minecraft:rotten_flesh": 0.5 });
  assert.equal(mobs.get("minecraft:witch")?.outputs["minecraft:redstone"], 6);
  assert.equal(mobs.get("minecraft:witch")?.outputs["minecraft:stick"], 4 / 7);
  assert.ok(!mobs.has("minecraft:blaze"));
  const player = entityLoot(files, "player");
  assert.equal(player.drops.length, 62);
  assert.deepEqual(player.drops.find(d => d.id === "minecraft:blaze")?.outputs, { "minecraft:blaze_rod": 0.5 });
  assert.deepEqual(player.drops.find(d => d.id === "minecraft:bogged")?.outputs, { "minecraft:arrow": 1, "minecraft:bone": 1 });
});
