import assert from "node:assert/strict";
import { it } from "node:test";
import { B, assembly, component, interfaces, mirrored, runChecks } from "./index.js";

it("keeps local contract endpoints distinct after nesting, reflection and rotation", () => {
  const bin = component({ name: "bin" }, c => {
    c.group("stock", c.block(B.chest()).at([2, 0, 0]));
    c.contract({ startup: "Load.", full: "hold", endpoints: { stock: { role: "fuel", item: "minecraft:coal", slots: 27 } } });
  });
  const pair = component({ name: "pair" }, c => {
    c.add(bin).at([0, 0, 0]);
    c.add(mirrored(bin)).at([0, 0, 0]);
  });
  const a = assembly("line", f => f.add(pair).at([1, 0, 1]).rotated(1).internal()).resolve();
  const bins = interfaces(a).flatMap(i => i.endpoints);
  assert.deepEqual(bins.map(b => b.cells), [[[1, 0, 3]], [[1, 0, -1]]]);
  assert.ok(bins.every(b => b.spec.role === "fuel"));
});

it("rejects a missing measurement group and a control saved running", () => {
  for (const known of [true, false]) {
    const r = assembly("bad", f => {
      if (known) f.group("enable", f.block(B.of("lever", { powered: true })).at([0, 0, 0]));
      f.contract({ startup: "Start.", full: "hold", endpoints: { enable: { role: "control", startPowered: true } } });
    }).resolve();
    assert.ok(runChecks(r).some(d => d.code === "invalid-contract" && d.severity === "error"));
  }
});
