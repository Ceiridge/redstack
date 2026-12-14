import assert from "node:assert/strict";
import { it } from "node:test";
import { DIR_VECTORS, VANILLA_26_3, add, interfaces, key, runChecks, type Vec3 } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import farm, { pumpkinHarvest, small } from "./pumpkin-harvest.js";

const item = "minecraft:pumpkin";

for (const [make, count] of [[small, 1], [farm, 4]] as const) {
  it(`${count} isolated stems each have four lit fruit sites above a complete collection bed`, () => {
    const r = make().resolve();
    const flow = analyzeFlow(r);
    assert.deepEqual([...runChecks(r), ...flow.diagnostics].filter(d => d.severity !== "info"), []);
    assert.deepEqual(flow.inputsPerHour, {});
    assert.deepEqual(flow.storedPerHour, { [item]: count * 13.18359375 });
    const endpoints = interfaces(r).flatMap(i => i.endpoints);
    const controls = endpoints.filter(e => e.spec.role === "control");
    assert.equal(controls.length, 1);
    const at = (p: Vec3) => r.blocks.get(key(p))?.block;
    assert.equal(at(controls[0]!.cells[0]!)?.props.powered, true);
    const outputs = endpoints.filter(e => e.spec.role === "delivery" && e.spec.item === item);
    assert.equal(outputs.length, 1);
    const chest = outputs[0]!.cells[0]!;

    const blocks = [...r.blocks.values()];
    const water = blocks.filter(b => b.block.id === "minecraft:water");
    const stems = blocks.filter(b => b.block.id === "minecraft:pumpkin_stem");
    assert.equal(stems.length, count);
    const sites = new Set<string>();
    for (const { pos, block } of stems) {
      assert.equal(block.props.age, 7);
      const sensor = at(add(pos, DIR_VECTORS.up));
      assert.equal(sensor?.id, "minecraft:observer");
      assert.equal(sensor.props.facing, "down");
      for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
        const cell = add(pos, [x, 0, z]);
        const soil = add(cell, DIR_VECTORS.down);
        const roof = at(add(cell, DIR_VECTORS.up));
        if (Math.abs(x) + Math.abs(z) === 1) {
          assert.ok(!sites.has(key(cell)), "Two stems compete for a pumpkin site.");
          sites.add(key(cell));
          assert.equal(at(soil)?.id, "minecraft:mud");
          assert.equal(roof?.id, "minecraft:piston");
          assert.equal(roof.props.facing, "down");
          assert.equal(roof.props.extended, true, "Strict paste must start paused without neighbor updates.");
          assert.equal(at(cell)?.id, "minecraft:piston_head");
          assert.equal(at(cell)?.props.facing, "down");
        } else {
          assert.equal(at(soil)?.id, "minecraft:farmland");
          assert.equal(at(soil)?.props.moisture, 7);
          assert.ok(water.some(({ pos: [a, b, c] }) => b === soil[1] && Math.max(Math.abs(a - soil[0]), Math.abs(c - soil[2])) <= 4));
          if (x && z) {
            assert.ok(r.clear.has(key(cell)));
            assert.equal(roof?.id, "minecraft:glowstone");
          }
        }

        // Check the physical path independently of the flow ports.
        const visited = new Set<string>();
        let next = add(soil, DIR_VECTORS.down);
        while (key(next) !== key(chest)) {
          assert.ok(!visited.has(key(next)), `Hopper loop at ${key(next)}`);
          visited.add(key(next));
          const hopper = at(next);
          assert.equal(hopper?.id, "minecraft:hopper");
          const facing = hopper.props.facing;
          assert.ok(facing === "east" || facing === "north" || facing === "south");
          next = add(next, DIR_VECTORS[facing]);
        }
      }
    }
  });
}

it("uses the environment for stem growth and limits delivery to one hopper line", () => {
  const rate = (settings: Partial<typeof VANILLA_26_3>) =>
    analyzeFlow(pumpkinHarvest(4, { ...VANILLA_26_3, ...settings }).resolve()).storedPerHour[item];
  assert.equal(rate({ randomTickSpeed: 6 }), 105.46875);
  assert.equal(rate({ growthModifiers: { pumpkin: 50 } }), 26.3671875);
  assert.equal(rate({ hopperTransferTicks: 7_200 }), 10);
});

it("keeps every stem within the reach of the pause lever", () => {
  for (const n of [0, 1.5, 5, NaN]) assert.throws(() => pumpkinHarvest(n), /1 to 4/);
});
