import { B, M, type Vec3, assembly, component, hopperItemsPerHour } from "@redstack/core";
import { Chest, Crafter, ShulkerLoader, SmelterArray, TorchClock, plantPackingBed } from "@redstack/stdlib";
import { type Action, scenario } from "@redstack/testing";

const raw = "minecraft:kelp";
const dried = "minecraft:dried_kelp";
const product = "minecraft:dried_kelp_block";
const meal = "minecraft:bone_meal";
const fuel = "minecraft:charcoal";
const box = "minecraft:shulker_box";
const height = 8;
const period = 28;
const mealPerStem = 72_000 / period;
const switchAt: Vec3 = [-5, 3, -3];
const emptyBoxes: Vec3 = [13, -5, 4];
const mealLanes = [1, 5, 9];

/** Three fertilized stems share one collection bed, twelve smokers and one 3x3 packing grid. */
const Deck = component({ name: "KelpProcessDeck", status: "game-tested" }, (c) => {
  const outlets = plantPackingBed(c, 5, mealLanes, [0, 4, 8]);
  // Three independent collection lanes deposit kelp over the first, fifth and ninth smokers.
  c.fill(c.material(M.glass), [0, 4, -1], [10, 4, 2]);
  c.line(c.material(M.glass), [0, 2, 2], "east", 11);
  c.output("harvest", outlets, { item: raw });
  c.converts("meal", "harvest", { input: meal, output: raw, maxPerHour: 3 * mealPerStem }, "estimate", "One dose per stem per clock cycle.");
  const smokers = c.add(SmelterArray, { count: 12, kind: "smoker", input: raw, output: dried, fuel }).at([0, -2, 1]);
  c.connect(c.port("harvest"), smokers.port("in"));
  c.expose("fuel", smokers.port("fuel"));
  const press = c.add(Crafter, { recipe: { pattern: ["KKK", "KKK", "KKK"], key: { K: dried }, result: product } }).attach("in", smokers.port("out"));
  c.expose("out", press.port("out"));
});

/**
 * Two hoppers under a double chest can pull on the same tick. One feeds the upper deck;
 * the other bypasses it and feeds the lower buffer. Each deck keeps its own reserve.
 */
const StockColumn = component({ name: "KelpStockColumn", status: "game-tested", params: { levels: 1, supply: "meal" as "meal" | "fuel" } }, (c, { levels, supply }) => {
  const item = supply === "meal" ? meal : fuel;
  const perDeck = supply === "meal" ? mealPerStem : 12 * 720 / 8;
  for (let i = 0; i < levels; i++) {
    const y = i * height;
    let target: Vec3 = [0, y, -1];
    if (supply === "meal") {
      c.line(B.hopper().outputTo("south"), [0, y, 0], "south", 4);
      c.block(B.hopper().outputTo("east")).at([0, y, 4]);
      target = [1, y, 4];
    } else c.block(B.hopper().outputTo("north")).at([0, y, 0]);
    c.output(`tap${i}`, target, { item, external: true, rate: { perHour: Math.min(hopperItemsPerHour(c.env) / levels, perDeck), basis: "estimate" } });
    const top = i === levels - 1;
    for (let dy = 1; dy <= (top ? 4 : 5); dy++) {
      c.block(dy % 2 ? B.of("barrel") : B.hopper().outputTo("down")).at([0, y + dy, 0]);
    }
  }
  const inlet: Vec3 = [0, (levels - 1) * height + 5, 0];
  c.block(B.chest().with({ facing: "south", type: "right" })).at(inlet);
  c.block(B.chest().with({ facing: "south", type: "left" })).at([1, inlet[1], 0]);
  if (levels === 2) {
    c.line(B.hopper().outputTo("down"), [1, inlet[1] - 1, 0], "down", height - 1);
    c.block(B.hopper().outputTo("west")).at([1, 5, 0]);
  }
  c.note(`Refill this column with ${item}.`, inlet);
});

