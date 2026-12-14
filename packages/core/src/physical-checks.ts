import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { add, DIR_VECTORS, isDir, key, OPPOSITE, type Vec3 } from "./geometry.js";
import type { BlockRegistry } from "./registry.js";

/** Reproduction notes for geometry warnings and in-place probes. A match is a lead, not a measured loss. */
export const physicalEvidence = {
  corner: {
    source: "docs/experiments/carving-hub-v2.md#a-full-box-through-the-corner",
    observation: "Batch 5 delivered 47/48. A tick trace showed an escape on swap 63. Low ledges with collectors delivered 1,000/1,000.",
  },
  comparator: {
    source: "docs/experiments/carving-hub-v2.md#a-full-box-on-the-comparator",
    observation: "Two boxes from 48 swaps lay on the comparator. Two runs with a wall delivered 48/48 each.",
  },
  column: {
    source: "docs/experiments/kelp-factory.md",
    observation: "A cutting piston ejected kelp through the open column corners. Glass closed the corners.",
  },
  guard: {
    source: "docs/experiments/pumpkin-carving.md",
    observation: "A missed drop can leave the piston head cell towards a non-full neighbour while the collector is on cooldown.",
  },
  chute: {
    source: "docs/experiments/pumpkin-carving.md#spare-shears-on-the-hoppers-2026-12-14",
    observation: "Only 60/80 landed on the plate in an open chute. A simulation without the roof sent 9/20,000 onto the hoppers.",
  },
  tuning: {
    source: "docs/experiments/carving-hub-v2.md#level-ring-and-first-start",
    observation: "A strength-six tuning line two blocks above the piston stopped carving. Moving it restored 4,507 carvings/h.",
  },
  routes: {
    source: "docs/experiments/carving-hub-v2.md#two-blocked-routes",
    observation: "Two locked drains retained stock. After rerouting, all 104 pumpkins from 26 taps reached the feeder.",
  },
  lift: {
    source: "docs/experiments/carving-hub-v2.md#box-lift",
    observation: "The lift stalled with a second box waiting. With feedback it delivered five bursts of five boxes.",
  },
} as const;

const sides = ["north", "east", "south", "west"] as const;
const below = (p: Vec3) => add(p, DIR_VECTORS.down);
const hopper = (b?: ResolvedBlock) => b?.block.id === "minecraft:hopper";
const open = (b?: ResolvedBlock) => !b || /:(?:air|cave_air|void_air|light|redstone_wire)$|_carpet$/.test(b.block.id)
  || b.block.id.endsWith("_fence_gate") && String(b.block.props.open) === "true";
const low = (b?: ResolvedBlock) => b?.block.id.endsWith("_slab") && (b.block.props.type ?? "bottom") === "bottom";

export interface DropPathDiagnostic extends Diagnostic {
  readonly at: Vec3;
  readonly instances: readonly string[];
  readonly piston?: Vec3;
  readonly dropper?: Vec3;
  readonly evidence: typeof physicalEvidence[keyof typeof physicalEvidence];
}

/** Check the space around the moving head, including empty cells occupied only during harvest.
 * The ordinary push resolver checks the blocks on the axis. Here the concern is the loose item. */
