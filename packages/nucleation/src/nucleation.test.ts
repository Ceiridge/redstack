import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";
import { Schematic } from "nucleation";
import { B, CLASS_TAGS, M, STONE_LIKE, WINDOW_LIKE, WOOD_LIKE, assembly, billOfMaterials, component, formatBlock, mirrored, runChecks } from "@redstack/core";
import {
  blockEntityFields,
  defaultResourcePackPath,
  diffSchematics,
  meshGlb,
  nucleationReader,
  nucleationWriter,
  readHopperMinecarts,
  readItemFrames,
  readSnapshot,
  registry,
  schematicComponent,
  toNucleationSchematic,
} from "./index.js";

const Probe = component({ name: "Probe" }, (c) => {
  const h = c.block(B.hopper().outputTo("forward"));
  c.block(B.comparator("subtract").signalTowards("right")).below(h);
  c.keepClear(h.up);
  c.block(B.fence(c.material(M.cactusBreaker))).rightOf(h);
});

describe("schematic export", () => {
  it("reports moves by default and finds a filter refill after opt-in alignment", () => {
    const line = (x: number, n: number) => assembly("diff", f => {
      for (let i = 0; i < 6; i++) f.block(B.stone()).at([x + i, -1, 0]);
      f.block(B.hopper().outputTo("east").containing(["minecraft:stone", n])).at([x, 0, 0]);
    }).resolve();
    const file = (x: number, n: number) => ({ format: "litematic" as const, bytes: nucleationWriter.write(line(x, n), { format: "litematic" }).bytes });
    const a = file(-4, 17), b = file(7, 18);
    assert.deepEqual(diffSchematics(line(-4, 17), a).changes, []);
    assert.equal(diffSchematics(a, b).counts.removed, 7);
    const d = diffSchematics(a, b, true);
    assert.deepEqual(d.offset, [11, 0, 0]);
    assert.deepEqual(d.counts, { added: 0, removed: 0, changed: 0, dataOnly: 1 });
    assert.deepEqual(d.changes[0]?.at, [7, 0, 0]);
  });
  it("keeps the contents of identical block states separate across a batch", () => {
    const a = assembly("primed", f => {
      for (const x of [-1, 0, 1]) f.block(B.hopper().outputTo("east").containing(["minecraft:stone", x === 0 ? 17 : 63])).at([x, 0, 0]);
    }).resolve();
    for (const format of ["litematic", "schem"] as const) {
      const { bytes } = nucleationWriter.write(a, { format });
      const bins = [...nucleationReader.read(bytes, format)].sort((a, b) => a.pos[0] - b.pos[0]);
      assert.deepEqual(bins.map(b => blockEntityFields(b.nbt!).items[0]?.count), [63, 17, 63]);
      assert.ok(bins.every(b => b.block.includes("facing=east")));
    }
  });
  it("replays file inventories and directions at negative coordinates without restoring the design's defaults", () => {
    const build = (x: number, stock: number) => assembly("stock", (a) => {
      a.block(B.hopper().outputTo(stock ? "east" : "west").containing(["minecraft:stone", stock || 1])).at([x, -1, 0]);
    }).resolve();
    const { bytes } = nucleationWriter.write(build(-4, 17), { format: "litematic", targetDataVersion: 4790 });
    const h = readSnapshot(build(-4, 0), bytes).blocks.get("-4,-1,0")!;
    assert.equal(h.block.props.facing, "east");
    assert.equal(h.block.items?.[0]?.count, 17);
    assert.throws(() => readSnapshot(build(-3, 0), bytes), /Unexpected minecraft:hopper/);
  });

  it("rejects a powered comparator whose signal was lost in the file", () => {
    const a = assembly("s", (f) => f.block(B.comparator().with({ powered: true })).at([-4, -1, 0])).resolve();
    assert.throws(() => readSnapshot(a, nucleationWriter.write(a, { format: "litematic" }).bytes), /Missing comparator output/);
  });
  for (const rotation of [0, 1, 2, 3]) {
    it(`litematic round trip keeps all block states (rotation ${rotation})`, () => {
      const r = assembly("probe", (f) => void f.add(Probe).at([3, 5, 7]).rotated(rotation)).resolve();
      const { bytes } = nucleationWriter.write(r, { format: "litematic" });
      const got = nucleationReader.read(bytes, "litematic").map((b) => `${b.pos.join(",")}=${b.block}`).sort();
      const expected = [...r.blocks.values()].map((b) => `${b.pos.join(",")}=${formatBlock(b.block)}`).sort();
      assert.deepEqual(got, expected);
    });
  }

  it("imports a schematic as a component, with ports on found blocks", () => {
    const r = assembly("probe", (f) => void f.add(Probe)).resolve();
    const { bytes } = nucleationWriter.write(r, { format: "litematic" });
    const Imported = schematicComponent({
      name: "Imported",
      bytes,
      format: "litematic",
      setup: (c, find) => c.input("in", find("minecraft:hopper")),
    });
    const t = Imported.instantiate();
    assert.equal(t.blocks.length, 3);
    assert.ok(t.blocks.every((b) => b.pos.every((n) => n >= 0)));
    assert.equal(t.ports.get("in")!.cells.length, 1);
  });
});

