import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Assembly,
  B,
  type BlockRegistry,
  M,
  VANILLA_26_3,
  assembly,
  checkVibrations,
  component,
  formatBlock,
  hopperItemsPerHour,
  material,
  rotateBlock,
  rotateDir,
  rotateVec,
  runChecks,
  steps,
} from "./index.js";

const errors = (a: Assembly, registry?: BlockRegistry) =>
  runChecks(a.resolve(), registry ? { registry } : {}).filter((d) => d.severity === "error");

describe("geometry", () => {
  it("rotates clockwise: north → east → south → west", () => {
    assert.deepEqual(rotateVec([0, 0, -1], 1), [1, 0, 0]);
    assert.deepEqual(rotateVec([0, 0, -1], 2), [0, 0, 1]);
    assert.deepEqual(rotateVec([0, 0, -1], 3), [-1, 0, 0]);
    assert.equal(rotateDir("north", 1), "east");
    assert.equal(rotateDir("west", 1), "north");
    assert.equal(rotateDir("up", 3), "up");
  });

  it("steps converts relative steps", () => {
    assert.deepEqual(steps("forward", 2), [0, 0, -2]);
    assert.deepEqual(steps("right"), [1, 0, 0]);
  });
});

describe("block states", () => {
  it("repeater: facing points at the input side", () => {
    assert.equal(B.repeater().signalTowards("forward").props.facing, "south");
  });

  it("hoppers cannot output upwards", () => {
    assert.throws(() => B.hopper().outputTo("up"));
  });

  it("rotation turns facing, axis, connections and rotation", () => {
    const fence = B.fence().with({ north: true });
    assert.equal(rotateBlock(fence, 1).props.east, true);
    assert.equal(rotateBlock(fence, 1).props.north, false);
    assert.equal(rotateBlock(B.hopper().outputTo("forward"), 1).props.facing, "east");
    assert.equal(rotateBlock({ id: "minecraft:oak_log", props: { axis: "x" } }, 1).props.axis, "z");
    assert.equal(rotateBlock({ id: "minecraft:oak_sign", props: { rotation: 14 } }, 1).props.rotation, 2);
  });

  it("formatBlock sorts properties", () => {
    assert.equal(formatBlock(B.hopper()), "minecraft:hopper[enabled=true,facing=down]");
  });
});

const Source = component({ name: "Source", params: { rate: 100 } }, (c, { rate }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.output("out", h.neighbor("forward"), { item: "minecraft:stone", rate: { perHour: rate, basis: "estimate" } });
});

const Pipe = component({ name: "Pipe" }, (c) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.input("in", h);
  c.output("out", h.neighbor("forward"));
  c.passes("in", "out", 9000, "game-mechanic");
});

const Sink = component({ name: "Sink" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 1728, "game-mechanic");
});

