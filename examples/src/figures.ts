/**
 * Regenerates the pictures in docs/images. Run: pnpm figures
 *
 * The SVGs (debug view) are written directly. The 3D images need a browser:
 * this script writes out/*-3d.html; scripts/figures.sh turns them into PNGs
 * with headless Chrome (the README hero is docs/images/pumpkin-carving-3d.png).
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { type Assembly, B, runChecks } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import { defaultResourcePackPath, loadThreeSources, meshGlb, registry } from "@redstack/nucleation";
import { type RenderOptions, toHtml, toSvg, toVizModel } from "@redstack/viz";
import { cactusFarm } from "./cactus-farm.js";
import debuggerDemo from "./debugger-demo.js";
import { kelpFarm } from "./kelp-farm.js";
import { factory } from "./factory.js";
import { kelpTwin } from "./kelp-twin.js";
import carvingStation from "./pumpkin-carving-station.js";

function model(assembly: Assembly) {
  const resolved = assembly.resolve();
  const flow = analyzeFlow(resolved);
  return { resolved, model: toVizModel(resolved, flow, [...runChecks(resolved, { registry }), ...flow.diagnostics], { registry }) };
}

function svg(file: string, assembly: Assembly, options: RenderOptions): void {
  writeFileSync(`docs/images/${file}`, toSvg(model(assembly).model, options) + "\n");
  console.log(`docs/images/${file}`);
}

mkdirSync("docs/images", { recursive: true });
svg("cactus-farm.svg", cactusFarm(6), { unit: 18, background: "#f6f8fa" });
svg("debugger-demo.svg", debuggerDemo, { unit: 18, background: "#f6f8fa" });
svg("kelp-farm.svg", kelpFarm(2), { unit: 22, background: "#f6f8fa" });

if (existsSync(defaultResourcePackPath())) {
  // Embedded three.js (after pnpm assets) renders without network access; otherwise the pages load it from jsDelivr
  const three = loadThreeSources();
  const { resolved, model: m } = model(cactusFarm(8));
  mkdirSync("out", { recursive: true });
  writeFileSync("out/figure-3d.html", toHtml(m, { glb: meshGlb(resolved), three }));
  const kelp = model(kelpFarm(2));
  writeFileSync("out/kelp-farm-3d.html", toHtml(kelp.model, { glb: meshGlb(kelp.resolved), three }));
  const twin = model(kelpTwin());
  writeFileSync("out/kelp-twin-3d.html", toHtml(twin.model, { glb: meshGlb(twin.resolved), three }));
  // Hero picture: the blocks only, no findings or flow labels
  const facResolved = factory().resolve();
  writeFileSync("out/factory-3d.html", toHtml(toVizModel(facResolved, undefined, [], { registry }), { glb: meshGlb(facResolved), three }));
  // The station in the deepslate palette with decoration, a pumpkin just carved at P, as the player sees it while it runs
  const station = carvingStation.resolve({ palette: "deepslate", decor: true });
  const carved = { pos: [3, 0, 0] as const, block: B.of("minecraft:carved_pumpkin", { facing: "west" }), instanceId: "figure" };
  const carving = { ...station, blocks: new Map([...station.blocks, ["3,0,0", carved]]) };
  writeFileSync("out/pumpkin-carving-3d.html", toHtml(toVizModel(carving, undefined, [], { registry }), { glb: meshGlb(carving), three }));
  console.log("3D viewers ready in out/ (including factory-3d.html). Run scripts/figures.sh for the PNGs.");
}
