#!/usr/bin/env node
/** Verify the packed output of equal-length Hard replays. Do not mix builds or count open boxes. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { raidFarmModel, raidFarmTwoBottles } from "../examples/dist/raid-farm.js";

const args = process.argv.slice(2);
const hub = args[0] === "--hub" ? await import("../examples/dist/raid-hub.js") : undefined;
const [file, ...reports] = args.slice(hub ? 1 : 0);
if (!file || !reports.length) throw new Error("Specify a settled raid .litematic and one or more delivery reports.");
const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
const model = raidFarmModel();
const period = hub?.clock.period ?? model.clock.period;
const items = ["minecraft:totem_of_undying", "minecraft:saddle", "minecraft:redstone"];
const box = "minecraft:shulker_box";
const starts = new Set();
let duration;
const rates = reports.map(path => {
  const r = JSON.parse(readFileSync(path, "utf8"));
  if (r.farm !== (hub?.default ?? raidFarmTwoBottles).name || r.replay?.placement !== "strict" || r.replay.sha256 !== sha256 ||
      r.difficulty !== "hard" || r.mode !== "long" || !r.bedClaimedAfter || !r.finished || !r.deliveryOnly) {
    throw new Error(`${path}: run long --delivery-only --replay with the selected two-bottle build.`);
  }
  duration ??= r.ticks;
  if (starts.has(r.started) || !Number.isSafeInteger(r.ticks) || r.ticks < 72000 || Math.abs(r.ticks - duration) > 2) {
    throw new Error(`${path}: supply independent runs of the same duration, at least one game hour each.`);
  }
  starts.add(r.started);
  const bottles = -r.drops["minecraft:ominous_bottle"];
  if (Math.abs(bottles - 2 * r.ticks / period) > 1 || !(bottles > 0) || Number(r.botInventoryBottles)) {
    throw new Error(`${path}: check the clock, supply and held use.`);
  }
  if (hub && (r.drained?.carts !== hub.pickups.length || r.drained.cargo || r.drained.loose || r.drained.raiders ||
      r.drained.bottles !== r.bottlesLeft)) throw new Error(`${path}: check the master brake and pickup carts.`);
  for (const stock of [r.shipped, r.openBoxes, ...(hub ? [r.drained.shipped, r.drained.open] : [])]) {
    if (Object.keys(stock).some(id => id !== box && !items.includes(id))) throw new Error(`${path}: unexpected item in a loader or output.`);
  }
  const [totems, saddles, dust] = items.map(i => r.shipped[i] ?? 0);
  if ((totems + saddles) % 27 || dust % 1728 || (totems + saddles) / 27 + dust / 1728 !== r.shipped[box]) {
    throw new Error(`${path}: outputs do not match complete shulker boxes.`);
  }
  // A cold start can end one wave set and one mixed box short.
  const complete = Math.floor(r.ticks / period);
  if (totems < complete * model.perRaid[items[0]] - 27) throw new Error(`${path}: check missed waves or a blocked totem path.`);
  return [totems, saddles, dust, bottles].map(n => n * 72000 / r.ticks);
});
console.log(`${rates.length} strict Hard replay(s), ${duration} ticks, SHA-256 ${sha256}`);
for (const [i, id] of [...items, "minecraft:ominous_bottle"].entries()) {
  const mean = rates.reduce((s, row) => s + row[i], 0) / rates.length;
  const sd = Math.sqrt(rates.reduce((s, row) => s + (row[i] - mean) ** 2, 0) / (rates.length - 1));
  console.log(`${id}: ${mean.toFixed(2)}${rates.length > 1 ? ` ± ${sd.toFixed(2)}` : ""}/h`);
}
