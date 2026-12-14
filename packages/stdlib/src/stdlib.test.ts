import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DIR_VECTORS, type Dir, FRAME_EVENTS, type ResolvedAssembly, VANILLA_26_3, add, assembly, billOfMaterials, bounds, key, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { vibrationFrequency } from "@redstack/mechanics";
import { registry } from "@redstack/nucleation";
import {
  AfkClicker,
  CACTUS_SURVIVAL,
  CactusCell,
  CactusRow,
  Chest,
  CompostCell,
  mossCompost,
  Crafter,
  CrafterRow,
  DeepWaterDistributor,
  FastShulkerLoader,
  HopperLine,
  ItemStream,
  KelpBonemealCore,
  PatternCrafter,
  PlayerPickup,
  SETTLE_CHUTE_REFIRE_TICKS,
  SettleChute,
  SculkListener,
  SupplyChest,
  cactusGrowthPerHour,
  containerSignal,
  disabledSlots,
  itemsForSignal,
  streamJoints,
  withSettings,
} from "./index.js";

describe("carving controls", () => {
  it("keeps the full box away from the comparator and collects through both low ledges", () => {
    const r = assembly("sealed", (c) => c.add(FastShulkerLoader, { sealed: true, reference: "minecraft:cake" }).at([0, 0, 0])).resolve();
    for (const cell of ["1,0,0", "1,-1,0", "0,-1,-1"]) {
      assert.equal(r.blocks.get(cell)?.block.role, "support", cell);
    }
    for (const [x, z] of [[-1, 0], [0, 1]] as const) {
      const ledge = r.blocks.get(`${x},-1,${z}`)!.block;
      assert.equal(ledge.id, "minecraft:smooth_stone_slab");
      assert.equal(ledge.props.type, "bottom");
      const pickup = r.blocks.get(`${x},-2,${z}`)!.block;
      assert.equal(pickup.id, "minecraft:hopper");
      assert.equal(pickup.props.facing, x === -1 ? "east" : "south");
    }
    assert.equal(r.blocks.get("0,-2,0")?.block.id, "minecraft:hopper");
    assert.equal(r.blocks.get("2,0,-2")?.block.props.bites, 0);
    assert.ok([...r.blocks.values()].every(({ block }) => !block.items?.length));
  });

  it("builds a dust line of the right length from either side", () => {
    for (const source of ["west", "east"] as const) {
      const side = source === "west" ? -1 : 1;
      const t = SculkListener.instantiate({ source, tuning: "dust" });
      assert.equal(t.blocks.filter(({ block }) => block.id === "minecraft:redstone_wire").length, 16 - vibrationFrequency("shear"));
      assert.deepEqual(t.blocks.find(({ block }) => block.id === "minecraft:redstone_block")?.pos, [11 * side, 0, -1]);
    }
  });
});

/** Follows hopper outputs from every hopper; returns hoppers whose path does not reach `target`. */
function strandedHoppers(r: ResolvedAssembly, target: string): string[] {
  const hoppers = new Map([...r.blocks.values()].filter((b) => b.block.id === "minecraft:hopper").map((b) => [key(b.pos), b]));
  const stranded: string[] = [];
  for (const start of hoppers.values()) {
    let cur = start;
    for (let step = 0; ; step++) {
      const next = key(add(cur.pos, DIR_VECTORS[cur.block.props["facing"] as Dir]));
      if (next === target) break;
      const h = hoppers.get(next);
      if (!h || step > hoppers.size) {
        stranded.push(`${key(start.pos)} → stops at ${next}`);
        break;
      }
      cur = h;
    }
  }
  return stranded;
}

const errorsAndWarnings = (r: ResolvedAssembly) => runChecks(r, { registry }).filter((d) => d.severity !== "info");