describe("block registry", () => {
  it("knows blocks, states and tags", () => {
    const fence = registry.info("minecraft:oak_fence")!;
    assert.equal(fence.kind, "minecraft:fence");
    assert.deepEqual(fence.properties["east"], ["false", "true"]);
    assert.ok(registry.withTag("#minecraft:fences").includes("minecraft:spruce_fence"));
    assert.equal(registry.info("minecraft:not_a_block"), undefined);
  });

  it("defines #redstack:solid without sand, glass, slime or containers", () => {
    const solid = registry.withTag("#redstack:solid");
    for (const id of ["minecraft:stone", "minecraft:cobblestone", "minecraft:oak_planks", "minecraft:oak_log"]) assert.ok(solid.includes(id), id);
    for (const id of ["minecraft:sand", "minecraft:glass", "minecraft:slime_block", "minecraft:chest", "minecraft:redstone_block"]) assert.ok(!solid.includes(id), id);
    assert.ok(registry.withTag("#redstack:glass").includes("minecraft:tinted_glass"));
  });

  it("validates block states and materials of a design", () => {
    const ok = assembly("ok", (f) => void f.add(Probe)).resolve();
    assert.deepEqual(runChecks(ok, { registry }).filter((d) => d.severity === "error"), []);
    const wrongMaterial = assembly("x", (f) => void f.add(Probe), { materials: { cactusBreaker: "minecraft:stone" } }).resolve();
    assert.ok(runChecks(wrongMaterial, { registry }).some((d) => d.code === "material-not-accepted"));
    const badState = assembly("x", (f) => void f.add(component({ name: "X" }, (c) => void c.block(B.of("hopper", { facing: "up" }))))).resolve();
    assert.ok(runChecks(badState, { registry }).some((d) => d.code === "invalid-block-state"));
  });

  it("bill of materials counts blocks by id", () => {
    const bom = billOfMaterials(assembly("p", (f) => void f.add(Probe)).resolve());
    assert.deepEqual(bom.map((b) => b.id).sort(), ["minecraft:comparator", "minecraft:hopper", "minecraft:oak_fence"]);
  });
});

it("renders a nonempty GLB without Minecraft assets", () => {
  const glb = Buffer.from(meshGlb(assembly("preview", f => f.add(Probe)).resolve(), { procedural: true }));
  assert.equal(glb.toString("ascii", 0, 4), "glTF");
  assert.equal(glb.readUInt32LE(8), glb.length);
  assert.ok(JSON.parse(glb.toString("utf8", 20, 20 + glb.readUInt32LE(12))).meshes.length);
});

