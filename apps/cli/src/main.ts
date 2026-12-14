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
 *   redstack test    <scenarios.js> [name...] [--backend fabric|horizon|mc-tick] [--parallel n] [--converge] [--reuse --cache-env id]
 *   redstack catalog list|search|show [terms...]   component ports, rates, constraints and evidence
 *   redstack catalog transport [input] [output] --rate n --distance n [--rise n] [--max-lanes n]
 *   redstack repair <scenarios.js> <name> [alternatives...] [--probe stage=name] [--limit n]
 *   redstack interfaces <module.js>             inspect installed machine contracts
 *   redstack simulate <module.js|path.json> --ticks n   dynamic flow over one item network
 *                                              in-game scenarios (see test-command.ts)
 *   redstack economy <module.js> [--prices f.json] [--fee 0.05] [--ms-per-tick n]
 *                                              in and out per hour, build cost, break-even, profit
 *   redstack probe   <scenarios.js> <name...> [--at t1,t2]   a mechanism experiment in seconds: blocks and items after n ticks
 *   redstack shrink  <scenarios.js> <name> [--ticks n] [--tolerance x] [--all]   removes blocks the test does not need
 *   redstack squeeze <scenarios.js> <name> [name...] [--fixed id,id] [--static] [--tolerance x]   moves parts closer while checks and tests pass
 *   redstack compare <a.js[#export]> <b.js[#export]> … [--market sheet.csv]   candidates side by side: profit, build cost, blocks, box
 *   redstack search <scenarios.js> <names...|--all> --item id [--backend id] [--min-rate n] [--max-footprint n] [--max-blocks n] [--max-frames n] [--max-mspt n] [--rank rate|footprint|mspt|efficiency] [--limit n]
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
import { parseArgs } from "node:util";
import {
  type SchematicFormat,
  billOfMaterials,
  bounds,
  formatDiagnostic,
  hasErrors,
  interfaces,
  runChecks,
} from "@redstack/core";
import { schematicDescription, settled } from "./settle.js";
import { analyzeFlow, dynamicFlowFromAssembly, formatFlowReport, simulateFlow } from "@redstack/flow";
import { formatOf, nativeDataVersion, nucleationWriter, registry, schematicComponent } from "@redstack/nucleation";
import { reportDiagnostics } from "@redstack/testing";
import { toSvg, toVizModel } from "@redstack/viz";
import { economyCommand } from "./economy-command.js";
import { marketCommand } from "./market-command.js";
import { probeCommand } from "./probe-command.js";
import { preflightCommand } from "./preflight-command.js";
import { shrinkCommand } from "./shrink-command.js";
import { squeezeCommand } from "./squeeze-command.js";
import { compareCommand } from "./compare-command.js";
import { compareReportsCommand, readReport } from "./compare-reports-command.js";
import { searchCommand } from "./search-command.js";
import { optimizeCommand } from "./optimize-command.js";
import { exitCode, releaseCommand } from "./release-command.js";
import { testCommand } from "./test-command.js";
import { catalogCommand } from "./catalog-command.js";
import { repairCommand } from "./repair-command.js";
import { checkOptions, loadAssembly, testSummary, toAssembly, viewer } from "./assembly-io.js";

function usage(): never {
  console.error("redstack catalog list|search|show|transport, interfaces <module>, simulate <module|model.json> --ticks n, repair <module> <scenario> [--probe stage=name], test ... [--reuse --cache-env id]");
  console.error(
    "usage: redstack <check|preflight|flow|build|render|all|inspect|test|economy|optimize|market|probe|shrink|squeeze|compare|search|compare-reports|release> <module.js|file|market command> [-o file] [--format litematic|schem] [--data-version n] [--rotation n] [--title text] [--no-3d] [--palette name|none] [--decor] [--settle] [--json] [--profile preset|file.json] [--origin x,y,z] [--afk x,y,z] [--prices file.json] [--fee x] [--ms-per-tick n] [--report test.report.json] [--market sheet.csv] [--top] [--automatic] [--all] [--limit n] [--scenarios file.js] [--ticks n] [--fixed id,id] [--static]",
  );
  process.exit(2);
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
      reuse: { type: "boolean" },
      "cache-env": { type: "string" },
      probe: { type: "string" },
      rate: { type: "string" },
      distance: { type: "string" },
      rise: { type: "string" },
      "max-lanes": { type: "string" },
      profile: { type: "string" },
      origin: { type: "string" },
      afk: { type: "string" },
      "server-dir": { type: "string" },
      parallel: { type: "string" },
      converge: { type: "boolean", default: false },
      fee: { type: "string" },
      "ms-per-tick": { type: "string" },
      report: { type: "string" },
      baseline: { type: "string" },
      market: { type: "string" },
      top: { type: "boolean", default: false },
      automatic: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      trading: { type: "boolean", default: false },
      limit: { type: "string" },
      item: { type: "string" },
      "min-rate": { type: "string" },
      "max-footprint": { type: "string" },
      "max-blocks": { type: "string" },
      "max-frames": { type: "string" },
      "max-mspt": { type: "string" },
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
  const commands = ["check", "preflight", "flow", "build", "render", "all", "inspect", "test", "economy", "optimize", "market", "probe", "shrink", "squeeze", "compare", "search", "compare-reports", "release"];
  commands.push("interfaces", "simulate", "catalog", "repair");
  if (!cmd || !target || !commands.includes(cmd)) usage();
  if (cmd !== "test" && (values.reuse || values["cache-env"] !== undefined)) throw new Error("Use --reuse and --cache-env only with test.");
  if (cmd === "catalog") {
    process.exitCode = catalogCommand(target, rest, values) ? 0 : 1;
    return;
  }
  if (values.baseline !== undefined && (!values.report || !["render", "inspect", "all"].includes(cmd) || values.out?.endsWith(".svg"))) {
    throw new Error("Use --baseline before.report.json with --report after.report.json for an HTML viewer (render, inspect or all).");
  }
  if (values["server-dir"]) process.env["REDSTACK_SERVER_DIR"] = resolve(values["server-dir"]);
  if (cmd === "preflight") {
    process.exitCode = preflightCommand((await loadAssembly(target)).resolve(), values) ? 0 : 1;
    return;
  }
  if (values.profile !== undefined || values.afk !== undefined || values.origin !== undefined) throw new Error("Use preflight for --profile, --origin and --afk.");
  if (cmd === "repair") {
    process.exitCode = await repairCommand(target, rest, values) ? 0 : 1;
    return;
  }
  if (cmd === "simulate") {
    const ticks = Number(values.ticks);
    if (!Number.isSafeInteger(ticks) || ticks < 1) throw new Error("Specify a positive duration with --ticks.");
    const model = target.endsWith(".json") ? JSON.parse(readFileSync(target, "utf8"))
      : dynamicFlowFromAssembly((await loadAssembly(target)).resolve());
    const report = simulateFlow(model, ticks);
    console.log(JSON.stringify({ ...report, buffers: Object.fromEntries(report.buffers), links: Object.fromEntries(report.links),
      diagnostics: model.diagnostics ?? [] }, null, 2));
    return;
  }
  if (cmd === "interfaces") {
    const parts = interfaces((await loadAssembly(target)).resolve());
    console.log(JSON.stringify(parts, (_, v: unknown) => v === Infinity ? "uncapped" : v, 2));
    return;
  }
  if (cmd === "search" || cmd === "compare-reports") {
    const ok = cmd === "search" ? await searchCommand(target, rest, values) : compareReportsCommand([target, ...rest], values);
    process.exitCode = ok ? 0 : 1;
    return;
  }
  const with3d = !values["no-3d"];
  // Findings of an in-game test, shown where they happened
  const testReport = values.report ? readReport(values.report) : undefined;
  const testDiags = testReport ? reportDiagnostics(testReport) : [];
  // The report's result for the viewer's headline
  const test = testReport ? testSummary(testReport, values.baseline ? readReport(values.baseline) : undefined) : undefined;

  if (cmd === "test") {
    const passed = await testCommand(target, rest, {
      json: values.json ?? false,
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      parallel: Number(values.parallel ?? 1),
      converge: values.converge ?? false,
      reuse: values.reuse, cacheEnv: values["cache-env"],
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
      settle: values.settle,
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
      const m = toVizModel(resolved, undefined, diags, { registry, ...(test ? { test } : {}) });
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
              const s = await settled(assembly, target);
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
    const written = values.settle ? await settled(assembly, target) : assembly;
    const res = nucleationWriter.write(written, {
      format,
      ...(dv !== undefined ? { targetDataVersion: dv } : {}),
      author: "redstack",
      description: schematicDescription(written),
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
