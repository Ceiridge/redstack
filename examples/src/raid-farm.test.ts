import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runChecks } from "@redstack/core";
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

  it("starts the next raid only after the last one is won, even with slow waves", () => {
    const m = raidFarmModel();
    assert.ok(m.clock.period >= m.cycle.minPeriod);
    assert.equal(m.cycle.minPeriod, raidCycle(8, 20, FALL).minPeriod);
    // The second bottle (half a period later) acts while the raid runs: after it exists, before the bonus wave check
    const second = m.clock.period / 2 + m.cycle.omenAfterPulse;
    assert.ok(second > RAID_RULES.raidOmenTicks);
    assert.ok(second + RAID_RULES.raidOmenTicks < m.cycle.lastDeathMean - m.cycle.waveMean);
  });
});
