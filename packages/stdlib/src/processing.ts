import { B, M, type ComponentBuilder, type Vec3, component, hopperItemsPerHour } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import { TorchClock, torchClockPeriod } from "./redstone.js";
import { crafterSetup, referenceSetup } from "./hand-setup.js";
import { itemsForSignal } from "./shulker.js";

const wire = () => B.of("minecraft:redstone_wire", {});

/**
 * Hold a sparse stream until the buffer reaches comparator strength 2 (23 stackable items).
 * While the buffer drains, feedback removes the strength-1 reference. Only an empty buffer closes the gate.
 * Fit above a smoker to use most of a charcoal burn even when the crop arrives one item at a time.
 */
export const BatchHopper = component({ name: "BatchHopper", status: "game-tested" }, (c) => {
  const solid = M.support;
  const buffer = c.block(B.hopper().outputTo("west"));
  const drain = c.block(B.hopper().outputTo("down")).below(buffer);
  const supported = (block: ReturnType<typeof B.of>, at: Vec3) => c.block(solid).below(c.block(block).at(at));
  supported(B.comparator("subtract").signalTowards("south"), [0, 0, 1]);
  supported(B.comparator("subtract").signalTowards("west"), [1, 0, 1]);
  const ref = c.block(B.of("composter", { level: 1 })).at([2, 0, 1]);
  c.note("Leave this reference composter at level 1.", ref);
  supported(B.repeater(1).signalTowards("south"), [0, 0, 2]);
  c.block(solid).at([0, 0, 3]);
  supported(wire(), [1, 0, 3]);
  supported(B.repeater(1).signalTowards("north"), [1, 0, 2]);
  for (const at of [[-1, 0, 3], [-2, 0, 3], [-2, -1, 2]] as const) supported(wire(), at);
  // Keep the drain unlocked past its eight-tick cooldown so it delivers the last item too.
  supported(B.repeater(4).signalTowards("north"), [-2, -1, 1]);
  c.block(solid).at([-2, -1, 0]);
  c.block(B.of("redstone_wall_torch", { facing: "east", lit: true })).at([-1, -1, 0]);
  c.keepClear([-1, 0, 0]);
  c.input("in", buffer, { description: "Supply items that stack to 64." });
  c.contract({ startup: "Supply a full stack to cross the batch threshold.", full: "hold", endpoints: { in: { role: "buffer" } } });
  c.output("out", drain.down);
  c.passes("in", "out", hopperItemsPerHour(c.env), "estimate", "One hopper during discharge; the last incomplete batch stays in the buffer.");
});

/**
 * Item filter (the classic hopper sorter): takes one item type out of a
 * hopper line above it and lets everything else pass.
 *
 * The filter hopper holds 18 of the item plus one junk item in each other
 * slot, so only that item fits in. Its comparator reads signal 1; one more
 * item makes it 2. A subtract comparator against a reference (signal 1)
 * turns that into "extra item present", which switches off the torch that
 * locks the hopper below – it takes the extra item and locks again.
 *
 * Input: `in`, the top of the filter hopper (put it under a hopper line).
 * Output: `out`, below the lower hopper. The junk item must never be in the
 * stream (default: a stick – choose something you never farm).
 *
 * Measured (Fabric, 26.3): from a line carrying cobblestone and then coal it
 * took all 192 coal and not one cobblestone.
 */
export const ItemFilter = component(
  {
    name: "ItemFilter",
    description: "Takes one item type out of the hopper line above it. Input: in (from above). Output: out (below).",
    status: "game-tested",
    params: { item: "minecraft:coal", junk: "minecraft:stick" },
  },
  (c, { item, junk }) => {
    const solid = () => c.materialBlock(M.support);
    const filter = c.block(
      B.hopper()
        .outputTo("north")
        .withSlots([
          { slot: 0, id: item, count: 18 },
          ...[1, 2, 3, 4].map((slot) => ({ slot, id: junk, count: 1 })),
        ]),
    ).at([0, 0, 0]);
    c.note(`By hand: put 18 ${item.replace("minecraft:", "").replace(/_/g, " ")} into the first slot of this hopper and 1 ${junk.replace("minecraft:", "").replace(/_/g, " ")} into each of the other four. The filter passes only what is above the 18; the single items keep the other slots taken.`, [0, 0, 0]);
    c.label(filter, item);
    c.block(M.window).at([0, 0, -1]); // the filter hopper points into nothing
    const lower = c.block(B.hopper().outputTo("down")).at([0, -1, 0]);
    // Lock: a torch beside the lower hopper, on a block the extra-item signal powers
    c.block(B.of("minecraft:redstone_wall_torch", { facing: "west", lit: true })).at([1, -1, 0]);
    c.block(solid()).at([2, -1, 0]);
    // Extra item detection: filter − reference(1)
    c.block(B.comparator("subtract").signalTowards("south")).at([0, 0, 1]);
    c.block(solid()).at([0, -1, 1]);
    c.block(B.comparator("compare").signalTowards("east")).at([-1, 0, 1]);
    c.block(solid()).at([-1, -1, 1]);
    c.block(B.of("minecraft:dropper", { facing: "up", triggered: false }).containing([junk, itemsForSignal(1, 9)])).at([-2, 0, 1]);
    c.note(referenceSetup(junk, itemsForSignal(1, 9), "It is the reference (signal 1) that tells the filter hopper holding one item too many."), [-2, 0, 1]);
    c.label([-2, 0, 1]);
    c.block(B.repeater(1).signalTowards("south")).at([0, 0, 2]);
    c.block(solid()).at([0, -1, 2]);
    const path: Vec3[] = [
      [0, 0, 3],
      [1, 0, 3],
      [2, 0, 3],
      [2, 0, 2],
      [2, 0, 1],
      [2, 0, 0],
    ];
    for (const p of path) {
      c.block(wire()).at(p);
      if (!(p[0] === 2 && p[2] === 0)) c.block(solid()).at([p[0], -1, p[2]]);
    }
    c.input("in", filter, { item, description: `${item} from the hopper above` });
    c.contract({ startup: "Set the filter stock before admitting mixed input.", full: "overflow", mechanisms: ["filter"],
      endpoints: { in: { role: "buffer", item } } });
    c.output("out", lower.down, { item });
    // One extra item per unlock cycle (~12 game ticks)
    c.passes("in", "out", 72_000 / 12, "estimate", "one item per lock cycle, about 12 game ticks");
  },
);

