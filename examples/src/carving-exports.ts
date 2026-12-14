/** Run the same player and flow checks against the published files. See docs/CLI.md. */
import { readFileSync } from "node:fs";
import { readSnapshot } from "@redstack/nucleation";
import type { Scenario } from "@redstack/testing";
import { hubTest } from "./pumpkin-carving-hub-v2.js";
import { carvingStationScenario } from "./pumpkin-carving-station.js";

function replay(name: string, file: string, test: Scenario): Scenario {
  const bytes = readFileSync(`out/${file}.litematic`);
  return { ...test, name, placement: "strict", repeats: 1, sampleEveryTicks: 6000, assembly: readSnapshot(test.assembly, bytes) };
}

export const scenarios = {
  "hub-export": () => replay("hub-export", "pumpkin-carving-hub-v2", hubTest("shift")),
  "hub-export-day": () => replay("hub-export-day", "pumpkin-carving-hub-v2", hubTest("day")),
  "station-export": () => replay("station-export", "pumpkin-carving-station-filtered", carvingStationScenario(undefined, 72_000, {}, 20)),
};
