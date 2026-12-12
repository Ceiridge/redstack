import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  B,
  CLASS_TAGS,
  M,
  PALETTES,
  type Palette,
  type ResolvedAssembly,
  applyPalette,
  assembly,
  behaviourOf,
  component,
  definePalette,
  paletteProblems,
  runChecks,
} from "./index.js";

const palette = (roles: Palette["roles"]): Palette => ({ name: "test", description: "test", roles });
const idAt = (a: ResolvedAssembly, x: number, y: number, z: number) => a.blocks.get(`${x},${y},${z}`)?.block.id;
const errors = (a: ResolvedAssembly) => runChecks(a).filter((d) => d.severity === "error");

/** A repeater on a support, dust on a support, a window beside the dust, and a wall. */
const Circuit = component({ name: "Circuit" }, (c) => {
  c.block(B.repeater(1).signalTowards("east")).at([0, 1, 0]);
  c.block(M.support).at([0, 0, 0]);
  c.block(B.of("minecraft:redstone_wire")).at([1, 1, 0]);
  c.block(M.support).at([1, 0, 0]);
  c.block(M.window).at([1, 1, 1]);
  c.line(M.wall, [3, 0, 0], "up", 3);
});

describe("palettes: roles and defaults", () => {
  it("blocks from a slot carry its role; without a palette the output is the slot default", () => {
    const a = assembly("t", (f) => void f.add(Circuit)).resolve();
    assert.equal(idAt(a, 0, 0, 0), "minecraft:stone");
    assert.equal(a.blocks.get("0,0,0")!.block.role, "support");
    assert.equal(idAt(a, 1, 1, 1), "minecraft:glass");
    assert.equal(a.blocks.get("1,1,1")!.block.role, "window");
    assert.ok([...a.blocks.values()].every((b) => b.restyledFrom === undefined));
  });

  it("old overrides of the coarse roles still apply to the split roles", () => {
    const a = assembly("t", (f) => void f.add(Circuit), { materials: { solid: "minecraft:cobblestone", glass: "minecraft:red_stained_glass" } }).resolve();
    assert.equal(idAt(a, 0, 0, 0), "minecraft:cobblestone");
    assert.equal(idAt(a, 3, 1, 0), "minecraft:cobblestone");
    assert.equal(idAt(a, 1, 1, 1), "minecraft:red_stained_glass");
    const own = assembly("t", (f) => void f.add(Circuit), { materials: { solid: "minecraft:cobblestone", wall: "minecraft:bricks" } }).resolve();
    assert.equal(idAt(own, 3, 1, 0), "minecraft:bricks");
  });

  it("an assembly chooses a palette by name; resolve can override or drop it", () => {
    const a = assembly("t", (f) => void f.add(Circuit), { palette: "deepslate" });
    assert.equal(idAt(a.resolve(), 0, 0, 0), "minecraft:polished_blackstone");
    assert.equal(idAt(a.resolve({ palette: "quartz" }), 0, 0, 0), "minecraft:polished_tuff");
    assert.equal(idAt(a.resolve({ palette: null }), 0, 0, 0), "minecraft:stone");
    assert.throws(() => assembly("t", () => {}, { palette: "nope" }), /Unknown palette "nope". Known palettes: deepslate, timber, quartz/);
  });

  it("the named palettes are safe and style every common role", () => {
    for (const p of Object.values(PALETTES)) {
      assert.deepEqual(paletteProblems(p), []);
      assert.deepEqual(Object.keys(p.roles).sort(), ["accent", "floor", "frame", "support", "wall", "window"]);
    }
  });

  it("restyled blocks keep their role, drop their old state and remember the old id", () => {
    const a = applyPalette(assembly("t", (f) => void f.add(Circuit)).resolve(), palette({ support: { block: "deepslate" } }));
    const b = a.blocks.get("0,0,0")!;
    assert.deepEqual([b.block.id, b.block.role, b.restyledFrom, b.block.props], ["minecraft:deepslate", "support", "minecraft:stone", {}]);
    // Untouched roles and blocks without a role stay
    assert.equal(idAt(a, 3, 0, 0), "minecraft:stone");
    assert.equal(idAt(a, 0, 1, 0), "minecraft:repeater");
    assert.ok(a.diagnostics.some((d) => d.code === "palette" && d.severity === "info"));
    assert.deepEqual(errors(a), []);
  });
});

