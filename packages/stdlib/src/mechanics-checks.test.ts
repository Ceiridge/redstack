/**
 * The piston and pulse checks of @redstack/core (mechanics-checks.ts) with the real game tables: per rule one
 * design that it must flag and one it must pass. Here because core may not depend on @redstack/mechanics.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { B, type Block, type Diagnostic, type Vec3, assembly, component, planPush, runChecks } from "@redstack/core";
import { mechanicsFor, timing } from "@redstack/mechanics";
import { HoneyShuttle } from "./index.js";

const mechanics = mechanicsFor("26.3");
const stone = () => B.stone();

/** A design from blocks at absolute cells */
function build(blocks: ReadonlyArray<readonly [Vec3, Block]>) {
  return assembly("t", (c) => {
    for (const [at, b] of blocks) c.block(b).at(at);
  }).resolve();
}

const findings = (blocks: ReadonlyArray<readonly [Vec3, Block]>, code: string): Diagnostic[] =>
  runChecks(build(blocks), { mechanics }).filter((d) => d.code === code);

/** A piston at the origin pushing east, then the given blocks east of it */
const eastLine = (...line: Block[]): Array<readonly [Vec3, Block]> => [
  [[0, 0, 0], B.piston().pushing("east")],
  ...line.map((b, i) => [[i + 1, 0, 0] as Vec3, b] as const),
];

describe("piston path", () => {
  it("piston-blocked: an immovable block in the line stops the piston", () => {
    const d = findings(eastLine(stone(), B.of("minecraft:obsidian")), "piston-blocked");
    assert.equal(d.length, 1);
    assert.deepEqual(d[0]!.at, [0, 0, 0]);
    assert.match(d[0]!.message, /obsidian at \(2,0,0\)/);
    // A container is a block entity: it does not move either
    assert.equal(findings(eastLine(B.chest()), "piston-blocked").length, 1);
    assert.deepEqual(findings(eastLine(stone(), stone()), "piston-blocked"), []);
  });

  it("piston-blocked: a block that a slime block drags along can stop it too; honey does not hold slime", () => {
    const sticky = (above: Block): Array<readonly [Vec3, Block]> => [
      [[0, 0, 0], B.piston(true).pushing("east")],
      [[1, 0, 0], B.of("minecraft:slime_block")],
      [[1, 1, 0], above],
      [[2, 1, 0], B.of("minecraft:obsidian")],
    ];
    const d = findings(sticky(stone()), "piston-blocked");
    assert.equal(d.length, 1);
    assert.match(d[0]!.message, /slime or honey block drags along/);
    assert.deepEqual(findings(sticky(B.of("minecraft:honey_block")), "piston-blocked"), []);
    // Obsidian beside the slime block is not dragged and does not stop it
    assert.deepEqual(findings([[[0, 0, 0], B.piston(true).pushing("east")], [[1, 0, 0], B.of("minecraft:slime_block")], [[1, 1, 0], B.of("minecraft:obsidian")]], "piston-blocked"), []);
  });

  it("piston-push-limit: one block more than the limit stops it, counting what slime drags along", () => {
    const n = timing.piston.pushLimit;
    assert.equal(findings(eastLine(...Array.from({ length: n + 1 }, stone)), "piston-push-limit").length, 1);
    assert.deepEqual(findings(eastLine(...Array.from({ length: n }, stone)), "piston-push-limit"), []);
    // A slime block, n - 2 blocks behind it and one on top: n blocks; one below as well: n + 1
    const slimeLine = eastLine(B.of("minecraft:slime_block"), ...Array.from({ length: n - 2 }, stone));
    const onTop: Array<readonly [Vec3, Block]> = [...slimeLine, [[1, 1, 0], stone()]];
    assert.equal(planPush(build(onTop), mechanics, [0, 0, 0], "east").toPush.length, n);
    assert.deepEqual(findings(onTop, "piston-push-limit"), []);
    assert.equal(findings([...onTop, [[1, -1, 0], stone()]], "piston-push-limit").length, 1);
  });

  it("piston-breaks: a machine part in the path breaks; a plant is a harvest (info)", () => {
    const d = findings(eastLine(stone(), B.repeater().signalTowards("east")), "piston-breaks");
    assert.equal(d.length, 1);
    assert.equal(d[0]!.severity, "warning");
    assert.match(d[0]!.message, /breaks repeater at \(2,0,0\)/);
    const cane = eastLine(B.of("minecraft:sugar_cane", { age: 0 }));
    assert.deepEqual(findings(cane, "piston-breaks"), []);
    const harvest = findings(cane, "piston-harvest");
    assert.equal(harvest.length, 1);
    assert.equal(harvest[0]!.severity, "info");
  });

  it("piston-into-clear: the moved block may not enter a cell another component keeps clear", () => {
    const Pusher = component({ name: "Pusher" }, (c) => {
      c.block(B.piston().pushing("east")).at([0, 0, 0]);
      c.block(stone()).at([1, 0, 0]);
    });
    const Grow = component({ name: "Grow" }, (c) => void c.keepClear([0, 0, 0]));
    const foreign = assembly("t", (c) => {
      c.add(Pusher).at([0, 0, 0]);
      c.add(Grow).at([2, 0, 0]);
    }).resolve();
    const d = runChecks(foreign, { mechanics }).filter((x) => x.code === "piston-into-clear");
    assert.equal(d.length, 1);
    assert.deepEqual(d[0]!.instances, ["Pusher#1", "Grow#1"]);
    // The pusher's own reserved cell is its own decision
    const Own = component({ name: "Own" }, (c) => {
      c.block(B.piston().pushing("east")).at([0, 0, 0]);
      c.block(stone()).at([1, 0, 0]);
      c.keepClear([2, 0, 0]);
    });
    const own = assembly("t", (c) => void c.add(Own).at([0, 0, 0])).resolve();
    assert.deepEqual(runChecks(own, { mechanics }).filter((x) => x.code === "piston-into-clear"), []);
  });
});

