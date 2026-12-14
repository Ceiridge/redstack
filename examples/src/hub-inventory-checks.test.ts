import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type Vec3, checkInventories, key, runChecks } from "@redstack/core";
import { mechanicsFor } from "@redstack/mechanics";
import { hubV2 } from "./pumpkin-carving-hub-v2.js";

describe("carving hub: two blocked routes (docs/experiments/carving-hub-v2.md)", () => {
  const hub = hubV2.resolve();
  const mechanics = mechanicsFor(hub.env.minecraft);

  it("finds the old box shortcut and both old drains before the first item arrives", () => {
    const blocks = new Map(hub.blocks);
    const hopper = (pos: Vec3, from: Vec3, direction: "east" | "north") => {
      const { instanceId } = blocks.get(key(from))!;
      blocks.set(key(pos), { pos, instanceId, block: B.hopper().outputTo(direction) });
    };
    // Replace the box detour and put the drains back beside the tuning supports.
    for (const x of [2, 3, 4]) blocks.delete(`${x},-2,-4`);
    for (const x of [2, 3]) hopper([x, -2, -3], [4, -2, -3], "east");
    for (const x of [4, 5]) hopper([x, 2, -3], [x, 2, -4], "north");
    assert.equal(blocks.get("3,-1,0")!.block.items, undefined, "self-filling filter starts empty");
    for (const options of [{}, { mechanics }]) {
      const d = runChecks({ ...hub, blocks }, options).filter((x) => ["hopper-locked", "hopper-filter-lock"].includes(x.code));
      assert.deepEqual(d.map((x) => `${x.code}@${x.at}`).sort(), [
        "hopper-filter-lock@3,-2,-3", "hopper-locked@4,2,-3", "hopper-locked@5,2,-3",
      ]);
      for (const lock of d) {
        assert.equal(lock.severity, "warning");
        const filter = lock.code === "hopper-filter-lock";
        assert.ok(lock.instances?.some((i) => i.startsWith(filter ? "BoxIntake" : "Helix")));
        assert.ok(lock.instances?.some((i) => i.includes(filter ? "WhitelistFilter" : "SculkPair")));
        assert.ok(lock.message.includes(filter ? "(3,-2,-2)" : `(${lock.at![0]},2,-2)`));
      }
    }
  });

  it("detects the missing transfer under a double chest even though the other half accepts items", () => {
    const blocks = new Map(hub.blocks);
    assert.ok(blocks.delete("4,3,-3"));
    const d = checkInventories({ ...hub, blocks }, { mechanics });
    assert.deepEqual(d.map((x) => [x.code, x.at]), [["undrained-inventory", [4, 4, -3]]]);
  });

  it("allows all repaired routes, the three timed filter drains and the pulsed lift", () => {
    assert.deepEqual(checkInventories(hub, { mechanics }), []);
  });
});
