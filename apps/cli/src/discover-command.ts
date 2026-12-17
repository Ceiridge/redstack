import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type ResolvedAssembly, VANILLA_26_3, hopperItemsPerHour } from "@redstack/core";
import type { Conversion, ItemRates, Process, Quote, Workshop } from "@redstack/economy";
import { itemFacts } from "@redstack/mechanics";
import { type FarmSource, type GameData, farmSources, findGameJar, loadGameData, populationLoot,
  hardRaidSources, playerSources, renewableSources, spawnerSource } from "@redstack/recipes";
import { planPacking } from "@redstack/stdlib";
import type { Scenario, TestReport } from "@redstack/testing";
import { readReport, reportMetrics } from "./compare-reports-command.js";
import { sameBuild } from "./release-command.js";
import { verifiedPass } from "./test-cache.js";
import { scenarioKey } from "./test-cache-key.js";
import { loadScenarios } from "./test-command.js";
import { machineCalibration } from "./machine-calibration.js";
import { buildFigures } from "./compare-command.js";
import { checkedFarm, marketInputs, processors, rankFarms } from "./profit-command.js";
import { moduleTarget, targets } from "./targets.js";
import type { Options } from "./help.js";

const scale = (rates: ItemRates, factor: number) => Object.fromEntries(Object.entries(rates).map(([id, n]) => [id, n * factor]));
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
const rates = (r: ItemRates) => Object.entries(r).filter(([, n]) => Math.abs(n) > 1e-6)
  .map(([i, n]) => `${fmt(n)} ${i.replace("minecraft:", "")}/h`).join(", ");

function positive(text: string | undefined, flag: string, fallback: number, max: number, integer = false) {
  const n = Number(text ?? fallback);
  if (!(n > 0 && n <= max) || integer && !Number.isSafeInteger(n)) {
    throw new Error(`Use --${flag} with a positive ${integer ? "integer" : "value"} up to ${max}.`);
  }
  return n;
}

/** A kill rate is a site-wide observation, never a multiplier per spawning platform. */
export function killSource(game: GameData, spec: string): FarmSource {
  const rates = new Map<string, number>();
  for (const pair of spec.split(",")) {
    const m = /^(?:minecraft:)?([a-z0-9_]+)=([\d.]+)$/.exec(pair);
    if (!m || rates.has(m[1]!)) throw new Error("Specify each supported mob once, e.g. --kills creeper=300,skeleton=120.");
    rates.set(m[1]!, positive(m[2], "kills", 0, 1e7));
  }
  const { outputs, needs } = populationLoot(game, Object.fromEntries(rates));
  return { id: `kills:${[...rates.keys()].join("+")}`, name: spec, unit: "observed site", inputsPerHour: {}, outputsPerHour: outputs,
    playerActionsPerHour: 0, basis: "estimate", evidence: `Vanilla ${game.version} entity loot × ${spec} qualifying kills/h supplied by the operator.`,
    requirements: [...needs, "Verify site kill rate, collection, mob cap and AFK coverage. See docs/ENTITY-LOOT.md."] };
}

export function hypothesis(s: FarmSource, recovery: number): Process {
  return { id: s.id, name: s.name, site: { needsPlayerNearby: true, ...(s.occupiesPlayer && { occupiesPlayer: true }) }, inputsPerHour: s.inputsPerHour,
    outputsPerHour: scale(s.outputsPerHour, recovery), source: { kind: "manual", ref: s.evidence } };
}

