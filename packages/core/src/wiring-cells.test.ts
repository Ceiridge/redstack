import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembly } from "./assembly.js";
import { B, M } from "./index.js";
import { component } from "./component.js";
import { runChecks } from "./checks.js";

/** A lever on a block: the level is strong power in the block, dust beside it carries it */
const Pin = component({ name: "Pin" }, (c) => {
  c.block(M.accent).at([0, 0, 0]);
  c.block(B.of("minecraft:lever", { face: "floor", facing: "east", powered: false })).at([0, 1, 0]);
  c.output("out", [1, 0, 0], { kind: "signal" });
});
/** A torch on the east face of its input block */
const Inverter = component({ name: "Inverter" }, (c) => {
  c.block(M.support).at([0, 0, 0]);
  c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: true })).at([1, 0, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
  c.output("out", [2, 0, 0], { kind: "signal" });
});
/** A repeater reading its input block; several wires into the block are a wired OR */
const Buffer = component({ name: "Buffer", params: { delay: 1 as 1 | 2 | 3 | 4 } }, (c, { delay }) => {
  c.block(M.support).at([0, 0, 0]);
  c.block(B.repeater(delay).signalTowards("east")).at([1, 0, 0]);
  c.block(M.support).at([1, -1, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
  c.output("out", [2, 0, 0], { kind: "signal" });
});
const Lamp = component({ name: "Lamp" }, (c) => {
  c.block(B.of("minecraft:iron_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([0, 0, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
});

const errors = (a: ReturnType<ReturnType<typeof assembly>["resolve"]>) => runChecks(a).filter((d) => d.severity === "error");

describe("wires between logic cells", () => {
  it("power a torch's own block, start beside the torch, and leave the block beside alone", () => {
    const a = assembly("chain", (c) => {
      const pin = c.add(Pin).at([0, 0, 0]);
      const inv = c.add(Inverter).at([4, 0, 0]);
      const lamp = c.add(Lamp).at([10, 0, 0]);
      c.wire(pin.port("out"), inv.port("in"));
      c.wire(inv.port("out"), lamp.port("in"));
    }).resolve();
    assert.deepEqual(errors(a), []);
    // The first wire's last element points into the inverter's block: dust west of it on the same level
    const last = [...a.blocks.values()].filter((b) => b.instanceId === "Wire#1" && b.block.id === "minecraft:redstone_wire").map((b) => b.pos);
    assert.ok(last.some((p) => p[0] === 3 && p[1] === 0 && p[2] === 0), `dust ends beside the block: ${JSON.stringify(last)}`);
  });

  it("lay a wired OR: two wires into one block", () => {
    const a = assembly("or", (c) => {
      const p1 = c.add(Pin).at([0, 0, -3]);
      const p2 = c.add(Pin).at([0, 0, 3]);
      const buf = c.add(Buffer).at([6, 0, 0]);
      c.wire(p1.port("out"), buf.port("in"));
      c.wire(p2.port("out"), buf.port("in"));
    }).resolve();
    assert.deepEqual(errors(a), []);
  });

  it("bridge over another wire's dust when they must cross", () => {
    const a = assembly("cross", (c) => {
      // Two signals swap rows: one of the wires has to go over the other
      const p1 = c.add(Pin).at([0, 0, 0]);
      const p2 = c.add(Pin).at([0, 0, 4]);
      const b1 = c.add(Buffer).at([10, 0, 4]);
      const b2 = c.add(Buffer).at([10, 0, 0]);
      c.wire(p1.port("out"), b1.port("in"), { margin: 3 });
      c.wire(p2.port("out"), b2.port("in"), { margin: 3 });
    }).resolve();
    assert.deepEqual(errors(a), []);
    const raised = [...a.blocks.values()].filter((b) => /^Wire#/.test(b.instanceId) && b.block.id === "minecraft:redstone_wire" && b.pos[1] >= 1);
    assert.ok(raised.length > 0, "one wire leaves the ground to cross the other");
  });
});

describe("a wire that asks to stop on failure", () => {
  it("lays none of the component's later wires and names them in one finding", () => {
    const build = (stopOnFailure: boolean) =>
      component({ name: "Stop" }, (c) => {
        const pin = c.add(Pin).at([0, 0, 0]);
        const inv = c.add(Inverter).at([4, 0, 0]);
        const lamp = c.add(Lamp).at([10, 0, 0]);
        // No room: a margin of 0 around two cells that are not in line
        c.wire(pin.port("out"), lamp.port("in"), { margin: 0, maxNodes: 50, stopOnFailure });
        c.wire(pin.port("out"), inv.port("in"));
        c.wire(inv.port("out"), lamp.port("in"));
      }).instantiate();
    const go = build(false);
    assert.equal(go.diagnostics.filter((d) => d.code === "wire-failed").length, 1);
    assert.equal(go.children.filter((c) => c.template.typeName === "Wire").length, 2);
    const stop = build(true);
    assert.deepEqual(stop.diagnostics.map((d) => d.code), ["wire-failed", "wire-skipped"]);
    assert.match(stop.diagnostics[1]!.message, /^2 later wire\(s\) not laid/);
    assert.equal(stop.children.filter((c) => c.template.typeName === "Wire").length, 0);
  });
});
