import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembly, B, component } from "@redstack/core";
import { dynamicFlowFromAssembly, simulateFlow, type DynamicFlow, type DynamicRecipe } from "./index.js";

describe("installed production lines", () => {
  it("uses the installed fuel inventory, prepays coal and restarts on refill", () => {
    const coal = "minecraft:coal";
    const Bin = component({ name: "Bin" }, c => {
      const bin = c.block(B.chest().containing([coal, 1]));
      c.group("stock", bin);
      c.contract({ startup: "Fill the chest.", full: "hold",
        endpoints: { stock: { role: "fuel", item: coal, slots: 27 } } });
      c.output("out", bin.down, { item: coal, external: true, rate: { perHour: 9000, basis: "estimate" } });
    });
    const kiln = assembly("kiln", f => {
      f.input("fuel", [0, 0, 0]);
      f.add(Bin).attach("out", f.port("fuel"));
      f.input("raw", [0, 1, 1]);
      f.output("stone", [1, 0, 0]);
      f.crafts([{ from: "raw", item: "cobble", perCraft: 1 }, { from: "fuel", item: coal, perCraft: 1 / 8 }],
        "stone", { output: "stone", maxCraftsPerHour: 360 }, "estimate");
      f.receive("chest", [1, 0, 0], [f.port("stone")], 64);
    }).resolve();
    const model = dynamicFlowFromAssembly(kiln, { initial: { "kiln.raw": 10 } });
    const source = model.buffers.find(b => b.id === "Bin#1.out")!;
    assert.equal(source.capacity, 27 * 64);
    assert.equal(source.initial, 1);
    assert.equal(model.item, undefined);
    const cold = dynamicFlowFromAssembly(kiln, { initial: { "kiln.raw": 10, "Bin#1.out": 0 } });
    assert.equal(simulateFlow(cold, 3000).delivered, 0);
    const one = simulateFlow(model, 3000);
    assert.equal(one.byItem.stone!.delivered, 8);
    assert.equal(one.byItem.cobble!.buffered, 2);
    assert.equal(one.byItem[coal]!.consumed, 1);
    assert.equal(one.recipes[model.recipes[0]!.id]!.starvedTicks, 1400);
    const refill = simulateFlow({ ...model, inputs: [{ buffer: source.id, atTick: 3000, amount: 1 }] }, 3300);
    assert.equal(refill.byItem.stone!.delivered, 10);
    assert.equal(refill.byItem[coal]!.consumed, 2);
    assert.equal(refill.lastDeliveryTick, 3203);
    assert.equal(refill.drainedAtTick, 3203);
  });

  it("applies the binding limit and packs two products into one installed chest", () => {
    const carving = assembly("carve", f => {
      f.input("raw", [0, 0, 0]);
      f.output("cut", [1, 0, 0]);
      f.output("drops", [1, 0, 0]);
      f.converts("raw", "cut", { input: "pumpkin", output: "carved", maxPerHour: 9000,
        byproducts: [{ to: "drops", item: "seeds", perInput: 4 }] }, "estimate");
      f.limit("raw", "cut", 4500, "estimate", "two seed hoppers");
      const chest = f.block(B.chest()).at([1, 0, 0]);
      f.receive("delivery", chest, [f.port("cut"), f.port("drops")], 27 * 64 * 2);
      f.contract({ startup: "Empty both slots.", full: "hold", endpoints: {
        delivery: { role: "delivery", item: "carved", shared: ["seeds"], packed: true, slots: 2 },
      } });
    }).resolve();
    const model = dynamicFlowFromAssembly(carving, { initial: { "carve.raw": 3 } });
    assert.equal(model.recipes[0]!.everyTicks, 16);
    assert.equal(model.buffers.find(b => b.storage)?.itemsPerSlot, 1728);
    const report = simulateFlow(model, 35);
    assert.equal(report.drainedAtTick, 34);
    assert.equal(report.byItem.carved!.delivered, 3);
    assert.equal(report.byItem.seeds!.delivered, 12);
    assert.equal(report.buffers.get("carve.delivery")!.stock, 15);
    assert.equal(report.balance.consumed, 3);
    assert.equal(report.balance.produced, 15);
  });

  it("pools uneven feeds and allocates finite stock across two smoker outlets", () => {
    const bank = assembly("bank", f => {
      for (const p of ["west", "east", "fuel"]) f.input(p, [0, 0, 0]);
      for (const [out, share] of [["head", 0.25], ["end", 0.75]] as const) {
        f.output(out, [1, 0, 0]);
        f.crafts([{ from: "west", item: "kelp", perCraft: 4.5 }, { from: "east", item: "kelp", perCraft: 4.5 },
          { from: "fuel", item: "coal", perCraft: 9 / 8 }], out,
          { output: "block", share, maxCraftsPerHour: 80 }, "estimate");
      }
      f.receive("chest", [1, 0, 0], [f.port("head"), f.port("end")], 64);
    }).resolve();
    const model = dynamicFlowFromAssembly(bank, { initial: { "bank.west": 7, "bank.east": 29, "bank.fuel": 8 } });
    const report = simulateFlow(model, 3000);
    assert.deepEqual(model.recipes.map(r => report.recipes[r.id]!.runs), [1, 3]);
    assert.equal(report.byItem.block!.delivered, 4);
    assert.equal(report.byItem.kelp!.consumed, 36);
    assert.equal(report.byItem.coal!.consumed, 6); // each bank starts its own last coal
  });

  it("shares the tap rate across both stream inlets and sends a burst to overflow", () => {
    const stream = assembly("stream", f => {
      f.input("in", [0, 0, 0], { item: "paper" });
      f.input("drop", [1, 0, 0], { item: "paper" });
      for (const p of ["west", "east", "rest"]) f.output(p, [2, 0, 0]);
      f.splitFlow(["in", "drop"], ["west", "east"], 9000, "rest");
      f.receive("sink", [2, 0, 0], ["west", "east", "rest"].map(p => f.port(p)), 64);
    }).resolve();
    const model = dynamicFlowFromAssembly(stream, { initial: { "stream.in": 5, "stream.drop": 6 } });
    const report = simulateFlow(model, 12);
    assert.equal(report.byItem.paper!.delivered, 11);
    assert.equal(report.buffers.get("stream.rest")!.received, 7);
    assert.equal(report.buffers.get("stream.west")!.received, 2);
    assert.equal(report.buffers.get("stream.east")!.received, 2);
    assert.equal(report.drainedAtTick, 11);
  });

  it("derives a feedback loop from installed ports without manufacturing a starter item", () => {
    const cycle = assembly("loop", f => {
      f.input("logs", [0, 0, 0]);
      f.input("fuel", [1, 0, 0]);
      f.output("return", [1, 0, 0]);
      f.crafts([{ from: "logs", item: "log", perCraft: 1 }, { from: "fuel", item: "charcoal", perCraft: 1 / 8 }],
        "return", { output: "charcoal", maxCraftsPerHour: 360 }, "estimate");
      f.connect(f.port("return"), f.port("fuel"));
    }).resolve();
    const run = (starter: number) => simulateFlow(dynamicFlowFromAssembly(cycle,
      { initial: { "loop.logs": 9, "loop.fuel": starter } }), 1700);
    assert.equal(run(0).byItem.charcoal!.produced, 0);
    const report = run(1);
    assert.equal(report.buffers.get("loop.fuel")!.stock, 8);
    assert.equal(report.byItem.charcoal!.consumed, 2);
    assert.equal(report.byItem.charcoal!.delivered, 0);
  });

  it("uses a supply port's installed stock and retains one batch when a smoker runs dry", () => {
    const bank = assembly("smoker", f => {
      const bin = f.block(B.chest().containing(["kelp", 24]));
      f.input("in", bin);
      f.contract({ startup: "Stock the bin.", full: "overflow",
        endpoints: { in: { role: "supply", item: "minecraft:kelp", slots: 27 } } });
      f.input("fuel", [1, 0, 0]);
      f.output("out", [2, 0, 0]);
      f.output("overflow", [2, 0, 0]);
      f.crafts([{ from: "in", item: "minecraft:kelp", perCraft: 9 }, { from: "fuel", item: "coal_block", perCraft: 9 / 80 }],
        "out", { output: "block", maxCraftsPerHour: 80 }, "estimate");
      f.craftOverflow("in", "overflow");
      f.receive("sink", [2, 0, 0], [f.port("overflow"), f.port("out")], 64);
    }).resolve();
    const model = dynamicFlowFromAssembly(bank);
    const report = simulateFlow(model, 1000);
    assert.equal(report.byItem["minecraft:kelp"]!.delivered, 15);
    assert.equal(report.buffers.get("smoker.in")!.stock, 9);
    assert.equal(report.byItem.block!.delivered, 0);
  });
});

