import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { add, bounds, key, runChecks } from "@redstack/core";
import { registry } from "@redstack/nucleation";
import { mechanicsFor } from "@redstack/mechanics";
import { analyzeFlow, requiredInputs } from "@redstack/flow";
import { toVizModel } from "@redstack/viz";
import { storagePositions } from "@redstack/testing";
import { carvingStation } from "./pumpkin-carving-station.js";
import { DEFAULT_CELLS, PUMPKINS_PER_HOUR, carvingHub, pumpkinCarvingHub, stockStacks, stockTaps } from "./pumpkin-carving-hub.js";
import { hubV2 } from "./pumpkin-carving-hub-v2.js";

describe("carving guides", () => {
  it("counts both halves of the output chest once", () => {
    const cells = storagePositions(hubV2.resolve()).map(p => p.join());
    for (const key of ["-1,1,-4", "-2,1,-4"]) assert.equal(cells.filter(k => k === key).length, 1);
  });
  for (const design of [hubV2, carvingStation]) {
    it(`${design.name}: seals both quiet sensors and links them from setup`, () => {
      const a = design.resolve();
      const sensors = [...a.blocks.values()].filter(b => b.block.id === "minecraft:calibrated_sculk_sensor");
      assert.equal(sensors.length, 2);
      const model = toVizModel(a);
      for (const { block, pos } of sensors) {
        assert.equal(block.props.waterlogged, true);
        assert.ok(model.guide![0]!.links.some(link => key(link.at) === key(pos)));
        assert.ok(model.notePins?.some(pin => [pin.at, ...(pin.also ?? [])].some(p => key(p) === key(pos))
          && pin.messages.some(m => m.includes("water bucket"))));
        for (const delta of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const) {
          const adjacent = key(add(pos, delta));
          assert.ok(a.blocks.has(adjacent), `Water can escape at ${adjacent}`);
        }
      }
      for (const side of ["2,1,-1", "4,1,1"]) assert.equal(a.blocks.get(side)?.block.role, "window");
    });
    it(`${design.name}: every link reaches a marked block and every setup container has instructions`, () => {
      const a = design.resolve();
      // The former filter lock powered the space above the seed piston after a reload.
      assert.equal(a.blocks.get("0,-3,-1")?.block.id, "minecraft:cake");
      assert.equal(a.blocks.get("1,-3,-1")?.block.props.facing, "west");
      const model = toVizModel(a);
      assert.equal(model.guide?.length, 3);
      const links = model.guide!.flatMap((step) => step.links);
      const positions = new Set(links.map((link) => link.at.join()));
      for (const { at, label } of links) {
        assert.ok(a.blocks.has(at.join()), label);
        assert.ok(model.notePins?.some((pin) => [pin.at, ...(pin.also ?? [])].some((p) => p.join() === at.join())), label);
      }
      for (const b of a.blocks.values()) {
        if (b.block.items?.length || b.block.id === "minecraft:lever") assert.ok(positions.has(b.pos.join()), b.pos.join());
      }
      for (const frame of a.frames ?? []) assert.ok(frame.labels.some((p) => positions.has(p.join())), frame.item);
      const flow = analyzeFlow(a);
      assert.deepEqual(flow.bottlenecks, []);
      assert.equal(requiredInputs(flow)["minecraft:pumpkin"], PUMPKINS_PER_HOUR);
    });
  }
});

