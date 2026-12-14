/**
 * Loading designs from modules and writing the viewer: shared by the commands that take a module (check, render,
 * compare, release, …).
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Assembly, type CheckOptions, type ComponentSpec, type ComponentType, type ResolvedAssembly, isAssembly } from "@redstack/core";
import { MECHANICS_VERSIONS, mechanicsFor } from "@redstack/mechanics";
import { defaultResourcePackPath, loadThreeSources, meshGlb, registry } from "@redstack/nucleation";
import type { TestReport } from "@redstack/testing";
import { type TestSummary, toHtml, type toVizModel } from "@redstack/viz";
import { itemIcons } from "./item-icons.js";
import { compareReports } from "./compare-reports-command.js";

type Exported = Assembly | ComponentType<object> | ComponentSpec<object>;

export function toAssembly(x: Exported, name: string): Assembly {
  if (isAssembly(x)) return x;
  const a = new Assembly(name);
  a.add(x as ComponentType<object>);
  return a;
}

/** A module's default export, or a named one with `module.js#name` (a design, a component, or a function that makes one) */
export async function loadAssembly(target: string): Promise<Assembly> {
  if (target.startsWith("craft:")) return (await import("./craft-target.js")).craftTarget(target).default;
  const [path, name] = target.split("#") as [string, string | undefined];
  const mod = (await import(pathToFileURL(resolve(path)).href)) as Record<string, unknown>;
  if (name !== undefined && !(name in mod)) throw new Error(`${path} has no export "${name}". Exports: ${Object.keys(mod).join(", ")}.`);
  let d = name !== undefined ? mod[name] : mod["default"];
  if (typeof d === "function" && !("componentName" in d)) d = (d as () => unknown)();
  if (isAssembly(d) || (typeof d === "function" && "componentName" in d) || (typeof d === "object" && d !== null && "type" in d)) {
    return toAssembly(d as Exported, basename(path).replace(/\.[^.]+$/, "") + (name ? `#${name}` : ""));
  }
  throw new Error(`${target} is not an Assembly or a component.`);
}

/** Viewer HTML, with a textured 3D tab and item icons in the frames when the resource pack is available. */
export function viewer(resolved: ResolvedAssembly, model: ReturnType<typeof toVizModel>, with3d: boolean): string {
  const pack = defaultResourcePackPath();
  const items = [...new Set((resolved.frames ?? []).map((f) => f.item))];
  if (items.length && existsSync(pack)) model = { ...model, icons: itemIcons(readFileSync(pack), items) };
  if (!with3d || !resolved.blocks.size) return toHtml(model);
  const procedural = !existsSync(pack);
  if (procedural) console.warn('Using built-in 3D block models. Run "pnpm assets" for Minecraft textures.');
  const three = loadThreeSources();
  if (!three) console.warn('three.js is not in the cache: the 3D tab will load it from jsDelivr. Run "pnpm assets" to embed it.');
  return toHtml(model, { glb: meshGlb(resolved, { procedural }), ...(three ? { three } : {}) });
}

/** A test report's result for the viewer's headline */
export function testSummary(r: TestReport, baseline?: TestReport): TestSummary {
  const diff = baseline && compareReports(baseline, r);
  return {
    scenario: r.scenario,
    backend: r.backend,
    passed: r.passed,
    measuredOnly: !r.expectations.length,
    measuredPerHour: Object.fromEntries(Object.entries(r.summary).map(([item, s]) => [item, s.mean])),
    ticks: r.runs[0]?.ticks ?? 0,
    runs: r.runs.length,
    ...(diff ? { comparison: {
      before: diff.before,
      after: diff.after,
      rows: [
        ...diff.rates.map((s) => ({ label: `${s.item}/h`, before: s.before?.mean ?? null, after: s.after?.mean ?? null, change: s.deltaPerHour })),
        { label: "ms/tick", before: diff.before.msPerTick, after: diff.after.msPerTick, change: diff.deltaMsPerTick },
        { label: "Ground items/run", before: diff.before.groundItemsPerRun, after: diff.after.groundItemsPerRun, change: diff.deltaGroundItemsPerRun },
      ],
    } } : {}),
  };
}

/** Block registry and the game tables of the design's version (piston and pulse checks); without tables those checks are left out. */
export function checkOptions(a: ResolvedAssembly): CheckOptions {
  if (!MECHANICS_VERSIONS.includes(a.env.minecraft)) {
    console.error(`No mechanics tables for Minecraft ${a.env.minecraft} (have: ${MECHANICS_VERSIONS.join(", ")}): piston and pulse checks skipped. Generate them: docs/MECHANICS.md.`);
    return { registry };
  }
  return { registry, mechanics: mechanicsFor(a.env.minecraft) };
}
