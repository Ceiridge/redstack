import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { key } from "@redstack/core";
import { fuelBranches, kelpSmokerStation, productionScenario } from "./kelp-smoker-station.js";

describe("kelp smoker station: production scenario", () => {
  // On Horizon the compact production run measured 0 blocks/h: its fuel insert found no branch, because the
  // pair's blocks belong to the pair instance itself and the filter wanted a child instance
  for (const [packing, smokers] of [["stack", 20], ["bank", 20], ["compact", 20], ["compact", 80]] as const) {
    it(`${packing}-${smokers}: puts coal into the fuel branch of every smoker`, () => {
      const r = kelpSmokerStation({ packing, smokers }).resolve();
      const smokerCount = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:smoker").length;
      const branches = fuelBranches(r);
      assert.equal(branches.length, smokerCount);
      const coal = new Set(productionScenario({ packing, smokers }).actions.flatMap((a) => (a.type === "insert" && a.item === "minecraft:coal_block" ? [key(a.at)] : [])));
      for (const b of branches) assert.ok(coal.has(key(b)), `coal into the branch at ${key(b)}`);
    });
  }
});
