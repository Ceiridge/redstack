import assert from "node:assert/strict";
import { it } from "node:test";
import { gameDataFromFiles, gridMaterials } from "./index.js";

it("preserves shaped holes and finds a valid assignment for overlapping material tags", () => {
  const game = gameDataFromFiles("26.3", new Map([
    ["data/minecraft/recipe/test.json", JSON.stringify({
      type: "minecraft:crafting_shaped", key: { X: ["a", "b"], Y: "a", Z: ["b", "a"] },
      pattern: [" XZ", " Y ", "Y  "], result: { id: "result" },
    })],
    ["data/minecraft/recipe/mix.json", JSON.stringify({
      type: "minecraft:crafting_shapeless", ingredients: ["a", "b", "b", "a"], result: { id: "result" },
    })],
  ]));
  assert.deepEqual(game.ingredientGrids.get("minecraft:test"), [".AA", ".B.", "B.."]);
  assert.deepEqual(game.ingredientGrids.get("minecraft:mix"), ["AAB", "B..", "..."]);
  const c = game.conversions.find(c => c.id === "minecraft:test")!;
  assert.deepEqual(gridMaterials(c, { a: 2, b: 2 }), ["b", "a"]);
  assert.equal(gridMaterials(c, { b: 4 }), undefined);
  assert.equal(gridMaterials(c, { a: 2, b: 2, c: 1 }), undefined);
});