describe("components", () => {
  it("the first block is the anchor; relations place the rest", () => {
    const Tower = component({ name: "Tower" }, (c) => {
      const base = c.block(B.stone());
      c.block(B.sand()).above(base);
      c.block(B.glass()).above(base, 2);
    });
    const t = Tower.instantiate();
    assert.deepEqual(t.blocks.map((b) => b.pos), [[0, 0, 0], [0, 1, 0], [0, 2, 0]]);
  });

  it("the anchor is the first block needed, also when created inside a relation", () => {
    const T = component({ name: "T" }, (c) => void c.block(B.glass()).above(c.block(B.stone())));
    assert.deepEqual(T.instantiate().blocks.map((b) => [b.block.id, b.pos]), [["minecraft:stone", [0, 0, 0]], ["minecraft:glass", [0, 1, 0]]]);
  });

  it("is callable with parameters", () => {
    assert.deepEqual(Source({ rate: 5 }).params, { rate: 5 });
    assert.equal(Source.componentName, "Source");
    assert.equal(Source.instantiate({ rate: 5 }).rates[0]!.type, "produces");
  });

  it("line and fill place many blocks", () => {
    const T = component({ name: "T" }, (c) => {
      c.line((i) => (i === 2 ? B.glass() : B.stone()), [0, 0, 0], "forward", 3);
      c.fill(B.sand(), [1, 0, 0], [2, 1, 0]);
    });
    const blocks = T.instantiate().blocks;
    assert.equal(blocks.length, 7);
    assert.ok(blocks.some((b) => b.block.id === "minecraft:glass" && b.pos[2] === -2));
  });

  it("reports cells occupied twice", () => {
    const Bad = component({ name: "Bad" }, (c) => {
      const a = c.block(B.stone());
      c.block(B.glass()).above(a);
      c.block(B.sand()).above(a);
    });
    assert.throws(() => Bad.instantiate(), /occupied twice/);
  });

  it("reports a repeater that has no block below it", () => {
    const Floating = component({ name: "Floating" }, (c) => {
      c.block(B.stone()).at([0, 0, 0]);
      c.block(B.repeater(1).signalTowards("east")).at([0, 1, 0]);
      c.block(B.repeater(1).signalTowards("east")).at([2, 1, 0]);
    });
    const d = runChecks(assembly("f", (c) => void c.add(Floating).at([0, 0, 0])).resolve()).filter((x) => x.code === "unsupported");
    assert.deepEqual(d.map((x) => x.at), [[2, 1, 0]]);
  });

  it("reports sculk sensors that hear a second source, unless wool blocks the line", () => {
    const Station = component({ name: "Station" }, (c) => {
      c.block(B.stone()).at([0, -1, 0]);
      c.sound("shear", 6, [0, 0, 0]);
      c.listens(c.block(B.of("minecraft:calibrated_sculk_sensor")).at([0, 1, 1]), { frequency: 6, radius: 16 });
    });
    const wool = { id: "test", info: (id: string) => (id === "minecraft:white_wool" ? { tags: ["minecraft:occludes_vibration_signals"] } : { tags: [] }), withTag: () => [] } as unknown as BlockRegistry;
    const pair = (dz: number, wall: boolean) =>
      assembly("pair", (f) => {
        f.add(Station).at([0, 0, 0]);
        f.add(Station).at([0, 0, dz]);
        if (wall) for (let y = -1; y <= 3; y++) for (let x = -2; x <= 2; x++) f.block(B.of("minecraft:white_wool")).at([x, y, Math.floor(dz / 2) + 1]);
      }).resolve();
    const crosstalk = (dz: number, wall: boolean) => checkVibrations(pair(dz, wall), wool).filter((d) => d.code === "sculk-crosstalk");
    assert.equal(crosstalk(6, false).length, 2, "each sensor hears both stations");
    assert.equal(crosstalk(6, true).length, 0, "a wool wall between them blocks the other station");
    assert.equal(crosstalk(20, false).length, 0, "more than 16 blocks apart");
  });

  it("reports a lone dust whose shape is left to chance", () => {
    const lone = (props: Record<string, string>) =>
      runChecks(assembly("t", (f) => void f.block(B.stone()).below(f.block(B.of("minecraft:redstone_wire", props)).at([0, 1, 0]))).resolve()).filter((d) => d.code === "lone-dust");
    assert.equal(lone({}).length, 1, "default state: a dot when pasted, a cross by hand");
    assert.equal(lone({ north: "side", east: "side", south: "side", west: "side" }).length, 0);
    assert.equal(lone({ north: "none", east: "none", south: "none", west: "none" }).length, 0);
    const line = assembly("t", (f) => {
      for (const x of [0, 1]) f.block(B.stone()).below(f.block(B.of("minecraft:redstone_wire")).at([x, 1, 0]));
    }).resolve();
    assert.equal(runChecks(line).filter((d) => d.code === "lone-dust").length, 0, "connected dust takes its shape from its neighbours");
  });

  it("reports double chest halves that do not join", () => {
    const chest = (facing: string, type: string) => B.of("minecraft:chest", { facing, type, waterlogged: false });
    const Pairs = component({ name: "Pairs" }, (c) => {
      // facing east: left joins south (+z), right joins north
      c.block(chest("east", "right")).at([0, 0, 0]);
      c.block(chest("east", "left")).at([0, 0, -1]);
      // swapped: each looks for its partner on the far side
      c.block(chest("east", "left")).at([3, 0, 0]);
      c.block(chest("east", "right")).at([3, 0, -1]);
    });
    const d = runChecks(assembly("p", (c) => void c.add(Pairs).at([0, 0, 0])).resolve()).filter((x) => x.code === "chest-pair");
    assert.deepEqual(d.map((x) => x.at).sort(), [[3, 0, -1], [3, 0, 0]]);
  });

  it("finds water open to the air and hoppers as its side walls, and reports accepted spots as info", () => {
    const Lane = component({ name: "Lane" }, (c) => {
      for (let x = 0; x < 3; x++) c.block(B.stone()).at([x, -1, 0]);
      c.block(B.water()).at([0, 0, 0]);
      c.keepClear([1, 0, 0]);
      c.block(B.hopper().outputTo("down")).at([2, 0, 0]);
      for (let x = 0; x < 2; x++) for (const z of [-1, 1]) c.block(B.stone()).at([x, 0, z]);
      c.accept("hopper-wall", [2, 0, 0], "test");
    });
    const d = runChecks(assembly("l", (c) => void c.add(Lane).at([0, 0, 0])).resolve());
    assert.deepEqual(d.filter((x) => x.code === "leaky-water").map((x) => x.at), [[-1, 0, 0]]);
    assert.equal(d.find((x) => x.code === "hopper-wall")?.severity, "info");
  });

  it("warns about a waterfall that loose items would float on, not about a one-cell drop", () => {
    const Drop = component({ name: "Drop", params: { depth: 1 } }, (c, { depth }) => {
      c.block(B.water()).at([0, 0, 0]);
      for (let y = -1; y >= -depth; y--) c.keepClear([0, y, 0]);
      c.block(B.chest()).at([0, -depth - 1, 0]);
      for (let y = 0; y >= -depth; y--) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) c.block(B.stone()).at([x, y, z]);
      c.block(B.stone()).at([0, 1, 0]);
    });
    const falls = (depth: number) => runChecks(assembly("d", (c) => void c.add(Drop, { depth }).at([0, 0, 0])).resolve()).filter((x) => x.code === "waterfall").length;
    assert.equal(falls(1), 0);
    assert.equal(falls(5), 1);
  });

  it("reports what a distribution network holds before its last consumer is supplied", () => {
    // A hopper line feeding a smoker through a branch hopper under each of its cells, fed from a port
    const Line = component({ name: "Line", params: { cells: 3 } }, (c, { cells }) => {
      for (let z = 0; z < cells; z++) {
        c.block(B.hopper().outputTo("south")).at([0, 1, z]);
        c.block(B.hopper().outputTo("east")).at([0, 0, z]);
        c.block(B.of("smoker", { facing: "east" })).at([1, 0, z]);
      }
      c.input("fuel", [0, 2, 0], { item: "minecraft:charcoal" });
    });
    const buffers = (cells: number) => runChecks(assembly("b", (c) => void c.add(Line, { cells }).at([0, 0, 0])).resolve()).filter((x) => x.code === "buffer");
    assert.equal(buffers(1).length, 0, "one consumer: nothing to distribute");
    const [d] = buffers(3);
    assert.equal(d?.severity, "info");
    // 6 hoppers × 5 slots + 3 smoker fuel slots, 64 charcoal each
    assert.match(d!.message, /3 smoker behind 9 containers \(6 hopper, 3 smoker\) with 33 slots = 2,112 charcoal/);
  });

  it("treats the taps under one water lane as one source, and a consumer as joining no networks", () => {
    // Two taps under one stream, each feeding a dispenser; a second, separate stream with its own two taps
    const Lane = component({ name: "Lane" }, (c) => {
      for (let z = 0; z < 4; z++) {
        if (z === 0) c.block(B.water()).at([0, 1, z]);
        else c.keepClear([0, 1, z]);
      }
      for (const z of [1, 3]) {
        c.block(B.hopper().outputTo("down")).at([0, 0, z]);
        c.block(B.of("dispenser", { facing: "down" })).at([0, -1, z]);
      }
      c.input("in", [0, 1, 0], { item: "minecraft:shulker_box" });
    });
    const d = runChecks(assembly("l", (c) => { c.add(Lane).at([0, 0, 0]); c.add(Lane).at([5, 0, 0]); }).resolve()).filter((x) => x.code === "buffer");
    assert.equal(d.length, 1);
    assert.match(d[0]!.message, /2 dispenser behind 4 containers .* = 28 shulker_box\. .*\(×2: the same from \(5,0,1\)\)/);
  });

  it("lets two parts share a plain wall, but not a block with state", () => {
    const Wall = component({ name: "Wall" }, (c) => void c.block(B.stone()).at([0, 0, 0]));
    const Gate = component({ name: "Gate" }, (c) => void c.block(B.of("oak_fence_gate", { open: true })).at([0, 0, 0]));
    const shared = assembly("shared", (c) => { c.add(Wall).at([0, 0, 0]); c.add(Wall).at([0, 0, 0]); }).resolve();
    assert.equal(shared.blocks.size, 1);
    assert.ok(!shared.diagnostics.some((d) => d.code === "overlap"));
    const clash = assembly("clash", (c) => { c.add(Gate).at([0, 0, 0]); c.add(Gate).at([0, 0, 0]); }).resolve();
    assert.ok(clash.diagnostics.some((d) => d.code === "overlap"));
  });

  it("a rate on an output needs an item", () => {
    const Bad = component({ name: "Bad" }, (c) => c.output("out", c.block(B.stone()).up, { rate: { perHour: 1, basis: "estimate" } }));
    assert.throws(() => Bad.instantiate(), /needs an item/);
  });
});

