import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parsePriceFile } from "@redstack/market-static";
import { nativeDataVersion, nucleationWriter } from "@redstack/nucleation";
import type { Options } from "./help.js";
import { sha256 } from "./test-cache-key.js";
import { loadScenarios, makeBackend } from "./test-command.js";
import { trimBuild } from "./trim-build.js";
import type { TrimChange } from "./trim-candidates.js";

function describe(c: TrimChange) {
  const where = `${c.instanceId} (${c.at.join()})`;
  switch (c.kind) {
    case "remove": return `${where}: remove ${c.id}`;
    case "swap": return `${where}: ${c.role} ${c.id} → ${c.to} (buy ${c.beforeBuy} → ${c.afterBuy})`;
    case "shortcut": return `${where}: hopper ${c.from} → ${c.to} (local .outputTo("${c.localDirection}")); remove hoppers ${c.remove.map(p => `(${p.join()})`).join(", ")}`;
  }
}

/** trim <module> <test> [tests...] [--limit n] [--tolerance x] [--prices file] [--static | --backend id] */
export async function trimCommand(modulePath: string, names: readonly string[], opts: Options): Promise<boolean> {
  if (!names.length || new Set(names).size !== names.length) throw new Error("Specify one or more distinct scenarios for the same build.");
  if (opts.static && opts.backend) throw new Error("Choose --static or --backend.");
  if (opts.reuse || opts.converge || opts.ticks !== undefined) throw new Error("Trim requires fresh, full runs. Omit --reuse, --converge and --ticks.");
  const scenarios = await loadScenarios(modulePath);
  const suite = names.map(name => {
    if (!Object.hasOwn(scenarios, name)) throw new Error(`Unknown scenario "${name}". Available: ${Object.keys(scenarios).join(", ")}.`);
    return scenarios[name]!();
  });
  const prices = opts.prices === undefined ? undefined : parsePriceFile(JSON.parse(readFileSync(opts.prices, "utf8")));
  const backend = opts.static ? undefined : makeBackend(opts.backend ?? "fabric", 0, "", true);
  const root = resolve(opts.out ?? "out/reports");
  mkdirSync(root, { recursive: true });
  const directory = opts.out === undefined ? mkdtempSync(join(root, "trim-")) : root;
  if (readdirSync(directory).length) throw new Error(`Use -o with an empty directory to preserve previous reports: ${directory}`);
  const save = (file: string, data: unknown) => writeFileSync(join(directory, file), JSON.stringify(data, null, 2), { flag: "wx" });
  const { assembly, report } = await trimBuild(suite, {
    limit: opts.limit === undefined ? undefined : Number(opts.limit),
    tolerance: opts.tolerance === undefined ? undefined : Number(opts.tolerance),
    prices, save, log: opts.json ? undefined : message => console.error(message),
  }, backend);
  let preview;
  if (report.status === "complete" && report.chosen) {
    try {
      const dataVersion = nativeDataVersion();
      const { bytes, losses } = nucleationWriter.write(assembly, { format: "litematic", targetDataVersion: dataVersion, author: "redstack" });
      if (losses.length) throw new Error(losses.join("; "));
      writeFileSync(join(directory, "trimmed.litematic"), bytes, { flag: "wx" });
      preview = { file: "trimmed.litematic", dataVersion, sha256: sha256(Buffer.from(bytes)), replayed: false };
    } catch (e) {
      preview = { error: String(e) };
    }
  }
  const manifest = { ...report, module: modulePath, names, directory, preview };
  save("trim.json", manifest);
  if (opts.json) console.log(JSON.stringify(manifest, null, 2));
  else {
    console.log(`${report.design}: ${report.status} (${report.backend ?? "proposals only"}), ${report.attempts.length}/${report.limit} candidates`);
    for (const s of report.scenarios) {
      const warnings = s.findings?.filter(d => d.severity === "warning").length;
      if (warnings) console.log(`${s.name}: ${warnings} baseline warning(s); see trim.json.`);
    }
    if (report.reason) console.log(report.reason);
    for (const [i, t] of report.attempts.entries()) {
      console.log(`${i + 1}. ${t.status}: ${describe(t.change)}${t.reason ? ` – ${t.reason}` : ""}`);
    }
    console.log(`${report.before.blocks} → ${report.after.blocks} blocks, ${report.before.hoppers} → ${report.after.hoppers} hoppers`);
    if (preview) console.log(preview.error ? `Export failed: ${preview.error}` : `Preview (not replayed): ${preview.file}`);
    console.log(join(directory, "trim.json"));
  }
  return (report.status === "static" || report.status === "complete") && !preview?.error;
}
