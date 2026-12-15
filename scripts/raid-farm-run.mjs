#!/usr/bin/env node
/**
 * Raid farm runs on the Fabric test server (docs/experiments/raid-farm.md). Builds `raidFarmTwoBottles` (or the
 * export named by --farm) at a fresh void origin through the Fabric backend, then drives and watches raids over RCON.
 *
 *   node --env-file=.env scripts/raid-farm-run.mjs spawn-kill --raids 5     # S1 + S2: Bad Omen II by /effect, n raids
 *   node --env-file=.env scripts/raid-farm-run.mjs loop --periods 3          # S4: the farm's own clock, bottles, held click
 *   node --env-file=.env scripts/raid-farm-run.mjs long --hours 6            # S5
 *
 * Options: --origin x,y,z (default 4000,100,4000), --amplifiers 1,0,3 (S4/S5: bottle levels in the feeder, cycled),
 * --out file.json (default out/reports/raid-farm-<mode>.json). --delivery-only skips the per-wave probes.
 * --replay file.litematic places a settled export strictly. --guide adds the continuous experimental walls.
 * --hub uses V2. Add --lift file.litematic to test installation, all five chest clicks and the warning lamps.
 * Sets difficulty hard (the test server runs peaceful)
 * and puts it back afterwards. Needs REDSTACK_RCON_* (and REDSTACK_WORLD_DIR is not needed).
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { FabricCarpetBackend, Rcon, countItemsInSnbt, parseNbt } from "../packages/backend-fabric/dist/index.js";
import { scenario } from "../packages/testing/dist/index.js";
import { readSnapshot } from "../packages/nucleation/dist/index.js";
import * as farm from "../examples/dist/raid-farm.js";

const args = process.argv.slice(2);
const mode = args[0] ?? "spawn-kill";
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const origin = opt("origin", "4000,100,4000").split(",").map(Number);
const raids = Number(opt("raids", "5"));
const periods = Number(opt("periods", "3"));
const hours = Number(opt("hours", "6"));
const amplifiers = opt("amplifiers", "1").split(",").map(Number);
const out = resolve(opt("out", `out/reports/raid-farm-${mode}.json`));
const BOT = "redstack";
const watchSorter = args.includes("--watch-sorter");
const watchRavagers = args.includes("--watch-ravagers");
const watchItems = args.includes("--watch-items");
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const hub = args.includes("--hub") ? await import("../examples/dist/raid-hub.js") : undefined;
const player = hub?.PLAYER ?? farm.PLAYER;
const design = (hub ?? farm)[opt("farm", hub ? "default" : "raidFarmTwoBottles")];
const replay = opt("replay");
const bytes = replay && readFileSync(replay);
const r = bytes ? readSnapshot(design.resolve(), bytes) : design.resolve();
const w = (p) => [origin[0] + p[0], origin[1] + p[1], origin[2] + p[2]];
const W = (p) => w(p).join(" ");
const levers = Object.fromEntries(
  [...r.blocks.values()].filter((b) => b.block.id === "minecraft:lever").map((b) => [b.instanceId.split("/")[0].replace(/#\d+$/, ""), b.pos]),
);
const containers = [...r.blocks.values()]
  .filter((b) => /chest|hopper|dropper|dispenser|shulker_box|barrel/.test(b.block.id))
  .map((b) => b.pos);
const feederChest = [...r.blocks.values()].find((b) => b.instanceId.startsWith(hub ? "SupplyChest#3" : "PulseFeeder") && b.block.id === "minecraft:chest");

// ---- RCON helpers -------------------------------------------------------------------------------------------------
const rcon = await Rcon.connect(process.env.REDSTACK_RCON_HOST ?? "127.0.0.1", Number(process.env.REDSTACK_RCON_PORT ?? 25575), process.env.REDSTACK_RCON_PASSWORD);
const cmd = (c) => rcon.command(c);
const gameTime = async () => Number(/(\d+)\s*tick/i.exec(await cmd("time query gametime"))[1]);
async function sprint(n) {
  await cmd(`tick sprint ${n}`);
  for (let i = 0; ; i++) {
    const q = await cmd("tick query");
    if (!/sprinting/i.test(q)) {
      if (!/frozen/i.test(q)) await cmd("tick freeze");
      return gameTime();
    }
    await new Promise((res) => setTimeout(res, Math.min(100, 5 + i * 5)));
  }
}
const count = async (sel) => {
  const m = /count:\s*(\d+)/i.exec(await cmd(`execute if entity ${sel}`));
  return m ? Number(m[1]) : 0;
};
const effects = async () => {
  const t = await cmd(`data get entity ${BOT} active_effects`);
  const out = {};
  for (const m of t.matchAll(/\{([^{}]*id: "minecraft:(\w+)"[^{}]*)\}/g)) {
    const amp = /amplifier: (\d+)b/.exec(m[1]);
    const dur = /duration: (-?\d+)/.exec(m[1]);
    out[m[2]] = { amplifier: amp ? Number(amp[1]) : 0, duration: dur ? Number(dur[1]) : 0 };
  }
  return out;
};
async function totals(cells = containers) {
  const sum = {};
  for (const p of cells) for (const [id, n] of countItemsInSnbt(await cmd(`data get block ${W(p)} Items`))) sum[id] = (sum[id] ?? 0) + n;
  return sum;
}
const productCells = [...r.blocks.values()].filter(b => b.block.id === "minecraft:chest" && b.instanceId.startsWith("DoubleChest")).map(b => b.pos);
const activeBoxes = [...r.blocks.values()].filter(b => b.block.id === "minecraft:shulker_box").map(b => b.pos);
/** The raids in raids.dat (needs REDSTACK_WORLD_DIR): status, waves spawned, omen level, centre, ticks active */
async function raidState() {
  const dir = process.env.REDSTACK_WORLD_DIR;
  if (!dir) return undefined;
  await cmd("save-all flush");
  try {
    const nbt = parseNbt(gunzipSync(readFileSync(`${dir}/data/minecraft/raids.dat`)));
    const list = nbt.data?.raids ?? [];
    return JSON.parse(JSON.stringify(list, (k, v) => (typeof v === "bigint" ? Number(v) : v)));
  } catch (e) {
    return String(e);
  }
}
const TYPES = ["pillager", "vindicator", "evoker", "witch", "ravager"];
const rel = (p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]].map((v) => Math.round(v * 100) / 100);

