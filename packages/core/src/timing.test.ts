import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assembly } from "./assembly.js";
import { B, M } from "./index.js";
import { component } from "./component.js";
import { analyzeTiming, checkTiming } from "./timing.js";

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
  c.delay("in", "out", 2, "game-mechanic");
});
/** A repeater reading its input block; several wires into the block are a wired OR */
const Buffer = component({ name: "Buffer", params: { delay: 1 as 1 | 2 | 3 | 4 } }, (c, { delay }) => {
  c.block(M.support).at([0, 0, 0]);
  c.block(B.repeater(delay).signalTowards("east")).at([1, 0, 0]);
  c.block(M.support).at([1, -1, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
  c.output("out", [2, 0, 0], { kind: "signal" });
  c.delay("in", "out", 2 * delay, "game-mechanic");
});
const Lamp = component({ name: "Lamp" }, (c) => {
  c.block(B.of("minecraft:iron_trapdoor", { facing: "north", half: "bottom", open: false, powered: false, waterlogged: false })).at([0, 0, 0]);
  c.input("in", [0, 0, 0], { kind: "signal" });
});

describe("timing analysis", () => {
  const chain = () =>
    assembly("chain", (c) => {
      const pin = c.add(Pin).at([0, 0, 0]);
      const inv = c.add(Inverter).at([4, 0, 0]);
      const buf = c.add(Buffer, { delay: 3 }).at([10, 0, 0]);
      const lamp = c.add(Lamp).at([16, 0, 0]);
      c.wire(pin.port("out"), inv.port("in"));
      c.wire(inv.port("out"), buf.port("in"));
      c.wire(buf.port("out"), lamp.port("in"), { minDelayTicks: 4 });
    }).resolve();

  it("adds cell and wire delays along the path", () => {
    const t = analyzeTiming(chain());
    assert.equal(t.ends.length, 1);
    const end = t.ends[0]!;
    // torch 2 + repeater at delay 3 (6) + the last wire's repeaters (at least 4)
    const wire = [...chain().instances.values()].find((i) => i.id === "Wire#3")!.template.params["delayTicks"] as number;
    assert.ok(wire >= 4);
    assert.equal(end.maxTicks, 2 + 6 + wire);
    assert.equal(end.minTicks, end.maxTicks);
    assert.deepEqual(end.critical.map((id) => id.split("/").pop()), ["Pin#1", "Wire#1", "Inverter#1", "Wire#2", "Buffer#1", "Wire#3", "Lamp#1"]);
    assert.match(checkTiming(chain()).find((d) => d.code === "timing")!.message, new RegExp(`settles after ${end.maxTicks} game ticks`));
  });

  it("warns when one input reaches an output along paths of different delay", () => {
    const a = assembly("reconverge", (c) => {
      const pin = c.add(Pin).at([0, 0, 0]);
      const fast = c.add(Buffer, { delay: 1 }).at([4, 0, -3]);
      const slow = c.add(Buffer, { delay: 4 }).at([4, 0, 3]);
      const or = c.add(Buffer).at([12, 0, 0]);
      const lamp = c.add(Lamp).at([18, 0, 0]);
      c.wire(pin.port("out"), fast.port("in"));
      c.wire([0, 0, 1], slow.port("in"));
      c.wire(fast.port("out"), or.port("in"));
      c.wire(slow.port("out"), or.port("in"));
      c.wire(or.port("out"), lamp.port("in"));
    }).resolve();
    // The second branch starts at a cell, so it has no timing source: only one path is known
    assert.equal(checkTiming(a).filter((d) => d.code === "timing-glitch").length, 0);
    const b = assembly("reconverge2", (c) => {
      const pin = c.add(Pin).at([0, 0, 0]);
      const split = c.add(Buffer).at([4, 0, 0]);
      const fast = c.add(Buffer, { delay: 1 }).at([8, 0, -4]);
      const slow = c.add(Buffer, { delay: 4 }).at([8, 0, 4]);
      const or = c.add(Buffer).at([16, 0, 0]);
      c.wire(pin.port("out"), split.port("in"));
      c.connect(split.port("out"), fast.port("in"));
      c.connect(split.port("out"), slow.port("in"));
      c.wire(fast.port("out"), or.port("in"));
      c.wire(slow.port("out"), or.port("in"));
      c.expose("q", or.port("out"));
    }).resolve();
    const glitch = checkTiming(b).filter((d) => d.code === "timing-glitch");
    assert.equal(glitch.length, 1);
    assert.match(glitch[0]!.message, /^q: Pin#1.out \(\d+, \d+\) reaches it along paths of different delay/);
    const end = analyzeTiming(b).ends.find((e) => e.end.label === "q")!;
    assert.equal(end.maxTicks - end.minTicks, 6, "repeater at 4 (8 ticks) against one at 1 (2 ticks)");
  });

  it("says nothing for designs without declared delays", () => {
    const a = assembly("plain", (c) => {
      const pin = c.add(Pin).at([0, 0, 0]);
      c.wire(pin.port("out"), c.add(Lamp).at([6, 0, 0]).port("in"));
    }).resolve();
    assert.deepEqual(checkTiming(a), []);
  });
});
