import {
  type BuildContext, type ComponentSpec, type ComponentTemplate, type ComponentType, type Environment,
  type PortDef, type RateDecl, type ResolvedAssembly, type Vec3,
  VANILLA_26_3, billOfMaterials, bounds, checkConnections, component, flatten, hopperItemsPerHour, sub,
} from "@redstack/core";
import { BulkIntake, Helix } from "./bulk-stock.js";
import { StreamCatch } from "./box-transport.js";
import { CarvingCore } from "./carving.js";
import { PulseFeeder, SettleChute } from "./chute.js";
import { CompostCell } from "./composting.js";
import { CactusCell, CactusRow, CactusRowCap, CactusSlice } from "./crops.js";
import { DropperElevator } from "./dropper-elevator.js";
import { HoneyShuttle } from "./flying-machine.js";
import { DeepWaterDistributor, ItemStream } from "./item-stream.js";
import { BubbleLift, FlatStream, MeteredInput, StrayCatcher, WhitelistFilter } from "./item-transport.js";
import { KelpStemRow, SmokerBank, SmokerStack, TapLane } from "./kelp-factory.js";
import { KelpBonemealCore, PlayerPickup } from "./kelp.js";
import { Chest, DoubleChest, HopperLine, SupplyChest } from "./logistics.js";
import { OperatorCounter, OperatorDrop } from "./operator-console.js";
import { AfkClicker } from "./player.js";
import { BatchHopper, Crafter, CrafterRow, FoldedCrafter, ItemFilter, PatternCrafter, SmelterArray } from "./processing.js";
import { ComparatorClock, EdgeDetector, HopperClock, PulseCounter, PulseExtender, TorchClock } from "./redstone.js";
import { SculkListener, SculkPair } from "./sculk.js";
import { FastShulkerLoader, ShulkerLoader, ShulkerUnloader } from "./shulker.js";
import { SmokerPair } from "./smoker-pair.js";
import { ChestTower } from "./storage.js";

type Category = "transport" | "storage" | "processing" | "sorting" | "packing" | "harvest" | "signal" | "player";

/** Timings belong to the whole fixture. Never multiply them by a component count. */
interface ServerTime {
  backend: "fabric" | "horizon";
  fixture: string;
  msPerTick: readonly number[];
  source: string;
}

const water = "docs/experiments/water-streams.md";
const hub = "docs/experiments/carving-hub-v2.md";
const factory = "docs/experiments/kelp-factory.md";
const station = "docs/experiments/pumpkin-carving.md";
const cactus = "docs/experiments/cactus.md";
const timing = "docs/experiments/signal-timing.md";
const kelpTiming: ServerTime[] = [
  { backend: "fabric", fixture: "kelp-module v1, 156 smokers", msPerTick: [2.9], source: factory },
  { backend: "fabric", fixture: "kelp-factory-2 v1, two modules", msPerTick: [5.5], source: factory },
];

function entry<P extends object>(type: ComponentType<P>, category: Category, constraints: string,
  evidence = `docs/COMPONENTS.md: ${type.componentName}`, serverTime: ServerTime[] = []) {
  return { type, name: type.componentName, description: type.description || constraints, category, constraints, evidence, serverTime };
}

