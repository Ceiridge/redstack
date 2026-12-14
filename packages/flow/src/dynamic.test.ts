import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, component, hopperItemsPerHour, VANILLA_26_3 } from "@redstack/core";
import { analyzeFlow, dynamicFlowFromAssembly, simulateFlow, type DynamicFlow } from "./index.js";

const lane = { id: "lane", from: "feed", to: "chest", delayTicks: 2 };
const feed = { id: "feed", capacity: 8 };
const chest = { id: "chest", capacity: 2, storage: true };

describe("event-driven transport", () => {
  it("reserves the last slots, reports work in transit and recovers after a drain", () => {
    const model: DynamicFlow = {
      buffers: [{ ...feed, initial: 4 }, chest],
      links: [{ ...lane, stalls: [{ fromTick: 0, untilTick: 2 }] }],
      drains: [{ buffer: "chest", atTick: 8, amount: 2 }],
    };
    const early = simulateFlow(model, 4);
    assert.equal(early.delivered, 0);
    assert.equal(early.balance.inFlight, 2);
    assert.equal(early.buffers.get("chest")!.reserved, 2);
    assert.equal(early.drainedAtTick, undefined);
    const full = simulateFlow(model, 8);
    assert.equal(full.buffers.get("chest")!.firstFullTick, 5);
    assert.equal(full.links.get("lane")!.blockedTicks, 4);
    assert.equal(full.buffers.get("feed")!.stock, 2);
    const final = simulateFlow(model, 12);
    assert.equal(final.links.get("lane")!.stalledTicks, 2);
    assert.equal(final.links.get("lane")!.blockedTicks, 4);
    assert.equal(final.firstDeliveryTick, 4);
    assert.equal(final.lastDeliveryTick, 11);
    assert.equal(final.delivered, 4);
    assert.equal(final.deliveredPerHour, 24_000);
    assert.equal(final.drainedAtTick, 11);
    assert.deepEqual(final.balance, { initial: 4, injected: 0, buffered: 2, inFlight: 0, drained: 2, spilled: 0, despawned: 0 });
  });

  it("skips idle and blocked time and wakes upstream on the same tick as a downstream departure", () => {
    const late = 1_000_000_000;
    const report = simulateFlow({
      buffers: [{ ...feed, initial: 1 }, { id: "mid", capacity: 1, initial: 1 }, chest],
      links: [
        { ...lane, to: "mid" },
        { ...lane, id: "out", from: "mid", stalls: [{ fromTick: 0, untilTick: late }] },
      ],
    }, late + 5);
    assert.equal(report.drainedAtTick, late + 4);
    assert.equal(report.links.get("lane")!.blockedTicks, late);
    assert.equal(report.links.get("out")!.stalledTicks, late);
    assert.ok(report.eventTicks < 10);
  });

  it("distinguishes a spill on arrival from input overflow and keeps initial storage out of delivery", () => {
    const report = simulateFlow({
      buffers: [feed, { ...chest, initial: 1 }],
      links: [{ ...lane, onFull: "spill", batch: 4, everyTicks: 2 }],
      inputs: [{ buffer: "feed", amount: 10 }],
    }, 5);
    assert.equal(report.buffers.get("feed")!.spilled, 2);
    assert.equal(report.links.get("lane")!.spilled, 7);
    assert.equal(report.buffers.get("chest")!.spilled, 7);
    assert.equal(report.delivered, 1);
    assert.deepEqual(report.balance, { initial: 1, injected: 10, buffered: 2, inFlight: 0, drained: 0, spilled: 9, despawned: 0 });
  });

  it("expires only the remaining FIFO stock before a simultaneous drain", () => {
    const report = simulateFlow({
      buffers: [{ ...feed, initial: 3, despawnTicks: 3 }, { ...chest, capacity: 1 }],
      links: [lane],
      inputs: [{ buffer: "feed", atTick: 1, amount: 2 }],
      drains: [{ buffer: "chest", atTick: 3, amount: 1 }],
    }, 6);
    assert.equal(report.delivered, 2);
    assert.equal(report.buffers.get("feed")!.despawned, 3);
    assert.equal(report.links.get("lane")!.blockedTicks, 2);
    assert.equal(report.drainedAtTick, 5);
  });

  it("releases a reservation when an item expires in transit and lets a competing link use it", () => {
    const report = simulateFlow({
      buffers: [{ ...feed, initial: 2 }, { ...chest, capacity: 1 }],
      links: [
        { ...lane, despawnTicks: 2, stalls: [{ fromTick: 1, untilTick: 9 }] },
        { ...lane, id: "other" },
      ],
    }, 5);
    assert.equal(report.links.get("other")!.blockedTicks, 2);
    assert.equal(report.links.get("lane")!.despawned, 1);
    assert.equal(report.delivered, 1);
    assert.equal(report.firstDeliveryTick, 4);
    assert.equal(report.balance.despawned, 1);
  });

  it("caps concurrent transfers and drains a finite train of batches", () => {
    const model = {
      buffers: [feed, { ...chest, capacity: 16 }],
      links: [{ ...lane, delayTicks: 3, maxInFlight: 2, batch: 2 }],
      inputs: [{ buffer: "feed", amount: 3, everyTicks: 4, untilTick: 12 }],
    };
    const report = simulateFlow(model, 16);
    assert.equal(report.balance.injected, 9);
    assert.equal(report.links.get("lane")!.peakInFlight, 2);
    assert.equal(report.delivered, 9);
    assert.equal(report.drainedAtTick, 15);
  });

  it("retains fractional periods without per-transfer rounding or boundary duplicates", () => {
    for (const perHour of [1_297, 76_016, 1_000_000]) {
      const report = simulateFlow({
        buffers: [{ ...feed, capacity: perHour }], links: [],
        inputs: [{ buffer: "feed", amount: 1, everyTicks: 72_000 / perHour }],
      }, 72_000);
      assert.equal(report.balance.injected, perHour);
    }
  });

  it("rejects invalid counts, schedules and ambiguous graphs", () => {
    const model = { buffers: [feed, chest], links: [lane] };
    assert.throws(() => simulateFlow(model, 0), /durationTicks/);
    assert.throws(() => simulateFlow({ ...model, buffers: [feed, feed] }, 1), /unique buffer/);
    assert.throws(() => simulateFlow({ ...model, buffers: [feed] }, 1), /Unknown buffer/);
    assert.throws(() => simulateFlow({ ...model, buffers: [{ ...feed, initial: 9 }] }, 1), /exceeds/);
    assert.throws(() => simulateFlow({ ...model, links: [{ ...lane, delayTicks: 0 }] }, 1), /delayTicks/);
    assert.throws(() => simulateFlow({ ...model, links: [{ ...lane, everyTicks: 0 }] }, 1), /everyTicks/);
    assert.throws(() => simulateFlow({ ...model, inputs: [{ buffer: "feed", amount: 0.1 }] }, 1), /amount/);
  });
});

