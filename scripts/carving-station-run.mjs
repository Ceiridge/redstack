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
} else {
  console.error("usage: carving-station-run.mjs <late|ready|stand|foreign|pickup> [--no-build]");
  process.exitCode = 2;
}
rcon.close();