describe("assembly", () => {
  it("to() docks the only output onto the only input, left to right", () => {
    const a = assembly("t", (f) => {
      f.add(Source).at([10, 0, 10]).rotated(1).to(Pipe).to(Sink);
    });
    const r = a.resolve();
    assert.deepEqual(r.instances.get("Pipe#1")!.origin, [11, 0, 10]);
    assert.deepEqual(r.instances.get("Sink#1")!.origin, [12, 0, 10]);
    assert.equal(r.connections.length, 2);
    assert.deepEqual(errors(a), []);
  });

  it("to() explains ambiguous ports", () => {
    const Two = component({ name: "Two" }, (c) => {
      const s = c.block(B.stone());
      c.output("a", s.up);
      c.output("b", s.down);
    });
    assert.throws(() => assembly("t", (f) => void f.add(Two).to(Sink)), /exactly one output.*a, b/);
  });

  it("detects misaligned connections", () => {
    const a = new Assembly("t");
    const src = a.add(Source).at([0, 0, 0]);
    const sink = a.add(Sink).at([5, 0, 0]);
    a.connect(src.port("out"), sink.port("in"));
    assert.ok(errors(a).some((d) => d.code === "port-misaligned"));
  });

  it("detects overlap between instances", () => {
    const a = new Assembly("t");
    a.add(Sink).at([0, 0, 0]);
    a.add(Sink).at([0, 0, 0]);
    assert.ok(errors(a).some((d) => d.code === "overlap"));
  });

  it("keepClear: shared free cells are fine, blocks in them are not", () => {
    const Keep = component({ name: "Keep" }, (c) => c.keepClear([0, 0, 0]));
    const ok = assembly("t", (f) => {
      f.add(Keep).at([0, 0, 0]);
      f.add(Keep).at([0, 0, 0]);
    });
    assert.deepEqual(errors(ok), []);
    const bad = assembly("t", (f) => {
      f.add(Keep).at([0, 0, 0]);
      f.add(Sink).at([0, 0, 0]);
    });
    assert.ok(errors(bad).some((d) => d.code === "reserved-cell"));
  });

  it("row follows the rotation of the first instance", () => {
    const a = new Assembly("t");
    const row = a.row(Sink, 3, steps("forward", 2));
    row[0]!.at([0, 0, 0]).rotated(1);
    assert.deepEqual(a.resolve().instances.get("Sink#3")!.origin, [4, 0, 0]);
  });
});

