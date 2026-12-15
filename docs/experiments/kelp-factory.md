# A kelp factory module that scales

Fabric + Carpet test server, Minecraft 26.3. Code: [`kelp-factory.ts`](../../packages/stdlib/src/kelp-factory.ts)
(components), version 1's module, removed from the examples because version 2 below replaces it (`git show ab857d4:examples/src/kelp-factory.ts`),
[`kelp-stem-experiments.ts`](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/kelp-stem-experiments.ts) and
[`smoker-lane-experiments.ts`](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/smoker-lane-experiments.ts) (isolated experiments).

## Reference: Mauschu's V10 kelp farm

The schematic `Mauschu_V10_kelp.litematic` (local only, not committed) is 46 × 18 × 59 with 35,658 blocks:
3,600 smokers, 7,756 hoppers, 213 dispensers, 140 crafters, 6,084 powered rails.
It was read with `redstack inspect` and per-layer dumps; it was not run in game.

| Part | What the geometry shows | Consequence |
|---|---|---|
| Kelp | 66 stems, three dispensers each (one under the stem, two beside it) | Bone meal on any block of a kelp plant grows its head |
| Bone meal | Per stem: a crafter fills a chest; one hopper feeds the first dispenser, a hopper under each dispenser feeds the next | At most 9,000 bone meal/h per stem: **≤ 594,000 kelp/h ≈ 66,000 blocks/h** for the farm |
| Smokers | Two-wide pane lanes over input hoppers, 50 cells long | 2.6 million kelp/h capacity, four times the kelp supply |
| Fuel and bone blocks | Chest minecarts on rail loops over side hoppers | Players place about 20 carts in a fixed order; signs explain it |

The 9,000/h per stem is an upper bound from the hopper path, not a measurement.

## What the game does, measured

### One stem (`stem-*`)

A stem on stone, two or four dispensers around its permanent lowest block, a piston cutting it one block higher on its own clock.
Kelp counted by a player at the top outlet; bone meal counted in the dispensers.

| Scenario | Dispensers | Water above the cut | Cut every | Bone meal/h | Kelp/h |
|---|---:|---:|---:|---:|---:|
| `stem-d2-c8-h8-cut28` | 2 | 8 | 28 ticks | 7,718 | 7,470 |
| `stem-d4-c8-h8-cut28` | 4 | 8 | 28 | 23,153 | 22,838 |
| `stem-d4-c8-h16-cut44` | 4 | 16 | 44 | 24,503 | 24,503 |
| `stem-d4-c4-h16-cut28` | 4, fired every 4 ticks | 16 | 28 | 23,153 | 23,355 |

- Bone meal on the lowest block grows the head: kelp ≈ bone meal used.
- A dispenser fires 4 ticks after a rising edge. Edges 4 ticks apart collide with the pending tick, so the 4-tick clock gave nothing extra. Edges **6 ticks apart** work (used below).
- The first run lost drops: the piston pushed items from the cut cell through the open corners of the column. Glass in the corners fixed it.
- Each cut costs about 14–20 ticks in which no dispenser can grow the stem (piston head, then the cell refills from above).

### Smoker lanes (`lane-*`, `bank-*`)

Kelp fed at the start of a two-wide lane with a hopper under every cell and a smoker under every hopper.

- **Hoppers fill greedily from the inlet.** Each takes everything that passes until it holds 320; only then do items reach the next one.
  A test that starts with empty hoppers measures this fill front, not the lane.
- **Pane lanes carry items past full hoppers.** With all hoppers prefilled, the front of refilled hoppers kept advancing, both with 8-cell and 4-cell segments,
  and with hoppers only under the dry half. Production equals the feed once the hoppers are full.
- **Only on the seam.** A two-wide lane with both halves wet and sign joints, fed in the middle of a cell (`lane-sign-27-center`):
  2,282 items sank into the bowl of the sixth full hopper and blocked the lane; 6 of 48 smokers ran. Every inlet therefore uses the
  ItemStream trapdoor aligner (`seamInlet`): a waterlogged chest stops items on the seam.
