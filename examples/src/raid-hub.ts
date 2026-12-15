import { B, M, component, mirrored, hopperItemsPerHour, type Assembly, type ResolvedAssembly, type Vec3 } from "@redstack/core";
import { ComparatorClock, DoubleChest, PulseFeeder, ShulkerLoader, SupplyChest } from "@redstack/stdlib";
import { AfkDrinker, DropSorter, OmenClock, SpawnDeck, VillageCore, omenClock, protectedRaidFarm, raidCycle } from "./raid-farm.js";

export const DECK_Y = 48;
export const KILL_Y = -6;
export const PLAYER: Vec3 = [-4, -15, 13];
export const bottleAim: Vec3 = [-5.85, -11.83, 14.1];
export const SORTER_AT: Vec3 = [-4, KILL_Y - 2, 1];
const stages = 5;
const pushPeriod = 16;
export const clock = omenClock(raidCycle(8, pushPeriod, DECK_Y - KILL_Y - 2).minPeriod + 100, stages);
type Surface = "rose" | "tip";

export const pickups: Vec3[] = Array.from({ length: 18 }, (_, i) => [-4 + i % 3, KILL_Y + 1, -4 + Math.floor(i / 3)]);
const landing = component({ name: "KillFloorHub", status: "draft", params: { surface: "tip" as Surface } }, (c, { surface }) => {
  for (const [x, y, z] of pickups) {
    c.hopperCart([x, y, z]);
    const hopper = c.block(B.hopper().outputTo(x === -4 && z < 1 ? "south" : "west")).at([x, y - 1, z]);
    const base = c.block(B.of(surface === "tip" ? "minecraft:glass" : "minecraft:soul_sand")).above(hopper);
    c.block(surface === "tip" ? B.of("minecraft:pointed_dripstone", { vertical_direction: "up", thickness: "tip", waterlogged: false })
      : B.of("minecraft:wither_rose")).above(base);
  }
  c.block(B.hopper().outputTo("down")).at([-5, KILL_Y, 1]);
  // The pen forms part of the east wall. A continuous lower rim keeps loose drops inside.
  for (let y = KILL_Y + 1; y <= 2; y++) {
    for (const x of [-5, -1]) for (let z = -4; z <= 1; z++) {
      if (x === -1 && y >= 0 && (z === -1 || z === 0)) continue;
      c.block(M.window).at([x, y, z]);
    }
    for (const z of [-5, 2]) for (let x = -4; x <= -2; x++) c.block(M.window).at([x, y, z]);
  }
  c.output("out", [-5, KILL_Y - 1, 1]);
  c.note("Install one stationary hopper cart inside each support before placing the floor. See Operate.", pickups[0]!);
});

