import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type Vec3, assembly, component, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import {
  Chest, HopperLine, ServerAssembly, SupplyChest, cactusGrowthPerHour, donutGuess,
  parseServerProfile, serverPreflight, vanilla, withSettings,
} from "./index.js";

describe("server profiles", () => {
  it("uses the supplied settings when building components and keeps the assumptions visible", () => {
    const env = parseServerProfile(JSON.parse(`{
      "base": "paperDefaults", "id": "test-world", "simulationDistance": 5,
      "hopperTransferTicks": 12, "hopperAmount": 2, "growthModifiers": {"cactus": 150},
      "notes": ["Synthetic fixture"]
    }`));
    assert.equal(env.platform, "paper");
    assert.match(env.notes[0]!, /Assumed from .*randomTickSpeed/);
    assert.doesNotMatch(env.notes[0]!, /hopper|simulationDistance/);
    assert.equal(env.notes[1], "Synthetic fixture");
    assert.deepEqual(parseServerProfile(JSON.parse(JSON.stringify(env))), env);
    const farm = new ServerAssembly("line", { env, afkSpot: [0, 3, 0] });
    farm.add(SupplyChest).to(HopperLine).to(Chest);
    const resolved = farm.resolve();
    assert.equal(analyzeFlow(resolved).storedPerHour["minecraft:cobblestone"], 12_000);
    assert.equal(cactusGrowthPerHour(env), 1.5 * cactusGrowthPerHour(vanilla));
    assert.ok(runChecks(resolved).some((d) => d.code === "server-profile" && d.message.includes("Synthetic fixture")));
  });

  it("keeps Donut a guess and uses overrides without stale claims or changes to the preset", () => {
    const env = parseServerProfile("donutGuess");
    assert.match(env.notes.join(" "), /Not measured/);
    const custom = withSettings(env, { id: "trial", simulationDistance: 6, growthModifiers: { cactus: 200 } });
    assert.equal(donutGuess.simulationDistance, 4);
    assert.equal(custom.simulationDistance, 6);
    assert.doesNotMatch(custom.notes.join(" "), /distance 4/);
    const slower = withSettings(custom, { id: "slower", growthModifiers: { wheat: 50 }, randomTickSpeed: 0 });
    assert.deepEqual(slower.growthModifiers, { cactus: 200, wheat: 50 });
    assert.match(slower.notes[0]!, /Before overriding .*randomTickSpeed:/);
    assert.equal(cactusGrowthPerHour(slower), 0);
    assert.deepEqual(donutGuess.growthModifiers, {});
  });

  it("rejects incomplete or mistyped profiles rather than silently using vanilla", () => {
    const bad = (change: object, needle: RegExp) => assert.throws(() => parseServerProfile({ base: "paperDefaults", id: "x", ...change }), needle);
    assert.throws(() => parseServerProfile({ id: "x" }), /minecraft/);
    assert.throws(() => parseServerProfile("constructor"), /preset/);
    bad({ base: "__proto__" }, /preset/);
    bad({ id: " " }, /id/);
    bad({ hopperAmmount: 2 }, /hopperAmmount/);
    bad({ platform: "donut" }, /platform/);
    bad({ minecraft: "26.1.2" }, /together/);
    bad({ minecraft: "26.3", dataVersion: 4790 }, /5023/);
    bad({ notes: ["ok", false] }, /notes/);
    bad({ growthModifiers: null }, /growthModifiers/);
    bad({ growthModifiers: { "cactus-modifier": 100 } }, /cactus-modifier/);
    bad({ growthModifiers: { cactus: -20 } }, /growthModifiers.cactus/);
    bad({ growthModifiers: JSON.parse('{"__proto__":50}') }, /__proto__/);
    bad({ randomTickSpeed: -1 }, /randomTickSpeed/);
    bad({ hopperTransferTicks: 0 }, /hopperTransferTicks/);
    bad({ hopperAmount: "2" }, /hopperAmount/);
    bad({ simulationDistance: 3.5 }, /simulationDistance/);
    bad({ simulationDistance: Infinity }, /simulationDistance/);
  });
});