describe("composition", () => {
  // A composite: source → pipe inside, with the pipe's output exposed
  const Feeder = component({ name: "Feeder" }, (c) => {
    const pipe = c.add(Source).to(Pipe);
    c.expose("out", pipe.port("out"));
  });

  it("exposed ports dock like own ports, at any depth, and resolve to the owner", () => {
    const a = assembly("t", (f) => {
      f.add(Feeder).at([0, 0, 0]).rotated(2).to(Sink);
    });
    const r = a.resolve();
    assert.ok(r.instances.has("Feeder#1/Pipe#1"));
    assert.deepEqual(r.instances.get("Sink#1")!.origin, [0, 0, 2]);
    assert.ok(r.connections.some((c) => c.from.instanceId === "Feeder#1/Pipe#1" && c.to.instanceId === "Sink#1"));
    assert.deepEqual(errors(a), []);
  });

  it("composites nest", () => {
    const Twice = component({ name: "Twice" }, (c) => {
      const f = c.add(Feeder);
      c.expose("out", f.port("out"));
    });
    const r = assembly("t", (f) => void f.add(Twice).to(Sink)).resolve();
    assert.ok(r.connections.some((c) => c.from.instanceId === "Twice#1/Feeder#1/Pipe#1"));
  });

  it("open ports of the root are not reported as unconnected", () => {
    const r = assembly("t", (f) => {
      const feeder = f.add(Feeder);
      f.expose("out", feeder.port("out"));
    }).resolve();
    assert.ok(!runChecks(r).some((d) => d.code === "unconnected-port"));
  });
});