describe("resolved dynamic flow", () => {
  it("resolves nested ports, applies the tightest pass limit and reaches the static rate after startup", () => {
    const Pipe = component({ name: "Pipe" }, c => {
      const hopper = c.block(B.hopper().outputTo("forward"));
      c.input("in", hopper);
      c.output("out", hopper.neighbor("forward"));
      c.passes("in", "out", hopperItemsPerHour(c.env), "game-mechanic");
      c.limit("in", "out", 18_000, "estimate", "shared service");
    });
    const Row = component({ name: "Row" }, c => {
      const pipe = c.add(Pipe);
      c.expose("in", pipe.port("in"));
      c.expose("out", pipe.port("out"));
    });
    const a = assembly("t", f => {
      const row = f.add(Row);
      f.output("crop", [0, 0, 0], { item: "cactus", rate: { perHour: 36_000, basis: "estimate" } });
      f.connect(f.port("crop"), row.port("in"));
      f.receive("sink", [0, 0, -1], [row.port("out")], 50);
    }, { env: { ...VANILLA_26_3, hopperTransferTicks: 2 } }).resolve();
    const model = dynamicFlowFromAssembly(a, { inputUntilTick: 40 });
    assert.deepEqual(model.diagnostics, []);
    assert.equal(model.item, "cactus");
    assert.ok(model.bases.has("game-mechanic"));
    assert.equal(model.links.find(l => l.from.endsWith("Pipe#1.in"))?.everyTicks, 4);
    const report = simulateFlow(model, 80);
    assert.equal(report.basis, "estimate");
    assert.equal(report.delivered, 20);
    assert.equal(report.firstDeliveryTick, 3);
    assert.equal(report.drainedAtTick, 79);
    assert.equal(report.deliveredPerHour, analyzeFlow(a).storedPerHour.cactus);
  });

  it("treats external supply as a transfer limit and uses the declared storage size", () => {
    const a = assembly("t", f => {
      f.input("chest", [0, 0, 0]);
      f.stores("chest", 2, "estimate");
      f.supply("load", [0, 0, 0], f.port("chest"), "stone", 9_000);
    }).resolve();
    const empty = dynamicFlowFromAssembly(a);
    assert.equal(empty.diagnostics[0]?.code, "dynamic-external");
    assert.equal(simulateFlow(empty, 100).delivered, 0);
    const model = dynamicFlowFromAssembly(a, { initial: { "t.load": 5 } });
    const report = simulateFlow(model, 100);
    assert.equal(report.lastDeliveryTick, 9);
    assert.equal(report.delivered, 2);
    assert.equal(report.buffers.get("t.load")!.stock, 3);
    assert.equal(report.links.get("t.load->t.chest")!.blockedTicks, 84);
    assert.throws(() => dynamicFlowFromAssembly(a, { initial: { typo: 4 } }), /typo/);
  });

  it("reports closed routes and accounts for consumption separately from delivery", () => {
    const make = (rate: number) => dynamicFlowFromAssembly(assembly("t", f => {
      f.input("tools", [0, 0, 0]);
      f.supply("load", [0, 0, 0], f.port("tools"), "shears", rate);
      f.consumes("shears", 7_200, "estimate", "wear", { port: "tools" });
    }).resolve(), { initial: { "t.load": 3 } });
    const closed = make(0);
    assert.ok(closed.diagnostics.some(d => d.code === "dynamic-closed"));
    assert.equal(simulateFlow(closed, 100).buffers.get("t.load")!.stock, 3);
    const open = simulateFlow(make(72_000), 21);
    assert.equal(open.balance.drained, 2);
    assert.equal(open.buffers.get("t.tools")!.stock, 1);
    assert.equal(open.delivered, 0);
  });

  it("does not invent output for a converter with no input", () => {
    const a = assembly("t", f => {
      f.input("feed", [0, 0, 0]);
      f.output("out", [0, 0, 1]);
      f.converts("feed", "out", { input: "cactus", output: "dye", maxPerHour: 100 }, "estimate");
    }).resolve();
    const model = dynamicFlowFromAssembly(a);
    assert.equal(simulateFlow(model, 72_000).byItem.dye!.produced, 0);
    assert.equal(model.diagnostics[0]?.code, "dynamic-dead-end");
  });
});