/** Smelting time in game ticks per item. */
const SMELT_TICKS = { furnace: 200, blast_furnace: 100, smoker: 100 } as const;

/**
 * A row of furnaces fed by hopper lines: input from above (a line whose
 * hoppers each hand items down to one furnace), fuel from the side (same
 * idea), results collected by a hopper line below.
 *
 * Inputs: `in` (anywhere on the top line), `fuel` (anywhere on the fuel
 * line). Output: `out`, at the end of the bottom line.
 *
 * The lines hand items down with priority to the first furnace: each lower
 * hopper pulls whatever its upper one gets, so furnace k only gets items
 * once the ones before it are full (64 in the furnace + 320 in the hopper).
 * Steady state is count × the furnace speed; the warm-up is long.
 * Measured (Fabric, 26.3): 4 furnaces, 1,440 stone/h after the warm-up.
 */
export const SmelterArray = component(
  {
    name: "SmelterArray",
    description: "Row of furnaces with input, fuel and output hopper lines.",
    status: "game-tested",
    params: {
      count: 4,
      kind: "furnace" as keyof typeof SMELT_TICKS,
      input: "minecraft:cobblestone",
      output: "minecraft:stone",
      fuel: "minecraft:coal",
      itemsPerFuel: 8,
    },
  },
  (c, { count, kind, input, output, fuel, itemsPerFuel }) => {
    if (count < 1) throw new Error("SmelterArray: count must be >= 1.");
    const inLine: Vec3[] = [];
    const fuelLine: Vec3[] = [];
    for (let x = 0; x < count; x++) {
      c.block(B.of(`minecraft:${kind}`, { facing: "south", lit: false })).at([x, 0, 0]);
      // Input: line at y=2 (facing east), a hopper at y=1 pulling from it and pushing down
      c.block(B.hopper().outputTo(x === count - 1 ? "down" : "east")).at([x, 2, 0]);
      c.block(B.hopper().outputTo("down")).at([x, 1, 0]);
      inLine.push([x, 2, 0]);
      // Fuel: line at y=1 on the south side, a hopper at y=0 pushing north into the furnace's side
      c.block(B.hopper().outputTo(x === count - 1 ? "down" : "east")).at([x, 1, 1]);
      c.block(B.hopper().outputTo("north")).at([x, 0, 1]);
      fuelLine.push([x, 1, 1]);
      // Output: line at y=-1 under the furnaces
      c.block(B.hopper().outputTo("east")).at([x, -1, 0]);
    }
    const perFurnace = 72_000 / SMELT_TICKS[kind];
    c.input("in", inLine, { item: input });
    c.input("fuel", fuelLine, { item: fuel });
    c.output("out", [count, -1, 0], { item: output });
    c.contract({ startup: "Fill the fuel and input lines. Let their branches fill before measuring.", full: "hold",
      mechanisms: ["smelter"], endpoints: { in: { role: "buffer", item: input }, fuel: { role: "buffer", item: fuel } } });
    c.crafts([{ from: "in", item: input, perCraft: 1 }, { from: "fuel", item: fuel, perCraft: 1 / itemsPerFuel }],
      "out", { output, maxCraftsPerHour: Math.min(count * perFurnace, hopperItemsPerHour(c.env)) },
      "game-mechanic", `${count} × ${perFurnace}/h. One ${fuel} processes ${itemsPerFuel} items.`);
  },
);

/** A crafting recipe: rows of single-character keys, "." or " " for an empty (disabled) slot. */
export interface Recipe {
  readonly pattern: readonly [string, string, string];
  readonly key: Readonly<Record<string, string>>;
  readonly result: string;
  readonly count?: number;
}

/** Slot indices 0–8 (row-major) that hold nothing in the pattern – the crafter disables them. */
export function disabledSlots(r: Recipe): number[] {
  const out: number[] = [];
  r.pattern.forEach((row, y) => {
    for (let x = 0; x < 3; x++) if (!r.key[row[x] ?? " "]) out.push(y * 3 + x);
  });
  return out;
}

