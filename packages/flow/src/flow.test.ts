import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, component } from "@redstack/core";
import { analyzeFlow, requiredInputs } from "./index.js";

const Src = component({ name: "Src", params: { rate: 100 } }, (c, { rate }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.output("out", h.neighbor("forward"), { item: "minecraft:stone", rate: { perHour: rate, basis: "game-mechanic" } });
});

const Pipe = component({ name: "Pipe", params: { max: 50 } }, (c, { max }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.input("in", h);
  c.output("out", h.neighbor("forward"));
  c.passes("in", "out", max, "game-mechanic");
});

const Store = component({ name: "Store" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 1000, "game-mechanic");
});

const ItemSrc = component({ name: "ItemSrc", params: { item: "minecraft:stone", rate: 100 } }, (c, { item, rate }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.output("out", h.neighbor("forward"), { item, rate: { perHour: rate, basis: "game-mechanic" } });
});

/** Two cobblestone sides, one planks side: 4 cobblestone + 3 planks per craft */
const Recipe = component({ name: "Recipe", params: { max: 1000 } }, (c, { max }) => {
  const a = c.block(B.hopper().outputTo("down")).at([0, 0, 0]);
  const b = c.block(B.hopper().outputTo("down")).at([2, 0, 0]);
  const d = c.block(B.hopper().outputTo("down")).at([4, 0, 0]);
  c.input("a", a);
  c.input("b", b);
  c.input("d", d);
  c.output("out", [6, 0, 0]);
  c.crafts(
    [
      { from: "a", item: "minecraft:cobblestone", perCraft: 2 },
      { from: "b", item: "minecraft:cobblestone", perCraft: 2 },
      { from: "d", item: "minecraft:oak_planks", perCraft: 3 },
    ],
    "out",
    { output: "minecraft:piston", maxCraftsPerHour: max },
    "game-mechanic",
  );
});