describe("3D mesh", { skip: !existsSync(defaultResourcePackPath()) && "resource pack missing (pnpm assets)" }, () => {
  it("produces a binary glTF", () => {
    const glb = meshGlb(assembly("p", (f) => void f.add(Probe)).resolve());
    assert.equal(Buffer.from(glb.subarray(0, 4)).toString("ascii"), "glTF");
  });

  it("leaves item frame geometry to the viewer", () => {
    const r = assembly("frames", (c) => c.label(c.block(B.chest()), "minecraft:pumpkin")).resolve();
    assert.equal(r.frames?.length, 1);
    const vertices = (mesh: Uint8Array) => {
      const data = Buffer.from(mesh);
      const json = JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12))) as { accessors: { type: string; count: number }[] };
      return json.accessors.filter((a) => a.type === "VEC3").reduce((n, a) => n + a.count, 0);
    };
    const base = vertices(meshGlb({ ...r, frames: [] }));
    assert.ok(base > 0);
    assert.equal(vertices(meshGlb(r)), base);
  });
});

describe("container contents", () => {
  it("are written into the schematic as block-entity NBT", () => {
    const a = assembly("filter", (f) => void f.block(B.hopper().containing(["minecraft:stone", 18], ["minecraft:stick", 4])).at([0, 0, 0])).resolve();
    const s = toNucleationSchematic(a);
    try {
      const be = JSON.parse(s.getAllBlockEntitiesSnbtJson()) as Array<{ snbt: string }>;
      assert.match(be[0]!.snbt, /Slot:0B,count:18,id:"minecraft:stone"/);
      assert.match(be[0]!.snbt, /Slot:1B,count:4,id:"minecraft:stick"/);
    } finally {
      s.clearContents();
    }
  });
});

