import { consoleTrials, recyclingStation } from "./auto-console.js";

export const corner = recyclingStation("auto-console-corner", [5, 8, 6]);
export const scenarios = consoleTrials(corner);
export default corner.design;
