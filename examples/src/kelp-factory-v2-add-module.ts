import { extension } from "@redstack/core";
import { PITCH, kelpFactoryV2 } from "./kelp-factory-v2.js";

export const settleContext = kelpFactoryV2(2);
const plan = extension(kelpFactoryV2(1), settleContext, { name: "kelp-factory-v2-add-module", axis: 0 });
export const ADD_FROM_X = Math.min(...plan.changed.map(p => p[0]));
export const ADD_TO_X = Math.max(...plan.changed.map(p => p[0]));
plan.slice.note(`Dig ${PITCH} blocks further east. The slice replaces the old lane ends with air. Move it ${PITCH} blocks east for each additional module.`);
export default plan.slice;