/** Logs every raider not seen before: type, position at first sight (relative), wave; tags it */
async function newRaiders(now) {
  const seen = [];
  for (const t of TYPES) {
    for (let guard = 0; guard < 40; guard++) {
      const sel = `@e[type=minecraft:${t},tag=!rs,limit=1]`;
      const pos = /\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/.exec(await cmd(`execute as ${sel} run data get entity @s Pos`));
      if (!pos) break;
      const wave = /:\s*(\d+)\s*$/.exec(await cmd(`execute as ${sel} run data get entity @s Wave`));
      const riding = /entity data/.test(await cmd(`execute as ${sel} run data get entity @s RootVehicle`));
      await cmd(`execute as ${sel} run tag @s add rs`);
      seen.push({ tick: now, type: t, at: rel([Number(pos[1]), Number(pos[2]), Number(pos[3])]), wave: wave ? Number(wave[1]) : undefined, riding });
    }
  }
  return seen;
}

// ---- Build ----------------------------------------------------------------------------------------------------------
const backend = new FabricCarpetBackend({ password: process.env.REDSTACK_RCON_PASSWORD, host: process.env.REDSTACK_RCON_HOST, port: Number(process.env.REDSTACK_RCON_PORT ?? 25575), origin, log });
const leverOn = (name) => (levers[name] ? [{ type: "use", at: levers[name] }] : []);
log(`building ${r.name} at ${origin.join(",")}: ${r.blocks.size} blocks; levers ${JSON.stringify(levers)}`);
await backend.run(
  scenario(r, {
    name: "raid-farm-build",
    requires: ["items", "redstone", "block-updates", "fake-player"],
    world: { terrain: "void", afkSpot: player },
    durationTicks: 1,
    warmupTicks: 0,
    sampleEveryTicks: 1,
    repeats: 1,
    placement: bytes ? "strict" : "with-updates",
    actions: [...leverOn("SpawnDeck"), ...leverOn("DropSorter"), ...leverOn("ComparatorClock")],
    measure: { containers: [], items: [] },
    expectations: [],
  }),
);

