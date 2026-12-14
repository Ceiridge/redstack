import assert from "node:assert/strict";
import { it } from "node:test";
import type { Quote } from "./index.js";
import { orderThresholds } from "./orders.js";

it("brackets a crossover when each lost premium sale frees a profitable alternative recipe", () => {
  const quote: Quote = { item: "paper", source: "fixture", channel: "orders", asOf: new Date(0),
    sellPrice: 100, maxSellPerHour: 1000, buyPrice: 120, maxBuyPerHour: 10 };
  // Convert unused paper at 99 each. A different site earns 99,425,
  // so selling 425 paper directly at 100 breaks even.
  const solve = (q: Quote) => {
    assert.equal(q.buyPrice, 120);
    assert.equal(q.maxBuyPerHour, 10);
    const sold = Math.min(1000, q.maxSellPerHour ?? 1000);
    const value = sold * (q.sellPrice ?? 0) + (1000 - sold) * 99;
    return { value: Math.max(99425, value), output: value > 99425 ? sold : 0,
      optimal: true, slope: 1, parts: [] };
  };
  const result = orderThresholds(quote, solve(quote), solve);
  assert.equal(result.status, "gain");
  assert.equal(result.priceToTie.value, 99.425);
  const bracket = result.salesPerHourToTie;
  assert.ok(bracket.lower !== undefined && bracket.lower <= 425 && bracket.value >= 425);
  assert.ok(bracket.value - bracket.lower <= 1);
  assert.equal(bracket.certified, false);
});