describe("palettes: safety rules", () => {
  it("conductivity: a non-conductor cannot replace a block that redstone powers", () => {
    assert.throws(() => definePalette(palette({ support: { block: "glass" } })), /support: minecraft:glass is a window block, the role needs opaque blocks/);
    // Glowstone and sea lanterns are full blocks, but do not conduct (and give light)
    for (const id of ["glowstone", "sea_lantern", "redstone_block", "target", "observer"]) {
      assert.match(paletteProblems(palette({ support: { block: id } })).join(), /is in no block class/, id);
    }
  });

  it("transparency: windows stay see-through non-conductors, so a wall beside dust never starts conducting", () => {
    assert.throws(() => definePalette(palette({ window: { block: "stone" } })), /opaque block, the role needs window blocks/);
    // Tinted glass is see-through for redstone, but blocks light
    assert.match(paletteProblems(palette({ window: { block: "tinted_glass" } })).join(), /no block class/);
    const a = applyPalette(assembly("t", (f) => void f.add(Circuit)).resolve(), palette({ window: { block: "lime_stained_glass" } }));
    assert.equal(behaviourOf(idAt(a, 1, 1, 1)!)!.class, "window");
  });

  it("an override of another class in a role is left as it is", () => {
    // An assembly put glass into the wall role (the material check reports that); the palette keeps it glass
    const a = assembly("t", (f) => void f.add(Circuit), { materials: { wall: "minecraft:glass" } }).resolve();
    const styled = applyPalette(a, palette({ wall: { block: "bricks" } }));
    assert.equal(idAt(styled, 3, 1, 0), "minecraft:glass");
    assert.match(styled.diagnostics.find((d) => d.code === "palette")!.message, /3 kept their block because it is in no block class or in another one/);
  });

  it("sturdy faces, pistons, gravity, block entities, light, friction, stickiness, vibrations: such blocks are in no class", () => {
    const refused = [
      "oak_slab", "stone_stairs", "cobblestone_wall", "white_carpet", // no full sturdy faces
      "obsidian", "crying_obsidian", "white_glazed_terracotta", "reinforced_deepslate", // pistons cannot move or pull them
      "slime_block", "honey_block", // sticky
      "sand", "gravel", "white_concrete_powder", // fall
      "chest", "barrel", "spawner", // block entities
      "shroomlight", "ochre_froglight", // light
      "packed_ice", "blue_ice", "soul_sand", "magma_block", // friction, bubble columns
      "white_wool", "amethyst_block", "sculk", // vibrations
      "copper_block", "grass_block", "moss_block", "sponge", // change by themselves or with water
    ];
    for (const id of refused) assert.equal(behaviourOf(id), undefined, id);
    for (const id of refused) assert.ok(paletteProblems(palette({ wall: { block: id } })).length > 0, id);
  });

  it("fire: wood is not placed within reach of lava; a wood override there is an error", () => {
    const Kiln = component({ name: "Kiln" }, (c) => {
      c.block(B.of("minecraft:lava", { level: 0 })).at([0, 1, 0]);
      c.line(M.wall, [0, 0, 0], "east", 10);
    });
    const a = applyPalette(assembly("t", (f) => void f.add(Kiln)).resolve(), palette({ wall: { block: "oak_planks" } }));
    assert.equal(idAt(a, 4, 0, 0), "minecraft:stone");
    assert.equal(idAt(a, 5, 0, 0), "minecraft:oak_planks");
    assert.deepEqual(errors(a), []);
    const forced = assembly("t", (f) => void f.add(Kiln), { materials: { wall: "minecraft:oak_planks" } }).resolve();
    assert.ok(errors(forced).some((d) => d.code === "flammable-near-fire"));
  });

  it("note blocks: the blocks above and below keep their id (the instrument)", () => {
    const Bell = component({ name: "Bell" }, (c) => {
      c.block(M.support).at([0, 0, 0]);
      c.block(B.of("minecraft:note_block", { instrument: "basedrum", note: 0, powered: false })).at([0, 1, 0]);
      c.block(M.support).at([0, 2, 0]);
      c.block(M.support).at([1, 0, 0]);
    });
    const a = applyPalette(assembly("t", (f) => void f.add(Bell)).resolve(), palette({ support: { block: "oak_planks" } }));
    assert.deepEqual([idAt(a, 0, 0, 0), idAt(a, 0, 2, 0), idAt(a, 1, 0, 0)], ["minecraft:stone", "minecraft:stone", "minecraft:oak_planks"]);
  });

  it("the style check catches a restyle that changes the class, the instrument or blocks vibrations", () => {
    const base = assembly("t", (f) => void f.add(Circuit)).resolve();
    const tampered = (pos: string, id: string): ResolvedAssembly => {
      const blocks = new Map(base.blocks);
      const b = blocks.get(pos)!;
      blocks.set(pos, { ...b, block: { ...b.block, id }, restyledFrom: b.block.id });
      return { ...base, blocks };
    };
    assert.ok(errors(tampered("0,0,0", "minecraft:glass")).some((d) => d.code === "style-changes-behaviour"));
    assert.ok(errors(tampered("1,1,1", "minecraft:stone")).some((d) => d.code === "style-changes-behaviour"));
    // Wool next to a sculk sensor
    const sensor = new Map(base.blocks);
    sensor.set("5,0,0", { pos: [5, 0, 0], block: { id: "minecraft:sculk_sensor", props: {} }, instanceId: "t" });
    const wool = tampered("3,0,0", "minecraft:white_wool");
    const withSensor = { ...wool, blocks: new Map([...wool.blocks, ["5,0,0", sensor.get("5,0,0")!]]) };
    assert.ok(errors(withSensor).some((d) => d.code === "style-blocks-vibrations"));
    // A restyled block under a note block
    const note = new Map(base.blocks);
    note.set("3,3,0", { pos: [3, 3, 0], block: { id: "minecraft:note_block", props: {} }, instanceId: "t" });
    const under = tampered("3,2,0", "minecraft:bricks");
    assert.ok(errors({ ...under, blocks: new Map([...under.blocks, ["3,3,0", note.get("3,3,0")!]]) }).some((d) => d.code === "style-changes-instrument"));
  });

  it("the class tags admit exactly the curated blocks", () => {
    for (const [tag, ids] of Object.entries(CLASS_TAGS)) {
      for (const id of ids) assert.equal(behaviourOf(id)!.class, tag === "redstack:window" ? "window" : "opaque", id);
    }
  });
});

