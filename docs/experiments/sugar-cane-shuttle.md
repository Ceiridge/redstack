# Sugar cane → paper, version 2: a honey flying machine per layer (2026-12-07)

Why: version 1 ([sugar-cane-farm.md](sugar-cane-farm.md)) used a piston per plant: about 3,700 $ and 17 blocks per
plant, 29 % of each layer cane. See the design brief [designs/sugar-cane.md](../designs/sugar-cane.md) for the
candidates. Code: `examples/src/sugar-cane-shuttle.ts`, stdlib `HoneyShuttle`, experiments in
`examples/src/flying-machine-experiments.ts`.

## Settling a planted eight-layer field (2026-12-14)

The first settled export failed read-back. A honey block occupied (4,3,0)
instead of air. Did the extra layers start the engine, or did placing a
dock with updates push one half before the other half was ready?

Probe a three-line, one-layer shuttle with all levers still on. At ticks
40 and 200, normal placement left the observers at (0,3,0) and **(4,4,0)**.
Placing just `HoneyShuttle` strictly kept them at (0,3,0) and **(3,4,0)**
at both samples. Both probes contained 183 water cells. The extra layers
were not necessary to reproduce the failure. Use the same mixed placement
for settlement as for the harvest trials. Replay the exported file strictly.

### Full hoppers above a full chest

The second export passed read-back. Three strict runs of 90,001 ticks
with 18,000 ticks of warm-up put 6,601 ± 21 paper/h in the chests.
All three failed `no-stuck-hoppers`: each hopper at Y −31 held 320 items.
The first double chest at Y −32 held 3,456. Was the route blocked?

Isolate two levels of `ChestTower`. Fill the bottom double chest and put
960 paper above it. At tick 3,000 both hoppers held 320 and the upper chest
held 320. Rebuild that state and collect the bottom chest at tick zero.
After 3,001 ticks only 752 paper had reached the bottom. After 5,001 ticks
all 960 had arrived. The total including the first collection was 4,416.
Both hoppers drained. A full tier stores another 640 items above the chest.
These are not yet available in the chests. Measure saleable output by
emptying the bins every 18,000 ticks and keep the hopper check.

### Eight layers at one AFK spot

```sh
pnpm redstack test sugar-cane-shuttle shuttle-tower-service --backend fabric
pnpm redstack release "sugar-cane-shuttle#eight" shuttle-eight-growth --settle --data-version 4790 -o out/shuttle-check
```

The settled file used for both replays had SHA-256
`86a23f6edbdbb5938b2aaa7b0d124ba31c3bd88c0d738e7eb481fdcb2ecc8b32`.
It held 4,480 cane blocks, 5,176 water cells, 16 observers, 16 sticky
pistons and three powered levers. The crafter had one cane in each
top slot and the other six slots disabled. Settlement added 4,476 flowing
water cells. They do not cost extra placements.

Replay strictly on Fabric 26.3. Start the crafter, then the east and west
docks. Use random tick speed 3 and one player at (34,50,0). At this
alignment the 12 chunks require simulation distance 3 in the preflight.
Each run lasted 90,001 ticks. After the first 18,000 ticks, the reported
rates were 7,283, 7,176 and 7,249 paper/h: **7,236 ± 55 paper/h**
(sample standard deviation). The three runs took 0.521, 0.527 and
0.544 ms/tick. No hopper backed up. There were 22, 47 and 42 loose items
at the last sample, including items in streams. Count only the paper in
the chests. These runs do not establish lossless collection.

The three-layer reference measured 2,646/h at 0.61 ms/tick in an earlier
session. The eight-layer field uses 121,581 m³ instead of 55,404 m³.
Do not infer a speedup from timings in different sessions.

### A single visit after five hours

The same file failed the long-visit trial. Use `shuttle-eight-growth`
with one repeat, no warm-up, a 360,000-tick sample interval and 369,000
ticks total. Measure `towerStorage` and `bins` as separate groups before
each pickup. At 360,001 ticks, the tower
held 33,784 paper. Only 28,662 were in the chests. After emptying them
and waiting another 9,000 ticks with the farm running, the next pickup
was 2,262. Twelve hoppers still held at least a stack each. The two
pickups together gave 6,034/h, 14% below the model. Server time was
0.605 ms/tick. A two-level drain test had underestimated the delay.

Isolate the queue (`shuttle-tower-drain`): fill just the 16 hoppers of a nine-level tower with
5,120 paper and empty the chests every 9,000 ticks. With no new supply
the successive pickups were 2,260, 2,250 and 610. All 5,120 arrived.
The lower hoppers drain at about the same speed as the upper hoppers
refill them. Use the tower with frequent collections only. For long
shifts, compare a sealed loader that moves one box per 1,728 paper.

### Five hours with a sealed loader

Can the loader deliver at least 18 full boxes without a visit?
Keep all eight layers and the shared crafter. Replace the tower with
`FastShulkerLoader` and one output chest. Use a whole cake as the reference.
At X −6 the checks flagged possible redstone interference. X −7 cleared
the clock and left the chest accessible.

```sh
pnpm redstack test sugar-cane-shuttle shuttle-tower-drain --backend fabric
pnpm redstack release "sugar-cane-shuttle#packed" shuttle-packed-shift --settle --data-version 4790 -o out/shuttle-packed-release
```

The settled schematic has data version 4790 and SHA-256
`c8e2d883c2e72d2afc76a13bea3207f8a72e379f7a0a63cf65a7e192a3ae131e`.
Settlement added 4,476 flowing water cells to 24,248 placements.
Both frames stayed in place. All three levers started in the stop position.

Replay the file strictly on Fabric 26.3 at random tick speed 3.
Put one player at (34,50,0). Leave one empty box in the loader.
Put 27 more in the supply chest. Start the crafter before the docks.
Read the pickup chest every 36,000 ticks without removing anything.
Start each run with a fresh field and no warm-up.

| Run | Ticks | Full boxes | Paper in pickup chest | Loose items | ms/tick |
|---|---:|---:|---:|---:|---:|
| 1 | 360,001 | 19 | 32,832 | 55 | 0.581 |
| 2 | 360,001 | 19 | 32,832 | 48 | 0.591 |
| 3 | 360,001 | 19 | 32,832 | 54 | 0.573 |

All three runs passed. No hopper backed up. Loose items included stream
traffic. The test does not prove that the field collects every drop.
The pickup rate was **6,566.4 ± 0 paper/h** over five hours.
Full boxes hide variation in the unfinished box. The growth estimate
of 7,056/h still sizes transport and storage. The pickup rate is 6.9% lower.
The planner uses the lower rate for sales. Collect every five hours
and return the empty boxes. The test did not cover a second shift.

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
