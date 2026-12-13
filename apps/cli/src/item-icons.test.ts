import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { zipBuild } from "@redstack/recipes";
import { itemIcons } from "./item-icons.js";

describe("item icons from the resource pack", () => {
  const jar = zipBuild(new Map([
    // A flat item: its layer0 texture
    ["assets/minecraft/items/shears.json", JSON.stringify({ model: { type: "minecraft:model", model: "minecraft:item/shears" } })],
    ["assets/minecraft/models/item/shears.json", JSON.stringify({ parent: "minecraft:item/generated", textures: { layer0: "minecraft:item/shears" } })],
    ["assets/minecraft/textures/item/shears.png", "SHEARS"],
    // A block item: the side texture, found through the parent's textures too
    ["assets/minecraft/items/pumpkin.json", JSON.stringify({ model: { type: "minecraft:model", model: "minecraft:block/pumpkin" } })],
    ["assets/minecraft/models/block/pumpkin.json", JSON.stringify({ parent: "block/cube_column", textures: { end: "block/pumpkin_top", side: "block/pumpkin_side" } })],
    ["assets/minecraft/textures/block/pumpkin_side.png", "SIDE"],
    // A special item (shulker box): its base model's particle texture
    ["assets/minecraft/items/shulker_box.json", JSON.stringify({ model: { type: "minecraft:special", base: "minecraft:item/shulker_box", model: { type: "minecraft:shulker_box" } } })],
    ["assets/minecraft/models/item/shulker_box.json", JSON.stringify({ parent: "minecraft:item/template_shulker_box", textures: { particle: "minecraft:block/shulker_box" } })],
    ["assets/minecraft/textures/block/shulker_box.png", "BOX"],
  ]));
  const decode = (url: string | undefined) => Buffer.from(url!.replace("data:image/png;base64,", ""), "base64").toString();

  it("takes layer0, else a block's side, else the particle texture; unknown items are left out", () => {
    const icons = itemIcons(jar, ["minecraft:shears", "minecraft:pumpkin", "minecraft:shulker_box", "minecraft:unknown"]);
    assert.equal(decode(icons["minecraft:shears"]), "SHEARS");
    assert.equal(decode(icons["minecraft:pumpkin"]), "SIDE");
    assert.equal(decode(icons["minecraft:shulker_box"]), "BOX");
    assert.equal(icons["minecraft:unknown"], undefined);
  });
});