describe("block entities on import", () => {
  it("keeps a stationary pickup inside its support after mirroring, rotation and a 4790 export", () => {
    const pickup = component({ name: "Pickup" }, c => {
      c.block(B.of("minecraft:glass")).at([1, 0, 0]);
      c.hopperCart([1, 0, 0]);
    });
    const design = assembly("line", f => void f.add(mirrored(pickup)).at([-5, -2, 4]).rotated(1)).resolve();
    assert.deepEqual(design.hopperCarts, [[-5, -2, 3]]);
    assert.equal(billOfMaterials(design).find(b => b.id === "minecraft:hopper_minecart")?.count, 1);
    const { bytes } = nucleationWriter.write(design, { format: "litematic", targetDataVersion: 4790 });
    assert.deepEqual(readHopperMinecarts(bytes, "litematic"), [{ at: [-4.5, -2, 3.5], motion: [0, 0, 0] }]);
    assert.deepEqual(readSnapshot(design, bytes).hopperCarts, design.hopperCarts);
    const missing = nucleationWriter.write({ ...design, hopperCarts: [] }, { format: "litematic" });
    assert.throws(() => readSnapshot(design, missing.bytes), /minecarts differ/);
  });

  it("imports empty hopper carts at their sub-block positions with their saved velocity", () => {
    const a = assembly("track", (c) => void c.block(B.stone()).at([0, 0, 0])).resolve();
    const s = toNucleationSchematic(a);
    try {
      s.addEntityFromSnbt('{id:"minecraft:hopper_minecart",Pos:[0.5d,1.0625d,0.5d],Motion:[-0.125d,0d,0d]}');
      s.addEntityFromSnbt('{id:"minecraft:item_frame",Pos:[1d,1d,1d]}');
      assert.deepEqual(readHopperMinecarts(Buffer.from(s.toLitematicB64(), "base64"), "litematic"),
        [{ at: [0.5, 1.0625, 0.5], motion: [-0.125, 0, 0] }]);
    } finally {
      s.clearContents();
    }
  });

  it("can omit block entity data without removing the block", () => {
    const a = assembly("bins", (c) => {
      c.block(B.hopper().containing(["minecraft:stone", 5])).at([0, 0, 0]);
      c.block(B.chest().containing(["minecraft:stone", 4])).at([1, 0, 0]);
    }).resolve();
    const { bytes } = nucleationWriter.write(a, { format: "litematic" });
    const imported = schematicComponent({ name: "Bins", bytes, format: "litematic", includeBlockEntity: (pos) => pos[0] === 1 });
    const r = assembly("filtered", (c) => void c.add(imported)).resolve();
    assert.equal(r.blocks.get("0,0,0")?.block.id, "minecraft:hopper");
    assert.equal(r.blocks.get("0,0,0")?.block.items?.length ?? 0, 0);
    assert.equal(r.blocks.get("1,0,0")?.block.items?.[0]?.count, 4);
  });
  it("retains comparator output across strict pastes without requiring manual setup", () => {
    const original = assembly("reference", (f) => {
      f.block(B.comparator().with({ powered: true }).withData({ OutputSignal: "14" })).at([0, 0, 0]);
    }).resolve();
    const { bytes } = nucleationWriter.write(original, { format: "litematic" });
    const snapshot = schematicComponent({ name: "Snapshot", bytes, format: "litematic" });
    const r = assembly("copy", (f) => void f.add(snapshot)).resolve();
    assert.equal(r.blocks.get("0,0,0")?.block.data?.["OutputSignal"], "14");
    assert.deepEqual(runChecks(r).filter((d) => d.code === "build-by-hand"), []);
  });

  it("come back as contents and fields after a litematic round trip", () => {
    const a = assembly("be", (f) => {
      f.block(B.hopper().containing(["minecraft:stone", 18], ["minecraft:stick", 4])).at([0, 0, 0]);
      f.block(B.of("minecraft:crafter", { orientation: "south_up", triggered: false, crafting: false }).withData({ disabled_slots: "[I;3,4,5,6,7,8]" })).at([2, 0, 0]);
    }).resolve();
    const { bytes } = nucleationWriter.write(a, { format: "litematic" });
    const Imported = schematicComponent({ name: "Imported", bytes, format: "litematic" });
    const r = assembly("re", (f) => void f.add(Imported).at([0, 0, 0])).resolve();
    const blocks = [...r.blocks.values()];
    const hopper = blocks.find((b) => b.block.id === "minecraft:hopper")!;
    assert.deepEqual(
      hopper.block.items?.map((i) => [i.slot, i.id, i.count]),
      [
        [0, "minecraft:stone", 18],
        [1, "minecraft:stick", 4],
      ],
    );
    const crafter = blocks.find((b) => b.block.id === "minecraft:crafter")!;
    assert.equal(crafter.block.data?.["disabled_slots"]?.replace(/\s/g, ""), "[I;3,4,5,6,7,8]");
  });

  it("parses SNBT: plain lists of slots become int arrays, transient state is dropped, items with components stay raw", () => {
    const f = blockEntityFields('{components:{},disabled_slots:[3,4,5],triggered:0,x:1,y:2,z:3,TransferCooldown:0}');
    assert.deepEqual(f, { items: [], data: { disabled_slots: "[I;3,4,5]" } });
    const g = blockEntityFields('{Items:[{Slot:0b,id:"minecraft:shulker_box",count:1,components:{"minecraft:container":[{slot:0,item:{id:"minecraft:stone",count:64}}]}}],Lock:{}}');
    assert.equal(g.items.length, 0);
    assert.match(g.data["Items"]!, /minecraft:container/);
    const h = blockEntityFields('{Items:[{Slot:2b,id:"minecraft:kelp",count:30}],CustomName:"a, b"}');
    assert.deepEqual(h.items, [{ slot: 2, id: "minecraft:kelp", count: 30 }]);
    assert.equal(h.data["CustomName"], '"a, b"');
  });
});