describe("carving hub v2", () => {
  const hub = hubV2.resolve();
  it("uses survival block states for calibration and needs no inventory setup", () => {
    const findings = runChecks(hub, { registry, mechanics: mechanicsFor("26.3") });
    assert.deepEqual(findings.filter((d) => d.severity !== "info"), []);
    assert.equal([...hub.blocks.values()].filter((b) => b.block.items?.length || b.block.data).length, 0);
    assert.ok([...hub.blocks.values()].filter((b) => b.block.id === "minecraft:cake").every((b) => b.block.props.bites === 0));
    assert.equal([...hub.blocks.values()].find((b) => b.block.id === "minecraft:lever")?.block.props.powered, true);
  });

  it("keeps all labels within reach of the control spot and both player cells open", () => {
    const labels = hub.frames ?? [];
    assert.deepEqual(labels.map((f) => f.item.split(":")[1]).sort(), ["pumpkin", "pumpkin_seeds", "shears", "shulker_box", "shulker_box"]);
    for (const { at: [x, y, z] } of labels) assert.ok(Math.hypot(x + 2, y - 1.12, z) <= 4.5);
    // The mirrored lift also has a construction note. Only root notes appear under Operate.
    const notes = [...hub.instances.values()].filter((i) => !i.parent).flatMap((i) => i.template.notes);
    assert.equal(notes.length, 3);
    for (const x of [-2, -1, 0]) {
      assert.ok(hub.blocks.has(`${x},-1,0`));
      for (const y of [0, 1]) assert.ok(!hub.blocks.has(`${x},${y},0`));
    }
  });

  it("puts a tap over every stock barrel and routes both products into storage", () => {
    const barrels = [...hub.blocks.values()].filter((b) => b.block.id === "minecraft:barrel");
    const stock = [...hub.blocks.values()].filter((b) => b.instanceId === "Helix#1");
    const hoppers = stock.filter((b) => b.block.id === "minecraft:hopper");
    const chests = stock.filter((b) => b.block.id === "minecraft:chest");
    assert.ok((barrels.length + chests.length) * 27 + hoppers.length * 5 >= 960);
    assert.ok(stock.filter((b) => b.block.id.endsWith("_fence_gate")).every((b) => b.block.props.open));
    assert.ok(hub.blocks.size <= 520);
    const { min, max } = bounds(hub);
    assert.ok([11, 14, 11].every((limit, axis) => max[axis]! - min[axis]! + 1 <= limit));
    for (const { pos: [x, y, z] } of barrels) {
      assert.equal(hub.blocks.get(`${x},${y - 1},${z}`)?.block.id, "minecraft:hopper");
      const feed = hub.blocks.get(`${x},${y + 1},${z}`)?.block.id === "minecraft:hopper"
        || hub.blocks.get(`${x},${y},${z + 1}`)?.block.props.facing === "north";
      assert.ok(feed, `No input at ${x},${y},${z}`);
    }
    const flow = analyzeFlow(hub);
    assert.equal(flow.storedPerHour["minecraft:carved_pumpkin"], PUMPKINS_PER_HOUR);
    assert.equal(flow.storedPerHour["minecraft:pumpkin_seeds"], PUMPKINS_PER_HOUR * 4);
  });
});

describe("pumpkin carving hub", () => {
  it("taps: 14, 24 and 30 for 8, 14 and 18 cells; joints every 8 cells of flow get none", () => {
    for (const [cells, taps] of [[8, 14], [14, 24], [18, 30]] as const) {
      const t = stockTaps(cells);
      assert.equal(t.upper.length + t.lower.length, taps, `${cells} cells`);
    }
    assert.ok(!stockTaps(18).upper.includes(7) && !stockTaps(18).upper.includes(15));
  });

  it("the default stock holds more than a day of pumpkins", () => {
    assert.equal(DEFAULT_CELLS, 18);
    assert.ok((stockStacks(DEFAULT_CELLS) * 64) / PUMPKINS_PER_HOUR > 24);
  });

  it("passes the checks with the game's mechanics (no cut dust stair, every chest opens) and delivers 4,500 carved/h", () => {
    for (const cells of [8, 14, 18]) {
      const r = pumpkinCarvingHub({ cells }).resolve();
      const errors = runChecks(r, { registry, mechanics: mechanicsFor("26.3") }).filter((d) => d.severity === "error");
      assert.deepEqual(errors.map((d) => d.message), [], `${cells} cells`);
      const flow = analyzeFlow(r);
      assert.ok(Math.abs((flow.storedPerHour["minecraft:carved_pumpkin"] ?? 0) - PUMPKINS_PER_HOUR) < 1, `${cells} cells`);
    }
  });

  it("labels: pumpkins at the drop holes, empty boxes, full boxes, shears and the pause lever", () => {
    const r = carvingHub.resolve();
    const LABEL_FINDINGS = new Set(["unlabelled-container", "label-no-face", "label-no-item", "frame-forbidden"]);
    assert.deepEqual(runChecks(r).filter((d) => LABEL_FINDINGS.has(d.code)).map((d) => d.message), []);
    const items = new Set((r.frames ?? []).map((f) => f.item.replace("minecraft:", "")));
    for (const item of ["pumpkin", "shulker_box", "shears"]) assert.ok(items.has(item), item);
    const lever = [...r.blocks.values()].find((b) => b.block.id === "minecraft:lever" && b.instanceId.includes("/SettleChute#"))!.pos;
    assert.ok((r.frames ?? []).some((f) => f.labels.some((c) => c.join() === lever.join())));
  });
});
