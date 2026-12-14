import assert from "node:assert/strict";
import { test } from "node:test";
import { generateIndex, generateModule, moduleFileName, reduceStates, type DumpBlock, type DumpState, type MechanicsDump } from "./generate.js";
import {
  MECHANICS_VERSION,
  MECHANICS_VERSIONS,
  blockFacts,
  canStickTo,
  compostChances,
  dampensVibrations,
  fuels,
  gameEventFacts,
  isConductor,
  isSticky,
  itemFacts,
  mechanicsFor,
  occludesVibrations,
  pushReaction,
  timing,
  vibrationFrequency,
} from "./index.js";

// Facts measured in game (docs/experiments/pumpkin-carving.md) that the generated tables must reproduce

test("shearing is vibration frequency 6 and placing a block 13", () => {
  assert.equal(vibrationFrequency("shear"), 6);
  assert.equal(vibrationFrequency("minecraft:shear"), 6);
  assert.equal(vibrationFrequency("block_place"), 13);
  assert.equal(gameEventFacts("shear").vibration, true);
});

test("a calibrated sculk sensor is active for 10 game ticks, then deaf for 10", () => {
  assert.equal(timing.calibratedSculkSensor.activeTicks, 10);
  assert.equal(timing.calibratedSculkSensor.cooldownTicks, 10);
  assert.equal(timing.sculkSensor.activeTicks, 30);
});

test("a piston destroys a carved pumpkin", () => {
  assert.equal(pushReaction("carved_pumpkin"), "destroy");
  assert.equal(pushReaction("minecraft:carved_pumpkin[facing=east]"), "destroy");
});

test("a hopper moves 9,000 items per hour: one item every 8 game ticks", () => {
  assert.equal(timing.hopper.moveCooldownTicks, 8);
  assert.equal((20 * 3600) / timing.hopper.moveCooldownTicks, 9000);
});

test("shears last 238 uses", () => {
  assert.equal(itemFacts("shears").maxDamage, 238);
  assert.equal(itemFacts("minecraft:shears").maxStackSize, 1);
  assert.equal(itemFacts("ender_pearl").maxStackSize, 16);
  assert.equal(itemFacts("stone").maxDamage, 0);
});

// Other well-known values, as a check that the dump asks the right questions

test("furnace fuels preserve fractional smelts and return the lava bucket's container", () => {
  const byItem = new Map(fuels.map((f) => [f.item, f]));
  assert.equal(byItem.size, fuels.length);
  assert.equal(byItem.get("minecraft:coal")?.smelts, 8);
  assert.equal(byItem.get("minecraft:bamboo")?.smelts, 0.25);
  assert.equal(byItem.get("minecraft:dried_kelp_block")?.smelts, 4001 / 200);
  assert.equal(byItem.get("minecraft:white_carpet")?.smelts, 67 / 200);
  assert.deepEqual(byItem.get("minecraft:lava_bucket"), { item: "minecraft:lava_bucket", smelts: 100, remainder: "minecraft:bucket" });
  assert.equal(byItem.get("minecraft:coal")?.remainder, undefined);
  assert.ok(!byItem.has("minecraft:stone"));
  for (const { item, smelts, remainder } of fuels) {
    assert.equal(itemFacts(item).id, item);
    if (remainder !== undefined) assert.equal(itemFacts(remainder).id, remainder);
    assert.ok(Number.isFinite(smelts) && smelts > 0, item);
  }
});

test("compost chances cover all five probabilities after the guaranteed first layer", () => {
  assert.equal(compostChances["minecraft:kelp"], 0.3);
  assert.equal(compostChances["minecraft:cactus"], 0.5);
  assert.equal(compostChances["minecraft:moss_block"], 0.65);
  assert.equal(compostChances["minecraft:bread"], 0.85);
  assert.equal(compostChances["minecraft:cake"], 1);
  assert.equal(compostChances["minecraft:stone"], undefined);
  for (const [item, chance] of Object.entries(compostChances)) {
    assert.equal(itemFacts(item).id, item);
    assert.ok(chance > 0 && chance <= 1, item);
  }
});

