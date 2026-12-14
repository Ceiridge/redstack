import { type Assembly, B, M, type Vec3, add, assembly, hopperItemsPerHour, interfaces, operatorArea } from "@redstack/core";
import { itemFacts } from "@redstack/mechanics";
import { DoubleChest, HopperLine, SupplyChest } from "./logistics.js";
import { CrafterRow, FoldedCrafter, type Recipe, patternCrafterFeeds } from "./processing.js";

function lineFeeds(recipe: Recipe) {
  const items = new Set<string>();
  if (recipe.pattern.length !== 3 || recipe.pattern.some(row => row.length > 3) || recipe.key["."] || recipe.key[" "]) {
    throw new Error("Use a 3×3 recipe with dots or spaces for empty slots.");
  }
  for (const symbol of recipe.pattern.join("")) {
    if (symbol === "." || symbol === " ") continue;
    const item = recipe.key[symbol];
    if (!item) throw new Error(`Define the ingredient for "${symbol}" in the recipe key.`);
    items.add(item);
  }
  if (!items.size || items.size > 4) throw new Error("Choose one to four distinct ingredients for a seeded row.");
  for (const item of items) {
    const facts = itemFacts(item);
    if (facts.id !== item || facts.maxStackSize !== 64) throw new Error(`Use a namespaced ingredient that stacks to 64 instead of ${item}.`);
  }
  return patternCrafterFeeds(recipe, items.size);
}

/** The upper aisle serves the switch and inputs. The ladder leads under the output chests. */
function serviceAisles(f: Assembly, centers: number[], faces: number) {
  const last = centers.at(-1)!;
  const area = operatorArea(f);
  const compact = faces === 1;
  const upper: Vec3 = compact ? [-2, 1, -2] : [-4, 0, -5];
  const [west, height] = upper;
  if (compact) {
    f.line(M.floor, [west, 0, -2], "east", last - west + 1);
    f.line(M.floor, [west, -6, -2], "south", 2);
  } else {
    const east = last + (faces >= 3 ? 4 : 0);
    // The drive's dust stair already supplies one floor block in the north aisle.
    area.floor([west, -1, -5], [east, -5]);
    for (let x = west; x <= east; x += 8) {
      f.line(M.floor, [x, -1, -4], "south", x > west && faces === 4 ? 9 : 5);
    }
    if (faces === 4) for (const x of centers) f.line(M.floor, [x, -1, 4], "east", 4);
  }
  f.line(M.floor, [west, -6, 0], "east", last - west + 2);
  f.group("upperEntry", upper);
  f.group("lowerEntry", [west, -5, compact ? -2 : 0]);
  for (const p of f.cells(b => b.role === "floor")) {
    f.keepClear(add(p, [0, 1, 0]), add(p, [0, 2, 0]));
  }
  const z = compact ? -3 : 1;
  f.line(M.frame, [west, -5, compact ? -4 : 2], "up", height + 5);
  f.line(B.of("ladder", { facing: compact ? "south" : "north" }), [west, -5, z], "up", height + 5);
  f.block(M.floor).at([west, -6, z]);
  f.keepClear([west, height, z], [west, height + 1, z]);
  return interfaces(area.core).flatMap(part => part.endpoints);
}

function serviceSteps(f: Assembly) {
  const upper: Vec3 = [-2, 1, -3], lower: Vec3 = [0, -2, 2];
  f.line(M.floor, add(upper, [0, -1, 0]), "south", 5);
  for (let i = 0; i < 3; i++) f.block(M.floor).at([-2 + i, -1 - i, 2]);
  for (const p of f.cells(b => b.role === "floor")) {
    f.keepClear(add(p, [0, 1, 0]), add(p, [0, 2, 0]));
    if (p[1] < 0) f.keepClear(add(p, [0, 3, 0]));
  }
  f.group("upperEntry", upper);
  f.group("lowerEntry", lower);
  f.group("supplyEntry", lower);
  return interfaces(operatorArea(f).core).flatMap(part => part.endpoints);
}