describe("production under backpressure", () => {
  const carve: DynamicRecipe = {
    id: "carve", everyTicks: 1, delayTicks: 3,
    inputs: [{ buffer: "raw", item: "pumpkin", amount: 1 }],
    outputs: [{ buffer: "box", item: "carved", amount: 1 }, { buffer: "box", item: "seeds", amount: 4 }],
  };
  const model: DynamicFlow = {
    buffers: [{ id: "raw", capacity: 2, initial: 2, item: "pumpkin" }, { id: "box", capacity: 8, storage: true }],
    links: [], recipes: [carve],
    drains: [{ buffer: "box", item: "seeds", amount: 2, atTick: 10 }],
  };

  it("reserves all outputs atomically, accounts for work in transit and wakes on a targeted drain", () => {
    const early = simulateFlow(model, 3);
    assert.equal(early.buffers.get("box")!.reserved, 5);
    assert.equal(early.byItem.seeds!.inFlight, 4);
    assert.equal(early.byItem.carved!.inFlight, 1);
    assert.equal(early.byItem.pumpkin!.consumed, 1);
    assert.equal(early.delivered, 0);
    const late = simulateFlow(model, 14);
    assert.equal(late.recipes.carve!.blockedTicks, 9);
    assert.equal(late.delivered, 10);
    assert.equal(late.byItem.seeds!.drained, 2);
    assert.equal(late.buffers.get("box")!.stockByItem.carved, 2);
    assert.equal(late.drainedAtTick, 13);
  });

  it("counts lost byproducts once when an unprotected output overflows", () => {
    const report = simulateFlow({ ...model, recipes: [{ ...carve, onFull: "spill" }] }, 5);
    assert.equal(report.byItem.seeds!.spilled, 2);
    assert.equal(report.byItem.seeds!.delivered, 6);
    assert.equal(report.byItem.carved!.spilled, 0);
    assert.equal(report.recipes.carve!.spilled, 2);
    assert.equal(report.balance.spilled, 2);
    assert.equal(report.delivered, 8);
  });

  it("cannot put different products in one slot, even while the first is in transit", () => {
    const r = simulateFlow({
      buffers: [{ id: "line", capacity: 10 }, { id: "box", capacity: 64, itemsPerSlot: 64, storage: true }],
      inputs: [{ buffer: "line", item: "kelp", amount: 3 }, { buffer: "line", item: "stone", amount: 5 }],
      links: [{ id: "load", from: "line", to: "box", batch: 8, delayTicks: 3 }],
      drains: [{ buffer: "box", item: "kelp", atTick: 6, amount: 3 }],
    }, 10);
    assert.equal(r.links.get("load")!.blockedTicks, 5);
    assert.equal(r.byItem.kelp!.drained, 3);
    assert.equal(r.byItem.stone!.delivered, 5);
    assert.equal(r.lastDeliveryTick, 9);
  });

  it("requires a starter, reuses charcoal as fuel and sells only the surplus", () => {
    const kiln: DynamicFlow = {
      buffers: [{ id: "logs", item: "log", capacity: 16, initial: 16 },
        { id: "fuel", capacity: 2 }, { id: "sales", capacity: 16, storage: true }],
      recipes: [{ id: "burn", everyTicks: 200, delayTicks: 200,
        inputs: [{ buffer: "logs", item: "log", amount: 1 }, { buffer: "fuel", item: "charcoal", amount: 1 / 8 }],
        outputs: [{ buffer: "fuel", item: "charcoal", amount: 1 }] }],
      links: [{ id: "surplus", from: "fuel", to: "sales", keep: 1, delayTicks: 8 }],
    };
    const cold = simulateFlow(kiln, 1_000_000);
    assert.equal(cold.eventTicks, 1);
    assert.equal(cold.byItem.log!.consumed, 0);
    const hot = simulateFlow({ ...kiln, inputs: [{ buffer: "fuel", item: "charcoal", amount: 1 }] }, 3300);
    assert.equal(hot.byItem.charcoal!.produced, 16);
    assert.equal(hot.byItem.charcoal!.consumed, 2);
    assert.equal(hot.byItem.charcoal!.delivered, 14);
    assert.equal(hot.buffers.get("fuel")!.stock, 1);
    assert.equal(hot.lastDeliveryTick, 3208);
  });

  it("keeps FIFO expiry, link loss and spill separate for mixed cargo", () => {
    const report = simulateFlow({
      buffers: [{ id: "belt", capacity: 5, despawnTicks: 4 }, { id: "box", capacity: 1, storage: true }],
      inputs: [{ buffer: "belt", item: "stone", amount: 2 }, { buffer: "belt", item: "kelp", amount: 4 }],
      links: [{ id: "pick", from: "belt", to: "box", item: "kelp", delayTicks: 3, despawnTicks: 2 }],
    }, 8);
    assert.equal(report.byItem.stone!.despawned, 2);
    assert.equal(report.byItem.kelp!.spilled, 1);
    assert.equal(report.links.get("pick")!.despawned, 2);
    assert.equal(report.byItem.kelp!.despawned, 3);
    assert.equal(report.balance.despawned, 5);
    assert.equal(report.drainedAtTick, 4);
  });

  it("carries fractional yields over sub-tick runs without rounding up", () => {
    const report = simulateFlow({
      buffers: [{ id: "feed", capacity: 100, item: "meal", initial: 100 }, { id: "sink", capacity: 100, storage: true }],
      links: [], recipes: [{ id: "grow", inputs: [{ buffer: "feed", item: "meal", amount: 1 }],
        outputs: [{ buffer: "sink", item: "kelp", amount: 0.93 }], everyTicks: 0.5, delayTicks: 1 }],
    }, 51);
    assert.equal(report.byItem.meal!.consumed, 100);
    assert.equal(report.byItem.kelp!.delivered, 93);
    assert.equal(report.lastDeliveryTick, 50);
  });

  it("rejects zero-time cycles, invalid quantities and duplicate recipes", () => {
    assert.throws(() => simulateFlow({ ...model, recipes: [carve, carve] }, 1), /unique recipe/);
    assert.throws(() => simulateFlow({ ...model, recipes: [{ ...carve, delayTicks: 0 }] }, 1), /delayTicks/);
    assert.throws(() => simulateFlow({ ...model, recipes: [{ ...carve, inputs: [] }] }, 1), /inputs/);
    assert.throws(() => simulateFlow({ ...model, recipes: [{ ...carve,
      outputs: [{ ...carve.outputs[0]!, amount: -1 }] }] }, 1), /amount/);
  });
});