/**
 * Crafter that crafts one recipe – and only that one. A crafter crafts
 * whatever its grid matches at the moment it is powered: fired too early,
 * a chest recipe (eight planks) turns into buttons, pressure plates or
 * sticks. So it fires only when every slot is filled: its comparator reads
 * 9 only then, and a subtract comparator against 8 (a reference dropper)
 * gives the go. With one open slot, use the external fire signal instead.
 * At full hopper speed the comparator cannot reset between items.
 *
 * Slots without an ingredient are disabled, so the pattern's shape is fixed.
 * Ingredients come through one hopper, which puts each item into the
 * emptiest matching slot: that is exact for recipes with one ingredient
 * (any shape) and for shapeless ones. Shaped recipes with several
 * ingredients need their items in a fixed order and are refused for now.
 *
 * Input: `in` (top of the hopper above the crafter). Output: `out` (the
 * hopper the crafter ejects into, south).
 *
 * Measured (Fabric, 26.3): planks → 1,127 chests/h (one hopper: 9,000 planks/h
 * ÷ 8), and not a single button, pressure plate, stick or crafting table.
 */
export const Crafter = component(
  {
    name: "Crafter",
    description: "Crafts one recipe. A full grid triggers the craft. For a single slot, supply pulses at fire.",
    status: "game-tested",
    params: {
      recipe: { pattern: ["PPP", "P.P", "PPP"], key: { P: "minecraft:oak_planks" }, result: "minecraft:chest" } as Recipe,
      shapeless: false,
    },
  },
  (c, { recipe, shapeless }) => {
    const ingredients = new Set(Object.values(recipe.key));
    if (!shapeless && ingredients.size > 1) {
      throw new Error(`Crafter: shaped recipes with several ingredients (${[...ingredients].join(", ")}) need ordered input; not supported yet.`);
    }
    const disabled = disabledSlots(recipe);
    const perCraft = 9 - disabled.length;
    if (!perCraft) throw new Error("Crafter: enable at least one ingredient slot.");
    c.block(
      B.of("minecraft:crafter", { orientation: "south_up", triggered: false, crafting: false }).withData(
        disabled.length ? { disabled_slots: `[I;${disabled.join(",")}]` } : {},
      ),
    ).at([0, 0, 0]);
    if (disabled.length) c.note(crafterSetup([], disabled, "Only the open slots take the ingredient."), [0, 0, 0]);
    const feed = c.block(B.hopper().outputTo("down")).at([0, 1, 0]);
    const out = c.block(B.hopper().outputTo("down")).at([0, 0, 1]);
    if (perCraft === 1) {
      // The next item arrives before the full-grid detector resets.
      c.input("fire", [0, 0, 0], { kind: "signal", description: "One rising edge every 8 game ticks." });
    } else fullGridTrigger(c);
    const ingredient = [...ingredients][0]!;
    c.input("in", feed, { ...(ingredients.size === 1 ? { item: ingredient } : {}), description: "ingredients from above" });
    c.output("out", out.down, { item: recipe.result });
    c.contract({ startup: perCraft === 1 ? "Disable the unused slots and start the clock." : "Set the disabled slots and the reference before filling the hopper.",
      full: "spill", mechanisms: ["crafter"], endpoints: { in: { role: "buffer" } } });
    const crafts = Math.min(hopperItemsPerHour(c.env) / perCraft, perCraft === 1 ? 72_000 / 8 : Infinity);
    c.converts("in", "out", { input: ingredient, output: recipe.result, outputPerInput: (recipe.count ?? 1) / perCraft, maxPerHour: crafts * perCraft }, "estimate", `${perCraft} ingredients per craft`);
  },
);

/** Full-grid detection: crafter (9 when full) − reference (8). */
function fullGridTrigger(c: ComponentBuilder) {
  c.block(M.support).below(c.block(B.comparator("subtract").signalTowards("east")).at([1, 0, 0]));
  c.block(M.support).below(c.block(B.comparator("compare").signalTowards("north")).at([1, 0, 1]));
  c.block(B.of("minecraft:dropper", { facing: "up", triggered: false }).containing(["minecraft:cobblestone", itemsForSignal(8, 9)])).at([1, 0, 2]);
  c.note(referenceSetup("minecraft:cobblestone", itemsForSignal(8, 9), "It is the reference (signal 8) the crafter's comparator is measured against: the crafter fires only with every open slot filled."), [1, 0, 2]);
  c.label([1, 0, 2]);
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("east")).at([2, 0, 0]));
  for (const p of [[3, 0, 0], [3, 0, -1], [2, 0, -1]] as const) supportedDust(c, p);
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("west")).at([1, 0, -1]));
  c.block(M.support).at([0, 0, -1]);
}

type Face = "west" | "north" | "east" | "south";
const FACES: readonly Face[] = ["west", "north", "east", "south"];
const CLOCKWISE: Readonly<Record<string, string>> = { north: "east", east: "south", south: "west", west: "north" };