/** Supply an exact, single-result recipe without remainders. Each lane has its own stock and delivery. */
export function multiCraftLine(name: string, recipe: Recipe, options: { lanes?: number; folded?: boolean } = {}): Assembly {
  const lanes = options.lanes ?? 1;
  if (!Number.isSafeInteger(lanes) || lanes < 1 || lanes > 4) throw new Error("Choose 1–4 lanes for one shared clock.");
  const feeds = lineFeeds(recipe);
  const folded = options.folded ?? false;
  if (folded && (lanes !== 1 || feeds.length !== 2)) throw new Error("Fold one lane with two ingredients.");
  const { maxStackSize: stackSize, id } = itemFacts(recipe.result);
  const count = recipe.count ?? 1;
  if (id !== recipe.result || !(folded || [16, 64].includes(stackSize)) || !Number.isSafeInteger(count) || count < 1 || count > stackSize) {
    throw new Error("Choose a namespaced result. One craft must fit in one stack. Use a folded two-input line for nonstackable results.");
  }
  return assembly(name, f => {
    const row = (folded ? f.add(FoldedCrafter, { recipe }) :
      f.add(CrafterRow, { recipe, crafters: lanes, outputLock: true })).at([0, 0, 0]);
    const compact = feeds.length === 1;
    if (!compact && lanes > 1) f.accept("dust-cut", [-1, -2, -5],
      "The solid stair support isolates the east-west hold line below it from the north-south clock above. These wires must not join.");
    const outputs = Array.from({ length: lanes }, (_, i) => row.template.portView.get(`out${i}`)!.cells[0]!);
    // The compact row reports the whole bank at out0. All grids fire together into separate chests.
    const split = compact && lanes > 1;
    if (split) {
      f.input("bank", outputs, { item: recipe.result });
      f.splitFlow("bank", outputs.map((_, i) => `delivery${i}`), hopperItemsPerHour(f.env));
    }
    for (const [i, out] of outputs.entries()) {
      for (const [j, { face, item, perCraft }] of feeds.entries()) {
        const supply = f.add(SupplyChest, { item, perHour: hopperItemsPerHour(f.env), double: true });
        if (folded) supply.rotated(1).attach("out", row.port(`feed${j}`));
        else if (compact) supply.rotated(3).attach("out", row.port(`in${i}`));
        else {
          // A chest on the monitored hopper would sit under the drive. Extend the feed radially.
          const inward = { south: 0, west: 1, north: 2, east: 3 }[face];
          const inlet = f.add(HopperLine, { length: 1 }).rotated(inward).attach("out", row.port(`in${i}_${face}`));
          supply.rotated(inward + 1).attach("out", inlet.port("in"));
        }
        const side = folded ? (j ? "east" : "west") : compact ? "upper" : face;
        if (i === 0) f.note(`Each ${side} chest takes ${item}. Allow ${63 * perCraft + 23} items per lane to prime the grid and detector.`);
      }
      const source = row.port(`out${i}`);
      if (split) {
        f.connect(source, f.port("bank"));
        f.output(`delivery${i}`, out, { item: recipe.result });
      }
      f.add(DoubleChest, { item: recipe.result, stackSize }).rotated(folded ? 1 : 0).attach("in", split ? f.port(`delivery${i}`) : source);
    }
    const endpoints = folded ? serviceSteps(f) : serviceAisles(f, outputs.map(p => p[0]), feeds.length);
    const setup = `Keep the lever powered. Seed every grid before closing it in.${stackSize === 1 ? " Fill the reference cauldron." : ""} Fill the upper chests.`;
    const startup = `${setup} Release the lever to start.`;
    f.contract({ startup, full: "hold", endpoints: {} });
    f.operate("Load each lane", setup,
      endpoints.flatMap(({ spec, cells }) => spec.role === "supply" ? [{
        at: cells[1]!, label: spec.item, note: `Fill with ${spec.item} only. The feed hoppers also load while stopped.`,
      }] : []));
    f.operate("Start or stop", "Release the lever to craft. Power it to stop.",
      endpoints.flatMap(({ spec, cells }) => spec.role === "control" ? [{
        at: cells[0]!, label: "Row lever", note: "One missing ingredient holds the whole row. Refill to resume.",
      }] : []));
    f.operate("Collect", folded ? "Use the west steps. Refill both inputs and collect below from the bottom step." : "Use the west ladder to empty the lower chests.",
      endpoints.flatMap(({ spec, cells }) => spec.role === "delivery" ? [{
        at: cells[1]!, label: spec.item, note: "One full output holds every lane. Empty the chest to resume.",
      }] : []));
  });
}
