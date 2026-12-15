import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { B, assembly, component, mirrored, runChecks } from "@redstack/core";
import { registry } from "@redstack/nucleation";
import { analyzeFlow } from "@redstack/flow";
import { blockStyle, figureDirection, itemsFor, toHtml, toSvg, toVizModel } from "./index.js";

const Source = component({ name: "Source", params: { rate: 20_000 } }, (c, { rate }) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.output("out", h.neighbor("forward"), { item: "minecraft:stone", rate: { perHour: rate, basis: "estimate" } });
});

const Pipe = component({ name: "Pipe" }, (c) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.input("in", h);
  c.output("out", h.neighbor("forward"));
  c.passes("in", "out", 9_000, "game-mechanic");
});

const Store = component({ name: "Store" }, (c) => {
  c.input("in", c.block(B.chest()));
  c.stores("in", 1728, "game-mechanic");
});

function model() {
  const r = assembly("viz-test", (a) => void a.add(Source).to(Pipe).to(Store)).resolve();
  const flow = analyzeFlow(r);
  return toVizModel(r, flow, [...runChecks(r), ...flow.diagnostics]);
}

describe("viz model", () => {
  it("marks the throttled output of a bottleneck, not its inputs", () => {
    const m = model();
    const into = m.edges.find((e) => e.to === "Pipe#1.in")!;
    const out = m.edges.find((e) => e.from === "Pipe#1.out")!;
    assert.equal(into.utilization, undefined);
    assert.ok((out.utilization ?? 0) > 2);
    assert.equal(out.perHour, 9_000);
    assert.ok(m.highlights.some((h) => h.severity === "warning" && /Bottleneck in Pipe#1/.test(h.message)));
  });

  it("summarizes yield and fill time", () => {
    assert.ok(model().summary.some((s) => s.startsWith("stone: 9000.0/h")));
  });

  it("reports the consumed external input rather than the supply chest's capacity", () => {
    const a = assembly("supply", (c) => {
      c.output("feed", [0, 0, 0], { external: true, item: "minecraft:moss_block", rate: { basis: "estimate", perHour: 1000 } });
      c.input("bin", [0, 0, 0]);
      c.connect(c.port("feed"), c.port("bin"));
      c.output("meal", [0, -1, 0]);
      c.converts("bin", "meal", { input: "minecraft:moss_block", output: "minecraft:bone_meal", maxPerHour: 100, outputPerInput: 0.1 }, "estimate");
      const store = c.add(Store).at([0, -1, 0]);
      c.connect(c.port("meal"), store.port("in"));
    }).resolve();
    const m = toVizModel(a, analyzeFlow(a));
    assert.ok(m.summary.includes("moss_block: 100.0/h required from outside"));
    assert.ok(m.summary.includes("bone_meal: 10.0/h into storage"));
  });

  it("shows an exposed port, lever and operating note after mirroring and rotation", () => {
    const Machine = component({ name: "Machine" }, (c) => {
      const lever = c.block(B.of("lever", { powered: true })).at([1, 0, 0]);
      c.input("start", lever, { kind: "signal", description: "Release to start." });
      c.note("Keep <left> clear.", lever);
      c.note("General setup.");
    });
    const a = assembly("machine", (c) => {
      const child = c.add(mirrored(Machine)).at([5, 3, 2]).rotated(1);
      c.expose("start", child.port("start"));
    }).resolve();
    const model = toVizModel(a);
    assert.deepEqual(model.notePins, [{ at: [5, 3, 1], messages: ["Signal: start. Release to start.", "Keep <left> clear."] }]);
    const html = toHtml(model);
    assert.doesNotMatch(html, /id="notetoggle"/);
    assert.match(toHtml(model, { glb: new Uint8Array() }), /id="notetoggle"/);
    // One numbered step per pinned block, both notes in it, the place shown and clickable
    assert.match(html, /<button class="pin-ref" data-at="5,3,1"[^>]*>1<\/button><div><p>Signal: start\. Release to start\.<\/p><p>Keep &lt;left> clear\.<\/p><span class="coord">\(5, 3, 1\)<\/span>/);
    assert.match(html, /<summary>All details \(3\)[\s\S]*General setup[\s\S]*Lever at \(5, 3, 1\), saved powered/);
  });

  it("pins a note repeated in copies of a part once, and only notes placed at a block", () => {
    const Part = component({ name: "Part" }, (c) => {
      c.note("Fill this chest.", c.block(B.chest()).at([0, 0, 0]));
      c.note("Built from 12 hoppers.");
    });
    const model = toVizModel(assembly("copies", (c) => {
      for (let i = 0; i < 3; i++) c.add(Part).at([4 * i, 0, 0]);
    }).resolve());
    assert.deepEqual(model.notePins, [{ at: [0, 0, 0], messages: ["Fill this chest. (×3)"], also: [[4, 0, 0], [8, 0, 0]] }]);
    assert.deepEqual(model.operation, ["(0, 0, 0): Fill this chest. (×3: the same at (4, 0, 0), (8, 0, 0))"]);
    assert.equal(model.details?.length, 3);
  });

  it("links operating steps to their own blocks even when the instruction repeats", () => {
    const model = toVizModel(assembly("guide", (c) => {
      const inputs = [0, 3].map((x) => c.block(B.chest()).at([x, 0, 0]));
      c.operate("Load", "Use both chests.", inputs.map((at, i) => ({ label: `Chest ${i + 1}`, at, note: "Add <boxes>." })));
    }).resolve());
    const html = toHtml(model);
    assert.match(html, /data-at="0,0,0"[^>]*><b>1<\/b>Chest 1/);
    assert.match(html, /data-at="3,0,0"[^>]*><b>1<\/b>Chest 2/);
    assert.match(html, /Add &lt;boxes>/);
    assert.match(toSvg(model, { selected: [3, 0, 0], highlights: false }), /Selected block/);
  });

  it("keeps a shared instruction at the second block when the first also has its own note", () => {
    const model = toVizModel(assembly("shared", (c) => {
      c.note("Switch off first.", [0, 0, 0]);
      c.operate("Stock", "Fill both.", [0, 3].map((x) => ({ at: [x, 0, 0], note: "Add boxes.", label: `Loader ${x}` })));
    }).resolve());
    assert.deepEqual(model.notePins?.[1], { at: [3, 0, 0], messages: ["Add boxes."] });
    assert.match(toHtml(model), /<b>2<\/b>Loader 3/);
  });

  it("shows settled water but counts only the source the player pours", () => {
    const buildSource = assembly("stream", (c) => { c.block(B.water()).at([0, 0, 0]); }).resolve();
    const wet = assembly("stream", (c) => {
      c.block(B.water()).at([0, 0, 0]);
      c.block(B.water().with({ level: 1 })).at([1, 0, 0]);
    }).resolve();
    const model = toVizModel(wet, undefined, [], { buildSource });
    assert.equal(model.blocks.length, 2);
    assert.deepEqual(model.build?.materials, [{ item: "water_bucket", count: 1 }]);
  });
});

describe("build info", () => {
  it("gives the size and the items a player places", () => {
    const m = model();
    assert.deepEqual(m.build?.size, [1, 1, 3]);
    assert.deepEqual(m.build?.materials, [{ item: "hopper", count: 2 }, { item: "chest", count: 1 }]);
    const html = toHtml(m);
    assert.match(html, /<span class="val">1 × 1 × 3<\/span>/);
    assert.match(html, /room to dig out: 3 \(100 % of it built\)/);
    assert.match(html, /2 kinds, 3 blocks: 2 inventory slots, about 1 shulker boxes/);
    assert.match(html, /<tr data-item="hopper">[\s\S]*?<td class="num">2<\/td>/);
  });

  it("maps block states to items", () => {
    assert.deepEqual(itemsFor("minecraft:redstone_wall_torch", {}), [["redstone_torch", 1]]);
    assert.deepEqual(itemsFor("minecraft:oak_wall_sign", { facing: "east" }), [["oak_sign", 1]]);
    assert.deepEqual(itemsFor("minecraft:redstone_wire", {}), [["redstone", 1]]);
    assert.deepEqual(itemsFor("minecraft:water", { level: 0 }), [["water_bucket", 1]]);
    assert.deepEqual(itemsFor("minecraft:water_cauldron", { level: 3 }), [["cauldron", 1], ["water_bucket", 1]]);
    assert.deepEqual(itemsFor("minecraft:stone_slab", { type: "double", waterlogged: false }), [["stone_slab", 2]]);
    assert.deepEqual(itemsFor("minecraft:chest", { waterlogged: true }), [["water_bucket", 1], ["chest", 1]]);
    assert.deepEqual(itemsFor("minecraft:bubble_column", {}), []);
  });
});

describe("svg renderer", () => {
  it("draws blocks, a hot flow label and finding outlines", () => {
    const svg = toSvg(model());
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    assert.match(svg, /<title>Pipe#1\nminecraft:hopper\[enabled=true,facing=north\]/);
    assert.match(svg, /fill="#e5484d"[^>]*\/><text[^>]*>9,000\/h</);
    assert.match(svg, /<title>warning: Bottleneck/);
  });

  it("rotation changes the picture, four turns do not", () => {
    const m = model();
    assert.notEqual(toSvg(m, { rotation: 1 }), toSvg(m, { rotation: 0 }));
    assert.equal(toSvg(m, { rotation: 4 }), toSvg(m, { rotation: 0 }));
  });

  it("maxY cuts away blocks above", () => {
    const Tower = component({ name: "Tower" }, (c) => void c.block(B.glass()).above(c.block(B.stone())));
    const m = toVizModel(assembly("tower", (a) => void a.add(Tower)).resolve());
    assert.match(toSvg(m), /minecraft:glass/);
    assert.doesNotMatch(toSvg(m, { maxY: 0 }), /minecraft:glass/);
  });
});

describe("headline figures", () => {
  it("shows what a build delivers and needs, with the basis, and a test's result", () => {
    const a = assembly("farm", (c) => {
      c.block(B.chest()).at([0, 0, 0]);
      c.delivers("minecraft:dried_kelp_block", 11_480, "measured", "kelp-factory-v2-2-long");
      c.needs("minecraft:charcoal", 12_960, "game-mechanic");
    }).resolve();
    const m = toVizModel(a, undefined, [], { test: { scenario: "s", backend: "fabric-carpet", passed: true, measuredPerHour: { "minecraft:dried_kelp_block": 22_960, "minecraft:shulker_box": 0, "minecraft:dried_kelp_block@rejects": 0, "*": 1 }, ticks: 216_000, runs: 1 } });
    assert.deepEqual(m.datasheet?.map((d) => [d.kind, d.item, d.perHour]), [["delivers", "minecraft:dried_kelp_block", 11_480], ["needs", "minecraft:charcoal", 12_960]]);
    const html = toHtml(m);
    assert.match(html, /<h2>Output<\/h2><div class="fig big"><span class="val">11,480<small>\/h<\/small><\/span> <span class="what">dried kelp block<\/span> <span class="basis b-measured" title="kelp-factory-v2-2-long">measured<\/span>/);
    assert.match(html, /Inputs per hour[\s\S]*12,960[\s\S]*charcoal[\s\S]*game mechanic/);
    assert.match(html, /Test <span class="badge pass">passed<\/span>[\s\S]*22,960[\s\S]*s · fabric-carpet · 3 game hours/);
    assert.match(toHtml({ ...m, test: { ...m.test!, ticks: 72_001 } }), /1 game hour\b/);
    assert.doesNotMatch(html.split("</header>")[0]!, /shulker box|@rejects/);
  });

  it("groups findings by check, the worst first", () => {
    const html = toHtml({ ...model(), highlights: [
      { at: [0, 0, 0], severity: "info", message: "fine", code: "hopper-wall" },
      { at: [1, 0, 0], severity: "warning", message: "look", code: "possible-crosstalk" },
      { at: [2, 0, 0], severity: "warning", message: "look", code: "possible-crosstalk" },
    ] });
    assert.match(html, /<details class="group" data-sev="warning" open><summary><span class="sev-warning">warning<\/span> <b>possible-crosstalk<\/b> <span class="pill">2<\/span>[\s\S]*data-at="1,0,0"[\s\S]*data-at="2,0,0"[\s\S]*<details class="group" data-sev="info"><summary>/);
  });
});

describe("html viewer", () => {
  it("selects a reproducible figure angle in degrees", () => {
    assert.deepEqual(figureDirection(null), [0.9, 0.75, 0.55]);
    assert.deepEqual(figureDirection("0,0"), [0, 0, 1]);
    const [x, y, z] = figureDirection("90,30");
    assert.ok(Math.abs(x - Math.sqrt(3) / 2) < 1e-10 && Math.abs(y - 0.5) < 1e-10 && Math.abs(z) < 1e-10);
    for (const value of ["45", "15,", "nan,4", "20,-90", "15,2,3"]) assert.throws(() => figureDirection(value), /degrees/);
  });
  it("is standalone: inlines the renderer and the model, escapes closing tags", () => {
    const html = toHtml({ ...model(), name: "a </script> b" });
    assert.match(html, /export function renderSvg/);
    assert.match(html, /const model = \{/);
    assert.doesNotMatch(html, /sourceMappingURL/);
    assert.equal(html.match(/<\/script>/g)?.length, 1);
    assert.doesNotMatch(html, /a <\/script> b/);
  });

  it("contains syntactically valid module scripts, with and without 3D", () => {
    const fakeGlb = new Uint8Array([0x67, 0x6c, 0x54, 0x46]);
    const three = { three: "", BufferGeometryUtils: "", GLTFLoader: "", OrbitControls: "", CSS2DRenderer: "" };
    for (const html of [toHtml(model()), toHtml(model(), { glb: fakeGlb }), toHtml(model(), { glb: fakeGlb, three })]) {
      for (const [, script] of html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) {
        const file = join(mkdtempSync(join(tmpdir(), "redstack-viz-")), "viewer.mjs");
        writeFileSync(file, script!);
        execFileSync(process.execPath, ["--check", file]); // throws on a syntax error
      }
    }
  });

  it("loads three.js only when a 3D model is embedded, and from jsDelivr only without embedded sources", () => {
    assert.doesNotMatch(toHtml(model()), /jsdelivr|import\(/);
    assert.match(toHtml(model(), { glb: new Uint8Array([1]) }), /cdn\.jsdelivr\.net\/npm\/three@0\.170\.0\//);
    const three = { three: "export const x = 1;", BufferGeometryUtils: "", GLTFLoader: "", OrbitControls: "", CSS2DRenderer: "" };
    const html = toHtml(model(), { glb: new Uint8Array([1]), three });
    assert.doesNotMatch(html, /jsdelivr/);
    assert.match(html, /createObjectURL/);
  });
});

describe("block styles from the registry", () => {
  it("derives colour, shape and transparency from block facts", () => {
    assert.equal(blockStyle(registry.info("minecraft:oak_fence")!).shape, "post");
    assert.equal(blockStyle(registry.info("minecraft:stone_slab")!).shape, "slab");
    assert.equal(blockStyle(registry.info("minecraft:glass")!).opacity, 0.45);
    assert.equal(blockStyle(registry.info("minecraft:stone")!).solid, true);
    assert.match(blockStyle(registry.info("minecraft:cactus")!).color, /^#[0-9a-f]{6}$/);
  });

  it("the model carries styles when a registry is given", () => {
    const r = assembly("t", (a) => void a.add(Store)).resolve();
    assert.equal(toVizModel(r).blocks[0]!.style, undefined);
    assert.equal(toVizModel(r, undefined, [], { registry }).blocks[0]!.style!.shape, "inset");
  });
});

describe("build figures", () => {
  it("counts the containers to fill by hand besides the blocks to place", () => {
    const a = assembly("t", (f) => {
      f.block(B.of("minecraft:barrel", { facing: "up", open: false }).containing(["minecraft:cobblestone", 704])).at([0, 0, 0]);
      f.block(B.stone()).at([1, 0, 0]);
      f.block(B.chest()).at([2, 0, 0]);
    }).resolve();
    const build = toVizModel(a).build!;
    assert.equal(build.blocks, 3);
    assert.equal(build.handSteps, 1, "only the barrel has contents to put in");
  });
});

describe("item frames in the viewer", () => {
  const labelled = () =>
    assembly("labelled", (f) => {
      f.block(B.of("minecraft:stone")).at([-2, -1, -2]);
      f.block(B.of("minecraft:stone")).at([2, 1, 2]);
      f.label(f.block(B.chest().with({ facing: "south" })).at([0, 0, 0]), "minecraft:pumpkin");
    }).resolve();

  it("lists each frame with its item, and counts frames and items as materials and hand steps", () => {
    const m = toVizModel(labelled(), undefined, [], { icons: { "minecraft:pumpkin": "data:image/png;base64,AAAA", "minecraft:dirt": "data:x" } });
    assert.equal(m.frames?.length, 1);
    assert.equal(m.frames![0]!.item, "minecraft:pumpkin");
    assert.deepEqual(Object.keys(m.icons ?? {}), ["minecraft:pumpkin"], "only the icons of framed items");
    const materials = Object.fromEntries(m.build!.materials.map((x) => [x.item, x.count]));
    assert.equal(materials["item_frame"], 1);
    assert.equal(materials["pumpkin"], 1);
    assert.equal(m.build!.handSteps, 1);
  });

  it("draws a framed icon in the plan and the 3D view, and lists it under Operate", () => {
    const m = toVizModel(labelled(), undefined, [], { icons: { "minecraft:pumpkin": "data:image/png;base64,AAAA" } });
    const svg = toSvg(m);
    assert.match(svg, /<g class="frame"><title>Item frame: pumpkin/);
    assert.match(svg, /<image href="data:image\/png;base64,AAAA"/);
    const html = toHtml(m);
    assert.match(html, /class="frame-ref" data-at="0,0,1"/);
    // Without an icon the plan names the item
    assert.match(toSvg(toVizModel(labelled())), />pum</);
  });
});
