import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Command, Options } from "./help.js";
import { diffCommand } from "./diff-command.js";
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
import { reportDiagnostics, stressTests } from "@redstack/testing";
import { toSvg, toVizModel } from "@redstack/viz";
import { economyCommand } from "./economy-command.js";
import { marketCommand } from "./market-command.js";
import { probeCommand } from "./probe-command.js";
import { preflightCommand } from "./preflight-command.js";
import { shrinkCommand } from "./shrink-command.js";
import { trimCommand } from "./trim-command.js";
import { squeezeCommand } from "./squeeze-command.js";
import { compareCommand } from "./compare-command.js";
import { compareReportsCommand, readReport } from "./compare-reports-command.js";
import { searchCommand } from "./search-command.js";
import { optimizeCommand } from "./optimize-command.js";
import { profitCommand } from "./profit-command.js";
import { findCommand } from "./find-command.js";
import { discoverCommand } from "./discover-command.js";
import { exitCode, releaseCommand } from "./release-command.js";
import { testCommand } from "./test-command.js";
import { catalogCommand } from "./catalog-command.js";
import { repairCommand } from "./repair-command.js";
import { checkOptions, loadAssembly, testSummary, toAssembly, viewer } from "./assembly-io.js";

export async function run(cmd: Command, target: string, rest: string[], values: Options): Promise<void> {
  if (values["server-dir"]) process.env["REDSTACK_SERVER_DIR"] = resolve(values["server-dir"]);
  if (cmd === "diff") return diffCommand(target, rest[0]!, values);
  if (cmd === "profit") return profitCommand([target, ...rest], values);
  if (cmd === "find") return findCommand([target, ...rest], values);
  if (cmd === "discover") return discoverCommand(target, values);
  if (cmd === "trim") {
    process.exitCode = await trimCommand(target, rest, values) ? 0 : 1;
    return;
  }
  if (cmd === "catalog") {
    process.exitCode = catalogCommand(target, rest, values) ? 0 : 1;
    return;
  }
  if (values.baseline !== undefined && (!values.report || !["render", "inspect", "all"].includes(cmd) || values.out?.endsWith(".svg"))) {
    throw new Error("Use --baseline before.report.json with --report after.report.json for an HTML viewer (render, inspect or all).");
  }
  if (cmd === "preflight") {
    process.exitCode = preflightCommand((await loadAssembly(target)).resolve(), values) ? 0 : 1;
    return;
  }
  if (cmd === "repair") {
    process.exitCode = await repairCommand(target, rest, values) ? 0 : 1;
    return;
  }
  if (cmd === "simulate") {
    const ticks = Number(values.ticks);
    if (!Number.isSafeInteger(ticks) || ticks < 1) throw new Error("Specify a positive duration with --ticks.");
    const initial: Record<string, number> = {};
    if (values.stock !== undefined) {
      if (target.endsWith(".json")) throw new Error("Set initial stock in the JSON model.");
      for (const assignment of values.stock.split(",")) {
        const m = /^([^=]+)=(\d+)$/.exec(assignment);
        if (!m || Object.hasOwn(initial, m[1]!)) throw new Error("Set each inventory once with --stock port=count,port=count.");
        initial[m[1]!] = Number(m[2]);
      }
    }
    const model = target.endsWith(".json") ? JSON.parse(readFileSync(target, "utf8"))
      : dynamicFlowFromAssembly((await loadAssembly(target)).resolve(), { initial });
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

  if (cmd === "test" || cmd === "list" || cmd === "stress") {
    const stress = cmd === "stress" ? stressTests((await loadAssembly(target)).resolve(), {
      swaps: values.swaps === undefined ? undefined : Number(values.swaps),
      repeats: values.repeats === undefined ? undefined : Number(values.repeats),
    }) : undefined;
    for (const d of stress?.missing ?? []) console.error(formatDiagnostic(d));
    if (stress && !stress.probes.length) throw new Error("No suitable loaders or bulk routes. Check the installed contracts with interfaces.");
    const passed = await testCommand(target, rest, {
      list: cmd === "list" || values.list,
      json: values.json ?? false,
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      parallel: Number(values.parallel ?? 1),
      converge: values.converge ?? false,
      reuse: values.reuse, cacheEnv: values["cache-env"],
    }, stress?.suite);
    process.exitCode = passed && !stress?.missing.length ? 0 : 1;
    return;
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
      density: values.density ?? false,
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
    process.exitCode = exitCode(result.status);
    return;
  }

  if (cmd === "shrink") {
    const passed = await shrinkCommand(target, rest[0], {
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      ...(values.ticks ? { ticks: Number(values.ticks) } : {}),
      ...(values.tolerance ? { tolerance: Number(values.tolerance) } : {}),
      all: values.all ?? false,
    });
    process.exitCode = passed ? 0 : 1;
    return;
  }

  if (cmd === "squeeze") {
    const passed = await squeezeCommand(target, rest, {
      outDir: values.out ?? "out/reports",
      ...(values.backend ? { backend: values.backend } : {}),
      ...(values.tolerance ? { tolerance: Number(values.tolerance) } : {}),
      ...(values.fixed ? { fixed: values.fixed.split(",").map((x) => x.trim()).filter(Boolean) } : {}),
      staticOnly: values.static ?? false,
    });
    process.exitCode = passed ? 0 : 1;
    return;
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
        writeFileSync(out, out.endsWith(".svg") ? toSvg(m, { rotation: Number(values.rotation ?? 0), ...(values.title ? { title: values.title } : {}) }) : viewer(resolved, m, with3d));
      if (!values.json) console.log(`Viewer: ${out}`);
    }
    return;
  }

  const palette = values.palette === undefined ? undefined : values.palette === "none" ? null : values.palette;
  const assembly = (await loadAssembly(target)).resolve({ ...(palette === undefined ? {} : { palette }), ...(values.decor ? { decor: true } : {}) });
  const diags = runChecks(assembly, checkOptions(assembly));
  const flow = analyzeFlow(assembly);
  const allDiags = [...diags, ...flow.diagnostics];
  const model = (build = assembly) => toVizModel(build, flow, [...allDiags, ...testDiags], { registry, buildSource: assembly, ...(test ? { test } : {}) });

  const jsonFlow = () => ({ ...flow, ports: Object.fromEntries(flow.ports), bases: [...flow.bases] });
  if (cmd === "check" || cmd === "all") {
    if (values.json) console.log(JSON.stringify(cmd === "all" ? { diagnostics: allDiags, flow: jsonFlow() } : allDiags, null, 2));
    else {
      console.log(`${assembly.name}: ${assembly.instances.size} instances, ${assembly.blocks.size} blocks (${assembly.env.name})`);
      for (const d of allDiags) console.log(formatDiagnostic(d));
      if (allDiags.length === 0) console.log("No findings.");
    }
  }
  if (cmd === "flow" || (cmd === "all" && !values.json)) {
    console.log(values.json ? JSON.stringify(jsonFlow(), null, 2) : formatFlowReport(flow));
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
    const out = resolve(values.out!);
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
        : toSvg(model(), { rotation: Number(values.rotation ?? 0), ...(values.title ? { title: values.title } : {}) }),
    );
    console.log(`Rendered: ${out}`);
    return;
  }
  if (hasErrors(allDiags)) {
    console.error("Errors found – no file written.");
    process.exitCode = 1;
    return;
  }
  if (cmd === "build" || cmd === "all") {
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
    const out = resolve(values.out!);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, res.bytes);
    if (!values.json) console.log(`Written: ${out} (${res.bytes.length} bytes, data version ${dv ?? nativeDataVersion()})`);
    for (const l of res.losses) console.warn(`Lost in conversion: ${l}`);
    if (cmd === "all") {
      const base = out.replace(/\.[^.]+$/, "");
      const viz = model(written);
      writeFileSync(`${base}.viz.json`, JSON.stringify(viz, null, 2));
      writeFileSync(`${base}.html`, viewer(written, viz, with3d));
      if (!values.json) console.log(`Viewer: ${base}.html`);
    }
  }
}
