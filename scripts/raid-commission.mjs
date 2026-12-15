import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatBlock } from "../packages/core/dist/index.js";
import { readSnapshot } from "../packages/nucleation/dist/index.js";
import aid, { depth } from "../examples/dist/raid-lift.js";

/** Rebuild the floor with rails, dispensers and downward pistons instead of inserted entities. */
export async function fitPickups({ cmd, sprint, W, r, cartSelector }) {
  const layer = async (dy, state) => {
    for (const [x,y,z] of r.hopperCarts) {
      const p = [x, y + dy, z];
      assert.match(await cmd(`setblock ${W(p)} ${state ?? formatBlock(r.blocks.get(p.join()).block)}`), /Changed the block/);
    }
  };
  await cmd(`kill ${cartSelector}`);
  await cmd(`execute positioned ${W([-3,-5,-1])} run kill @e[type=item,distance=..6]`);
  await layer(1, "air");
  await layer(0, "powered_rail[shape=north_south,powered=false]");
  await layer(1, 'dispenser[facing=down]{Items:[{Slot:0b,id:"minecraft:hopper_minecart",count:1}]}');
  await layer(2, "redstone_block");
  await sprint(15);
  await layer(2, "air");
  await layer(1, "air");
  await layer(0, "air");
  await sprint(10);
  await layer(1, "glass");
  await layer(2, "piston[facing=down]");
  await layer(3, "redstone_block");
  await sprint(8);
  await layer(3, "air");
  await sprint(8);
  await layer(2, "air");
  await layer(1);
  await sprint(80);
  for (const [x,y,z] of r.hopperCarts) {
    const center = W([x + .5, y, z + .5]);
    assert.match(await cmd(`execute positioned ${center} if entity @e[type=hopper_minecart,distance=..0.1]`), /passed/, `Missing cart at ${center}`);
    assert.match(await cmd(`execute if block ${W([x,y,z])} glass`), /passed/);
  }
  return r.hopperCarts.length;
}

/** Mount the settled lift over the pen. Only the two east wall cells may change. */
export async function board({ cmd, sprint, W, r, origin, file }) {
  const overlay = readSnapshot(aid.resolve(), readFileSync(file));
  const door = [[2, 0, -1], [2, 1, -1]];
  const added = [];
  for (const [k, b] of overlay.blocks) {
    const old = r.blocks.get(k);
    if (old && !door.some(p => p.join() === k)) {
      assert.equal(old.instanceId, "VillageCore#1");
      assert.equal(old.block.id, b.block.id);
      continue;
    }
    added.push(b);
  }
  for (const p of door) await cmd(`setblock ${W(p)} air strict`);
  for (const { block, pos } of added) {
    assert.match(await cmd(`setblock ${W(pos)} ${formatBlock(block)} strict`), /Changed the block/);
  }
  await sprint(40);
  const arrivals = [];
  const villager = "@e[type=villager,tag=boarding,limit=1]";
  for (let i = 0; i < 3; i++) {
    // One push from the dry threshold. No teleport or position correction in the lift.
    assert.match(await cmd(`summon villager ${W([5.4, 1-depth, -.5])} {Motion:[-0.65d,0d,0d],Tags:["boarding"]}`), /Summoned/);
    let arrived = false;
    for (let t = 10; t <= 500; t += 10) {
      await sprint(10);
      const location = await cmd(`data get entity ${villager} Pos`);
      const [x,y,z] = [...location.matchAll(/(-?[\d.]+)d/g)].map((m,j) => Number(m[1]) - origin[j]);
      assert.ok(Number.isFinite(x), location);
      if (x >= .3 && x <= 1.7 && y >= 0 && y <= 1 && z >= -1 && z <= 1) {
        assert.match(await cmd(`data get entity ${villager} Health`), /20\.0f/);
        arrivals.push(t);
        arrived = true;
        break;
      }
    }
    assert.ok(arrived, await cmd(`data get entity ${villager} Pos`));
    if (i < 2) await cmd(`kill ${villager}`);
  }
  for (const p of door) await cmd(`setblock ${W(p)} glass`);
  const remove = added.filter(b => !r.blocks.has(b.pos.join()));
  for (const { pos } of remove) await cmd(`setblock ${W(pos)} air strict`);
  await sprint(80);
  for (const { pos } of remove) assert.match(await cmd(`execute if block ${W(pos)} air`), /passed/, `Lift left a block at ${pos}`);
  assert.match(await cmd(`data get entity ${villager} Health`), /20\.0f/);
  return arrivals;
}

/** Real survival clicks and threshold tests, before loading the farm. */
export async function panel({ cmd, sprint, W, player, BOT, bottleAim }) {
  await cmd(`tp ${BOT} ${W([player[0]+.5, player[1], player[2]+.5])}`);
  await cmd(`gamemode survival ${BOT}`);
  await cmd(`clear ${BOT}`);
  await cmd("scoreboard objectives add rs_open minecraft.custom:minecraft.open_chest");
  await cmd(`scoreboard players set ${BOT} rs_open 0`);
  const aims = [[-6.5,-11.5,12.5], [-.5,-11.5,12.5], [-6.5,-16.5,14.5], [-.5,-16.5,14.5], bottleAim];
  for (const [i, aim] of aims.entries()) {
    await cmd(`player ${BOT} look at ${W(aim)}`);
    await cmd(`player ${BOT} use once`);
    await sprint(3);
    assert.match(await cmd(`scoreboard players get ${BOT} rs_open`), new RegExp(`has ${i + 1} `), `Chest at ${aim}`);
  }
  const lamp = async (x,y,lit) => {
    await sprint(12);
    assert.match(await cmd(`execute if block ${W([x,y,14])} redstone_lamp[lit=${lit}]`), /passed/, `Lamp ${x},${y}: expected ${lit}`);
  };
  for (const x of [-7, -1, -3]) {
    const p = x === -3 ? [-5,-12,14] : [x,-12,12];
    await lamp(x,-12,false);
    // Leave enough stock for the hoppers to drain some during the probe.
    for (let n = 0; n < 20; n++) await cmd(`item replace block ${W(p)} container.${n} with ${x === -3 ? "ominous_bottle" : "shulker_box"}`);
    await lamp(x,-12,true);
    for (let n = 0; n < 20; n++) await cmd(`item replace block ${W(p)} container.${n} with air`);
    await lamp(x,-12,false);
  }
  for (const [x, other, indicator] of [[-7,-8,-5], [-1,0,-3]]) {
    const fill = async n => cmd(`item replace block ${W([n < 27 ? other : x,-17,14])} container.${n % 27} with shulker_box`);
    for (let n = 0; n < 50; n++) await fill(n);
    await lamp(indicator,-17,false);
    await fill(50);
    await lamp(indicator,-17,true);
    for (const column of [other, x]) for (let n = 0; n < 27; n++) await cmd(`item replace block ${W([column,-17,14])} container.${n} with air`);
    await lamp(indicator,-17,false);
  }
  return { clicks: aims.length, stock: 3, outputs: 2 };
}
