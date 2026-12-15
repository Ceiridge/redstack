import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runChecks } from "@redstack/core";
import { analyzeFlow, requiredInputs } from "@redstack/flow";
import { raidPrinciple } from "@redstack/mechanics";
import { registry } from "@redstack/nucleation";
import {
  DECK_Y, FALL, PLAYER, RAID_RULES, fallDamage, hardRaid, raidCycle, raidFarmModel, raidFarmOneBottle, raidFarmRedstoneChest,
  openHoppers, raidFarmTwoBottles, raidSpawnCells, spawnSearchMiss,
} from "./raid-farm.js";

describe("raid farm", () => {
  it("counts the raiders of a Hard raid from the wave table", () => {
    assert.deepEqual(hardRaid(true), { waves: 8, evokers: 8, ravagers: 6.5, witches: 7.5, pillagers: 35, vindicators: 29.5 });
    assert.deepEqual(hardRaid(false), { waves: 7, evokers: 5, ravagers: 4, witches: 6, pillagers: 32, vindicators: 22 });
  });

  it("drops a ravager (100 health) and its rider dead, from a strip within the spawn height limit", () => {
    assert.ok(fallDamage(FALL) >= 100);
    assert.ok(DECK_Y + 1 <= RAID_RULES.spawnHeightLimit);
    // Not on top of the extended slime (body height, y + 2): raiders there were out of the push's reach (Fabric)
    assert.ok(DECK_Y + 3 > RAID_RULES.spawnHeightLimit);
    assert.ok(DECK_Y + 3 < RAID_RULES.leaveDistance);
    // The player is in the bed's section or the next, whatever the section boundaries: a village
    assert.ok(Math.abs(PLAYER[1]) <= 16);
  });

  it("finds the strip only in the last second of the cooldown, and almost always", () => {
    const strip = [-3, -2, -1, 0].map((z) => [-2, z] as const);
    const { miss, firstHitCooldown } = spawnSearchMiss(strip, 360);
    assert.equal(firstHitCooldown, 35);
    // One attempt in three hits it; 32 attempts miss with about 2e-6
    assert.ok(miss < 1e-5, `miss ${miss}`);
  });

  it("leaves the strip as the only place a raider can spawn on and no hopper open to falling drops, in every candidate", () => {
    for (const farm of [raidFarmTwoBottles, raidFarmOneBottle, raidFarmRedstoneChest]) {
      const r = farm.resolve();
      assert.deepEqual(raidSpawnCells(r), [-3, -2, -1, 0].map((z) => [-2, DECK_Y + 1, z]));
      assert.deepEqual(openHoppers(r), []);
      assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
    }
  });

  it("contains the whole drop from the derived strip to the pen and links all controls and inventories", () => {
    const r = raidFarmTwoBottles.resolve();
    const plan = raidPrinciple();
    let glass = 0;
    for (let y = plan.deck - 1; y > 3; y -= 2) {
      for (let x = -5; x <= -1; x++) for (let z = -5; z <= 2; z++) {
        const side = x === -5 || x === -1, end = z === -5 || z === 2;
        const cell = r.blocks.get([x, y, z].join());
        if (side !== end) {
          assert.equal(cell?.block.id, "minecraft:glass");
          glass++;
        }
        if (!side && !end) assert.equal(cell, undefined);
      }
    }
    assert.equal(glass, plan.glass);
    const notes = r.instances.get(r.name)!.template.locatedNotes!.filter(n => n.step);
    assert.equal(new Set(notes.map(n => n.step!.index)).size, 3);
    assert.ok(notes.every(n => r.blocks.has(n.at.join())));
    for (const b of r.blocks.values()) if (b.block.items?.length || b.block.id === "minecraft:lever") {
      assert.ok(notes.some(n => n.at.join() === b.pos.join()));
    }
  });

  it("starts the next raid only after the last one is won, even with slow waves", () => {
    const m = raidFarmModel();
    assert.ok(m.clock.period >= m.cycle.minPeriod);
    assert.equal(m.cycle.minPeriod, raidCycle(8, 20, FALL).minPeriod);
    // The second bottle (half a period later) acts while the raid runs: after it exists, before the bonus wave check
    const second = m.clock.period / 2 + m.cycle.omenAfterPulse;
    assert.ok(second > RAID_RULES.raidOmenTicks);
    assert.ok(second + RAID_RULES.raidOmenTicks < m.cycle.lastDeathMean - m.cycle.waveMean);
  });

  it("prices packed inventory and bottles from the same interval, excluding loose and unfinished items", () => {
    const r = raidFarmTwoBottles.resolve();
    const flow = analyzeFlow(r);
    for (const [id, count] of [["totem_of_undying", 389], ["saddle", 313], ["redstone", 1728]] as const) {
      assert.ok(Math.abs(flow.storedPerHour[`minecraft:${id}`]! * 216001 / 72000 - count) < 1e-6);
    }
    assert.ok(Math.abs(requiredInputs(flow)["minecraft:ominous_bottle"]! * 216001 / 72000 - 100) < 1e-6);
    assert.ok(r.instances.get(r.name)!.template.datasheet!.every(d => d.basis === "measured"));
    const single = raidFarmOneBottle.resolve();
    assert.ok(single.instances.get(single.name)!.template.datasheet!.every(d => d.basis !== "measured"));
    assert.ok(analyzeFlow(single).storedPerHour["minecraft:totem_of_undying"]! < flow.storedPerHour["minecraft:totem_of_undying"]!);
  });
});
