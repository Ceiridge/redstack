import {
  B, DIR_VECTORS, M, type Assembly, type AssemblyOptions, type Diagnostic, type PortRef,
  type ResolvedAssembly, type Rotation, type Vec3, add, assembly, behaviourOf, bounds, component,
  downstream, eq, groupCells, hopperItemsPerHour, interfaces, key, operatorSpot, rotateVec, runChecks, sub, useAim, withDefault,
} from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { mechanicsFor } from "@redstack/mechanics";
import { Chest } from "./logistics.js";

const { up, down, north, east, south, west } = DIR_VECTORS;
const turns = [0, 1, 2, 3] as const;

/** Origin: air over the hopper. The player faces north from two cells south. */
export const OperatorDrop = component({
  name: "OperatorDrop", status: "game-tested",
  params: { item: "minecraft:moss_block", perHour: 3600, leverLeft: false },
}, (c, { item, perHour, leverLeft }) => {
  mechanicsFor(c.env.minecraft).itemFacts(item);
  if (!Number.isFinite(perHour) || !(perHour > 0 && perHour <= hopperItemsPerHour(c.env))) {
    throw new Error(`Use a positive supply up to ${hopperItemsPerHour(c.env)}/h per receiver.`);
  }
  const bowl = c.block(B.hopper().outputTo("north").with({ enabled: false })).at(down);
  const side = leverLeft ? "west" : "east";
  const support = c.block(M.support).nextTo(bowl, side);
  const lever = c.block(B.of("lever", { face: "floor", powered: true })).above(support);
  const back = c.block(M.window).inFrontOf(bowl.up);
  const sign = c.block(M.frame).above(back);
  const guard = c.block(M.window).nextTo(bowl, leverLeft ? "east" : "west");
  c.block(M.window).above(guard);
  c.block(M.window).behind(bowl);
  // No suction from below while paused. Reserve both the throw and the diagonal click.
  c.keepClear(bowl.down, bowl.up, lever.up);
  for (const p of [bowl.neighbor("south"), support.neighbor("south")]) {
    const feet = add(p, up);
    c.keepClear(feet, add(feet, up));
  }
  c.label(bowl, item, { frame: { at: sign.neighbor("south"), facing: "south" } });
  c.note(`Switch the lever off before throwing ${item} toward the frame. Switch it on to pause intake.`, lever);
  c.group("consoleLever", lever);
  c.group("consoleDrop", bowl.up);
  c.group("consoleBack", sign);
  c.contract({ startup: "Release the receiver before loading.", full: "spill", endpoints: {
    consoleLever: { role: "control", startPowered: false }, consoleDrop: { role: "intake", item },
  } });
  c.output("out", bowl.neighbor("north"), { item, external: true,
    rate: { perHour, basis: "estimate", note: "Average hand supply with the receiver unlocked." } });
});

/** Leave both the lid and the chest click free. The frame hangs on the backboard. */
export const OperatorCounter = component({
  name: "OperatorCounter", status: "game-tested", params: { item: "minecraft:bone_meal" },
}, (c, { item }) => {
  const { maxStackSize } = mechanicsFor(c.env.minecraft).itemFacts(item);
  const chest = c.add(Chest, { item, stackSize: maxStackSize }).at([0, 0, 0]).internal();
  const post = c.block(M.frame).at(north);
  c.block(M.frame).above(post);
  const sign = c.block(M.frame).above(post, 2);
  c.keepClear(up);
  c.label([0, 0, 0], item, { frame: { at: sign.neighbor("south"), facing: "south" } });
  c.note(`Collect ${item} here before the chest fills.`, [0, 0, 0]);
  c.group("consoleChest", [0, 0, 0]);
  // The child chest owns the delivery slots. Do not count them twice.
  c.contract({ startup: "Leave space for delivery in the chest.", full: "hold",
    endpoints: { consoleChest: { role: "probe", item } } });
  c.expose("in", chest.port("in"));
});

export interface OperatorLayout {
  operator: Vec3;
  drop: Vec3;
  chest: Vec3;
  /** Clockwise turns from north, looking from the operator toward each bay. */
  dropTurn: Rotation;
  chestTurn: Rotation;
  leverLeft: boolean;
}

export interface OperatorRequest extends AssemblyOptions {
  input: { item: string; perHour: number };
  output: string;
  entry: Vec3;
  /** Inclusive rectangle of possible feet positions on the entrance level. */
  stands: { min: Vec3; max: Vec3 };
  reach?: number;
  maxWalk?: number;
  maxSize?: Vec3;
  standingSpace?: readonly [number, number];
  weights?: { footprint?: number; hoppers?: number; walk?: number; reach?: number };
  /** Build the surrounding site and connect the receiver to the counter through the machine. */
  build: (f: Assembly, layout: OperatorLayout & { from: PortRef; to: PortRef }) => void;
}

