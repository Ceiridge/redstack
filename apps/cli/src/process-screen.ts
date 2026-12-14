import type { Process, Quote } from "@redstack/economy";

type Route = { cost: number; capacity: number; jobs: Process[] };

/** Screen complete input paths before building layouts or a dense integer
 * program. Capacity is an optimistic bound: the site solver charges shared
 * supplies, competing jobs, farm costs and dedicated setups together. */
export function screenProcesses(steps: Process[], farms: Process[], market: ReadonlyMap<string, Quote>) {
  if (steps.length <= 300) return steps;
  const selected = new Set<Process>();
  const purchased = new Map<string, Route>();
  for (const [item, q] of market) if (q.buyPrice !== undefined && q.maxBuyPerHour !== 0) {
    purchased.set(item, { cost: q.buyPrice, capacity: q.maxBuyPerHour ?? Infinity, jobs: [] });
  }
  const options = steps.map(job => {
    const [item, count] = Object.entries(job.outputsPerHour)[0]!;
    const inputs = Object.entries(job.inputsPerHour);
    const runs = Math.min(3600 / job.recipe!.seconds, job.recipe!.maxRunsPerHour ?? Infinity);
    return { job, item, count, inputs, runs };
  });
  function search(withFarms: boolean) {
    const costs = new Map(purchased);
    if (withFarms) for (const farm of farms) for (const [item, capacity] of Object.entries(farm.outputsPerHour)) {
      const current = costs.get(item);
      if (capacity > 0 && (!current || current.cost || current.capacity < capacity)) {
        costs.set(item, { cost: 0, capacity, jobs: [] });
      }
    }
    const path = (o: typeof options[number], prices: Map<string, Route>) => {
      let total = 0, runs = o.runs;
      for (const [item, n] of o.inputs) {
        const supply = prices.get(item);
        if (!supply || supply.jobs.includes(o.job)) return;
        total += supply.cost * n;
        runs = Math.min(runs, supply.capacity / n);
      }
      return { cost: total / o.count, capacity: runs * o.count };
    };
    const jobs = (o: typeof options[number], prices: Map<string, Route>) =>
      [...new Set([...o.inputs.flatMap(([i]) => prices.get(i)!.jobs), o.job])];
    for (let round = 0; round < 32; round++) {
      let changed = false;
      for (const o of options) {
        const r = path(o, costs);
        if (!r || r.cost >= (costs.get(o.item)?.cost ?? Infinity) - 1e-8) continue;
        costs.set(o.item, { ...r, jobs: jobs(o, costs) });
        changed = true;
      }
      if (!changed) break;
    }
    if (!withFarms) for (const f of farms) for (const input of Object.keys(f.inputsPerHour)) {
      for (const job of costs.get(input)?.jobs ?? []) selected.add(job);
    }
    const winners = new Map<string, { gain: number; jobs: Process[] }>();
    for (const o of options) {
      const q = market.get(o.item);
      if (!q?.sellPrice) continue;
      for (const prices of withFarms ? [costs] : [costs, purchased]) {
        const r = path(o, prices);
        if (!r) continue;
        const premium = Math.min(r.capacity, q.maxSellPerHour ?? Infinity);
        const gain = premium * (q.sellPrice - r.cost) + (r.capacity - premium) * Math.max(0, (q.bulkPrice ?? 0) - r.cost);
        if (gain > (winners.get(o.item)?.gain ?? 1e-6)) winners.set(o.item, { gain, jobs: jobs(o, prices) });
      }
    }
    // Reserve separate search space for workshop trades and crop processing.
    for (const r of [...winners.values()].sort((a, b) => b.gain - a.gain).slice(0, 10)) {
      for (const job of r.jobs) selected.add(job);
    }
  }
  search(false);
  if (farms.length) search(true);
  return steps.filter(p => selected.has(p));
}