/** Turns a position or direction by `k` quarter turns clockwise (seen from above) around the y axis. */
function turn(v: Vec3, k: number): Vec3 {
  let [x, y, z] = v;
  for (let i = 0; i < k; i++) [x, z] = [-z, x];
  return [x, y, z];
}
function turnDir<D extends string>(d: D, k: number): D {
  let out: string = d;
  for (let i = 0; i < k; i++) out = CLOCKWISE[out] ?? out;
  return out as D;
}

/** What one face of a PatternCrafter takes. */
export interface CrafterFeed {
  readonly face: Face;
  readonly item: string;
  /** Items of this kind per craft, shared by all faces that feed it */
  readonly perCraft: number;
}

/**
 * Which item goes into which face of a PatternCrafter: every ingredient gets
 * a face, the rest go to the ingredients that would otherwise be slowest.
 */
export function patternCrafterFeeds(recipe: Recipe, faces = 4): CrafterFeed[] {
  const need = new Map<string, number>();
  for (const row of recipe.pattern) for (const ch of row) if (recipe.key[ch]) need.set(recipe.key[ch]!, (need.get(recipe.key[ch]!) ?? 0) + 1);
  const items = [...need.keys()];
  if (items.length === 0) throw new Error("PatternCrafter: the recipe has no ingredients.");
  if (faces < items.length) throw new Error(`PatternCrafter: ${items.length} ingredients need ${items.length} faces, ${faces} given.`);
  if (faces > 4) throw new Error("PatternCrafter: a crafter has four faces to feed.");
  const count = new Map(items.map((i) => [i, 1]));
  for (let f = items.length; f < faces; f++) {
    const slowest = items.reduce((a, b) => (need.get(b)! / count.get(b)! > need.get(a)! / count.get(a)! ? b : a));
    count.set(slowest, count.get(slowest)! + 1);
  }
  const feeds: CrafterFeed[] = [];
  let i = 0;
  for (const item of items) for (let n = 0; n < count.get(item)!; n++) feeds.push({ face: FACES[i++]!, item, perCraft: need.get(item)! / count.get(item)! });
  return feeds;
}

const pistonRecipe: Recipe = {
  pattern: ["PPP", "CIC", "CRC"],
  key: { R: "minecraft:redstone", C: "minecraft:cobblestone", I: "minecraft:iron_ingot", P: "minecraft:oak_planks" },
  result: "minecraft:piston",
};

function supportedDust(c: ComponentBuilder, p: Vec3) {
  c.block(wire()).at(p);
  c.block(M.support).at([p[0], p[1] - 1, p[2]]);
}

function placeSeededCrafter(c: ComponentBuilder, recipe: Recipe, x: number) {
  const disabled = disabledSlots(recipe);
  const seed = recipe.pattern.flatMap((row, y) => [0, 1, 2].flatMap((col) => {
    const id = recipe.key[row[col] ?? " "];
    return id ? [{ slot: y * 3 + col, id, count: 1 }] : [];
  }));
  const crafter = c.block(B.of("minecraft:crafter", { orientation: "down_north" })
    .withSlots(seed).withData(disabled.length ? { disabled_slots: `[I;${disabled.join(",")}]` } : {})).at([x, 0, 0]);
  c.note(crafterSetup(seed, disabled, "The seed keeps every slot for its own ingredient; without it the crafter can take an ingredient into the wrong slot."), [x, 0, 0]);
  const barrel = c.block(B.of("minecraft:barrel", { facing: "up" })).below(crafter);
  return c.block(B.hopper().outputTo("down")).below(barrel);
}

function patternPeriod(c: ComponentBuilder, recipe: Recipe, feeds: readonly CrafterFeed[]) {
  const ticksPerItem = 72_000 / hopperItemsPerHour(c.env);
  return torchClockPeriod(1.1 * Math.max(...feeds.map((f) => f.perCraft * ticksPerItem), (recipe.count ?? 1) * ticksPerItem, 12));
}

/** Read a hopper and pass signal 2 or higher. The block below the second
 * dust can drive a wall torch without adding another layer above the feed. */
function threshold(c: ComponentBuilder, hopper: Vec3, k: number, subtract = false) {
  const at = (n: number): Vec3 => {
    const [dx, , dz] = turn([0, 0, -n], k);
    return [hopper[0] + dx, hopper[1], hopper[2] + dz];
  };
  c.block(M.support).below(c.block(B.comparator(subtract ? "subtract" : "compare").signalTowards(turnDir("north", k))).at(at(1)));
  supportedDust(c, at(2));
  supportedDust(c, at(3));
}

/** Put both feeds and the delivery detector in the same three columns.
 * The alarm powers the clock's hold input, rather than gating its output. */