function* placements({ stands: { min, max }, entry, reach = 4.5, maxWalk = 16, standingSpace = [1, 1], weights = {} }: OperatorRequest) {
  if (![...min, ...max, ...entry].every(Number.isSafeInteger) || min[1] !== entry[1] || max[1] !== entry[1] ||
      min.some((n, i) => n > max[i]!) || (max[0] - min[0] + 1) * (max[2] - min[2] + 1) > 64 ||
      !Number.isSafeInteger(maxWalk) || maxWalk < 0 || maxWalk > 64 ||
      !standingSpace.every(n => Number.isSafeInteger(n) && n > 0 && n <= 16) ||
      !(reach > 0 && reach <= 4.5) || !Object.values(weights).every(n => Number.isFinite(n) && n >= 0)) {
    throw new Error("Use 1–64 level stand cells and 0–64 steps. Check space (1–16), reach (0–4.5] and nonnegative weights.");
  }
  for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
    const operator: Vec3 = [x, entry[1], z];
    if (Math.abs(x - entry[0]) + Math.abs(z - entry[2]) > maxWalk) continue;
    for (const dropTurn of turns) for (const chestTurn of turns) {
      if (dropTurn === chestTurn) continue;
      const drop = add(operator, rotateVec([0, 0, -2], dropTurn));
      for (let distance = 1; Math.hypot(distance, 1.62 - 0.5) <= reach; distance++) {
        const chest = add(operator, rotateVec([0, 0, -distance], chestTurn));
        for (const leverLeft of [false, true]) yield { operator, drop, chest, dropTurn, chestTurn, leverLeft };
      }
    }
  }
}

/** Find a shortest level walk around the installed machine. Never pave over its reservations. */
function aisle(a: ResolvedAssembly, { operator, drop }: OperatorLayout, { entry, maxWalk = 16, standingSpace = [1, 1] }: OperatorRequest) {
  const floor = new Map<string, Vec3>();
  const frames = new Set(a.frames?.map(f => key(f.at)));
  const fits = (p: Vec3) => {
    if (Math.abs(p[0] - drop[0]) <= 1 && Math.abs(p[2] - drop[2]) <= 1) return false;
    const base = key(add(p, down));
    const block = a.blocks.get(base);
    return !frames.has(base) && !a.clear.has(base) && (!block || (!eq(p, operator) && behaviourOf(block.block.id))) &&
      [p, add(p, up)].every(q => !a.blocks.has(key(q)) && !frames.has(key(q)) && !a.clear.has(key(q)));
  };
  const reserve = (p: Vec3) => floor.set(key(p), p);
  for (let x = 0; x < standingSpace[0]; x++) for (let z = 0; z < standingSpace[1]; z++) {
    const p = add(operator, [x, 0, z]);
    if (!fits(p)) throw new Error(`Clear the standing area at ${key(p)}.`);
    reserve(p);
  }
  const previous = new Map<string, Vec3 | undefined>([[key(entry), undefined]]);
  const queue = [{ p: entry, steps: 0 }];
  for (const { p, steps } of queue) {
    if (!fits(p)) continue;
    if (eq(p, operator)) {
      for (let q: Vec3 | undefined = p; q; q = previous.get(key(q))) reserve(q);
      return { cells: [...floor.values()], steps };
    }
    if (steps === maxWalk) continue;
    for (const d of [north, east, south, west]) {
      const q = add(p, d);
      if (previous.has(key(q)) || steps + 1 + Math.abs(q[0] - operator[0]) + Math.abs(q[2] - operator[2]) > maxWalk) continue;
      previous.set(key(q), p);
      queue.push({ p: q, steps: steps + 1 });
    }
  }
  throw new Error(`Clear a two-block-high walk from ${key(entry)} to ${key(operator)} within ${maxWalk} steps.`);
}

class RejectedLayout extends Error {
  constructor(readonly finding: Diagnostic) { super(finding.message); }
}