const report = { mode, origin, farm: r.name, started: new Date().toISOString(), difficulty: "hard", raids: [], notes: [] };
if (bytes) report.replay = { placement: "strict", sha256: createHash("sha256").update(bytes).digest("hex") };
const previousDifficulty = /difficulty is (\w+)/i.exec(await cmd("difficulty"))?.[1] ?? "peaceful";
report.previousDifficulty = previousDifficulty;
await cmd("difficulty hard");
report.simulationDistance = 4; // server.properties of the test server
await cmd("gamerule spawn_mobs false");
await cmd(`kill @e[type=!minecraft:player,type=!minecraft:item_frame,type=!minecraft:hopper_minecart]`);
const cartSelector = `@e[type=hopper_minecart,x=${origin[0]-6},y=${origin[1]-7},z=${origin[2]-6},dx=6,dy=4,dz=9]`;
if (hub && await count(cartSelector) !== hub.pickups.length) throw new Error("Missing pickup carts.");
if (hub && bytes) {
  for (const { pos, block, instanceId } of r.blocks.values()) {
    if (instanceId.startsWith("OmenClock") && block.id.endsWith("copper_bulb") &&
        !/passed/.test(await cmd(`execute if block ${W(pos)} waxed_copper_bulb[lit=false]`))) {
      throw new Error(`The divider is not ready at ${pos}. Check the placement pulse before stocking bottles.`);
    }
  }
}

// Isolated flight experiment: prevent lateral drift below the pusher.
if (args.includes("--guide")) {
  report.guide = true;
  for (const [a, b] of [[[-5, 4, -5], [-5, 93, 2]], [[-1, 4, -5], [-1, 93, 2]],
    [[-4, 4, -5], [-2, 93, -5]], [[-4, 4, 2], [-2, 93, 2]]]) {
    const result = await cmd(`fill ${W(a)} ${W(b)} minecraft:glass keep`);
    log(result);
  }
}

if (hub && opt("lift")) {
  const { board, fitPickups, panel } = await import("./raid-commission.mjs");
  report.fitted = await fitPickups({ cmd, sprint, W, r, cartSelector });
  report.arrivals = await board({ cmd, sprint, W, r, origin, file: opt("lift") });
  report.panel = await panel({ cmd, sprint, W, player, BOT, bottleAim: hub.bottleAim });
  log(`Lift ticks ${report.arrivals}; console ${JSON.stringify(report.panel)}`);
}

// ---- Empty shulker boxes in the loaders' supply chests (an operator keeps them stocked) ----------------------------
for (const b of r.blocks.values()) {
  if (b.block.id !== "minecraft:chest" || !b.instanceId.startsWith("SupplyChest") || b.instanceId === feederChest?.instanceId) continue;
  for (let slot = 0; slot < 27; slot++) await cmd(`item replace block ${W(b.pos)} container.${slot} with minecraft:shulker_box 1`);
}

// ---- Villager -------------------------------------------------------------------------------------------------------
if (!report.arrivals) await cmd(`summon minecraft:villager ${w([0, 0, -1]).map((v, i) => (i === 1 ? v : v + 0.5)).join(" ")}`);
let claimed;
for (let t = 0; t < 6000; t += 100) {
  await sprint(100);
  const mem = await cmd(`execute as @e[type=minecraft:villager,limit=1] run data get entity @s Brain.memories`);
  if (/minecraft:home/.test(mem)) {
    claimed = t + 100;
    break;
  }
}
log(claimed !== undefined ? `villager claimed the bed after ${claimed} ticks` : "villager did NOT claim the bed");
report.bedClaimedAfter = claimed ?? null;
if (claimed === undefined) {
  await finish();
  process.exit(1);
}

