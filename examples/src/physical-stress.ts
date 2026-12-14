import { stressTests } from "@redstack/testing";
import { hubV2 } from "./pumpkin-carving-hub-v2.js";

/** Reproduce the installed paths on the current hub, with the player idle. */
const plan = stressTests(hubV2.resolve(), { name: "hub", boxStock: 110, swaps: 48 });
if (plan.missing.length) throw new Error(plan.missing.map(d => d.message).join("\n"));
export const scenarios = plan.suite;