test("push reactions: block entities and obsidian block, glazed terracotta is push only", () => {
  assert.equal(pushReaction("stone"), "normal");
  assert.equal(pushReaction("obsidian"), "block");
  assert.equal(pushReaction("chest"), "block");
  assert.equal(pushReaction("hopper"), "block");
  assert.equal(pushReaction("white_glazed_terracotta"), "push_only");
  assert.equal(pushReaction("piston"), "normal");
  assert.equal(pushReaction("piston[extended=true]"), "block");
  assert.equal(pushReaction("sticky_piston", { extended: true }), "block");
});

test("conductors and vibration blockers", () => {
  assert.equal(isConductor("stone"), true);
  assert.equal(isConductor("glass"), false);
  assert.equal(isConductor("oak_slab"), false);
  assert.equal(isConductor("oak_slab[type=double]"), true);
  assert.equal(occludesVibrations("white_wool"), true);
  assert.equal(occludesVibrations("stone"), false);
  assert.equal(dampensVibrations("white_carpet"), true);
});

test("block records carry physics and per-state facts", () => {
  const honey = blockFacts("honey_block");
  assert.equal(honey.id, "minecraft:honey_block");
  assert.equal(honey.speedFactor, 0.4);
  assert.equal(honey.jumpFactor, 0.5);
  assert.equal(blockFacts("ice").friction, 0.98);
  assert.equal(blockFacts("bedrock").destroyTime, -1);
  const piston = blockFacts("piston", { extended: "true" });
  assert.equal(piston.fullCube, false);
  assert.deepEqual(piston.byState?.map((d) => d.field), ["pushReaction", "fullCube"]);
  assert.equal(blockFacts("comparator").signalSource, true);
  assert.equal(blockFacts("composter").analogOutput, true);
  assert.equal(blockFacts("short_grass").replaceable, true);
});

test("timing constants", () => {
  assert.equal(timing.observer.pulseTicks, 2);
  assert.equal(timing.piston.extendTicks, 2);
  assert.equal(timing.dispenser.triggerDelayTicks, 4);
  assert.deepEqual(timing.repeater.delayTicksBySetting, [2, 4, 6, 8]);
  assert.equal(timing.water.flowTicks, 5);
  assert.equal(timing.buttons.pressedTicks["minecraft:stone_button"], 20);
});

test("piston push limit and sticky blocks", () => {
  assert.equal(timing.piston.pushLimit, 12);
  assert.equal(isSticky("slime_block"), true);
  assert.equal(isSticky("honey_block"), true);
  assert.equal(isSticky("stone"), false);
  // A sticky block holds every block next to it, except the other kind of sticky block
  assert.equal(canStickTo("slime_block", "stone"), true);
  assert.equal(canStickTo("stone", "honey_block"), true);
  assert.equal(canStickTo("slime_block", "slime_block"), true);
  assert.equal(canStickTo("slime_block", "honey_block"), false);
  assert.equal(canStickTo("honey_block", "slime_block"), false);
  assert.equal(canStickTo("stone", "dirt"), false);
});

test("unknown ids, properties and versions fail loudly", () => {
  assert.throws(() => vibrationFrequency("shearing"), /Unknown game event minecraft:shearing/);
  assert.throws(() => pushReaction("stoen"), /Unknown block minecraft:stoen/);
  assert.throws(() => pushReaction("piston[extnded=true]"), /no property "extnded".*extended, facing/);
  assert.throws(() => pushReaction("piston[extended=maybe]"), /no state with extended=maybe/);
  assert.throws(() => itemFacts("shear"), /Unknown item minecraft:shear/);
  assert.throws(() => mechanicsFor("1.0"), /No mechanics tables for Minecraft 1.0/);
});

test("versions: the top-level functions answer for the newest", () => {
  assert.equal(MECHANICS_VERSION, "26.3");
  assert.ok(MECHANICS_VERSIONS.includes("26.3"));
  const m = mechanicsFor("26.3");
  assert.equal(m.dataVersion, 5023);
  assert.equal(m.fuels.length, 347);
  assert.equal(Object.keys(m.compostChances).length, 122);
  assert.equal(m.fuels, fuels);
  assert.equal(m.compostChances, compostChances);
  assert.equal(m.vibrationFrequency("shear"), 6);
  assert.ok(m.blockIds().length > 1000);
});

