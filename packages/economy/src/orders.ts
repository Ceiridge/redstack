import type { Quote } from "./index.js";

/** A fixed plan's value changes linearly with its hourly profit. For an
 * installed site the slope is 1. For a build it includes time and effort. */
export interface OrderChoice {
  value: number;
  slope: number;
  output: number;
  optimal: boolean;
  parts: readonly { id: string; count: number }[];
}

/** Find when any plan improves on the best site without this premium.
 * Hold purchases and all other quotes fixed. Each feasible plan gives an
 * upper bound on the crossover. Re-optimize there: another plan can cross
 * sooner. If none does, monotonicity rules out all lower prices or caps. */
export function orderThresholds(quote: Quote, current: OrderChoice, solve: (quote: Quote) => OrderChoice) {
  const { sellPrice: price, maxSellPerHour: cap, bulkPrice: bulk = 0 } = quote;
  if (price === undefined || cap === undefined || !(price > bulk && cap > 0) || !Number.isFinite(price + cap)) {
    throw new Error("Specify a finite order rate and a price above the bulk fallback.");
  }
  const fallback = solve({ ...quote, sellPrice: quote.bulkPrice, bulkPrice: undefined, maxSellPerHour: undefined });
  const tolerance = 1e-6 * Math.max(1, Math.abs(fallback.value));
  const improvement = Math.max(0, current.value - fallback.value);
  const wins = (plan: OrderChoice) => plan.output > 0 && plan.value > fallback.value + tolerance;
  function cross(axis: "price" | "volume", plan: OrderChoice, unitPrice: number, volume: number) {
    for (let iteration = 1; ; iteration++) {
      const sold = Math.min(volume, plan.output);
      const gain = (plan.value - fallback.value) / plan.slope;
      if (axis === "price") unitPrice = Math.max(bulk, unitPrice - gain / sold);
      else volume = Math.max(0, sold - gain / (unitPrice - bulk));
      const atFloor = unitPrice === bulk || volume === 0;
      const next = atFloor ? fallback : solve({ ...quote, sellPrice: unitPrice, maxSellPerHour: volume });
      const tied = next.value <= fallback.value + tolerance;
      if (tied || iteration >= 8 || next.output <= 0) {
        return { value: axis === "price" ? unitPrice : volume, parts: plan.parts, iterations: iteration,
          certified: fallback.optimal && (atFloor || tied && next.optimal) };
      }
      // Partial recipe schedules can give up a few more orders at each
      // solve. Bracket to within one sale/h instead of reporting a loose
      // upper bound as if it were the crossover.
      if (axis === "volume" && iteration >= 3 && sold - volume < sold * 0.1) {
        let lower = 0, upper = volume, best = next;
        for (let i = 0; i < 16 && upper - lower > 1; i++) {
          const mid = (lower + upper) / 2;
          const choice = solve({ ...quote, maxSellPerHour: mid });
          iteration++;
          if (wins(choice)) { upper = mid; best = choice; }
          else if (choice.optimal) lower = mid;
          else break;
        }
        return { value: upper, lower, parts: best.parts, iterations: iteration, certified: false };
      }
      plan = next;
    }
  }
  if (wins(current)) {
    // The fallback already has spare output. Selling any of it above
    // bulk improves this plan without changing its machines or schedule.
    const spare = fallback.optimal && fallback.output > 0 && fallback.slope > 0
      ? { parts: fallback.parts, iterations: 0, certified: true } : undefined;
    // Keep the initial plan running, even after this order expires.
    const premium = (price - bulk) * Math.min(current.output, cap);
    const fractionToTie = Math.max(0, 1 - improvement / (current.slope * premium));
    return { fallback, improvement, status: "gain" as const, fractionToTie,
      priceToTie: spare ? { ...spare, value: bulk } : cross("price", current, price, cap),
      salesPerHourToTie: spare ? { ...spare, value: 0 } : cross("volume", current, price, cap) };
  }

  // The specified order loses. Can a larger order alone change that?
  // Keep the purchase side intact even when the item also has a bid.
  const unlimited = solve({ ...quote, maxSellPerHour: undefined, bulkPrice: undefined });
  let higher = current, trial = price;
  for (let i = 0; i < 4 && !wins(higher); i++) {
    trial = bulk + 2 * (trial - bulk);
    higher = solve({ ...quote, sellPrice: trial });
  }
  return { fallback, improvement, status: current.optimal && fallback.optimal ? "no-gain" as const : "unresolved" as const,
    priceToTie: wins(higher) ? cross("price", higher, trial, cap) : undefined,
    testedPrice: trial, volumeAloneInsufficient: unlimited.optimal && !wins(unlimited) && fallback.optimal,
    salesPerHourToTie: wins(unlimited) ? cross("volume", unlimited, price, unlimited.output) : undefined };
}
