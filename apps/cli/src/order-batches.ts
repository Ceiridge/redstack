import { type Conversion, type ItemMarket, type Process, type Quote, type Workshop, mainOutput, processingCycle, valueItems } from "@redstack/economy";
import type { GameData } from "@redstack/recipes";
import { itemFacts } from "@redstack/mechanics";
import { jobTarget } from "./craft-target.js";

type Level = { price: number; count: number };
type Window = { hours: number; uptime: number; capital?: number; stacks?: number };
type Step = { product: string; yield: number; process: Process };

export const stacksPerItem = (item: string) => 1 / itemFacts(item.split("{")[0]!).maxStackSize;

/** Reprice the actual batch. Never multiply a small top order by all the
 * demand on the screen. The shop alone can take unlisted surplus. */
export function fillBook(levels: readonly Level[], made: number, shop: number) {
  const fills: Level[] = [];
  let left = made;
  for (const { price, count } of levels) {
    if (!left || price <= shop) break;
    const n = Math.min(left, count);
    fills.push({ price, count: n });
    left -= n;
  }
  const sold = shop ? made : made - left;
  const revenue = fills.reduce((total, f) => total + f.price * f.count, left * shop);
  return { sold, fills, shopItems: shop ? left : 0, revenue };
}

/** One dedicated lane per step. Finish each intermediate before starting
 * the next one. Charge whole crafts, including all unused pieces. */
function batch(steps: Step[], runs: number, market: ReadonlyMap<string, ItemMarket>, window: Window) {
  const last = steps.at(-1)!;
  const made = last.yield * runs;
  const need = new Map([[last.product, made]]);
  const jobs = [];
  let seconds = 0;
  for (let k = steps.length - 1; k >= 0; k--) {
    const step = steps[k]!;
    const count = Math.ceil(need.get(step.product)! / step.yield);
    need.delete(step.product);
    const p = step.process;
    seconds += count * p.recipe!.seconds;
    if (seconds > window.hours * window.uptime * 3600 + 1e-8) return;
    jobs.push({ id: p.recipe!.id, runs: count });
    for (const [i, n] of Object.entries(p.inputsPerHour)) need.set(i, (need.get(i) ?? 0) + n * count);
  }
  let cost = 0;
  const inputs = [];
  for (const [item, count] of need) {
    const m = market.get(item);
    if (m?.buy === undefined || count > (m.buyPerHour ?? Infinity) * window.hours + 1e-8) return;
    cost += count * m.buy;
    inputs.push({ item, count, price: m.buy, unmeasured: m.buyPerHour === undefined, requiredPerHour: count / window.hours });
  }
  if (cost > (window.capital ?? Infinity)) return;
  const stacks = inputs.reduce((n, i) => n + i.count * stacksPerItem(i.item), made * stacksPerItem(last.product));
  if (stacks > (window.stacks ?? Infinity) * window.hours) return;
  return { jobs: jobs.reverse(), inputs, made, seconds, cost, stacks };
}

function bestBatch(steps: Step[], levels: readonly Level[], shop: number, market: ReadonlyMap<string, ItemMarket>, window: Window) {
  const last = steps.at(-1)!;
  const sizes = new Set<number>();
  let depth = 0;
  for (const l of levels) {
    if (l.price <= shop) break;
    depth += l.count;
    sizes.add(Math.ceil(depth / last.yield));
  }
  let low = 0, high = Math.ceil(depth / last.yield);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (batch(steps, mid, market, window)) low = mid;
    else high = mid - 1;
  }
  if (!low) return;
  // Exhaust small lots. For large ones sample the boundaries where another
  // order fills, plus nearby sizes to avoid an extra intermediate craft.
  sizes.add(low);
  const trials = new Set<number>();
  for (const s of sizes) for (let n = Math.min(s, low); n > 0 && n > s - 16; n--) trials.add(n);
  for (let n = 1; n <= Math.min(low, 128); n++) trials.add(n);
  const evaluate = (n: number) => {
    const b = batch(steps, n, market, window)!;
    const sales = fillBook(levels, b.made, shop);
    return { product: last.product, ...b, ...sales, profit: sales.revenue - b.cost, breakEvenAverage: b.cost / sales.sold,
      orderPremium: sales.revenue - b.made * shop, exhaustiveSizes: trials.size === low };
  };
  return [...trials].map(evaluate).filter(b => b.profit > 1e-6 && b.orderPremium > 0)
    .sort((a, b) => b.profit - a.profit || a.cost - b.cost)[0];
}

