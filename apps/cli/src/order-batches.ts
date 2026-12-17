import { type Conversion, type ItemMarket, type Process, type Quote, type Workshop, mainOutput, processingCycle, valueItems } from "@redstack/economy";
import type { GameData } from "@redstack/recipes";
import { itemFacts } from "@redstack/mechanics";
import { jobTarget } from "./craft-target.js";

type Level = { price: number; count: number };
type Window = { hours: number; uptime: number; capital?: number; stacks?: number };
type Step = { product: string; yield: number; process: Process };
type Inspect = (target: string) => { blocks: number; box: readonly [number, number, number]; unattendedHours: number };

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

/** Alternative uses of one operator. Reprice the expected output against
 * actual orders. The stocked comparison ignores only the input flow limit. */
export function playerLots(game: GameData, window: Window, quotes: ReadonlyMap<string, Quote>,
  book: ReadonlyMap<string, readonly Level[]> = new Map()) {
  const packs = game.conversions.filter(c => c.kind === "crafting" && c.automatic && !c.mixed &&
    c.inputs.length === 1 && c.inputs[0]!.count === 9 && Object.keys(c.outputs).length === 1 && mainOutput(c)[1] === 1);
  const rows = [];
  for (const c of game.conversions) {
    if (!c.player || c.inputs.length !== 1 || c.inputs[0]!.count !== 1 || Object.keys(c.outputs).length !== 1) continue;
    const [drop, mean] = mainOutput(c);
    const forms = [{ product: drop, units: 1 }, ...packs.filter(p => p.inputs[0]!.options.includes(drop))
      .map(p => ({ product: mainOutput(p)[0], units: 9 }))];
    for (const input of c.inputs[0]!.options) {
      const supply = quotes.get(input);
      if (supply?.buyPrice === undefined) continue;
      const price = supply.buyPrice;
      const ticks = c.player.ticks;
      for (const { product, units } of forms) {
        const q = quotes.get(product);
        const shop = q?.bulkPrice ?? (q?.channel === "shop" ? q.sellPrice : undefined) ?? 0;
        const levels = book.get(product) ?? [];
        const yieldPerRun = mean / units;
        if (Math.max(shop, levels[0]?.price ?? 0) * yieldPerRun <= price) continue;
        const stacks = stacksPerItem(input) + yieldPerRun * stacksPerItem(product);
        const capacity = Math.floor(Math.min(72000 * window.hours * window.uptime / ticks,
          price ? (window.capital ?? Infinity) / price : Infinity, (window.stacks ?? Infinity) * window.hours / stacks));
        const evaluate = (limit: number) => {
          // The marginal price falls at each tier. Keep whole input and sale counts.
          const candidates = new Set([limit]);
          let depth = 0;
          for (const l of levels) {
            if (l.price <= shop || depth >= limit * yieldPerRun) break;
            depth += l.count;
            candidates.add(Math.ceil(depth / yieldPerRun));
          }
          const sizes = new Set<number>();
          for (const n of candidates) for (let k = Math.min(n, limit); k > 0 && k > n - 10; k--) sizes.add(k);
          return [...sizes].map(runs => {
            const made = Math.floor(runs * yieldPerRun + 1e-8);
            const sales = fillBook(levels, made, shop);
            return { runs, seconds: runs * ticks / 20, cost: price * runs, made, ...sales,
              profit: sales.revenue - price * runs, shopOnly: made * shop - price * runs };
          }).filter(b => b.profit > 0).sort((a, b) => b.profit - a.profit)[0];
        };
        const stocked = evaluate(capacity);
        if (!stocked) continue;
        const flow = supply.maxBuyPerHour;
        const available = flow === undefined ? undefined : evaluate(Math.min(capacity, Math.floor(flow * window.hours)));
        rows.push({ id: c.id, input, price, product, units, yieldPerRun, player: c.player,
          supplyPerHour: flow, stocked, available, note: c.note });
      }
    }
  }
  return rows.sort((a, b) => b.stocked.profit - a.stocked.profit);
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
    jobs.push({ id: p.recipe!.id, runs: count, seconds: count * p.recipe!.seconds });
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
  const best = [...trials].map(evaluate).filter(b => b.profit > 1e-6 && b.orderPremium > 0)
    .sort((a, b) => b.profit - a.profit || a.cost - b.cost)[0];
  if (best) return { ...best, withoutTopTier: fillBook(levels.slice(1), best.made, shop).revenue - best.cost };
}

