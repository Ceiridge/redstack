import { add, assembly, rotateVec, sliceLabels } from "@redstack/core";
import { LAYER, LINE, sugarCaneShuttle } from "./sugar-cane-shuttle.js";

/**
 * One more layer for the sugar cane shuttle farm: from n to n + 1 layers. The slice is the (n+1)-layer build from
 * y = 6n − 2 (the towers' next block; the layer below has nothing else at that height but its machine's upper row)
 * to the new layer's top (6n + 4). Paste it with Litematica's replace mode "None": the slice's air must not erase the
 * machine of the layer below. The same slice fits every step, 6 blocks higher each time.
 */
export function addLayerSlice(lines = 20, n = 3) {
  const from = LAYER * n - 2;
  const to = LAYER * n + 4;
  return assembly("sugar-cane-shuttle-add-layer", (f) => {
    const next = sugarCaneShuttle(lines, n + 1).resolve();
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
      for (const n of i.template.accepted ?? []) {
        const at = add(i.origin, rotateVec(n.at, i.rotation));
        if (at[1] >= from && at[1] <= to) f.accept(n.code, at, n.reason);
      }
    }
    for (const l of sliceLabels(next, (p) => p[1] >= from && p[1] <= to)) f.label(l.cells, l.item, { frame: l.frame });
    const base = sugarCaneShuttle(lines, n).resolve();
    const lo = [Infinity, Infinity, Infinity];
    for (const b of base.blocks.values()) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, b.pos[k]!);
    const slo = [Infinity, Infinity, Infinity];
    for (const b of next.blocks.values()) if (b.pos[1] >= from && b.pos[1] <= to) for (let k = 0; k < 3; k++) slo[k] = Math.min(slo[k]!, b.pos[k]!);
    const [dx, dy, dz] = [0, 1, 2].map((k) => slo[k]! - lo[k]!) as [number, number, number];
    f.note(
      `Adds one layer (${(LINE * lines).toLocaleString("en-US")} plants, ${placed.toLocaleString("en-US")} blocks). Stop the farm first (both clock levers off, every machine docked west). Paste with Litematica's replace mode "None". For layer ${n + 1} its lowest north-west corner goes ${dx} east, ${dy} up and ${dz} south of the ${n}-layer schematic's lowest north-west corner; 6 higher for each next layer. Then water, then cane, then the levers on.`,
    );
  });
}

export default addLayerSlice(20, 3);

/** For `--settle`: the states come from the 4-layer build the slice is cut from */
export const settleContext = sugarCaneShuttle(20, 4);