describe("CompostCell", () => {
  it("converts a slow feed at the recipe yield with one guaranteed layer", () => {
    for (const recipe of Object.values(mossCompost)) {
      const r = assembly("compost", (c) => {
        c.add(SupplyChest, { item: recipe.item, perHour: 600 }).at([0, 1, 0]).to(CompostCell({ recipe })).to(Chest({ item: "minecraft:bone_meal" }));
      }).resolve();
      assert.deepEqual(errorsAndWarnings(r), []);
      assert.ok(Math.abs(analyzeFlow(r).storedPerHour["minecraft:bone_meal"]! - 600 / (1 + 6 / recipe.chance)) < 1e-6);
    }
  });
  it("rejects impossible compost chances", () => {
    for (const chance of [0, -1, NaN, 1.01]) {
      assert.throws(() => assembly("bad", (c) => void c.add(CompostCell, { recipe: { ...mossCompost.block, chance } })).resolve(), /compost chance/);
    }
  });
});

describe("ItemStream", () => {
  for (const joint of streamJoints) {
    it(`${joint}: the outlet follows the last segment`, () => {
      for (const segments of [1, 2, 3, 4]) {
        const r = assembly("stream", (c) => void c.add(ItemStream, { joint, segments }).at([0, 0, 0])).resolve();
        const z = joint === "step" ? 7 * segments : 8 * segments + (joint === "sign" ? segments - 1 : 0);
        const y = joint === "step" ? 1 - segments : 0;
        const outlet = r.instances.get("ItemStream#1")!.ports.get("out")!;
        assert.deepEqual(outlet.absCells, [[0, y, z], [1, y, z]]);
        assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
      }
    });
  }
  it("rejects invalid segment counts", () => {
    for (const segments of [0, -1, 1.5, NaN]) {
      assert.throws(() => ItemStream.instantiate({ segments }), /positive integer/);
    }
  });
});

describe("DeepWaterDistributor", () => {
  it("puts every outlet under a downward tap within three cells of a source", () => {
    const r = assembly("taps", (c) => void c.add(DeepWaterDistributor).at([0, 0, 0])).resolve();
    const outlets = r.instances.get("DeepWaterDistributor#1")!.ports.get("out")!.absCells;
    assert.equal(outlets.length, 12);
    for (const [x, y, z] of outlets) {
      const tap = r.blocks.get(key([x, y + 1, z]))!;
      assert.equal(tap.block.id, "minecraft:hopper");
      assert.equal(tap.block.props["facing"], "down");
      assert.ok([1, 2, 3].some((d) => r.blocks.get(key([x, y + 2, z - d]))?.block.id === "minecraft:water"));
    }
    assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
  });
});

describe("HopperLine", () => {
  it("moves 9,000 items/h in vanilla and follows server hopper settings", () => {
    const rate = (env = VANILLA_26_3) => {
      const t = HopperLine.instantiate({}, { env, materials: {} });
      const p = t.rates.find((r) => r.type === "passes");
      return p?.type === "passes" ? p.maxPerHour : NaN;
    };
    assert.equal(rate(), 9000);
    assert.equal(rate(withSettings(VANILLA_26_3, { id: "fast", hopperTransferTicks: 4 })), 18_000);
  });
});

