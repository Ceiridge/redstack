/** Run the same player and flow checks against the published files. See docs/CLI.md. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type ResolvedBlock, assembly } from "@redstack/core";
import { readItemFrames, schematicComponent } from "@redstack/nucleation";
import type { Scenario } from "@redstack/testing";
import { hubTest } from "./pumpkin-carving-hub-v2.js";
import { carvingStationScenario } from "./pumpkin-carving-station.js";

function replay(name: string, file: string, test: Scenario): Scenario {
  const bytes = readFileSync(`out/${file}.litematic`);
  const design = test.assembly;
  const snapshot = schematicComponent({ name: "Snapshot", bytes, format: "litematic" });
  // schematicComponent normalizes the lowest block to zero. Restore the player's coordinate system.
  const low = (axis: number) => Math.min(...[...design.blocks.values()].map((b) => b.pos[axis]!));
  const pasted = assembly(name, (f) => void f.add(snapshot).at([low(0), low(1), low(2)])).resolve();
  const blocks = new Map<string, ResolvedBlock>();
  for (const [k, b] of pasted.blocks) {
    const original = design.blocks.get(k);
    if (!original) assert.equal(b.block.id, "minecraft:water", `Unexpected block at ${k}`);
    else if (original.block.id !== b.block.id) {
      assert.equal(original.block.id, "minecraft:water", k);
      assert.equal(b.block.id, "minecraft:bubble_column", k);
    }
    if (b.block.id === "minecraft:comparator" && String(b.block.props.powered) === "true") {
      assert.ok(Number(b.block.data?.["OutputSignal"]) > 0, `Missing comparator output at ${k}. Export with --settle.`);
    }
    // Keep ownership for diagnostics, but use only the file for states and inventories.
    blocks.set(k, { ...b, instanceId: original?.instanceId ?? design.name });
  }
  for (const k of design.blocks.keys()) assert.ok(blocks.has(k), `Missing block at ${k}`);
  const frameKey = (f: { at: readonly number[]; facing: string; item: string }) => `${f.at.join()} ${f.facing} ${f.item}`;
  assert.deepEqual(readItemFrames(bytes, "litematic").map(frameKey).sort(), (design.frames ?? []).map(frameKey).sort());
  return { ...test, name, placement: "strict", repeats: 1, sampleEveryTicks: 6000, assembly: { ...design, blocks } };
}

export const scenarios = {
  "hub-export": () => replay("hub-export", "pumpkin-carving-hub-v2", hubTest("shift")),
  "hub-export-day": () => replay("hub-export-day", "pumpkin-carving-hub-v2", hubTest("day")),
  "station-export": () => replay("station-export", "pumpkin-carving-station-filtered", carvingStationScenario(undefined, 72_000, {}, 20)),
};