/** A burst, pause or different size cannot replace an hourly rate. */
export function measuredReference(design: ResolvedAssembly, p: Process, trial: Scenario, report: TestReport & { scenarioKey?: string }) {
  if (!report.scenarioKey || report.scenarioKey !== scenarioKey(trial) || !sameBuild(design, trial.assembly)
    || !verifiedPass(trial, "fabric-carpet", report)) {
    throw new Error("Run a fresh passing Fabric test of this exact module and trial.");
  }
  if (trial.requires.includes("random-ticks")) {
    if (trial.repeats < 3) throw new Error("Use at least three independent runs for random growth.");
    const speed = trial.world.gamerules?.random_tick_speed ?? trial.assembly.env.randomTickSpeed;
    if (Number(speed) !== VANILLA_26_3.randomTickSpeed) throw new Error("Measure growth at the discovery rate of 3 random ticks per section.");
  }
  const outputsPerHour: Record<string, number> = {};
  for (const item of Object.keys(p.outputsPerHour)) {
    const observed = report.summary[item]?.mean;
    if (!observed || observed <= 0 || !Number.isFinite(observed) || !trial.expectations.some(e =>
      e.type === "matches-flow-model" || e.type === "rate-at-least" && e.item === item && e.perHour > 0)) {
      throw new Error(`Use a production trial with a rate check for ${item}.`);
    }
    outputsPerHour[item] = observed;
  }
  return { ...p, outputsPerHour, source: { kind: "measured" as const, ref: `${report.scenario} ${report.startedAt}` } };
}

/** A fixed supplier runs continuously. Throttle its downstream crop to the
 * delivered feed. Report excess explicitly; it has no assumed buyer. */
export function suppliedSources(sources: FarmSource[], supplier: Process, maxUnits: number) {
  const outputs = Object.entries(supplier.outputsPerHour);
  if (outputs.length !== 1) throw new Error("Choose a supplier with a single delivered product.");
  const [item, available] = outputs[0]!;
  const fed = sources.flatMap(s => {
    const need = s.inputsPerHour[item];
    if (!need || !s.id.endsWith("/bonemeal") || item !== "minecraft:bone_meal") return [];
    const active = Math.min(maxUnits, available / need);
    const inputsPerHour = { ...supplier.inputsPerHour };
    for (const [id, n] of Object.entries(s.inputsPerHour)) if (id !== item) inputsPerHour[id] = (inputsPerHour[id] ?? 0) + n * active;
    return [{ ...s, id: `${supplier.id}+${s.id}`, unit: `one ${supplier.id} feeding ${Math.ceil(active)} crop unit(s)`,
      inputsPerHour, outputsPerHour: scale(s.outputsPerHour, active), basis: "estimate" as const,
      playerActionsPerHour: (s.playerActionsPerHour ?? 0) * active,
      evidence: `${supplier.id} ${supplier.source?.kind === "measured" ? "Fabric measurement" : "flow model"}: ${fmt(available)} ${item}/h. Use ${fmt(need * active)}/h. ${s.evidence}`,
      requirements: [...s.requirements, "Test the feed route and initial stock. Store any unused feed separately."],
      supply: { id: supplier.id, item, available, used: active * need, spare: available - active * need,
        cropUnits: Math.ceil(active), duty: active / Math.ceil(active) } }];
  });
  if (!fed.length) throw new Error(`No compatible bone-meal crop for ${supplier.id}. Try discover --supply compact-moss.`);
  return fed;
}

/** Do not turn every craftable tool into every possible furnace/fuel pair.
 * The discovery search recycles available equipment only. A workshop plan
 * can still explicitly model manufacturing equipment for recycling. */
export function availableScrap(conversions: readonly Conversion[], processes: Process[], quotes: ReadonlyMap<string, Quote>) {
  const supplied = new Set(processes.flatMap(p => Object.keys(p.outputsPerHour)));
  for (const [item, q] of quotes) if (q.buyPrice !== undefined && q.maxBuyPerHour !== 0) supplied.add(item);
  return conversions.flatMap(c => {
    if (!c.smelts || c.inputs.length !== 1) return [c];
    const slot = c.inputs[0]!;
    const options = slot.options.filter(i => supplied.has(i) || !itemFacts(i).maxDamage);
    if (!options.length) return [];
    return options.length === slot.options.length ? [c] : [{ ...c, inputs: [{ ...slot, options }] }];
  });
}

export function logistics(net: ItemRates, hours: number) {
  const products = Object.entries(net).filter(([, n]) => n > 1e-6).map(([item, perHour]) => ({
    item, perHour, name: item, stackSize: itemFacts(item.split("{")[0]!).maxStackSize,
  }));
  const packing = products.length ? planPacking(VANILLA_26_3, products, hours) : undefined;
  const purchases = Object.fromEntries(Object.entries(net).filter(([, n]) => n < -1e-6).map(([i, n]) => [i, -n]));
  return { purchases, packing };
}