function describeBatch(batch: NonNullable<ReturnType<typeof bestBatch>>, targets: (string | undefined)[], hours: number, inspect?: Inspect) {
  const jobs = batch.jobs.map((j, k) => {
    const craft = targets[k];
    if (!craft || !inspect) return { ...j, craft };
    const { blocks, box, unattendedHours } = inspect(craft);
    const serviceStops = Math.max(0, Math.ceil(j.seconds / (3600 * unattendedHours) - 1e-9) - 1);
    return { ...j, craft, blocks, box, unattendedHours, serviceStops };
  });
  const volume = jobs.every(j => "box" in j) ? jobs.reduce((n, { box: [x, y, z] }) => n + x * y * z, 0) : undefined;
  return { ...batch, jobs, volume, windowProfitPerHourPerVolume: volume ? batch.profit / hours / volume : undefined };
}
type Batch = ReturnType<typeof describeBatch>;

/** Pool interchangeable inputs against the SAME remaining orders. For
 * one-for-one swaps with equal stack sizes the cheapest units go first.
 * Report required actions, never assume the player can sustain that rate. */
export function manualLots(game: GameData, window: Window, book: ReadonlyMap<string, readonly Level[]>,
  quotes: ReadonlyMap<string, Quote>) {
  return game.conversions.flatMap(c => {
    if (c.automatic || c.basis !== "game-mechanic" || c.mixed || c.inputs.length !== 1 ||
        c.inputs[0]!.count !== 1 || Object.keys(c.outputs).length !== 1) return [];
    const [product, n] = mainOutput(c);
    const levels = book.get(product);
    if (n !== 1 || !levels?.length) return [];
    const q = quotes.get(product);
    const shop = q?.bulkPrice ?? (q?.channel === "shop" ? q.sellPrice : undefined) ?? 0;
    const offers = [...new Set(c.inputs[0]!.options)].flatMap(item => {
      const m = quotes.get(item);
      if (item === product || m?.buyPrice === undefined || !m.maxBuyPerHour || stacksPerItem(item) !== stacksPerItem(product)) return [];
      return [{ item, price: m.buyPrice, available: Math.floor(m.maxBuyPerHour * window.hours) }];
    }).sort((a, b) => a.price - b.price);
    let remaining = Math.floor((window.stacks ?? Infinity) * window.hours / (2 * stacksPerItem(product)));
    let cash = window.capital ?? Infinity;
    const inputs = [];
    let sold = 0, cost = 0;
    for (const { item, price, available } of offers) {
      const depth = levels.reduce((total, l) => total + (l.price > Math.max(shop, price) ? l.count : 0), 0);
      const count = Math.min(available, depth - sold, remaining, price ? Math.floor(cash / price) : Infinity);
      if (count <= 0) continue;
      sold += count;
      cost += count * price;
      cash -= count * price;
      remaining -= count;
      inputs.push({ item, count, price });
    }
    if (!sold) return [];
    const sales = fillBook(levels, sold, shop);
    return [{ id: c.id, product, note: c.note, inputs, cost, ...sales, profit: sales.revenue - cost,
      withoutTopTier: fillBook(levels.slice(1), sold, shop).revenue - cost,
      stacks: sold * stacksPerItem(product) * 2, requiredUsesPerActiveHour: sold / (window.hours * window.uptime) }];
  }).sort((a, b) => b.profit - a.profit);
}

/** Try every directly purchased material and the cheapest conversion
 * route for each material independently. A thin cheap bid can lose to a
 * dearer substitute with enough supply. Never mix materials in one slot. */
function* choices(c: Conversion, market: ReadonlyMap<string, ItemMarket>, valuation: ReturnType<typeof valueItems>,
  slot = 0, chosen: { item: string; make: boolean }[] = []): Generator<typeof chosen> {
  const input = c.inputs[slot];
  if (!input) {
    yield chosen;
    return;
  }
  for (const item of new Set(input.options)) {
    if (market.has(item)) yield* choices(c, market, valuation, slot + 1, [...chosen, { item, make: false }]);
    if (valuation.items.get(item)?.costRoute?.kind === "convert") {
      yield* choices(c, market, valuation, slot + 1, [...chosen, { item, make: true }]);
    }
  }
}