// Only the use constraints and evidence are editorial. Build the actual defaults on request.
const library = [
  entry(HopperLine, "transport", "Feed any hopper from above. The whole line shares one hopper rate. Exit forward or down.",
    "docs/experiments/horizon-backend.md: hopper-line-throughput delivered 9,000/h on Fabric and Horizon.",
    [{ backend: "horizon", fixture: "hopper-line-throughput", msPerTick: [0.46], source: "docs/experiments/horizon-backend.md" }]),
  entry(DropperElevator, "transport", "Push items into the bottom dropper. Use at least two droppers. The model assumes one item per wave.",
    `${hub}#box-lift: 25 boxes in five bursts. No sustained rate test.`),
  entry(FlatStream, "transport", "Drop loose items into water. Use a pitch of 3 to 8. Keep taps and drops off dry joints.",
    "packages/stdlib/src/item-transport.ts: inputLift uses a short inlet. The straight channel limit is an estimate."),
  entry(BubbleLift, "transport", "Use a column at least three blocks high. Use a dry entry joint after a stream. A gate releases loose items.",
    "docs/COMPONENTS.md: BubbleLift delivered 573 of 600 boxes/h at height 24. The source still marks it draft."),
  entry(ItemStream, "transport", "Align loose items on the seam or use the trapdoor inlet. Collect both output cells.",
    `${water}#itemstream: 71,640 cobblestone/h across two joints. Saturation is unknown.`),
  entry(DeepWaterDistributor, "transport", "Feed loose items. Fit one receiver under each tap. The first taps fill first.",
    `${water}#loader-stream-comparison: 76,016 slabs/h across twelve boxes. No box swaps.`),
  entry(TapLane, "transport", "Align loose items on the pane seam. Drain the overflow. The first taps fill first.", factory),
  entry(StreamCatch, "transport", "End the stream over the hopper. Keep its bottom outlet clear.", "docs/INFRASTRUCTURE.md"),
  entry(MeteredInput, "transport", "Use one to six droppers. Start the clock with its lever. Power hold to stop it.",
    "packages/stdlib/src/item-transport.ts: MeteredInput. Clock and hopper model only."),
  entry(PulseFeeder, "transport", "Supply rising edges and stock. Without a local chest the stock port is the only feed.", hub),
  entry(Helix, "storage", "Choose sides of 3 to 8 cells. The level water stock ring needs 8 per side and one output hopper.", hub),
  { ...entry(BulkIntake, "storage", "Set the average operator supply. This port places no blocks.",
    "packages/stdlib/src/bulk-stock.ts: operator model only."), name: "BulkIntake" },
  entry(Chest, "storage", "Leave the lid clear. Match stackSize to the item."),
  entry(DoubleChest, "storage", "Leave both lids clear. Either half accepts items.", "docs/PLAN.md: Phase 5, tested storage."),
  entry(ChestTower, "storage", "Feed the top double chest. Use one or more levels."),
  entry(SupplyChest, "storage", "Refill externally. A hopper below the chest sets the actual rate."),
  entry(BatchHopper, "storage", "Use items that stack to 64. Fewer than 23 items can stay in the buffer.", "docs/experiments/kelp-packing.md"),
  entry(ItemFilter, "sorting", "Prime the filter. Keep its filler out of the incoming stream."),
  entry(WhitelistFilter, "sorting", "Drain junk separately. With selfFill the first 320 items must all match.", station),
  entry(StrayCatcher, "sorting", "Fit under a sideways hopper. Leave one target item when you empty it. Do not drain it.", station),
  entry(ShulkerLoader, "packing", "Supply empty boxes and one item type. Only a completely full box leaves."),
  { ...entry(FastShulkerLoader, "packing", "Supply empty boxes. Use two independent feeds for full speed. Keep the drop path clear.",
    "docs/COMPONENTS.md: FastShulkerLoader delivered 18,000 items/h on two feeds.", kelpTiming),
    description: "Two hoppers fill each shulker box. Use in or the separate inWest and inSouth ports." },
  entry(ShulkerUnloader, "packing", "Start with the button. Separate empty boxes from the items at out.",
    "docs/COMPONENTS.md: ShulkerUnloader delivered 8,700/h with two boxes. The model gives the hopper limit."),
  entry(CompostCell, "processing", "The model assumes one compostable ingredient. Supply the composter from above.", "docs/experiments/moss-composting.md"),
  entry(Crafter, "processing", "Set the disabled slots. Connect an external clock to fire for a one-slot recipe."),
  entry(PatternCrafter, "processing", "Seed the grid. Supply one face per ingredient up to four. All feeds must back up."),
  entry(FoldedCrafter, "processing", "Seed one grid for two ingredients. For nonstackable output keep the reference cauldron full.",
    "docs/experiments/folded-crafter.md: Fabric delivered 1,000.8 golden apples/h with two guarded feeds."),
  entry(CrafterRow, "processing", "Seed every grid. One empty feed can stop the row. Use outputLock if storage can fill."),
  entry(SmelterArray, "processing", "Supply fuel and input separately. Allow warm-up time."),
  entry(SmokerBank, "processing", "Align kelp on the pane seam. Feed both fuel lines. Set exitTo from 4 to 7.", factory, kelpTiming),
  entry(SmokerStack, "processing", "Use at most 12 cells per output line. Drain the overflow.",
    `${factory}#stacked-layers-smokerstack: tests cover specific layers. The source marks it draft.`),
  entry(SmokerPair, "processing", "Use 1 to 12 cells. Use an even number of tiers from 2. Feed both sides.", "docs/designs/kelp-smoker-station.md", [
    { backend: "fabric", fixture: "compact station, 40 smokers", msPerTick: [0.365, 0.321], source: "docs/experiments/farm-automation.md" },
    { backend: "fabric", fixture: "compact station, 80 smokers", msPerTick: [0.548, 0.516], source: "docs/experiments/farm-automation.md" },
  ]),
  entry(CactusCell, "harvest", "Keep cactus neighbors and growth cells clear. The breaker changes survival.", cactus),
  entry(CactusSlice, "harvest", "Dock slices onto a row cap. Keep growth space clear.", cactus),
  entry(CactusRowCap, "harvest", "Fit behind the first cactus slice to catch rear drops.", cactus),
  entry(CactusRow, "harvest", "Use at least one slice. All slices share the output belt.", cactus),
  entry(KelpBonemealCore, "harvest", "Supply bone meal on both sides. Collect loose kelp.", "docs/experiments/kelp-v2.md"),
  { ...entry(KelpStemRow, "harvest", "Supply bone blocks to both presses. Collect loose kelp below the gate.", factory, kelpTiming),
    description: "Two presses supply bone meal to a row of kelp stems. A water stream collects the harvest." },
  entry(HoneyShuttle, "harvest", "Keep movable blocks away from the flight path. Flip a dock trapdoor to reverse.",
    "docs/experiments/sugar-cane-shuttle.md", [{ backend: "fabric", fixture: "sugar cane v2, 840 plants",
      msPerTick: [0.61], source: "docs/experiments/sugar-cane-shuttle.md" }]),
  entry(AfkClicker, "player", "Keep the player in reach. Hold use without sneaking. Drain all three paths.", station),
  entry(PlayerPickup, "player", "Reserve standing space. Empty the player inventory before it fills."),
  entry(OperatorDrop, "player", "Switch the lever off before throwing items. Keep the throw path clear.", "docs/experiments/console-pause.md"),
  entry(OperatorCounter, "player", "Keep the lid and the chest face clear. Empty the chest before it fills.", "docs/experiments/console-pause.md"),
  entry(CarvingCore, "player", "Face east and supply pumpkins and shears. Match the box feeds to the storage mode.", hub,
    [{ backend: "fabric", fixture: "exported compact station, 72,001 ticks", msPerTick: [0.288], source: hub }]),
  entry(SettleChute, "player", "Keep the pressure plate clear of the player. Pause the spare tool supply before leaving.", station),
  entry(ComparatorClock, "signal", "Use repeater settings 1 to 4. Turn the lever on to start.", timing),
  entry(HopperClock, "signal", "Seed one item. Release the lever to start. Timing depends on hopper settings.", timing),
  entry(TorchClock, "signal", "The period rounds up to a multiple of four ticks. The minimum is 12. Power hold to stop."),
  entry(EdgeDetector, "signal", "Both rising and falling edges produce pulses."),
  entry(PulseCounter, "signal", "Count rising edges until the dropper empties."),
  entry(PulseExtender, "signal", "Feed from the west. Use repeater settings 1 to 4.", timing),
  entry(SculkListener, "signal", "Choose a vibration frequency below 14. Check nearby sources of the same frequency."),
  entry(SculkPair, "signal", "The sensors alternate. Shared dust tuning needs frequency 6."),
];

