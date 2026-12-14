import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, groupCells, key, mirrored } from "@redstack/core";
import { SmokerPair } from "@redstack/stdlib";
import { evaluateExpectations } from "@redstack/testing";
import { blocksScenario, compactLastScenario, fuelBranches, fuelScenario, intakeScenario, kelpSmokerStation, productionScenario, returnScenario, withStandIns } from "./kelp-smoker-station.js";

describe("kelp station probes", () => {
  it("replaces only the declared equipment in a renamed, mirrored and rotated pair", () => {
    const r = assembly("test", f => {
      f.add(mirrored(SmokerPair), { cells: 2 }, "dryer").at([20, 10, 0]).rotated(1);
      f.block(B.of("smoker")).at([0, 0, 0]);
      f.block(B.hopper().outputTo("down")).at([0, -1, 0]);
      f.block(B.of("crafter")).at([1, 0, 0]);
    }).resolve();
    const test = withStandIns(r);
    for (const p of ["0,0,0", "0,-1,0", "1,0,0"]) assert.equal(test.blocks.get(p), r.blocks.get(p));
    assert.equal(fuelBranches(r).length, 8);
    assert.equal([...test.blocks.values()].filter(b => b.block.id === "minecraft:dropper").length, 8);
    for (const p of [...groupCells(r, "smokerOutputs"), ...groupCells(r, "blockCrafters")]) {
      assert.equal(test.blocks.get(key(p))?.block.id, "minecraft:stone");
    }
  });

  it("primes both chest halves at the head and stops every layer, including the reversed one", () => {
    const o = { packing: "stack", smokers: 40 } as const;
    const fuel = fuelScenario(o);
    const hoppers = fuel.actions.flatMap(a => a.type === "insert" && a.count === 320 ? [key(a.at)] : []);
    assert.deepEqual(hoppers, [
      "-1,7,0", "2,7,0", "0,3,0", "0,5,0",
      "-1,2,0", "-1,3,0", "-1,4,0", "-1,5,0", "-1,6,0", "2,2,0", "2,3,0", "2,4,0", "2,5,0", "2,6,0",
    ]);
    assert.deepEqual(blocksScenario(o).actions.flatMap(a => a.type === "use" ? [a.at] : []),
      [[-9, 0, 7], [-9, -8, -1], [-9, -16, 7]]);
    assert.deepEqual(intakeScenario(o, 1, true).measure.containers?.map(key).sort(),
      ["0,-11,6", "0,-12,6", "0,-13,6", "0,-14,6", "0,-15,6", "0,-16,6"]);
  });

  it("leaves only the last taps and their barrels open across two compact pairs", () => {
    const s = compactLastScenario({ smokers: 80 });
    const open = new Set(s.measure.containers!.map(key));
    const full = new Set(s.actions.flatMap(a => a.type === "insert" ? [key(a.at)] : []));
    assert.equal(open.size, 16);
    assert.equal(full.size, 624);
    for (const p of open) assert.ok(!full.has(p));
    for (const x of [0, 3, 5, 8, 10, 13, 15, 18]) {
      assert.ok(open.has(`${x},-3,0`));
      assert.ok(full.has(`${x},-2,0`)); // drain above the last barrel
    }
    assert.ok(full.has("17,-5,0")); // U line in the second pair
  });

  // The return test counts smoker stock but production counts transport. In a stack only the
  // shared output columns (not the layers) contribute to both, unlike the bank and compact pair.
  for (const [packing, smokers, path, stock, production] of [
    ["stack", 40, 42, 432, 108], ["bank", 40, 27, 331, 287], ["compact", 80, 19, 850, 725],
  ] as const) {
    it(`${packing}: preserves the three measurement boundaries through the loader`, () => {
      const o = { packing, smokers };
      const blocks = new Set(blocksScenario(o).measure.containers!.map(key));
      const output = new Set(productionScenario(o).measure.containers!.map(key));
      const intake = returnScenario(o);
      const measured = new Set(intake.measure.containers!.map(key));
      assert.equal(blocks.size, path);
      assert.equal(output.size, production);
      assert.equal(measured.size, stock);
      for (const p of blocks) assert.ok(output.has(p));
      for (const p of groupCells(intake.assembly, "smokerOutputs")) {
        assert.ok(!measured.has(key(p)));
        assert.equal(output.has(key(p)), packing !== "stack");
      }
    });
  }
});

describe("kelp smoker station: production scenario", () => {
  it("rejects normal production when the full boxes never reach the operator", () => {
    const s = productionScenario({ packing: "compact", smokers: 80 }, 1);
    const item = "minecraft:dried_kelp_block";
    const accepts = (boxes: number, contents: number) => evaluateExpectations(s, [{
      run: 0, ticks: 72000, events: [], wallClockMs: 1, measuredPerHour: { [item]: 6400 },
      samples: [{ tick: 72000, stored: { [`${item}@delivered`]: contents, "minecraft:shulker_box@delivered": boxes } }],
    }]).every(e => e.passed);
    assert.ok(accepts(3, 5184));
    assert.ok(!accepts(0, 0));
    assert.ok(!accepts(3, 5183));
  });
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
