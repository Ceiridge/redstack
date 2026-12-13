import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Vec3, add, key } from "./geometry.js";
import { poweredCells } from "./routing.js";
import { CellGrid, type WireWorld, routeWire } from "./wiring.js";

/** A world from "x,y,z": "id[facing=…]" entries; everything below y=0 is free too. */
function world(blocks: Record<string, string>, min: Vec3 = [-6, -3, -6], max: Vec3 = [24, 6, 6]): WireWorld {
  const parsed = new Map<string, { id: string; facing?: string }>();
  for (const [k, v] of Object.entries(blocks)) {
    const m = /^([a-z_]+)(?:\[facing=([a-z]+)\])?$/.exec(v)!;
    parsed.set(k, m[2] ? { id: `minecraft:${m[1]}`, facing: m[2] } : { id: `minecraft:${m[1]}` });
  }
  const list = [...parsed].map(([k, b]) => ({ pos: k.split(",").map(Number) as unknown as Vec3, block: { id: b.id, props: (b.facing ? { facing: b.facing } : {}) as Record<string, string> } }));
  const powered = poweredCells(list);
  return { occupied: (p) => parsed.has(key(p)), blockAt: (p) => parsed.get(key(p)), powered: (p) => powered.has(key(p)), min, max };
}

describe("wire router", () => {
  it("sends edges through one conducting block and up a shaft without supports", () => {
    const w = world({ "2,0,0": "stone", "4,4,0": "dropper" });
    const r = routeWire(w, [0, 0, 0], [4, 4, 0], "east", { via: "observers" });
    assert.ok(r.ok);
    assert.equal(r.elements[0]!.kind, "receiver");
    assert.ok(r.elements.some((e) => e.kind === "observer" && e.watching === "down"));
    assert.equal(r.delayTicks, 2 * r.elements.filter((e) => e.kind === "observer").length);
    assert.deepEqual(r.supports, []);
    assert.ok(r.elements.every((e) => !w.occupied(e.pos)));
  });

  it("rejects glass, reserved wall cells and walls that would power a hopper", () => {
    for (const [wall, neighbors, avoid] of [
      ["glass", {}, []], ["stone", { "2,-1,0": "hopper" }, []], ["stone", {}, [[2, 0, 0]]],
    ] as const) {
      const w = world({ "2,0,0": wall, ...neighbors });
      assert.equal(routeWire(w, [0, 0, 0], [6, 0, 0], "east", { via: "observers", avoid }).ok, false);
    }
  });
  it("starts with dust lying on the observer that feeds it from below", () => {
    // The observer watches a repeater under it; its back points up into the start cell
    const w = world({ "0,-1,0": "observer[facing=down]", "0,-2,0": "repeater[facing=north]", "6,0,0": "dropper" });
    const r = routeWire(w, [0, 0, 0], [6, 0, 0], undefined);
    assert.ok(r.ok, !r.ok ? r.message : "");
    assert.deepEqual(r.elements[0]!.pos, [0, 0, 0]);
    assert.ok(!r.supports.some((p) => key(p) === "0,-1,0"), "the observer is the support; nothing is placed there");
  });

  it("fires a dropper through a block beside it, so the dropper next to it stays quiet", () => {
    // Two droppers side by side, each with a hopper on top; the wire must fire the west one only
    const blocks = { "6,0,0": "dropper[facing=down]", "6,1,0": "hopper[facing=down]", "6,0,1": "dropper[facing=down]", "6,1,1": "hopper[facing=down]" };
    const w = world(blocks);
    const r = routeWire(w, [0, 0, -3], [6, 0, 0], undefined);
    assert.ok(r.ok, !r.ok ? r.message : "");
    const placed = [
      ...Object.entries(blocks).map(([k, v]) => ({ pos: k.split(",").map(Number) as unknown as Vec3, block: { id: `minecraft:${v.split("[")[0]}`, props: { facing: "down" } } })),
      ...r.supports.map((pos) => ({ pos, block: { id: "minecraft:stone", props: {} } })),
      ...r.elements.map((e) => ({ pos: e.pos, block: e.kind === "repeater" ? { id: "minecraft:repeater", props: { facing: e.towards } } : { id: "minecraft:redstone_wire", props: {} } })),
    ];
    const powered = poweredCells(placed);
    assert.ok(!powered.has("6,0,1"), "the second dropper is not powered");
    assert.ok(!powered.has("6,1,0") && !powered.has("6,1,1"), "no hopper is locked");
    assert.ok(([[5, 0, 0], [6, 0, -1], [7, 0, 0]] as Vec3[]).some((p) => powered.has(key(p)) && r.supports.some((s) => key(s) === key(p))), "a support beside the dropper carries the power");
  });

  it("never builds a wire whose parts overlap: elements, supports and the cells stairs need free", () => {
    // Targets at other heights force stairs; a dropper with neighbours forces the end on a block beside it
    const worlds = [
      world({ "4,3,0": "dropper[facing=down]", "4,4,0": "hopper[facing=down]", "3,3,1": "hopper[facing=east]" }),
      world({ "0,3,3": "dropper[facing=down]", "-1,3,3": "hopper[facing=east]", "0,3,4": "dropper[facing=down]" }),
      world({ "5,2,2": "dropper[facing=down]", "5,3,2": "hopper[facing=down]", "4,2,1": "hopper[facing=south]" }),
    ];
    let checked = 0;
    for (const w of worlds) {
      for (const start of [[0, 0, 0], [0, 0, -3], [2, 0, -2], [-2, 1, 0]] as Vec3[]) {
        for (const target of [[4, 3, 0], [0, 3, 3], [5, 2, 2]] as Vec3[]) {
          if (!w.occupied(target)) continue;
          const r = routeWire(w, start, target, undefined);
          if (!r.ok) continue;
          checked++;
          const els = r.elements.map((e) => key(e.pos));
          const sups = r.supports.map(key);
          const built = new Set([...els, ...sups]);
          assert.equal(built.size, els.length + sups.length, `overlap from ${start} to ${target}`);
          for (const c of r.clear) assert.ok(!built.has(key(c)), `stair cell ${c} built over (from ${start} to ${target})`);
        }
      }
    }
    assert.ok(checked >= 4, `only ${checked} routes found`);
  });

  it("runs dust and puts a repeater in before the signal dies", () => {
    const r = routeWire(world({ "20,0,0": "dropper" }), [0, 0, 0], [20, 0, 0], "east");
    assert.ok(r.ok, !r.ok ? r.message : "");
    const repeaters = r.elements.filter((e) => e.kind === "repeater");
    assert.ok(repeaters.length >= 1, "20 blocks need at least one repeater");
    assert.ok(r.strength >= 1);
    // Strength never drops below 1 along the way
    let s = 15;
    for (const [i, e] of r.elements.entries()) {
      s = e.kind === "repeater" ? 15 : i === 0 ? s : s - 1;
      assert.ok(s >= 1);
    }
    assert.equal(r.delayTicks, repeaters.reduce((t, e) => t + (e.kind === "repeater" ? 2 * e.delay : 0), 0));
  });

  it("keeps away from a hopper it would lock and from foreign dust it would join", () => {
    // A hopper and a foreign dust line right beside the straight way
    const w = world({ "8,0,0": "dropper", "4,0,1": "hopper", "4,-1,1": "stone", "3,0,-1": "redstone_wire", "3,-1,-1": "stone" });
    const r = routeWire(w, [0, 0, 0], [8, 0, 0], "east");
    assert.ok(r.ok, !r.ok ? r.message : "");
    const cells = new Set(r.elements.map((e) => key(e.pos)));
    const supports = new Set(r.supports.map(key));
    for (const e of r.elements) {
      if (e.kind !== "dust") continue;
      // No dust next to the foreign dust, no support next to the hopper
      assert.ok(![[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].some((d) => key(add(e.pos, d as unknown as Vec3)) === "3,0,-1"), `dust at ${key(e.pos)} joins the foreign line`);
    }
    for (const s of supports) assert.ok(![[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].some((d) => key(add(s.split(",").map(Number) as unknown as Vec3, d as unknown as Vec3)) === "4,0,1"), `support ${s} powers the hopper`);
    assert.ok(!cells.has("4,0,1"));
  });

  it("climbs with a dust stair and reports the cells that must stay free", () => {
    // A wall across the way, two high: over it
    const wall: Record<string, string> = { "6,1,0": "dropper" };
    for (let z = -6; z <= 6; z++) for (const y of [0, 1]) wall[`3,${y},${z}`] = "stone";
    const r = routeWire(world(wall), [0, 0, 0], [6, 1, 0], "east");
    assert.ok(r.ok, !r.ok ? r.message : "");
    assert.ok(r.elements.some((e) => e.pos[1] >= 2), "goes over the wall");
    assert.ok(r.clear.length > 0);
  });

  it("ends a climb straight at the target: dust that arrives by a stair is a line, not a cross", () => {
    // The target block is 3 above the start, with a block on top: the wire climbs and must leave its last stair
    // heading into the target (a Dff's clock input was left unpowered this way)
    const r = routeWire(world({ "0,3,0": "stone", "0,4,0": "stone" }), [0, 0, 0], [0, 3, 0], "east");
    assert.ok(r.ok, !r.ok ? r.message : "");
    const last = r.elements[r.elements.length - 1]!;
    const before = r.elements[r.elements.length - 2]!;
    const step = [last.pos[0] - before.pos[0], last.pos[2] - before.pos[2]];
    const towards = [0 - last.pos[0], 0 - last.pos[2]];
    assert.equal(last.pos[1], 3);
    assert.deepEqual(step, towards, `last ${last.kind} at ${last.pos.join(",")} after ${before.pos.join(",")}`);
  });

  it("adds delay with repeaters when asked", () => {
    const r = routeWire(world({ "10,0,0": "dropper" }), [0, 0, 0], [10, 0, 0], "east", { minDelayTicks: 20 });
    assert.ok(r.ok, !r.ok ? r.message : "");
    assert.ok(r.delayTicks >= 20);
    const short = routeWire(world({ "3,0,0": "dropper" }), [0, 0, 0], [3, 0, 0], "east", { minDelayTicks: 40 });
    assert.ok(!short.ok);
  });

  it("does not let a foreign torch feed it", () => {
    const w = world({ "6,0,0": "dropper", "3,0,1": "redstone_torch" });
    const r = routeWire(w, [0, 0, 0], [6, 0, 0], "east");
    assert.ok(r.ok, !r.ok ? r.message : "");
    for (const e of r.elements) if (e.kind === "dust") assert.ok(!["2,0,1", "4,0,1", "3,0,0", "3,0,2", "3,1,1"].includes(key(e.pos)), `dust at ${key(e.pos)} next to the torch`);
  });
});

describe("cell grid of a wire search", () => {
  it("gives every cell its own number, inside the box and its margin and outside", () => {
    const grid = new CellGrid([-2, 0, 5], [3, 2, 9], 1);
    const seen = new Map<number, string>();
    for (let x = -5; x <= 6; x++) for (let y = -3; y <= 5; y++) for (let z = 2; z <= 12; z++) {
      const k = grid.key([x, y, z]);
      assert.equal(seen.get(k), undefined, `${x},${y},${z} shares ${k} with ${seen.get(k)}`);
      seen.set(k, `${x},${y},${z}`);
      const inside = x >= -3 && x <= 4 && y >= -1 && y <= 3 && z >= 4 && z <= 10;
      assert.equal(k >= 0 && k < grid.size, inside, `${x},${y},${z}`);
    }
  });

  it("computes a function of a cell once per cell, inside and outside", () => {
    const grid = new CellGrid([0, 0, 0], [2, 2, 2]);
    let calls = 0;
    const odd = grid.test((p) => (calls++, (p[0] + p[1] + p[2]) % 2 === 1));
    const name = grid.memo((p) => (calls++, p.join("/")));
    for (let i = 0; i < 3; i++) {
      assert.equal(odd([1, 0, 0]), true);
      assert.equal(odd([1, 1, 0]), false);
      assert.equal(odd([90, 0, 1]), true);
      assert.equal(name([1, 2, 3]), "1/2/3");
      assert.equal(name([-50, 0, 0]), "-50/0/0");
    }
    assert.equal(calls, 5);
  });
});

describe("wire router lookups", () => {
  it("asks the world about each cell at most once per wire", () => {
    const w = world({ "3,0,1": "stone", "5,0,-1": "hopper", "9,1,0": "stone" });
    const asked = new Map<string, number>();
    const count = (p: Vec3) => asked.set(key(p), (asked.get(key(p)) ?? 0) + 1);
    const counted: WireWorld = { ...w, blockAt: (p) => (count(p), w.blockAt(p)) };
    const r = routeWire(counted, [0, 0, 0], [9, 1, 0], "east");
    assert.ok(r.ok);
    assert.deepEqual([...asked].filter(([, n]) => n > 1), []);
  });
});
