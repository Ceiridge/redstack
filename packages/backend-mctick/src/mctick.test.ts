import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { B, assembly, component } from "@redstack/core";
import { scenario } from "@redstack/testing";
import { McTickBackend, defaultBinary, poweredState, toStructureSnbt } from "./index.js";

const Supply = component({ name: "Supply" }, (c) => {
  const chest = c.block(B.chest());
  c.output("out", chest.down, { item: "minecraft:stone", external: true, rate: { perHour: 1e6, basis: "estimate" } });
});
const Store = component({ name: "Store" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 27 * 64, "game-mechanic");
});
const farm = () =>
  assembly("route", (f) => {
    const a = f.add(Supply).at([-3, 2, 0]);
    const b = f.add(Store).at([2, 0, 1]);
    f.route(a.port("out"), b.port("in"));
  }).resolve();

describe("structure SNBT", () => {
  it("shifts the design to a non-negative frame, fills containers, adds ground", () => {
    const { snbt, offset } = toStructureSnbt(farm(), { items: [{ at: [-3, 2, 0], item: "minecraft:stone", count: 130 }], ground: -1 });
    assert.deepEqual(offset, [-4, -1, -1]);
    assert.match(snbt, /Items: \[\{Slot: 0b, id: "minecraft:stone", count: 64\}, \{Slot: 1b, id: "minecraft:stone", count: 64\}, \{Slot: 2b, id: "minecraft:stone", count: 2\}\]/);
    assert.match(snbt, /Name: "minecraft:stone"/);
    assert.ok(!/pos: \[-/.test(snbt), "no negative positions");
  });
});

describe("signal states", () => {
  it("reads powered and lit from a block state", () => {
    assert.equal(poweredState("minecraft:iron_trapdoor[open=true,powered=true]"), true);
    assert.equal(poweredState("minecraft:iron_trapdoor"), false);
    assert.equal(poweredState("minecraft:redstone_wall_torch[facing=east,lit=true]"), true);
    assert.equal(poweredState("minecraft:repeater[delay=1,facing=west,locked=false,powered=false]"), false);
  });
});

describe("mc-tick binary path", () => {
  it("names the Windows binary with .exe, so the tests find it there", () => {
    if (process.env["REDSTACK_MCTICK"]) return;
    assert.match(defaultBinary("win32"), /redstack-mctick\.exe$/);
    assert.match(defaultBinary("linux"), /redstack-mctick$/);
  });
});

describe("mc-tick backend", { skip: !existsSync(defaultBinary()) && "native tool not built (pnpm mctick:build)" }, () => {
  it("moves items through a routed hopper chain at hopper speed", async () => {
    const s = scenario(farm(), {
      durationTicks: 2400,
      warmupTicks: 200,
      sampleEveryTicks: 400,
      actions: [{ type: "insert", at: [-3, 2, 0], item: "minecraft:stone", count: 27 * 64 }],
      expectations: [{ type: "matches-flow-model", tolerance: 0.01 }, { type: "no-ground-items" }],
    });
    const r = await new McTickBackend().run(s);
    assert.ok(r.passed, JSON.stringify(r.expectations));
    assert.equal(r.summary["minecraft:stone"]?.mean, 9_000);
  });

  it("drops stacks as item entities: a hopper takes 5 at once, then passes 1 item per 8 game ticks; the rest despawns at age 6,000", async (t) => {
    const r = assembly("catch", (f) => {
      f.add(Store).at([0, 0, 0]);
      f.block(B.hopper().outputTo("down")).at([0, 1, 0]);
    }).resolve();
    const s = scenario(r, {
      durationTicks: 6_100,
      sampleEveryTicks: 100,
      actions: [{ type: "drop", at: [0, 2, 0], item: "minecraft:stone", count: 30 * 64 }],
      measure: { containers: [[0, 0, 0], [0, 1, 0]], items: ["minecraft:stone"] },
    });
    let report;
    try {
      report = await new McTickBackend().run(s);
    } catch (e) {
      // A tool built before the drop action: rebuild it
      if (/unknown variant `drop`/.test(String(e))) return t.skip("native tool without the drop action: pnpm mctick:build");
      throw e;
    }
    const run = report.runs[0]!;
    const stored = (tick: number) => run.samples.find((x) => x.tick === tick)!.stored["minecraft:stone"]!;
    // Five whole stacks within the first 40 game ticks (one per 8-tick cooldown), then the hopper's own pace
    assert.ok(stored(100) >= 5 * 64 && stored(100) <= 5 * 64 + 13, `after 100 ticks: ${stored(100)}`);
    // Then it tops its slots up from the next stack entity (a partial take, no cooldown) as fast as it passes items
    // on: 5 stacks + 750 items by tick 6,000, 16.7 stacks; after that no stack is left to take
    assert.ok(Math.abs(stored(6_000) - (5 * 64 + 6_000 / 8)) <= 2, `after 6,000 ticks: ${stored(6_000)}`);
    assert.equal(stored(6_100), stored(6_000), "a stack entered after the despawn");
    assert.equal(run.events.filter((e) => e.type === "ground-items").length, 0, "every stack the hopper did not take despawned");
  });

  it("refuses blocks the engine does not model, by name", async () => {
    const Cactus = component({ name: "Cactus" }, (c) => void c.block(B.cactus()).above(c.block(B.of("minecraft:sand"))));
    const s = scenario(assembly("c", (f) => void f.add(Cactus)).resolve(), { durationTicks: 20 });
    await assert.rejects(new McTickBackend().run(s), /minecraft:cactus/);
  });

  it("traces levels tick by tick: a torch turns off two game ticks after its block is powered", async () => {
    const a = assembly("torch", (f) => {
      f.block(B.stone()).at([0, 0, 0]);
      f.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([0, 1, 0]);
      f.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true })).at([1, 0, 0]);
      f.block(B.of("minecraft:iron_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([2, 0, 0]);
    }).resolve();
    const [samples] = await new McTickBackend().traceSignals([
      { assembly: a, before: [{ flip: [], waitTicks: 10 }], flip: [[0, 1, 0]], ticks: [0, 1, 2, 3], probes: [[1, 0, 0], [2, 0, 0]] },
    ]);
    assert.deepEqual(samples!.map((s) => s.powered), [[true, true], [true, true], [false, false], [false, false]]);
  });
});

describe("mc-tick limits", () => {
  const withBox = (items: boolean) =>
    scenario(assembly("box", (f) => {
      const box = B.of("minecraft:shulker_box", { facing: "up" });
      f.block(items ? box.containing(["minecraft:stone", 64]) : box).at([0, 0, 0]);
    }).resolve(), { durationTicks: 20, warmupTicks: 0, sampleEveryTicks: 20, actions: [] });
  it("runs designs with empty shulker boxes and refuses boxes with contents", () => {
    const b = new McTickBackend();
    assert.ok(!b.unsupported(withBox(false)).some((w) => /shulker/.test(w)));
    assert.ok(b.unsupported(withBox(true)).some((w) => /shulker/.test(w)));
  });
});