const master = component({ name: "RaidConsole", status: "game-tested" }, c => {
  const support = (x: number, z: number, y = -14) => c.block(M.support).at([x, y - 1, z]);
  const dust = (x: number, z: number) => c.block(B.of("minecraft:redstone_wire")).above(support(x, z));
  const relay = (x: number, z: number, toward: "east" | "north" | "west", delay: 1 | 4 = 1, y = -14) =>
    c.block(B.repeater(delay).signalTowards(toward)).above(support(x, z, y));
  // The lever brakes the bottle divider directly. A stop edge also drops one
  // stone onto a sealed wooden plate. Its five-minute lifetime covers a whole raid.
  c.block(B.of("minecraft:redstone_lamp")).at([-4, -14, 9]);
  c.group("pause", c.block(B.of("minecraft:lever", { face: "wall", facing: "south", powered: true })).at([-4, -14, 10]));
  c.contract({ startup: "Release the brake. Keep the area loaded for five minutes after stopping.", full: "unknown",
    endpoints: { pause: { role: "control", startPowered: false } } });
  relay(-5, 9, "west");
  // Return below the divider and climb behind it, clear of the copper bulbs.
  for (let x = -6; x >= -8; x--) dust(x, 9);
  for (let i = 0; i <= 3; i++) c.block(B.of("minecraft:redstone_wire")).above(support(-8 - i, 10, -14 + i));
  for (let x = -11; x >= -13; x--) c.block(B.of("minecraft:redstone_wire")).above(support(x, 11, -10));
  relay(-13, 10, "north", 1, -10);
  c.output("bottles", [-13, -10, 9], { kind: "signal", description: "High immediately on pause." });
  c.block(B.dropper().outputTo("north").with({ triggered: true }).containing(["minecraft:cobblestone", 64])).at([-4, -14, 8]);
  c.note("After the brake is on, load 64 cobblestone. Each stop uses one.", [-4, -14, 8]);
  c.label([-4, -14, 8], "minecraft:cobblestone");
  c.block(B.of("minecraft:oak_pressure_plate")).above(support(-4, 7));
  for (const x of [-5, -3]) c.block(M.window).at([x, -14, 7]);
  c.block(M.window).at([-4, -14, 6]);
  relay(-3, 7, "east", 1, -15);
  for (let x = -2; x <= 2; x++) dust(x, 7);
  c.block(B.of("minecraft:redstone_wall_torch", { facing: "east", lit: false })).at([-3, -14, 9]);
  for (const x of [-2, -1, 0]) relay(x, 9, "east", 4);
  for (const x of [1, 2]) dust(x, 9);
  dust(2, 8);
  relay(2, 6, "north");
  c.block(M.support).at([2, -14, 5]);
  for (const [x, facing] of [[1, "west"], [3, "east"]] as const) {
    c.block(B.of("minecraft:redstone_wall_torch", { facing })).at([x, -14, 5]);
  }
  relay(2, 4, "north");
  for (const [name, x, z] of [["trash", 2, 3], ["deck", 4, 5], ["sorter", 0, 5]] as const) {
    c.output(name, [x, -14, z], { kind: "signal", description: `${name === "trash" ? "Low" : "High"} after the drain interval.` });
  }
  c.keepClear([-4, -14, 11], [-4, -14, 12], [-4, -15, 12], [-4, -15, 11], [-4, -13, 11]);
  for (const x of [-3, -2, -5, -6]) c.keepClear([x, -14, 13], [x, -13, 13], [x, -13, 12], [x, -12, 12]);
});

const tower = component({ name: "DeckBrake", status: "game-tested" }, c => {
  // An even number of inversions carries both levels, including the initial brake.
  const stages = (DECK_Y + 2 - (-14)) / 2;
  for (let i = 0; i <= stages; i++) {
    const base = c.block(M.support).at([0, i * 2, 0]);
    if (i < stages) c.block(B.of("minecraft:redstone_torch", { lit: i % 2 !== 0 })).above(base);
  }
  c.block(B.repeater(1).signalTowards("west")).at([-1, stages * 2, 0]);
  c.block(M.support).at([-1, stages * 2 - 1, 0]);
  c.input("in", [0, 0, 0], { kind: "signal", description: "Brake the deck while high." });
  c.output("out", [-2, stages * 2, 0], { kind: "signal", description: `Level delayed by ${2 * stages + 2} game ticks.` });
});

const indicators = component({ name: "RaidStockPanel", status: "game-tested" }, c => {
  const lamp = () => B.of("minecraft:redstone_lamp");
  for (const west of [true, false]) {
    const x = PLAYER[0] + (west ? -3 : 3);
    c.block(B.comparator().signalTowards("south")).at([x, -12, 13]);
    c.block(M.window).at([x, -13, 13]);
    c.block(lamp()).at([x, -12, 14]);
    // Eight full stacks give signal 13. The chest reaches 14 at 51 of 54 boxes.
    const column = x + (west ? 1 : -1);
    const reference = c.block(B.dropper().outputTo("south").containing(
      ...Array.from({ length: 8 }, (): [string, number] => ["minecraft:cobblestone", 64])
    )).at([column, -17, 16]);
    c.label(reference, "minecraft:cobblestone");
    c.note("Fill eight slots with 64 cobblestone each. Leave the ninth empty for the output warning.", reference);
    c.block(M.support).below(c.block(B.comparator().signalTowards("north")).at([column, -17, 15]));
    c.block(M.support).below(c.block(B.comparator("subtract").signalTowards(west ? "east" : "west")).at([column, -17, 14]));
    c.block(lamp()).at([column + (west ? 1 : -1), -17, 14]);
  }
  c.block(B.comparator().signalTowards("east")).at([-4, -12, 14]);
  c.block(lamp()).at([-3, -12, 14]);
});