function geometry(a: ResolvedAssembly) {
  const { min, max } = bounds(a);
  const size: Vec3 = [max[0] - min[0] + 1, max[1] - min[1] + 1, max[2] - min[2] + 1];
  return { blocks: a.blocks.size, materials: billOfMaterials(a), clearCells: a.clear.size, min, max, size, footprint: size[0] * size[2] };
}

export interface CatalogEntry extends ReturnType<typeof geometry>, Pick<ComponentTemplate, "typeName" | "status" | "params" | "notes" | "contract"> {
  name: string;
  /** Pass directly to c.add() for the catalog build. Use the named export for typed parameter overrides. */
  type: ComponentType<object>;
  category: Category;
  description: string;
  environment: string;
  constraints: string;
  evidence: string;
  serverTime: ServerTime[];
  ports: PortDef[];
  rates: Array<RateDecl & { instanceId: string }>;
}

/** Public exports at default parameters. Child rate declarations refer to the named instance's own ports. */
export function componentCatalog(env: Environment = VANILLA_26_3): CatalogEntry[] {
  const ctx: BuildContext = { env, materials: {} };
  return library.map(({ type, ...data }) => {
    const t = type.instantiate({}, ctx);
    const a = flatten(t, data.name, env);
    const rates = [...a.instances.values()].flatMap(i => i.template.rates.map(r => ({ ...r, instanceId: i.id })));
    return {
      ...data, type, typeName: t.typeName, status: t.status,
      environment: env.id, params: t.params, ports: [...t.portView.values()], rates, notes: t.notes, contract: t.contract, ...geometry(a),
    };
  });
}

