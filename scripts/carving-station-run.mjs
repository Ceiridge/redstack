#!/usr/bin/env node
// Experiments on the pumpkin carving station that the scenario format does not cover: they act tick by tick over
// RCON while the Carpet fake player carves (docs/experiments/pumpkin-carving.md, 2026-12-13).
//
//   node --env-file=.env scripts/carving-station-run.mjs <mode> [--no-build]
//
// Modes:
//   late     The hopper Hc under P is locked for d game ticks from each carving (d = 0, 2, 4, 8, 12; 40 carvings
//            each): where do the carved pumpkins go? WALLS=stone puts walls north and south of P first.
//   ready    How often is Hc not ready when a carved pumpkin drops? Clicks every 3 to 5 game ticks (jitter);
//            REORDER=1 re-places the hopper under Hc, so that Hc ticks first.
//   stand    The player stands at offsets inside the AFK cell (OFFS="dx,dz;..."); its shears break at the next
//            carving. Does it take the spare, and does the next one come?
//   foreign  An item lies at the player's feet when the shears break: which one takes the empty main hand?
//            ORIGIN=0,100,15 puts a chunk border between the player and the plate.
//   pickup   The spare lies for CARVE game ticks while the station carves; then a second player with an empty
//            inventory takes it (AFK=1: standing in the AFK cell and staying there).
//   race     The despawn race: the spare despawns while the station carves (its age is set), and the shears in hand
//            break K game ticks after the plate releases (KS="20,150,300"; 9999: no forced break, measures the time
//            until the next pair lies on the plate). Then the pair in hand wears out: does the next pair come?
//   landing  DROPS pairs, one at a time: where do they land, how long do they take? WEB=0 removes the cobweb,
//            SEAL=1 closes the drop cell's west, east and top sides.
//   pause    The chute's pause lever, switched by the fake player from the AFK cell: on with an empty plate for
//            PAUSE game ticks (default 12,000), carving meanwhile for CARVE game ticks (default 800); off: when does
//            the next pair lie on the plate, and does another follow? Then on and off with a pair on the plate.
//
// Builds the station through the Fabric backend first (unless --no-build) at ORIGIN (default 0,100,0). Only on a
// test server: it kills item entities in the test area and spawns a fake player "taker".

import { FabricCarpetBackend, Rcon } from "../packages/backend-fabric/dist/index.js";
import { carvingStation, carvingStationScenario } from "../examples/dist/pumpkin-carving-station.js";

const mode = process.argv[2];
const ORIGIN = (process.env.ORIGIN ?? "0,100,0").split(",").map(Number);
const W = (p) => p.map((v, i) => v + ORIGIN[i]);
const env = { host: process.env.REDSTACK_RCON_HOST ?? "127.0.0.1", port: Number(process.env.REDSTACK_RCON_PORT ?? 25575), password: process.env.REDSTACK_RCON_PASSWORD };
if (!env.password) throw new Error("REDSTACK_RCON_PASSWORD is not set (node --env-file=.env …).");
const bot = "redstack";
const r = carvingStation.resolve();
const at = (type) => [...r.instances.values()].find((i) => i.template.typeName === type);
const chute = at("SettleChute");
const plate = chute.origin;
const block = (id) => [...r.blocks.values()].find((b) => b.block.id === id && b.instanceId === chute.id)?.pos;
const torch = block("minecraft:redstone_wall_torch") ?? block("minecraft:redstone_torch");
const dropper = block("minecraft:dropper");