export const FoldedCrafter = component({ name: "FoldedCrafter", status: "game-tested", params: { recipe: {
  pattern: ["GGG", "GAG", "GGG"], key: { G: "minecraft:gold_ingot", A: "minecraft:apple" }, result: "minecraft:golden_apple",
} as Recipe } }, (c, { recipe }) => {
  const feeds = patternCrafterFeeds(recipe, 2);
  if (feeds[0]!.item === feeds[1]!.item) throw new Error("Use two distinct ingredients for a folded grid.");
  const period = patternPeriod(c, recipe, feeds);
  const out = placeSeededCrafter(c, recipe, 0);
  c.output("out0", out.down, { item: recipe.result });
  for (const [i, feed] of feeds.entries()) {
    const x = i ? 1 : -1;
    const hopper = c.block(B.hopper().outputTo(i ? "west" : "east")).at([x, 0, 0]);
    c.input(`feed${i}`, hopper, { item: feed.item });
    threshold(c, [x, 0, 0], 0);
    c.block(B.of("redstone_wall_torch", { facing: "north", lit: true })).at([x, -1, -4]);
  }
  const single = itemFacts(recipe.result).maxStackSize === 1;
  threshold(c, [0, -2, 0], 0, single);
  if (single) {
    c.block(M.support).below(c.block(B.comparator("compare").signalTowards("west")).at([1, -2, -1]));
    const ref = c.block(B.of("water_cauldron", { level: 3 })).at([2, -2, -1]);
    c.note("Fill this cauldron with one water bucket. Its signal ignores one item in transit. Leave it full.", ref);
  }
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("north")).at([0, -2, -4]));
  // The repeater strongly powers the center support under the alarm bus.
  for (const x of [-1, 0, 1]) supportedDust(c, [x, -1, -5]);
  for (const p of [[-2, 0, -5], [-2, 1, -6]] as const) supportedDust(c, p);
  c.block(M.support).below(c.block(B.repeater(1).signalTowards("east")).at([-1, 1, -6]));
  // Keep loop supports clear of the two alarm torches: a powered block
  // above a torch would feed its own detector and cause burnout.
  const clock = c.add(TorchClock, { period }).rotated(1).at([0, 1, -6]);
  c.block(M.support).at([0, 1, -3]);
  c.input("drive", [0, 1, -3], { kind: "signal", optional: true });
  c.connect(clock.port("out"), c.port("drive"));
  for (const z of [-2, -1]) c.block(M.support).below(c.block(B.repeater(1).signalTowards("south")).at([0, 1, z]));
  c.block(M.support).at([0, 1, 0]);
  c.crafts(feeds.map(({ item, perCraft }, i) => ({ from: `feed${i}`, item, perCraft })), "out0", {
    output: recipe.result, outputPerCraft: recipe.count ?? 1, maxCraftsPerHour: 72_000 / period,
  }, "game-mechanic", "One craft per clock period with both hoppers primed and room at delivery.");
  c.contract({ startup: "Seed the grid and fill both chests before releasing the lever.", full: "hold",
    mechanisms: ["crafter"], endpoints: { out0: { role: "probe", item: recipe.result } } });
  c.note(`Clock period ${period} game ticks. Low stock or a backed-up output stops the clock.`);
});

/** One seeded grid. Each used feed has a threshold detector folded under its two dust cells. */
const PatternCell = component({ name: "PatternCell", params: { recipe: pistonRecipe, faces: 4 } }, (c, { recipe, faces }) => {
  const feeds = patternCrafterFeeds(recipe, faces);
  const out = placeSeededCrafter(c, recipe, 0);
  const cover = c.block(M.support).at([0, 1, 0]);
  c.input("fire", cover, { kind: "signal", description: "One rising edge per craft." });
  c.output("out", out.down, { item: recipe.result });
  // Shortest arcs on the perimeter lead each lit torch to the gate at (-2,-2,-3).
  const perimeter = Array.from({ length: 24 }, (_, i) => turn([-3 + i % 6, -2, -3], Math.floor(i / 6)));
  const used = new Set<number>([1]);
  for (const feed of feeds) {
    const k = FACES.indexOf(feed.face);
    const at = (v: Vec3) => turn(v, k);
    const hopper = c.block(B.hopper().outputTo(turnDir("east", k))).at(at([-1, 0, 0]));
    const comparator = c.block(B.comparator("compare").signalTowards(turnDir("north", k))).at(at([-1, 0, -1]));
    c.block(M.support).below(comparator);
    supportedDust(c, at([-1, 0, -2]));
    supportedDust(c, at([-2, 0, -2]));
    c.block(B.of("minecraft:redstone_wall_torch", { facing: turnDir("west", k), lit: true })).at(at([-3, -1, -2]));
    const start = (23 + k * 6) % 24;
    const step = (1 - start + 24) % 24 <= 12 ? 1 : -1;
    for (let i = start; i !== 1; i = (i + step + 24) % 24) used.add(i);
    c.input(feed.face, hopper, { item: feed.item });
  }
  for (const i of used) supportedDust(c, perimeter[i]!);
  c.output("notReady", [-2, -2, -4], { kind: "signal", description: "High while any feeding hopper is below signal 2." });
  c.crafts(feeds.map((f) => ({ from: f.face, item: f.item, perCraft: f.perCraft })), "out", {
    output: recipe.result, outputPerCraft: recipe.count ?? 1, maxCraftsPerHour: 72_000 / patternPeriod(c, recipe, feeds),
  }, "game-mechanic", "One craft per clock period when every feed is ready.");
});

const PatternLock = component({ name: "PatternLock" }, (c) => {
  supportedDust(c, [0, 1, 0]);
  const lock = c.block(B.repeater(1).signalTowards("north")).at([0, 1, -1]);
  c.block(M.support).below(lock);
  c.input("in", [0, 0, 0], { kind: "signal" });
  c.output("out", lock, { kind: "signal" });
});

