import { add, assembly, rotateVec, sliceLabels } from "@redstack/core";
import { PITCH, nameTagHub } from "./name-tag-hub.js";

/**
 * One more cell for the name tag hub factory: from n to n + 1 cells the same 296 cells change, shifted by PITCH per
 * cell (checked for 1→2 … 4→5), between x = PITCH·(n-1) - 1 and PITCH·(n-1) + 13. The slice holds the (n+1)-cell
 * build in that range and is pasted with Litematica's "Replace: All", so the old end (its sensors and stairs) becomes
 * air. Built from 3 cells: for n ≥ 2. From 1 to 2 the range reaches the output chests under cell 0, so that step has
 * its own slice (`addCellSlice(1)`), and the chests must be emptied first.
 */
export function addCellSlice(n: number) {
  const from = PITCH * (n - 1) - 1;
  const to = PITCH * (n - 1) + 13;
  return assembly(`name-tag-hub-add-cell-${n === 1 ? "1-to-2" : "n"}`, (f) => {
    const next = nameTagHub(n + 1).resolve();
    let placed = 0;
    for (const b of next.blocks.values()) {
      if (b.pos[0] < from || b.pos[0] > to) continue;
      f.block(b.block).at(b.pos);
      placed++;
    }
    // The cells the streams keep clear (flowing water, drops): the checks read them as such
    for (const c of next.clear.values()) if (c.pos[0] >= from && c.pos[0] <= to && !next.blocks.has(c.pos.join(","))) f.keepClear(c.pos);
    f.accept("leaky-water", [from - 1, -4, -5], "the slice ends here: the output stream goes on in the factory it is pasted onto");
    // The instructions at blocks inside the slice (the new crafter's seed) come along
    const seen = new Set<string>();
    for (const i of next.instances.values()) {
      for (const note of i.template.locatedNotes ?? []) {
        const at = add(i.origin, rotateVec(note.at, i.rotation));
        if (at[0] < from || at[0] > to || !next.blocks.has(at.join(",")) || seen.has(`${at.join(",")}|${note.text}`)) continue;
        seen.add(`${at.join(",")}|${note.text}`);
        f.note(note.text, at);
      }
    }
    // The item frames the whole build hangs on blocks of the slice, where it hangs them
    for (const l of sliceLabels(next, (p) => p[0] >= from && p[0] <= to)) f.label(l.cells, l.item, { frame: l.frame });
    const one = nameTagHub(1).resolve();
    const lo = [Infinity, Infinity, Infinity];
    for (const b of one.blocks.values()) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, b.pos[k]!);
    const slo = [Infinity, Infinity, Infinity];
    for (const b of next.blocks.values()) if (b.pos[0] >= from && b.pos[0] <= to) for (let k = 0; k < 3; k++) slo[k] = Math.min(slo[k]!, b.pos[k]!);
    const [dx, dy, dz] = [0, 1, 2].map((k) => slo[k]! - lo[k]!) as [number, number, number];
    f.note(
      n === 1
        ? `Turns the 1-cell factory into 2 cells (${placed.toLocaleString("en-US")} blocks). Empty the name tag chests first: this slice reaches them and "Replace: All" puts empty chests there. Dig 8 blocks further east, then paste with Litematica's replace mode "All", its lowest north-west corner ${dx} east, ${dy} up and ${dz} south of the 1-cell schematic's lowest north-west corner. Seed the new crafter (marked).`
        : `Adds one cell to a factory of 2 or more cells (${placed.toLocaleString("en-US")} blocks). Dig 8 blocks further east, then paste with Litematica's replace mode "All": the slice holds air where the old end's sensors stood. For the 3rd cell its lowest north-west corner goes ${dx} east, ${dy} up and ${dz} south of the 1-cell schematic's lowest north-west corner, 8 further east for each next cell. Seed the new crafter (marked).`,
    );
  });
}

export default addCellSlice(2);

/** For `--settle`: the states come from the 3-cell build the general slice is cut from */
export const settleContext = nameTagHub(3);
