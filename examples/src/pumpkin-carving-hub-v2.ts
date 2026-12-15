import { B, M, type ResolvedAssembly, type Vec3, assembly, groupCells, operatorArea } from "@redstack/core";
import { type Checks, operatingTests, operation, scenario, stockChecks, verify } from "@redstack/testing";
import { CarvingCore, Chest, DropperElevator, Helix, PUMPKINS_PER_HOUR, bulkStock, carvingProducts, carvingSensorLinks, farm, type FarmPlan, filledShulker, pack, stockLoads } from "@redstack/stdlib";
export { Helix } from "@redstack/stdlib";
import { itemFacts } from "@redstack/mechanics";

const pumpkin = "minecraft:pumpkin";
const box = "minecraft:shulker_box";
const seeds = "minecraft:pumpkin_seeds";
const carved = "minecraft:carved_pumpkin";
const shears = "minecraft:shears";
const capacity = 27 * 64;
const control: Vec3 = [-2, 0, 0];
const intake: Vec3 = [-3, 0, 0];
const starter: Vec3 = [2, 0, 1];

export function elevatorBench() {
  const item = "minecraft:shulker_box";
  const r = assembly("hub2-elevator", (c) => {
    c.add(DropperElevator).at([0, 0, 0]);
    c.block(B.hopper().outputTo("north")).at([0, 0, 1]);
    c.block(B.chest()).at([0, 8, 0]);
  }).resolve();
  return scenario(r, {
    durationTicks: 200, warmupTicks: 0, sampleEveryTicks: 40,
    actions: Array.from({ length: 5 }, () => [
      { type: "wait" as const, ticks: 200 },
      { type: "insert" as const, at: [0, 0, 1] as Vec3, item, count: 5, stack: 1 },
    ]).flat(),
    measure: { containers: [[0, 8, 0]], items: [item], groups: Object.fromEntries(Array.from({ length: 8 }, (_, y) => [String(y), [[0, y, 0]]])) },
    expectations: [{ type: "stock-range", item, min: 25, max: 25, at: "end" }, { type: "no-ground-items" },
      ...Array.from({ length: 8 }, (_, y) => ({ type: "stock-range" as const, item: `${item}@${y}`, min: 0, max: 0, at: "end" as const }))],
  });
}

const fixed = { interval: 7, boxes: 110, seedStacks: 10 };
const aims: Vec3[] = [[2.5, 0.7, 1.1], [-1.09, 1.65, -3.1], [-0.95, 3.45, 2.3]];
function hubSupplies(plan: FarmPlan) {
  const { first, topUp, shift } = plan.stock[pumpkin]!;
  return { ...fixed, tools: plan.stock[shears]!.first - 54, stacks: first, topUp, shift, hours: plan.serviceHours, duration: plan.hours };
}
const start = { type: "use" as const, at: [-3, 0, 1] as Vec3, from: control };
const returnBoxesAt: Vec3 = [-2, -1, -1];
const boxes = () => Array.from({ length: fixed.boxes }, () => ({ type: "drop" as const, at: returnBoxesAt, item: box, count: 1 }));
const firstStart = () => [
  { type: "open-chest", lookAt: aims[0]! },
  { type: "insert", at: starter, item: seeds, count: fixed.seedStacks * 64 },
] as const;
const carve = { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: shears,
  offHand: { item: pumpkin, count: 32 }, partial: [{ item: seeds, count: 1 }, { item: carved, count: 1 }] } as const;
const stockActions = (loads: readonly number[]) => loads.flatMap((stacks, i) => [
  { type: "wait" as const, ticks: i ? fixed.interval * 1200 : 100 },
  { type: "drop" as const, at: intake, item: pumpkin, count: stacks * 64 },
]);

