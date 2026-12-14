import { canShareBlock, type ResolvedAssembly } from "./assembly.js";
import type { BlockSpec } from "./blocks.js";
import type { Diagnostic } from "./diagnostics.js";
import { add, key, type Vec3 } from "./geometry.js";

type Claim = { name: string; kind: "clear" | "frame" } | { name: string; kind: "block"; block: BlockSpec };
type Conflict = Diagnostic & { at: Vec3; instances: readonly [string, string] };

/** Check fixed world placements before selecting a subset. Keep one witness
 * per conflicting pair; overlapping envelopes alone do not rule a pair out. */
export function placementConflicts(placements: readonly { assembly: ResolvedAssembly; origin: Vec3 }[]): Conflict[] {
  const cells = new Map<string, Claim[]>();
  const conflicts = new Map<string, Conflict>();
  function claim(at: Vec3, next: Claim) {
    const k = key(at);
    const prior = cells.get(k) ?? [];
    for (const other of prior) {
      if (other.name === next.name || other.kind === "clear" && next.kind === "clear") continue;
      if (other.kind === "block" && next.kind === "block" && canShareBlock(other.block, next.block)) continue;
      const instances = [other.name, next.name] as const;
      const pair = JSON.stringify(instances);
      if (!conflicts.has(pair)) conflicts.set(pair, { code: "placement-conflict", severity: "error", at, instances,
        message: `${other.name} (${other.kind}) and ${next.name} (${next.kind}) need the same cell at (${k}). Move one origin.` });
    }
    prior.push(next);
    cells.set(k, prior);
  }
  const names = new Set<string>();
  for (const { assembly, origin } of placements) {
    const { name } = assembly;
    if (names.has(name)) throw new Error(`Use distinct assembly names for placements: ${name}.`);
    names.add(name);
    for (const b of assembly.blocks.values()) claim(add(origin, b.pos), { name, kind: "block", block: b.block });
    for (const c of assembly.clear.values()) claim(add(origin, c.pos), { name, kind: "clear" });
    for (const f of assembly.frames ?? []) claim(add(origin, f.at), { name, kind: "frame" });
  }
  return [...conflicts.values()];
}