describe("flow model", () => {
  it("counts a shared ingredient only once and returns unsmoked items when fuel runs short", () => {
    const make = (fuel: number, share = 0.25) => assembly("kiln", f => {
      for (const [k, n] of [["kelp", 900], ["coal", fuel]] as const) {
        f.input(k, [0, 0, 0]);
        f.supply(`${k}Input`, [0, 0, 0], f.port(k), k, n);
      }
      for (const [out, fraction] of [["a", 0.75], ["b", share]] as const) {
        f.output(out, [0, 0, 0]);
        f.crafts([{ from: "kelp", item: "kelp", perCraft: 9 }, { from: "coal", item: "coal", perCraft: 1 }],
          out, { output: "block", share: fraction, maxCraftsPerHour: 100 }, "estimate");
      }
      f.output("rest", [0, 0, 0]);
      f.craftOverflow("kelp", "rest");
      f.receive("sink", [0, 0, 0], ["a", "b", "rest"].map(k => f.port(k)), 1000);
    }).resolve();
    for (const fuel of [0, 40, 100, 200]) {
      const flow = analyzeFlow(make(fuel));
      const n = Math.min(fuel, 100);
      assert.equal(flow.storedPerHour.block, n);
      assert.equal(flow.ports.get("kiln.b")?.totalPerHour, n / 4);
      assert.equal(flow.ports.get("kiln.rest")?.totalPerHour, 900 - 9 * n);
      assert.equal(flow.convertedPerHour.coal, n);
    }
    assert.throws(() => make(100, 0.5), /100%/);
  });

  it("pools two inlets before applying the shared tap limit", () => {
    const r = assembly("stream", f => {
      for (const k of ["a", "b"]) {
        f.input(k, [0, 0, 0]);
        f.supply(`${k}Input`, [0, 0, 0], f.port(k), k, 60);
      }
      f.output("tap", [0, 0, 0]);
      f.output("end", [0, 0, 0]);
      f.splitFlow(["a", "b"], ["tap"], 100, "end");
    }).resolve();
    const flow = analyzeFlow(r);
    assert.deepEqual(flow.ports.get("stream.tap")?.items, { a: 50, b: 50 });
    assert.deepEqual(flow.ports.get("stream.end")?.items, { a: 10, b: 10 });
  });
  it("crafts at the pace of the scarcest ingredient, pooling sides with the same item", () => {
    const run = (cobble: number, planks: number, max = 1000) =>
      analyzeFlow(
        assembly("t", (f) => {
          const r = f.add(Recipe({ max })).at([0, 0, 0]);
          f.connect(f.add(ItemSrc({ item: "minecraft:cobblestone", rate: cobble })).at([0, 2, 0]).port("out"), r.port("a"));
          f.connect(f.add(ItemSrc({ item: "minecraft:cobblestone", rate: cobble })).at([2, 2, 0]).port("out"), r.port("b"));
          f.connect(f.add(ItemSrc({ item: "minecraft:oak_planks", rate: planks })).at([4, 2, 0]).port("out"), r.port("d"));
          f.connect(r.port("out"), f.add(Store).at([8, 0, 0]).port("in"));
        }).resolve(),
      );
    // 2 × 200 cobblestone = 100 crafts, 600 planks = 200 crafts → 100
    let f = run(200, 600);
    assert.equal(f.storedPerHour["minecraft:piston"], 100);
    assert.equal(f.convertedPerHour["minecraft:cobblestone"], 400);
    assert.equal(f.convertedPerHour["minecraft:oak_planks"], 300);
    assert.ok(!f.diagnostics.some((d) => d.code === "flow-dead-end"));
    // Planks are scarce now
    f = run(1000, 150);
    assert.equal(f.storedPerHour["minecraft:piston"], 50);
    // The crafter's own limit
    f = run(1000, 3000, 80);
    assert.equal(f.storedPerHour["minecraft:piston"], 80);
    assert.equal(f.bottlenecks.length, 1);
  });

  it("uses up tools at a port: no dead end, not stored, bought once from the external supplier", () => {
    const Supply = component({ name: "Supply" }, (c) => {
      const chest = c.block(B.chest());
      c.output("out", chest.down, { item: "minecraft:shears", external: true, rate: { perHour: 20, basis: "estimate" } });
    });
    const User = component({ name: "User" }, (c) => {
      c.input("tools", c.block(B.stone()), { item: "minecraft:shears" });
      c.consumes("minecraft:shears", 19, "game-mechanic", "wear", { port: "tools" });
    });
    const a = assembly("t", (f) => {
      const user = f.add(User).at([0, 0, 0]);
      f.add(Supply).attach("out", user.port("tools"));
    }).resolve();
    const flow = analyzeFlow(a);
    assert.equal(flow.diagnostics.filter((d) => d.code === "flow-dead-end").length, 0);
    assert.equal(flow.storedPerHour["minecraft:shears"] ?? 0, 0);
    assert.equal(requiredInputs(flow)["minecraft:shears"], 19);
  });

  it("lets the lowest limit bind, reports every reason, and sends byproducts at the same pace", () => {
    const Machine = component({ name: "Machine" }, (c) => {
      c.input("in", c.block(B.hopper().outputTo("down")).at([0, 0, 0]), { item: "minecraft:pumpkin" });
      c.output("out", [0, -2, 0], { item: "minecraft:carved_pumpkin" });
      c.output("side", [2, -2, 0], { item: "minecraft:pumpkin_seeds" });
      c.converts("in", "out", { input: "minecraft:pumpkin", output: "minecraft:carved_pumpkin", maxPerHour: 6_000, byproducts: [{ to: "side", item: "minecraft:pumpkin_seeds", perInput: 4 }] }, "game-mechanic", "cycle");
      c.limit("in", "out", 4_500, "game-mechanic", "seed hoppers");
      c.limit("in", "out", 9_000, "game-mechanic", "clicks");
    });
    const a = assembly("t", (f) => {
      const m = f.add(Machine).at([0, 0, 0]);
      f.add(ItemSrc, { item: "minecraft:pumpkin", rate: 8_000 }).attach("out", m.port("in"));
      f.add(Store).attach("in", m.port("out"));
      f.add(Store).attach("in", m.port("side"));
    }).resolve();
    const flow = analyzeFlow(a);
    assert.equal(flow.storedPerHour["minecraft:carved_pumpkin"], 4_500);
    assert.equal(flow.storedPerHour["minecraft:pumpkin_seeds"], 18_000);
    assert.deepEqual(flow.limits[0]!.entries.map((e) => e.reason), ["seed hoppers", "cycle", "clicks"]);
  });

  it("finds the bottleneck and fill time", () => {
    const f = analyzeFlow(assembly("t", (a) => void a.add(Src({ rate: 200 })).to(Pipe({ max: 50 })).to(Store)).resolve());
    assert.equal(f.bottlenecks.length, 1);
    assert.equal(f.bottlenecks[0]!.utilization, 4);
    assert.equal(f.storedPerHour["minecraft:stone"], 50);
    assert.equal(f.sinks[0]!.hoursToFull, 20);
  });

  it("reports lost items", () => {
    const f = analyzeFlow(assembly("t", (a) => void a.add(Src)).resolve());
    assert.ok(f.diagnostics.some((d) => d.code === "flow-spill"));
  });

  it("flows through nested components", () => {
    const Line = component({ name: "Line" }, (c) => {
      const last = c.add(Src({ rate: 30 })).to(Pipe).to(Pipe);
      c.expose("out", last.port("out"));
    });
    const f = analyzeFlow(assembly("t", (a) => void a.add(Line).to(Store)).resolve());
    assert.equal(f.storedPerHour["minecraft:stone"], 30);
  });
});
it("shared taps conserve the input, sending only the excess to overflow", () => {
  for (const n of [10, 30]) {
    const r = assembly("taps", f => {
      f.input("in", [0, 0, 0]);
      f.supply("load", [0, 0, 0], f.port("in"), "minecraft:stone", n);
      for (const name of ["a", "b", "overflow"]) f.output(name, [0, 0, 0]);
      f.splitFlow("in", ["a", "b"], 10, "overflow");
      f.receive("sink", [0, 0, 0], ["a", "b", "overflow"].map(name => f.port(name)), 100);
    }).resolve();
    const flow = analyzeFlow(r);
    assert.equal(flow.storedPerHour["minecraft:stone"], n);
    assert.equal(flow.ports.get("taps.overflow")?.totalPerHour, Math.max(0, n - 20));
  }
});