/** All terms must occur. Include item IDs, material IDs, port names and rate bases in the search. */
export function searchCatalog(text: string, env: Environment = VANILLA_26_3): CatalogEntry[] {
  const words = text.trim().toLowerCase().split(/\s+/);
  return componentCatalog(env).filter(c => {
    const fields = [c.name, c.typeName, c.category, c.description, c.constraints, c.status, c.evidence,
      ...c.materials.map(m => m.id), ...c.ports.map(p => `${p.name} ${p.kind} ${p.direction} ${p.item ?? ""} ${p.description ?? ""}`),
      JSON.stringify(c.params), JSON.stringify(c.rates), JSON.stringify(c.contract)].join(" ").toLowerCase();
    return words.every(w => fields.includes(w));
  });
}

export type TransportEnd = "inventory" | "loose";

export interface TransportQuery {
  /** Physical items per game hour, not the contents of boxes. */
  perHour: number;
  /** Horizontal Manhattan distance from the first input cell to the first output target. */
  distance: number;
  rise?: number;
  item?: string;
  input?: TransportEnd;
  output?: TransportEnd;
  maxLanes?: number;
  maxBlocks?: number;
  env?: Environment;
}

interface Route {
  mode: string;
  input: TransportEnd;
  output: TransportEnd;
  constraints: string;
}

/** A lane can be added directly to a layout. Its local ports and bill of materials describe one copy. */
export interface TransportOption extends Route {
  lane: ComponentType<Record<string, never>>;
  ports: PortDef[];
  offset: Vec3;
  stages: Array<Pick<ComponentTemplate, "typeName" | "params" | "status"> & {
    rate: Extract<RateDecl, { type: "passes" }>;
    evidence: string;
    serverTime: ServerTime[];
  }>;
  perLane: ReturnType<typeof geometry>;
  perLanePerHour: number;
  lanes: number;
  capacityPerHour: number;
  blocks: number;
  basis: "game-mechanic" | "estimate";
  feasible: boolean;
  reasons: string[];
}

type Alternative = TransportOption | (Route & { feasible: false; reasons: string[] });