// ---- Bot: empty selected slot, everything else full, looking at the glass, holding right-click ----------------------
async function botReady(hold) {
  await cmd(`tp ${BOT} ${w(player).map((v, i) => (i === 1 ? v : v + 0.5)).join(" ")}`);
  await cmd(`gamemode survival ${BOT}`);
  await cmd(`effect give ${BOT} minecraft:resistance infinite 4 true`);
  await cmd(`item replace entity ${BOT} hotbar.0 with minecraft:air`);
  for (let i = 1; i < 9; i++) await cmd(`item replace entity ${BOT} hotbar.${i} with minecraft:cobblestone 64`);
  for (let i = 0; i < 27; i++) await cmd(`item replace entity ${BOT} inventory.${i} with minecraft:cobblestone 64`);
  await cmd(`item replace entity ${BOT} weapon.offhand with minecraft:air`);
  await cmd(`player ${BOT} hotbar 1`);
  const look = w([player[0] + (hub ? 0.5 : 1.5), player[1] + 1.5, player[2] + (hub ? 1.5 : 0.5)]);
  await cmd(`player ${BOT} look at ${look.join(" ")}`);
  // A held right-click keeps using: Carpet's `use continuous`. (`use interval 4` releases between clicks and interrupts
  // every drink: the bottles piled up in the hand undrunk.)
  if (hold) await cmd(`player ${BOT} use continuous`);
}

/**
 * Watches the game until `until(state)` is true or `maxTicks` pass, stepping `step` ticks; returns the raid records.
 * A raid record: Raid Omen start, raiders seen per wave, last death per wave, survivors, vexes.
 */
async function watch(maxTicks, step, until) {
  const t0 = await gameTime();
  let now = t0;
  const records = [];
  let cur;
  let lastAlive = 0;
  let lastBad = false;
  let wallMs = 0;
  let ticks = 0;
  while (now - t0 < maxTicks) {
    const s0 = Date.now();
    const next = await sprint(step);
    wallMs += Date.now() - s0;
    ticks += next - now;
    now = next;
    if (watchSorter) await sorterCheck(now);
    if (watchRavagers) await ravagerCheck(now);
    if (watchItems && now % 20 < step) await itemCheck(now);
    const eff = await effects();
    if (eff.bad_omen && !lastBad) log(`Bad Omen ${eff.bad_omen.amplifier + 1}`);
    lastBad = !!eff.bad_omen;
    if (eff.raid_omen && (!cur || cur.closed)) {
      cur = { omenStart: now, omenAmplifier: eff.raid_omen.amplifier, raiders: [], lastDeaths: {}, survivors: 0, vexes: 0 };
      records.push(cur);
      log(`Raid Omen ${eff.raid_omen.amplifier + 1} (${eff.raid_omen.duration} ticks left)`);
    }
    const seen = await newRaiders(now);
    if (seen.length && !cur) {
      cur = { omenStart: null, raiders: [], lastDeaths: {}, survivors: 0, vexes: 0 };
      records.push(cur);
    }
    if (cur && seen.length) cur.raiders.push(...seen);
    const alive = await count("@e[type=#minecraft:raiders]");
    if (cur && alive === 0 && lastAlive > 0) {
      const wave = Math.max(0, ...cur.raiders.map((x) => x.wave ?? 0));
      cur.lastDeaths[wave] = now;
      cur.lastDeathAt = now;
    }
    lastAlive = alive;
    // At 4,352 ticks the next omen may already be visible after the 640-tick
    // victory interval. A shorter quiet gap can only be an inter-wave pause.
    if (cur && !cur.closed && alive === 0 && cur.lastDeathAt !== undefined && now - cur.lastDeathAt > 500) cur.closed = true;
    if (cur) {
      cur.vexes = Math.max(cur.vexes, await count("@e[type=minecraft:vex]"));
      const low = await count(`@e[type=#minecraft:raiders,y=${origin[1] - 40},dy=40]`);
      cur.survivors = Math.max(cur.survivors, low);
    }
    if (cur && (now - t0) % 100 < step) {
      const st = await raidState();
      const brief = JSON.stringify(st);
      if (brief !== cur.lastState) {
        (cur.states ??= []).push({ tick: now, raids: st });
        cur.lastState = brief;
      }
    }
    if (await until({ now, alive, eff, cur, records })) break;
  }
  return { records, msPerTick: ticks ? wallMs / ticks : 0, ticks };
}