/**
 * Crafter for any recipe – shaped with several ingredients too – that can
 * never craft the wrong thing, fed from up to four sides.
 *
 * The trick is a seed: the grid starts with one item in every slot of the
 * pattern. A crafter puts an incoming item into the matching slot with the
 * fewest items, so as long as no slot runs empty the pattern stays exactly
 * as seeded, whatever order items arrive in. A slot can only run empty if
 * the crafter fires while it holds one item; so it fires only when every
 * feeding hopper holds at least 23 items. A hopper fed by a hopper line only
 * fills up while the crafter behind it is full, so then every slot is full,
 * and as long as the hoppers stay that full the clock never outruns them.
 *
 * Layout: the crafter faces down into a barrel with the output hopper below
 * (a hopper directly under a crafter pulls its grid empty). The feeding hoppers
 * sit west, north, east and south (`patternCrafterFeeds` tells which takes
 * what). A comparator reads each; two dust behind it are the threshold
 * (signal ≥ 2). A torch on the lower support inverts it to "not ready".
 * Dust from the used faces locks a repeater between a torch clock and the
 * dust on top of the crafter's top block. The clock's period follows from
 * the recipe: the slowest ingredient, at 8 game ticks per item and face.
 *
 * Switch: the lever on the clock's block, at (−4, 0, −6); saved off.
 *
 * Seed: the build places it. Built by hand: put one ingredient into each
 * pattern slot. Ingredients must stack (no buckets).
 *
 * Inputs: one per used face, named after it (into the hopper from outside).
 * Output: `out`, below the output hopper.
 *
 * Measured (Fabric, 26.3): pistons (4 ingredients, one face each) 2,000/h,
 * the clock's rate; chests from planks on four faces 3,600/h (the old
 * Crafter: 1,127/h). Nothing but the recipe's result. Out of cobblestone it
 * stopped with every slot still full and resumed at full rate once refilled.
 */
export const PatternCrafter = component(
  {
    name: "PatternCrafter",
    description: "Crafts any recipe (shaped, several ingredients) from up to four fed sides; seeded, never crafts anything else. Inputs: west, north, east, south. Output: out.",
    status: "game-tested",
    params: {
      recipe: pistonRecipe,
      /** Faces to feed (1–4); at least one per ingredient */
      faces: 4,
      /** Saved running; by default saved off – flip the clock's lever to start */
      on: false,
    },
  },
  (c, { recipe, faces, on }) => {
    c.contract({ startup: "Seed the grid. Fill every feed before starting.", full: "spill", mechanisms: ["crafter"],
      endpoints: { out: { role: "probe", item: recipe.result } } });
    const feeds = patternCrafterFeeds(recipe, faces);
    const cell = c.add(PatternCell, { recipe, faces }).at([0, 0, 0]);
    const approach = feeds.flatMap((feed) => {
      const k = FACES.indexOf(feed.face);
      c.expose(feed.face, cell.port(feed.face));
      return [turn([-2, 0, 0], k), turn([-2, 1, 0], k)];
    });
    const period = patternPeriod(c, recipe, feeds);
    const clock = c.add(TorchClock({ period, on })).at([-4, -1, -6]);
    const lock = c.add(PatternLock).at([-2, -2, -4]);
    c.connect(cell.port("notReady"), lock.port("in"));
    c.connect(lock.port("out"), clock.port("lock"));
    c.wire(clock.port("out"), cell.port("fire"), { avoid: approach });
    c.expose("out", cell.port("out"));
    c.note(`Clock period ${period} game ticks: ${Math.round(72_000 / period)} crafts/h once every feed is backed up.`);
    c.note("Starts only after the grid and the feeding hoppers fill up (about 63 items per slot plus 23 per hopper).");
  },
);

/**
 * A row of seeded crafters. For a one-ingredient recipe it takes two blocks per
 * crafter, sharing one clock, one gate and one switch – the compact,
 * stackable counterpart of PatternCrafter.
 *
 * Each crafter: a feeding hopper on top (`in0`, `in1`, … – feed it from
 * above, e.g. a chest or a hopper line), the crafter facing down into a
 * barrel, a hopper below it (`out0`, …). Behind the row a dust line on a
 * row of blocks fires every crafter at once. In front, per crafter, a
 * comparator reads the feeding hopper; two dust are the threshold (≥ 23
 * items, i.e. backed up), a torch turns it into "not ready", and a dust line
 * collecting the torches locks the clock's output. Same guarantee as
 * PatternCrafter: no crafter ever fires with a slot about to run empty.
 *
 * Switch: the lever on the clock's block (west end); saved off.
 * Rate: one hopper per crafter, so 9,000 ingredients/h each.
 *
 * Measured (Fabric, 26.3): 4 crafters, planks → 3,990 chests/h (model
 * 4,000), nothing but chests, nothing on the ground.
 * For two to four ingredients, each grid has one feed per ingredient and an eight-block pitch.
 * Ports: `in0_west`, `in0_north`, etc. in patternCrafterFeeds order; `out0`, `out1`, etc.
 * Any missing feed locks the clock for all grids. The lever is at (-4,-1,-7).
 * Fabric 26.3: two piston grids resumed at 3,986 pistons/h after the last ingredient was supplied.
 *
 * `outputLock`: a crafter throws out what the container in front cannot take. With nothing taking
 * the results away, a nugget crafter (1 ingot → 9) filled its barrel and output hopper and then put
 * 571 nuggets on the ground (`crafter-output-full`, Horizon). With the lock, a comparator under each
 * output hopper reads it; two dust are the threshold (≥ 23 items: whatever is below has stopped taking)
 * and a repeater feeds an alarm line below the row that also holds the clock. The barrel above the
 * hopper takes the last craft. The cells beside and south of each output hopper are then taken, so the
 * output goes down (a hopper or a chest right under `out`).
 */
