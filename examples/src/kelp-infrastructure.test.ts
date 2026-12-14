import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { type ResolvedAssembly, formatBlock, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { factoryV2Scenario, kelpFactoryV2 } from "./kelp-factory-v2.js";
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

it("primes each loader, its supply hopper and the lane tap from their installed cells", () => {
  const s = factoryV2Scenario(2);
  const boxes = s.actions.flatMap(a => a.type === "insert" && a.item === "minecraft:shulker_box" ? [[a.at, a.count]] : []);
  assert.deepEqual(boxes, [
    [[-1, -8, 3], 9], [[15, -8, 3], 9],
    [[-1, -7, 3], 5], [[15, -7, 3], 5],
    [[-1, -6, 3], 5], [[15, -6, 3], 5],
  ]);
});

for (const [packing, size, blocks, rate, digest] of [
  ["compact", 20, 662, 1600, "f48583f773770d546e5ac58a8e5b02f9bcb2e3b10d303cbab12f520162af2025"],
  ["compact", 40, 946, 3200, "e1c2e510637bc0945cff2a95fdc139d42fbda43cb66de7c50f72f3340ed68c45"],
  ["compact", 80, 1792, 6400, "59b13a7685490fea2a99b56bcda23ff98003ad7505cdacb8a56289a0968fe4bd"],
  ["stack", 20, 765, 1600, "de54355720389b626fe709b2173c9e456aa2afc986aadce959a618d92edb301c"],
  ["stack", 40, 1505, 3360, "ec8b147e20723cdbd254acfa1f494174139d2083a7f268723e7235a0400817c0"],
  ["stack", 80, 2455, 6400, "f7085648a2aa832a58410931289766eea0d10fc83c4b828ff8ea6dca50bb921f"],
  ["bank", 20, 652, 1600, "338131eb831764c522678a793e2f62c41bab851ad36104be68fadd44b939f2f6"],
  ["bank", 40, 1049, 3200, "3528b3b5b104f6c9469ab71db1288dfa9c5bf0a1666738c472ef54033f48a77a"],
  ["bank", 80, 1845, 6400, "82abf7139b096042e800899ccd40bdb17c8e41566cad66c8509ec8670c9036cd"],
  ["factory", 1, 4196, 101270 / 9, "7cb181e64942f17ba1316281afc2148b9ea53e33744d5af481bcf7ce18e0f1ee"],
  ["factory", 2, 7347, 202540 / 9, "fbab7a60081077b1aeb62189a372cc7688790d7ca880d8e7d495ee56c97180cb"],
  ["factory", 6, 19951, 61269.00098313544, "b82a34fee03723bbbf67cd1bcab7e440e7495c2645f21e27aea52ee39c6a0e05"],
] as const) {
  it(`${packing} ${size}: matches the original geometry and modelled delivery`, () => {
    const r = (packing === "factory" ? kelpFactoryV2(size) : kelpSmokerStation({ packing, smokers: size })).resolve();
    assert.equal(r.blocks.size, blocks);
    assert.equal(geometry(r), digest);
    assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
    const stored = analyzeFlow(r).storedPerHour["minecraft:dried_kelp_block"]!;
    assert.ok(Math.abs(stored - rate) < 1e-6, `expected ${rate}/h, got ${stored}/h`);
  });
}
