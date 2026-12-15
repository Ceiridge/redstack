import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { type ResolvedAssembly, formatBlock, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { kelpSmokerStation } from "./kelp-smoker-station.js";

// Recorded before extraction at 06748f9. Ignore instance names and insertion order, but include
// routed blocks, contents, palette roles, reserved air and the frames with their labelled cells.
function geometry(r: ResolvedAssembly) {
  const data = [
    ...[...r.blocks].map(([k, { block: b }]) => JSON.stringify([k, formatBlock(b), b.items, b.data, b.role])),
    ...[...r.clear.keys()].map(k => "clear:" + k),
    ...(r.frames ?? []).map(({ at, facing, item, on, labels }) => JSON.stringify([at, facing, item, on, labels])),
  ].sort();
  return createHash("sha256").update(data.join("\n")).digest("hex");
}

for (const [packing, size, blocks, rate, digest] of [
  ["compact", 20, 662, 1600, "f48583f773770d546e5ac58a8e5b02f9bcb2e3b10d303cbab12f520162af2025"],
  ["compact", 40, 946, 3200, "e1c2e510637bc0945cff2a95fdc139d42fbda43cb66de7c50f72f3340ed68c45"],
  ["compact", 80, 1792, 6400, "59b13a7685490fea2a99b56bcda23ff98003ad7505cdacb8a56289a0968fe4bd"],
  ["bank", 20, 652, 1600, "338131eb831764c522678a793e2f62c41bab851ad36104be68fadd44b939f2f6"],
  ["bank", 40, 1049, 3200, "3528b3b5b104f6c9469ab71db1288dfa9c5bf0a1666738c472ef54033f48a77a"],
  ["bank", 80, 1845, 6400, "82abf7139b096042e800899ccd40bdb17c8e41566cad66c8509ec8670c9036cd"],
] as const) {
  it(`${packing} ${size}: matches the original geometry and modelled delivery`, () => {
    const r = kelpSmokerStation({ packing, smokers: size }).resolve();
    assert.equal(r.blocks.size, blocks);
    assert.equal(geometry(r), digest);
    assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
    const stored = analyzeFlow(r).storedPerHour["minecraft:dried_kelp_block"]!;
    assert.ok(Math.abs(stored - rate) < 1e-6, `expected ${rate}/h, got ${stored}/h`);
  });
}