/** --watch-sorter: logs the sorter's dropper D whenever it holds two items or more, a banner south of it, or a totem or saddle in the hopper under it (the way to the lava) */
const sorterBlocks = [...r.blocks.values()].filter((b) => b.instanceId === "DropSorter#1" && /hopper|dropper/.test(b.block.id));
const slots = async (p) => [...(await cmd(`data get block ${W(p)} Items`)).matchAll(/Slot: (\d+)b, id: "minecraft:(\w+)"(?:, count: (\d+))?/g)].map((m) => `${m[1]}:${m[2]}${m[3] ? "x" + m[3] : ""}`);
const D = hub?.SORTER_AT ?? [-4, -13, 1];
async function sorterCheck(now) {
  const d = await slots(D);
  const s = await slots([D[0], D[1], D[2] + 1]);
  const n = await slots([D[0], D[1] - 1, D[2]]);
  if (d.length >= 2 || s.some((x) => x.includes("banner")) || n.some((x) => /totem|saddle/.test(x))) {
    const all = {};
    for (const b of sorterBlocks) { const c = await slots(b.pos); if (c.length) all[b.pos.join(",")] = c.join(" "); }
    log(`t=${now} D=[${d.join(" ")}] S=[${s.join(" ")}] ${JSON.stringify(all)}`);
  }
}

/** --watch-ravagers: logs every ravager east of the fall line (centre east of x = −1.4), from the deck down to the pen */
async function ravagerCheck(now) {
  const t = await cmd(`execute as @e[type=ravager,x=${origin[0] - 0.4},y=${origin[1] + 3},z=${origin[2] - 6},dx=8,dy=99,dz=12] run data get entity @s Pos`);
  for (const m of t.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)) log(`t=${now} ravager at ${JSON.stringify(rel([Number(m[1]), Number(m[2]), Number(m[3])]))}`);
}

let lastArrows = 0;
/** --watch-items: logs totems and saddles lying anywhere but over the kill floor's hoppers, and the number of arrows around the farm when it changes */
async function itemCheck(now) {
  const arrows = await count(`@e[type=arrow,x=${origin[0] - 20},y=${origin[1] - 25},z=${origin[2] - 20},dx=40,dy=125,dz=40]`);
  if (arrows !== lastArrows) log(`t=${now} arrows: ${arrows}`);
  lastArrows = arrows;
  for (const id of ["totem_of_undying", "saddle"]) {
    const t = await cmd(`execute as @e[type=item,nbt={Item:{id:"minecraft:${id}"}}] run data get entity @s Pos`);
    for (const m of t.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)) {
      const p = rel([Number(m[1]), Number(m[2]), Number(m[3])]);
      const overFloor = p[0] >= -5 && p[0] < 0 && p[2] >= -5 && p[2] < 2 && p[1] < 90;
      if (!overFloor) log(`t=${now} ${id} item at ${JSON.stringify(p)}`);
    }
  }
}

function summarize(rec) {
  const byWave = {};
  for (const x of rec.raiders) (byWave[x.wave] ??= []).push(x);
  const waves = Object.keys(byWave).map(Number).sort((a, b) => a - b);
  const firstSeen = (wv) => Math.min(...byWave[wv].map((x) => x.tick));
  const y = hub?.DECK_Y ?? farm.DECK_Y;
  const offStrip = rec.raiders.filter((x) => !(Math.abs(x.at[0] + 1.5) <= 0.6 && x.at[2] >= -3 && x.at[2] <= 1 && x.at[1] >= y + 1 && x.at[1] <= y + 4) && !x.riding);
  return {
    omenStart: rec.omenStart,
    omenLevel: rec.omenAmplifier !== undefined ? rec.omenAmplifier + 1 : undefined,
    waves: waves.length,
    raiders: Object.fromEntries(TYPES.map((t) => [t, rec.raiders.filter((x) => x.type === t).length])),
    firstWaveAfterOmen: rec.omenStart != null && waves.length ? firstSeen(waves[0]) - rec.omenStart : null,
    waveGaps: waves.slice(1).map((wv) => (rec.lastDeaths[wv - 1] != null ? firstSeen(wv) - rec.lastDeaths[wv - 1] : null)),
    waveDurations: waves.map((wv) => (rec.lastDeaths[wv] != null ? rec.lastDeaths[wv] - firstSeen(wv) : null)),
    lastDeath: rec.lastDeaths[waves[waves.length - 1]] ?? null,
    offStrip: offStrip.map((x) => ({ type: x.type, at: x.at, wave: x.wave })),
    survivorsBelow: rec.survivors,
    vexes: rec.vexes,
    states: rec.states ?? [],
  };
}

