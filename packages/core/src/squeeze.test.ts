import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type Vec3, assembly, component, solveLayout, squeezeBox, squeezeEdits, squeezePlan, squeezeUnits } from "./index.js";

/** A chest whose output (the cell below it) starts a hopper route */
const Source = component({ name: "Source" }, (c) => {
  const chest = c.block(B.chest());
  c.output("out", chest.down, { item: "minecraft:cobblestone", rate: { perHour: 9_000, basis: "estimate" } });
});
const Store = component({ name: "Store" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 27 * 64, "game-mechanic");
});
const Stone = component({ name: "Stone" }, (c) => void c.block(B.stone()).at([0, 0, 0]));
/** A stone with an output in front (+z) and an input behind it, to dock and connect */
const Link = component({ name: "Link" }, (c) => {
  c.block(B.stone()).at([0, 0, 0]);
  c.output("out", [0, 0, 1], { kind: "signal" });
  c.input("in", [[0, 0, 0]], { kind: "signal" });
});

describe("squeeze: what moves together and what pins it", () => {
  const design = assembly("pins", (f) => {
    f.add(Stone, {}, "anchor").at([0, 0, 0]);
    // Docked: moves with its target
    const lone = f.add(Link, {}, "lone").at([10, 0, 0]);
    f.add(Link, {}, "docked").attach("in", lone.port("out"));
    // Connected: two `.at` parts tied by a connection move as one unit
    const a = f.add(Link, {}, "a").at([0, 0, 10]);
    const b = f.add(Link, {}, "b").at([0, 0, 11]);
    f.connect(a.port("out"), b.port("in"));
    // Touches a block the assembly places by hand
    f.add(Stone, {}, "byHand").at([20, 0, 0]);
    f.block(B.stone()).at([21, 0, 0]);
    // Connected to a port of the assembly itself
    f.output("out", [30, 0, 0], { kind: "signal" });
    const onPort = f.add(Link, {}, "onPort").at([30, 0, -1]);
    f.connect(onPort.port("out"), f.port("out"));
  });

  it("groups docked and connected parts and names the pin of the others", () => {
    const u = squeezeUnits(design.resolve());
    const part = (id: string) => u.parts.find((p) => p.id === id)!;
    assert.equal(part("anchor").pin, "anchor");
    assert.equal(part("byHand").pin, "hand-placed blocks");
    assert.match(part("byHand").why, /\(21,0,0\)/);
    assert.equal(part("pins").pin, "hand-placed blocks");
    assert.equal(part("lone").pin, undefined);
    assert.equal(part("docked").unit, part("lone").unit, "a docked part moves with its target");
    assert.match(part("docked").why, /docked onto lone/);
    assert.equal(part("a").unit, part("b").unit, "a connection ties two .at parts");
    assert.equal(part("a").how, "connect");
    const units = u.units.map((x) => [...x.members].sort().join("+")).sort();
    assert.deepEqual(units, ["a+b", "docked+lone"]);
    assert.equal(part("onPort").pin, "assembly port");
    assert.deepEqual(u.units.find((x) => x.members.includes("lone"))!.anchors, ["lone"], "only the .at part's offset changes");
    assert.equal(u.searched, false);
  });

  it("pins a part docked onto a port of the assembly, and parts the caller names", () => {
    const d = assembly("root-port", (f) => {
      f.add(Stone, {}, "anchor").at([0, 0, 0]);
      f.output("out", [5, 0, 0], { kind: "signal" });
      f.add(Link, {}, "docked").attach("in", f.port("out"));
      f.add(Stone, {}, "kept").at([0, 0, 5]);
    });
    const u = squeezeUnits(d.resolve(), { fixed: ["kept"] });
    assert.equal(u.parts.find((p) => p.id === "docked")!.pin, "assembly port");
    assert.equal(u.parts.find((p) => p.id === "kept")!.pin, "kept fixed");
    assert.equal(u.units.length, 0);
    assert.throws(() => squeezeUnits(d.resolve(), { fixed: ["nope"] }), /no part "nope"/);
  });
});