export function kelpTower(levels = 8) {
  if (!Number.isInteger(levels) || levels < 1 || levels > 8) throw new Error("kelpTower: use 1–8 decks per loader.");
  return assembly(`kelp-tower-${levels}`, (c) => {
    const solid = c.material(M.solid);
    const clock = c.add(TorchClock, { period }).at([-5, 2, -3]);
    c.input("clockIn", [-2, 2, -3], { kind: "signal" });
    c.connect(clock.port("out"), c.port("clockIn"));
    c.note("Release the powered lever to run every deck. Power it to stop the harvest.", switchAt);
    // Four vertical torch inversions per deck preserve polarity and keep every piston retracted when stopped.
    for (let dy = 0; dy <= (levels - 1) * height; dy++) {
      c.block(dy % 2 ? B.of("redstone_torch") : solid).at([-2, 2 + dy, -3]);
    }
    const decks = Array.from({ length: levels }, (_, i) => {
      const y = i * height;
      const deck = c.add(Deck).at([0, y, 0]);
      c.block(solid).below(c.block(B.repeater(1).signalTowards("east")).at([-1, y + 2, -3]));
      c.output(`drive${i}`, [0, y + 2, -3], { kind: "signal" });
      c.connect(c.port(`drive${i}`), deck.port("drive"));
      return deck;
    });
    for (let start = 0; start < levels; start += 2) {
      const count = Math.min(2, levels - start);
      for (const x of mealLanes) {
        const column = c.add(StockColumn, { levels: count, supply: "meal" }).at([x - 1, start * height, -4]);
        for (let i = 0; i < count; i++) c.connect(column.port(`tap${i}`), decks[start + i]!.port("meal"));
      }
      const fuelColumn = c.add(StockColumn, { levels: count, supply: "fuel" }).at([0, start * height - 1, 3]);
      for (let i = 0; i < count; i++) c.connect(fuelColumn.port(`tap${i}`), decks[start + i]!.port("fuel"));
    }
    const loader = c.add(ShulkerLoader).at([13, -8, 4]);
    const depot = c.block(B.of("barrel")).at(emptyBoxes);
    c.collect(decks.map((d) => d.port("out")), loader.port("in"));
    loader.to(Chest({ stackSize: 27 * 64 }));
    c.output("boxes", depot.down, { item: box });
    c.connect(c.port("boxes"), loader.port("boxes"));
    c.note("Load empty shulker boxes here.", depot);
    c.note("Collect full boxes for all decks here.", [13, -10, 6]);
    if (levels === 8) c.note("Fabric 26.3: four full boxes reached this chest in 62 minutes between repeat deliveries.", [13, -10, 6]);
  });
}

export function towerScenario(levels: number) {
  const r = kelpTower(levels).resolve();
  const storage = [...r.blocks.values()].filter(({ block }) => /:(barrel|smoker|crafter|dispenser|hopper|chest|shulker_box)$/.test(block.id));
  const actions: Action[] = [];
  for (const { instanceId, block, pos } of storage) {
    const item = r.instances.get(instanceId)!.ports.get("tap0")?.item;
    if (item && /:(barrel|chest)$/.test(block.id)) actions.push({ type: "insert", at: pos, item, count: 1728 });
  }
  actions.push({ type: "insert", at: emptyBoxes, item: box, count: 16, stack: 1 }, { type: "use", at: switchAt });
  return scenario(r, {
    requires: ["items", "redstone", "block-updates", "random-ticks", "fake-player"],
    // By 114k ticks the three raw-feed lanes have filled their near hoppers and can supply the far smokers.
    actions, repeats: 1, durationTicks: 144_000, warmupTicks: 114_000, sampleEveryTicks: 6000,
    measure: { containers: storage.map((b) => b.pos), items: [raw, dried, product, meal, fuel, box] },
    expectations: [{ type: "matches-flow-model", tolerance: 0.04 }],
  });
}

