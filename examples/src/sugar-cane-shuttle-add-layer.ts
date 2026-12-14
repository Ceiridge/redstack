import { extension } from "@redstack/core";
import { LAYER, LINE, sugarCaneShuttle } from "./sugar-cane-shuttle.js";

export function addLayerSlice(lines = 20, n = 3) {
  const { slice } = extension(sugarCaneShuttle(lines, n), sugarCaneShuttle(lines, n + 1), {
    name: "sugar-cane-shuttle-add-layer", axis: 1,
  });
  slice.note(`Adds ${LINE * lines} plants. Turn both clocks off and dock all machines west. Move the slice up ${LAYER} blocks per additional layer. Place water, then cane, then turn the clocks on.`);
  return slice;
}

export default addLayerSlice();
export const settleContext = sugarCaneShuttle(20, 4);