// The generator

const facts = {
  pushReaction: "normal",
  conductor: false,
  signalSource: false,
  analogOutput: false,
  replaceable: false,
  blockEntity: false,
  fullCube: false,
  randomTicks: false,
  destroyTime: 2,
} as const;

function slab(): DumpBlock {
  const states: DumpState[] = [];
  for (const type of ["top", "bottom", "double"]) {
    for (const waterlogged of ["true", "false"]) {
      const full = type === "double";
      states.push({ values: [type, waterlogged], ...facts, conductor: full, fullCube: full });
    }
  }
  return {
    id: "test:slab",
    explosionResistance: 3,
    friction: 0.6,
    speedFactor: 1,
    jumpFactor: 1,
    occludesVibrations: false,
    dampensVibrations: false,
    sticky: false,
    notStickingTo: [],
    properties: [
      { name: "type", values: ["top", "bottom", "double"] },
      { name: "waterlogged", values: ["true", "false"] },
    ],
    defaultState: 3,
    states,
  };
}

test("reduceStates keeps only the properties that decide a fact", () => {
  const deps = reduceStates(slab());
  assert.deepEqual(deps, [
    { field: "conductor", properties: ["type"], values: { "type=top": false, "type=bottom": false, "type=double": true } },
    { field: "fullCube", properties: ["type"], values: { "type=top": false, "type=bottom": false, "type=double": true } },
  ]);
});

test("reduceStates finds facts that depend on two properties together", () => {
  const b = slab();
  // conductor only when type=double and waterlogged=false: both properties matter
  const states = b.states.map((s) => ({ ...s, conductor: s.values[0] === "double" && s.values[1] === "false" }));
  const dep = reduceStates({ ...b, states }).find((d) => d.field === "conductor");
  assert.deepEqual(dep?.properties, ["type", "waterlogged"]);
  assert.equal(dep?.values["type=double,waterlogged=false"], true);
  assert.equal(dep?.values["type=double,waterlogged=true"], false);
});

test("generateModule writes the default state, nested timing with sources, and sorted ids", () => {
  const dump: MechanicsDump = {
    version: "9.9",
    dataVersion: 1,
    blocks: [slab()],
    items: [{ id: "test:b", maxStackSize: 1, maxDamage: 5 }, { id: "test:a", maxStackSize: 64, maxDamage: 0 }],
    fuels: [{ item: "test:b", smelts: 1.5, remainder: "test:a" }],
    compostChances: { "test:a": 0.65 },
    gameEvents: [{ id: "test:e", frequency: 3, notificationRadius: 16, vibration: true, ignoredWhenSneaking: false }],
    timing: [
      { path: "hopper.moveCooldownTicks", value: 8, source: "HopperBlockEntity.MOVE_ITEM_SPEED" },
      { path: "hopper.slots", value: 5, source: "HopperBlockEntity.HOPPER_CONTAINER_SIZE" },
    ],
  };
  const src = generateModule(dump);
  assert.match(src, /"test:slab": \{"pushReaction":"normal",.*"defaultState":\{"type":"bottom","waterlogged":"false"\},"byState":\[/);
  assert.ok(src.indexOf('"test:a"') < src.indexOf('"test:b"'));
  assert.match(src, /fuels: \[\s+\{"item":"test:b","smelts":1\.5,"remainder":"test:a"\}/);
  assert.match(src, /compostChances: \{\s+"test:a": 0\.65,/);
  assert.match(src, /hopper: \{\n {6}\/\*\* HopperBlockEntity.MOVE_ITEM_SPEED \*\/\n {6}moveCooldownTicks: 8,/);
  assert.throws(() => generateModule({ ...dump, timing: [...dump.timing, { path: "hopper.slots.x", value: 1, source: "" }] }), /runs through a value/);
});

test("generateIndex imports every data module, oldest version first", () => {
  assert.equal(moduleFileName("26.3"), "v26_3.ts");
  const src = generateIndex(["v26_10.ts", "v26_3.ts"]);
  assert.match(src, /import \{ DATA as V26_3 \} from "\.\/v26_3\.js";/);
  assert.match(src, /\[V26_3, V26_10\]/);
});
