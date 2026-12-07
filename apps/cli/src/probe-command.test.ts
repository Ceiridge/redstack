import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { legend, slices } from "./probe-command.js";

describe("probe output", () => {
  it("gives every block kind its own letter and marks facings and items", () => {
    const letters = legend(["minecraft:stone", "minecraft:sticky_piston[facing=east]", "minecraft:slime_block", "minecraft:stone"]);
    assert.equal(new Set(letters.values()).size, 3);
    const out = slices(
      { tick: 0, blocks: new Map([["0,0,0", "minecraft:stone"], ["1,0,0", "minecraft:sticky_piston[facing=east,extended=false]"]]), items: [{ at: [2.5, 0.1, 0.5], item: "minecraft:paper", count: 1 }], carts: [], containers: [] },
      letters,
    );
    assert.match(out[0]!, new RegExp(`${letters.get("stone")} ${letters.get("sticky_piston")}>\*`));
  });
});