async function finish() {
  await cmd(`player ${BOT} stop`);
  await cmd(`difficulty ${previousDifficulty}`);
  report.finished = new Date().toISOString();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2));
  log(`report: ${out}`);
  rcon.close();
}

// ---- Modes ----------------------------------------------------------------------------------------------------------
if (mode === "spawn-kill") {
  await botReady(false);
  if (hub) await consoleUse(false);
  for (let i = 0; i < raids; i++) {
    const before = await totals();
    await cmd(`effect give ${BOT} minecraft:bad_omen 6000 ${Number(opt("omen", "2")) - 1}`);
    let doneAt;
    const res = await watch(14_000, 4, async ({ now, alive, eff, cur }) => {
      const quiet = !eff.raid_omen && !eff.bad_omen && alive === 0 && cur && cur.raiders.length > 0;
      if (quiet && doneAt === undefined) doneAt = now;
      if (!quiet) doneAt = undefined;
      // Victory 40 + celebration 600 after the last death: the raid is gone
      return doneAt !== undefined && now - doneAt > 700;
    });
    const after = await totals();
    const delta = Object.fromEntries(Object.keys({ ...before, ...after }).map((k) => [k, (after[k] ?? 0) - (before[k] ?? 0)]).filter(([, v]) => v));
    for (const rec of res.records) {
      const sum = { ...summarize(rec), drops: delta, msPerTick: Math.round(res.msPerTick * 1000) / 1000 };
      report.raids.push(sum);
      log(`raid ${report.raids.length}: ${JSON.stringify(sum)}`);
    }
    writeFileSync(out, JSON.stringify(report, null, 2));
  }
  // Let the sorter work off its queue, then count everything: containers and loose items
  await sprint(6000);
  report.finalTotals = await totals();
  report.looseItems = [];
  for (const id of ["totem_of_undying", "saddle", "redstone", "white_banner"]) {
    const t = await cmd(`execute as @e[type=item,nbt={Item:{id:"minecraft:${id}"}}] run data get entity @s Pos`);
    for (const m of t.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)) report.looseItems.push({ id, at: rel([Number(m[1]), Number(m[2]), Number(m[3])]) });
  }
  log(`final totals ${JSON.stringify(report.finalTotals)}; loose ${JSON.stringify(report.looseItems)}`);
} else if (mode === "loop" || mode === "long") {
  // Bottles in the feeder chest (both halves), levels cycled from --amplifiers
  if (!feederChest) throw new Error("no feeder chest");
  const half2 = [...r.blocks.values()].filter((b) => b.instanceId === feederChest.instanceId && b.block.id === "minecraft:chest").map((b) => b.pos);
  let k = 0;
  for (const p of half2) for (let slot = 0; slot < 27; slot++) await cmd(`item replace block ${W(p)} container.${slot} with minecraft:ominous_bottle[minecraft:ominous_bottle_amplifier=${amplifiers[k++ % amplifiers.length]}] ${mode === "long" ? 5 : 1}`);
  await botReady(!hub);
  // The omen clock's lever last: the farm starts here
  if (hub) await consoleUse(false);
  else await backendUse(levers.OmenClock);
  const t0 = await gameTime();
  const before = await totals();
  const max = mode === "loop" ? periods * (hub?.clock ?? farm.raidFarmModel().clock).period + 2000 : Math.round(hours * 72_000);
  const step = Number(opt("step", mode === "loop" ? 4 : 20));
  if (!Number.isInteger(step) || step < 1 || step > 20) throw new Error("Use a probe step of 1 to 20 ticks.");
  const res = args.includes("--delivery-only") ? await delivery(max) : await watch(max, step, async () => false);
  const after = await totals();
  report.ticks = res.ticks;
  report.msPerTick = res.msPerTick;
  report.drops = Object.fromEntries(Object.keys({ ...before, ...after }).map((k2) => [k2, (after[k2] ?? 0) - (before[k2] ?? 0)]).filter(([, v]) => v));
  report.shipped = await totals(productCells);
  report.openBoxes = await totals(activeBoxes);
  log(`Shipped: ${JSON.stringify(report.shipped)}, open: ${JSON.stringify(report.openBoxes)}`);
  report.raids = res.records.map(summarize);
  report.startTick = t0;
  report.bottlesLeft = after["minecraft:ominous_bottle"] ?? 0;
  report.botInventoryBottles = (/count:\s*(\d+)/.exec(await cmd(`execute if items entity ${BOT} container.* minecraft:ominous_bottle`)) ?? [0, 0])[1];
  log(`raids: ${report.deliveryOnly ? "not sampled" : report.raids.length}, drops: ${JSON.stringify(report.drops)}, ms/tick ${res.msPerTick.toFixed(3)}`);
  if (hub) {
    await consoleUse(true);
    await sprint(100);
    if (!/passed/.test(await cmd(`execute if block ${W([-4,-14,7])} oak_pressure_plate[powered=true]`))) throw new Error("Stop timer did not start.");
    await sprint(6200);
    report.drained = { shipped: await totals(productCells), open: await totals(activeBoxes),
      bottles: (await totals())["minecraft:ominous_bottle"] ?? 0,
      carts: await count(cartSelector), raiders: await count("@e[type=#minecraft:raiders]"),
      loose: await cmd("execute as @e[type=item,limit=5] run data get entity @s Item"),
      cargo: await cmd(`execute as ${cartSelector} if data entity @s Items[0] run data get entity @s Items`) };
    log(`After stop: ${JSON.stringify(report.drained)}`);
    for (const [pos, state] of [
      [[-4,-14,7], "oak_pressure_plate[powered=false]"],
      [[-12,-10,9], "redstone_wall_torch[lit=false]"],
      [[-12,-8,2], "redstone_wall_torch[lit=false]"],
      [[8,50,-1], "redstone_wall_torch[lit=false]"],
      [[2,-11,2], "comparator[powered=false]"],
    ]) {
      if (!/passed/.test(await cmd(`execute if block ${W(pos)} ${state}`))) throw new Error(`Not idle at ${pos}: expected ${state}`);
    }
    if (report.drained.cargo || report.drained.loose || report.drained.raiders || report.drained.carts !== hub.pickups.length) {
      throw new Error("Check the pickup floor and the stop timer.");
    }
    if (args.includes("--restart")) {
      await consoleUse(false);
      await sprint(2 * hub.clock.period);
      await consoleUse(true);
      await sprint(6300);
      const afterRestart = await totals([...productCells, ...activeBoxes]);
      const id = "minecraft:totem_of_undying";
      report.restartTotems = afterRestart[id] - (report.drained.shipped[id] ?? 0) - (report.drained.open[id] ?? 0);
      log(`Restart delivered ${report.restartTotems} more totems.`);
      if (!(report.restartTotems >= 8)) throw new Error("The console failed to restart a raid.");
    }
  }
} else {
  throw new Error(`unknown mode ${mode}`);
}
await finish();

