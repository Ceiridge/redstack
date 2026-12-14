import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Assembly, B, FRAME_EVENTS, M, type ResolvedAssembly, assembly, checkLabels, component, frameRules, holdsFrame, mirrored, runChecks, sliceLabels } from "./index.js";

/**
 * A chest at the origin in a closed box of stone (x −2 … 2, y −1 … 1, z −2 … 2), so the room is the box. `open`: the
 * sides of the chest left open (air in the cell beside it); the others hold stone. `extra` adds to the design.
 */
function boxed(open: ReadonlyArray<"north" | "east" | "south" | "west">, extra: (f: Assembly) => void = () => {}, item: string | null = "minecraft:pumpkin", under = true) {
  return assembly("boxed", (f) => {
    const sides = { north: [0, 0, -1], east: [1, 0, 0], south: [0, 0, 1], west: [-1, 0, 0] } as const;
    for (const [d, p] of Object.entries(sides)) if (!open.includes(d as keyof typeof sides)) f.block(M.wall).at(p);
    // Corners of the box, so that the room (bounding box) reaches one cell beyond every side
    f.block(M.wall).at([-2, -1, -2]);
    f.block(M.wall).at([2, 1, 2]);
    // Stone below the chest: a frame goes on it only when the chest has no free side
    if (under) f.block(M.wall).at([0, -1, 0]);
    const chest = f.block(B.chest().with({ facing: "south" })).at([0, 0, 0]);
    f.label(chest, item ?? undefined);
    extra(f);
  });
}
const frameOf = (r: ResolvedAssembly) => r.frames?.map((f) => `${f.at.join(",")} ${f.facing}`) ?? [];
const codes = (r: ResolvedAssembly) => r.diagnostics.map((d) => d.code);

describe("labels: declaration", () => {
  it("records the cells and the item, with minecraft: added", () => {
    const T = component({ name: "T" }, (c) => {
      const a = c.block(B.chest()).at([0, 0, 0]);
      const b = c.block(B.chest()).at([1, 0, 0]);
      c.label([a, b], "pumpkin");
    });
    assert.deepEqual(T.instantiate().labels, [{ cells: [[0, 0, 0], [1, 0, 0]], item: "minecraft:pumpkin" }]);
  });

  it("without an item, the frame shows what the container is built with", () => {
    const r = boxed(["south"], () => {}, null);
    const withContents = assembly("ref", (f) => {
      f.block(M.wall).at([-1, -1, -1]);
      f.block(M.wall).at([1, 1, 1]);
      f.label(f.block(B.of("minecraft:dropper", { facing: "up", triggered: false }).containing(["minecraft:cobblestone", 9])).at([0, 0, 0]));
    }).resolve();
    assert.equal(withContents.frames?.[0]?.item, "minecraft:cobblestone");
    // An empty chest without an item: a warning, no frame
    const bare = r.resolve();
    assert.equal(bare.frames?.length ?? 0, 0);
    assert.ok(codes(bare).includes("label-no-item"));
  });

  it("is mirrored and rotated with its component", () => {
    const T = component({ name: "T" }, (c) => {
      c.block(M.wall).at([0, 0, -1]);
      c.block(M.wall).at([1, 0, 0]);
      c.block(M.wall).at([0, 0, 1]);
      c.block(M.wall).at([-2, -1, -2]);
      c.block(M.wall).at([2, 1, 2]);
      c.label(c.block(B.chest()).at([0, 0, 0]), "minecraft:pumpkin");
    });
    // Only the west side is open; mirrored it is the east side, rotated a quarter turn the north side
    assert.deepEqual(frameOf(assembly("a", (f) => void f.add(T)).resolve()), ["-1,0,0 west"]);
    assert.deepEqual(frameOf(assembly("a", (f) => void f.add(mirrored(T))).resolve()), ["1,0,0 east"]);
    assert.deepEqual(frameOf(assembly("a", (f) => void f.add(T).rotated(1)).resolve()), ["0,0,-1 north"]);
  });
});