export function checkDropPaths(a: ResolvedAssembly, registry?: BlockRegistry): DropPathDiagnostic[] {
  const findings: DropPathDiagnostic[] = [];
  const at = (p: Vec3) => a.blocks.get(key(p));
  const outlets = new Set<string>();
  for (const i of a.instances.values()) for (const port of i.ports.values()) {
    if (port.kind === "items" && port.direction === "out") for (const p of port.absCells) outlets.add(key(p));
  }
  const high = (b?: ResolvedBlock) => b && (b.block.id.endsWith("_slab") ? !low(b)
    : !!behaviourOf(b.block.id) || registry?.info(b.block.id)?.fullCube);

  for (const source of a.blocks.values()) {
    const dropper = source.block.id === "minecraft:dropper";
    if (!dropper && !/^minecraft:(sticky_)?piston$/.test(source.block.id)) continue;
    const facing = source.block.props.facing;
    if (typeof facing !== "string" || !isDir(facing) || String(source.block.props.extended) === "true") continue;
    const head = add(source.pos, DIR_VECTORS[facing]);
    const target = at(head);
    const gap = below(head);
    const warn = (code: string, p: Vec3, evidence: keyof typeof physicalEvidence, text: string, others: Vec3[] = []) => {
      const instances = new Set([source.instanceId]);
      for (const cell of [head, p, ...others]) {
        const owner = at(cell)?.instanceId;
        if (owner) instances.add(owner);
        for (const id of a.clear.get(key(cell))?.instances ?? []) instances.add(id);
      }
      findings.push({ code, at: p, ...(dropper ? { dropper: source.pos } : { piston: source.pos }),
        severity: "warning", instances: [...instances], evidence: physicalEvidence[evidence],
        message: `${dropper ? "Dropper" : "Piston"} at (${key(source.pos)}), drop at (${key(head)}): ${text}` });
    };

    if (dropper) {
      if (facing === "up" || facing === "down" || !open(target) || !at(gap)?.block.id.endsWith("_pressure_plate")) continue;
      for (const d of [...sides, "up"] as const) {
        const seal = add(head, DIR_VECTORS[d]);
        if (open(at(seal)) && !outlets.has(key(seal))) {
          warn("dropper-open-chute", seal, "chute", "A thrown item can miss the pressure plate. Close the sides and roof of the cell above the plate.", [gap]);
        }
      }
      continue;
    }

    if (facing !== "up" && facing !== "down") {
      // The growing tip may still be water in the saved build. A water channel alone is not a crop.
      if (!/:(kelp|kelp_plant)$/.test(target?.block.id ?? "") &&
          !(target?.block.id === "minecraft:water" && /:(kelp|kelp_plant)$/.test(at(gap)?.block.id ?? ""))) continue;
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        const corner = add(head, [x, 0, z]);
        if (open(at(corner)) && !outlets.has(key(corner)) && !hopper(at(below(corner)))) {
          warn("piston-crop-corner", corner, "column", "Kelp can escape through this corner during a cut. Close it with glass or collect the drop here.");
        }
      }
      continue;
    }
    if (facing !== "down") continue;
    if (target?.block.id.endsWith("shulker_box")) {
      const landing = at(gap);
      let end = gap;
      while (open(at(end)) && a.clear.has(key(end)) && !outlets.has(key(end))) end = below(end);
      if (high(at(end)) || low(at(end)) && !hopper(at(below(end)))) {
        warn("shulker-blocked-drop", end, "corner", "The broken box can rest here. Leave a clear fall to a collector or put a hopper under a bottom slab.");
      } else if (open(at(end)) && !outlets.has(key(end)) && !hopper(at(below(end)))) {
        warn("shulker-missing-collector", end, "corner", "The fall has no collector here. Add a hopper or declare the continuing drop path.");
      }
      for (const d of sides) {
        const side = add(head, DIR_VECTORS[d]);
        const neighbour = at(side);
        const ledge = below(side);
        const wall = at(ledge);
        const collector = below(ledge);
        if (neighbour?.block.id === "minecraft:comparator") {
          warn("shulker-comparator", side, "comparator", "A full box can land on the comparator. Read through a solid wall and stress repeated swaps.");
        }
        if (hopper(neighbour) && neighbour?.block.props.facing === OPPOSITE[d] && high(wall)) {
          warn("shulker-corner", ledge, "corner", "The high ledge under this feed hopper can eject a box through the corner. Use a bottom slab with a hopper below it.", [side, collector]);
        } else if (low(wall) && !hopper(at(collector))) {
          warn("shulker-uncollected-slab", ledge, "corner", "A low ledge alone leaves a box stranded. Put a collector directly under the slab.", [side, collector]);
        } else if (open(landing) && open(wall) && !outlets.has(key(ledge)) && !hopper(at(collector))) {
          warn("shulker-open-gap", ledge, "corner", "A descending box can leave the shaft here. Guard the gap or collect under this cell.", [side]);
        }
      }
    } else if (hopper(at(gap)) && (target?.block.id.endsWith("pumpkin") || !target && a.clear.has(key(head)))) {
      // A declared empty working cell above a hopper can receive a new block every cycle.
      for (const d of sides) {
        const exit = add(head, DIR_VECTORS[d]);
        const b = at(exit);
        if ((!open(b) && !low(b)) || hopper(at(below(exit))) || outlets.has(key(exit))) continue;
        warn("piston-drop-escape", exit, "guard", "A drop missed by the hopper can escape here. Add a wall or a collector below the exit.", [gap, below(exit)]);
      }
    }
  }
  return findings;
}
