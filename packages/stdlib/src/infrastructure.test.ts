import assert from "node:assert/strict";
import { it } from "node:test";
import { VANILLA_26_3, assembly, groupCells, key, mirrored, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { BulkIntake, Chest, DoubleChest, atPorts, boxStream, emptyBoxLane, packingLine, stockLevels, supplyLanes } from "./index.js";

const item = "minecraft:paper";

it("counts the machine's own stock before adding complete tiers", () => {
  const column = { perHour: 96, stack: 16, baseSlots: 6, slotsPerLevel: 12, multiple: 2 };
  assert.equal(stockLevels({ ...column, hours: 1 }), 0);
  assert.equal(stockLevels({ ...column, hours: 1, minimum: 1 }), 2);
  assert.equal(stockLevels({ ...column, hours: 5 }), 2);
  assert.equal(stockLevels({ ...column, hours: 5.01 }), 4);
  assert.throws(() => stockLevels({ ...column, hours: Infinity }), /stock/);
});

it("feeds both halves of a rotated mirrored receiver and catches the overflow", () => {
  const r = assembly("paper-stock", f => {
    const chest = atPorts(f.add(mirrored(DoubleChest), { item }, "receiver"), [13, 5, -4], 2);
    assert.deepEqual(chest.port("in", 1).at, [14, 5, -4]);
    assert.throws(() => chest.port("in", 2), /no cell/);
    const { drops, overflow } = supplyLanes(f, {
      paper: { item, perHour: 12_000, targets: [chest.port("in"), chest.port("in", 1)], entry: "north", mirror: true },
    }, { lead: 4, floor: -5 });
    f.group("intake", drops.paper);
    f.group("overflow", overflow);
  }).resolve();
  assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
  assert.equal(analyzeFlow(r).storedPerHour[item], 12_000);
  assert.deepEqual(groupCells(r, "intake"), [[5, -3, -3]]);
  assert.deepEqual(groupCells(r, "overflow"), [[16, 3, 0]]);
  for (const x of [13, 14]) assert.equal(r.blocks.get(`${x},6,-4`)?.block.props.facing, "down");
  assert.equal(r.blocks.get("16,3,0")?.block.id, "minecraft:chest");
});

it("rejects a fixed tap or filling hopper that cannot carry its demand on this server", () => {
  const env = { ...VANILLA_26_3, hopperTransferTicks: 16 };
  const perHour = 4501;
  assert.throws(() => assembly("slow-tap", f => {
    const chest = atPorts(f.add(Chest), [2, 0, 0]);
    supplyLanes(f, { paper: { item, perHour, targets: [chest.port("in")], entry: "south" } }, { lead: 4, floor: -5 });
  }, { env }), /enough taps/);
  assert.throws(() => assembly("slow-feed", f => {
    const from = atPorts(f.add(BulkIntake, { item, perHour }), [0, 0, 1]).port("out");
    packingLine(f, { item, hours: 1, at: [0, 0, 0], feeds: [{ from, perHour }], delivery: "local" });
  }, { env }), /4500/);
});

it("adds a second chest half only when a shift crosses 27 boxes", () => {
  const build = (hours: number) => assembly("paper-boxes", f => {
    const perHour = 4 * 1728;
    const from = atPorts(f.add(BulkIntake, { item, perHour }), [0, 0, 1]).port("out");
    packingLine(f, { item, hours, at: [0, 0, 0], feeds: [{ from, perHour }], delivery: "local" });
  }).resolve();
  for (const [hours, halves] of [[6.75, 1], [6.76, 2]] as const) {
    const r = build(hours);
    assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
    assert.equal(analyzeFlow(r).storedPerHour[item], 4 * 1728);
    for (const group of ["boxChests", "delivered"]) assert.equal(groupCells(r, group).length, halves);
  }
  assert.throws(() => build(14), /56 box slots/);
});

it("uses the game stack size for returns and rejects a lift that lacks storage", () => {
  const build = (hours: number) => assembly("pearls", f => {
    const item = "minecraft:ender_pearl";
    const perHour = 27 * 16;
    const from = atPorts(f.add(BulkIntake, { item, perHour }), [0, 0, 1]).port("out");
    const line = packingLine(f, { item, hours, at: [0, 0, 0], feeds: [{ from, perHour }],
      delivery: { column: [0, 4], chest: [-2, 8, 4] } });
    assert.equal(line.plan.boxesPerHour, 1);
  }).resolve();
  const r = build(27);
  assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
  assert.deepEqual(groupCells(r, "delivered"), [[-2, 8, 4]]);
  assert.deepEqual(groupCells(r, "shaftTop"), [[0, 8, -1]]);
  assert.throws(() => build(28), /28 box slots/);
});

it("counts partial boxes per loader and moves ice joints away from falling boxes", () => {
  const r = assembly("paper-collector", f => {
    // At 26.25 and 27.25 boxes the combined count rounds to 54, but the two lines need 55.
    const lines = [0, 6].map(x => {
      const perHour = (x ? 27.25 : 26.25) * 1728 / 6;
      const from = atPorts(f.add(BulkIntake, { item, perHour }), [x, 0, 1]).port("out");
      return packingLine(f, { item, hours: 6, at: [x, 0, 0], feeds: [{ from, perHour }], delivery: "stream" });
    });
    boxStream(f, lines, { endX: -9 });
    supplyLanes(f, { empty: emptyBoxLane(lines, "north") }, { lead: 4, floor: -9 });
  }).resolve();
  assert.deepEqual(runChecks(r).filter(d => d.severity === "error"), []);
  assert.equal(analyzeFlow(r).storedPerHour[item], 53.5 * 1728 / 6);
  assert.equal(groupCells(r, "delivered").length, 4);
  assert.deepEqual(groupCells(r, "emptyBoxTaps"), [[0, 2, -1], [6, 2, -1]]);
  for (const p of groupCells(r, "boxExit")) {
    const floor = key([p[0], p[1] - 2, p[2]]);
    assert.equal(r.blocks.get(floor)?.block.role, "floor");
  }
});