export function helixIntake(rounds: 1 | 2 | 3) {
  const r = hubV2.resolve();
  const loads = fullStock.slice(0, rounds);
  const total = loads.reduce((sum, n) => sum + n, 0);
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 500,
    actions: stockActions(loads),
    name: `hub2-intake-${total}`,
    measure: { containers: ["bulkStock", "routeInventory", "feeder"].flatMap(name => groupCells(r, name)), items: [pumpkin] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: total * 64, max: total * 64, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

export function helixCorner() {
  const r = assembly("helix-corner", (f) => {
    f.add(Helix).at([0, 0, 0]);
    f.block(B.hopper().outputTo("down")).at([0, -4, 0]);
    for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) f.block(M.window).at([x, -4, z]);
  }).resolve();
  return scenario(r, {
    requires: ["items", "block-updates"],
    durationTicks: 300, warmupTicks: 0, sampleEveryTicks: 10,
    actions: [{ type: "wait", ticks: 80 }, { type: "drop", at: [0, 0, 0], item: pumpkin, count: 64 }],
    measure: { containers: [[0, -4, 0]], items: [pumpkin] },
    expectations: [
      { type: "stock-range", item: pumpkin, min: 64, max: 64, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

export const hubPlan = farm("pumpkin-carving-hub-v2", {
  production: { [carved]: 4500, [seeds]: 18000 }, hours: 14, serviceHours: 3.5,
  packing: "shulker", operator: "single-spot", palette: "deepslate",
  limits: { size: [11, 14, 11], blocks: 520, frames: 5 },
  machine: () => [{
    name: "shared-return", products: carvingProducts, packing: "shulker", outputSlots: { [seeds]: 50, [carved]: 50 },
    inputs: [{ item: pumpkin, slots: 960, perHour: PUMPKINS_PER_HOUR, batch: 32 },
      { item: shears, slots: 68, perHour: PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, stack: 1, reserve: 1 }],
    access: { entry: [-2, 0, 3], targets: [...aims.map(aim => ({ aim })), start.at] },
    build: placeHub,
  }],
});
export const hubV2 = hubPlan.design;
const supplies = hubSupplies(hubPlan.plan);
const fullStock = stockLoads(supplies.stacks);

function placeHub(f: import("@redstack/core").Assembly, plan: FarmPlan) {
  const stock = hubSupplies(plan);
  const core = f.add(CarvingCore, { storage: "filtered", stockChest: false, tuning: "dust", selfFill: true, console: true }).at([0, 0, 0]).internal();
  bulkStock(f, core, { item: pumpkin, stacks: stock.stacks, perHour: PUMPKINS_PER_HOUR, offset: [-3, 5, -5], port: "pumpkins" });
  f.add(Chest, { rejects: true }).attach("in", core.port("rest")).internal().group("rejects", "in");
  pack(f, core, plan.products, { hours: stock.hours, layout: "carving-console" });
  f.block(M.floor).at([-1, -1, 0]);
  f.block(M.accent).at([-2, -1, 0]);
  // Walk in from the south beside the lever. The glass floor shows the intake below it.
  for (const x of [-3, -2, -1]) f.block(M.floor).at([x, -1, 3]);
  f.block(M.floor).at([-3, -1, 2]);
  const area = operatorArea(f);
  // Floor lights free the two blocks needed to seal the sensors.
  for (const x of [-4, 0]) f.block(B.of("sea_lantern")).at([x, -1, 3]);
  f.viewpoint(control, "operator");
  for (const y of [0, 1]) {
    f.block(M.window).at([-4, y, 0]);
    f.block(M.window).at([-3, y, -1]);
  }
  for (const x of [1, 2]) {
    f.block(B.chest().with({ facing: "north", type: x === 1 ? "left" : "right" })).at([x, 0, 1]);
    f.block(B.hopper().outputTo("north")).at([x, -1, 1]);
  }
  f.label([[1, 0, 1], starter], seeds, { frame: { at: [1, 0, 2], facing: "south" } });
  f.label([-4, 1, 0], pumpkin);
  f.label([-2, 0, -2], box);
  f.label([[-1, 3, 1], [-1, 3, 2]], shears);
  f.group("controlTile", control);
  f.group("pumpkinDrop", intake);
  f.group("boxReturn", returnBoxesAt);
  f.contract({ startup: "Stock from the copper tile before releasing the pause lever.", full: "hold", mechanisms: ["player"],
    endpoints: { controlTile: { role: "operator" },
      pumpkinDrop: { role: "intake", item: pumpkin }, boxReturn: { role: "intake", item: box } } });
  hubOperation(area.core, true, stock).guide(f);
  f.accept("possible-crosstalk", [-1, 2, 0], "The output interlock stops the feeder at 51 boxes (hub2-stop).");
  f.accept("possible-crosstalk", [1, -7, -3], "A lift pulse briefly locks the line. Full boxes stay in the hopper until it unlocks (hub2-shift).");
  f.accept("hopper-wall", [[-2, 2, -5], [-2, 4, -5], [-2, -2, -1], [-2, -2, -2], [-2, -2, -3]],
    "The trough and bubble column keep the stacks on course. Count every pumpkin in hub2-intake-960.");
  f.accept("leaky-water", [[4, 5, -6], [6, 5, 2], [-2, 5, 4], [-4, 5, -4]],
    "Each open gate stays dry. The items slide straight across ice to the next source (hub2-intake-960).");
  f.delivers(carved, PUMPKINS_PER_HOUR, "measured", "hub2-hour on Fabric (docs/experiments/carving-hub-v2.md)");
  f.delivers(seeds, 4 * PUMPKINS_PER_HOUR, "game-mechanic", "four per carving");
}

function tools(cells: readonly Vec3[], item: string) {
  return cells.map(at => ({ type: "insert" as const, at, item, count: 27, stack: 1 }));
}

export function hubOperation(r: ResolvedAssembly, day = true, supplies = hubSupplies(hubPlan.plan)) {
  const cells = groupCells(r, "toolChests");
  const { seedStacks, topUp, shift, interval, hours } = supplies;
  const fullStock = stockLoads(supplies.stacks);
  const refill = cells.map(at => ({ type: "refill" as const, at, item: shears, slots: 27 }));
  const drop = (stacks: number) => ({ type: "drop" as const, at: intake, item: pumpkin, count: stacks * 64 });
  return operation({
    consumption: [
      { item: pumpkin, perHour: PUMPKINS_PER_HOUR, note: "one per carving" },
      { item: shears, perHour: PUMPKINS_PER_HOUR / itemFacts("shears").maxDamage, note: "one use per carving" },
    ],
    setup: {
      title: "Stock from the copper tile",
      text: `Build: seal and waterlog both sensors. First start: add ${seedStacks} stacks of seeds. Throw pumpkins west and ${supplies.boxes} empty boxes north. Fill the shears chest.`,
      links: [
        { at: starter, label: "First start", note: `Open the chest beside the white carpet. Add ${seedStacks} stacks of seeds once. Allow 2½ minutes while you stock the hub.` },
        { at: [-2, -1, 0], label: "Stand here", note: "Enter between the lanterns. Keep all six cakes whole and all five gates open. Leave the lever on while stocking." },
        { at: [-4, 1, 0], label: "Pumpkins", note: `Aim below the pumpkin frame. Throw ${shift} stacks for one shift. For ${supplies.duration} hours, load ${fullStock.join(" + ")} stacks ${interval} minutes apart. Add ${topUp} stacks at each break.` },
        { at: [-2, 0, -2], label: "Empty boxes", note: `Look down at the foot of the frame. Throw ${supplies.boxes} empty shulker boxes on first fill. Return each batch after emptying it.` },
        { at: cells[0]!, label: "Shears", note: `Add ${27 * cells.length} fresh shears. After 10 seconds, top up with ${supplies.tools} more. Keep another pair in your hand.` },
        ...carvingSensorLinks(r),
      ],
      actions: [...firstStart(), ...tools(cells, shears), ...boxes(), { type: "wait", ticks: 100 },
        ...(day ? stockActions(fullStock) : [drop(shift)]), { type: "wait", ticks: 100 },
        { type: "insert", at: cells[0]!, item: shears, count: supplies.tools, stack: 1 }, { type: "wait", ticks: day ? 6100 : 2800 }],
    },
    start: {
      title: "Start on the glass", text: "Set up your inventory. Switch the lever off. Face east and hold use without sneaking.",
      links: [
        { at: start.at, label: "Pause lever", note: "Off supplies spare shears. Switch on before leaving." },
        { at: [0, -1, 0], label: "Inventory", note: `Stand two blocks east of the copper tile. Select shears. Hold ${carve.offHand.count} pumpkins offhand. Keep partial stacks of seeds and carved pumpkins. Fill all other slots.` },
        { at: [4, 0, 0], label: "Aim", note: "Aim at the centre of this block through the gap below the piston." },
      ],
      actions: [start, carve],
    },
    service: {
      title: `Collect every ${String(hours).replace(".5", "½")} hours`, text: "Release use. Switch the lever on. Empty the north chest. Return the boxes and refill the shears and pumpkins.",
      links: [
        { at: [-2, 1, -4], label: "Full boxes", note: "Open the chest beside the upper box frame. Take both products. Return only empty boxes. Fill the shears chest twice, 10 seconds apart." },
        { at: [-1, 1, -1], label: "Stop lamp", note: `At 51 boxes the lamp stops pumpkin delivery. Empty the chest and put ${carve.offHand.count} pumpkins back in your offhand.` },
      ],
      everyTicks: hours * 72000, returnBoxesAt,
      pause: [{ type: "stop-use" }, start, { type: "wait", ticks: 100 }],
      resume: [...refill, drop(topUp), { type: "wait", ticks: 200 }, ...refill, { type: "wait", ticks: 1000 }, start,
        { type: "resume-use", lookAt: carve.lookAt }],
    },
  });
}

export function hubTest(mode: "boxes" | "full" | "run" | "hour" | "paused" | "idle" | "storm" | "stuck" | "operator" | "stop" | "strays" | "first" | "shift" | "day" | "drain" | "chunk-reload" | "server-restart") {
  const r = hubV2.resolve();
  const containers = [...r.blocks.values()].filter((b) => /hopper|barrel|chest|dispenser|dropper|shulker_box/.test(b.block.id));
  const group = (name: string) => groupCells(r, name);
  const output = group("delivered");
  const stock = group("toolStock");
  const west = group("westFilter"), down = group("downFilter");
  const product = group(`filter:${carved}`);
  const rejects = group("rejects");
  const bulk = new Set(group("bulkStock").map(p => p.join()));
  const packed = filledShulker(seeds);
  if (mode === "drain") {
    // Counting the full store does not show whether all the taps can drain.
    const taps = group("taps");
    const count = taps.length * 4;
    return scenario(r, {
      name: "hub2-drain", durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 500,
      actions: [{ type: "wait", ticks: 200 }, ...taps.map(at => ({ type: "insert" as const, at, item: pumpkin, count: 4 }))],
      measure: { containers: group("feeder"), items: [pumpkin] },
      expectations: [{ type: "stock-range", item: pumpkin, min: count, max: count, at: "end" }, { type: "no-ground-items" }],
    });
  }
  if (mode === "first") {
    return scenario(r, {
      name: "hub2-first", requires: ["fake-player", "items", "redstone"], world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
      durationTicks: 600, warmupTicks: 0, sampleEveryTicks: 100, repeats: 3,
      actions: [
        { type: "wait", ticks: 200 },
        ...firstStart(),
        { type: "wait", ticks: 2700 },
        { type: "drop", at: [2, 0, 0], item: carved, count: 30 },
      ],
      measure: { containers: containers.map((b) => b.pos), items: [seeds, carved], groups: { west, down, rejects } },
      expectations: [
        ...["west", "down"].map((id) => ({ type: "stock-range" as const, item: `${seeds}@${id}`, min: 319, max: 319 })),
        { type: "stock-range", item: seeds, min: 640, max: 640 },
        { type: "stock-range", item: `${carved}@rejects`, min: 30, max: 30, at: "end" },
        { type: "no-ground-items" },
      ],
    });
  }
  if (mode === "idle") {
    // A pulse would eject the pumpkin or move the box out of the top dropper.
    const top = group("liftTop")[0]!, feeder = group("feedDropper")[0]!;
    return verify(r, {
      name: "hub2-idle", durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 1000,
      actions: [{ type: "wait", ticks: 200 }, { type: "insert", at: top, item: box, count: 1 }, { type: "insert", at: feeder, item: pumpkin, count: 1 }],
      measure: { containers: [top, feeder], items: [box, pumpkin] },
    }, { throughout: { [box]: 1, [pumpkin]: 1 }, clean: true });
  }
  if (mode === "operator") return verify(r, {
    name: "hub2-operator", requires: ["fake-player", "items", "block-updates"], world: { terrain: "flat", groundY: -20, afkSpot: control },
    durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 500, repeats: 3,
    actions: [
      { type: "wait", ticks: 200 },
      ...aims.map(lookAt => ({ type: "open-chest" as const, lookAt })),
      { type: "insert", at: [-1, 3, 1], item: shears, count: 5, stack: 1 },
      ...Array.from({ length: 12 }, () => [
        { type: "throw" as const, lookAt: [-3, 0.4, 0.5] as Vec3, item: pumpkin, count: 64 },
        { type: "throw" as const, lookAt: [-1.5, 0, -0.5] as Vec3, item: box, count: 1 },
      ]).flat(), start,
    ],
    measure: { containers: containers.map((b) => b.pos), items: [shears, pumpkin, box] },
  }, { end: { [pumpkin]: 768, [box]: 12, [shears]: 4 }, clean: [[0, 1, 1]] });
  if (mode === "stop") return scenario(r, {
    name: "hub2-stop", requires: ["fake-player", "redstone", "items"], world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: 1500, warmupTicks: 0, sampleEveryTicks: 300,
    actions: [
      ...output.map((at, i) => ({ type: "insert" as const, at, item: box, count: i ? 23 : 27, stack: 1 })),
      { type: "wait", ticks: 100 },
      { type: "insert", at: [0, -7, -3], item: box, count: 1, stack: 1 },
      { type: "wait", ticks: 100 },
      { type: "insert", at: [0, 2, 0], item: pumpkin, count: 64 },
      { type: "hold-use", lookAt: [3, 0.5, 0.5], mainHand: shears, offHand: { item: pumpkin, count: 32 } },
    ],
    measure: { containers: [[0, 2, 0], [3, -1, 0], ...output], items: [pumpkin, carved, box] },
    expectations: [{ type: "stock-range", item: box, min: 51, max: 51 }, { type: "stock-range", item: pumpkin, min: 64, max: 64 }, { type: "stock-range", item: carved, min: 32, max: 32, at: "end" }],
  });
  if (mode === "full") return verify(r, {
    name: "hub2-output-full", durationTicks: 6100, warmupTicks: 0, sampleEveryTicks: 1000,
    actions: [
      ...output.map((at) => ({ type: "insert" as const, at, item: packed, count: 27, stack: 1 })),
      { type: "wait", ticks: 200 }, { type: "insert", at: [0, -7, -3], item: packed, count: 1, stack: 1 },
    ],
    measure: { containers: [...group("returnLine"), ...group("lift"), ...output], items: [box], groups: { output } },
  }, { throughout: { [box]: 55, [`${box}@output`]: 54 }, clean: true });
  if (mode === "boxes") return scenario(r, {
    name: "hub2-boxes", durationTicks: 3000, warmupTicks: 0, sampleEveryTicks: 500,
    // A real last arrival updates the comparator. A command insert alone left the line unlocked.
    actions: [
      { type: "insert", at: [3, -1, 0], item: carved, count: 318 },
      { type: "drop", at: [3, 0, 0], item: carved, count: 1 },
      { type: "wait", ticks: 100 }, ...boxes(),
    ],
    measure: { containers: containers.map((b) => b.pos), items: [box, carved], groups: { seed: group("seedsDispenser"), product: group("carvedDispenser"), filter: product } },
    expectations: [{ type: "stock-range", item: box, min: 110, max: 110, at: "end" },
      { type: "stock-range", item: `${carved}@filter`, min: 319, max: 319 },
      ...["seed", "product"].map((id) => ({ type: "stock-range" as const, item: `${box}@${id}`, min: 9, max: 9, at: "end" as const })),
      { type: "no-ground-items" }],
  });
  const tool = mode === "storm" ? `${shears}[damage=236]` : shears;
  const load = tools(group("toolChests"), tool);
  if (mode === "paused") return scenario(r, {
    name: "hub2-paused", durationTicks: 12000, warmupTicks: 0, sampleEveryTicks: 1000,
    actions: load, measure: { containers: stock, items: [shears] },
    expectations: [{ type: "stock-range", item: shears, min: 54, max: 54 }, { type: "no-ground-items" }],
  });
  const recovery = mode === "chunk-reload" || mode === "server-restart";
  const shift = mode === "shift" || mode === "day" || recovery;
  const plan = hubOperation(r, mode === "day");
  const service = plan.service(output);
  const shiftTicks = service.everyTicks;
  return scenario(r, {
    name: `hub2-${mode}`, requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: recovery ? 24000 : mode === "day" ? shiftTicks * 4 : shift ? shiftTicks : mode === "hour" ? 72000 : mode === "storm" ? 2000 : 6000,
    warmupTicks: mode === "hour" || shift ? 0 : 400, sampleEveryTicks: shift ? 6000 : mode === "hour" ? 2400 : 1000,
    placement: "with-updates",
    ...(mode === "day" ? { service } : recovery ? { service: {
      ...service, everyTicks: 12000, pause: [...service.pause, { type: mode }],
      resume: [{ type: "wait", ticks: 1000 }, start, { type: "resume-use", lookAt: carve.lookAt }],
    } as const } : {}),
    actions: shift ? plan.actions : [
      ...load, ...boxes(), { type: "wait", ticks: 100 },
      { type: "drop", at: intake, item: pumpkin, count: 90 * 64 },
      { type: "wait", ticks: 1600 },
      start, { ...carve, mainHand: mode === "stuck" ? `${shears}[damage=230]` : tool },
      // Fill the filter reserves before testing rejects or starting a full 72,000-tick measurement.
      ...(mode === "strays" || mode === "hour" ? [{ type: "wait" as const, ticks: 5600 }] : []),
      ...(mode === "strays" ? [{ type: "drop" as const, at: [2, 0, 0] as Vec3, item: carved, count: 30 }] : []),
    ],
    measure: { containers: containers.filter((b) => shift || !bulk.has(b.pos.join())).map((b) => b.pos), items: [carved, seeds, box, shears, ...(shift ? [pumpkin] : [])],
      groups: { output, rejects, seed: [...group("seedsBox"), ...west, ...down], product: [...group("carvedBox"), ...product] } },
    expectations: [
      { type: "rate-at-least", item: carved, perHour: mode === "storm" ? 1200 : PUMPKINS_PER_HOUR * 0.95 },
      ...(mode === "storm" ? [] : [{ type: "matches-flow-model" as const, tolerance: mode === "hour" || shift ? 0.001 : 0.05 }]),
      ...stockChecks({ [`${seeds}@product`]: 0, [`${carved}@seed`]: 0, [`${seeds}@rejects`]: 0 }),
      ...(mode === "strays" ? [{ type: "stock-range" as const, item: `${carved}@rejects`, min: 30, max: 30, at: "end" as const }] : []),
      ...(mode === "hour" ? [{ type: "stock-range" as const, item: `${box}@output`, min: 12, max: 12, at: "end" as const }] : []),
      ...(shift ? [{ type: "stock-range" as const, item: box, min: 110, max: 110, at: "end" as const }] : []),
      ...(recovery ? [
        { type: "shift-range" as const, item: carved, min: 750, max: 750 },
        { type: "shift-range" as const, item: seeds, min: 3000, max: 3000 },
        { type: "shift-stock" as const, item: box, counts: [110, 110] },
        { type: "shift-stock" as const, item: `${seeds}@output`, counts: [capacity, 2 * capacity] },
        { type: "stock-range" as const, item: `${carved}@rejects`, min: 0, max: 0 },
      ] : []),
      ...(mode === "day" ? [
        { type: "shift-range" as const, item: carved, min: 15749, max: 15751 },
        { type: "shift-range" as const, item: seeds, min: 62996, max: 63004 },
        // The feeder is one refill behind the player at each boundary. Each break adds 32 stacks.
        { type: "shift-stock" as const, item: pumpkin, counts: [45691, 31989, 18287, 4585] },
        { type: "shift-stock" as const, item: box, counts: [110, 110, 110, 110] },
        // Partial boxes carry over. The filters hold 319 items each.
        { type: "shift-stock" as const, item: `${box}@output`, counts: [44, 46, 46, 45] },
        { type: "shift-stock" as const, item: `${seeds}@output`, counts: [36, 36, 37, 36].map((n) => n * capacity) },
        { type: "shift-stock" as const, item: `${carved}@output`, counts: [8, 10, 9, 9].map((n) => n * capacity) },
        { type: "stock-range" as const, item: `${carved}@rejects`, min: 0, max: 0 },
      ] : []),
      ...(mode === "shift" ? [
        { type: "stock-range" as const, item: pumpkin, min: 635, max: 635, at: "end" as const },
        { type: "stock-range" as const, item: `${box}@output`, min: 44, max: 44, at: "end" as const },
        { type: "stock-range" as const, item: `${seeds}@output`, min: 36 * capacity, max: 36 * capacity, at: "end" as const },
        { type: "stock-range" as const, item: `${carved}@output`, min: 8 * capacity, max: 8 * capacity, at: "end" as const },
      ] : []),
      { type: "no-ground-items", except: [[0, 1, 1], [2, 0, 0]] },
    ],
  });
}

/** Exercise the entire seed return path before a loose box can despawn. */
export function hubSwaps() {
  const base = hubTest("boxes");
  const at = groupCells(base.assembly, "seedsBox")[0]!;
  const count = 48;
  return scenario(base.assembly, {
    name: "hub2-swaps", durationTicks: 160, sampleEveryTicks: 160, warmupTicks: 0, repeats: 3,
    world: base.world, requires: base.requires,
    actions: [...base.actions, { type: "wait", ticks: 1500 }, ...Array.from({ length: count }, () => [
      { type: "insert" as const, at, item: seeds, count: capacity },
      { type: "wait" as const, ticks: 55 },
    ]).flat()],
    measure: { containers: base.measure.containers, items: [box, seeds], groups: { output: groupCells(base.assembly, "delivered") } },
    expectations: [
      { type: "stock-range", item: box, min: 110, max: 110, at: "end" },
      { type: "stock-range", item: `${box}@output`, min: count, max: count, at: "end" },
      { type: "stock-range", item: `${seeds}@output`, min: count * capacity, max: count * capacity, at: "end" },
      { type: "no-ground-items" },
    ],
  });
}

/** Short two-shift acceptance suite. The release also checks the long, serviced day. */
export function hubCycles() {
  const r = hubV2.resolve();
  const plan = hubOperation(r, false);
  const output = groupCells(r, "delivered");
  const service = plan.service(output);
  const production: Checks = {
    minimum: { [carved]: 4275, [seeds]: 17100 },
    throughout: { [`${seeds}@product`]: 0, [`${carved}@seed`]: 0, [`${seeds}@rejects`]: 0 },
    end: { [box]: 110 }, clean: [[0, 1, 1], [2, 0, 0]],
  };
  const operator = hubTest("operator");
  const stock = plan.setup.filter(a => a.type !== "drop" || a.item !== pumpkin);
  const refill = plan.setup.filter(a => a.type === "drop" && a.item === pumpkin);
  return operatingTests(r, {
    name: "hub2-cycle", requires: ["items", "block-updates", "redstone", "fake-player"],
    world: { terrain: "flat", groundY: -20, afkSpot: [0, 0, 0] },
    durationTicks: 12000, sampleEveryTicks: 3000,
    measure: hubTest("shift").measure,
  }, {
    stock: plan.setup, start: plan.start, stop: [{ type: "stop-use" }, start],
    runTicks: 6000, waitTicks: 6100, settleStockTicks: 600, production,
    idle: { throughout: { [carved]: 0, [box]: 110, [pumpkin]: 16384 }, clean: true },
    // Let the held use consume its last offhand stack, then refill both supplies as a returning player would.
    starvation: { initial: [...stock, ...plan.start], refill: [
      { type: "stop-use" }, ...refill, { type: "wait", ticks: 2800 }, carve,
    ] },
    full: {
      actions: output.map(at => ({ type: "insert", at, item: filledShulker(seeds), count: 27, stack: 1 })),
      checks: { throughout: { [`${box}@output`]: 54, [pumpkin]: 16384 }, end: { [carved]: 32 } },
    },
    contamination: {
      actions: [{ type: "wait", ticks: 5600 }, { type: "drop", at: [2, 0, 0], item: carved, count: 30 }],
      checks: { ...production, end: { [box]: 110, [`${carved}@rejects`]: 30 } },
    },
    operator: { actions: operator.actions, options: { world: operator.world, measure: operator.measure,
      durationTicks: operator.durationTicks, sampleEveryTicks: operator.sampleEveryTicks, repeats: operator.repeats },
      checks: { extra: operator.expectations } },
    service: { ...service, everyTicks: 12000, resume: [{ type: "wait", ticks: 1000 }, start, { type: "resume-use", lookAt: carve.lookAt }] },
    shifts: 2,
    endurance: { ...production, perShift: { [carved]: 750, [seeds]: 3000, [box]: [110, 110], [`${seeds}@output`]: [1728, 3456] } },
  });
}

/** Release runs the production test first so its result appears in the viewer. */
export const releaseScenarios = [
  "hub2-day", "hub2-shift", "hub2-first", "hub2-intake-960", "hub2-drain", "hub2-operator",
  "hub2-hour", "hub2-stop", "hub2-output-full", "hub2-idle", "hub2-stuck", "hub2-storm",
  "hub2-paused", "hub2-strays", "hub2-boxes", "hub2-swaps", "hub2-chunk-reload", "hub2-server-restart",
] as const;

export default hubV2;
