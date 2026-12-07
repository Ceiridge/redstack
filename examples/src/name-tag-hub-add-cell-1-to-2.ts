import { addCellSlice } from "./name-tag-hub-add-cell.js";
import { nameTagHub } from "./name-tag-hub.js";

export default addCellSlice(1);

/** For `--settle`: the states come from the 2-cell build this slice is cut from */
export const settleContext = nameTagHub(2);
