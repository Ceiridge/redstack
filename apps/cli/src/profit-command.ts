import { runChecks } from "@redstack/core";
import { type Process, type Quote, type Workshop, type OptimizedPlan, InfeasiblePlan, evaluatePlan, farmChain, optimizePlan, processingSteps, workshopSeconds } from "@redstack/economy";
import { StaticPriceSource } from "@redstack/market-static";
import { processFromAssembly } from "@redstack/planning";
import { findGameJar, FUELS, type GameData, loadGameData } from "@redstack/recipes";
import { checkOptions, loadAssembly } from "./assembly-io.js";
import { craftName } from "./craft-target.js";
import { DEFAULT_SHEET, volumeQuotes } from "./economy-command.js";
import type { Options } from "./help.js";

const mc = (s: string) => s.includes(":") ? s : `minecraft:${s}`;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

function processors(spec?: string): Workshop {
  if (!spec) return { stations: { crafting: 1, smelting: 1, smoking: 1, blasting: 1, brewing: 1, composting: 1 } };
  const stations: Record<string, number> = {};
  for (const pair of spec.split(",")) {
    const m = /^([\w-]+)=(\d+)$/.exec(pair);
    if (!m || Object.hasOwn(stations, m[1]!)) throw new Error("Specify each station once, e.g. --stations smoking=20,crafting=2.");
    stations[m[1]!] = Number(m[2]);
  }
  return { stations };
}

export function jobs(plan: OptimizedPlan, processes: ReadonlyMap<string, Process>, game?: GameData) {
  return plan.plan.entries.flatMap(e => {
    const p = processes.get(e.processId)!;
    const scale = (rates: Process["inputsPerHour"]) => Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, v * e.count]));
    const craft = p.recipe?.station === "crafting" && game ? craftName(game, p.recipe.id, Object.keys(p.inputsPerHour)[0]!) : undefined;
    return p.recipe ? [{ ...p.recipe, craft, site: e.siteId, runsPerHour: e.count, stationHours: e.count * p.recipe.seconds / 3600,
      inputs: scale(p.inputsPerHour), outputs: scale(p.outputsPerHour) }] : [];
  });
}

export async function profitCommand(paths: string[], o: Options) {
  if (o.prices && o.market || !o.prices && o.fee || o.prices && o.top) throw new Error("Use --prices with optional --fee, or --market with optional --top.");
  const fee = Number(o.fee ?? 0);
  if (!(fee >= 0 && fee <= 1)) throw new Error("Specify a fee from 0 to 1.");
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  const workshop = processors(o.stations);
  const farms: Process[] = [];
  for (const path of paths) {
    const design = (await loadAssembly(path)).resolve();
    const error = runChecks(design, checkOptions(design)).find(d => d.severity === "error");
    if (error) throw new Error(`${design.name}: ${error.message}`);
    const p = processFromAssembly(design, { buildCost: false });
    if (!Object.keys(p.outputsPerHour).length) throw new Error(`${p.name} has no modeled delivery. Choose a complete farm or declare its output.`);
    if (farms.some(f => f.id === p.id)) throw new Error(`Duplicate farm ID ${p.id}. Give each variant a unique name.`);
    farms.push(p);
  }
  const source = o.prices ?? o.market ?? DEFAULT_SHEET;
  const ids = new Set([...game.items, ...farms.flatMap(f => [...Object.keys(f.inputsPerHour), ...Object.keys(f.outputsPerHour)])]);
  const all = o.prices ? await StaticPriceSource.fromPath(source, fee).quotes([...ids]) : volumeQuotes(source, !!o.top, game);
  const goal = o.item && mc(o.item);
  const rate = Number(o["min-rate"] ?? 0);
  if (!Number.isFinite(rate) || rate < 0 || (rate && !goal)) throw new Error("Use --item with a nonnegative --min-rate.");
  if (goal && !ids.has(goal)) throw new Error(`Unknown product ${goal}.`);
  const demand = goal && rate ? { [goal]: rate } : {};
  const buy = o.buy === undefined ? undefined : new Set(o.buy === "none" ? [] : o.buy.split(",").map(mc));
  const quotes = new Map<string, Quote>();
  for (const [i, q] of all) quotes.set(i, { ...q,
    ...(goal && goal !== i ? { sellPrice: undefined, bulkPrice: undefined } : {}),
    ...(buy && !buy.has(i) ? { buyPrice: undefined } : {}),
  });
  const report = { game: game.version, source, basis: "estimate", workshop, demand,
    ...rankFarms(farms, game, quotes, workshop, goal, rate) };
  if (o.json) return console.log(JSON.stringify(report, null, 2));
  console.log(`Minecraft ${game.version}, ${source}. Operating estimate, ${report.optimal ? "optimal for this model" : "search budget reached"}.`);
  console.log(`Profit ${fmt(report.profitPerHour)}/h. Best direct sale without a target: ${fmt(report.directWithoutTarget)}/h.`);
  console.log(`Farm: ${report.farms.find(f => f.selected)?.id ?? "none"}. Available stations: ${JSON.stringify(workshop.stations)}.`);
  for (const f of report.farms) {
    const direct = f.directWithoutTarget === null ? "unavailable" : `${fmt(f.directWithoutTarget)}/h`;
    console.log(`  ${f.id}: ${f.profitPerHour !== null ? `${fmt(f.profitPerHour)}/h (direct: ${direct})` :
      f.unavailable.length ? `lacks supply: ${f.unavailable.join(", ")}` : "infeasible with this target, supply or equipment"}`);
  }
  for (const j of report.jobs) {
    const needs = Object.entries(j.inputs).map(([i, n]) => `${fmt(n)} ${i.replace("minecraft:", "")}`).join(" + ");
    console.log(`  ${j.station}: ${j.id} × ${fmt(j.runsPerHour)}/h (${fmt(j.stationHours)} station-hours; ${needs}/h)`);
    if (j.craft) console.log(`    Generate a candidate: redstack all ${j.craft}`);
  }
  for (const [i, n] of Object.entries(report.evaluation.netItemsPerHour)) {
    if (Math.abs(n) > 1e-6) console.log(`  ${i}: ${fmt(n)}/h net`);
  }
}