describe("labels: placement rules", () => {
  it("hangs the frame on a free side of the container, the chest's front first", () => {
    assert.deepEqual(frameOf(boxed(["east"]).resolve()), ["1,0,0 east"]);
    assert.deepEqual(frameOf(boxed(["east", "south", "west"]).resolve()), ["0,0,1 south"]);
  });

  it("never in a cell kept clear, a port cell, a cell a hopper or dropper feeds, or above a hopper", () => {
    const only = (extra: (f: Assembly) => void) => frameOf(boxed(["east", "west"], extra).resolve());
    assert.deepEqual(only((f) => f.keepClear([1, 0, 0])), ["-1,0,0 west"]);
    assert.deepEqual(only((f) => f.input("in", [1, 0, 0])), ["-1,0,0 west"]);
    assert.deepEqual(only((f) => f.block(B.hopper().outputTo("down")).at([1, -1, 0])), ["-1,0,0 west"]);
    assert.deepEqual(only((f) => f.block(B.of("minecraft:dropper", { facing: "south", triggered: false })).at([1, 0, -1])), ["-1,0,0 west"]);
  });

  it("never in a piston's push line or on a block the piston moves", () => {
    const only = (extra: (f: Assembly) => void) => frameOf(boxed(["east", "west"], extra).resolve());
    // A piston two cells north of the east cell pushes south through it
    assert.deepEqual(only((f) => f.block(B.piston().pushing("south")).at([1, 0, -1])), ["-1,0,0 west"]);
    const rule = frameRules(assembly("p", (f) => {
      f.block(B.piston().pushing("east")).at([0, 0, 0]);
      f.block(M.wall).at([1, 0, 0]);
      f.block(M.wall).at([3, 3, 3]);
    }).resolve());
    assert.match(rule([1, 0, 1], "south") ?? "", /hangs on a block in the push line/);
    assert.match(rule([2, 0, 0], "east") ?? "", /push line/);
  });

  it("never where a comparator reads it through the block it hangs on", () => {
    // The frame east of the chest would hang on the chest; a frame on a stone with a comparator west of it, reading
    // east, would be read: ComparatorBlock#getInputSignal
    const r = assembly("c", (f) => {
      f.block(M.wall).at([0, 0, 0]);
      f.block(B.comparator().signalTowards("west")).at([-1, 0, 0]);
      f.block(M.wall).at([3, 3, 3]);
      f.block(M.wall).at([-3, -3, -3]);
    }).resolve();
    assert.match(frameRules(r)([1, 0, 0], "east") ?? "", /comparator/);
    assert.equal(frameRules(r)([0, 0, 1], "south"), undefined);
  });

  it("never where a sculk sensor hears it being hung or turned", () => {
    const at = (frequency: number) =>
      frameRules(assembly("s", (f) => {
        f.block(M.wall).at([0, 0, 0]);
        f.listens(f.block(B.of("minecraft:calibrated_sculk_sensor")).at([5, 0, 0]), { frequency, radius: 16 });
        f.block(M.wall).at([-3, -3, -3]);
      }).resolve())([1, 0, 0], "east");
    assert.match(at(FRAME_EVENTS.placed.frequency) ?? "", /entity_place/);
    assert.match(at(FRAME_EVENTS.turned.frequency) ?? "", /block_change/);
    assert.equal(at(6), undefined);
    const plain = frameRules(assembly("s", (f) => {
      f.block(M.wall).at([0, 0, 0]);
      f.block(B.of("minecraft:sculk_sensor")).at([4, 0, 0]);
    }).resolve());
    assert.match(plain([1, 0, 0], "east") ?? "", /sculk sensor/);
  });

  it("only on blocks a frame survives on (BlockState#isSolid): containers and full blocks", () => {
    for (const id of ["minecraft:chest", "minecraft:hopper", "minecraft:barrel", "minecraft:dropper", "minecraft:red_shulker_box", "minecraft:stone", "minecraft:glass"]) assert.ok(holdsFrame(id), id);
    for (const id of ["minecraft:lever", "minecraft:redstone_wire", "minecraft:white_carpet", "minecraft:air", "minecraft:composter"]) assert.ok(!holdsFrame(id), id);
  });

  it("a container without a free face is a layout finding, with the reason for each face", () => {
    const r = boxed([], () => {}, "minecraft:pumpkin", false).resolve();
    assert.equal(r.frames?.length ?? 0, 0);
    // With a block below the chest, the frame goes on that block's side
    assert.equal(boxed([]).resolve().frames?.[0]?.on.join(), "0,-1,0");
    const d = r.diagnostics.find((x) => x.code === "label-no-face");
    assert.ok(d);
    assert.match(d.message, /north of \(0,0,0\): stone in the cell/);
  });

  it("labels a control that holds no frame (a lever) on a block beside it", () => {
    const r = assembly("lever", (f) => {
      const wall = f.block(M.wall).at([0, 0, 0]);
      f.label(f.block(B.of("minecraft:lever", { face: "wall", facing: "east", powered: false })).nextTo(wall, "east"), "minecraft:shears");
      f.block(M.wall).at([-2, -1, -2]);
      f.block(M.wall).at([3, 1, 2]);
    }).resolve();
    assert.equal(r.frames?.length, 1);
    assert.notEqual(r.frames![0]!.at.join(), "1,0,0");
    assert.equal(r.frames![0]!.item, "minecraft:shears");
  });
});