describe("single-player preflight", () => {
  const stone = B.of("minecraft:stone");
  const farm = (...cells: Vec3[]) => assembly("farm", (f) => {
    for (const cell of cells) f.block(stone).at(cell);
  }, { env: donutGuess }).resolve();

  it("checks actual chunks including negative corners, height extremes and the origin offset", () => {
    const a = farm([-64, 0, -64], [79, 300, 79], [78, 4, 79]);
    const r = serverPreflight(a, { afkSpot: [0, 20, 0] });
    assert.equal(r.basis, "estimate");
    assert.equal(r.chunks, 2);
    assert.equal(r.uncoveredChunks, 0);
    assert.equal(r.requiredDistance, 4);
    assert.ok(r.diagnostics.some((d) => d.code === "chunk-alignment"));
    const world = { afkSpot: [0, 20, 0] as const, simulationDistance: 3 };
    assert.equal(serverPreflight(a, world).uncoveredChunks, 2);
    assert.throws(() => serverPreflight(a, { simulationDistance: 0 }), /simulationDistance/);
    const shifted = serverPreflight(a, { origin: [-1, 0, -1], afkSpot: [0, 20, 0] });
    assert.deepEqual(shifted.afkChunk, [-1, -1]);
    assert.equal(shifted.requiredDistance, 5);
    assert.equal(shifted.minimumDistance, 5);
    assert.equal(shifted.uncoveredChunks, 1);
    assert.match(shifted.diagnostics.find((d) => d.code === "simulation-distance")!.message, /No single spot/);
  });

  it("uses a nested rotated player viewpoint and reports the failing instance in runChecks", () => {
    const seat = component({ name: "Seat" }, (c) => c.viewpoint([0, 0, -2], "player"));
    const f = new ServerAssembly("farm", { env: donutGuess });
    f.viewpoint([0, 0, 0], "operator");
    f.add(seat).rotated(1).at([14, 2, 0]);
    f.block(stone).at([-49, 0, 0]);
    f.block(stone).at([17, 0, 0]);
    const a = f.resolve();
    const r = a.preflight;
    assert.equal(r.afkSource, "viewpoint");
    assert.deepEqual(r.afkSpot, [16, 2, 0]);
    assert.equal(r.requiredDistance, 5);
    assert.equal(r.minimumDistance, 3);
    const missed = runChecks(a).filter((d) => d.code === "simulation-distance");
    assert.equal(missed.length, 1);
    assert.equal(missed[0]!.severity, "error");
    assert.deepEqual(missed[0]!.at, [-49, 0, 0]);
    assert.deepEqual(missed[0]!.instances, ["farm"]);
    assert.equal(serverPreflight(a, { afkSpot: [-0.5, 1, 0] }).uncoveredChunks, 0);
  });

  it("counts reserved paths and ports, without assuming several players are online", () => {
    const a = assembly("crossing", (c) => {
      c.keepClear([-65, 0, 0]);
      c.input("in", [80, 0, 0]);
      c.viewpoint([-65, 0, 0], "player");
      c.viewpoint([80, 0, 0], "player");
    }, { env: donutGuess }).resolve();
    const r = serverPreflight(a);
    assert.equal(r.afkSource, "suggested");
    assert.ok(r.diagnostics.some((d) => d.code === "afk-suggested" && d.severity === "warning"));
    assert.equal(r.chunks, 2);
    assert.equal(r.uncoveredChunks, 2);
  });

  it("finds the minimum radius without a marked spot over all within-chunk alignments", () => {
    const a = farm([-68, 0, -1], [70, 0, 32]);
    for (let x = 0; x < 16; x++) {
      const r = serverPreflight(a, { origin: [x, 0, 0] });
      const distances = Array.from({ length: 15 }, (_, i) =>
        Math.max(Math.abs(Math.floor((x - 68) / 16) - (i - 7)), Math.abs(Math.floor((x + 70) / 16) - (i - 7))));
      assert.equal(r.afkSource, "suggested");
      assert.equal(r.requiredDistance, Math.min(...distances));
      assert.equal(r.minimumDistance, r.requiredDistance);
    }
    assert.throws(() => serverPreflight(a, { origin: [0, 0, 0.5] }), /origin/);
    assert.throws(() => serverPreflight(a, { afkSpot: [0, NaN, 0] }), /afkSpot/);
  });
});
