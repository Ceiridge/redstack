import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, assembly, checkDropPaths, component, key, runChecks, type Vec3 } from "./index.js";

describe("piston drop paths", () => {
  const loader = (ledge: "full" | "top" | "bottom" | "open", collect = true, readThrough = true, aimed = true) => {
    const Module = component({ name: "Fill" }, c => {
      c.block(B.of("blue_shulker_box")).at([0, 0, 0]);
      c.block(B.piston().pushing("down")).at([0, 1, 0]);
      c.block(B.hopper().outputTo(aimed ? "east" : "north")).at([-1, 0, 0]);
      c.block(B.hopper().outputTo("north")).at([0, 0, 1]);
      c.block(B.of("dispenser")).at([0, 0, -1]);
      if (readThrough) c.block(B.stone()).at([1, 0, 0]);
      c.block(B.comparator().signalTowards("east")).at([readThrough ? 2 : 1, 0, 0]);
      for (const p of [[0, -1, -1], [1, -1, 0]] as const) c.block(B.stone()).at(p);
      c.keepClear([0, -1, 0]);
      c.block(B.hopper().outputTo("south")).at([0, -2, 0]);
      c.block(B.of("smooth_stone_slab", { type: "bottom" })).at([0, -1, 1]);
      c.block(B.hopper().outputTo("south")).at([0, -2, 1]);
    });
    return assembly("hub", c => {
      c.add(Module).at([0, -5, -1]).rotated(2);
      if (ledge !== "open") c.block(ledge === "full" ? B.glass() : B.of("stone_slab", { type: ledge })).at([1, -6, -1]);
      if (collect) c.block(B.hopper().outputTo("west")).at([1, -7, -1]);
    }).resolve();
  };
  it("finds the high ledge below a rotated feed, even with an output hopper under it", () => {
    for (const ledge of ["full", "top"] as const) {
      const a = loader(ledge);
      const [d] = checkDropPaths(a);
      assert.equal(d?.code, "shulker-corner");
      assert.deepEqual(d.at, [1, -6, -1]);
      assert.deepEqual(d.piston, [0, -4, -1]);
      assert.deepEqual(d.instances, ["Fill#1", "hub"]);
      assert.match(d.evidence.source, /through-the-corner/);
      assert.ok(runChecks(a).some(x => x.code === d.code && x.severity === "warning"));
    }
    assert.deepEqual(checkDropPaths(loader("bottom")), []);
    assert.deepEqual(checkDropPaths(loader("full", true, true, false)), []);
  });
  it("distinguishes a missing collector, open gap, comparator shelf and blocked center", () => {
    assert.deepEqual(checkDropPaths(loader("bottom", false)).map(d => d.code), ["shulker-uncollected-slab"]);
    assert.deepEqual(checkDropPaths(loader("open", false)).map(d => d.code), ["shulker-open-gap"]);
    assert.deepEqual(checkDropPaths(loader("bottom", true, false)).map(d => d.code), ["shulker-comparator"]);
    const a = loader("bottom");
    const blocks = new Map(a.blocks);
    const pos: Vec3 = [0, -6, -1];
    blocks.set(key(pos), { pos, block: B.stone(), instanceId: a.name });
    assert.deepEqual(checkDropPaths({ ...a, blocks }).map(d => d.code), ["shulker-blocked-drop"]);
    blocks.delete(key(pos));
    blocks.delete("0,-7,-1");
    assert.deepEqual(checkDropPaths({ ...a, blocks }).map(d => d.code), ["shulker-missing-collector"]);
  });
  it("recognizes the roof over a horizontal throw onto a pressure plate, including a neighbour's seal", () => {
    const chute = (roof: boolean, web = false) => assembly("chute", c => {
      c.block(B.of("oak_pressure_plate")).at([0, 0, 0]);
      c.block(B.dropper().outputTo("west")).at([1, 1, 0]);
      for (const p of [[0, 1, -1], [0, 1, 1], [-1, 1, 0]] as const) c.block(B.glass()).at(p);
      if (roof) c.block(B.stone()).at([0, 2, 0]);
      if (web) c.block(B.of("cobweb")).at([0, 1, 0]);
    }).resolve();
    assert.deepEqual(checkDropPaths(chute(false)).map(d => [d.code, d.at]), [["dropper-open-chute", [0, 2, 0]]]);
    assert.deepEqual(checkDropPaths(chute(true)), []);
    assert.deepEqual(checkDropPaths(chute(false, true)), []);
  });
  it("looks beyond the water-tight faces of a growing kelp column", () => {
    const column = (grow: boolean, close: boolean) => assembly("cut", c => {
      c.block(B.piston(true).pushing("east")).at([-1, 0, 0]);
      c.block(B.water()).at([0, 0, 0]);
      c.block(grow ? B.of("kelp") : B.water()).at([0, -1, 0]);
      c.block(B.glass()).at([1, 0, 0]);
      for (const z of [-1, 1]) for (const x of [-1, 0, 1]) {
        if (close || x !== 1 || z !== -1) c.block(B.glass()).at([x, 0, z]);
      }
    }).resolve();
    assert.deepEqual(checkDropPaths(column(true, false)).map(d => d.at), [[1, 0, -1]]);
    assert.deepEqual(checkDropPaths(column(true, true)), []);
    assert.deepEqual(checkDropPaths(column(false, false)), []);
  });
  it("allows a thin guard with a collector but flags an unguarded working cell", () => {
    const cut = (collect: boolean, accept = false) => assembly("cut", c => {
      c.block(B.piston().pushing("down")).at([0, 1, 0]);
      c.keepClear([0, 0, 0]);
      c.block(B.hopper()).at([0, -1, 0]);
      for (const p of [[0, 0, -1], [0, 0, 1], [1, 0, 0]] as const) c.block(B.glass()).at(p);
      c.block(B.of("white_carpet")).at([-1, 0, 0]);
      if (collect) c.block(B.hopper()).at([-1, -1, 0]);
      if (accept) c.accept("piston-drop-escape", [-1, 0, 0], "Player pickup.");
    }).resolve();
    assert.deepEqual(checkDropPaths(cut(true)), []);
    assert.deepEqual(checkDropPaths(cut(false)).map(d => d.at), [[-1, 0, 0]]);
    assert.equal(runChecks(cut(false, true)).find(d => d.code === "piston-drop-escape")?.severity, "info");
  });
  it("traces steady power above the harvesting piston, not saved levels or a distant line", () => {
    const tuning = (powered: boolean, height: number) => assembly("tuning", c => {
      c.block(B.piston().pushing("down")).at([0, 0, 0]);
      c.block(B.of("shulker_box")).at([0, -1, 0]);
      c.block(B.glass()).at([0, height - 1, 0]);
      c.block(B.of("redstone_wire", { power: 6 })).at([0, height, 0]);
      if (powered) c.block(B.of("redstone_block")).at([1, height, 0]);
    }).resolve();
    const hits = (powered: boolean, height: number) => runChecks(tuning(powered, height)).filter(d => d.code === "piston-steady-power");
    assert.deepEqual(hits(true, 2).map(d => d.at), [[0, 0, 0]]);
    assert.deepEqual(hits(true, 3), []);
    assert.deepEqual(hits(false, 2), []);
  });
});