async function consoleUse(pause) {
  const [x,y,z] = levers.RaidConsole;
  await cmd(`player ${BOT} stop`);
  await cmd(`player ${BOT} look at ${W([x+.5, y+.5, z+.06])}`);
  await cmd(`player ${BOT} use once`);
  await sprint(2);
  if (!/passed/.test(await cmd(`execute if block ${W([x,y,z])} lever[powered=${pause}]`))) throw new Error("Cannot reach the console.");
  await cmd(`player ${BOT} look at ${W([player[0]+.5, player[1]+1.5, player[2]+1.5])}`);
  if (!pause) await cmd(`player ${BOT} use continuous`);
}

async function delivery(max) {
  report.deliveryOnly = true;
  const start = await gameTime();
  const t = Date.now();
  const ticks = await sprint(max) - start;
  if (Math.abs(ticks - max) > 2) throw new Error(`Requested ${max} ticks, measured ${ticks}. Check the server sprint.`);
  return { ticks, records: [], msPerTick: (Date.now() - t) / ticks };
}

/** The bot flips a lever like a player, then returns */
async function backendUse(at) {
  const from = [at[0], at[1], at[2] - 1];
  await cmd(`tp ${BOT} ${w(from).map((v, i) => (i === 1 ? v : v + 0.5)).join(" ")}`);
  await cmd(`player ${BOT} look at ${w([at[0] + 0.5, at[1] + 0.15, at[2] + 0.5]).join(" ")}`);
  await cmd(`player ${BOT} use once`);
  await sprint(1);
  await botReady(true);
}
