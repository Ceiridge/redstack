/**
 * Shrinking a design by test: remove blocks one at a time and keep each removal only while the scenario still
 * passes with the same output. A smaller farm is faster to build; this finds blocks that do nothing for the result,
 * measured rather than assumed.
 *
 * What a test cannot see, and how shrink deals with it (first run on the pumpkin carving station, 2026-12-12):
 * - A block that guards against a rare event (an item drifting off a plate once an hour). Components mark such
 *   blocks with `c.essential(...)`; they are never tried.
 * - Supports: a comparator placed by command floats on air, but a player cannot place it there. A removal that adds
 *   a static-check finding (e.g. `unsupported`) is refused without a game run.
 * - The floor under the AFK player: the test backend puts glass there when the design has none. It is kept.
 * - Events later than a short trial (the first tool swap after 3,800 game ticks): trials run as long as the
 *   scenario by default, and the full scenario confirms the result.
 */

import { type ResolvedAssembly, REDSTONE_RELEVANT, type Vec3, add, blockEntitySnbt, key, rotateVec, runChecks } from "@redstack/core";
import type { Scenario, TestBackend, TestReport } from "./index.js";

export interface ShrinkOptions {
  /** A measured item may fall at most this share below the baseline (default 0.02) */
  readonly tolerance?: number;
  /** Also try redstone components and blocks with contents (default: only plain blocks) */
  readonly all?: boolean;
  /**
   * Game ticks per trial run (default: the scenario's duration, so later events such as a tool swap are covered).
   * Trials run once; the confirmation runs as the scenario says.
   */
  readonly trialTicks?: number;
  readonly log?: (message: string) => void;
}

export interface ShrinkResult {
  readonly baseline: TestReport;
  /** Blocks the scenario did not need, in the design's coordinates */
  readonly removed: ReadonlyArray<{ readonly pos: Vec3; readonly id: string; readonly instanceId: string }>;
  /** Blocks it needed: the trial without them failed or delivered less */
  readonly kept: ReadonlyArray<{ readonly pos: Vec3; readonly id: string; readonly why: string }>;
  /** Blocks not tried, with the reason the design gives */
  readonly essential: ReadonlyArray<{ readonly pos: Vec3; readonly reason: string }>;
  /** The full scenario on the shrunk design */
  readonly confirmation: TestReport;
  readonly blocksBefore: number;
  readonly blocksAfter: number;
}

/** Plain blocks only by default: no redstone, no contents, no block entity. */
function candidate(id: string, hasEntityData: boolean, all: boolean): boolean {
  if (all) return true;
  const name = id.replace(/^minecraft:/, "");
  if (REDSTONE_RELEVANT.has(id) || REDSTONE_RELEVANT.has(name) || hasEntityData) return false;
  return !/(chest|barrel|shulker_box|hopper|furnace|smoker|sculk|bulb|pressure_plate|_rail$|rail$)/.test(name);
}

function without(a: ResolvedAssembly, cells: ReadonlySet<string>): ResolvedAssembly {
  return { ...a, blocks: new Map([...a.blocks].filter(([k]) => !cells.has(k))) };
}

export async function shrink(backend: TestBackend, scenario: Scenario, opts: ShrinkOptions = {}): Promise<ShrinkResult> {
  const tolerance = opts.tolerance ?? 0.02;
  const log = opts.log ?? (() => {});
  const a = scenario.assembly;
  const trial = (assembly: ResolvedAssembly): Scenario => ({
    ...scenario,
    assembly,
    repeats: 1,
    ...(opts.trialTicks ? { durationTicks: opts.trialTicks, sampleEveryTicks: Math.min(scenario.sampleEveryTicks, opts.trialTicks) } : {}),
  });

  const baseline = await backend.run(trial(a));
  if (!baseline.passed) throw new Error(`shrink: "${scenario.name}" fails on the full design; fix it first.`);
  const target = Object.entries(baseline.summary).filter(([item, s]) => item !== "*" && s.mean > 0);
  const fine = (r: TestReport): string | undefined => {
    if (!r.passed) return r.expectations.filter((e) => !e.passed).map((e) => `${e.expectation.type}: ${e.message}`).join("; ") || "failed";
    for (const [item, s] of target) {
      const now = r.summary[item]?.mean ?? 0;
      if (now < (1 - tolerance) * s.mean) return `${item}: ${now.toFixed(0)}/h instead of ${s.mean.toFixed(0)}/h`;
    }
    return undefined;
  };

  const essential = new Map<string, string>();
  for (const i of a.instances.values()) {
    for (const e of i.template.essential ?? []) essential.set(key(add(i.origin, rotateVec(e.at, i.rotation))), e.reason);
  }
  // The floor under the AFK player: without it the backend's glass platform would hide the loss
  const afk = scenario.world.afkSpot;
  if (afk) essential.set(key([afk[0], afk[1] - 1, afk[2]]), "the AFK player stands on it");
  // A removal must not add a static-check finding: a support a player needs to place something, a broken route …
  const findings = (x: ResolvedAssembly) => new Set(runChecks(x).filter((d) => d.severity !== "info").map((d) => `${d.code}@${d.at ? key(d.at) : ""}`));
  const before = findings(a);
  const newFinding = (x: ResolvedAssembly) => [...findings(x)].find((f) => !before.has(f));

  const order = [...a.blocks.values()]
    .filter((b) => !essential.has(key(b.pos)) && candidate(b.block.id, blockEntitySnbt(b.block) !== "", opts.all ?? false))
    .sort((x, y) => y.pos[1] - x.pos[1] || x.pos[0] - y.pos[0] || x.pos[2] - y.pos[2]);

  const gone = new Set<string>();
  const removed: Array<{ pos: Vec3; id: string; instanceId: string }> = [];
  const kept: Array<{ pos: Vec3; id: string; why: string }> = [];
  for (const [n, b] of order.entries()) {
    const k = key(b.pos);
    const next = new Set([...gone, k]);
    const label = `${b.block.id.replace("minecraft:", "")} at (${b.pos.join(",")})`;
    const smaller = without(a, next);
    const finding = newFinding(smaller);
    if (finding) {
      kept.push({ pos: b.pos, id: b.block.id, why: `static check: ${finding}` });
      log(`[${n + 1}/${order.length}] keep ${label}: static check ${finding}`);
      continue;
    }
    const why = fine(await backend.run(trial(smaller)));
    if (why) {
      kept.push({ pos: b.pos, id: b.block.id, why });
      log(`[${n + 1}/${order.length}] keep ${label}: ${why}`);
    } else {
      gone.add(k);
      removed.push({ pos: b.pos, id: b.block.id, instanceId: b.instanceId });
      log(`[${n + 1}/${order.length}] remove ${label}`);
    }
  }

  const shrunk = without(a, gone);
  const confirmation = await backend.run({ ...scenario, assembly: shrunk });
  return {
    baseline,
    removed,
    kept,
    essential: [...essential].map(([k, reason]) => ({ pos: k.split(",").map(Number) as unknown as Vec3, reason })),
    confirmation,
    blocksBefore: a.blocks.size,
    blocksAfter: shrunk.blocks.size,
  };
}
