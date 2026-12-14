import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, DIR_VECTORS, type Vec3, add, assembly, checkHopperLocks, checkInventories, component, runChecks } from "./index.js";

describe("steady hopper power", () => {
  it("follows the wire's strength and direction, including weak power through one support", () => {
    const line = assembly("line", (c) => {
      c.block(B.of("redstone_block")).at([0, 1, 0]);
      for (let x = 1; x <= 16; x++) {
        c.block(B.of("redstone_wire")).at([x, 1, 0]);
        c.block(x === 3 ? B.glass() : B.stone()).at([x, 0, 0]);
      }
      for (const x of [3, 15, 16]) c.block(B.hopper()).at([x, 0, 1]);
      c.block(B.hopper()).at([5, 1, 1]); // parallel to the wire
      c.block(B.hopper()).at([7, -1, 1]);
      c.block(B.of("redstone_wire")).at([7, -1, 0]); // weak power cannot start a second wire
      c.block(B.stone()).at([7, -2, 0]);
      c.block(B.stone()).at([-1, 1, 0]);
      c.block(B.hopper()).at([-2, 1, 0]); // a redstone block does not power the stone
    }).resolve();
    assert.deepEqual(checkHopperLocks(line).map((d) => d.at), [[15, 0, 1]]);
  });

  it("follows an ungated repeater through a conductor, but not a side-locked repeater", () => {
    const circuit = (gate: boolean) => assembly("relay", (c) => {
      c.block(B.of("redstone_block")).at([0, 0, 0]);
      c.block(B.repeater().signalTowards("east")).at([1, 0, 0]);
      if (gate) c.block(B.repeater().signalTowards("south")).at([1, 0, -1]);
      c.block(B.stone()).at([2, 0, 0]);
      c.block(B.hopper()).at([3, 0, 0]);
    }).resolve();
    assert.deepEqual(checkHopperLocks(circuit(false)).map((d) => d.at), [[3, 0, 0]]);
    assert.deepEqual(checkHopperLocks(circuit(true)), []);
  });

  it("does not mistake saved levels, clocks, moving blocks or switchable torches for steady sources", () => {
    const sources = [
      B.of("lever", { powered: true }), B.observer().watching("west").with({ powered: true }),
      B.comparator().signalTowards("east").with({ powered: true }).withData({ OutputSignal: "15" }),
      B.of("redstone_wire", { power: 15 }), B.of("redstone_block"), B.of("redstone_torch", { lit: true }),
    ];
    for (const source of sources) {
      const r = assembly("clock", (c) => {
        c.block(source).at([0, 1, 0]);
        c.block(B.stone()).at([0, 0, 0]);
        c.block(B.hopper().with({ enabled: false })).at([1, 1, 0]);
        c.block(B.piston(true).pushing("north")).at([0, 1, 1]);
        c.block(B.repeater().signalTowards("north")).at([0, 0, 1]);
      }).resolve();
      assert.deepEqual(checkHopperLocks(r), [], source.id);
    }
  });

  it("reports an isolated torch at the rotated hopper and honors acceptance there", () => {
    const Lock = component({ name: "Lock" }, (c) => {
      c.block(B.stone()).at([0, 0, 0]);
      c.block(B.of("redstone_torch")).at([0, 1, 0]);
      c.block(B.hopper()).at([1, 1, 0]);
      c.accept("hopper-locked", [1, 1, 0], "A second hopper pulls from this buffer.");
      c.block(B.hopper()).at([1, 0, 0]);
    });
    const r = assembly("lock", (c) => void c.add(Lock).at([3, 0, 2]).rotated(1)).resolve();
    const d = runChecks(r).filter((d) => d.code === "hopper-locked");
    assert.deepEqual(d.map((x) => [x.at, x.severity]), [[[3, 1, 3], "info"]]);
    assert.match(d[0]!.message, /second hopper/);
  });
});

describe("inventory access", () => {
  it("a hopper facing a wall can still be emptied from below", () => {
    const route = (drain: boolean) => assembly("blocked", (c) => {
      c.block(B.hopper().outputTo("east")).at([0, 1, 0]);
      c.block(B.glass()).at([1, 1, 0]);
      if (drain) c.block(B.hopper()).at([0, 0, 0]);
    }).resolve();
    assert.deepEqual(checkInventories(route(false)).map((d) => d.code), ["blocked-hopper"]);
    assert.deepEqual(checkInventories(route(true)), []);
  });

  it("one active drain serves both halves and terminal storage needs none", () => {
    const route = (mode: "locked" | "spare" | "storage") => assembly("bridge", (c) => {
      const inlet = c.block(B.hopper()).at([0, 2, 0]);
      const left = c.block(B.chest().with({ facing: "north", type: "left" })).at([0, 1, 0]);
      c.block(B.chest().with({ facing: "north", type: "right" })).at([1, 1, 0]);
      c.input("in", inlet);
      c.output("out", [0, -1, 0]);
      c.passes("in", "out", 1, "estimate");
      if (mode === "storage") {
        c.input("stock", left);
        c.stores("stock", 54, "estimate");
      } else {
        c.block(B.hopper()).at([1, 0, 0]);
        c.block(B.of("redstone_block")).at([2, 0, 0]);
        if (mode === "spare") c.block(B.hopper()).at([0, 0, 0]);
      }
    }).resolve();
    const bins = (r: ReturnType<typeof route>) => checkInventories(r).filter((x) => x.code === "undrained-inventory");
    assert.deepEqual(bins(route("locked")).map((x) => x.at), [[0, 1, 0]]);
    assert.deepEqual(bins(route("spare")), []);
    assert.deepEqual(bins(route("storage")), []);
  });

  it("glass can seal a marked chest even with a free lid; a face on either half suffices", () => {
    const chest = (gap: boolean) => assembly("access", (c) => {
      for (const x of [0, 1]) {
        const p: Vec3 = [x, 0, 0];
        c.block(B.chest().with({ facing: "north", type: x ? "right" : "left" })).at(p);
        for (const step of Object.values(DIR_VECTORS)) {
          const wall = add(p, step);
          if (step[0] && (wall[0] === 0 || wall[0] === 1)) continue;
          if (gap && wall[0] === -1) continue;
          c.block(B.glass()).at(wall);
        }
      }
      c.viewpoint([1, 0, 0], "operator");
    }).resolve();
    assert.deepEqual(checkInventories(chest(false)).map((d) => [d.code, d.at]), [["inaccessible-inventory", [1, 0, 0]]]);
    assert.deepEqual(checkInventories(chest(true)), []);
  });
});