/** Split the balance only after all internal uses, including returns. */
export function marketBalance(net: ItemRates, unsold: ItemRates, quotes: ReadonlyMap<string, Quote>) {
  return Object.entries(net).flatMap(([item, rate]) => {
    if (Math.abs(rate) <= 1e-6) return [];
    const q = quotes.get(item);
    const buy = Math.max(0, -rate);
    const sell = Math.max(0, rate - (unsold[item] ?? 0));
    const premium = q?.sellPrice === undefined ? 0 : Math.min(sell, q.maxSellPerHour ?? Infinity);
    const bulk = q?.bulkPrice === undefined ? 0 : sell - premium;
    return [{ item, buy, buyPrice: q?.buyPrice, premium, sellPrice: q?.sellPrice, bulk, bulkPrice: q?.bulkPrice,
      unsold: unsold[item] ?? 0, maxBuyPerHour: q?.maxBuyPerHour, maxSellPerHour: q?.maxSellPerHour,
      valuePerHour: premium * (q?.sellPrice ?? 0) + bulk * (q?.bulkPrice ?? 0) - buy * (q?.buyPrice ?? 0) }];
  });
}

interface Study {
  units: number;
  recovery: number;
  hours: number;
  goal?: string;
  rate?: number;
  benchmark?: Process;
  handActions?: number;
}

/** A study covers a bounded source, not a free parallel copy of an existing farm. */
export function discover(sources: FarmSource[], game: GameData, quotes: ReadonlyMap<string, Quote>, workshop: Workshop, study: Study) {
  const metadata = new Map(sources.map(s => [s.id, s]));
  if (metadata.size !== sources.length || study.benchmark && metadata.has(study.benchmark.id)) throw new Error("Use unique mechanism and benchmark IDs.");
  const candidates = sources.map(s => hypothesis(s, study.recovery));
  const caps = new Map(sources.map(s => {
    const max = s.occupiesPlayer || /^(kills|raid|spawner):/.test(s.id) ? 1 : study.units;
    const manual = s.playerActionsPerHour ?? 0;
    return [s.id, manual && study.handActions !== undefined ? Math.min(max, Math.floor(study.handActions / manual)) : max];
  }));
  const calibration = machineCalibration(game, workshop);
  const rank = (processes: Process[], units: ReadonlyMap<string, number>) =>
    rankFarms(processes, { ...game, conversions: availableScrap(game.conversions, processes, quotes) }, quotes, workshop, study.goal, study.rate, {
      units, dedicated: true, allowNoMatch: true, calibrate: calibration.apply,
    });
  const referencePlan = study.benchmark && rank([study.benchmark], new Map());
  const benchmark = referencePlan?.farms[0];
  const result = rank(candidates, caps);
  const optimal = result.optimal && (referencePlan?.optimal ?? true);
  const candidatesByRank = result.farms.map(f => {
    const source = metadata.get(f.id)!;
    const collection = scale(f.outputs, f.units);
    const feeds = Object.fromEntries(Object.entries(collection).map(([i, n]) => [i, Math.ceil(n / hopperItemsPerHour(VANILLA_26_3))]));
    const compare = benchmark?.profitPerHour;
    const margin = compare != null && f.profitPerHour !== null ? f.profitPerHour - compare : null;
    const steps = f.jobs.map(j => {
      if (!j.craft) return { ...j, machine: undefined, builds: [] };
      const machine = calibration.inspect(j.craft);
      const lanes = Math.max(1, Math.ceil(j.stationHours - 1e-6 / 3600));
      const rows = calibration.rows(j.craft, lanes);
      return { ...j, machine, builds: rows };
    });
    return { ...f, jobs: steps, source, maxUnits: caps.get(f.id), collection, feeds, marginVsBenchmark: margin,
      playerActionsPerHour: f.units * (source.playerActionsPerHour ?? 0),
      marketBalance: marketBalance(f.netPerHour ?? {}, f.unsoldPerHour ?? {}, quotes),
      ...logistics(f.netPerHour ?? {}, study.hours) };
  });
  // Find the smallest whole study size that can strictly beat the incumbent.
  // Binary search over *upper bounds* remains monotone under finite supply and sales.
  const top = candidatesByRank.find(c => c.selected);
  let unitsToBeat: number | undefined;
  if (top && benchmark?.profitPerHour != null && (top.marginVsBenchmark ?? 0) > 1e-6 && optimal) {
    let lo = 1, hi = top.units;
    const process = candidates.find(c => c.id === top.id)!;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const trial = rank([process], new Map([[top.id, mid]]));
      if (!trial.optimal) break;
      if ((trial.farms[0]?.profitPerHour ?? -Infinity) > benchmark.profitPerHour + 1e-6) hi = mid;
      else lo = mid + 1;
    }
    if (lo === hi) unitsToBeat = lo;
  }
  const keep = benchmark?.profitPerHour != null && (top ? (top.marginVsBenchmark ?? 0) <= 1e-6 : !!study.rate || benchmark.profitPerHour > 0);
  return { basis: "estimate", version: game.version, recovery: study.recovery, hours: study.hours, handActions: study.handActions, workshop, dedicated: true,
    scrap: "supplied equipment only", optimal, benchmark, unitsToBeat, winner: top?.id ?? null,
    recommendation: keep ? benchmark.id : top?.id ?? null, candidates: candidatesByRank };
}

