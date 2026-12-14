import { readFileSync } from "node:fs";
import { diffSchematics, formatOf } from "@redstack/nucleation";
import { loadAssembly } from "./assembly-io.js";
import type { Options } from "./help.js";

async function source(input: string) {
  if (/\.(litematic|schem)$/i.test(input)) return { bytes: readFileSync(input), format: formatOf(input) };
  return (await loadAssembly(input)).resolve();
}

export async function diffCommand(before: string, after: string, options: Options) {
  const limit = Number(options.limit ?? 20);
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Use a nonnegative integer for --limit.");
  const result = diffSchematics(await source(before), await source(after), options.align);
  if (options.json) return console.log(JSON.stringify(result, null, 2));
  const { counts, changes, offset, support } = result;
  if (support !== undefined) console.log(`Shift before → after: (${offset.join(", ")}), alignment support ${(support * 100).toFixed(1)}%`);
  console.log(`${counts.added} added, ${counts.removed} removed, ${counts.changed} changed, ${counts.dataOnly} data only`);
  for (const { at, kind, from, to } of changes.slice(0, limit)) {
    const change = kind === "dataOnly" ? `${from!.state} (data changed)` : `${from?.state ?? "air"} → ${to?.state ?? "air"}`;
    console.log(`  (${at.join(", ")})  ${change}`);
  }
  if (changes.length > limit) console.log(`${changes.length - limit} more. Use --json for all edits and inventory data.`);
}