describe("palettes: geometry", () => {
  /** A 3 × 3 × 3 hollow-free cube of walls on a floor course */
  const Cube = component({ name: "Cube" }, (c) => void c.fill(M.wall, [0, 0, 0], [2, 2, 2]));
  const styled = applyPalette(
    assembly("t", (f) => void f.add(Cube)).resolve(),
    palette({ wall: { block: "deepslate_bricks", corner: "polished_deepslate", base: "deepslate_tiles", top: "chiseled_deepslate" } }),
  );

  it("pillars on outside vertical edges, the base course below, a rim on top", () => {
    assert.equal(idAt(styled, 0, 1, 0), "minecraft:polished_deepslate");
    assert.equal(idAt(styled, 2, 0, 2), "minecraft:polished_deepslate");
    assert.equal(idAt(styled, 1, 0, 0), "minecraft:deepslate_tiles");
    assert.equal(idAt(styled, 1, 2, 0), "minecraft:chiseled_deepslate");
    assert.equal(idAt(styled, 1, 1, 0), "minecraft:deepslate_bricks");
    // The middle of the top face is no rim
    assert.equal(idAt(styled, 1, 2, 1), "minecraft:deepslate_bricks");
  });

  it("the texture mix is fixed by position and close to its share", () => {
    const Slab = component({ name: "Slab" }, (c) => void c.fill(M.floor, [0, 0, 0], [39, 0, 39]));
    const p = palette({ floor: { block: "stone_bricks", mix: [["cracked_stone_bricks", 0.25]] } });
    const one = applyPalette(assembly("t", (f) => void f.add(Slab)).resolve(), p);
    const two = applyPalette(assembly("t", (f) => void f.add(Slab)).resolve(), p);
    assert.deepEqual([...one.blocks.values()].map((b) => b.block.id), [...two.blocks.values()].map((b) => b.block.id));
    const share = [...one.blocks.values()].filter((b) => b.block.id === "minecraft:cracked_stone_bricks").length / 1600;
    assert.ok(share > 0.2 && share < 0.3, String(share));
    assert.throws(() => definePalette(palette({ floor: { block: "stone", mix: [["bricks", 1.2]] } })), /mix shares/);
  });
});
