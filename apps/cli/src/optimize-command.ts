/**
 * `redstack optimize <plan.json>` – which farms to build how often at which
 * AFK spot, for the most profit per hour (see @redstack/economy optimizePlan).
 *
 * {
 *   "farms": [{ "module": "../dist/compact-moss.js", "maxCount": 4, "msPerTick": 0.5, "hostileMobCapShare": 0 }],
 *   "sites": [{ "id": "base", "name": "Base", "kind": "afk", "needsAccount": true, "msptBudget": 5 }],
 *   "accounts": 1,
 *   "prices": "../prices/example.json",
 *   "fee": 0.05,
 *   "horizonHours": 48
 * }
 *
 * Paths are relative to the plan file.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type ItemRates, type Process, type Site, type Workshop, optimizePlan, processingSteps, sizeWorkshop, workshopSeconds } from "@redstack/economy";
import { FUELS, type TradeOffer, findGameJar, loadGameData, tradeOffers } from "@redstack/recipes";
import { serverPreflight } from "@redstack/stdlib";
import { jobs } from "./profit-command.js";
import { machineCalibration } from "./machine-calibration.js";
import { volumeQuotes } from "./economy-command.js";
import { StaticPriceSource } from "@redstack/market-static";
import { processFromAssembly } from "@redstack/planning";
import { type Assembly, type ResolvedAssembly, type Vec3, placementConflicts } from "@redstack/core";

interface FarmEntry {
  readonly module: string;
  readonly maxCount?: number;
  readonly msPerTick?: number;
  readonly hostileMobCapShare?: number;
  readonly passiveMobCapShare?: number;
  readonly needsPlayerNearby?: boolean;
  readonly origins?: Readonly<Record<string, Vec3>>;
}

interface PlanFile {
  readonly farms: readonly FarmEntry[];
  readonly sites: readonly (Site & { afk?: Vec3; simulationDistance?: number })[];
  readonly accounts: number;
  readonly prices?: string;
  readonly market?: string;
  readonly top?: boolean;
  readonly fee?: number;
  readonly horizonHours?: number;
  readonly workshop?: Workshop;
  readonly offers?: readonly TradeOffer[];
  readonly dedicated?: boolean;
  readonly demand?: ItemRates;
  readonly maxFarms?: number;
}

export async function optimizeCommand(path: string, load: (module: string) => Promise<Assembly>, json: boolean): Promise<void> {
  const file = JSON.parse(readFileSync(path, "utf8")) as PlanFile;
  const base = dirname(resolve(path));
  if (!Array.isArray(file.farms) || !Array.isArray(file.sites) || (typeof file.prices === "string") === (typeof file.market === "string")) {
    throw new Error(`${path}: specify farms, sites and either prices or market.`);
  }
  if (file.market && file.fee !== undefined || file.prices && file.top) throw new Error("Use fee with prices, or top with market.");
  if (new Set(file.sites.map(s => s.id)).size !== file.sites.length) throw new Error("Give each site a unique ID.");
  const processes = new Map<string, Process>();
  const maxCounts = new Map<string, number>();
  const excluded: { farm: string; site: string; reason: string }[] = [];
  const placements = new Map<string, { assembly: ResolvedAssembly; origin: Vec3 }[]>();
  for (const f of file.farms) {
    const a = (await load(f.module.startsWith("craft:") ? f.module : resolve(base, f.module))).resolve();
    const site = {
      ...(f.hostileMobCapShare !== undefined ? { hostileMobCapShare: f.hostileMobCapShare } : {}),
      ...(f.passiveMobCapShare !== undefined ? { passiveMobCapShare: f.passiveMobCapShare } : {}),
    };
    const p = processFromAssembly(a, { site: { ...site, needsPlayerNearby: f.needsPlayerNearby ?? true }, msPerTick: f.msPerTick });
    if (processes.has(p.id)) throw new Error(`Duplicate farm: ${p.id}. Use distinct assembly names.`);
    for (const s of file.sites) {
      if (!s.afk && s.simulationDistance === undefined && !f.origins) continue;
      const origin = f.origins?.[s.id];
      if (!origin || !s.afk) {
        excluded.push({ farm: p.id, site: s.id, reason: "Specify a world origin and AFK spot." });
        continue;
      }
      if ((f.maxCount ?? 1) > 1) throw new Error("Specify a separate placement for each farm when checking simulation distance.");
      const check = serverPreflight(a, { origin, afkSpot: [s.afk[0] - origin[0], s.afk[1] - origin[1], s.afk[2] - origin[2]], simulationDistance: s.simulationDistance });
      if (check.uncoveredChunks) excluded.push({ farm: p.id, site: s.id, reason: `${check.uncoveredChunks} chunks outside simulation distance.` });
      else {
        const placed = placements.get(s.id) ?? [];
        placed.push({ assembly: a, origin });
        placements.set(s.id, placed);
      }
    }
    processes.set(p.id, p);
    if (f.maxCount !== undefined || f.origins) maxCounts.set(p.id, f.maxCount ?? 1);
  }
  const source = file.prices ? StaticPriceSource.fromPath(resolve(base, file.prices), file.fee ?? 0) : undefined;
  if ((file.offers || file.dedicated || file.sites.some(s => s.machineLimits || s.machineMaterials)) && !file.workshop) {
    throw new Error("Specify a workshop before setting offers or dedicated machines.");
  }
  const materials = file.sites.flatMap((s: Site) => Object.values(s.machineMaterials ?? {}).flatMap(m => Object.keys(m)));
  const items = [...new Set([...materials, ...[...processes.values()].flatMap((p) => [...Object.keys(p.inputsPerHour), ...Object.keys(p.outputsPerHour), ...Object.keys(p.buildCost ?? {})])])];
  const game = file.workshop && loadGameData(findGameJar(process.env, process.cwd()));
  const quotes = source ? await source.quotes([...new Set([...items, ...(game?.items ?? [])])])
    : volumeQuotes(resolve(base, file.market!), !!file.top, game);
  if (game && file.workshop) {
    const conversions = file.offers ? [...game.conversions.filter(c => c.kind !== "trading"), ...tradeOffers(game.conversions, file.offers)] : game.conversions;
    const workshop = file.workshop;
    const calibration = machineCalibration(game, workshop);
    for (const p of processingSteps([...processes.values()], conversions, FUELS, quotes, workshop, file.demand)) {
      processes.set(p.id, calibration.apply(p));
    }
  }
  const sites = new Map(file.sites.map(s => {
    if (s.processingSeconds && !file.workshop) throw new Error(`Set workshop before limiting processingSeconds at ${s.id}.`);
    return [s.id, { ...s, machineLimits: s.machineLimits ?? (file.dedicated === false ? undefined : file.workshop?.stations),
      processingSeconds: file.workshop && workshopSeconds(file.workshop, s.processingSeconds) }];
  }));
  const ctx = { processes, sites, quotes, accounts: file.accounts };
  const conflicts = [...placements].flatMap(([site, group]) => group.length < 2 ? [] :
    placementConflicts(group).map(d => ({ site, ...d })));
  const r = optimizePlan(ctx, {
    maxCountPerProcess: 4,
    maxCount: (id) => maxCounts.get(id),
    allowedSites: (id, site) => !excluded.some(x => x.farm === id && x.site === site),
    resources: conflicts.map(c => ({ name: `${c.site}: ${c.message}`, limit: 1,
      usage: (p, site) => site === c.site && c.instances.includes(p.id) ? 1 : 0 })),
    demand: file.demand, maxFarms: file.maxFarms,
    ...(file.horizonHours !== undefined ? { horizonHours: file.horizonHours } : {}),
  });
  const machines = sizeWorkshop([...processes.values()], r.plan, sites);
  const unpriced = machines.filter(m => m.station !== "player" && m.shared).length;
  const incomplete = r.evaluation.diagnostics.filter(d => d.code === "no-build-price" || d.code === "no-machine-materials").length + unpriced;
  if (json) {
    console.log(JSON.stringify({ ...r, jobs: jobs(r, processes, game), machines, excluded, conflicts, buildCostComplete: !incomplete,
      evaluation: { ...r.evaluation, ...(incomplete && { paybackHours: null }) } }, null, 2));
    return;
  }
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
  console.log(`Best plan (${r.optimal ? "optimal for this model" : "best found within the search budget"}), prices: ${source?.id ?? file.market}`);
  if (r.plan.entries.length === 0) console.log("  build nothing – no farm pays at these prices");
  for (const x of excluded) console.log(`  excluded ${x.farm} at ${x.site}: ${x.reason}`);
  for (const c of conflicts) console.log(`  alternatives at ${c.site}: ${c.message}`);
  for (const e of r.plan.entries) {
    const p = processes.get(e.processId)!;
    console.log(`  ${p.recipe ? `${e.count.toFixed(3)} runs/h of ${p.recipe.id} (${p.recipe.station})` : `${e.count} × ${p.id}`} at ${ctx.sites.get(e.siteId)?.name ?? e.siteId}`);
  }
  const ev = r.evaluation;
  for (const m of machines) console.log(`  ${m.shared ? "Shared" : "Fixed"} setup at ${m.siteId}: ${m.machines} × ${m.station}, ${money(m.utilization * 100)}% utilized.`);
  const cost = incomplete ? `at least ${money(ev.buildCostValue)} (${incomplete} unpriced materials or machine setups)` : money(ev.buildCostValue);
  console.log(`Profit ${money(ev.profitPerHour)}/h (revenue ${money(ev.revenuePerHour)} − purchases ${money(ev.purchaseCostPerHour)}), build cost ${cost}`);
  for (const [item, n] of Object.entries(ev.netItemsPerHour)) if (Math.abs(n) > 1e-6) console.log(`  ${item}: ${n >= 0 ? "+" : ""}${money(n)}/h`);
  for (const d of ev.diagnostics) if (d.severity !== "info") console.log(`  [${d.severity}] ${d.message}`);
}