describe("squeeze: design variants", () => {
  const far = (at: Vec3) =>
    assembly("far", (f) => {
      const src = f.add(Source, {}, "src").at([0, 3, 0]);
      const dst = f.add(Store, {}, "dst").at(at);
      f.route(src.port("out"), dst.port("in"));
    });

  it("records how each child is placed and moves .at children by an offset", () => {
    const d = far([6, 0, 0]);
    const r = d.resolve({ moves: { dst: [-2, 0, 0] } });
    assert.deepEqual(r.instances.get("dst")!.origin, [4, 0, 0]);
    assert.deepEqual(r.instances.get("dst")!.placedBy, { kind: "at" });
    assert.equal(r.instances.get("HopperRoute#1")!.placedBy, undefined, "generated routes have no placement of their own");
    assert.deepEqual(d.resolve().instances.get("dst")!.origin, [6, 0, 0], "a variant does not change the design");
    assert.throws(() => d.resolve({ moves: { nope: [1, 0, 0] } }), /no such child/);
  });

  it("moves a part closer while the route can be laid again, and says how to change the source", () => {
    const d = far([6, 0, 0]);
    const before = d.resolve();
    const plan = squeezePlan((v) => d.resolve(v));
    assert.ok(plan.checkpoints.length > 0);
    const last = plan.checkpoints.at(-1)!;
    assert.ok(last.volume < plan.before.volume);
    assert.ok(last.blocks < plan.before.blocks, "a shorter route needs fewer hoppers");
    const after = d.resolve(last.variant);
    assert.ok(!after.diagnostics.some((x) => x.severity === "error"));
    // The store moved, the source (the anchor) did not
    assert.deepEqual(after.instances.get("src")!.origin, [0, 3, 0]);
    const [edit] = squeezeEdits(before, last.variant);
    assert.match(edit!, /^dst: \.at\(\[6, 0, 0\]\) → \.at\(\[\d+, -?\d+, -?\d+\]\)$/);
    // A move that breaks the route is refused by the checks: hoppers cannot carry items up
    assert.ok(!Object.values(last.variant.moves ?? {}).some((m) => m[1] > 2), "the store never goes above the source");
  });

  it("finds nothing to do when every part is pinned", () => {
    const d = assembly("pinned", (f) => {
      const a = f.add(Link, {}, "a").at([0, 0, 0]);
      f.add(Link, {}, "b").attach("in", a.port("out"));
    });
    const plan = squeezePlan((v) => d.resolve(v));
    assert.equal(plan.units.units.length, 0);
    assert.equal(plan.steps.length, 0);
    assert.equal(plan.checkpoints.length, 0);
  });
});

describe("squeeze: a box for the layout search", () => {
  const item = (id: string) => ({
    id,
    options: [{ rotation: 0 as const, shape: { blocks: [[0, 0, 0]] as Vec3[], clear: [] as Vec3[], ports: new Map<string, Vec3[]>() } }],
    min: [-5, 0, -5] as Vec3,
    max: [5, 0, 5] as Vec3,
  });

  it("keeps the items inside the box, and fails when nothing fits", () => {
    const base = { fixedBlocks: [[0, 0, 0]] as Vec3[], fixedClear: [], links: [], evaluate: () => ({ hoppers: 0, cells: [] }) };
    const inside = solveLayout({ ...base, items: [item("x")], box: { min: [3, 0, 3], max: [4, 0, 4] } });
    assert.ok(inside.placements);
    const o = inside.placements.get("x")!.origin;
    assert.ok(o[0] >= 3 && o[0] <= 4 && o[2] >= 3 && o[2] <= 4);
    const none = solveLayout({ ...base, items: [item("x")], box: { min: [9, 0, 9], max: [9, 0, 9] } });
    assert.equal(none.placements, undefined);
    assert.equal(none.impossible, true);
  });

  it("is refused when routed cells leave it", () => {
    const r = solveLayout({
      fixedBlocks: [[0, 0, 0]],
      fixedClear: [],
      items: [item("x")],
      links: [],
      box: { min: [-5, 0, -5], max: [5, 0, 5] },
      evaluate: () => ({ hoppers: 1, cells: [[0, 4, 0]] }),
    });
    assert.equal(r.placements, undefined);
  });

  it("keeps a design's free parts and their routes inside a layout box", () => {
    const d = assembly("searched", (f) => {
      const src = f.add(Source, {}, "src").at([0, 4, 0]);
      const dst = f.add(Store, {}, "dst").free({ rotations: [0], within: { min: [-6, -2, -6], max: [6, 3, 6] } });
      f.route(src.port("out"), dst.port("in"));
    });
    // A column under the source's output: the store and the hoppers must go there
    const box = { min: [0, -2, 0] as Vec3, max: [0, 3, 0] as Vec3 };
    const boxed = d.resolve({ layoutBox: box });
    assert.ok(!boxed.diagnostics.some((x) => x.severity === "error"), boxed.diagnostics.map((x) => x.message).join("; "));
    for (const b of boxed.blocks.values()) {
      if (b.instanceId === "src") continue;
      assert.ok(b.pos.every((v, i) => v >= box.min[i]! && v <= box.max[i]!), `${b.instanceId} at ${b.pos.join(",")}`);
    }
    const impossible = d.resolve({ layoutBox: { min: [20, 0, 0], max: [21, 1, 1] } });
    assert.ok(impossible.diagnostics.some((x) => x.code === "layout-failed"));
    // The plan tries layout boxes when the search places parts
    assert.equal(squeezePlan((v) => d.resolve(v)).units.searched, true);
  });
});