describe("block classes against the registry", () => {
  const facts = (id: string) => {
    const i = registry.info(id);
    assert.ok(i, `${id} is not a block`);
    return i;
  };
  const opaque = [...STONE_LIKE, ...WOOD_LIKE];

  it("every class block is a plain full cube without block entity or light", () => {
    for (const id of [...opaque, ...WINDOW_LIKE]) {
      const i = facts(id);
      assert.ok(i.fullCube && !i.hasBlockEntity && i.lightEmission === 0, id);
      assert.ok(["minecraft:block", "minecraft:rotated_pillar", "minecraft:transparent", "minecraft:stained_glass"].includes(i.kind), `${id}: ${i.kind}`);
    }
  });

  it("opaque blocks block light; window blocks let it through", () => {
    for (const id of opaque) assert.equal(facts(id).transparent, false, id);
    for (const id of WINDOW_LIKE) assert.equal(facts(id).transparent, true, id);
    for (const id of WINDOW_LIKE) assert.ok(facts(id).tags.includes("minecraft:impermeable"), id);
  });

  it("no class block occludes or dampens vibrations, is ice, or burns forever", () => {
    for (const id of [...opaque, ...WINDOW_LIKE]) {
      const bad = facts(id).tags.filter((t) => ["minecraft:wool", "minecraft:occludes_vibration_signals", "minecraft:dampens_vibrations", "minecraft:ice", "minecraft:infiniburn_overworld"].includes(t));
      assert.deepEqual(bad, [], id);
    }
  });

  it("burning wood is marked flammable, and nothing else is", () => {
    const burns = (id: string) => facts(id).tags.some((t) => t === "minecraft:logs_that_burn" || (t === "minecraft:planks" && !/crimson|warped/.test(id)));
    for (const id of WOOD_LIKE) assert.ok(burns(id) || id === "minecraft:bamboo_mosaic", id);
    for (const id of STONE_LIKE) assert.ok(!burns(id), id);
  });

  it("the registry serves the curated classes as redstack tags", () => {
    for (const [tag, ids] of Object.entries(CLASS_TAGS)) assert.deepEqual(registry.withTag(`#${tag}`), ids);
  });
});

/** A chest labelled with pumpkins and a reference dropper labelled with what it holds */
const Labelled = component({ name: "Labelled" }, (c) => {
  const chest = c.block(B.chest().with({ facing: "south" })).at([0, 0, 0]);
  c.label(chest, "minecraft:pumpkin");
  const dropper = c.block(B.of("minecraft:dropper", { facing: "up", triggered: false }).containing(["minecraft:cobblestone", 5])).at([3, 0, 0]);
  c.label(dropper);
});

describe("item frames", () => {
  for (const rotation of [0, 1, 2, 3]) {
    it(`survive write and read, with their items (rotation ${rotation}, data version 4790)`, () => {
      const r = assembly("frames", (f) => void f.add(Labelled).at([-7, 2, 5]).rotated(rotation)).resolve();
      assert.equal(r.frames?.length, 2);
      const { bytes, losses } = nucleationWriter.write(r, { format: "litematic", targetDataVersion: 4790 });
      assert.deepEqual(losses, []);
      const got = readItemFrames(bytes, "litematic").map((f) => `${f.at.join(",")} ${f.facing} ${f.item}`).sort();
      assert.deepEqual(got, r.frames!.map((f) => `${f.at.join(",")} ${f.facing} ${f.item}`).sort());
      assert.ok(got.some((g) => g.endsWith("minecraft:cobblestone")), "the dropper's frame shows what it holds");
      // The blocks are unchanged
      assert.equal(nucleationReader.read(bytes, "litematic").length, r.blocks.size);
    });
  }

  it("writes the entity as Litematica stores it: block_pos relative to the region, Facing as a byte", () => {
    const r = assembly("frames", (f) => void f.add(Labelled).at([-7, 2, 5])).resolve();
    const { bytes } = nucleationWriter.write(r, { format: "litematic", targetDataVersion: 4790 });
    // The region starts at the lowest block or frame cell
    const lo = [0, 1, 2].map((k) => Math.min(...[...r.blocks.values()].map((b) => b.pos[k]!), ...r.frames!.map((f) => f.at[k]!)));
    const s = Schematic.fromLitematic(Array.from(bytes));
    try {
      const stored = (JSON.parse(s.getEntitiesSnbtJson()) as string[]).map((e) => /block_pos:\[I;(-?\d+),(-?\d+),(-?\d+)\]/.exec(e)!.slice(1).map(Number).join(","));
      const expected = r.frames!.map((f) => f.at.map((v, k) => v - lo[k]!).join(","));
      assert.deepEqual(stored.sort(), expected.sort());
      assert.ok((JSON.parse(s.getEntitiesSnbtJson()) as string[]).every((e) => /Facing:[2-5]B/.test(e) && /Fixed:0B/.test(e)));
    } finally {
      s.clearContents();
    }
  });
});
