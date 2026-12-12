/**
 * Static checks for styled blocks (palette.ts): a restyled block must behave like the block it
 * replaced, wood from a material role must not stand near lava or fire, no restyled block may
 * occlude or dampen vibrations near a sculk sensor, and none may sit above or below a note block.
 */

import type { ResolvedAssembly } from "./assembly.js";
import { FIRE_SOURCES, behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { type Vec3, key } from "./geometry.js";
import { nearFire, pinnedCells } from "./palette.js";

const SCULK_SENSORS = new Set(["minecraft:sculk_sensor", "minecraft:calibrated_sculk_sensor"]);
/** A calibrated sculk sensor listens 16 blocks far */
const SCULK_RANGE = 16;

/** Wool and carpets occlude or dampen vibrations (vanilla tags occludes_vibration_signals, dampens_vibrations). */
export function blocksVibrations(id: string): boolean {
  return /^minecraft:[a-z_]+_(wool|carpet)$/.test(id);
}

export function checkStyle(a: ResolvedAssembly): Diagnostic[] {
  const out: Diagnostic[] = [];
  const fires: Vec3[] = [];
  const sensors: Vec3[] = [];
  for (const b of a.blocks.values()) {
    if (FIRE_SOURCES.has(b.block.id)) fires.push(b.pos);
    if (SCULK_SENSORS.has(b.block.id)) sensors.push(b.pos);
  }
  const pinned = pinnedCells(a);
  for (const b of a.blocks.values()) {
    const at = { at: b.pos, instances: [b.instanceId] };
    if (b.restyledFrom !== undefined) {
      const was = behaviourOf(b.restyledFrom);
      const now = behaviourOf(b.block.id);
      if (!was || !now || was.class !== now.class) {
        out.push({
          severity: "error",
          code: "style-changes-behaviour",
          message: `${b.instanceId}: ${b.restyledFrom} was restyled to ${b.block.id}, which ${now ? `is a ${now.class} block` : "is in no block class"}${was ? ` (was ${was.class})` : ""}; a palette may only swap blocks of one class.`,
          ...at,
        });
      }
      if (pinned.has(key(b.pos)) && b.restyledFrom !== b.block.id) {
        out.push({ severity: "error", code: "style-changes-instrument", message: `${b.instanceId}: ${b.restyledFrom} next to a note block was restyled to ${b.block.id}; the note block's instrument would change.`, ...at });
      }
      if (blocksVibrations(b.block.id) && sensors.some((s) => Math.max(...[0, 1, 2].map((i) => Math.abs(s[i]! - b.pos[i]!))) <= SCULK_RANGE)) {
        out.push({ severity: "error", code: "style-blocks-vibrations", message: `${b.instanceId}: restyled to ${b.block.id}, which blocks vibrations, near a sculk sensor.`, ...at });
      }
    }
    if (b.block.role && behaviourOf(b.block.id)?.flammable && nearFire(fires, b.pos)) {
      out.push({
        severity: "error",
        code: "flammable-near-fire",
        message: `${b.instanceId}: ${b.block.id} (material "${b.block.role}") burns and is within reach of lava or fire; choose a block that does not burn.`,
        ...at,
      });
    }
  }
  return out;
}