describe("labels: static check", () => {
  it("only exempts preset inventory from setup labels, never an operating input", () => {
    const r = assembly("setup", (c) => {
      const preset = B.hopper().containing(["minecraft:cobblestone", 64]);
      const filter = c.block(preset).at([0, 0, 0]);
      const supply = c.block(B.chest()).at([2, 0, 0]);
      const refill = c.block(preset).at([4, 0, 0]);
      c.operate("Setup", "Check the contents.", [filter, supply, refill].map((at) => ({ at, label: "Stock", note: "One stack." })), { setupOnly: true });
      c.note("Refill here.", refill);
    }).resolve();
    assert.deepEqual(checkLabels(r).filter((d) => d.code === "unlabelled-container").map((d) => d.at?.join()), ["2,0,0", "4,0,0"]);
  });

  it("warns about an operator container without a label", () => {
    const r = assembly("n", (f) => {
      f.note("Fill this chest.", f.block(B.chest()).at([0, 0, 0]));
      f.viewpoint(f.block(B.of("minecraft:barrel", { facing: "up", open: false })).at([2, 0, 0]), "operator");
      f.viewpoint(f.block(B.of("minecraft:lever", { face: "floor", facing: "north", powered: false })).at([4, 0, 0]), "operator");
    }).resolve();
    const found = checkLabels(r).filter((d) => d.code === "unlabelled-container");
    assert.deepEqual(found.map((d) => d.at?.join()).sort(), ["0,0,0", "2,0,0"]);
    assert.ok(found.every((d) => d.severity === "warning"));
  });

  it("reports a frame fixed on a forbidden face as an error", () => {
    const r = boxed(["east", "west"], (f) => {
      f.keepClear([1, 0, 0]);
      f.label([0, 0, 0], "minecraft:pumpkin", { frame: { at: [1, 0, 0], facing: "east" } });
    }).resolve();
    const errors = runChecks(r).filter((d) => d.code === "frame-forbidden");
    assert.equal(errors.length, 1);
    assert.equal(errors[0]!.severity, "error");
    assert.match(errors[0]!.message, /kept clear/);
  });

  it("a slice takes over the frames the whole build hung on its blocks", () => {
    const whole = boxed(["east", "west"]).resolve();
    const got = sliceLabels(whole, (p) => p[0] >= 0);
    assert.deepEqual(got, [{ cells: [[0, 0, 0]], item: "minecraft:pumpkin", frame: { at: whole.frames![0]!.at, facing: whole.frames![0]!.facing } }]);
    assert.deepEqual(sliceLabels(whole, (p) => p[0] > 0), []);
  });
});