function evaluate(name: string, request: OperatorRequest, layout: OperatorLayout) {
  const { input, output, entry, standingSpace, reach, weights = {} } = request;
  const { operator, drop, chest, dropTurn, chestTurn, leverLeft } = layout;
  const f = assembly(name, f => {
    const receiver = f.add(OperatorDrop, { ...input, leverLeft }).rotated(dropTurn).at(drop);
    const counter = f.add(OperatorCounter, { item: output }).rotated(chestTurn).at(chest);
    const step = rotateVec(north, chestTurn);
    for (let p = add(operator, step); !eq(p, chest); p = add(p, step)) {
      f.keepClear(p, add(p, up));
    }
    f.group("consoleTile", operator);
    f.viewpoint(operator, "operator");
    f.contract({ startup: "Stand on the marked tile. Switch the lever off before throwing stock.", full: "spill",
      endpoints: { consoleTile: { role: "operator" } } });
    request.build(f, { ...layout, from: receiver.port("out"), to: counter.port("in") });
    if (request.maxSize) f.layout({ ...f.layoutLimits, maxSize: request.maxSize });
  }, request);
  const site = f.resolve();
  const initial = site.diagnostics.find(d => d.severity === "error");
  if (initial) throw new RejectedLayout(initial);
  const { cells, steps } = aisle(site, layout, request);
  f.group("consoleAisle", cells);
  for (const p of cells) {
    const base = add(p, down);
    if (!site.blocks.has(key(base))) f.block(eq(p, operator) ? withDefault(M.accent, "waxed_cut_copper") : M.floor).at(base);
    f.keepClear(p, add(p, up));
  }
  const a = f.resolve();
  const checks = runChecks(a, { mechanics: mechanicsFor(a.env.minecraft) });
  const error = checks.find(d => d.severity === "error" || (d.severity === "warning" &&
    ["hopper-locked", "blocked-hopper", "possible-crosstalk"].includes(d.code)));
  if (error) throw new RejectedLayout(error);
  const lever = groupCells(a, "consoleLever")[0]!;
  const controls = interfaces(a).flatMap(i => i.endpoints.flatMap(e =>
    e.spec.role === "control" || e.spec.role === "start" ? e.cells : []));
  const throwAim = add(groupCells(a, "consoleBack")[0]!, [0.5, 0.35, 0.5]);
  const chestAim = add(chest, [0.5, 0.5, 0.5]);
  const preferred = operatorSpot(a, { entry, targets: [...controls, chest, { aim: throwAim }], reach, standingSpace, avoidPickup: [drop] });
  if (!eq(preferred, operator)) throw new Error(`Center the bays on the reachable tile at ${key(preferred)}.`);
  const source = a.blocks.get(key(add(drop, down)))!.instanceId;
  const sink = a.blocks.get(key(chest))!.instanceId;
  const flow = analyzeFlow(a);
  const flowError = flow.diagnostics.find(d => d.severity === "error");
  if (flowError) throw new RejectedLayout(flowError);
  const delivery = flow.ports.get(`${sink}.in`);
  const rate = delivery?.items[output] ?? 0;
  if (!downstream(a, source, ["out"]).has(sink) || !(rate > 0) || delivery?.totalPerHour !== rate) {
    throw new Error(`Connect the receiver to the ${output} chest through the machine.`);
  }
  const { min, max } = bounds(a);
  const size = add(sub(max, min), [1, 1, 1]);
  const footprint = size[0] * size[2];
  const hoppers = [...a.blocks.values()].filter(b => b.block.id === "minecraft:hopper").length;
  const eye = add(operator, [0.5, 1.62, 0.5]);
  const aims = [throwAim, chestAim, ...controls.map(p => useAim(a, p, operator))];
  const farthest = Math.max(...aims.map(p => Math.hypot(...sub(p, eye))));
  const score = footprint * (weights.footprint ?? 1) + hoppers * (weights.hoppers ?? 5) +
    steps * (weights.walk ?? 1) + farthest * (weights.reach ?? 1);
  const summary = { ...layout, lever, controls, chestAim, throwAim, steps, size, footprint, hoppers, farthest, score, blocks: a.blocks.size, rate };
  return { design: f, summary, warnings: [...checks, ...flow.diagnostics].filter(d => d.severity === "warning") };
}

/** Rank complete, routed builds. Keep only the winning assembly in memory. */
export function operatorConsole(name: string, request: OperatorRequest) {
  type Candidate = ReturnType<typeof evaluate>;
  const ranked: Candidate["summary"][] = [];
  const rejected: (Diagnostic & { layout: OperatorLayout })[] = [];
  let best: Candidate | undefined;
  for (const layout of placements(request)) {
    try {
      const candidate = evaluate(name, request, layout);
      ranked.push(candidate.summary);
      if (!best || candidate.summary.score < best.summary.score) best = candidate;
    } catch (e) {
      if (e instanceof RejectedLayout) rejected.push({ ...e.finding, layout });
      else rejected.push({ layout, severity: "error", code: "operator-layout", at: layout.operator,
        message: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!best) throw new Error(`${name}: no feasible console. Check walk and reach. ${[...new Set(rejected.map(d => d.message))].slice(0, 3).join(" ")}`);
  ranked.sort((a, b) => a.score - b.score);
  return { ...best.summary, design: best.design, warnings: best.warnings, ranked, rejected };
}
