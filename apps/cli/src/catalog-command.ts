import { readFileSync } from "node:fs";
import type { RateDecl } from "@redstack/core";
import { type CatalogEntry, type TransportEnd, parseServerProfile, planTransport, searchCatalog, vanilla } from "@redstack/stdlib";

interface CatalogOptions {
  json?: boolean;
  profile?: string;
  item?: string;
  rate?: string;
  distance?: string;
  rise?: string;
  "max-lanes"?: string;
  "max-blocks"?: string;
}

// JSON.stringify otherwise turns uncapped rates into null and drops optional parameters.
const json = (value: unknown, indent?: number) => JSON.stringify(value,
  (_, v: unknown) => v === Infinity ? "Infinity" : v === undefined ? null : v, indent);
const n = (value: number) => value === Infinity ? "uncapped" : value.toLocaleString("en-US", { maximumSignificantDigits: 7 });

function rateText(r: RateDecl): string {
  switch (r.type) {
    case "stores": return `${r.port}: stores ${n(r.capacityItems)} items`;
    case "passes": return `${r.from} → ${r.to}: up to ${n(r.maxPerHour)}/h`;
    case "limit": return `${r.from} → ${r.to}: ${n(r.perHour)}/h (${r.reason})`;
    case "produces": return `${r.port}: ${r.external ? "external supply" : "produces"} ${n(r.perHour)} ${r.item}/h`;
    case "consumes": return `consumes ${n(r.perHour)} ${r.item}/h`;
    case "converts": return `${r.from} → ${r.to}: up to ${n(r.maxPerHour)} ${r.input}/h × ${n(r.outputPerInput)} ${r.output}/input`;
    case "crafts": return `${r.to}: up to ${n(r.maxCraftsPerHour)} crafts/h × ${n(r.outputPerCraft)} ${r.output}/craft`;
  }
}

function describe(c: CatalogEntry): string {
  const lines = [
    `${c.name} · ${c.category} · ${c.status} · ${c.environment}`,
    c.description, `Defaults: ${json(c.params)}`,
    `${c.blocks} blocks · ${c.size.join(" × ")} (x y z) · ${c.clearCells} reserved cells`,
    `Materials: ${c.materials.map(m => `${m.count} ${m.id}`).join(", ") || "none"}`,
    ...c.ports.map(p => `  ${p.direction === "in" ? "Input" : "Output"} ${p.name}${p.optional ? "?" : ""} (${p.kind}${p.item ? `: ${p.item}` : ""}) ${json(p.cells)} ${p.description ?? ""}`.trimEnd()),
    ...c.rates.map(r => `  ${r.instanceId}: ${rateText(r)} [${r.basis}] ${r.note ?? ""}`),
  ];
  if (!c.rates.length) lines.push("No item rate declared.");
  if (c.description !== c.constraints) lines.push(c.constraints);
  if (c.contract) lines.push(`Start: ${c.contract.startup} Full: ${c.contract.full}.`);
  lines.push(`Evidence: ${c.evidence}`);
  for (const t of c.serverTime) lines.push(`Whole fixture: ${t.fixture} (${t.backend}), ${t.msPerTick.join(", ")} ms/tick. ${t.source}`);
  if (!c.serverTime.length) lines.push("Server time: unknown.");
  return lines.join("\n");
}

function endpoint(value?: string): TransportEnd | undefined {
  if (!value || value === "any") return undefined;
  if (value === "inventory" || value === "loose") return value;
  throw new Error("Use catalog transport [inventory|loose|any] [inventory|loose|any] --rate 18000 --distance 12 --rise 4.");
}

function numeric(value?: string) {
  return value === undefined ? undefined : value.trim() ? Number(value) : NaN;
}

function comparison(plan: ReturnType<typeof planTransport>): string {
  const { query: q, best, alternatives, assumptions } = plan;
  const lines = [
    `${n(q.perHour)} ${q.item}/h · distance ${q.distance} · rise ${q.rise} · ${q.environment}`,
    best ? `Fewest blocks: ${best.mode} (${best.input} → ${best.output}).` : "No option fits these constraints.",
  ];
  for (const o of alternatives) {
    lines.push(`${o.feasible ? "OK" : "NO"} ${o.mode} (${o.input} → ${o.output}) ${o.reasons.join(" ")}`.trimEnd());
    if (!("lane" in o)) continue;
    lines.push(`  ${o.lanes} × ${n(o.perLanePerHour)}/h = ${n(o.capacityPerHour)}/h [${o.basis}] · ${o.blocks} blocks total`,
      `  Lane: ${o.perLane.size.join(" × ")} (x y z) · offset ${o.offset.join(",")} · ${o.constraints}`);
    for (const s of o.stages) lines.push(`  ${s.typeName} (${s.status}): ${n(s.rate.maxPerHour)}/h [${s.rate.basis}] ${s.rate.note ?? ""}`);
  }
  return [...lines, ...assumptions].join("\n");
}

export function catalogCommand(target: string, rest: readonly string[], opts: CatalogOptions): boolean {
  const env = opts.profile === undefined ? vanilla : parseServerProfile(
    opts.profile.endsWith(".json") ? JSON.parse(readFileSync(opts.profile, "utf8")) : opts.profile,
  );
  if (target === "transport") {
    if (rest.length > 2 || opts.rate === undefined || opts.distance === undefined) {
      throw new Error("Use catalog transport [input] [output] --rate 18000 --distance 12 [--rise 4] [--max-lanes 2].");
    }
    const plan = planTransport({
      env, perHour: Number(opts.rate), distance: numeric(opts.distance)!, rise: numeric(opts.rise), item: opts.item,
      input: endpoint(rest[0]), output: endpoint(rest[1]), maxLanes: numeric(opts["max-lanes"]), maxBlocks: numeric(opts["max-blocks"]),
    });
    console.log(opts.json ? json(plan, 2) : comparison(plan));
    return plan.best !== null;
  }
  if ([opts.rate, opts.distance, opts.rise, opts["max-lanes"], opts["max-blocks"]].some(v => v !== undefined)) {
    throw new Error("Use catalog transport for rate, distance, rise and build limits.");
  }
  const terms = ["list", "search", "show"].includes(target) ? rest : [target, ...rest];
  if (target === "show" && terms.length !== 1) throw new Error("Specify an export name, e.g. catalog show HopperLine.");
  const text = terms.join(" ");
  const results = searchCatalog(opts.item ? `${text} ${opts.item}` : text, env);
  const exact = results.find(c => c.name.toLowerCase() === text.toLowerCase());
  const exactOnly = target === "show" || (exact && target !== "search" && target !== "list");
  const matches = exactOnly ? (exact ? [exact] : []) : results;
  if (opts.json) console.log(json(matches, 2));
  else if (!matches.length) console.log(`No component matches "${text}". Try catalog list.`);
  else if (matches.length === 1) console.log(describe(matches[0]!));
  else {
    console.log(`${matches.length} components · ${env.id} · use catalog show <name> for ports, rates and evidence`);
    for (const c of matches) console.log(`${c.name.padEnd(22)} ${c.category.padEnd(11)} ${c.status.padEnd(12)} ${c.blocks} blocks · ${c.size.join("×")} · ${c.description}`);
  }
  return matches.length > 0;
}
