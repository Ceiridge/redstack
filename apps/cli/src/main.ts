#!/usr/bin/env node
/**
 * redstack – command line
 *
 *   redstack check   <module.js>               static checks (incl. block states and materials)
 *   redstack flow    <module.js>               flow model
 *   redstack build   <module.js> -o <file>     schematic (.litematic / .schem)
 *   redstack render  <module.js> -o <file>     picture (.svg) or viewer (.html, 3D if assets exist)
 *   redstack all     <module.js> -o <file>     all of the above
 *   redstack inspect <file.litematic> [-o x.html] [--report r.json]   analyse an existing schematic (with a test report: its findings in place)
 *   redstack test    <scenarios.js> [name...] [--backend fabric|horizon|mc-tick] [--parallel n] [--converge]
 *                                              in-game scenarios (see test-command.ts)
 *   redstack economy <module.js> [--prices f.json] [--fee 0.05] [--ms-per-tick n]
 *                                              in and out per hour, build cost, break-even, profit
 *   redstack probe   <scenarios.js> <name...> [--at t1,t2]   a mechanism experiment in seconds: blocks and items after n ticks
 *   redstack shrink  <scenarios.js> <name> [--ticks n] [--tolerance x] [--all]   removes blocks the test does not need
 *   redstack squeeze <scenarios.js> <name> [name...] [--fixed id,id] [--static] [--tolerance x]   moves parts closer while checks and tests pass
 *   redstack compare <a.js[#export]> <b.js[#export]> … [--market sheet.csv]   candidates side by side: profit, build cost, blocks, box
 *   redstack search <scenarios.js> <names...|--all> --item id [--backend id] [--min-rate n] [--max-footprint n] [--rank rate|footprint|mspt] [--limit n]
 *   redstack compare-reports <before.report.json> <after.report.json> [--tolerance x]   rates, server time and ground items
 *   redstack release <module.js[#export]> [scenario...] -o <dir> [--backend fabric|mc-tick] [--data-version n] [--palette name] [--decor]
 *                    [--scenarios file.js] [--ticks n]   ready to publish? checks, game tests, schematic round trip, viewer (see release-command.ts)
 *   redstack market <sheet|values|crafts|chains|item> [--market sheet.csv] [--top] [--automatic] [--all]   item values through every recipe (see market-command.ts)
 *   redstack optimize <plan.json>              which farms how often at which AFK spot (see optimize-command.ts)
 *
 * Options: --format litematic|schem, --data-version <n>, --json, --rotation <0-3>, --title <text>, --no-3d,
 *          --palette <deepslate|timber|quartz|none> (check/build/render/all: the look; it never changes how the farm works)
 *          --decor  (with a palette: a framed floor, lanterns and a trim on the front face where people look, at most 10 % more blocks)
 *
 * A module's default export is an Assembly, a component (type or spec), or a
 * function returning one of those.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  Assembly,
  type ResolvedAssembly,
  type SchematicFormat,
  type Vec3,
  billOfMaterials,
  bounds,
  formatBlock,
  formatDiagnostic,
  hasErrors,
  runChecks,
} from "@redstack/core";
import { FabricCarpetBackend } from "@redstack/backend-fabric";
import { analyzeFlow, formatFlowReport } from "@redstack/flow";
import { formatOf, nativeDataVersion, nucleationWriter, registry, schematicComponent } from "@redstack/nucleation";
import { type TestReport, reportDiagnostics } from "@redstack/testing";
import { toSvg, toVizModel } from "@redstack/viz";
import { economyCommand } from "./economy-command.js";
import { marketCommand } from "./market-command.js";
import { probeCommand } from "./probe-command.js";
import { shrinkCommand } from "./shrink-command.js";
import { squeezeCommand } from "./squeeze-command.js";
import { compareCommand } from "./compare-command.js";
import { compareReportsCommand } from "./compare-reports-command.js";
import { searchCommand } from "./search-command.js";
import { optimizeCommand } from "./optimize-command.js";
import { exitCode, releaseCommand } from "./release-command.js";
import { testCommand } from "./test-command.js";
import { checkOptions, loadAssembly, testSummary, toAssembly, viewer } from "./assembly-io.js";

/** A module's `settleContext` export: the whole build that the exported slice is cut from (see `settled`) */
async function settleContext(target: string): Promise<ResolvedAssembly | undefined> {
  // A target may name an export: module.js#name
  const path = target.split("#")[0]!;
  const mod = (await import(pathToFileURL(resolve(path)).href)) as { settleContext?: unknown };
  return mod.settleContext instanceof Assembly ? mod.settleContext.resolve() : undefined;
}

