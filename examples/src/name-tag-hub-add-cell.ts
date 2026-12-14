import { extension } from "@redstack/core";
import { PITCH, nameTagHub } from "./name-tag-hub.js";

export function addCellSlice(n: number) {
  const { slice, changed } = extension(nameTagHub(n), nameTagHub(n + 1), {
    name: `name-tag-hub-add-cell-${n === 1 ? "1-to-2" : "n"}`, axis: 0,
  });
  const from = Math.min(...changed.map(p => p[0]));
  slice.accept("leaky-water", [from - 1, -4, -5], "the output stream continues in the existing factory");
  slice.note(`Dig ${PITCH} blocks further east. ${n === 1 ? "Empty the name tag chests first. Use the general slice after this step." : `From ${n} cells, move the slice ${PITCH} blocks east per additional cell.`} Seed the marked crafter.`);
  return slice;
}

export default addCellSlice(2);
export const settleContext = nameTagHub(3);