export function rankFarms(farms: Process[], game: GameData, quotes: ReadonlyMap<string, Quote>, workshop: Workshop, goal?: string, rate = 0) {
  const demand = goal && rate ? { [goal]: rate } : {};
  const site = { id: "base", name: "Base", kind: "afk" as const, needsAccount: true, processingSeconds: workshopSeconds(workshop) };
  const ctx = { accounts: 1, quotes, sites: new Map([[site.id, site]]), processes: new Map(farms.map(p => [p.id, p])) };
  let alternatives = 0, optimal = true;
  const comparisons = farms.map(p => {
    const directPlan = { entries: [{ processId: p.id, siteId: site.id, count: 1 }] };
    const direct = evaluatePlan(directPlan, ctx);
    const directWithoutTarget = direct.diagnostics.some(d => d.severity === "error") ? null : direct.profitPerHour;
    const steps = processingSteps([p], game.conversions, FUELS, quotes, workshop, demand);
    const chain = farmChain(p, steps, quotes);
    alternatives += chain.processes.size - 1;
    const unavailable = Object.keys(p.inputsPerHour).filter(i => chain.quotes.get(i)?.buyPrice === undefined &&
      ![...chain.processes.values()].some(s => s.outputsPerHour[i]));
    let plan: OptimizedPlan | undefined;
    if (!rate || chain.products.has(goal!)) {
      try {
        plan = optimizePlan({ ...ctx, ...chain }, { maxCountPerProcess: 1, requireFarm: true, demand });
        optimal &&= plan.optimal;
        // Prefer a direct sale when processing adds no margin.
        if (directWithoutTarget !== null && directWithoutTarget >= plan.objective - 1e-6 &&
            (!goal || (direct.netItemsPerHour[goal] ?? 0) >= rate)) {
          plan = { ...plan, plan: directPlan, evaluation: direct, objective: directWithoutTarget };
        }
      } catch (e) {
        if (!(e instanceof InfeasiblePlan)) throw e;
      }
    }
    return { id: p.id, inputs: p.inputsPerHour, outputs: p.outputsPerHour, unavailable, directWithoutTarget,
      profitPerHour: plan?.objective ?? null, jobs: plan ? jobs(plan, chain.processes, game) : [], plan };
  });
  comparisons.sort((a, b) => (b.profitPerHour ?? -Infinity) - (a.profitPerHour ?? -Infinity));
  const winner = comparisons.find(f => f.plan && (rate || f.plan.objective > 0));
  if (!winner && rate) throw new InfeasiblePlan(`No farm can deliver ${rate} ${goal}/h with this supply and equipment.`);
  const best = winner?.plan ?? optimizePlan(ctx, { maxCountPerProcess: 0 });
  return { alternatives, optimal, profitPerHour: best.objective,
    directWithoutTarget: Math.max(0, ...comparisons.map(f => f.directWithoutTarget ?? 0)),
    farms: comparisons.map(({ plan, ...p }) => ({ ...p, selected: p.id === winner?.id })),
    jobs: winner?.jobs ?? [], evaluation: best.evaluation };
}
