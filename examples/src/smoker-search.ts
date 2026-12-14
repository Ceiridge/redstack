import { variantGrid } from "@redstack/testing";
import { productionScenario, stationFigures } from "./kelp-smoker-station.js";

/** Compare real assemblies rather than multiplying the results of one smoker line. */
export const scenarios = variantGrid("smoke", {
  packing: ["compact", "bank", "stack"], smokers: [20, 40, 80], bufferHours: [3, 5],
}, p => productionScenario(p, p.smokers === 20 ? 2 : 1), p => {
  const capacity = stationFigures(p).stockHours;
  // The compact design sometimes rounds both requests up to the same whole tier.
  return capacity >= p.bufferHours && (p.bufferHours === 3 || stationFigures({ ...p, bufferHours: 3 }).stockHours !== capacity);
});