describe("pulse lengths", () => {
  /** An observer at the origin watching west pulses east into the cells east of it */
  const fromObserver = (...line: Block[]): Array<readonly [Vec3, Block]> => [
    [[0, 0, 0], B.observer().watching("west")],
    ...line.map((b, i) => [[i + 1, 0, 0] as Vec3, b] as const),
  ];

  it("sticky-piston-drops: an observer pulse is no longer than the extension; a repeater set longer fixes it", () => {
    assert.equal(timing.observer.pulseTicks <= timing.piston.extendTicks, true, "the observer pulse is as short as the extension (26.3: 2 and 2)");
    const d = findings(fromObserver(B.piston(true).pushing("east")), "sticky-piston-drops");
    assert.equal(d.length, 1);
    assert.match(d[0]!.message, /powered for 2 game ticks by the observer at \(0,0,0\)/);
    // A normal piston has nothing to pull back
    assert.deepEqual(findings(fromObserver(B.piston().pushing("east")), "sticky-piston-drops"), []);
    // Through a block the observer powers, the pulse stays as short
    assert.equal(findings([...fromObserver(stone()), [[1, 1, 0], B.piston(true).pushing("up")]], "sticky-piston-drops").length, 1);
    // A repeater at delay 1 (2 ticks) keeps the pulse at 2; at delay 2 it stretches it to 4
    assert.equal(findings(fromObserver(B.repeater(1).signalTowards("east"), B.piston(true).pushing("east")), "sticky-piston-drops").length, 1);
    assert.deepEqual(findings(fromObserver(B.repeater(2).signalTowards("east"), B.piston(true).pushing("east")), "sticky-piston-drops"), []);
  });

  it("sticky-piston-drops: dust carries the pulse unchanged; a button press is long enough", () => {
    const dust = B.of("minecraft:redstone_wire", { north: "none", south: "none", east: "side", west: "side", power: 0 });
    const viaDust: Array<readonly [Vec3, Block]> = [
      [[0, 1, 0], B.observer().watching("west")],
      [[1, 0, 0], stone()],
      [[1, 1, 0], dust],
      [[2, 0, 0], stone()],
      [[2, 1, 0], dust],
      [[3, 1, 0], B.piston(true).pushing("east")],
    ];
    assert.equal(findings(viaDust, "sticky-piston-drops").length, 1);
    const button: Array<readonly [Vec3, Block]> = [
      [[0, 0, 0], stone()],
      [[1, 0, 0], B.of("minecraft:stone_button", { face: "wall", facing: "east", powered: false })],
      [[2, 0, 0], B.piston(true).pushing("east")],
    ];
    assert.deepEqual(findings(button, "sticky-piston-drops"), []);
  });

  it("short-hopper-lock: an observer pulse locks a hopper for less than its cooldown (info); a button for longer", () => {
    const d = findings(fromObserver(B.hopper()), "short-hopper-lock");
    assert.equal(d.length, 1);
    assert.equal(d[0]!.severity, "info");
    const button: Array<readonly [Vec3, Block]> = [
      [[0, 0, 0], stone()],
      [[1, 0, 0], B.of("minecraft:stone_button", { face: "wall", facing: "east", powered: false })],
      [[2, 0, 0], B.hopper()],
    ];
    assert.deepEqual(findings(button, "short-hopper-lock"), []);
  });
});