export const CrafterRow = component(
  {
    name: "CrafterRow",
    description: "Seeded crafters with a shared clock and gate. One to four ingredients, one hopper per ingredient per grid.",
    status: "game-tested",
    params: {
      recipe: { pattern: ["PPP", "P.P", "PPP"], key: { P: "minecraft:oak_planks" }, result: "minecraft:chest" } as Recipe,
      crafters: 4,
      on: false,
      /** Stop the clock while any output hopper is backed up (see above) */
      outputLock: false,
    },
  },
  (c, { recipe, crafters, on, outputLock }) => {
    if (!Number.isSafeInteger(crafters) || crafters < 1) throw new Error("CrafterRow: use a positive integer for crafters.");
    c.contract({ startup: "Seed each grid before releasing the common clock.", full: outputLock ? "hold" : "spill",
      mechanisms: ["crafter"], endpoints: Object.fromEntries(Array.from({ length: crafters }, (_, i) =>
        [`out${i}`, { role: "probe" as const, item: recipe.result }])) });
    const ingredients = new Set(recipe.pattern.join("").split("").map((ch) => recipe.key[ch]).filter(Boolean));
    if (ingredients.size > 1) {
      multiIngredientRow(c, recipe, crafters, ingredients.size, on);
      if (outputLock) {
        // Alarm line south of the cells, west past the drive, north and into the drive's lock line at (-2,-2,-5)
        const last = 8 * (crafters - 1);
        outputAlarms(c, Array.from({ length: crafters }, (_, i) => 8 * i), -5);
        for (let z = 4; z >= -5; z--) {
          if (z === 0) {
            c.block(B.repeater(1).signalTowards("north")).at([-5, -2, z]);
            c.block(M.support).at([-5, -3, z]);
          } else supportedDust(c, [-5, -2, z]);
        }
        supportedDust(c, [-4, -2, -5]);
        c.block(B.repeater(1).signalTowards("east")).at([-3, -2, -5]);
        c.block(M.support).at([-3, -3, -5]);
        c.accept("possible-crosstalk", [-3, -2, -5], "the repeater feeds the output alarm into the drive's lock line, as intended");
        c.note(`Output lock: a backed-up output hopper (≥ 23 items) holds the row; it resumes once the output is taken away (alarm line from x = ${last} at z = 5, y = -2).`);
      }
      return;
    }
    const feeds = patternCrafterFeeds(recipe, 1);
    const item = feeds[0]!.item;
    const n = feeds[0]!.perCraft;
    const solid = () => c.materialBlock(M.support);
    const dust = (p: Vec3) => {
      c.block(wire()).at(p);
      c.block(solid()).at([p[0], p[1] - 1, p[2]]);
    };
    const last = 2 * (crafters - 1);
    for (let i = 0; i < crafters; i++) {
      const x = 2 * i;
      const out = placeSeededCrafter(c, recipe, x);
      const feed = c.block(B.hopper().outputTo("down")).at([x, 1, 0]);
      // Readiness: comparator → threshold (2 dust) → block → torch (on = not ready)
      c.block(B.comparator("compare").signalTowards("south")).at([x, 1, 1]);
      c.block(solid()).at([x, 0, 1]);
      dust([x, 1, 2]);
      dust([x, 1, 3]);
      c.block(solid()).at([x, 1, 4]);
      c.block(B.of("minecraft:redstone_wall_torch", { facing: "south", lit: true })).at([x, 1, 5]);
      c.input(`in${i}`, feed, { item, description: `${item} from above` });
      c.output(`out${i}`, out.down, { item: recipe.result });
    }
    // Fire line behind the crafters: dust on blocks that touch the crafters
    for (let x = -1; x <= last; x++) dust([x, 1, -1]);
    // "Not ready" line in front, flowing west to the gate; a repeater every 8 blocks (between torches)
    for (let x = last; x >= -2; x--) {
      if (x >= 0 && x % 8 === 7) {
        c.block(B.repeater(1).signalTowards("west")).at([x, 1, 6]);
        c.block(solid()).at([x, 0, 6]);
      } else dust([x, 1, 6]);
    }
    for (let z = 5; z >= 1; z--) dust([-2, 1, z]);
    // Clock at the west end; its output repeater (−2,1,−1) is locked from the south by the "not ready" line
    const need = Math.max(n * 8, (recipe.count ?? 1) * 8, 12) * 1.1;
    c.add(TorchClock({ period: need, on })).at([-4, 1, -1]);
    c.block(B.repeater(1).signalTowards("north")).at([-2, 1, 0]);
    c.block(solid()).at([-2, 0, 0]);
    if (outputLock) {
      // Alarm line south of the row at y = -2, west to x = -3, then up a dust stair into the "not ready" line
      outputAlarms(c, Array.from({ length: crafters }, (_, i) => 2 * i), -3);
      supportedDust(c, [-3, -1, 4]);
      supportedDust(c, [-3, 0, 3]);
      supportedDust(c, [-3, 1, 2]);
      c.note("Output lock: a backed-up output hopper (≥ 23 items) holds the row; it resumes once the output is taken away.");
    }
    const period = torchClockPeriod(need);
    const perCrafter = 72_000 / period;
    c.crafts(
      Array.from({ length: crafters }, (_, i) => ({ from: `in${i}`, item, perCraft: n / crafters })),
      "out0",
      { output: recipe.result, outputPerCraft: recipe.count ?? 1, maxCraftsPerHour: perCrafter * crafters },
      "game-mechanic",
      `${crafters} crafters, clock period ${period} game ticks (all output counted at out0 in the flow model)`,
    );
    c.note(`${crafters} × ${Math.round(perCrafter)} crafts/h once every feeding hopper is backed up; switch: lever at (−4, 2, −1), saved ${on ? "on" : "off"}.`);
  },
);