describe("SettleChute", () => {
  // The dropper must fire when the plate releases and again while it stays empty, never while an item lies there. An
  // observer on the plate fired on both edges and kept a second item that despawned; the release alone left the chute
  // stuck when a falling item was taken (docs/experiments/pumpkin-carving.md, 2026-12-12 and 2026-12-13).
  it("drives the dropper with a torch clock that the pressed plate holds", () => {
    const r = assembly("chute", (c) => void c.add(SettleChute).at([0, 0, 0])).resolve();
    const at = new Map([...r.blocks.values()].map((b) => [key(b.pos), b.block]));
    const id = (p: readonly [number, number, number]) => at.get(key(p))?.id;
    assert.equal(id([0, 0, 0]), "minecraft:oak_pressure_plate");
    // A torch on the plate's support (which the pressed plate powers) powers the block under the dropper
    const torch = at.get(key([0, -1, 1]));
    assert.equal(torch?.id, "minecraft:redstone_wall_torch");
    assert.equal(torch?.props["facing"], "south", "the torch hangs on the plate's support");
    // The loop: a repeater out of the torch, two dust, a repeater back into the support; 4 + 4 × 8 = 36 game ticks
    assert.equal(id([-1, -1, 1]), "minecraft:repeater");
    assert.equal(at.get(key([-1, -1, 1]))?.props["facing"], "east", "the repeater reads the torch (a repeater's facing is its back)");
    assert.equal(id([-1, -1, 0]), "minecraft:repeater");
    assert.equal(at.get(key([-1, -1, 0]))?.props["facing"], "west", "the repeater powers the plate's support");
    const delays = [[-1, -1, 1], [-1, -1, 0]].map((p) => Number(at.get(key(p as [number, number, number]))?.props["delay"]));
    assert.equal(4 + 4 * delays.reduce((a, b) => a + b, 0), SETTLE_CHUTE_REFIRE_TICKS);
    assert.ok(SETTLE_CHUTE_REFIRE_TICKS > 17, "an item lands 14–17 game ticks after the drop: the next drop must come later");
    // No web: the drop cell is empty and closed on every side but the dropper's
    assert.equal([...r.blocks.values()].filter((b) => b.block.id === "minecraft:cobweb").length, 0);
    assert.equal(id([0, 1, 0]), undefined);
    for (const p of [[-1, 1, 0], [1, 1, 0], [0, 2, 0], [0, 1, -1]] as const) assert.ok(id(p), `the drop cell is open at (${p.join(",")})`);
    assert.equal(id([0, 1, 1]), "minecraft:dropper");
    assert.equal(at.get(key([0, 1, 1]))?.props["facing"], "north", "the dropper drops into the drop cell");
    // Nothing but the south wall under it powers the dropper; the plate is not beside it
    const around = (["north", "south", "east", "west", "up", "down"] as const).map((d) => at.get(key(add([0, 1, 1], DIR_VECTORS[d]))));
    assert.deepEqual(around.filter((b) => b && /redstone|repeater|comparator|observer|lever|button|pressure_plate/.test(b.id)).map((b) => b!.id), []);
    // Alone its port is unconnected; nothing else may be reported
    assert.deepEqual(errorsAndWarnings(r).filter((d) => d.code !== "unconnected-port"), []);
  });

  // While the player is away, a spare on the plate despawns every 6,000 game ticks and the next one drops: 12 shears
  // an hour (docs/experiments/pumpkin-carving.md, 2026-12-13, pause lever)
  it("pauses with a lever that powers the plate's support, as a pressed plate does, and touches nothing else", () => {
    const r = assembly("chute", (c) => void c.add(SettleChute).at([0, 0, 0])).resolve();
    const levers = [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever");
    assert.equal(levers.length, 1);
    const lever = levers[0]!;
    assert.deepEqual(lever.pos, [1, -1, 0]);
    assert.deepEqual(lever.block.props, { face: "wall", facing: "east", powered: false }, "off in the schematic, on the support's east face");
    // A lever powers the block it hangs on and any component beside it: only the support may be there
    const near = (["north", "south", "east", "west", "up", "down"] as const).map((d) => r.blocks.get(key(add(lever.pos, DIR_VECTORS[d])))).filter((b) => b);
    assert.deepEqual(near.filter((b) => !/^minecraft:(stone|glass)$/.test(b!.block.id)).map((b) => b!.block.id), [], "no component beside the lever");
    assert.equal(r.blocks.get(key([0, -1, 0]))?.block.id, "minecraft:stone", "it hangs on the plate's support");
    const torch = r.blocks.get(key([0, -1, 1]))!;
    assert.equal(torch.block.props["facing"], "south", "the support carries the clock's torch");
    assert.ok(r.instances.get("SettleChute#1")!.template.locatedNotes?.some((n) => /^Shears pause: on = no spares drop/.test(n.text)));
    const none = assembly("chute", (c) => void c.add(SettleChute, { pause: false }).at([0, 0, 0])).resolve();
    assert.equal([...none.blocks.values()].filter((b) => b.block.id === "minecraft:lever").length, 0);
  });
});

describe("AfkClicker", () => {
  // The station of 2026-12-13 had a supply chest under the player: a conductor there keeps a chest shut
  it("stands the player on a window block, which conducts no redstone", () => {
    const r = assembly("p", (c) => void c.add(AfkClicker).at([0, 0, 0])).resolve();
    const floor = r.blocks.get(key([0, -1, 0]))!;
    assert.equal(floor.block.role, "window");
    assert.equal(floor.block.id, "minecraft:glass");
  });
});

describe("Seeded crafting", () => {
  it("builds a detector only for each used face", () => {
    for (const faces of [1, 2, 3, 4]) {
      const r = assembly("pattern", (c) => void c.add(PatternCrafter, { recipe: Crafter.defaults.recipe, faces }).at([0, 0, 0])).resolve();
      const blocks = [...r.blocks.values()];
      assert.equal(blocks.filter((b) => b.block.id === "minecraft:comparator").length, faces);
      assert.ok(blocks.length <= (faces === 1 ? 60 : 110));
      assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
    }
  });
  it("shares one clock across four grids and filters each feed by ingredient", () => {
    const r = assembly("row", (c) => void c.add(CrafterRow, { recipe: PatternCrafter.defaults.recipe }).at([0, 0, 0])).resolve();
    const row = r.instances.get("CrafterRow#1")!;
    for (let i = 0; i < 4; i++) {
      assert.equal(row.template.portView.get(`in${i}_north`)?.item, "minecraft:cobblestone");
      assert.equal(row.template.portView.get(`out${i}`)?.item, "minecraft:piston");
    }
    assert.equal([...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever").length, 1);
    assert.deepEqual(runChecks(r, { registry }).filter((d) => d.severity === "error"), []);
  });
});

describe("CactusRow", () => {
  const farm = (cells: number, breaker: "fence" | "glass" = "fence") =>
    assembly(`row-${cells}`, (f) => void f.add(CactusRow({ cells, breaker })).to(Chest({ item: "minecraft:cactus" }))).resolve();

  for (const cells of [1, 2, 5]) {
    it(`${cells} cell(s): valid, every hopper reaches the chest, 5 hoppers per cactus + 3`, () => {
      const r = farm(cells);
      assert.deepEqual(errorsAndWarnings(r), []);
      const chest = [...r.blocks.values()].find((b) => b.block.id === "minecraft:chest")!;
      assert.deepEqual(strandedHoppers(r, key(chest.pos)), []);
      const bom = Object.fromEntries(billOfMaterials(r).map((b) => [b.id, b.count]));
      assert.equal(bom["minecraft:hopper"], 5 * cells + 3);
      assert.equal(bom["minecraft:cactus"], cells);
      assert.equal(bom["minecraft:oak_fence"], cells);
      const { min, max } = bounds(r);
      assert.equal(max[2] - min[2] + 1, 2 * cells + 2, "length: cap + 2 per cell + chest");
    });
  }

  it("predicts cells × growth × survival", () => {
    const flow = analyzeFlow(farm(16));
    assert.ok(Math.abs(flow.storedPerHour["minecraft:cactus"]! - 16 * cactusGrowthPerHour(VANILLA_26_3) * CACTUS_SURVIVAL.row.fence) < 1e-9);
  });

  it("accepts any fence as breaker, but not a full block", () => {
    const build = (breaker: string) =>
      assembly("t", (f) => void f.add(CactusRow({ cells: 2 })).to(Chest({ item: "minecraft:cactus" })), { materials: { cactusBreaker: breaker } }).resolve();
    assert.deepEqual(errorsAndWarnings(build("minecraft:spruce_fence")), []);
    assert.ok(runChecks(build("minecraft:stone"), { registry }).some((d) => d.code === "material-not-accepted"));
  });

  it("follows growth modifiers of the environment", () => {
    const fast = withSettings(VANILLA_26_3, { id: "fast", growthModifiers: { cactus: 200 } });
    assert.equal(cactusGrowthPerHour(fast), 2 * cactusGrowthPerHour(VANILLA_26_3));
  });
});

describe("CactusCell (ring design)", () => {
  for (const rotation of [0, 1, 2, 3]) {
    it(`every ring hopper leads to the exit (rotation ${rotation})`, () => {
      const r = assembly("t", (f) => void f.add(CactusCell).rotated(rotation)).resolve();
      const exit = key(r.instances.get("CactusCell#1")!.ports.get("drops")!.absCells[0]!);
      assert.deepEqual(strandedHoppers(r, exit), []);
    });
  }
});

describe("KelpBonemealCore with routed supply", () => {
  const BONE_MEAL = "minecraft:bone_meal";
  const farm = (supplies: 1 | 2) =>
    assembly(`kelp-${supplies}`, (f) => {
      const core = f.add(KelpBonemealCore).at([0, 0, 0]);
      const player = f.add(PlayerPickup).at([1, 1, 5]);
      f.connect(core.port("kelp"), player.port("in"));
      const a = f.add(SupplyChest, { item: BONE_MEAL }).at([-1, 3, 1]);
      if (supplies === 2) {
        const b = f.add(SupplyChest, { item: BONE_MEAL }).at([3, 3, 3]);
        f.route(a.port("out"), core.port("bonemealWest"));
        f.route(b.port("out"), core.port("bonemealEast"));
      } else {
        f.distribute(a.port("out"), [core.port("bonemealWest"), core.port("bonemealEast")]);
      }
    }).resolve();

  it("passes the checks with the real block registry", () => {
    for (const n of [1, 2] as const) {
      const errs = runChecks(farm(n), { registry }).filter((d) => d.severity === "error");
      assert.deepEqual(errs, [], `supplies=${n}`);
    }
  });

  it("feeds each dispenser through hoppers that start under its chest and end in it", () => {
    const r = farm(2);
    assert.ok(reachesTarget(r, [-1, 2, 1], "0,1,2"), "west dispenser");
    assert.ok(reachesTarget(r, [3, 2, 3], "2,1,2"), "east dispenser");
  });

  it("models the supply line: one chest feeds only half the kelp", () => {
    const kelp = (n: 1 | 2) => analyzeFlow(farm(n)).storedPerHour["minecraft:kelp"]!;
    assert.ok(Math.abs(kelp(2) - 18_000 * 0.93) < 1e-6);
    assert.ok(Math.abs(kelp(1) - 9_000 * 0.93) < 1e-6);
  });

  it("keeps the items' path and the player's cells free of hoppers", () => {
    const r = farm(2);
    for (const b of r.blocks.values()) {
      if (b.block.id !== "minecraft:hopper") continue;
      assert.ok(!(b.pos[2] >= 4 && b.pos[0] >= 0 && b.pos[0] <= 2 && b.pos[1] >= 1), `hopper at ${key(b.pos)} in the kelp's way`);
    }
  });
});

/** Does the hopper chain starting at `pos` end in `target`? */
function reachesTarget(r: ResolvedAssembly, pos: readonly [number, number, number], target: string): boolean {
  let cur = r.blocks.get(key(pos));
  for (let i = 0; cur && i < 64; i++) {
    const next = key(add(cur.pos, DIR_VECTORS[cur.block.props["facing"] as Dir]));
    if (next === target) return true;
    cur = r.blocks.get(next);
    if (cur?.block.id !== "minecraft:hopper") return false;
  }
  return false;
}

describe("processing", () => {
  it("computes comparator signals like the game", () => {
    assert.equal(containerSignal([[22, 64]], 5), 1, "filter hopper: 18 + 4 junk");
    assert.equal(containerSignal([[23, 64]], 5), 2, "one extra item");
    assert.equal(containerSignal([[27 * 64, 64]], 27), 15, "full shulker box");
    assert.equal(containerSignal([[27 * 64 - 1, 64]], 27), 14, "one item short");
    assert.equal(containerSignal([[itemsForSignal(14, 9), 64]], 9), 14);
    assert.equal(containerSignal([[itemsForSignal(8, 9), 64]], 9), 8);
  });

  it("disables the crafter slots the pattern leaves empty", () => {
    assert.deepEqual(disabledSlots({ pattern: ["PPP", "P.P", "PPP"], key: { P: "minecraft:oak_planks" }, result: "minecraft:chest" }), [4]);
    assert.deepEqual(disabledSlots({ pattern: ["S..", "S..", "..."], key: { S: "minecraft:oak_planks" }, result: "minecraft:stick" }), [1, 2, 4, 5, 6, 7, 8]);
  });

  it("refuses shaped recipes with several ingredients, allows shapeless ones", () => {
    const piston = { pattern: ["PPP", "CIC", "CRC"], key: { P: "minecraft:oak_planks", C: "minecraft:cobblestone", I: "minecraft:iron_ingot", R: "minecraft:redstone" }, result: "minecraft:piston" } as const;
    assert.throws(() => Crafter.instantiate({ recipe: { ...piston, pattern: [...piston.pattern] as [string, string, string] } }), /ordered input/);
    const charge = { pattern: ["GBC", "...", "..."] as [string, string, string], key: { G: "minecraft:gunpowder", B: "minecraft:blaze_powder", C: "minecraft:coal" }, result: "minecraft:fire_charge", count: 3 };
    assert.doesNotThrow(() => Crafter.instantiate({ recipe: charge, shapeless: true }));
  });

  it("models a crafter as ingredients → products, limited by its hopper", () => {
    const r = assembly("craft", (f) => {
      const c = f.add(Crafter).at([0, 0, 0]);
      f.connect(f.add(SupplyChest({ item: "minecraft:oak_planks" })).at([0, 2, 0]).port("out"), c.port("in"));
      c.to(Chest);
    }).resolve();
    assert.equal(analyzeFlow(r).storedPerHour["minecraft:chest"], 9_000 / 8);
    assert.deepEqual(
      runChecks(r, { registry }).filter((d) => d.severity === "error"),
      [],
    );
  });
});

describe("HoneyShuttle", () => {
  it("stays within 12 blocks per push and refuses more", async () => {
    const { HoneyShuttle } = await import("./index.js");
    const a = assembly("shuttle", (f) => f.add(HoneyShuttle, { travel: 10, front: 8, back: 7 })).resolve();
    const honey = [...a.blocks.values()].filter((b) => b.block.id === "minecraft:honey_block");
    // 4 engine honey blocks, 8 front blades, the step and 7 back blades
    assert.equal(honey.length, 4 + 8 + 1 + 7);
    assert.throws(() => assembly("x", (f) => f.add(HoneyShuttle, { travel: 10, front: 9, back: 7 })).resolve(), /12 blocks per push/);
    assert.throws(() => assembly("x", (f) => f.add(HoneyShuttle, { travel: 10, front: 8, back: 8 })).resolve(), /12 blocks per push/);
  });

  it("saves the dock trapdoors in the state their power gives them", async () => {
    const { HoneyShuttle } = await import("./index.js");
    const a = assembly("shuttle", (f) => f.add(HoneyShuttle, { travel: 6, westPowered: true })).resolve();
    const traps = [...a.blocks.values()].filter((b) => b.block.id === "minecraft:oak_trapdoor").map((b) => [b.pos[0], b.block.props["open"]]);
    assert.deepEqual(traps.sort(), [[-1, true], [10, false]]);
  });
});

describe("FlatStream pitch", () => {
  it("puts a joint before every source, `pitch` cells apart from `phase`", async () => {
    const { FlatStream } = await import("./index.js");
    const a = assembly("s", (f) => f.add(FlatStream, { length: 20, pitch: 6, phase: 3, end: true })).resolve();
    const at = (id: string) => [...a.blocks.values()].filter((b) => b.block.id === id && b.pos[1] === 0).map((b) => b.pos[2]).sort((x, y) => x - y);
    assert.deepEqual(at("minecraft:water"), [0, 3, 9, 15]);
    assert.deepEqual(at("minecraft:oak_wall_sign"), [2, 8, 14]);
  });
});

describe("item frame vibrations", () => {
  it("the frequencies the core uses for frames are the game's (@redstack/mechanics)", () => {
    for (const e of Object.values(FRAME_EVENTS)) assert.equal(vibrationFrequency(e.event), e.frequency, e.event);
  });
});