export async function discoverCommand(target: string, o: Options) {
  const game = loadGameData(findGameJar(process.env, process.cwd()));
  if (o.automatic && o["hand-actions"] !== undefined) throw new Error("Choose --automatic or --hand-actions.");
  const catalog = [...farmSources(game), ...renewableSources(game), ...hardRaidSources(game), ...playerSources(game)]
    .filter(s => !o.automatic || s.playerActionsPerHour === 0);
  if (target === "list") {
    if (o.json) return console.log(JSON.stringify({ version: game.version, sources: catalog, entityLoot: game.entityLoot }, null, 2));
    for (const s of catalog) console.log(`${s.id} (${s.unit}; ${s.basis}): ${rates(s.outputsPerHour)}\n  ${s.evidence}\n  ${s.requirements.join(" ")}`);
    console.log("Environmental drops per kill. Use --kills for observed rates or spawner:<mob> for one ideal default spawner.");
    for (const row of game.entityLoot.drops) console.log(`  ${row.id}: ${JSON.stringify(row.outputs)}. ${row.requirements.join(" ")}`);
    return;
  }
  const study = { units: positive(o.units, "units", 1, 1e6, true), recovery: positive(o.recovery, "recovery", 1, 1),
    handActions: o.automatic ? 0 : o["hand-actions"] === undefined ? undefined : positive(o["hand-actions"], "hand-actions", 0, 1e7),
    hours: positive(o.hours, "hours", 1, 1e4) };
  const limit = positive(o.limit, "limit", 10, 1e4, true);
  if (o.kills && (o.units || o.supply || target !== "all")) throw new Error("Use --kills alone for one observed mob site.");
  let sources = o.kills ? [killSource(game, o.kills)] : target.startsWith("spawner:") ? [spawnerSource(game, target.slice(8))] :
    catalog.filter(s => target === "all" || s.id === target || target === "raid" && s.id.startsWith("raid:"));
  if (!sources.length) throw new Error(`Unknown source ${target}. Run redstack discover list.`);
  const supplierPath = o.supply && moduleTarget(o.supply);
  const referencePath = o.against ? moduleTarget(o.against) : supplierPath;
  const built = referencePath ? await checkedFarm(referencePath) : undefined;
  let measurement;
  if (o.report) {
    if (!referencePath || !built) throw new Error("Use --report with --against <module> or --supply <module>.");
    const report = readReport(o.report) as TestReport & { trial?: string; scenarioKey?: string };
    const suite = await targets("test", (o.against ?? o.supply!).split("#")[0]!, [], {});
    const trials = await loadScenarios(suite.target);
    if (!report.trial || !Object.hasOwn(trials, report.trial)) throw new Error("Run redstack test on the reference module to record a matching trial.");
    built.process = measuredReference(built.design, built.process, trials[report.trial]!(), report);
    measurement = { report: o.report, trial: report.trial, summary: report.summary, ...reportMetrics(report) };
  }
  if (supplierPath) {
    const supplier = supplierPath === referencePath && built ? built : await checkedFarm(supplierPath);
    sources = suppliedSources(sources, supplier.process, study.units);
    study.units = 1;
  }
  const processes = sources.map(s => hypothesis(s, study.recovery));
  if (built) processes.push(built.process);
  const { source, demand, quotes, goal, rate } = await marketInputs(game, processes, o);
  const workshop = processors(o.stations ?? "auto");
  if (o.automatic && workshop.playerMinutes) throw new Error("Remove player minutes from --stations to use --automatic.");
  const result = discover(sources, game, quotes, workshop, { ...study, goal, rate, benchmark: built?.process });
  const report = { ...result, market: source, goal, demand, assumedSales: o.sell, assumedPurchases: o.assume,
    reference: built && { module: o.against ?? o.supply, blocks: built.design.blocks.size, size: buildFigures(built.design).box, measurement } };
  const json = JSON.stringify(report, null, 2);
  if (o.out) {
    if (!o.out.endsWith(".json")) throw new Error("Write a design brief to a new .json file.");
    mkdirSync(dirname(o.out), { recursive: true });
    writeFileSync(o.out, `${json}\n`, { flag: "wx" });
  }
  if (o.json) return console.log(json);
  console.log(`Minecraft ${game.version}. Design estimates, ${fmt(study.recovery * 100)}% net collection. Compare units before choosing a footprint.`);
  if (o.assume || o.sell) console.log(`Assumed purchases: ${o.assume ?? "none"}. Assumed sales: ${o.sell ?? "none"}.`);
  if (!report.optimal) console.log("Search budget reached. The reported plans are the best found so far.");
  if (report.benchmark) console.log(`Reference ${report.benchmark.id}: ${report.benchmark.profitPerHour === null ? "infeasible" : `${fmt(report.benchmark.profitPerHour)}/h`}.`);
  if (report.recommendation && report.recommendation === report.benchmark?.id) console.log("Keep the reference. No study earns more under these limits.");
  for (const c of report.candidates.slice(0, limit)) {
    const direct = c.directWithoutTarget === null ? "unavailable" : `${fmt(c.directWithoutTarget)}/h`;
    console.log(`${c.selected ? "*" : " "} ${c.id}: ${c.profitPerHour === null ? "infeasible" : `${fmt(c.profitPerHour)}/h, ${c.units} × ${c.source.unit}`} (direct: ${direct})`);
  }
  const best = report.candidates.find(c => c.selected);
  if (!best) return console.log("No viable winner under these limits. Check inputs, market and target.");
  if (report.unitsToBeat) console.log(`Minimum to beat reference: ${report.unitsToBeat} × ${best.source.unit}.`);
  else if (best.marginVsBenchmark !== null) console.log(`Margin against reference: ${fmt(best.marginVsBenchmark)}/h.`);
  console.log(`Collect: ${rates(best.collection)}. Net: ${rates(best.netPerHour ?? {})}.`);
  if (best.playerActionsPerHour) console.log(`Harvest requires at least ${fmt(best.playerActionsPerHour)} player actions/h.`);
  for (const job of best.jobs) {
    console.log(`  ${job.id}: ${fmt(job.runsPerHour)} runs/h. ${job.builds.length ? job.builds.map(b => `${b.count} × ${b.target}`).join(", ") : "No generated line."}`);
  }
  for (const m of best.machines) console.log(`  ${m.machines} × ${m.station}, ${fmt(m.utilization * 100)}% utilized.`);
  if (best.packing) console.log(`Output storage for ${fmt(study.hours)} h: ${best.packing.boxes} shulker ${best.packing.boxes === 1 ? "box" : "boxes"} including partials.`);
  console.log(`${best.source.evidence}\n${best.source.requirements.join(" ")}`);
}