function usage(): never {
  console.error(
    "usage: redstack <check|flow|build|render|all|inspect|test|economy|optimize|market|probe|shrink|squeeze|compare|search|compare-reports|release> <module.js|file|market command> [-o file] [--format litematic|schem] [--data-version n] [--rotation n] [--title text] [--no-3d] [--palette name|none] [--decor] [--settle] [--json] [--prices file.json] [--fee x] [--ms-per-tick n] [--report test.report.json] [--market sheet.csv] [--top] [--automatic] [--all] [--limit n] [--scenarios file.js] [--ticks n] [--fixed id,id] [--static]",
  );
  process.exit(2);
}

/**
 * The assembly with every block as the game settles it: built on the Fabric test server with block updates, run
 * 200 ticks with the levers as saved, read back (dust connections and power, repeater, torch and comparator states,
 * flowing water). Container contents and other block-entity data stay as designed.
 */
async function settled(a: ResolvedAssembly, context?: ResolvedAssembly): Promise<ResolvedAssembly> {
  const password = process.env["REDSTACK_RCON_PASSWORD"];
  if (!password) throw new Error("--settle needs the Fabric test server: REDSTACK_RCON_PASSWORD is not set.");
  const backend = new FabricCarpetBackend({
    host: process.env["REDSTACK_RCON_HOST"] ?? "127.0.0.1",
    port: Number(process.env["REDSTACK_RCON_PORT"] ?? 25575),
    password,
    log: (m) => console.error(m),
    worldDir: process.env["REDSTACK_WORLD_DIR"] ?? resolve("../redstack-server/server/world/dimensions/minecraft/overworld"),
  });
  // A slice of a larger build (an extension piece) settles inside that build: alone, its cut edges would leak
  // water and lose dust connections. Its own cells take their states from the whole.
  const all = await backend.settle(context ?? a);
  const own = new Set([...a.blocks.keys(), ...a.clear.keys()]);
  for (const b of a.blocks.values()) {
    if (b.block.id !== "minecraft:water" && b.block.props["waterlogged"] !== true) continue;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) own.add([b.pos[0] + d[0]!, b.pos[1] + d[1]!, b.pos[2] + d[2]!].join(","));
  }
  const states = context ? new Map([...all].filter(([k]) => own.has(k))) : all;
  const blocks = new Map(a.blocks);
  let changed = 0;
  let added = 0;
  const gone: string[] = [];
  for (const [k, st] of states) {
    const before = a.blocks.get(k);
    const pos = k.split(",").map(Number) as unknown as Vec3;
    if (!st) {
      if (before) { blocks.delete(k); gone.push(`${before.block.id.replace("minecraft:", "")} at (${k})`); }
      continue;
    }
    // A clock saved running may be caught mid-pulse: moving parts stay as designed (no piston heads, pistons
    // retracted, droppers and crafters untriggered)
    if (/^minecraft:(piston_head|moving_piston)$/.test(st.id)) {
      if (!before) blocks.delete(k);
      continue;
    }
    const same = before && before.block.id === st.id;
    const keep = same ? { ...(before.block.items ? { items: before.block.items } : {}), ...(before.block.data ? { data: before.block.data } : {}) } : {};
    const props: Record<string, string | number | boolean> = { ...st.props };
    if (same) for (const p of ["extended", "triggered", "crafting"]) if (p in before.block.props) props[p] = before.block.props[p]!;
    const block = { id: st.id, props, ...keep, ...(st.data && { data: { ...keep.data, ...st.data } }) };
    if (!before) added++;
    else if (formatBlock(before.block) !== formatBlock(block)) changed++;
    blocks.set(k, { pos, block, instanceId: before?.instanceId ?? a.name });
  }
  console.error(`settled: ${changed} block states changed, ${added} blocks added (flowing water), ${gone.length} gone${gone.length ? `: ${gone.slice(0, 8).join(", ")}` : ""}`);
  return { ...a, blocks };
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
      format: { type: "string", default: "litematic" },
      "data-version": { type: "string" },
      json: { type: "boolean", default: false },
      rotation: { type: "string", default: "0" },
      title: { type: "string" },
      "no-3d": { type: "boolean", default: false },
      settle: { type: "boolean", default: false },
      prices: { type: "string" },
      backend: { type: "string" },
      parallel: { type: "string" },
      converge: { type: "boolean", default: false },
      fee: { type: "string" },
      "ms-per-tick": { type: "string" },
      report: { type: "string" },
      market: { type: "string" },
      top: { type: "boolean", default: false },
      automatic: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      trading: { type: "boolean", default: false },
      limit: { type: "string" },
      item: { type: "string" },
      "min-rate": { type: "string" },
      "max-footprint": { type: "string" },
      rank: { type: "string" },
      at: { type: "string" },
      ticks: { type: "string" },
      tolerance: { type: "string" },
      palette: { type: "string" },
      decor: { type: "boolean", default: false },
      scenarios: { type: "string" },
      fixed: { type: "string" },
      static: { type: "boolean", default: false },
    },
  });
  const [cmd, target, ...rest] = positionals;
  const commands = ["check", "flow", "build", "render", "all", "inspect", "test", "economy", "optimize", "market", "probe", "shrink", "squeeze", "compare", "search", "compare-reports", "release"];
  if (!cmd || !target || !commands.includes(cmd)) usage();
  if (cmd === "search" || cmd === "compare-reports") {
    const ok = cmd === "search" ? await searchCommand(target, rest, values) : compareReportsCommand([target, ...rest], values);
    process.exitCode = ok ? 0 : 1;
    return;
  }
  const with3d = !values["no-3d"];
  // Findings of an in-game test, shown where they happened
  const testReport = values.report ? (JSON.parse(readFileSync(resolve(values.report), "utf8")) as TestReport) : undefined;
  const testDiags = testReport ? reportDiagnostics(testReport) : [];
  // The report's result for the viewer's headline
  const test = testReport ? testSummary(testReport) : undefined;

  if (cmd === "test") {
    const passed = await testCommand(target, rest, {
      json: values.json ?? false,
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      parallel: Number(values.parallel ?? 1),
      converge: values.converge ?? false,
    });
    process.exit(passed ? 0 : 1);
  }

  if (cmd === "compare") {
    const palette = values.palette === undefined ? undefined : values.palette === "none" ? null : values.palette;
    const candidates = [];
    for (const t of [target, ...rest]) {
      const a = (await loadAssembly(t)).resolve({ ...(palette === undefined ? {} : { palette }), ...(values.decor ? { decor: true } : {}) });
      candidates.push({ name: t.replace(/^.*[\\/]/, "").replace(/\.js(?=#|$)/, ""), assembly: a });
    }
    await compareCommand(candidates, {
      json: values.json ?? false,
      ...(values.prices ? { prices: values.prices } : {}),
      ...(values.market ? { market: values.market } : {}),
      top: values.top ?? false,
      ...(values.fee ? { fee: Number(values.fee) } : {}),
    });
    return;
  }

  if (cmd === "release") {
    if (values.palette === "none") throw new Error("release: --palette none is the default build; leave --palette out.");
    const dataVersion = values["data-version"] === undefined ? undefined : Number(values["data-version"]);
    if (dataVersion !== undefined && !Number.isInteger(dataVersion)) throw new Error("--data-version: a whole number, e.g. 4790 for Minecraft 26.1.2.");
    const result = await releaseCommand(target, rest, {
      outDir: values.out ?? "out/release",
      ...(values.backend ? { backend: values.backend } : {}),
      ...(dataVersion !== undefined ? { dataVersion } : {}),
      ...(values.palette ? { palette: values.palette } : {}),
      decor: values.decor ?? false,
      ...(values.scenarios ? { scenarios: values.scenarios } : {}),
      ...(values.ticks ? { ticks: Number(values.ticks) } : {}),
      with3d,
      json: values.json ?? false,
    });
    process.exit(exitCode(result.status));
  }

  if (cmd === "shrink") {
    const passed = await shrinkCommand(target, rest[0], {
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      ...(values.ticks ? { ticks: Number(values.ticks) } : {}),
      ...(values.tolerance ? { tolerance: Number(values.tolerance) } : {}),
      all: values.all ?? false,
    });
    process.exit(passed ? 0 : 1);
  }

  if (cmd === "squeeze") {
    const passed = await squeezeCommand(target, rest, {
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      ...(values.tolerance ? { tolerance: Number(values.tolerance) } : {}),
      ...(values.fixed ? { fixed: values.fixed.split(",").map((x) => x.trim()).filter(Boolean) } : {}),
      staticOnly: values.static ?? false,
    });
    process.exit(passed ? 0 : 1);
  }

  if (cmd === "probe") {
    await probeCommand(target, rest, { ...(values.at ? { at: values.at } : {}), json: values.json ?? false });
    return;
  }

  if (cmd === "market") {
    await marketCommand(target, rest, {
      ...(values.market ? { market: values.market } : {}),
      ...(values.out ? { out: values.out } : {}),
      top: values.top ?? false,
      automatic: values.automatic ?? false,
      all: values.all ?? false,
      trading: values.trading ?? false,
      limit: Number(values.limit ?? 30),
      json: values.json ?? false,
    });
    return;
  }

  if (cmd === "optimize") {
    await optimizeCommand(target, loadAssembly, values.json ?? false);
    return;
  }

  if (cmd === "inspect") {
    const name = basename(target).replace(/\.[^.]+$/, "");
    const Imported = schematicComponent({ name, bytes: new Uint8Array(readFileSync(target)), format: formatOf(target) });
    const resolved = toAssembly(Imported, name).resolve();
    const { min, max } = bounds(resolved);
    const diags = [...runChecks(resolved, checkOptions(resolved)).filter((d) => d.code !== "possible-crosstalk"), ...testDiags];
    const bom = billOfMaterials(resolved);
    if (values.json) console.log(JSON.stringify({ size: [0, 1, 2].map((k) => max[k]! - min[k]! + 1), blocks: resolved.blocks.size, bom, diagnostics: diags }, null, 2));
    else {
      console.log(`${name}: ${max[0] - min[0] + 1} × ${max[1] - min[1] + 1} × ${max[2] - min[2] + 1} (x × y × z), ${resolved.blocks.size} blocks`);
      for (const b of bom) console.log(`  ${String(b.count).padStart(5)}  ${b.id.replace("minecraft:", "")}`);
      for (const d of diags) console.log(formatDiagnostic(d));
    }
    if (values.out) {
      const out = resolve(values.out);
      mkdirSync(dirname(out), { recursive: true });
      const m = toVizModel(resolved, undefined, diags, { registry });
      writeFileSync(out, out.endsWith(".svg") ? toSvg(m, { rotation: Number(values.rotation), ...(values.title ? { title: values.title } : {}) }) : viewer(resolved, m, with3d));
      console.log(`Viewer: ${out}`);
    }
    return;
  }

  const palette = values.palette === undefined ? undefined : values.palette === "none" ? null : values.palette;
  const assembly = (await loadAssembly(target)).resolve({ ...(palette === undefined ? {} : { palette }), ...(values.decor ? { decor: true } : {}) });
  const diags = runChecks(assembly, checkOptions(assembly));
  const flow = analyzeFlow(assembly);
  const allDiags = [...diags, ...flow.diagnostics];
  const model = (build = assembly) => toVizModel(build, flow, [...allDiags, ...testDiags], { registry, buildSource: assembly, ...(test ? { test } : {}) });

  if (cmd === "check" || cmd === "all") {
    if (values.json) console.log(JSON.stringify(allDiags, null, 2));
    else {
      console.log(`${assembly.name}: ${assembly.instances.size} instances, ${assembly.blocks.size} blocks (${assembly.env.name})`);
      for (const d of allDiags) console.log(formatDiagnostic(d));
      if (allDiags.length === 0) console.log("No findings.");
    }
  }
  if (cmd === "flow" || cmd === "all") {
    console.log(values.json ? JSON.stringify({ ...flow, ports: Object.fromEntries(flow.ports), bases: [...flow.bases] }, null, 2) : formatFlowReport(flow));
  }
  if (cmd === "economy") {
    await economyCommand(assembly, flow, {
      json: values.json ?? false,
      ...(values.prices ? { prices: values.prices } : {}),
      ...(values.market ? { market: values.market } : {}),
      top: values.top ?? false,
      ...(values.fee ? { fee: Number(values.fee) } : {}),
      ...(values["ms-per-tick"] ? { msPerTick: Number(values["ms-per-tick"]) } : {}),
    });
    return;
  }
  if (cmd === "render") {
    if (!values.out) usage();
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      out.endsWith(".html")
        ? values.settle
          ? await (async () => {
              const s = await settled(assembly, await settleContext(target));
              return viewer(s, model(s), with3d);
            })()
          : viewer(assembly, model(), with3d)
        : toSvg(model(), { rotation: Number(values.rotation), ...(values.title ? { title: values.title } : {}) }),
    );
    console.log(`Rendered: ${out}`);
    return;
  }
  if (hasErrors(allDiags)) {
    console.error("Errors found – no file written.");
    process.exit(1);
  }
  if (cmd === "build" || cmd === "all") {
    if (!values.out) usage();
    const format = values.format as SchematicFormat;
    const dv = values["data-version"] ? Number(values["data-version"]) : undefined;
    // --settle: the blocks as the game settles them (dust shapes and power, flowing water), from the Fabric server
    const written = values.settle ? await settled(assembly, await settleContext(target)) : assembly;
    const root = written.instances.get(written.name)?.template;
    const guide = root?.locatedNotes?.some((note) => note.step) ? root.notes : undefined;
    const res = nucleationWriter.write(written, {
      format,
      ...(dv !== undefined ? { targetDataVersion: dv } : {}),
      author: "redstack",
      description: guide
        ? ["Open the matching HTML viewer for block notes.", ...guide.map((text, i) => `${i + 1}. ${text}`)].join("\n")
        : `Generated by redstack. Component status: ${[...new Set([...assembly.instances.values()].map((i) => i.template.status))].join(", ")}`,
    });
    const out = resolve(values.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, res.bytes);
    console.log(`Written: ${out} (${res.bytes.length} bytes, data version ${dv ?? nativeDataVersion()})`);
    for (const l of res.losses) console.warn(`Lost in conversion: ${l}`);
    if (cmd === "all") {
      const base = out.replace(/\.[^.]+$/, "");
      const viz = model(written);
      writeFileSync(`${base}.viz.json`, JSON.stringify(viz, null, 2));
      writeFileSync(`${base}.html`, viewer(written, viz, with3d));
      console.log(`Viewer: ${base}.html`);
    }
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