/** Full boxes at cutoff. The short rose trial only gives a relative estimate. */
function hubRates(surface: Surface) {
  const measured = surface === "tip";
  const perHour = 72_000 / 216_001;
  const evidence = measured
    ? "Hard, three strict 216,001-tick replays. Packed output only. See docs/experiments/raid-hub.md."
    : "Short rose trial relative to the tip trial. See docs/experiments/raid-hub.md.";
  const delivery = {
    "minecraft:totem_of_undying": (402 + 387 + 401) / 3 * perHour * (measured ? 1 : 24 / 32),
    "minecraft:saddle": (327 + 315 + 328) / 3 * perHour * (measured ? 1 : 19 / 28),
    "minecraft:redstone": 1728 * perHour * (measured ? 1 : 133 / 168),
  };
  return { measured, evidence, delivery, bottles: measured ? 103 * perHour : 2 * 72_000 / clock.period };
}

function build(f: Assembly, surface: Surface, caps: Vec3[]) {
  const { delivery, bottles, measured, evidence } = hubRates(surface);
  f.add(VillageCore).at([0, 0, 0]);
  const deck = f.add(SpawnDeck, { compact: true, pushPeriod, fall: DECK_Y - KILL_Y }).at([-2, DECK_Y, 0]);
  const floor = f.add(landing, { surface }).at([0, 0, 0]);
  const sorter = f.add(DropSorter, { delivery, evidence, measured, remote: true }).at(SORTER_AT);
  f.connect(floor.port("out"), sorter.port("in"));
  const trash = f.add(ComparatorClock, { delay: 2, remote: true }).at([2, KILL_Y - 5, 2]).rotated(1);
  f.wire(trash.port("out"), sorter.port("clock"), { id: "TrashWire" });
  for (const west of [true, false]) {
    const loader = f.add(west ? mirrored(ShulkerLoader) : ShulkerLoader, { boxesReused: true, compact: true })
      .at([PLAYER[0] + (west ? -3 : 3), PLAYER[1], PLAYER[2] - 1]);
    f.route(sorter.port(west ? "redstone" : "unstackables"), loader.port("in"));
    f.add(SupplyChest, { item: "minecraft:shulker_box", double: !west, perHour: hopperItemsPerHour(f.env) }).attach("out", loader.port("boxes"));
    f.add(west ? mirrored(DoubleChest) : DoubleChest, { stackSize: west ? 1728 : 27, item: west ? "minecraft:redstone" : "minecraft:totem_of_undying" })
      .attach("in", loader.port("out"));
  }
  const drinker = f.add(AfkDrinker, { perHour: bottles, measured, evidence }).at(PLAYER).rotated(1);
  const feeder = f.add(PulseFeeder, { item: "minecraft:ominous_bottle", chest: false }).at([PLAYER[0], PLAYER[1] + 2, PLAYER[2]]).rotated(3);
  const stock = f.add(SupplyChest, { item: "minecraft:ominous_bottle", perHour: bottles, double: true }).at([-5, -12, 14]).rotated(2);
  f.route(stock.port("out"), feeder.port("stock"));
  f.connect(feeder.port("out"), drinker.port("hand"));
  const omen = f.add(OmenClock, { base: clock.base, stages, remote: true }).at([-13, -10, 9]);
  const controls = f.add(master).at([0, 0, 0]);
  f.add(indicators).at([0, 0, 0]);
  const lift = f.add(tower).at([11, -14, -1]);
  f.connect(lift.port("out"), deck.port("brake"));
  f.wire(omen.port("half"), feeder.port("fire"), { id: "BottleWire" });
  f.connect(controls.port("bottles"), omen.port("brake"));
  f.wire(controls.port("deck"), lift.port("in"), { id: "DeckWire" });
  f.wire(controls.port("sorter"), sorter.port("brake"), { id: "SorterWire" });
  f.wire(controls.port("trash"), trash.port("enable"), { id: "TrashEnable" });
  for (const [item, n] of Object.entries(delivery)) f.delivers(item, n, measured ? "measured" : "estimate", evidence);
  f.needs("minecraft:ominous_bottle", bottles, measured ? "measured" : "game-mechanic", measured ? evidence : "Two bottles per period.");
  for (const pos of caps) f.block(M.window).at(pos);
}

