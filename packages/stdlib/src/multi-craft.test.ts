import assert from "node:assert/strict";
import { it } from "node:test";
import { DIR_VECTORS, type Dir, type Vec3, add, extentReport, interfaces, key, operatorSpot, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { mechanicsFor } from "@redstack/mechanics";
import { registry } from "@redstack/nucleation";
import { PatternCrafter, type Recipe, multiCraftLine } from "./index.js";

const tags: Recipe = {
  pattern: [".N.", "P..", "..."], key: { N: "minecraft:iron_nugget", P: "minecraft:paper" }, result: "minecraft:name_tag",
};

it("folds a single grid around three accessible double chests and isolates the hold circuit", () => {
  const apples: Recipe = {
    pattern: ["GGG", "GAG", "GGG"], key: { G: "minecraft:gold_ingot", A: "minecraft:apple" }, result: "minecraft:golden_apple",
  };
  const boxes: Recipe = {
    pattern: ["S..", "C..", "S.."], key: { S: "minecraft:shulker_shell", C: "minecraft:chest" }, result: "minecraft:shulker_box",
  };
  for (const [recipe, rate, capacity] of [[apples, 1000, 3456], [tags, 4500, 3456], [boxes, 3600, 54]] as const) {
    const a = multiCraftLine("fold", recipe, { folded: true }).resolve();
    assert.ok(a.blocks.size <= 80 && extentReport(a).volume <= 378);
    assert.deepEqual(runChecks(a, { registry, mechanics: mechanicsFor(a.env.minecraft) }).filter(d => d.severity !== "info"), []);
    const flow = analyzeFlow(a);
    assert.equal(flow.storedPerHour[recipe.result], rate);
    assert.equal(flow.sinks[0]!.capacityItems, capacity);
    const parts = interfaces(a);
    const bins = parts.flatMap(p => p.endpoints).filter(e => e.spec.role === "supply" || e.spec.role === "delivery");
    assert.equal(bins.length, 3);
    const entry = parts.find(p => p.id === a.name)!.groups.lowerEntry![0]!;
    assert.deepEqual(operatorSpot(a, { entry, targets: bins.map(e => e.cells[1]!) }), entry);
    for (const x of [-1, 1]) assert.ok(!a.blocks.has(`${x},0,-4`), "no feedback block above the detector torch");
    assert.equal(a.blocks.get("-1,1,-6")!.block.props.facing, "west", "read the alarm from the rear");
  }
  assert.throws(() => multiCraftLine("fold", tags, { folded: true, lanes: 2 }), /one lane/);
});

it("throttles one-to-nine unpacking to the output hoppers and counts every chest", () => {
  const nuggets: Recipe = {
    pattern: ["I..", "...", "..."], key: { I: "minecraft:iron_ingot" }, result: "minecraft:iron_nugget", count: 9,
  };
  for (const lanes of [1, 2, 4]) {
    const a = multiCraftLine("unpack", nuggets, { lanes }).resolve();
    assert.deepEqual(runChecks(a, { registry, mechanics: mechanicsFor(a.env.minecraft) }).filter(d => d.severity === "error"), []);
    const flow = analyzeFlow(a);
    assert.equal(flow.convertedPerHour["minecraft:iron_ingot"], 900 * lanes);
    assert.equal(flow.storedPerHour["minecraft:iron_nugget"], 8_100 * lanes);
    assert.deepEqual(flow.sinks.map(s => s.inflowPerHour), Array(lanes).fill(8_100));
    for (const { spec, cells } of interfaces(a).flatMap(p => p.endpoints)) {
      if (spec.role !== "supply" && spec.role !== "delivery" && spec.role !== "control") continue;
      const entry: Vec3 = spec.role === "delivery" ? [-2, -5, -2] : [-2, 1, -2];
      operatorSpot(a, { entry, targets: [cells.at(-1)!] });
    }
  }
});

it("routes every labelled bin to the seeded grid and guards each output on the shared switch", () => {
  const a = multiCraftLine("tags", tags, { lanes: 2 }).resolve();
  const at = (p: Vec3) => a.blocks.get(key(p))!.block;
  const next = (p: Vec3) => {
    const b = at(p);
    assert.equal(b.id, "minecraft:hopper");
    return add(p, DIR_VECTORS[b.props.facing as Dir]);
  };
  const parts = interfaces(a);
  const endpoints = parts.flatMap(p => p.endpoints);
  const switches = endpoints.filter(e => e.spec.role === "control");
  assert.equal(switches.length, 1);
  assert.equal(at(switches[0]!.cells[0]!).props.powered, true);
  assert.equal(parts.find(p => p.id === a.name)!.full, "hold");
  assert.equal(parts.find(p => p.type === "CrafterRow")!.full, "hold");
  const feeds = new Map<string, string[]>();
  for (const { spec, cells } of endpoints) {
    if (spec.role !== "supply") continue;
    assert.equal(cells.length * spec.slots, 54);
    const grid = next(next(add(cells[0]!, DIR_VECTORS.down)));
    assert.equal(at(grid).id, "minecraft:crafter");
    assert.deepEqual(at(grid).items, [
      { id: tags.key.N, count: 1, slot: 1 }, { id: tags.key.P, count: 1, slot: 3 },
    ]);
    assert.equal(at(grid).data?.disabled_slots, "[I;0,2,4,5,6,7,8]");
    feeds.set(key(grid), [...feeds.get(key(grid)) ?? [], spec.item]);
  }
  assert.equal(feeds.size, 2);
  for (const items of feeds.values()) assert.deepEqual(items.sort(), Object.values(tags.key).sort());
  const deliveries = endpoints.filter(e => e.spec.role === "delivery");
  assert.equal(deliveries.length, 2);
  for (const { cells } of deliveries) {
    const hopper = add(cells[0]!, DIR_VECTORS.up);
    assert.deepEqual(next(hopper), cells[0]);
    assert.equal(at(add(hopper, DIR_VECTORS.south)).id, "minecraft:comparator");
    assert.equal(at(add(hopper, DIR_VECTORS.up)).id, "minecraft:barrel");
    assert.ok(feeds.delete(key(add(hopper, [0, 2, 0]))));
  }
});

it("keeps all lids and service paths clear from two through four ingredients", () => {
  const rails: Recipe = {
    pattern: ["G.G", "GSG", "GRG"], result: "minecraft:powered_rail", count: 6,
    key: { G: "minecraft:gold_ingot", S: "minecraft:stick", R: "minecraft:redstone" },
  };
  for (const [recipe, lanes] of [[tags, 1], [tags, 2], [rails, 3], [PatternCrafter.defaults.recipe, 4]] as const) {
    const a = multiCraftLine("row", recipe, { lanes }).resolve();
    const mechanics = mechanicsFor(a.env.minecraft);
    assert.deepEqual(runChecks(a, { registry, mechanics }).filter(d => d.severity !== "info"), []);
    for (const { spec, cells } of interfaces(a).flatMap(p => p.endpoints)) {
      if (spec.role !== "supply" && spec.role !== "delivery" && spec.role !== "control") continue;
      const entry: Vec3 = spec.role === "delivery" ? [-4, -5, 0] : [-4, 0, -5];
      operatorSpot(a, { entry, targets: [cells.at(-1)!] });
    }
    if (lanes > 1) {
      // The stair crosses a separate hold line. Removing the conductor would couple them.
      const isolator = a.blocks.get("-1,-1,-5")!.block;
      assert.ok(mechanics.isConductor(isolator.id, isolator.props));
      for (const x of [-2, -1, 0]) assert.equal(a.blocks.get(`${x},-2,-5`)!.block.id, "minecraft:redstone_wire");
    }
  }
});

it("models delivered output, storage and actual ingredient use for each lane", () => {
  for (const lanes of [1, 2, 4]) {
    const flow = analyzeFlow(multiCraftLine("tags", tags, { lanes }).resolve());
    assert.deepEqual(flow.storedPerHour, { "minecraft:name_tag": 4_500 * lanes });
    assert.deepEqual(flow.convertedPerHour, { "minecraft:paper": 4_500 * lanes, "minecraft:iron_nugget": 4_500 * lanes });
    assert.equal(flow.sinks.length, lanes);
    for (const sink of flow.sinks) assert.equal(sink.hoursToFull, 54 * 64 / 4_500);
  }
  const pistons = analyzeFlow(multiCraftLine("pistons", PatternCrafter.defaults.recipe, { lanes: 2 }).resolve());
  assert.equal(pistons.storedPerHour["minecraft:piston"], 4_000);
  assert.equal(pistons.convertedPerHour["minecraft:cobblestone"], 16_000);
  const signs = analyzeFlow(multiCraftLine("signs", {
    pattern: ["PPP", "PPP", ".S."], key: { P: "minecraft:oak_planks", S: "minecraft:stick" },
    result: "minecraft:oak_sign", count: 3,
  }).resolve());
  assert.equal(signs.sinks[0]!.capacityItems, 54 * 16);
  assert.equal(signs.storedPerHour["minecraft:oak_sign"], 3 * (72_000 / 56));
});

it("rejects ambiguous patterns, unsuitable stacks and unsupported row sizes", () => {
  for (const lanes of [0, 1.5, 5]) assert.throws(() => multiCraftLine("bad", tags, { lanes }), /lanes/);
  assert.throws(() => multiCraftLine("bad", { ...tags, pattern: ["N.P.", "...", "..."] }), /3×3/);
  assert.throws(() => multiCraftLine("bad", { ...tags, pattern: [".N.", "X..", "..."] }), /ingredient for "X"/);
  assert.throws(() => multiCraftLine("bad", { ...tags, pattern: ["...", "...", "..."] }), /distinct/);
  assert.throws(() => multiCraftLine("bad", { ...tags, key: { ...tags.key, N: "minecraft:water_bucket" } }), /stacks to 64/);
  assert.throws(() => multiCraftLine("bad", { ...tags, result: "minecraft:shears" }), /result/);
  for (const count of [0, 0.1, 65]) assert.throws(() => multiCraftLine("bad", { ...tags, count }), /craft/);
});