describe("materials and environment", () => {
  const Wall = component({ name: "Wall" }, (c) => {
    c.line(B.of(c.material(M.solid)), [0, 0, 0], "up", 2);
  });
  const registry: BlockRegistry = {
    id: "fake",
    withTag: (tag) => (tag === "#redstack:solid" ? ["minecraft:stone", "minecraft:cobblestone"] : []),
    info: (id) =>
      ["minecraft:stone", "minecraft:cobblestone", "minecraft:sand"].includes(id)
        ? { id, kind: id, tags: [], properties: {}, defaultState: {}, fullCube: true, hasBlockEntity: false, color: [0, 0, 0] }
        : undefined,
  };

  it("uses the slot default unless the assembly overrides the role", () => {
    const def = assembly("t", (f) => void f.add(Wall)).resolve();
    assert.ok([...def.blocks.values()].every((b) => b.block.id === "minecraft:stone"));
    const cheap = assembly("t", (f) => void f.add(Wall), { materials: { solid: "minecraft:cobblestone" } }).resolve();
    assert.ok([...cheap.blocks.values()].every((b) => b.block.id === "minecraft:cobblestone"));
  });

  it("reports overrides outside the slot's tag and invalid block states", () => {
    const bad = assembly("t", (f) => void f.add(Wall), { materials: { solid: "minecraft:sand" } });
    assert.ok(errors(bad, registry).some((d) => d.code === "material-not-accepted"));
    const unknown = assembly("t", (f) => void f.add(component({ name: "X" }, (c) => void c.block(B.of("minecraft:nope")))));
    assert.ok(errors(unknown, registry).some((d) => d.code === "invalid-block-state"));
  });

  it("explicit material lists work without a registry tag", () => {
    const slot = material("frame", ["minecraft:stone"], "stone");
    assert.equal(slot.default, "minecraft:stone");
  });

  it("rates follow the environment", () => {
    assert.equal(hopperItemsPerHour(VANILLA_26_3), 9000);
    assert.equal(hopperItemsPerHour({ ...VANILLA_26_3, hopperTransferTicks: 4, hopperAmount: 2 }), 36_000);
  });
});
