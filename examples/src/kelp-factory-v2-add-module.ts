import { add, assembly, rotateVec, sliceLabels } from "@redstack/core";
import { PITCH, kelpFactoryV2 } from "./kelp-factory-v2.js";

/**
 * Turns a kelp factory with n modules into one with n + 1: the cells x = 1 … 2·PITCH − 4 of the two-module build,
 * pasted with Litematica's "Replace: All" so that the old lane ends become air. From n to n + 1 the same 3,285 cells
 * change, shifted by PITCH per module (checked for 1→2, 2→3 and 3→4), so this one slice serves every step: for the
 * (n+1)th module its west edge goes to x = 1 + PITCH·(n − 1) of the factory.
 */
export const ADD_FROM_X = 1;
export const ADD_TO_X = 2 * PITCH - 4;

export default assembly("kelp-factory-v2-add-module", (f) => {
  const two = kelpFactoryV2(2).resolve();
  const one = kelpFactoryV2(1).resolve();
  const lo = [Infinity, Infinity, Infinity];
  for (const b of one.blocks.values()) for (let i = 0; i < 3; i++) lo[i] = Math.min(lo[i]!, b.pos[i]!);
  const sliceLo = [Infinity, Infinity, Infinity];
  let placed = 0;
  for (const b of two.blocks.values()) {
    if (b.pos[0] < ADD_FROM_X || b.pos[0] > ADD_TO_X) continue;
    f.block(b.block).at(b.pos);
    for (let i = 0; i < 3; i++) sliceLo[i] = Math.min(sliceLo[i]!, b.pos[i]!);
    placed++;
  }
  // The instructions at blocks inside the slice (seeds, locked slots, reference items) come along
  const seen = new Set<string>();
  for (const i of two.instances.values()) {
    for (const n of i.template.locatedNotes ?? []) {
      const at = add(i.origin, rotateVec(n.at, i.rotation));
      if (at[0] < ADD_FROM_X || at[0] > ADD_TO_X || !two.blocks.has(at.join(","))) continue;
      if (seen.has(`${at.join(",")}|${n.text}`)) continue;
      seen.add(`${at.join(",")}|${n.text}`);
      f.note(n.text, at);
    }
    // … and the findings the components judged acceptable there (waterlogged chests nobody opens)
    for (const n of i.template.accepted ?? []) {
      const at = add(i.origin, rotateVec(n.at, i.rotation));
      if (at[0] >= ADD_FROM_X && at[0] <= ADD_TO_X && two.blocks.has(at.join(","))) f.accept(n.code, at, n.reason);
    }
  }
  // The item frames the whole build hangs on blocks of the slice, where it hangs them
  for (const l of sliceLabels(two, (p) => p[0] >= ADD_FROM_X && p[0] <= ADD_TO_X)) f.label(l.cells, l.item, { frame: l.frame });
  // Litematica places a schematic by its lowest north-west corner: where that goes, relative to the first build's
  const [dx, dy, dz] = [0, 1, 2].map((i) => sliceLo[i]! - lo[i]!) as [number, number, number];
  f.note(
    `Adds one module to the kelp factory (${placed.toLocaleString("en-US")} blocks). Dig the room ${PITCH} blocks further east first. ` +
      `Paste with Litematica's replace mode "All": the slice holds air where the old lane ends stood. ` +
      `Its lowest north-west corner goes ${dx} east, ${dy} up and ${dz} south of the factory schematic's lowest north-west corner for the 2nd module, ${PITCH} further east for each next one (3rd: ${dx + PITCH} east).`,
  );
});

/** For `--settle`: the states come from the 2-module build this slice is cut from */
export const settleContext = kelpFactoryV2(2);