function sizeRoute(route: Route, parts: ComponentSpec<object>[], q: TransportQuery, env: Environment): TransportOption {
  const lane = component({ name: `Transport-${route.mode}` }, c => {
    const first = c.add(parts[0]!).at([0, 0, 0]);
    let last = first;
    for (const part of parts.slice(1)) last = last.to(part);
    c.expose("in", first.port("in"));
    c.expose("out", last.port("out"));
  });
  const t = lane.instantiate({}, { env, materials: {} });
  const a = flatten(t, t.typeName, env);
  const stages = t.children.map(({ template: child }) => {
    const { typeName, status, params } = child;
    const rate = child.rates.find(r => r.type === "passes" && r.from === "in" && r.to === "out");
    if (rate?.type !== "passes" || !(rate.maxPerHour > 0) || !Number.isFinite(rate.maxPerHour)) {
      throw new Error(`${typeName}: declare a finite in → out rate before sizing a lane.`);
    }
    const { evidence, serverTime } = library.find(e => e.name === typeName)!;
    return { typeName, status, params, rate, evidence, serverTime };
  });
  const offset = sub(t.portView.get("out")!.cells[0]!, t.portView.get("in")!.cells[0]!);
  const perLanePerHour = Math.min(...stages.map(s => s.rate.maxPerHour));
  const lanes = Math.max(1, Math.ceil(q.perHour / perLanePerHour));
  const blocks = a.blocks.size * lanes;
  if (!Number.isSafeInteger(blocks)) throw new Error("Use a smaller transport rate. The block count is too large.");
  const reasons = [...a.diagnostics, ...checkConnections(a)].filter(d => d.severity === "error").map(d => d.message);
  if (Math.abs(offset[0]) + Math.abs(offset[2]) !== q.distance || offset[1] !== (q.rise ?? 0)) {
    reasons.push(`Port offset ${offset.join(",")} does not match the requested distance and rise.`);
  }
  if (q.input && route.input !== q.input) reasons.push(`Needs ${route.input} input.`);
  if (q.output && route.output !== q.output) reasons.push(`Delivers to ${route.output} output.`);
  if (q.maxLanes !== undefined && lanes > q.maxLanes) reasons.push(`Needs ${lanes} lanes. Limit: ${q.maxLanes}.`);
  if (q.maxBlocks !== undefined && blocks > q.maxBlocks) reasons.push(`Needs ${blocks} blocks. Limit: ${q.maxBlocks}.`);
  return {
    ...route, lane, ports: [...t.portView.values()], offset, stages, perLane: geometry(a), perLanePerHour,
    lanes, capacityPerHour: lanes * perLanePerHour, blocks, reasons, feasible: !reasons.length,
    basis: stages.every(s => s.rate.basis === "game-mechanic") ? "game-mechanic" : "estimate",
  };
}

