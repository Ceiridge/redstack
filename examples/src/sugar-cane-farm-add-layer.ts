import { add, assembly, rotateVec } from "@redstack/core";
import { LAYER, sugarCaneFarm } from "./sugar-cane-farm.js";

/**
 * One more layer for the sugar cane farm (5 modules wide): from n to n + 1 layers everything between the old roof
 * (y = 6n − 1, which becomes the new layer's floor with its shaft holes) and the new roof (y = 6n + 5) changes, plus
 * the torch tower's next segment and the new layer's edge detector. The slice is the (n+1)-layer build in that
 * height range, pasted with Litematica's "Replace: All" (its air opens the shafts in the old roof). The same slice
 * fits every step, 6 blocks higher each time.
 */
export function addLayerSlice(modules = 5, n = 3) {
  const from = LAYER * n - 1;
  const to = LAYER * n + 5;
  return assembly(`sugar-cane-farm-add-layer`, (f) => {
    const next = sugarCaneFarm(modules, n + 1).resolve();
    let placed = 0;
    for (const b of next.blocks.values()) {
      if (b.pos[1] < from || b.pos[1] > to) continue;
      f.block(b.block).at(b.pos);
      placed++;
    }
    for (const c of next.clear.values()) if (c.pos[1] >= from && c.pos[1] <= to && !next.blocks.has(c.pos.join(","))) f.keepClear(c.pos);
    const seen = new Set<string>();
    for (const i of next.instances.values()) {
      for (const note of i.template.locatedNotes ?? []) {
        const at = add(i.origin, rotateVec(note.at, i.rotation));
        if (at[1] < from || at[1] > to || seen.has(`${at.join(",")}|${note.text}`)) continue;
        seen.add(`${at.join(",")}|${note.text}`);
        f.note(note.text, at);
      }
    }
    const base = sugarCaneFarm(modules, n).resolve();
    const lo = [Infinity, Infinity, Infinity];
    for (const b of base.blocks.values()) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, b.pos[k]!);
    const slo = [Infinity, Infinity, Infinity];
    for (const b of next.blocks.values()) if (b.pos[1] >= from && b.pos[1] <= to) for (let k = 0; k < 3; k++) slo[k] = Math.min(slo[k]!, b.pos[k]!);
    const [dx, dy, dz] = [0, 1, 2].map((k) => slo[k]! - lo[k]!) as [number, number, number];
    f.note(
      `Adds one layer (${(2 * 15 * modules).toLocaleString("en-US")} plants, ${placed.toLocaleString("en-US")} blocks). Paste with Litematica's replace mode "All": its air opens the shafts in the old roof. For the 4th layer its lowest north-west corner goes ${dx} east, ${dy} up and ${dz} south of the ${n}-layer schematic's lowest north-west corner; 6 higher for each next layer. Place the water first, then the cane.`,
    );
  });
}

export default addLayerSlice(5, 3);

/** For `--settle`: the states come from the 4-layer build the slice is cut from */
export const settleContext = sugarCaneFarm(5, 4);
