#!/usr/bin/env node
/** Isolated floor probe on the Fabric void server. Run with node --env-file=.env scripts/raid-floor.mjs. */
import assert from "node:assert/strict";
import { Rcon, countItemsInSnbt } from "../packages/backend-fabric/dist/index.js";

const rcon = await Rcon.connect(process.env.REDSTACK_RCON_HOST ?? "127.0.0.1",
  Number(process.env.REDSTACK_RCON_PORT ?? 25575), process.env.REDSTACK_RCON_PASSWORD);
const cmd = c => rcon.command(c);
const before = /difficulty is (\w+)/i.exec(await cmd("difficulty"))?.[1];
assert.ok(before);
const frozen = /frozen/i.test(await cmd("tick query"));
const footprint = "15000 15000 15036 15015";
const floors = ["rose", "magma", "tip", "bare"];
async function step(ticks) {
  await cmd(`tick sprint ${ticks}`);
  while (/sprinting/i.test(await cmd("tick query"))) await new Promise(resolve => setTimeout(resolve, 10));
  await cmd("tick freeze");
}

async function clear() {
  await cmd("kill @e[type=!player,x=15000,y=70,z=15000,dx=36,dy=110,dz=15]");
  await cmd("fill 15000 99 15000 15036 106 15015 air");
}

async function build(x, z, surface, mob) {
  const fill = async (y, block) => {
    assert.match(await cmd(`fill ${x-2} ${y} ${z-2} ${x+2} ${y} ${z+2} ${block}`), /25 block/);
  };
  await fill(100, "hopper");
  if (surface === "tip" || surface === "rose") {
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      await cmd(`summon hopper_minecart ${x+dx+.5} 101 ${z+dz+.5}`);
    }
    await fill(101, surface === "tip" ? "glass" : "soul_sand");
    await fill(102, surface === "tip" ? "pointed_dripstone[vertical_direction=up]" : "wither_rose");
  } else if (surface === "magma") await fill(101, "magma_block");
  const tag = `floor_${surface}_${mob}`;
  const rider = mob === "ravager" ? ',Passengers:[{id:"minecraft:evoker",PersistenceRequired:1b}]' : "";
  assert.match(await cmd(`summon ${mob} ${x+.5} 155 ${z+.5} {PersistenceRequired:1b,Tags:["${tag}"]${rider}}`), /Summoned/);
  await cmd(`attribute @e[tag=${tag},limit=1] movement_speed base set 0`);
  await cmd(`summon item ${x+.55} 104 ${z+.5} {Item:{id:"minecraft:redstone",count:7}}`);
  return tag;
}

try {
  await cmd("tick freeze");
  await cmd("difficulty hard");
  await cmd(`forceload add ${footprint}`);
  await step(60);
  await clear();
  const tags = [];
  for (const [i, surface] of floors.entries()) {
    tags.push(await build(15004 + 9*i, 15004, surface, "ravager"));
    tags.push(await build(15004 + 9*i, 15011, surface, "witch"));
  }
  let time = 0;
  for (const next of [60, 160, 460, 660]) {
    await step(next - time);
    time = next;
    const hp = {};
    for (const tag of tags) {
      const data = await cmd(`data get entity @e[tag=${tag},limit=1] Health`);
      hp[tag] = Number(/([\d.]+)f$/.exec(data)?.[1] ?? 0);
    }
    console.log(time, hp);
    if (time === 60) {
      assert.equal(hp.floor_tip_ravager, 0);
      assert.ok(hp.floor_bare_ravager > 0 && hp.floor_magma_ravager > 0 && hp.floor_rose_ravager > 0);
      for (const surface of floors) assert.equal(hp[`floor_${surface}_witch`], 0);
    }
  }
  const items = new Map();
  for (let x = 15020; x <= 15024; x++) for (let z = 15002; z <= 15006; z++) {
    for (const [item, count] of countItemsInSnbt(await cmd(`data get block ${x} 100 ${z} Items`))) {
      items.set(item, (items.get(item) ?? 0) + count);
    }
  }
  console.log("Tip pickups:", items);
  assert.equal(items.get("minecraft:redstone"), 7);
  assert.equal(items.get("minecraft:totem_of_undying"), 1);
  assert.equal(items.get("minecraft:saddle"), 1);
} finally {
  await clear();
  await cmd(`forceload remove ${footprint}`);
  await cmd(`difficulty ${before.toLowerCase()}`);
  if (!frozen) await cmd("tick unfreeze");
  rcon.close();
}
