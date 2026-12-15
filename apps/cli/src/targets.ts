import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Command, Options } from "./help.js";

const examples = fileURLToPath(new URL("../../../examples/dist/", import.meta.url));
const aliases = new Map([["hub", "pumpkin-carving-hub-v2"], ["station", "pumpkin-carving-station"]]);
const suiteCommands = new Set(["test", "repair", "trim", "shrink", "squeeze", "probe", "search"]);

// Complete production examples, including distinct layouts in one module.
const production = [
  "pumpkin-carving-hub-v2", "pumpkin-carving-station", "pumpkin-carving-hub", "box-washer",
  "compact-moss", "cactus-farm", "sugar-cane-shuttle", "sugar-cane-shuttle#packed", "cane-harvest", "pumpkin-harvest", "raid-farm",
  "kelp-farm", "kelp-twin", "kelp-smoker-station", "kelp-factory-v2-1", "kelp-factory-v2-2", "kelp-factory-v2-6",
  ...["Stack40", "Stack80", "Bank20", "Bank40", "Bank80", "Compact20", "Compact40", "Compact80"]
    .map(variant => `kelp-smoker-station#station${variant}`),
  "name-tag-hub-1", "name-tag-hub-2", "name-tag-hub-4", "compost-bank", "water-composter", "auto-console", "stone-bricks",
];

function isShort(name: string) {
  return /^[\w-]+$/.test(name) && !existsSync(name);
}

export function moduleTarget(name: string) {
  const [file, ...suffix] = name.split("#");
  if (!file || !isShort(file)) return name;
  const path = join(examples, `${aliases.get(file) ?? file}.js`);
  if (!existsSync(path)) throw new Error(`Unknown example "${file}". Run "pnpm build" and "pnpm redstack list".`);
  return [path, ...suffix].join("#");
}

export function listExamples(json = false) {
  const rows = [];
  // Read declarations rather than executing every example (some need external game data).
  for (const file of readdirSync(examples).sort()) {
    if (!file.endsWith(".d.ts") || file.endsWith(".test.d.ts")) continue;
    const name = basename(file, ".d.ts");
    const declarations = readFileSync(join(examples, file), "utf8");
    const design = /^export default /m.test(declarations);
    const tests = /^export declare const (?:scenarios|benches|releaseScenarios)\b/m.test(declarations);
    if (design || tests) rows.push({ name, alias: [...aliases].find(([, v]) => v === name)?.[0], design, tests });
  }
  if (json) console.log(JSON.stringify(rows, null, 2));
  else {
    console.log("Example                               Use with");
    for (const r of rows) console.log(`${(r.alias ? `${r.name} (${r.alias})` : r.name).padEnd(38)}${[r.design && "design", r.tests && "test"].filter(Boolean).join(", ")}`);
    console.log("\nTry: pnpm redstack all hub   ·   pnpm redstack list stone-bricks");
  }
}

async function suite(input: string, names: string[]) {
  if (input.startsWith("craft:")) return { target: input, rest: names };
  let path = moduleTarget(input);
  const mod = await import(pathToFileURL(resolve(path)).href) as {
    scenarios?: object; benches?: object; releaseScenarios?: string[];
  };
  if (!mod.scenarios && !mod.benches && mod.releaseScenarios?.length) {
    path = join(dirname(path), "scenarios.js");
    if (!names.length) names = [...mod.releaseScenarios];
  } else if (!mod.scenarios && !mod.benches && isShort(input)) {
    // Some shared scenarios have the same name as a design-only example.
    path = moduleTarget("scenarios");
    names = [input, ...names];
  }
  return { target: path, rest: names };
}

export async function targets(cmd: Command, input: string, args: string[], values: Options) {
  let target = input, rest = args;
  if (cmd === "find" && input === "all" && values.ideas) return { target: "", rest: [] };
  if (cmd === "compare" && input === "all") {
    const paths = [...production, ...args].map(moduleTarget);
    return { target: paths[0]!, rest: paths.slice(1) };
  }
  if (cmd === "profit" && values.all || cmd === "find" && input === "all") {
    const paths = production.map(moduleTarget);
    return { target: paths[0]!, rest: paths.slice(1) };
  } else if (cmd === "compare" || cmd === "diff" || cmd === "profit" || cmd === "find") {
    if (cmd === "diff" && args.length !== 1) throw new Error("Specify two designs or schematic files.");
    target = moduleTarget(input);
    rest = args.map(moduleTarget);
  } else if (cmd === "list" || suiteCommands.has(cmd)) {
    if (cmd === "test" && isShort(input) && !aliases.has(input) && !existsSync(join(examples, `${input}.js`))) {
      target = moduleTarget("scenarios");
      rest = [input, ...args];
    } else {
      ({ target, rest } = await suite(input, args));
    }
  } else if (!["discover", "catalog", "market", "inspect", "optimize", "compare-reports"].includes(cmd)) {
    target = moduleTarget(input);
  }
  if (values.scenarios) values.scenarios = moduleTarget(values.scenarios);
  if (cmd === "build" || cmd === "all" || cmd === "render") {
    const [file, variant] = target.split("#");
    const name = file!.startsWith("craft:") ? file!.replace(/[:@+~]/g, "-") : basename(file!, extname(file!));
    const preview = file!.startsWith("craft:") || [...aliases.values(), "box-washer", "auto-console", "auto-console-corner", "cane-harvest", "pumpkin-harvest", "raid-farm", "sugar-cane-shuttle"].includes(name);
    const stem = name === aliases.get("station") && !variant ? `${name}-filtered` : name;
    const suffix = variant ? `-${variant.replace(/[^\w-]/g, "_")}` : "";
    if (cmd !== "render") {
      values.format ??= values.out?.toLowerCase().endsWith(".schem") ? "schem" : "litematic";
      if (!["litematic", "schem"].includes(values.format)) throw new Error("Choose --format litematic or --format schem.");
    }
    values.out ??= join("out", preview ? "preview" : "", `${stem}${suffix}.${cmd === "render" ? "html" : values.format}`);
  }
  return { target, rest };
}
