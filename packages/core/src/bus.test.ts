import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeTiming, assembly, B, component, M, runChecks } from "./index.js";

/** One bit: a repeater east from an input block to an output cell */
const Bit = component({ name: "Bit", description: "test bit", status: "draft" }, (c) => {
  c.block(M.support).at([0, 0, 0]);
  c.block(B.repeater(1).signalTowards("east")).at([1, 0, 0]);
  c.block(M.support).at([1, -1, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
  c.output("out", [2, 0, 0], { kind: "signal" });
  c.delay("in", "out", 2, "game-mechanic");
});

/** n bits on a 2-block pitch with bus ports "in" and "out" */
const row = (n: number) =>
  component({ name: `Row${n}`, description: "test row", status: "draft" }, (c) => {
    const bits = Array.from({ length: n }, (_, i) => c.add(Bit, undefined, `b${i}`).at([0, 0, 2 * i]));
    c.bus("in", bits.map((b) => b.port("in")));
    c.bus("out", bits.map((b) => b.port("out")));
  });

describe("bus ports", () => {
  it("are one port of kind bus with a cell per bit, bit 0 first", () => {
    const t = row(3).instantiate();
    assert.deepEqual(t.portView.get("out"), { name: "out", direction: "out", kind: "bus", width: 3, cells: [[2, 0, 0], [2, 0, 2], [2, 0, 4]] });
  });

  it("connect bit by bit: geometry and timing per bit, labelled name[k]", () => {
    const a = assembly("chain", (c) => {
      const first = c.add(row(3), undefined, "first").at([0, 0, 0]);
      const second = c.add(row(3), undefined, "second").at([2, 0, 0]);
      c.connect(first.port("out"), second.port("in"));
      c.expose("in", first.port("in"));
      c.expose("out", second.port("out"));
    }).resolve();
    assert.deepEqual(
      a.connections.map((x) => `${x.from.instanceId}.${x.from.port}>${x.to.instanceId}.${x.to.port}`),
      [0, 1, 2].map((k) => `first/b${k}.out>second/b${k}.in`),
    );
    assert.deepEqual(runChecks(a).filter((d) => d.severity === "error"), []);
    const t = analyzeTiming(a);
    assert.deepEqual(t.ends.map((e) => `${e.end.label}:${e.maxTicks}:${e.from.map((f) => f.from.label).join(",")}`), ["out[0]:4:in[0]", "out[1]:4:in[1]", "out[2]:4:in[2]"]);
  });

  it("refuse a width mismatch and a bus wired to a single signal", () => {
    const mismatch = assembly("m", (c) => {
      const first = c.add(row(3), undefined, "first").at([0, 0, 0]);
      const second = c.add(row(2), undefined, "second").at([2, 0, 0]);
      c.connect(first.port("out"), second.port("in"));
    }).resolve();
    assert.ok(mismatch.diagnostics.some((d) => d.code === "bus-width"));
    const mixed = assembly("x", (c) => {
      const first = c.add(row(3), undefined, "first").at([0, 0, 0]);
      const bit = c.add(Bit, undefined, "bit").at([2, 0, 0]);
      c.connect(first.port("out"), bit.port("in"));
    }).resolve();
    assert.ok(mixed.diagnostics.some((d) => d.code === "port-kind"));
    assert.throws(() => component({ name: "Bad", description: "", status: "draft" }, (c) => {
      const b = c.add(Bit, undefined, "b");
      c.bus("x", [b.port("in"), b.port("out")]);
    }).instantiate(), /mixes inputs and outputs/);
  });
});