export function raidHub(surface: Surface = "tip") {
  return protectedRaidFarm(`raid-hub-${surface}`, DECK_Y, (f, caps) => build(f, surface, caps), guide);
}

function guide(f: Assembly, r: ResolvedAssembly) {
  f.operate("Choose the site", "Use Hard difficulty. Align the lift and the farm at the head of the bed.", [
    { at: [0, 0, 0], label: "Bed head", note: "Keep other spawn surfaces 105 blocks away or at least 98 blocks below the bed. Keep other occupied village sites 64 blocks away." },
    { at: [2, 0, -1], label: "Temporary entrance", note: "Use the lift first. Seal both entrance blocks with glass. Remove the lift. Check the bed claim." },
    { at: pickups[0]!, label: "18 pickups", note: "Use powered rails running north to south. Leave the power off. Dispense one hopper cart per rail from above. Remove rails. Push the supports down over the carts." },
    { at: [-10,-10,9], label: "Bottle divider", note: "Keep the brake on. Check all five bulbs in this row are dark before stocking bottles." },
  ], { setupOnly: true });
  f.operate("Set the filters and timers", "Power the master lever first. Load the marked containers by hand. Put an empty box in each loader.", [
    ...[...r.blocks.values()].filter(b => b.block.items?.length).map(b => ({
      at: b.pos, label: b.instanceId.startsWith("RaidConsole") ? "Stop timer" : b.instanceId.startsWith("RaidStock") ? "Output warning" : "Filter or loader",
      note: b.block.items!.map(i => `Slot ${i.slot + 1}: ${i.count} ${i.id.slice(10).replaceAll("_", " ")}`).join(". "),
    })),
  ], { setupOnly: true });
  f.operate("Stock from the AFK block", "Look up. The three upper lamps show stock in the chests. Refill any dark lane.", [
    { at: [-7, -12, 12], label: "West", note: "Load empty boxes for redstone." },
    { at: [-1, -12, 12], label: "East", note: "Load empty boxes for totems and saddles." },
    { at: [-6, -12, 14], label: "Bottles", note: "Aim at the lower north edge of the west half. Load ominous bottles." },
  ]);
  f.operate("Start and stop", "Stay on the marked block. Keep the selected slot and offhand empty. Fill every other slot with a full stack.", [
    { at: [-4, -14, 10], label: "Master brake", note: "North: lamp dark starts the farm. Lamp lit stops bottle delivery. Each stop uses one cobblestone. Stay for 5 minutes and 15 seconds." },
    { at: [-4, -16, 13], label: "AFK", note: "Face south at the glass. Hold use continuously. Release use before touching the lever." },
    { at: [-7, -17, 14], label: "Redstone", note: "Collect full boxes. The lower lamp lights at 51 of 54 boxes." },
    { at: [-1, -17, 14], label: "Totems and saddles", note: "Collect full boxes. Empty this chest before the lower lamp lights." },
  ]);
}

export const rose = raidHub("rose");
export default raidHub();