type Batch = NonNullable<ReturnType<typeof bestBatch>>;

/** Scan every deterministic, single-output automatic crafting recipe as
 * the final step, both buying its ingredients and making cheap intermediates.
 * A second pass may use unmeasured bids. Those never enter the first list. */
export function scanBatches(game: GameData, workshop: Workshop, window: Window, book: ReadonlyMap<string, readonly Level[]>,
  quotes: ReadonlyMap<string, Quote>, bids: ReadonlyMap<string, ItemMarket>, calibrate: (p: Process) => Process) {
  const recipes = game.conversions.filter(c => c.kind === "crafting" && c.automatic && !c.mixed &&
    Object.keys(c.outputs).length === 1 && Number.isSafeInteger(mainOutput(c)[1]) && c.inputs.every(i => Number.isSafeInteger(i.count)));
  const byId = new Map(recipes.map(c => [c.id, c]));
  const lists = [new Map<string, Batch>(), new Map<string, Batch>()] as const;
  const lanes = workshop.stations.crafting ?? 0;
  for (const speculative of [false, true]) {
    const market = new Map<string, ItemMarket>();
    for (const [i, q] of quotes) {
      const buy = q.buyPrice ?? (speculative ? bids.get(i)?.buy : undefined);
      if (buy !== undefined) market.set(i, { buy, buyPerHour: q.maxBuyPerHour });
    }
    const valuation = valueItems(recipes, [], market, { mode: "bulk" });
    if (!valuation.converged) throw new Error("Craft costs did not converge. Check circular recipes.");
    for (const recipe of recipes) {
      const [product] = mainOutput(recipe);
      const levels = book.get(product);
      const q = quotes.get(product);
      const shop = q?.bulkPrice ?? (q?.channel === "shop" ? q.sellPrice : undefined) ?? 0;
      if (!lanes || !levels?.length || levels[0]!.price <= shop) continue;
      for (const make of [false, true]) {
        const cost = (i: string) => (make ? valuation.items.get(i)?.cost : market.get(i)?.buy) ?? Infinity;
        const steps = new Map<string, Step>();
        const visiting = new Set<string>();
        const visit = (c: Conversion): boolean => {
          const [item, count] = mainOutput(c);
          if (steps.has(item)) return true;
          if (visiting.has(item)) return false;
          visiting.add(item);
          const inputs: Record<string, number> = {};
          for (const slot of c.inputs) {
            const i = slot.options.reduce((a, b) => cost(a) <= cost(b) ? a : b);
            if (!Number.isFinite(cost(i)) || visiting.has(i)) return false;
            inputs[i] = (inputs[i] ?? 0) + slot.count;
            const route = valuation.items.get(i)?.costRoute;
            if (make && route?.kind === "convert" && !visit(byId.get(route.conversion)!)) return false;
          }
          visiting.delete(item);
          const process = calibrate({ id: c.id, name: c.id, site: { needsPlayerNearby: false }, inputsPerHour: inputs,
            outputsPerHour: c.outputs, recipe: { id: c.id, station: c.kind, ...processingCycle(c, workshop, inputs, c.outputs, 0) } });
          steps.set(item, { product: item, yield: count, process });
          return steps.size <= lanes;
        };
        if (!visit(recipe) || make && steps.size === 1 && recipe.inputs.every(s => s.options.length === 1)) continue;
        const candidate = bestBatch([...steps.values()], levels, shop, market, window);
        if (!candidate || candidate.inputs.some(i => i.unmeasured) !== speculative) continue;
        const list = lists[speculative ? 1 : 0];
        if (candidate.profit <= (list.get(product)?.profit ?? 0)) continue;
        const targets = [...steps.values()].map(s => jobTarget(game, s.process));
        list.set(product, { ...candidate, jobs: candidate.jobs.map((j, k) => ({ ...j, craft: targets[k] })) });
      }
    }
  }
  const rank = (m: Map<string, Batch>) => [...m.values()].sort((a, b) => b.profit - a.profit);
  return { recipes: recipes.length, batches: rank(lists[0]), leads: rank(lists[1]) };
}