/** The chest is the only place in this measurement that can contain finished blocks. */
export function towerDelivery(levels: 1 | 8 = 8, warm = false) {
  const test = towerScenario(levels);
  const counted = [...test.assembly.blocks.values()].filter(({ instanceId, block }) =>
    block.id === "minecraft:chest" || instanceId.startsWith("KelpStockColumn#")
      || (instanceId.endsWith("/SmelterArray#1") && /:(hopper|smoker)$/.test(block.id))
      || (instanceId.includes("/PackingKelpStem#") && block.id === "minecraft:dispenser"));
  // After charging the processing lines, refill only the shared service chests. All other
  // inventories stay in place, including the loader. The first delivered box may already be partial.
  const refill = test.actions.filter((a) => a.type === "insert" && test.assembly.blocks.get(a.at.join(","))?.block.id === "minecraft:chest");
  const actions: Action[] = warm ? [...test.actions, { type: "wait", ticks: 84_000 }, ...refill] : [...test.actions];
  const minBoxes = levels === 1 ? 1 : 3;
  const maxBoxes = levels === 1 ? 2 : warm ? 12 : 7;
  return scenario(test.assembly, {
    ...test, actions, name: `kelp-tower-${warm ? "refill" : "delivery"}-${levels}`, repeats: levels === 8 && !warm ? 2 : 1, warmupTicks: 0,
    durationTicks: levels === 1 ? 187_200 : warm ? 78_000 : 114_000, sampleEveryTicks: warm ? 1200 : 6000,
    measure: { containers: counted.map((b) => b.pos), items: [product, meal, fuel, box] },
    expectations: [
      { type: "full-boxes", box, item: product, itemsPerBox: 1728 },
      { type: "stock-range", at: "end", item: box, min: minBoxes, max: maxBoxes },
      ...(warm ? [{ type: "rate-at-least" as const, item: product, perHour: 6000 }] : []),
    ],
  });
}

/** Empty buffers: one load at the shared inlet must reach both decks without priming either branch. */
export function columnSplitScenario(upper: boolean) {
  const sinks: Vec3[] = [[1, 0, 4], [1, height, 4]];
  const a = assembly(`kelp-column-${upper ? "upper" : "lower"}`, (c) => {
    const stock = c.add(StockColumn, { levels: 2 }).at([0, 0, 0]);
    sinks.forEach((pos, i) => {
      const port = `sink${i}`;
      c.input(port, c.block(B.of("barrel")).at(pos));
      c.stores(port, 1728, "game-mechanic");
      c.connect(stock.port(`tap${i}`), c.port(port));
    });
  }).resolve();
  return scenario(a, {
    durationTicks: 2000, sampleEveryTicks: 1000,
    actions: [{ type: "insert", at: [0, height + 5, 0], item: meal, count: 256 }],
    measure: { containers: [sinks[upper ? 1 : 0]!], items: [meal] },
    expectations: [{ type: "stock-range", at: "end", item: meal, min: 128, max: 128 }],
  });
}

export function towerSwitchScenario(restart: boolean) {
  const a = kelpTower().resolve();
  const dispensers = [...a.blocks.values()].filter((b) => b.block.id === "minecraft:dispenser" && b.pos[2] === 0).map((b) => b.pos);
  const flip: Action = { type: "use", at: switchAt };
  const actions: Action[] = dispensers.map((at) => ({ type: "insert", at, item: meal, count: 256 }));
  actions.push(flip, { type: "wait", ticks: 480 }, flip, { type: "wait", ticks: 160 });
  if (restart) actions.push(flip);
  return scenario(a, {
    name: `kelp-tower-${restart ? "restart" : "stop"}`, actions,
    requires: ["fake-player", "items", "redstone", "block-updates"],
    durationTicks: 1440, warmupTicks: 240, sampleEveryTicks: 240,
    measure: { containers: dispensers, items: [meal] },
    expectations: restart
      ? [{ type: "rate-at-most", item: meal, perHour: -60_000 }]
      : [{ type: "rate-at-least", item: meal, perHour: 0 }, { type: "rate-at-most", item: meal, perHour: 0 }],
  });
}

export default kelpTower();
