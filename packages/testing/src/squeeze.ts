/**
 * Squeezing a design by test: the static search (`squeezePlan` in @redstack/core) moves whole parts towards the
 * middle while the checks accept it; the game then decides. Only designs whose box got smaller are run, the smallest
 * first, and the first that passes every scenario with the same output wins. The result is a list of changes to the
 * design source (new `.at` positions, a layout box), because the source is the design.
 *
 * The scenarios are factories that take the variant (`(v) => scenario(design.resolve(v), …)`), so actions and
 * measured containers follow the moved parts.
 */

import { type DesignVariant, type SqueezePlan, type SqueezeStep, squeezeEdits, squeezePlan } from "@redstack/core";
import type { Scenario, TestBackend, TestReport } from "./index.js";

export interface SqueezeOptions {
  /** A measured item may fall at most this share below the baseline (default 0.02) */
  readonly tolerance?: number;
  /** Parts that must not move (child ids) */
  readonly fixed?: readonly string[];
  /** Rounds of the static search (default 40) */
  readonly maxSteps?: number;
  /** Plan only: no game runs */
  readonly staticOnly?: boolean;
  readonly log?: (message: string) => void;
}

export interface SqueezeTrial {
  readonly step: SqueezeStep;
  readonly passed: boolean;
  /** Why it failed: the first scenario that failed or delivered less */
  readonly why?: string;
  readonly reports: readonly TestReport[];
}

export interface SqueezeResult {
  readonly plan: SqueezePlan;
  /** The full scenarios on the design as written (none when there was nothing to test) */
  readonly baseline: readonly TestReport[];
  /** Game runs of the checkpoints, smallest box first, up to the first that passed */
  readonly trials: readonly SqueezeTrial[];
  /** The squeezed design that passed, as source changes; undefined if none did (or none was found) */
  readonly chosen?: { readonly step: SqueezeStep; readonly edits: readonly string[] };
}

/** Why a report is not as good as the baseline, or undefined if it is */
export function worseThan(baseline: TestReport, r: TestReport, tolerance: number): string | undefined {
  if (!r.passed) return r.expectations.filter((e) => !e.passed).map((e) => `${e.expectation.type}: ${e.message}`).join("; ") || "failed";
  for (const [item, s] of Object.entries(baseline.summary)) {
    if (item === "*" || s.mean <= 0) continue;
    const now = r.summary[item]?.mean ?? 0;
    if (now < (1 - tolerance) * s.mean) return `${item}: ${now.toFixed(0)}/h instead of ${s.mean.toFixed(0)}/h`;
  }
  return undefined;
}

/**
 * `scenarios[0]` is the one the static search builds the design from; all of them must pass on the squeezed design
 * with the output of the design as written. `backend` may be undefined only with `staticOnly`.
 */
export async function squeeze(backend: TestBackend | undefined, scenarios: ReadonlyArray<(v: DesignVariant) => Scenario>, opts: SqueezeOptions = {}): Promise<SqueezeResult> {
  const log = opts.log ?? (() => {});
  const tolerance = opts.tolerance ?? 0.02;
  const [main] = scenarios;
  if (!main) throw new Error("squeeze: name at least one scenario.");
  // A factory that ignores the variant would test the design as written every time
  for (const make of scenarios) {
    let ignored = true;
    try {
      make({ moves: { "\u0000squeeze-probe": [0, 0, 0] } });
    } catch {
      ignored = false;
    }
    if (ignored) throw new Error(`squeeze: the scenario factory ignores its argument. Make it (v) => scenario(design.resolve(v), …) (or pass v on with the look).`);
  }

  const plan = squeezePlan((v) => main(v).assembly, { ...(opts.fixed ? { fixed: opts.fixed } : {}), ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), log });
  if (opts.staticOnly || plan.checkpoints.length === 0) return { plan, baseline: [], trials: [] };
  if (!backend) throw new Error("squeeze: a game test needs a backend (or plan only with staticOnly).");

  const baseline: TestReport[] = [];
  for (const make of scenarios) {
    const s = make({});
    log(`baseline: ${s.name}`);
    const r = await backend.run(s);
    if (!r.passed) throw new Error(`squeeze: "${s.name}" fails on the design as written; fix it first.`);
    baseline.push(r);
  }
  const base = main({}).assembly;
  const trials: SqueezeTrial[] = [];
  for (const step of [...plan.checkpoints].reverse()) {
    const reports: TestReport[] = [];
    let why: string | undefined;
    for (const [n, make] of scenarios.entries()) {
      const s = make(step.variant);
      log(`box ${step.volume}: ${s.name}`);
      const r = await backend.run(s);
      reports.push(r);
      why = worseThan(baseline[n]!, r, tolerance);
      if (why) {
        why = `${s.name}: ${why}`;
        break;
      }
    }
    trials.push({ step, passed: !why, ...(why ? { why } : {}), reports });
    log(why ? `box ${step.volume} refused: ${why}` : `box ${step.volume} passed`);
    if (!why) return { plan, baseline, trials, chosen: { step, edits: squeezeEdits(base, step.variant) } };
  }
  return { plan, baseline, trials };
}
