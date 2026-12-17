import { runChecks } from "@redstack/core";
import { type Process, type Quote, type Workshop, type OptimizedPlan, InfeasiblePlan, evaluatePlan, farmChain, optimizePlan, processingSteps, sizeWorkshop, workshopSeconds } from "@redstack/economy";
import { StaticPriceSource } from "@redstack/market-static";
import { processFromAssembly } from "@redstack/planning";
import { findGameJar, FUELS, type GameData, loadGameData } from "@redstack/recipes";
import { checkOptions, loadAssembly } from "./assembly-io.js";
import { jobTarget } from "./craft-target.js";
import { machineCalibration } from "./machine-calibration.js";
import { screenProcesses } from "./process-screen.js";
import { DEFAULT_SHEET, siteMarket, volumeQuotes } from "./economy-command.js";
import type { Options } from "./help.js";

const mc = (s: string) => s.includes(":") ? s : `minecraft:${s}`;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

export function processors(spec?: string): Workshop {
  if (!spec || spec === "auto") {
    const n = spec === "auto" ? 64 : 1;
    return { stations: { crafting: n, smelting: n, smoking: n, blasting: n, brewing: n, composting: n } };
  }
  const stations: Record<string, number> = {};
  for (const pair of spec.split(",")) {
    const m = /^([\w-]+)=(\d+)$/.exec(pair);
    if (!m || Object.hasOwn(stations, m[1]!)) throw new Error("Specify each station once, e.g. --stations smoking=20,crafting=2.");
    stations[m[1]!] = Number(m[2]);
  }
  const minutes = stations.player;
  if (minutes === undefined) return { stations };
  if (minutes > 60) throw new Error("Specify 0–60 player minutes per hour.");
  delete stations.player;
  return { stations, playerMinutes: minutes };
}

export function jobs(plan: OptimizedPlan, processes: ReadonlyMap<string, Process>, game?: GameData) {
  return plan.plan.entries.flatMap(e => {
    const p = processes.get(e.processId)!;
    const scale = (rates: Process["inputsPerHour"]) => Object.fromEntries(Object.entries(rates).map(([k, v]) => [k, v * e.count]));
    const craft = game && jobTarget(game, p);
    return p.recipe ? [{ ...p.recipe, craft, site: e.siteId, runsPerHour: e.count, stationHours: e.count * p.recipe.seconds / 3600,
      inputs: scale(p.inputsPerHour), outputs: scale(p.outputsPerHour) }] : [];
  });
}

export async function marketInputs(game: GameData, farms: Process[], o: Options) {
  if (o.prices && o.market || !o.prices && o.fee || o.prices && o.top) throw new Error("Use --prices with optional --fee, or --market with optional --top.");
  const fee = Number(o.fee ?? 0);
  if (!(fee >= 0 && fee <= 1)) throw new Error("Specify a fee from 0 to 1.");
  const source = o.prices ?? o.market ?? DEFAULT_SHEET;
  const ids = new Set([...game.items, ...farms.flatMap(f => [...Object.keys(f.inputsPerHour), ...Object.keys(f.outputsPerHour)])]);
  if (o.prices && (o.assume || o.sell)) throw new Error("Specify assumed orders with a Donut market sheet.");
  const all = o.prices ? await StaticPriceSource.fromPath(source, fee).quotes([...ids]) :
    siteMarket(volumeQuotes(source, !!o.top, game), 1, o.assume, o.sell);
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
  return { source, demand, quotes, goal, rate };
}

export async function checkedFarm(path: string) {
  const design = (await loadAssembly(path)).resolve();
  const error = runChecks(design, checkOptions(design)).find(d => d.severity === "error");
  if (error) throw new Error(`${design.name}: ${error.message}`);
  const p = processFromAssembly(design, { buildCost: false });
  if (!Object.keys(p.outputsPerHour).length) throw new Error(`${p.name} has no modeled delivery. Choose a complete farm or declare its output.`);
  return { design, process: p };
}

export async function profitCommand(paths: string[], o: Options) {
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  const workshop = processors(o.stations);
  const farms: Process[] = [];
  for (const path of paths) {
    const { process: p } = await checkedFarm(path);
    if (farms.some(f => f.id === p.id)) throw new Error(`Duplicate farm ID ${p.id}. Give each variant a unique name.`);
    farms.push(p);
  }
  const { source, demand, quotes, goal, rate } = await marketInputs(game, farms, o);
  const report = { game: game.version, source, basis: "estimate", workshop, demand, dedicated: !o.shared,
    ...rankFarms(farms, game, quotes, workshop, goal, rate, { dedicated: !o.shared, calibrate: machineCalibration(game).apply }) };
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
  for (const m of report.machines) console.log(`  ${m.shared ? "Shared" : "Fixed"} setup: ${m.machines} × ${m.station}, ${fmt(m.utilization * 100)}% utilized.`);
  for (const [i, n] of Object.entries(report.evaluation.netItemsPerHour)) {
    if (Math.abs(n) > 1e-6) console.log(`  ${i}: ${fmt(n)}/h net`);
  }
}

