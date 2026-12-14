# Sugar cane → paper, version 2: a honey flying machine per layer (2026-12-07)

Why: version 1 ([sugar-cane-farm.md](sugar-cane-farm.md)) used a piston per plant: about 3,700 $ and 17 blocks per
plant, 29 % of each layer cane. See the design brief [designs/sugar-cane.md](../designs/sugar-cane.md) for the
candidates. Code: `examples/src/sugar-cane-shuttle.ts`, stdlib `HoneyShuttle`, experiments in
`examples/src/flying-machine-experiments.ts`.

## Longer service interval (2026-12-14)

Extra chests under the output collided with the clock. `paperShift(20, 4, 5)`
now sizes storage from the measured reference rate, rounds up to six double
chests and lets the router connect a `ChestTower`. The growth rate at this
size is an extrapolation. Test transport separately:

```sh
pnpm redstack test sugar-cane-shuttle shuttle-output-tower --backend fabric
```

The test inserted 256 paper into the output hopper. All 256 reached the
bottom double chest in 2,501 ticks. No hopper backed up. This checks the
storage path, not five hours of harvest.

## Method: probes in seconds

Every experiment below ran with the new `redstack probe` command (Fabric 26.3). It does three things:
1. It builds a scenario.
2. It runs its actions: set blocks, switch levers, wait.
3. It reads every block of the area and every item, cart and container.

Blocks come from the region files after `/save-all flush`, not from one `/info block` per cell. That took
0.3–0.5 s per cell, so one probe needed 79 s; now it takes about 1 s. Grown cane is set in place, so no random
ticks are needed.

Wrong turns on the way:
- **Tick rate:** A raised tick rate (`/tick rate 1000`, which helps on Horizon) hung Fabric. The watchdog killed
  it three times. The tick rate now stays at 20 on Fabric.
- **Leftover mobs:** Mobs saved in old force-loaded chunks of the test world loaded after the area was cleared and
  hung the server while path-finding. The backend now removes every non-player entity and all force-loads before
  each run. The world's saved entities were moved aside.
- **26.3 chunk palettes:** These are mixed lists. A state without properties is `{"": "minecraft:air"}` or a
  plain string, a state with properties is `{id, properties}`.
- **Item stacks:** In 26.3 an item stack is written as `{count: 2, id: …}`. The first parser lost half the items.

## Flying machine engines

| Probe | Result |
|---|---|
| `engine-l8`: two interlocking L segments (observer, sticky piston, two slime blocks each) | **Moves.** A change in front of the rear observer sends it east, in front of the front observer west: a two-way engine. About 10 game ticks per block. Obsidian stops it. |
| `engine-l8-normal` (a normal piston in front) | Moves too (one way). |
| `engine-6` (six blocks, my own guess) | Does not move. |
| `shuttle-east/back/again`: engine-l8 with 16 blades and a dock at each end | A full round trip. A trapdoor in the view of the arriving observer sends it back each time it flips. 12 blocks per half, the push limit: all blades stay attached. |

## Harvest across the lines

Field: cane lines along z, parallel to the blades. The machine crosses them along x. Cane three tall, the blades
break the top block.

| Probe | Items in the water | Where the rest went |
|---|---:|---|
| `sweep-top`, slime, lanes one wide | 51 % | **Flung up to 40 blocks away**: moving slime blocks launch items |
| `sweep-top-honey`, lanes one wide | 56 % | 41 % on the next line's soil: the machine pushed them on before they fell (one line alone: 13 of 18 items two cells ahead) |
| `sweep-top-honey-p3`, **lanes two wide** | **94 %** | 6 % at the dock past the field's last lane |
| `sweep-mid` (blades at the middle block) | – | The top block falls onto the stump: mostly lost |

## The farm (20 lines × 3 layers)

| Probe or run | Change | Result |
|---|---|---|
| harvest-6x1 | First build, `placement: strict` for everything | Cane broke at once: without block updates the lane water did not flow. Only the machine is now placed strictly. |
| harvest-6x1 | Blades on the upper row | The engine's lower row broke the middle block of the plants at z = 0 and 1. Their tops fell onto the stumps: 12 of 90 items lost. The blades moved to the lower row, at the cane's top height. |
| harvest-6x1 | Blades on the lower row | The machine started during the build: tower torches saved unlit lit up and flipped the dock trapdoor. Then the test set cane over the moving machine. Towers and trapdoors are now saved in their settled states. |
| harvest-6x1 | – | All 90 tops harvested; all 90 items in the crafter. |
| harvest-20x3 | – | All 900 tops harvested. 76 items left in the field: 37 on the three-high edge walls, 30 on the lane sources in the middle, where opposite currents meet. |
| harvest-20x3 | Edge and line-end walls up to the next layer (glazed terracotta beside the blades); two sources per lane (z = 0, -1) | 27–28 left (3 %), the same on mud and dirt. The rest hang on block edges at x = n + 0.07, pushed just past the line. The next pass catches those at blade height. |
| growth, 1.5 h at random tick speed 3 | – | **2,850 paper/h** (3.17 cane per plant and hour, 96 % of the model) for 70 minutes. Then one machine of three stopped: a cane had regrown in the gap between its two halves (z = 0, under the engine), which is open for a few ticks each step. Run average: 2,292/h. **No plant under the engine** since then (14 per line). |
| growth, 3 h | No plant under the engine; floor only under the water | 2,224 paper/h (2.65 per plant). The machines ran without a stop (positions probed every 500 ticks over 20,000 ticks). The loss was in items: lane currents carry items through the gates with speed outwards, and they drift one block as they fall. Without the edge floor they stayed in a pocket on the wall of the layer below and **despawned after 5 minutes**. The 53 items found at the end were only the last 5 minutes' worth, about 600/h. |
| **growth, 3 h** | **Floor along the edges again** | **2,646 paper/h from 840 plants: 3.15 cane per plant and hour (95 % of the model)**, steady over 3 h (samples 2,280–3,300/h per 3 minutes). 5 items left at the end. |

## Result

| | Version 1 (a piston per plant) | **Version 2 (a flying machine per layer)** |
|---|---:|---:|
| Plants | 450 | 840 |
| Paper/h (measured) | 1,297 | **2,646** |
| Cane per plant and hour | 2.88 | **3.15** |
| Build cost (DonutSMP, `redstack economy`) | 1.67 M | **0.82 M** |
| Cost per plant | ≈ 3,700 | **≈ 980** |
| Blocks to place | ≈ 7,700 | ≈ 7,600 |
| Pistons | 450 | 6 (+ 6 observers) |
| Server time per tick | 5.4 ms | **0.6 ms** |
| Value per hour | 632,000 (name tags) | **1.29 M** via name tags (488 per paper), ≈ 0.98 M via paper orders (370) |

Lessons for the method (AGENTS.md):
- An item that stays anywhere despawns after 5 minutes. Items on the ground at the end of a test show only the
  last 5 minutes. Compare the delivered rate with the model, never the ground count alone.
- A cheaper build (a floor removed) needs the same growth run again. The harvest probe did not show the drift
  through the gates, because one pass leaves no time for despawning.
- Flying machines: plants must not grow into any cell the engine's two halves leave open for a few ticks.

Server time: 0.61 ms per tick for the whole farm, against 5.4 ms for version 1.
