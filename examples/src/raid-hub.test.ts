import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bounds, operatorSpot, runChecks } from "@redstack/core";
import { analyzeFlow, requiredInputs } from "@redstack/flow";
import { registry } from "@redstack/nucleation";
import { openHoppers, raidCycle, raidSpawnCells } from "./raid-farm.js";
import hub, { DECK_Y, KILL_Y, PLAYER, bottleAim, clock, rose } from "./raid-hub.js";
import lift, { depth } from "./raid-lift.js";

describe("one-position raid farm", () => {
  const r = hub.resolve();
  it("uses only packed loot and counts the extra startup bottle in the same interval", () => {
    const flow = analyzeFlow(r);
    const hours = 3 * 216001 / 72000;
    for (const [item, total] of [["totem_of_undying", 1190], ["saddle", 970], ["redstone", 5184]] as const) {
      assert.ok(Math.abs(flow.storedPerHour[`minecraft:${item}`]! * hours - total) < 1e-6);
    }
    assert.ok(Math.abs(requiredInputs(flow)["minecraft:ominous_bottle"]! * hours - 309) < 1e-6);
    assert.ok(r.instances.get(r.name)!.template.datasheet!.every(d => d.basis === "measured"));
    assert.ok(rose.resolve().instances.get(rose.name)!.template.datasheet!.every(d => d.basis !== "measured"));
  });
  it("leaves only the strip exposed and closes it with glass during the push", () => {
    for (const design of [r, rose.resolve()]) {
      assert.deepEqual(runChecks(design, { registry }).filter(d => d.severity === "error"), []);
      assert.deepEqual(openHoppers(design), []);
      assert.deepEqual(raidSpawnCells(design), [-3,-2,-1,0].map(z => [-2, DECK_Y + 1, z]));
      const extended = new Map(design.blocks);
      for (const z of [-3,-2,-1,0]) {
        const face = extended.get([-1, DECK_Y+2, z].join())!;
        assert.equal(face.block.id, "minecraft:glass");
        extended.set([-2, DECK_Y+2, z].join(), { ...face, pos: [-2, DECK_Y+2, z] });
      }
      assert.deepEqual(raidSpawnCells({ ...design, blocks: extended }), []);
    }
  });

  it("contains riders down to a supported tip with a stationary pickup under each landing cell", () => {
    const fall = DECK_Y + 1 - (KILL_Y + 3);
    assert.ok(Math.floor((fall + 2.5 - 3) * 2) >= 100);
    assert.ok(clock.period > raidCycle(8, 16, fall).minPeriod);
    assert.equal(r.hopperCarts?.length, 18);
    for (let x = -5; x <= -1; x++) for (let z = -5; z <= 2; z++) {
      const side = x === -5 || x === -1;
      const end = z === -5 || z === 2;
      const at = (y: number) => r.blocks.get([x,y,z].join())?.block;
      if (side !== end) {
        for (let y = KILL_Y + 2; y < DECK_Y; y++) assert.ok(at(y) || at(y+1), `Gap at ${x},${y},${z}`);
      } else if (!side) {
        assert.equal(at(KILL_Y)?.id, "minecraft:hopper");
        assert.ok(r.hopperCarts?.some(p => p.join() === [x, KILL_Y+1, z].join()));
        assert.equal(at(KILL_Y+1)?.id, "minecraft:glass");
        assert.equal(at(KILL_Y+2)?.props["vertical_direction"], "up");
        assert.equal(at(KILL_Y+2)?.props["thickness"], "tip");
      }
    }
    const { min, max } = bounds(r);
    assert.ok(max[1] - min[1] + 1 <= 73);
  });

  it("reaches the brake and five chests from the same tile and labels every preload", () => {
    const levers = [...r.blocks.values()].filter(b => b.block.id === "minecraft:lever");
    assert.equal(levers.length, 1);
    assert.equal(levers[0]!.block.props["powered"], true);
    const notes = r.instances.get(r.name)!.template.locatedNotes!.filter(n => n.step);
    const targets = notes.map(n => n.at).filter(p => r.blocks.get(p.join())?.block.id === "minecraft:chest");
    assert.equal(targets.length, 5);
    assert.deepEqual(operatorSpot(r, { entry: PLAYER, targets: [levers[0]!.pos,
      ...targets.map(p => p.join() === "-6,-12,14" ? { aim: bottleAim } : p)] }), PLAYER);
    const lights = [...r.blocks.values()].filter(b => b.block.id === "minecraft:redstone_lamp").map(b => b.pos);
    assert.equal(lights.length, 6);
    assert.deepEqual(operatorSpot(r, { entry: PLAYER, targets: lights, reach: 6 }), PLAYER);
    for (const b of r.blocks.values()) if (b.block.items?.length) assert.ok(notes.some(n => n.at.join() === b.pos.join()));
    assert.ok(PLAYER.every(v => Math.abs(v) <= 16));
  });

  it("aligns the temporary lift with the bed without cutting through the deck brake", () => {
    const overlay = lift.resolve();
    assert.deepEqual(runChecks(overlay, { registry }).filter(d => d.severity !== "info"), []);
    for (const k of overlay.blocks.keys()) {
      const b = r.blocks.get(k);
      if (b) assert.equal(b.instanceId, "VillageCore#1");
    }
    const at = (x: number, y: number) => overlay.blocks.get([x,y,-1].join())?.block.id;
    assert.equal(at(4, -depth), "minecraft:soul_sand");
    for (let y = 1 - depth; y <= 0; y++) assert.equal(at(4,y), "minecraft:water");
    assert.equal(at(2,-1), "minecraft:glass");
    for (const y of [0,1]) {
      assert.equal(at(1,y), "minecraft:oak_wall_sign");
      assert.equal(at(2,y), undefined);
      assert.equal(r.blocks.get([2,y,-1].join())?.block.id, "minecraft:glass");
    }
  });
});
