import { setTimeout as delay } from "node:timers/promises";
import { scenario } from "../../packages/testing/dist/index.js";
import farm, { PLAYER } from "../../examples/dist/raid-farm.js";
import { raidPlan } from "./raid-shots.mjs";

const totem = "minecraft:totem_of_undying";
const saddle = "minecraft:saddle";
const dust = "minecraft:redstone";

export function raidFarm(origin) {
  const assembly = farm.resolve();
  const blocks = [...assembly.blocks.values()];
  const cells = (prefix, id) => blocks.filter(b => b.instanceId.startsWith(prefix) && b.block.id === `minecraft:${id}`).map(b => b.pos);
  const controls = ["SpawnDeck", "DropSorter", "ComparatorClock", "OmenClock"].map(id => cells(id, "lever")[0]);
  const outputs = cells("ShulkerLoader", "shulker_box");
  const transit = [...cells("", "hopper"), ...cells("", "dropper")];
  const demo = scenario(assembly, {
    name: "raid-farm-demo", world: { afkSpot: PLAYER }, requires: ["items", "redstone", "block-updates", "fake-player"],
    durationTicks: 1560, sampleEveryTicks: 520,
    actions: [
      ...cells("SupplyChest", "chest").map(at => ({ type: "insert", at, item: "minecraft:shulker_box", count: 4, stack: 1 })),
      { type: "insert", at: cells("PulseFeeder", "chest")[0], item: "minecraft:ominous_bottle[minecraft:ominous_bottle_amplifier=1]", count: 2 },
    ],
    measure: { containers: outputs, items: [totem, saddle, dust], groups: { transit } },
    expectations: [
      { type: "stock-range", item: totem, min: 8, max: 8, at: "end" },
      { type: "stock-range", item: saddle, min: 6, max: 7, at: "end" },
      { type: "stock-range", item: dust, min: 20, max: 80, at: "end" },
      ...[totem, saddle].map(item => ({ type: "stock-range", item: `${item}@transit`, min: 0, max: 0, at: "end" })),
    ],
  });
  const cues = { switches: [], waves: [] };
  const direct = async (server, perform) => {
    const start = await server.gameTime();
    const now = async () => await server.gameTime() - start;
    await server.ok("difficulty", /hard/i);
    const [x, y, z] = origin;
    await server.ok(`summon minecraft:villager ${x + 0.5} ${y} ${z - 0.5}`, /Summoned/);
    await server.step(300);
    await server.ok("data get entity @e[type=villager,limit=1] Brain.memories", /minecraft:home/);
    for (const at of controls) {
      cues.switches.push(await now());
      await perform({ type: "use", at });
      if (at !== controls.at(-1)) await server.step(80);
    }
    const lookAt = [PLAYER[0] + 1.5, PLAYER[1] + 1.5, PLAYER[2] + 0.5];
    await perform({ type: "hold-use", mainHand: "minecraft:air", lookAt });
    // Releasing between clicks interrupts the 32-tick drink.
    await server.command("player redstack use continuous");
    await server.step(100);
    const effects = await server.ok("data get entity redstack active_effects", /minecraft:raid_omen/);
    cues.omen = await now() - (600 - Number(/duration: (\d+)/.exec(effects)[1]));
    console.log("Raid Omen at", cues.omen);
    await server.ok("tick unfreeze");
    try {
      const deadline = Date.now() + 260_000;
      while (Date.now() < deadline) {
        const tick = await now();
        const result = await server.command("data get entity @e[type=#minecraft:raiders,limit=1] Wave");
        const wave = Number(/:\s*(\d+)\s*$/.exec(result)?.[1]);
        if (wave && !cues.waves[wave - 1]) {
          cues.waves[wave - 1] = tick;
          console.log(`Wave ${wave} at ${tick}`);
        }
        if (cues.waves[7] && /No entity was found/.test(result)) break;
        if (tick - cues.omen > 4000) throw new Error(`Raid stalled. Last probe: ${result}`);
        await delay(150);
      }
    } finally { await server.ok("tick freeze"); }
    if (cues.waves.filter(Boolean).length !== 8) throw new Error(`Expected eight waves. Saw ${JSON.stringify(cues.waves)}.`);
    await perform({ type: "stop-use" });
    await server.step(60);
    cues.stop = await now();
    await perform({ type: "use", at: controls.at(-1) });
  };
  return { scenario: demo, difficulty: "hard", direct, edit: report => raidPlan(demo, origin, cues, report) };
}
