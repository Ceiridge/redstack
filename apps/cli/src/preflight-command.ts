import { readFileSync } from "node:fs";
import { type Diagnostic, type Environment, type ResolvedAssembly, type Vec3, formatDiagnostic, hasErrors } from "@redstack/core";
import { parseServerProfile, serverPreflight } from "@redstack/stdlib";

function coordinates(name: string, value: string): Vec3 {
  const parts = value.split(",");
  if (parts.length !== 3 || parts.some((s) => !/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s)))) {
    throw new Error(`Use three block coordinates, e.g. --${name}=0,100,-16.`);
  }
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

/** Rate declarations already exist on an assembled design. Check compatibility rather than relabelling them. */
export function preflight(a: ResolvedAssembly, target: Environment, opts: { origin?: string; afk?: string }) {
  const coverage = serverPreflight({ ...a, env: target }, {
    ...(opts.origin !== undefined ? { origin: coordinates("origin", opts.origin) } : {}),
    ...(opts.afk !== undefined ? { afkSpot: coordinates("afk", opts.afk) } : {}),
  });
  const differences = (["minecraft", "dataVersion", "randomTickSpeed", "hopperTransferTicks", "hopperAmount"] as const)
    .filter((k) => target[k] !== a.env[k]).map((k) => `${k}: ${a.env[k]} → ${target[k]}`);
  for (const crop of new Set([...Object.keys(a.env.growthModifiers), ...Object.keys(target.growthModifiers)])) {
    const before = a.env.growthModifiers[crop] ?? 100;
    const after = target.growthModifiers[crop] ?? 100;
    if (before !== after) differences.push(`${crop}: ${before}% → ${after}%`);
  }
  const diagnostics: Diagnostic[] = [...coverage.diagnostics];
  if (differences.length) diagnostics.push({
    severity: "warning", code: "profile-mismatch",
    message: `Settings differ from the design (${differences.join(", ")}). Build with this profile before using its rates.`,
  });
  return { ...coverage, design: a.name, profile: target, diagnostics };
}

export function preflightCommand(a: ResolvedAssembly, opts: { origin?: string; afk?: string; profile?: string; json?: boolean }) {
  const profile = opts.profile === undefined ? a.env : parseServerProfile(
    opts.profile.endsWith(".json") ? JSON.parse(readFileSync(opts.profile, "utf8")) : opts.profile,
  );
  const r = preflight(a, profile, opts);
  if (opts.json) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.design} on ${profile.name} (estimate): AFK at (${r.afkSpot}), chunk (${r.afkChunk}), origin (${r.origin}).`);
    console.log(`${r.chunks - r.uncoveredChunks}/${r.chunks} chunks covered. Simulation distance ${r.simulationDistance}, required ${r.requiredDistance}.`);
    for (const d of r.diagnostics) console.log(formatDiagnostic(d));
  }
  return !hasErrors(r.diagnostics);
}