interface RankingOptions {
  dedicated?: boolean;
  units?: ReadonlyMap<string, number>;
  allowNoMatch?: boolean;
  /** Apply physical machine speeds to the expanded material choices. */
  calibrate?: (process: Process) => Process;
}

export function rankFarms(farms: Process[], game: GameData, quotes: ReadonlyMap<string, Quote>, workshop: Workshop, goal?: string, rate = 0, options: RankingOptions = {}) {
  const demand = goal && rate ? { [goal]: rate } : {};
  const site = { id: "base", name: "Base", kind: "afk" as const, needsAccount: true, processingSeconds: workshopSeconds(workshop),
    machineLimits: options.dedicated === false ? undefined : workshop.stations };
  const ctx = { accounts: 1, quotes, sites: new Map([[site.id, site]]), processes: new Map(farms.map(p => [p.id, p])) };
  let alternatives = 0, optimal = true;
  const comparisons = farms.map(p => {
    const maxCountPerProcess = options.units?.get(p.id) ?? 1;
    const settings = { maxCountPerProcess, requireFarm: true };
    const directPlan = { entries: [{ processId: p.id, siteId: site.id, count: 1 }] };
    const direct = evaluatePlan(directPlan, ctx);
    let baseline: OptimizedPlan | undefined;
    if (maxCountPerProcess > 0 && !direct.diagnostics.some(d => d.severity === "error")) {
      baseline = maxCountPerProcess === 1 ? { plan: directPlan, evaluation: direct, objective: direct.profitPerHour, optimal: true }
        : optimizePlan({ ...ctx, processes: new Map([[p.id, p]]) }, settings);
    }
    const directWithoutTarget = baseline?.objective ?? null;
    const expanded = processingSteps([p], game.conversions, FUELS, quotes, workshop, demand, all => {
      if (all.length <= 300) return all;
      // Do not discard a directly requested product or a compression recipe
      // just because unrelated trades ranked higher on a broad price sheet.
      const selected = new Set(screenProcesses(all, [p], quotes));
      for (const step of all) {
        const inputs = Object.keys(step.inputsPerHour);
        if (goal && step.outputsPerHour[goal] || inputs.length === 1 && p.outputsPerHour[inputs[0]!]) selected.add(step);
      }
      if (selected.size < all.length) optimal = false;
      return [...selected];
    });
    const chain = farmChain(p, expanded, quotes);
    if (options.calibrate) for (const [id, job] of chain.processes) {
      if (job.recipe) chain.processes.set(id, options.calibrate(job));
    }
    alternatives += chain.processes.size - 1;
    const unavailable = Object.keys(p.inputsPerHour).filter(i => chain.quotes.get(i)?.buyPrice === undefined &&
      ![...chain.processes.values()].some(s => s.outputsPerHour[i]));
    let plan: OptimizedPlan | undefined;
    if (!rate || chain.products.has(goal!)) {
      try {
        plan = optimizePlan({ ...ctx, ...chain }, { ...settings, demand });
        optimal &&= plan.optimal;
        // Prefer a direct sale when processing adds no margin.
        if (baseline && baseline.objective >= plan.objective - 1e-6 &&
            (!goal || (baseline.evaluation.netItemsPerHour[goal] ?? 0) >= rate)) {
          plan = baseline;
        }
      } catch (e) {
        if (!(e instanceof InfeasiblePlan)) throw e;
      }
    }
    const units = plan?.plan.entries.find(e => e.processId === p.id)?.count ?? 0;
    const machines = plan ? sizeWorkshop([...chain.processes.values()], plan.plan, ctx.sites) : [];
    return { id: p.id, inputs: p.inputsPerHour, outputs: p.outputsPerHour, units, machines, unavailable, directWithoutTarget,
      directUnits: baseline?.plan.entries[0]?.count, netPerHour: plan?.evaluation.netItemsPerHour, unsoldPerHour: plan?.evaluation.unsoldPerHour,
      profitPerHour: plan?.objective ?? null, jobs: plan ? jobs(plan, chain.processes, game) : [], plan };
  });
  comparisons.sort((a, b) => (b.profitPerHour ?? -Infinity) - (a.profitPerHour ?? -Infinity));
  const winner = comparisons.find(f => f.plan && (rate || f.plan.objective > 0));
  if (!winner && rate && !options.allowNoMatch) throw new InfeasiblePlan(`No farm can deliver ${rate} ${goal}/h with this supply and equipment.`);
  const best = winner?.plan ?? optimizePlan(ctx, { maxCountPerProcess: 0 });
  return { alternatives, optimal, profitPerHour: best.objective,
    directWithoutTarget: Math.max(0, ...comparisons.map(f => f.directWithoutTarget ?? 0)),
    farms: comparisons.map(({ plan, ...p }) => ({ ...p, selected: p.id === winner?.id })),
    jobs: winner?.jobs ?? [], machines: winner?.machines ?? [], evaluation: best.evaluation };
}