if (!process.argv.includes("--no-build")) {
  const s = carvingStationScenario(carvingStation, 40);
  await new FabricCarpetBackend({ ...env, origin: ORIGIN, log: () => {} }).run({ ...s, repeats: 1, warmupTicks: 0, durationTicks: 40, expectations: [] });
}
const rcon = await Rcon.connect(env.host, env.port, env.password);
const c = (cmd) => rcon.command(cmd);
const gameTime = async () => Number(/(\d+)\s*tick/.exec(await c("time query gametime"))[1]);
const sprint = async (n) => {
  if (n <= 0) return;
  await c(`tick sprint ${n}`);
  for (;;) {
    const q = await c("tick query");
    if (!/sprinting/i.test(q)) { if (!/frozen/i.test(q)) await c("tick freeze"); return; }
    await new Promise((res) => setTimeout(res, 15));
  }
};
const step = async (n) => { const t0 = await gameTime(); await c(`tick step ${n}`); while ((await gameTime()) < t0 + n) await new Promise((res) => setTimeout(res, 5)); };
const is = async (p, state) => (await c(`execute if block ${W(p).join(" ")} ${state}`)).includes("passed");
const sel = (lo, hi) => { const [x, y, z] = W(lo); const [X, Y, Z] = W(hi); return `x=${x},y=${y},z=${z},dx=${X - x},dy=${Y - y},dz=${Z - z}`; };
async function items(lo, hi) {
  const raw = await c(`execute as @e[type=item,${sel(lo, hi)}] run data get entity @s`);
  return raw.split("has the following entity data:").slice(1).flatMap((part) => {
    const it = /Item: \{count: (\d+), id: "([^"]+)"/.exec(part);
    const p = /Pos: \[(-?[\d.E-]+)d, (-?[\d.E-]+)d, (-?[\d.E-]+)d\]/.exec(part);
    return it && p ? [{ id: it[2], count: Number(it[1]), pos: [1, 2, 3].map((i) => Number(p[i]) - ORIGIN[i - 1]) }] : [];
  });
}
const shearsIn = async (p) => counts(await c(`data get block ${W(p).join(" ")}`))["minecraft:shears"] ?? 0;
const counts = (raw) => { const o = {}; for (const m of raw.matchAll(/count: (\d+), (?:Slot: \d+b, )?id: "([^"]+)"/g)) o[m[2]] = (o[m[2]] ?? 0) + Number(m[1]); return o; };
// Items away from the station without a death next to it: sculk sensor B hears entity_die (frequency 15)
async function removeItems(lo, hi) {
  const far = W([0, 0, 60]);
  await c(`tp @e[type=item,${sel(lo, hi)}] ${far.join(" ")}`);
  await c(`kill @e[type=item,x=${far[0] - 2},y=${far[1] - 2},z=${far[2] - 2},dx=4,dy=4,dz=4]`);
}
async function resetBot({ main = "minecraft:shears", off = "minecraft:pumpkin 32" } = {}) {
  await c(`player ${bot} stop`);
  await c(`gamemode survival ${bot}`);
  await c(`item replace entity ${bot} hotbar.0 with ${main}`);
  for (let i = 1; i < 9; i++) await c(`item replace entity ${bot} hotbar.${i} with minecraft:cobblestone 64`);
  for (let i = 0; i < 27; i++) await c(`item replace entity ${bot} inventory.${i} with minecraft:cobblestone 64`);
  await c(`item replace entity ${bot} weapon.offhand with ${off}`);
  await c(`player ${bot} hotbar 1`);
}
const mainHand = async () => /id: "([^"]+)"/.exec(await c(`data get entity ${bot} SelectedItem`))?.[1] ?? "empty";
const lookAtP = () => c(`player ${bot} look at ${W([3, 0.5, 0.5]).join(" ")}`);
const standAt = (x, z) => c(`tp ${bot} ${W([x, 0, z]).join(" ")}`);
const spareOnPlate = () => { const p = W(plate); return c(`summon item ${p[0] + 0.5} ${p[1] + 0.1} ${p[2] + 0.5} {Item:{id:"minecraft:shears",count:1},Motion:[0.0,0.0,0.0]}`); };
const area = [[-6, -12, -8], [10, 5, 8]];
const seedPath = [...r.blocks.values()].filter((b) => /hopper|shulker_box/.test(b.block.id) && /^(HopperRoute#1|HopperRoute#2|FastShulkerLoader#1)/.test(b.instanceId) || (b.instanceId.startsWith("AfkClicker") && b.block.id === "minecraft:hopper" && b.pos.join() !== "3,-1,0"));
const carvedInSeedPath = async () => { let n = 0; for (const b of seedPath) n += counts(await c(`data get block ${W(b.pos).join(" ")}`))["minecraft:carved_pumpkin"] ?? 0; return n; };

if (mode === "late") {
  if (process.env.WALLS) for (const z of [-1, 1]) await c(`setblock ${W([3, 0, z]).join(" ")} minecraft:${process.env.WALLS}`);
  const lock = W([4, -1, 0]);
  for (const d of [0, 2, 4, 8, 12]) {
    await resetBot({ off: "minecraft:pumpkin 64" });
    await standAt(0.5, 0.5);
    await lookAtP();
    await removeItems(...area);
    const before = await carvedInSeedPath();
    await c(`player ${bot} use interval 4`);
    let n = 0;
    for (let guard = 0; n < 40 && guard < 1600; guard++) {
      await step(1);
      if (!(await is([3, 0, 0], "minecraft:carved_pumpkin"))) continue;
      n++;
      if (d > 0) { await c(`setblock ${lock.join(" ")} minecraft:redstone_block`); await step(d); await c(`setblock ${lock.join(" ")} minecraft:air`); }
      await step(4);
    }
    await c(`player ${bot} stop`);
    await sprint(100);
    const ground = (await items(...area)).filter((i) => i.id === "minecraft:carved_pumpkin");
    console.log(`Hc late by ${d}: ${n} carvings; carved into the seed path ${(await carvedInSeedPath()) - before}; carved on the ground ${ground.reduce((a, i) => a + i.count, 0)}`);
  }
} else if (mode === "ready") {
  await resetBot({ off: "minecraft:pumpkin 64" });
  if (process.env.REORDER) { const p = W([3, -2, 0]).join(" "); await c(`setblock ${p} minecraft:air`); await c(`setblock ${p} minecraft:hopper[facing=east]`); }
  await standAt(0.5, 0.5);
  await lookAtP();
  let drops = 0, visible = 0, was = false;
  const cooldowns = {};
  for (let t = 0; t < Number(process.env.TICKS ?? 3000); t++) {
    if (t % 37 === 0) await c(`player ${bot} use interval ${[3, 4, 4, 4, 5][Math.floor(Math.random() * 5)]}`);
    await step(1);
    const carved = await is([3, 0, 0], "minecraft:carved_pumpkin");
    if (was && !carved) {
      drops++;
      if ((await items([2, -1, -1], [4, 1, 1])).some((i) => i.id === "minecraft:carved_pumpkin")) visible++;
      const cd = /TransferCooldown: (-?\d+)/.exec(await c(`data get block ${W([3, -1, 0]).join(" ")}`))?.[1];
      cooldowns[cd] = (cooldowns[cd] ?? 0) + 1;
    }
    was = carved;
  }
  await c(`player ${bot} stop`);
  console.log(`drops ${drops}; still loose after their tick ${visible}; Hc's cooldown right after the drop ${JSON.stringify(cooldowns)} (8: it took the drop in that tick)`);
} else if (mode === "stand") {
  const offsets = (process.env.OFFS ?? "0,0;0,0.2;0,0.3;0,-0.3;0,-0.45").split(";").map((s) => s.split(",").map(Number));
  for (const [dx, dz] of offsets) {
    await resetBot({ main: "minecraft:shears[damage=237]" });
    await standAt(0.5, 0.5);
    await removeItems(...area);
    await spareOnPlate();
    await sprint(40);
    await standAt(0.5 + dx, 0.5 + dz);
    await lookAtP();
    await sprint(25);
    await c(`player ${bot} use interval 4`);
    await sprint(60);
    const held = await mainHand();
    await sprint(900);
    const next = (await items(plate, [plate[0], plate[1] + 2, plate[2] + 1])).filter((i) => i.id === "minecraft:shears").length;
    console.log(`offset (${dx}, ${dz}): main hand after the break ${held}; 45 s later: ${next} spare(s) on the plate or in the web, plate pressed ${await is(plate, "minecraft:oak_pressure_plate[powered=true]")}`);
  }
  await c(`player ${bot} stop`);
} else if (mode === "foreign") {
  const cases = [["minecraft:pumpkin", "minecraft:pumpkin 64"], ["minecraft:pumpkin_seeds", "minecraft:pumpkin 32"], ["minecraft:carved_pumpkin", "minecraft:pumpkin 32"], [undefined, "minecraft:pumpkin 32"]];
  for (const [item, off] of cases) {
    const got = [];
    for (let n = 0; n < 2; n++) {
      await resetBot({ main: "minecraft:shears[damage=237]", off });
      await standAt(0.5, 0.5);
      await lookAtP();
      await removeItems(...area);
      await spareOnPlate();
      await sprint(40);
      if (item) await c(`summon item ${W([0.5, 0.1, 0.5]).join(" ")} {Item:{id:"${item}",count:1},Motion:[0.0,0.0,0.0],PickupDelay:0s}`);
      await c(`player ${bot} use interval 4`);
      await sprint(30);
      got.push(await mainHand());
      await c(`player ${bot} stop`);
    }
    console.log(`${item ?? "nothing"} at the feet (offhand ${off}): main hand after the break ${got.join(", ")}`);
  }
} else if (mode === "pickup") {
  const torchId = r.blocks.get(torch.join(",")).block.id;
  const state = async () => `plate=${await is(plate, "minecraft:oak_pressure_plate[powered=true]")} torch=${await is(torch, `${torchId}[lit=true]`)} triggered=${await is(dropper, "minecraft:dropper[triggered=true]")}`;
  for (let n = 0; n < Number(process.env.ROUNDS ?? 2); n++) {
    await resetBot();
    await standAt(0.5, 0.5);
    await lookAtP();
    await c(`player ${bot} use interval 4`);
    await sprint(Number(process.env.CARVE ?? 3000));
    await c(`player ${bot} stop`);
    console.log(`round ${n}: after carving with the spare on the plate: ${await state()}`);
    const p = W(plate);
    await c(`player taker spawn at ${p[0] + 0.5} ${p[1] + 3} ${p[2] + 12.5}`);
    await sprint(5);
    await c("clear taker");
    if (process.env.AFK) {
      await c(`tp ${bot} ${W([0.5, 0, -11.5]).join(" ")}`);
      await c(`setblock ${W([0, -1, -12]).join(" ")} minecraft:glass`);
      await c(`tp taker ${W([0.5, 0, 0.5]).join(" ")}`);
    } else await c(`tp taker ${p[0] + 0.5} ${p[1]} ${p[2] - 0.6}`);
    await sprint(3);
    if (!process.env.AFK) await c(`tp taker ${p[0] + 0.5} ${p[1] + 3} ${p[2] + 12.5}`);
    await sprint(600);
    const taken = /Found (\d+)/.exec(await c("clear taker minecraft:shears 0"))?.[1] ?? "0";
    await c(`tp taker ${p[0] + 0.5} ${p[1] + 3} ${p[2] + 12.5}`);
    await sprint(2);
    await c("player taker kill");
    await standAt(0.5, 0.5);
    await sprint(300);
    const next = (await items(plate, [plate[0], plate[1] + 2, plate[2] + 1])).filter((i) => i.id === "minecraft:shears").length;
    console.log(`  the taker holds ${taken} pair(s); 900 game ticks after the pickup: ${next} on the plate or in the web; ${await state()}`);
  }
} else if (mode === "race") {
  // One round for each K in KS (default 20,120,220,9999)
  const torchId = r.blocks.get(torch.join(",")).block.id;
  const state = async () => ({ plate: await is(plate, "minecraft:oak_pressure_plate[powered=true]"), torch: await is(torch, `${torchId}[lit=true]`), triggered: await is(dropper, "minecraft:dropper[triggered=true]") });
  const show = (s) => `plate ${s.plate ? "pressed" : "empty"}, torch ${s.torch ? "lit" : "off"}, dropper ${s.triggered ? "triggered" : "idle"}`;
  const carved = async () => { let n = 0; for (const b of r.blocks.values()) if (/hopper|chest|shulker_box/.test(b.block.id) && b.pos[1] < 0) n += counts(await c(`data get block ${W(b.pos).join(" ")}`))["minecraft:carved_pumpkin"] ?? 0; return n; };
  const z = Number(process.env.STAND_Z ?? 0.5);
  const left = Number(process.env.LEFT ?? 400);
  for (const k of (process.env.KS ?? "20,120,220,9999").split(",").map(Number)) {
    await resetBot();
    await standAt(0.5, z);
    await lookAtP();
    // Clear the area; the chute replaces the spare it held. A chute that is stuck from the round before gets one by hand.
    await removeItems(...area);
    await sprint(700);
    if (!(await items(plate, plate)).some((i) => i.id === "minecraft:shears")) await spareOnPlate();
    await sprint(30);
    // The spare has lain for 6,000 - LEFT game ticks: it despawns LEFT game ticks from now
    await c(`execute as @e[type=item,${sel(plate, plate)}] run data merge entity @s {Age:${6000 - left}s}`);
    const s0 = await state();
    await c(`player ${bot} use interval 4`);
    // Carve until the plate releases
    let t = 0;
    while ((await state()).plate && t < left + 200) { await step(1); t++; }
    const release = t;
    let sink = -1, fromWeb = false, broke = -1;
    for (let u = 0; u <= (k === 9999 ? 1200 : k + 600); u++) {
      if (u === k) await c(`item replace entity ${bot} weapon.mainhand with minecraft:shears[damage=237]`);
      await step(1);
      const st = await state();
      if (st.plate && sink < 0) { sink = u + 1; if (k === 9999) break; }
      if (u >= k && broke < 0 && (await mainHand()) === "minecraft:shears" && Number(/damage"?: (\d+)/.exec(await c(`data get entity ${bot} SelectedItem`))?.[1] ?? 0) < 200) {
        broke = u + 1;
        fromWeb = sink < 0;
        break;
      }
    }
    const afterBreak = await state();
    const dropperShears = await shearsIn(dropper);
    console.log(`K=${k}: spare on the plate before (${show(s0)}); despawn release after ${release} game ticks of carving; ` +
      (k === 9999 ? `next pair on the plate ${sink} game ticks after the release` : `shears broke and the player held a new pair ${broke} game ticks after the release, ${fromWeb ? "taken from the web" : "from the plate"}; ${show(afterBreak)}`));
    if (k === 9999) { await c(`player ${bot} stop`); continue; }
    // That pair lasts 238 carvings (3,808 game ticks); then 600 more
    const c0 = await carved();
    await sprint(3808 + 600);
    const c1 = await carved();
    await sprint(1200);
    const c2 = await carved();
    const st = await state();
    const ground = (await items(plate, [plate[0], plate[1] + 2, plate[2] + 1])).filter((i) => i.id === "minecraft:shears").length;
    console.log(`  4,408 game ticks later: main hand ${await mainHand()}; carved ${c1 - c0} in those, ${c2 - c1} in the 1,200 after; ${ground} pair(s) on the plate or in the web; ${dropperShears} → ${await shearsIn(dropper)} shears in the dropper; ${show(st)}`);
    await c(`player ${bot} stop`);
  }
} else if (mode === "landing") {
  // One drop at a time: the torch is taken away, the area cleared (the plate releases without firing anything), then
  // the torch is put back, which fires the dropper once, as a release does. Counts the pairs that press the plate.
  const web = [plate[0], plate[1] + 1, plate[2]];
  if (process.env.WEB === "0") await c(`setblock ${W(web).join(" ")} minecraft:air`);
  if (process.env.SEAL === "1") for (const p of [[-1, 1, 0], [1, 1, 0], [0, 2, 0]]) await c(`setblock ${W(p.map((v, i) => v + plate[i])).join(" ")} minecraft:stone`);
  await c(`player ${bot} kill`);
  const torchState = (() => { const b = r.blocks.get(torch.join(",")).block; return `${b.id}[${Object.entries(b.props).map(([k, v]) => `${k}=${v}`).join(",")}]`; })();
  const wide = [[-12, -14, -14], [16, 10, 14]];
  const times = [], misses = [];
  const LIMIT = process.env.WEB === "0" ? 80 : 600;
  for (let n = 0; n < Number(process.env.DROPS ?? 100); n++) {
    await c(`setblock ${W(torch).join(" ")} minecraft:air`);
    await removeItems(...wide);
    await sprint(25);
    const before = await shearsIn(dropper);
    await c(`setblock ${W(torch).join(" ")} ${torchState}`);
    let t = 0;
    while (!(await is(plate, "minecraft:oak_pressure_plate[powered=true]")) && t < LIMIT) { await step(1); t++; }
    if (t < LIMIT) { times.push(t); continue; }
    const fired = before - (await shearsIn(dropper));
    misses.push(`${fired ? "" : "(no fire) "}${(await items(...wide)).filter((i) => i.id === "minecraft:shears").map((i) => i.pos.map((v) => v.toFixed(2)).join(",")).join(" ") || "nowhere"}`);
  }
  times.sort((a, b) => a - b);
  console.log(`web ${process.env.WEB === "0" ? "removed" : "kept"}, sealed ${process.env.SEAL === "1"}: ${times.length} of ${times.length + misses.length} pressed the plate; game ticks from the torch's relight to the press min ${times[0]}, median ${times[times.length >> 1]}, max ${times.at(-1)}; misses at ${JSON.stringify(misses)}`);
} else if (mode === "pause") {
  const lever = block("minecraft:lever");
  if (!lever) throw new Error("The station has no pause lever.");
  const torchId = r.blocks.get(torch.join(",")).block.id;
  const feeder = [...r.blocks.values()].find((b) => b.block.id === "minecraft:dropper" && b.instanceId.startsWith("PulseFeeder")).pos;
  const hopper = [...r.blocks.values()].find((b) => b.block.id === "minecraft:hopper" && b.instanceId === chute.id).pos;
  const state = async () => ({
    lever: await is(lever, "minecraft:lever[powered=true]"),
    plate: await is(plate, "minecraft:oak_pressure_plate[powered=true]"),
    torch: await is(torch, `${torchId}[lit=true]`),
    triggered: await is(dropper, "minecraft:dropper[triggered=true]"),
    hopperLocked: await is(hopper, "minecraft:hopper[enabled=false]"),
    feederTriggered: await is(feeder, "minecraft:dropper[triggered=true]"),
  });
  // Shears in every container: the chute's chests, hopper and dropper and the stock chest that feeds them
  const stocked = async () => { let n = 0; for (const b of r.blocks.values()) if (/^minecraft:(chest|hopper|dropper)$/.test(b.block.id)) n += await shearsIn(b.pos); return n; };
  const show = (st) => Object.entries(st).map(([k, v]) => `${k} ${v}`).join(", ");
  const loose = async () => (await items(...area)).filter((i) => i.id === "minecraft:shears").reduce((n, i) => n + i.count, 0);
  const carved = async () => { let n = 0; for (const b of r.blocks.values()) if (/hopper|chest|shulker_box/.test(b.block.id) && b.pos[1] < 0) n += counts(await c(`data get block ${W(b.pos).join(" ")}`))["minecraft:carved_pumpkin"] ?? 0; return n; };
  const held = async () => Number(/Found (\d+)/.exec(await c(`clear ${bot} minecraft:pumpkin 0`))?.[1] ?? 0);
  // The fake player flips the lever from the AFK cell, as the operator does: aimed at the lever's north part, past
  // the plate's support (a lever on S0's east face: x 0 … 6/16, z 5/16 … 11/16 of its cell)
  const flip = async () => {
    const before = await is(lever, "minecraft:lever[powered=true]");
    await standAt(0.5, 0.5);
    await c(`player ${bot} look at ${W([lever[0] + 0.37, lever[1] + 0.4, lever[2] + 0.32]).join(" ")}`);
    await c(`player ${bot} use once`);
    await step(1);
    const after = await is(lever, "minecraft:lever[powered=true]");
    if (after === before) throw new Error("The fake player did not reach the lever from the AFK cell.");
    await lookAtP();
    return after;
  };
  await resetBot();
  await standAt(0.5, 0.5);
  await lookAtP();
  await removeItems(...area);
  // The chute drops a pair by itself. Pause on while it lies there, then take it away: the plate is empty. (Taken away
  // first, the release drops the next pair at once.)
  await sprint(700);
  const s0 = await state();
  await flip();
  await sprint(40);
  await removeItems(...area);
  await sprint(40);
  const s1 = await state();
  const d0 = await stocked();
  console.log(`(a) pair on the plate: ${show(s0)}; pause on, pair taken away: ${show(s1)}, ${await loose()} loose`);
  const PAUSE = Number(process.env.PAUSE ?? 12_000);
  const CARVE = Number(process.env.CARVE ?? 800);
  let most = 0;
  for (let t = 0; t < PAUSE - CARVE; t += 500) { await sprint(500); most = Math.max(most, await loose()); }
  // Carving during the pause: the pumpkin feeder still drops one per carving
  const c0 = await carved(), f0 = await held();
  await c(`player ${bot} use interval 4`);
  await sprint(CARVE);
  await c(`player ${bot} stop`);
  await sprint(40);
  const c1 = await carved(), f1 = await held();
  most = Math.max(most, await loose());
  const s2 = await state();
  console.log(`  after ${PAUSE} game ticks: ${d0 - (await stocked())} shears left the stock, at most ${most} loose; carved ${c1 - c0} in ${CARVE} game ticks, pumpkins in the player's offhand ${f0} → ${f1} (the feeder drops one per carving); ${show(s2)}`);
  // (b) Off with the plate empty: the next pair, and no second one while it lies
  const d1 = await stocked();
  await flip();
  let t = 0;
  while (!(await is(plate, "minecraft:oak_pressure_plate[powered=true]")) && t < 200) { await step(1); t++; }
  await sprint(3000);
  console.log(`(b) pause off, plate empty: the pair pressed the plate ${t} game ticks later; 3,000 game ticks on: ${d1 - (await stocked())} pair(s) left the stock, ${await loose()} loose; ${show(await state())}`);
  // On and off again with the pair on the plate: nothing drops
  const d2 = await stocked();
  await flip();
  await sprint(600);
  await flip();
  await sprint(1200);
  console.log(`(b) pause on and off with a pair on the plate: ${d2 - (await stocked())} pair(s) left the stock, ${await loose()} loose; ${show(await state())}`);
} else {
  console.error("usage: carving-station-run.mjs <late|ready|stand|foreign|pickup|race|landing|pause> [--no-build]");
  process.exitCode = 2;
}
rcon.close();