/** Scan every deterministic, single-output automatic crafting recipe as
 * the final step, both buying its ingredients and making cheap intermediates.
 * A second pass may use unmeasured bids. Those never enter the first list. */
export function scanBatches(game: GameData, workshop: Workshop, window: Window, book: ReadonlyMap<string, readonly Level[]>,
  quotes: ReadonlyMap<string, Quote>, bids: ReadonlyMap<string, ItemMarket>, calibrate: (p: Process) => Process, inspect?: Inspect) {
  const recipes = game.conversions.filter(c => c.kind === "crafting" && c.automatic && !c.mixed &&
    Object.keys(c.outputs).length === 1 && Number.isSafeInteger(mainOutput(c)[1]) && c.inputs.every(i => Number.isSafeInteger(i.count)));
  const byId = new Map(recipes.map(c => [c.id, c]));
  const lists = [new Map<string, Batch>(), new Map<string, Batch>()] as const;
  const lanes = workshop.stations.crafting ?? 0;
  for (const speculative of [false, true]) {
    const market = new Map<string, ItemMarket>();
    for (const [i, q] of quotes) {
      const buy = q.buyPrice ?? (speculative ? bids.get(i)?.buy : undefined);
      if (buy !== undefined && (q.maxBuyPerHour ?? Infinity) * window.hours >= 1) market.set(i, { buy, buyPerHour: q.maxBuyPerHour });
    }
    const valuation = valueItems(recipes, [], market, { mode: "bulk" });
    if (!valuation.converged) throw new Error("Craft costs did not converge. Check circular recipes.");
    for (const recipe of recipes) {
      const [product] = mainOutput(recipe);
      const levels = book.get(product);
      const q = quotes.get(product);
      const shop = q?.bulkPrice ?? (q?.channel === "shop" ? q.sellPrice : undefined) ?? 0;
      if (!lanes || !levels?.length || levels[0]!.price <= shop) continue;
      for (const choice of choices(recipe, market, valuation)) {
        const cost = (i: string) => valuation.items.get(i)?.cost ?? Infinity;
        const minimum = choice.reduce((sum, { item, make }, k) =>
          sum + recipe.inputs[k]!.count * (make ? cost(item) : market.get(item)!.buy!), 0);
        if (minimum >= levels[0]!.price * recipe.outputs[product]!) continue;
        const steps = new Map<string, Step>();
        const visiting = new Set<string>();
        const visit = (c: Conversion): boolean => {
          const [item, count] = mainOutput(c);
          if (steps.has(item)) return true;
          if (visiting.has(item)) return false;
          visiting.add(item);
          const inputs: Record<string, number> = {};
          for (const [k, slot] of c.inputs.entries()) {
            const selected = c === recipe ? choice[k] : undefined;
            const i = selected?.item ?? slot.options.reduce((a, b) => cost(a) <= cost(b) ? a : b);
            if (!Number.isFinite(cost(i)) || visiting.has(i)) return false;
            inputs[i] = (inputs[i] ?? 0) + slot.count;
            const route = valuation.items.get(i)?.costRoute;
            if ((selected?.make ?? true) && route?.kind === "convert" && !visit(byId.get(route.conversion)!)) return false;
          }
          visiting.delete(item);
          const process = calibrate({ id: c.id, name: c.id, site: { needsPlayerNearby: false }, inputsPerHour: inputs,
            outputsPerHour: c.outputs, recipe: { id: c.id, station: c.kind, ...processingCycle(c, workshop, inputs, c.outputs, 0) } });
          steps.set(item, { product: item, yield: count, process });
          return steps.size <= lanes;
        };
        if (!visit(recipe)) continue;
        const candidate = bestBatch([...steps.values()], levels, shop, market, window);
        if (!candidate || candidate.inputs.some(i => i.unmeasured) !== speculative) continue;
        const list = lists[speculative ? 1 : 0];
        if (candidate.profit <= (list.get(product)?.profit ?? 0)) continue;
        const targets = [...steps.values()].map(s => jobTarget(game, s.process));
        list.set(product, describeBatch(candidate, targets, window.hours, inspect));
      }
    }
  }
  const rank = (m: Map<string, Batch>) => [...m.values()].sort((a, b) => b.profit - a.profit);
  return { recipes: recipes.length, batches: rank(lists[0]), leads: rank(lists[1]), manual: manualLots(game, window, book, quotes) };
}
