import { type Diagnostic, type ResolvedAssembly, type Vec3, add, bounds, key, rotateVec } from "@redstack/core";

export interface ServerPlacement {
  /** World block at assembly [0,0,0]. Its offset within a chunk matters. */
  readonly origin?: Vec3;
  /** Player's feet in assembly coordinates. Takes precedence over player viewpoints. */
  readonly afkSpot?: Vec3;
}

export interface ServerPreflight {
  readonly basis: "estimate";
  readonly origin: Vec3;
  readonly afkSpot: Vec3;
  readonly afkSource: "explicit" | "viewpoint" | "suggested";
  readonly afkChunk: readonly [number, number];
  readonly simulationDistance: number;
  /** Radius needed at the chosen spot and the smallest possible radius at this placement. */
  readonly requiredDistance: number;
  readonly minimumDistance: number;
  readonly chunks: number;
  readonly uncoveredChunks: number;
  readonly diagnostics: readonly Diagnostic[];
}

function playerSpots(a: ResolvedAssembly): Vec3[] {
  const spots = new Map<string, Vec3>();
  for (const i of a.instances.values()) {
    for (const view of i.template.viewpoints ?? []) {
      if (view.kind !== "player") continue;
      const pos = add(i.origin, rotateVec(view.at, i.rotation));
      spots.set(key(pos), pos);
    }
  }
  return [...spots.values()];
}

/** One player, inclusive square of chunks. Pass a scenario's world to check its spot and distance. */
export function serverPreflight(a: ResolvedAssembly, placement: ServerPlacement & { readonly simulationDistance?: number } = {}): ServerPreflight {
  const { simulationDistance = a.env.simulationDistance, origin = [0, 0, 0] } = placement;
  const { notes } = a.env;
  if (!Number.isSafeInteger(simulationDistance) || simulationDistance < 1) throw new Error("Use a positive integer for simulationDistance.");
  if (origin.length !== 3 || !origin.every(Number.isSafeInteger)) throw new Error("Give origin three whole block coordinates.");
  const chunk = (p: Vec3) => [Math.floor((origin[0] + p[0]) / 16), Math.floor((origin[2] + p[2]) / 16)] as const;
  const { min, max } = bounds(a);
  const [x0, z0] = chunk(min);
  const [x1, z1] = chunk(max);
  const minimumDistance = Math.ceil(Math.max(x1 - x0, z1 - z0) / 2);
  // The midpoint minimizes the maximum chunk distance on each axis. It need not be safe to stand there.
  const suggested: Vec3 = [Math.floor((min[0] + max[0]) / 2), max[1] + 3, Math.floor((min[2] + max[2]) / 2)];
  const spots = placement.afkSpot ? [] : playerSpots(a);
  const afkSource = placement.afkSpot ? "explicit" : spots.length === 1 ? "viewpoint" : "suggested";
  const afkSpot = placement.afkSpot ?? (spots.length === 1 ? spots[0]! : suggested);
  if (afkSpot.length !== 3 || !afkSpot.every(Number.isFinite)) throw new Error("Give afkSpot three finite coordinates.");
  const afkChunk = chunk(afkSpot);
  const [px, pz] = afkChunk;
  const x = Math.floor(afkSpot[0]);
  const z = Math.floor(afkSpot[2]);
  const blockRadius = Math.max(x - min[0], max[0] - x, z - min[2], max[2] - z);
  const diagnostics: Diagnostic[] = [];
  if (a.env.platform !== "vanilla" || notes.length) {
    diagnostics.push({
      severity: "warning", code: "server-profile",
      message: `${a.env.name}: treat flow rates as projections. Component measurements do not verify this server. ${notes.join(" ")}`.trim(),
    });
  }
  if (afkSource === "suggested") {
    diagnostics.push({
      severity: spots.length ? "warning" : "info", code: "afk-suggested", at: afkSpot,
      message: `Found ${spots.length} player viewpoints. Checked the center above the build. Set afkSpot to check the actual player position.`,
    });
  }

  // Match bounds(): include reserved paths and ports. Count sparse chunks only once.
  const chunks = new Set<string>();
  let requiredDistance = 0;
  let uncoveredChunks = 0;
  let farthest: Pick<Diagnostic, "at" | "instances"> = {};
  const visit = (at: Vec3, instances: readonly string[]) => {
    const [x, z] = chunk(at);
    const id = `${x},${z}`;
    if (chunks.has(id)) return;
    chunks.add(id);
    const distance = Math.max(Math.abs(x - px), Math.abs(z - pz));
    if (distance > simulationDistance) uncoveredChunks++;
    if (distance > requiredDistance) {
      requiredDistance = distance;
      farthest = { at, instances };
    }
  };
  for (const b of a.blocks.values()) visit(b.pos, [b.instanceId]);
  for (const c of a.clear.values()) visit(c.pos, c.instances);
  for (const i of a.instances.values()) for (const p of i.ports.values()) for (const pos of p.absCells) visit(pos, [i.id]);
  if (uncoveredChunks) {
    const fix = minimumDistance > simulationDistance
      ? `No single spot covers the build at this placement. It needs a radius of at least ${minimumDistance} chunks.`
      : `One player can cover the build from chunk (${chunk(suggested)}). Check the new spot in game.`;
    diagnostics.push({
      severity: "error", code: "simulation-distance", ...farthest,
      message: `AFK chunk (${afkChunk}) misses ${uncoveredChunks} of ${chunks.size} chunks at simulation distance ${simulationDistance}. This spot needs ${requiredDistance}. ${fix}`,
    });
  } else if (chunks.size && blockRadius > 16 * simulationDistance) {
    diagnostics.push({
      severity: "warning", code: "chunk-alignment", at: afkSpot,
      message: `Coverage depends on chunk alignment. Check again if you move the origin from (${origin}).`,
    });
  }
  return {
    basis: "estimate", origin, afkSpot, afkSource, afkChunk, simulationDistance,
    requiredDistance, minimumDistance, chunks: chunks.size, uncoveredChunks, diagnostics,
  };
}