/** Exact end-to-end offsets in an empty site. Compare independent lanes by placed blocks, then lane count. */
export function planTransport(query: TransportQuery) {
  const { distance, rise = 0, item = "minecraft:cobblestone", env = VANILLA_26_3, perHour, input, output, maxLanes, maxBlocks } = query;
  if (!Number.isFinite(perHour) || perHour <= 0) throw new Error("Specify a positive finite transport rate in items per hour.");
  if (!Number.isSafeInteger(distance) || distance < 0 || distance > 4096 || !Number.isSafeInteger(rise) || Math.abs(rise) > 384 || (!distance && !rise)) {
    throw new Error("Use whole blocks: distance 0 to 4096 and rise -384 to 384. Move at least one block.");
  }
  if ([maxLanes, maxBlocks].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 1))) {
    throw new Error("Use positive whole numbers for the lane and block limits.");
  }
  if (!item.trim() || [input, output].some(end => end !== undefined && end !== "inventory" && end !== "loose")) {
    throw new Error("Specify the item and use inventory or loose for each endpoint.");
  }
  if (!(hopperItemsPerHour(env) > 0) || !Number.isFinite(hopperItemsPerHour(env))) throw new Error("Check the hopper rate in the server profile.");

  const alternatives: Alternative[] = [];
  function compare(mode: string, from: TransportEnd, to: TransportEnd, constraints: string, parts: ComponentSpec<object>[] | string) {
    const route = { mode, input: from, output: to, constraints };
    alternatives.push(typeof parts === "string" ? { ...route, feasible: false, reasons: [parts] } : sizeRoute(route, parts, query, env));
  }
  const down = () => HopperLine({ length: 1, exit: "down" });
  const horizontal = distance ? [HopperLine({ length: distance })] : [];
  compare("hoppers", "inventory", "inventory", "Feed the first hopper. Keep the line unlocked.",
    rise > 0 ? "Hoppers cannot move items up." : [...Array.from({ length: -rise }, down), ...horizontal]);

  // For a rise of one, step down before the horizontal line to clear the second dropper.
  compare("dropper", "inventory", "inventory", "Push items into the lift. The rate assumes one item per wave.",
    rise < 1 || (rise === 1 && !distance) ? "Use a rise of at least two or leave room for a one-block approach step."
      : [...(rise === 1 ? [down()] : []), ...horizontal, DropperElevator({ height: Math.max(2, rise), item })]);

  // A dry joint or a still source as the last cell can strand items before the outlet.
  const pitchFor = (length: number) => [8, 7, 6, 5, 4].find(p => length % p >= 2);
  const pitch = pitchFor(distance);
  compare("flat", "loose", "loose", "Drop items into the first source. Supply a floor and receiver at the open end.",
    (rise !== 0 && rise !== -1) || !pitch ? "Needs a flowing exit on a level run or a gate one block down."
      : [FlatStream({ length: distance, pitch, gate: rise === -1, item })]);

  const joint = rise < 0 || distance === 7 ? "step" : distance % 8 === 0 ? "lichen" : "sign";
  const segments = joint === "step" ? distance / 7 : joint === "sign" ? (distance + 1) / 9 : distance / 8;
  compare("item-stream", "loose", "loose", "Feed aligned items on the seam. Collect both cells. The model uses a tested load, not saturation.",
    !Number.isInteger(segments) || segments < 1 || rise !== (joint === "step" ? 1 - segments : 0)
      ? "No exact fit: level lengths 8n or 9n−1, or 7n with n−1 steps down." : [ItemStream({ joint, segments })]);

  for (const exit of ["gate", "hopper"] as const) {
    // From the dry entry to the column: +1 z. The top run turns east. Its outlet is below the water.
    const gate = exit === "gate";
    const length = distance - (gate ? 4 : 3);
    const pitch = pitchFor(length);
    const height = rise + (gate ? 2 : 3);
    compare(`bubble-${exit}`, "loose", gate ? "loose" : "inventory",
      gate ? "Catch falling items below the gate. A single hopper can limit delivery." : "One top hopper must drain into a container.",
      height < 3 || !pitch ? `Needs a rise of at least ${gate ? 1 : 0} and a flowing inlet before the side exit (distance ≥ ${gate ? 6 : 5}).`
        : [FlatStream({ length, pitch, item }), BubbleLift({ height, entry: "joint", exit, item })]);
  }
  const viable = alternatives.filter((o): o is TransportOption => o.feasible)
    .sort((a, b) => a.blocks - b.blocks || a.lanes - b.lanes);
  return {
    query: { perHour, distance, rise, item, input, output, maxLanes, maxBlocks, environment: env.id },
    best: viable[0] ?? null, alternatives,
    assumptions: [
      "Fewest placed blocks, then fewest lanes. Each lane needs an independent feed and receiver.",
      "Excludes endpoint equipment, obstacles and spacing between lanes. Check the actual port offsets.",
      "Loose items need collection. Lane capacities are model limits. Test the complete route under load.",
      "Server timings cover reference fixtures only. Server time for the planned lanes is unknown.",
      ...env.notes,
    ],
  };
}