describe("lids", () => {
  // ChestBlock.isChestBlockedAt: a redstone conductor above keeps a chest shut. The carving station of 2026-12-13 had
  // its box supply chest under the AFK player's floor block.
  it("blocked-lid: a chest or ender chest under a conductor does not open; glass, a hopper or a slab above it do not stop it", () => {
    for (const chest of [B.chest(), B.of("minecraft:trapped_chest"), B.of("minecraft:ender_chest")]) {
      const d = findings([[[0, 0, 0], chest], [[0, 1, 0], stone()]], "blocked-lid");
      assert.equal(d.length, 1, chest.id);
      assert.equal(d[0]!.severity, "error");
      assert.deepEqual(d[0]!.at, [0, 0, 0]);
    }
    for (const above of [B.of("minecraft:glass"), B.hopper(), B.of("minecraft:smooth_stone_slab"), B.chest()]) {
      assert.deepEqual(findings([[[0, 0, 0], B.chest()], [[0, 1, 0], above]], "blocked-lid"), [], above.id);
    }
  });

  it("blocked-lid: a chest that nobody opens accepts it", () => {
    const r = assembly("t", (c) => {
      c.block(B.chest()).at([0, 0, 0]);
      c.block(stone()).at([0, 1, 0]);
      c.accept("blocked-lid", [0, 0, 0], "a water source");
    }).resolve();
    const d = runChecks(r, { mechanics }).filter((x) => x.code === "blocked-lid");
    assert.equal(d.length, 1);
    assert.equal(d[0]!.severity, "info");
  });

  it("blocked-lid: a shulker box people open needs the cell in front of its lid free of anything solid", () => {
    const box = (front: Block | undefined, marked: boolean) =>
      assembly("t", (c) => {
        c.block(B.of("minecraft:shulker_box", { facing: "east" })).at([0, 0, 0]);
        if (front) c.block(front).at([1, 0, 0]);
        if (marked) c.note("Take the box out.", [0, 0, 0]);
      }).resolve();
    const lid = (r: ReturnType<typeof box>) => runChecks(r, { mechanics }).filter((x) => x.code === "blocked-lid");
    assert.equal(lid(box(B.of("minecraft:glass"), true)).length, 1);
    assert.deepEqual(lid(box(B.of("minecraft:redstone_torch"), true)), []);
    assert.deepEqual(lid(box(undefined, true)), []);
    // A box in a machine is moved, not opened
    assert.deepEqual(lid(box(B.of("minecraft:glass"), false)), []);
  });
});

describe("HoneyShuttle", () => {
  it("accepts what makes a flying machine move: its dock and its sticky pistons dropping their halves", () => {
    const r = assembly("s", (c) => void c.add(HoneyShuttle, { travel: 8 }).at([0, 0, 0])).resolve();
    const mine = runChecks(r, { mechanics }).filter((d) => /^(piston-|sticky-piston)/.test(d.code));
    assert.deepEqual(new Set(mine.map((d) => d.code)), new Set(["piston-blocked", "sticky-piston-drops"]));
    assert.ok(mine.every((d) => d.severity === "info" && d.message.includes("Accepted:")));
  });
});

describe("dust stairs", () => {
  // RedstoneWireBlock.getConnectingSide: a dust steps up only when the block above it does not conduct. In the
  // carving hub a trough wall over a shulker loader's dust stair cut it, and the loader never broke a full box.
  const wire = () => B.of("minecraft:redstone_wire");
  const stair = (above: Block): ReadonlyArray<readonly [Vec3, Block]> => [[[0, 0, 0], wire()], [[0, -1, 0], stone()], [[1, 0, 0], stone()], [[1, 1, 0], wire()], [[0, 1, 0], above]];
  it("dust-cut: a conductor above the lower dust of a stair cuts it; glass does not", () => {
    const d = findings(stair(stone()), "dust-cut");
    assert.equal(d.length, 1);
    assert.equal(d[0]!.severity, "error");
    assert.deepEqual(d[0]!.at, [0, 0, 0]);
    assert.deepEqual(findings(stair(B.of("minecraft:glass")), "dust-cut"), []);
  });
});