- **A powered crafter locks its own hopper.** The first bank powered each crafter with a repeater on an 8-on/8-off clock. The crafter conducts,
  so the hopper feeding it was locked half the time and the bank made 1,004 blocks/h instead of ~2,900. Two-tick pulses fixed it (1,673/h in the
  same warm-up, then the steady value below). In the stem row the presses are powered through the block beneath them instead.
- A crafter with fewer than nine dried kelp matches no recipe, so the crafters can fire on a free-running clock.

`bank-24-full` (48 smokers, hoppers prefilled, 30,000 kelp/h): **2,895 blocks/h** in the second half hour, with kelp still refilling the far hoppers.

### Stem row (`stem-row-7`)

Two traps showed up only in the row:

- **Kelp counts as a water source.** A dosing lane cell next to a kelp stem had two source neighbours (the lane's source and the kelp),
  became a source itself, and the whole lane turned into still water. The lanes now sit behind a wall.
- **Flowing water does not spread over water.** A stream on top of waterlogged caps flowed one cell and stopped (flowing water above a "water hole"
  only flows down). Each column now spills into a one-cell pocket beside its top; the pocket's current pushes items through an open fence gate,
  and they drop into a stream one block lower with a solid floor (the exit of the Small Fast Kelp Farm, repeated per stem).
- A press spitting bone meal up into an open pocket threw 8,892 items over the walls; the pocket now has a lid.

Final row: 7 stems, 2 dispensers each, fired every 6 ticks, bone blocks pressed in place.
**101,270 kelp/h** (14,500 per stem) from 13,223 bone blocks/h with a cut every 70 ticks, 102,660 kelp/h with a cut every 78 ticks;
the dispenser buffers were still filling. 1.4–1.6 ms server time per tick. Firing every 8 ticks instead of 6 gave 87,000 kelp/h.

## The module

`KelpModule` (version 1, removed): the stem row on top, a glass shaft, a 78-cell `SmokerBank` (156 smokers, 14 crafters)
below, and a `FastShulkerLoader` that both block streams feed through routed hoppers. 19 × 30 × 99 blocks with its loader.

| Per module | |
|---|---:|
| Smokers | 156 |
| Hoppers | 646 (+ about 20 for the loader routes) |
| Dispensers | 14 |
| Crafters | 16 (2 presses, 14 block crafters) |
| Supply chests | 2 bone blocks, 2 charcoal |
| Switch | one lever, saved off |

Operation: fill the two bone block chests over the presses and the two charcoal chests over the fuel lines, put empty shulker boxes
in the barrel, flip the lever at the stem row's lower clock. Full boxes collect in the chest under the loader.
The flip holds the presses and the dispensers; the cut clock and the crafter clock keep running and finish what is in the machine.

| Scenario | Modules | Game hours | Dried kelp blocks/h (last 45 min) | Server ms/tick |
|---|---:|---:|---:|---:|
| `kelp-module` (blocks counted in chests) | 1 | 3 | **11,910** | 2.9 |
| `kelp-factory-2` (blocks counted in shulker boxes) | 2 | 3 | **23,806** | 5.5 |

Bone blocks were dropped onto the presses at 13,000/h per module; some piled up because the module used less.
Fuel: every branch hopper started with 64 coal blocks. The flow model gives 11,407 blocks/h per module (4 % below the measurement).
Two modules deliver exactly twice one: nothing is shared between modules, so the factory scales by copying them.
Two earlier runs were invalid: collection chests that filled up after 3,456 blocks,
and a test that flipped every lever, which stopped the clocks that are saved running.

Warm-up: blocks start after about 5 minutes; the full rate needs about 2 hours, while the bank's input hoppers fill (384 kelp per smoker).

### Fuel

A branch hopper beside a smoker takes five stacks before fuel passes to the next one; the smoker holds a sixth.
V10 has the same structure (chest minecarts over side hoppers). In hours of fuel this hoard is:

| Fuel | Items per smoker until all are fueled | Hours of fuel that hoard lasts |
|---|---:|---:|
| Charcoal (default) | 384 | 4.3 |
| Coal block | 384 | 43 |

A module burns about 14,000 charcoal/h. The first fill until the last smoker gets fuel is about 60,000 charcoal per module;
until then the bank runs from the front, which is also where the kelp arrives first.

## Comparison

| | V10 (from the schematic) | 6 modules (measured per module) |
|---|---:|---:|
| Dried kelp blocks/h | ≤ 66,000 (hopper limit per stem, not measured) | 71,460 |
| Smokers | 3,600 | 936 |
| Hoppers | 7,756 | ≈ 4,000 |
| Footprint | 46 × 18 × 59 | 119 × 30 × 99 |
| Setup | ~20 minecarts in a set order, comparators to click | build, fill chests, one lever |
| Output | storage | shulker boxes |

The six-module number is six times the measured module; six modules were not run together.
V10 is denser. This factory needs a quarter of the smokers and half the hoppers for the same output, takes boxes out directly,
and every part of it has an in-game measurement.

## Reproduce

Use commit `a95a539` for the probes and version 2. The current catalog uses [smoker stations](../designs/kelp-smoker-station.md).

```sh
pnpm build
node --env-file=.env apps/cli/dist/main.js test examples/dist/kelp-stem-experiments.js
node --env-file=.env apps/cli/dist/main.js test examples/dist/smoker-lane-experiments.js bank-24-full lane-pane8-both-24 lane-sign-27-center
# version 1 itself (kelp-module, kelp-factory-2, kelp-factory-6): check out ab857d4
```

## Version 2: compact, one operating area (in progress)

Feedback on version 1: too large (the 78-cell bank made each module 99 blocks long), and four supply chests per module
spread over the build. Large farms are loaded by dropping items into a water channel at one place.

### How V10 packs its smokers

A cross-section of `Mauschu_V10_kelp.litematic` shows why it is dense: no hopper lines for output or fuel.
Hopper minecarts on powered rails run under the smoker rows (output), chest minecarts on rails over the side hoppers (fuel).
Smoker rows sit three blocks apart, alternate rows one block lower, three double layers five blocks apart:
about 7.5 blocks of volume per smoker. With four times the smokers the kelp needs, the bank is most of its volume.

### Stacked layers (`SmokerStack`)

Layers of 12 cells (one output line per smoker row, so no crafters in the middle) stacked four blocks apart, every second one turned around:

| Row (layer frame) | x = -1 | x = 0, 1 | x = 2 |
|---|---|---|---|
| y = 2 | wall | kelp lane | wall |
| y = 1 | fuel line | input hoppers | fuel line |
| y = 0 | fuel branch | smokers | fuel branch |
| y = -1 | transfer (last cell) | output lines | transfer (last cell) |

- **Kelp runs through all layers as one lane.** Kelp that finds every hopper of a layer full passes two open fence gates in the lane's end wall,
  drops into a short stream under them and falls into the next layer's inlet pocket (`serpentine-12`: kelp reached the lower bank).
  The drop must be walled in: the items keep the stream's momentum and first flew out of the open shaft (999 items on the ground).
- **Fuel trickles down.** A hopper under the last branch hopper of a layer pulls fuel and passes it to the first fuel hopper of the next layer.
- **Blocks leave through four hopper columns.** Each output line ends in a crafter at the exit end that puts its blocks into a column hopper.
  If a column backs up, the crafters throw the blocks out as items (6,535 items on the ground when the test chests were full).
- The bottom layer's crafter clock had no block under its repeater, so the repeater popped off and that layer made nothing.
  The static checks now report redstone parts without a block below (`unsupported`).

| Scenario | Smokers | Kelp fed | Dried kelp blocks/h | Notes |
|---|---:|---:|---:|---|
| `stack-3` | 72 | 45,000/h | 2,697 | branch hoppers started with one stack of charcoal: the lower layers ran out of fuel (see below) |
| `stack-3-full` | 72 | 45,000/h | 4,217 | branches and input hoppers prefilled; 84 % of the kelp fed (V1 bank in the same test: 87 %) |

**Fuel hoard.** Every design that feeds smokers from hoppers stocks about 384 fuel items per smoker before the last one runs
(320 in the branch hopper, 64 in the smoker). Fuel spreads along a line by halves at each branch, so the first smokers fill first.
For a 144-smoker stack that is about 55,000 charcoal (4 hours of burning). It is used up later, but output stays low until it is in.

**Hoppers are no wall for items.** Below its rim a hopper is only a narrow funnel: water stays out, but items slip
through the gap beside the funnel. The first stacks used the block columns as the wall behind each layer's exit stream;
kelp falling from the gates sank into the stream and slid out under the column hoppers. Half the harvest fell to the
ground (`kelp-module-v2`: 5,278 blocks/h three times in a row, until the cause was found). The columns now stand one
block further out behind stone walls, and a hopper beside each crafter passes the blocks to them. A lid over the two inner
pocket cells and a second wall block over the top layer's exit went in while searching; they stay, but were not the cause.

### Module 2 (`KelpModuleV2`)

The 7-stem row with a six-layer stack right behind its kelp exit: the stem row's gate drops the kelp straight into the top
layer's inlet pocket. No shaft, no long bank.

| Per module | V1 | V2 |
|---|---:|---:|
| Size (blocks) | 19 × 30 × 99 (with loader) | 19 × 28 × 35 |
| Smokers | 156 | 144 |
| Hoppers | 646 | 709 (with the supply chains) |
| Dried kelp blocks/h (measured, last 45 of 180 min) | 11,910 | **10,720** |
| Server time per tick | 2.9 ms | 2.8 ms |

`kelp-module-v2`: bone blocks dropped onto the press hoppers (13,000/h), charcoal onto the two fuel hoppers (14,000/h),
branch hoppers started with five stacks of charcoal. About 2,800 kelp (1 % of the harvest) still ended on the ground west
of the stack; the source was not found.

Modules stand 15 blocks apart (at 14 the presses of neighbouring modules would share a cell).

### Factory 2 with one operating area (`kelp-factory-v2-*`, in progress)

`placeFactoryV2` (examples/src/kelp-factory-v2.ts): modules 15 blocks apart; three `TapLane`s (bone blocks in front of the
presses at y=8 with hopper chains to the presses, charcoal over the stacks' fuel hoppers, empty boxes under the stacks to
each module's `FastShulkerLoader({ drop: true })`); full boxes fall into a `FlatStream` that runs west into a
`BubbleLift` up to a chest on the deck. The deck (operator at y=24) has three holes: bone blocks (a gated `FlatStream`
carries them to a dry shaft over the bone lane), charcoal, empty boxes.

| Scenario | Modules | Dried kelp blocks/h (in boxes) | Notes |
|---|---:|---:|---|
| `kelp-factory-v2-1-short` | 1 | 11,309 | 10 minutes, prefilled |
| `kelp-factory-v2-2` | 2 | 3,797 | the first loader holds up to 14 empty boxes (hopper and dispenser) before the next gets any; module 1 ran out of boxes. A full box landed on the open box stream's one-high wall (walls now two high). Module 0 had a loose kelp block at the top of one stem column. |
| `kelp-factory-v2-2` (rerun) | 2 | 10,668 | Module 0 at full rate (6 boxes/h), module 1 idle: its filling hoppers full, no box. The lane's first tap took every box: a loader buffers 19 (lane tap 5, box hopper 5, dispenser 9) and a tap takes each box that passes while it has room. The intended box prefill had not been applied. Stack, fuel and kelp of both modules were fine. |
| `kelp-factory-v2-2` (box buffers prefilled) | 2 | 11,908 | Both loaders now had boxes, but only 8 full boxes reached the deck chest in two hours. Measured afterwards in the same world over 5,531 ticks: 19,200 blocks/h into the two loaders (module 0 ~10,700, module 1 ~8,500). The test had measured the start-up: the fuel hoppers fill before the lower layers get any (16 smokers per module, the last cell of each layer, still had no fuel: its transfer hopper takes the fuel first). |
| `kelp-factory-v2-2` (all fuel hoppers and bone chains prefilled) | 2 | 15,274 | One full box lay on the box stream's wall: it had sprung sideways out of the loader's drop gap (gap now closed). The stems still grow during the first hour. `possible-crosstalk` (ignored so far) showed the east press lock of module 0 joined to the west press lock of module 1 at pitch 15: pitch now 16. |
| `kelp-factory-v2-2-long` (pitch 16, 3 hours, third measured) | 2 | 5,672 | The one output chest was full after 27 boxes; the lift jammed. Output is now a tower of three double chests (162 boxes). |
| `kelp-factory-v2-2-long` (output tower) | 2 | **22,949** | 13 boxes/h; 11,475 per module, the 144 smokers' limit is 11,520. Bottom double chest 38 boxes, the upper two empty: the tower fills from the bottom as intended. |

First fill. The new `buffer` check computes what must fill before the last consumer is supplied: per 2 modules 38 empty
boxes (19 per loader), 16,384 bone blocks, 218,112 charcoal (3,408 slots: two fuel hoppers per smoker hold 320 each), and
9,216 kelp per stack layer. The charcoal is the large one: an operator must put about 109,000 charcoal per module in
before every smoker runs, which is also why a test without prefill measures the start-up, not the running factory.

Lessons from these runs, now static checks (`docs/COMPONENTS.md#static-checks`): items float on falling water (`waterfall`);
water flowing into an empty port cell with no floor (`leaky-water`). Measuring note: `data get` lists the contents of a
shulker box item inside the chest, so counting `id:` matches in a chest counts the stacks inside its boxes.

### Operating area at the floor (2026-12-07)

Big farms are dug out underground (deepslate), so the room to dig is the bounding box, not the blocks. The viewer
now shows it ("Dug out underground") with the material list. Six modules took 111 × 49 × 37 = 201,243 blocks, of
which 11 % were built: the deck, the output lift and the chest tower stood 11 rows above the modules.

Now everything is at the floor: the full boxes run west under the modules in their stream and four floor
hoppers put them into double chests; bone blocks, charcoal and empty boxes are each dropped onto a two-cell stream
that feeds a bubble lift with a joint entry and a gate exit (`BubbleLift` `entry: "joint"`, `exit: "gate"`) over the
lane's inlet pocket. The lanes start four cells before their first tap (was six; with two or three the box lift's
roof met the bottom stack layer's crafter clock).

The loaders then moved from under the stack (box at y = -13, z = 16) to under the stem row (y = -8, z = 4), where
the module had empty room. y = -8 is as high as they can go: the stack's outlets are routed down into the loaders'
filling hoppers, and hoppers do not move items up (at y = -7 the route failed). The floor is now at y = -13.

| Test | Result |
|---|---|
| `lift-to-lane` (charcoal at 80,000/h, 20 up, into a lane with ten taps) | 79,848/h on Horizon, 76,153/h on Fabric. An open entry failed on both servers: the column's water flows out into it and pushed 6,600 charcoal back. A stream's open back let the items flow out backwards (now `FlatStream` `back: true`, and `leaky-water` checks port cells too). |
| `kelp-factory-v2-2` (loaders under the stack, Horizon, one hour) | 21,610 blocks/h, 12 full boxes/h into the floor chests (the easternmost fills first) |
| `kelp-factory-v2-2-long` (loaders under the stack, lanes lead 6, Fabric, 3 hours) | 22,884 blocks/h |
| `kelp-factory-v2-2` (loaders under the stem row, Horizon, one hour) | 21,640 blocks/h, 12 full boxes/h into the floor chests |
| `kelp-factory-v2-2-long` (loaders under the stem row, Fabric, 3 hours) | **22,960 blocks/h** in every 6,000-tick sample of the last two hours (99.7 % of the 144 smokers' 23,040), 13 boxes/h. The report said 24,692: at the window's first sample a full box was in the output stream, where the test does not count it, so the end-minus-start difference gained one box (1,728 blocks). `ratesFromSamples` now extends the window's next two samples back to its start; the same report then reads 22,961/h. |
| `kelp-factory-v2-6-long` (loaders under the stem row, Fabric, 3 hours) | **68,730 blocks/h** in the last hour, 36 full boxes/h; the samples of that hour read 68,000–69,000/h (99.4 % of 6 × 11,520). Single samples dip and the next one makes up for it: a full box on its way down the output stream. |

| Six modules | Dug out |
|---|---:|
| Deck above (before) | 111 × 49 × 37 = 201,243 |
| Operating area at the floor | 109 × 41 × 37 = 165,353 (−18 %) |
| Loaders under the stem rows | 109 × 36 × 37 = 145,188 (−28 %), 14 % of it built |

What remains is the module's shape: the stack is 26 rows tall and the stem row 21, and the two stand one behind the
other (37 deep). A smaller room needs a different module, not a different hub.