/**
 * Per crafter at x (its output hopper at (x,-2,0)): a comparator south of the hopper, two dust (threshold:
 * signal ≥ 2, ≥ 23 items in five slots), a repeater into an alarm line at z = 5, y = -2 that runs west to
 * `toX`, with a repeater every eight cells (at x ≡ 3 mod 8, between the crafters of both row kinds).
 */
function outputAlarms(c: ComponentBuilder, xs: readonly number[], toX: number) {
  for (const x of xs) {
    threshold(c, [x, -2, 0], 2);
    c.accept("possible-crosstalk", [x, -2, 1], "the comparator reads the output hopper behind it; it powers nothing but the threshold dust");
    c.block(B.repeater(1).signalTowards("south")).at([x, -2, 4]);
    c.block(M.support).at([x, -3, 4]);
  }
  for (let x = Math.max(...xs); x >= toX; x--) {
    if (x > toX && (x % 8 === 3 || x % 8 === -5)) {
      c.block(B.repeater(1).signalTowards("west")).at([x, -2, 5]);
      c.block(M.support).at([x, -3, 5]);
    } else supportedDust(c, [x, -2, 5]);
  }
}

/** Spread the clock above the feed chests. Combine all feed alarms below the row. */
function multiIngredientRow(c: ComponentBuilder, recipe: Recipe, count: number, faces: number, on: boolean) {
  const feeds = patternCrafterFeeds(recipe, faces);
  const period = patternPeriod(c, recipe, feeds);
  const drive = c.add(RowDrive, { count, on, period }).at([0, 0, 0]);
  for (let i = 0; i < count; i++) {
    const cell = c.add(PatternCell, { recipe, faces }).at([8 * i, 0, 0]);
    for (const feed of feeds) c.expose(`in${i}_${feed.face}`, cell.port(feed.face));
    c.expose(`out${i}`, cell.port("out"));
    c.connect(drive.port("fire"), cell.port("fire"));
    c.connect(cell.port("notReady"), drive.port("lock"));
  }
  c.note(`One clock, period ${period} game ticks. Flip the lever at (-4,-1,-7) to start. Any missing ingredient holds the row.`);
}

const RowDrive = component({ name: "RowDrive", params: { count: 2, on: false, period: 36 } }, (c, { count, on, period }) => {
  const clock = c.add(TorchClock, { period, on }).at([-4, -2, -7]);
  c.input("clock", [-1, -2, -7], { kind: "signal", optional: true });
  c.connect(clock.port("out"), c.port("clock"));
  const diode = (p: Vec3, towards: "north" | "west" | "east") => {
    const repeater = c.block(B.repeater(1).signalTowards(towards)).at(p);
    c.block(M.support).below(repeater);
  };
  diode([-2, -2, -6], "north");
  const last = 8 * (count - 1);
  for (let i = 0; i < count; i++) {
    const x = 8 * i;
    diode([x - 2, -2, -4], "north");
    c.block(wire()).at([x, 2, 0]); // on the cover above the crafter
  }
  for (let x = -2; x <= last - 2; x++) {
    if (x % 8 === 2) diode([x, -2, -5], "west");
    else supportedDust(c, [x, -2, -5]);
  }
  for (let i = 0; i <= 5; i++) supportedDust(c, [-1, -2 + i, -7 + i]);
  for (let z = -1; z <= 0; z++) supportedDust(c, [-1, 3, z]);
  for (let x = -1; x <= last; x++) {
    if (x % 8 === 3) diode([x, 3, 1], "east");
    else supportedDust(c, [x, 3, 1]);
  }
  c.input("lock", Array.from({ length: count }, (_, i): Vec3 => [8 * i - 2, -2, -4]), { kind: "signal", description: "High if any feed needs items." });
  c.output("fire", Array.from({ length: count }, (_, i): Vec3 => [8 * i, 1, 0]), { kind: "signal", description: `One rising edge per ${period} game ticks when all feeds are ready.` });
});
