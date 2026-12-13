# Carving pumpkins with an AFK player (2026-12-11)

**Question:** Can a player who only holds right-click carve bought pumpkins without stopping, while redstone does everything else?

**Why:** On DonutSMP a pumpkin costs 81.01 × 1.02 = 82.63 by own order, and more than 80 M were delivered into pumpkin orders. Carving one gives a carved pumpkin, which the shop buys for 144 in any amount, and 4 seeds at 24 each. That is 240 per pumpkin.

**Setup:** Fabric 26.3 test server with a Carpet fake player that runs `use interval 4`, which repeats like a held right-click. Version 1 was built with RCON commands. Version 2 is the module `examples/src/pumpkin-carving-station.ts`, placed block by block from the resolved module.

## Facts checked in the 26.3 game code

- A dispenser with shears shears only beehives and entities (`ShearsDispenseItemBehavior`). Only a player carves a pumpkin (`PumpkinBlock.useItemOn`).
- Shearing is vibration frequency 6 and placing a block is 13 (`VibrationSystem`). A calibrated sculk sensor with input 6 hears the carving only.
- The calibrated sensor's input is the side opposite its `facing`. A comparator's `facing` is the side its input comes from.

## Version 1 layout (player at the origin, looking east)

| Part | Position | Job |
|---|---|---|
| Target P | (3, 0, 0), stone below, stone behind at (4, 0, 0) | The player's offhand places a pumpkin here; the shears in the main hand carve it. |
| Carpet on a hopper | (2, 0, 0) | Carpet cannot be replaced, so the next click cannot place a pumpkin in front of P. The ray passes above it (1/16 high). Seeds land on it and the hopper takes them. A second hopper below pulls from the first, which doubles the rate out. |
| Piston | (3, 0, 1), facing north | Pushes into P. Pistons destroy carved pumpkins; the drop goes to a hopper at (3, −1, −1). |
| Sensor 1 | (3, 0, 2), calibrated, composter level 6 and comparator behind | Hears the carving and powers the piston. A repeater path (8 game ticks) holds the piston out for 18 ticks. |
| Sensor 2 | next to a dropper above the player | One pumpkin per carving drops onto the player and goes into the offhand. |
| Spare shears | oak pressure plate at (0, 0, 1), wall torch on the block under it, dust cross, dropper above the plate | One spare lies on the plate. When the shears break, the player picks it up, the plate releases, and the dropper drops the next. |

**The player's inventory:** Slot 1 holds shears and is selected. The offhand holds pumpkins (32 to start). The other 35 slots are full stacks of any item. A free slot would take the spare shears too early. A partly filled slot would take whatever lands nearby.

## Wrong turns

- **Glass roof over the carpet cell:** The ray crossed it at y = 101.008 and the player built a pumpkin on the roof. Only the cells at x ≥ 3 get a roof.
- **Comparator facing:** The comparator's `facing` was the wrong way round, so the sensor heard everything.
- **Plate powering its neighbour:** A pressure plate powers only the block under it, so a torch beside the plate never switched.
- **Unconnected dust dot:** It powers only the block under it. A cross powers all four sides.
- **Spare picked up too early:** A spare dropped while the player's hand is empty is picked up at once, so the plate never re-arms. To start, throw one pair of shears onto the plate while the player holds shears.

## Result

Five minutes of steady running, measured every 60 s:

- **Rate:** 50 pumpkins per minute, so 24 ticks per pumpkin and **3,000 per hour**.
- **Seeds:** Every carving's 4 seeds reached the chests (seeds = 4 × carved).
- **Offhand:** Stayed at 31, because one pumpkin is fed per carving.
- **Shears:** One swap happened by itself. Three forced breaks in a row each took the spare and dropped a new one.

**Value (prices of 2026-12-11):**
- **Per pumpkin:** 240 − 82.63 − 0.86 (shears at 204 for 238 carvings) = **156.5**.
- **Per hour:** about **470,000 $/h**.

**Volume per hour:**
- **In:** 47 stacks of pumpkins and 13 shears.
- **Out:** 47 stacks of carved pumpkins and 188 stacks of seeds.

## Version 2: two sensors take turns (module `pumpkin-carving-station`)

**Why version 1 is slow:** A calibrated sculk sensor is active for 10 game ticks and then deaf for 10 more. With one sensor the next carving must wait for it, so a pumpkin takes 24 game ticks. Two clicks per pumpkin at one click every 4 game ticks would allow 8 game ticks.

**Hard limit:** Each hopper moves 9,000 items/h. The seeds land in one cell, and two hoppers can empty it (the one below the carpet pushes, the one below that pulls). That allows 18,000 seeds/h, which is 4,500 pumpkins/h. So 16 game ticks per pumpkin is the useful target.

**Design:**
- **Piston:** The piston sits above P and P stands on a hopper, so the carved pumpkin drops straight into it.
- **Two sensors:** A and B are calibrated sensors 1.4 blocks from P, both next to the piston and next to one waxed copper bulb.
- **Taking turns:** The bulb toggles on each detection.
  - A comparator reads the bulb and puts 15 behind B when it is lit. Frequency 15 never occurs here, so B is deaf.
  - A torch puts 15 behind A when the bulb is unlit.
  - So exactly one sensor listens, whatever state the bulb starts in.
  - The first build had two bulbs in opposite states. A player who builds by hand gets both unlit, and then both sensors listen.
- **Spacing:** The sensor that hears a carving holds the piston in P for its 10 active ticks. So two carvings are at least 12 game ticks apart, and each sensor gets every second one.
- **Pumpkin feed:** An observer watches the repeater in A's line, which switches once per carving.
- **Frequency source:** A barrel with 10 stacks gives comparator signal 6. A composter can do the same, but it fills by chance.

**Results:**

| Test | Result |
|---|---|
| RCON build, click every 4 game ticks, 5 × 2,400 game ticks | 755 carvings, 4,501/h, seeds 4 × carvings |
| Clicks every 1, 2, 3, 5 and 7 game ticks (1,200 each) | 12.4, 14.5, 16.5, 19.1, 21.1 game ticks per pumpkin, never stuck |
| Single bulb, started lit and unlit | 16.0 game ticks per pumpkin both times |
| Module, 54,000 game ticks (45 minutes) | 3,376 carved (4,500/h), 13,504 seeds, 14 shear swaps, pumpkin chest empty at the end |

Clicks every game tick stand for network jitter that bunches clicks. Even then nothing deadlocks, so version 2 needs no watchdog.

**Value (prices of 2026-12-11):**
- **Per pumpkin:** 156.5.
- **Per hour:** 4,500 × 156.5 ≈ **704,000 $/h**.
- **Upper bound for one player:** Even a perfect station is held to 8 game ticks by the clicks and to 4,500/h by the seed hoppers.

**Wrong turns in version 2:**
- **Repeater on a comparator:** A repeater placed on a comparator popped off, and the station stopped after two carvings. `redstack check` catches this for modules (`unsupported`). The first build was RCON commands.
- **Double chests that did not join:** The towers' left and right halves were swapped. Each "double chest" was two single chests, and only one half filled. The new static check `chest-pair` reports this. No other module had it.
- **Spare shears falling off the plate:** A dropper gives its item a sideways kick of up to 0.1 blocks per tick.
  - Now and then the spare landed beside the plate, so the plate never fired the next one. After four swaps the player had no shears.
  - Fix: the plate sits in a pit walled on three sides, and a cobweb under the dropper takes all speed from the item. The spare sinks straight onto the plate in about 17 s.
  - An observer on the plate fires the dropper on every change, so one or two spares lie there.
  - Forced breaks every 5 s can starve it: the player takes the sinking spare from the web before it reaches the plate. Real breaks are at least 2,856 game ticks apart.
- **Ten extra pumpkins:** In 45 minutes the offhand ended with 10 more pumpkins than it started with. It refills itself to 64; a surplus lies at the player's feet and is picked up later. The cause is not known.

## Version 3: the same station from components (2026-12-12)

The module was 110 lines of single blocks with coordinates. It is now six stdlib components joined through their ports: `AfkClicker`, `SculkPair` (two `SculkListener`s), `PulseFeeder`, `SettleChute` and three `ChestTower`s. The wire router lays the line from the pair's pulse to the pumpkin dropper. The scenario `pumpkin-carving-station` runs it with the new `hold-use` action.

| Test | Result |
|---|---|
| Scenario, 2 × 6,000 game ticks | **4,478 carved/h, 18,000 seeds/h**, model matches, 2 spare shears on the plate at the end |

**Wrong turns:**
- **Placed without block updates (`strict`):** the barrel comparators never read their barrels, so the sensors heard nothing and the station stopped after one pumpkin. The station is placed block by block with updates, as a player builds it.
- **The router pointed the last dust into the pumpkin dropper.** A dropper conducts, so it became a powered block and fired the shears dropper beside it with every pumpkin: all 27 shears fell into the web in one run. The router now fires a conducting target through a block beside it when the target has neighbours that would react, and it chose the same line as the hand-built version 2.

**Barrels:** whole stacks with the most margin for signal 6 are 11 (618–740 items give 6). The 10 stacks of version 2 work too.

## Shrinking by test (2026-12-12)

`redstack shrink` removed blocks one at a time and kept a removal only while the scenario passed with the same output.

| Run | Result |
|---|---|
| First run, 3,000-tick trials | 89 → 75 blocks, but the confirmation fell to **2,520 carved/h** |
| Fixed run, full-length trials | 89 → **84 blocks**, confirmation 4,478/h (unchanged) |

**Why the first run was wrong:**
- **Supports:** comparators, repeaters and dust placed by command stay on air, so their supports looked unneeded. A player cannot place them there. Now a removal that adds a static-check finding is refused without a game run.
- **The floor under the player:** the backend lays glass where the design has no floor, which hid the loss. That floor is now kept.
- **Short trials:** without the block under the pressure plate the plate is gone, and the first shears break only after about 3,800 game ticks. Trials now last as long as the scenario.

**Not needed:** the walls north and south of P, left over from version 1, and the glass above the chest towers (a chest opens with air above it). The cobweb and the plate walls are marked essential: without them a spare shears falls beside the plate only now and then.

## Making it smaller (2026-12-12)

The extent check (`extent`) showed that each of the six outer layers of the box held only 2 to 4 cells, but 10 to 14 % of the box. Three changes, each tested on Fabric:

| Change | Box | Blocks |
|---|---|---|
| Before | 9 × 10 × 7 = 630 | 84 |
| B's deafen line: comparator → block S → one dust beside S into B's back (was three dust and a repeater) | 560 | 79 |
| Hoppers feed the two droppers from the side, so their chests sit one layer lower | 504 | 79 |
| A's inverter: the torch hangs on K's side, powers the block above it, and a dust beside that block lies on A's back; the pulse observer watches the torch | **8 × 9 × 6 = 432** | **74** |

**Results with the smallest version:**

| Test | Result |
|---|---|
| Scenario (2 × 6,000 game ticks) | 4,478 carved/h, 18,000 seeds/h |
| Deepslate palette with decoration | 4,478 carved/h |
| Bulb built lit | 4,440 carved/h (2,400 game ticks including warm-up) |
| Clicks every 1, 2, 3, 5, 7 game ticks | 12.7, 15.9, 16.2, 20.0, 21.2 game ticks per pumpkin, never stuck |
| 54,000 game ticks (45 minutes) | 4,497 carved/h; the seed towers are nearly full at the end, as expected after about 46 minutes |

**Wrong turn: a lone dust is a cross by hand and a dot when pasted.**
- **What happened:** B's new dust connects to nothing. A player places such a dust as a cross, which powers all four sides. Set by command or pasted, it keeps the default state, a dot, which powers only the block under it. In the test B therefore never went deaf.
- **Why the normal run hid it:** B was always in cooldown when it was A's turn, so the normal run still passed.
- **How it failed:** with the bulb built lit, both sensors heard the first carving and went into cooldown together. The next carving was lost and the station stopped.
- **The fix:** the dust's sides are now set explicitly (a cross). The new check `lone-dust` reports any dust that connects to nothing and leaves its shape to chance.

## Shulker storage and stock for four hours (2026-12-12)

DonutSMP's /sell takes full shulker boxes, and pumpkins arrive as loose stacks. So the outputs go into shulker loaders and the inputs get chest stock.

**Design:**
- **Seeds:** a FastShulkerLoader takes both seed paths (one port per filling hopper, 2 × 9,000/h).
- **Carved pumpkins:** a ShulkerLoader takes them.
- **Placement:** the layout search places both loaders under the station, and the router lays the hoppers to them. Full boxes collect in a double chest per loader.
- **Stock:** a double chest of empty boxes for the seeds; pumpkins in the feeder chest plus four double chests west of it; shears in two double chests.
- **Size:** the box is 10 × 10 × 6 (600 cells), 178 blocks.

**Results (Fabric):**

| Test | Result |
|---|---|
| Scenario, 2 × 6,000 game ticks | 4,507 carved/h, 17,971 seeds/h, model matches |
| 288,000 game ticks (4 h) with full stock | exactly 4,500 carved/h and 18,000 seeds/h for 3 h 50 min, then the pumpkin stock was empty (as computed: 270 stacks) |
| At the end | 40 full seed boxes and 10 full pumpkin boxes in the collecting chests |

**Wrong turns:**
- **The layout search put a stock hopper next to the sensors' lone dust.** It minimises volume and does not know crosstalk. The stock is now placed by hand on the west side.
- **The router accepted a wire whose last support landed on its own dust.** Routes are now accepted only when elements, supports and stair cells do not overlap.
- **Spare shears despawn.** The chute keeps one or two spares on the plate, and the second one often lies longer than five minutes and despawns. The station uses about 25 shears an hour instead of 19. Economically it does not matter (about 1,350 $/h), and the shears stock is sized for it. A chute that keeps exactly one spare would end the waste (done: see "One spare instead of two").

**Limits from the model (`redstack flow`):**
- **Binding, both at 4,500/h:** the cycle (16 game ticks: P is free 12 game ticks after the carving, then the next click places and the one after carves) and the two seed hoppers.
- **Not binding:** the clicks, at 9,000/h.
- **Measured at other click intervals:** the formula ceil(12/k)·k + k predicts 20 and 21 game ticks for clicks every 5 and 7 game ticks; measured 20.0 and 21.2.

## One spare instead of two (2026-12-12)

**Question:** Can the SettleChute keep exactly one spare on the plate, so that no spare despawns, without losing the refill or the guards against a spare that lands beside the plate?

**Why the old chute kept two:** An observer on the plate fired the dropper on every change of the plate.
- The player takes the spare: the plate releases, the observer fires, and a new spare sinks onto the plate.
- The new spare lands: the plate is pressed, the observer fires again, and a second spare sinks onto the plate.
- Shears break every 238 × 16 = 3,808 game ticks. Every second spare waits two breaks (7,616 game ticks) and despawns at 6,000.

**Hypothesis:** If only the release fires the dropper, exactly one spare lies on the plate. It lies about one break interval (3,808 game ticks), less than the 6,000 game ticks before it despawns. The station then uses 4,500 / 238 = 18.9 shears/h.

**Candidates (trigger only; the web, the walls, the dropper and its chest stay):**

| Candidate | How it works | Spares | Trigger blocks | Verdict |
|---|---|---|---|---|
| Observer on the plate (before) | fires on both edges | 1 or 2 | 5 | wastes about 6 shears/h |
| Plate level, inverted (chosen) | plate → repeater → block → dust → block under a torch beside the dropper. The torch is lit while the plate is empty, and the dropper fires on the torch's rising edge. | exactly 1 | 6 | built |
| Weighted plate and comparator | a light weighted plate gives the number of item entities (1 or 2) | 1 if it drops at 0 | at least 6 | "drop at 0" is the same release as above, and the plate costs gold |
| Torch hung on the block under the plate | the plate powers this block strongly, so one torch inverts it | exactly 1 | fewer | the torch would lock the seed hopper H1 next to it, and its block still needs a lift of two blocks to the dropper |
| Refresh before despawn | keep two and drop them again in time | 2 | a clock | wastes as much as before |

**Design (`SettleChute`, plate at the origin):**
- A repeater east of the plate reads the plate and powers the block east of it.
- The dust on that block powers the block at (1, 1, 0). The dust connects to nothing, so its sides are set to a cross.
- The torch on that block stands beside the dropper.
- The chute has 1 block more than before: the repeater needs a support, and the observer did not.
- **Start:** as before, throw one pair onto the plate. A torch that lights while the dropper is empty fires it empty, and refilling the chest does not fire it again.

**Tests:**

| Test | Before (observer) | After (inverted level) |
|---|---|---|
| Fabric, `pumpkin-carving-station-shears`, 72,000 game ticks | 4,500 carved/h. Stock 108 → 83 (25 taken). 18 breaks; 1 spare at the start and 2 at the end, so **6 despawned**. The window from tick 400 reads −26.2 shears/h. A second run: 24 taken. | 4,500 carved/h. Stock 81 → 63 (18 taken). 18 breaks; 1 spare at the start and 1 at the end, so **0 despawned**. −18.5 shears/h. |
| mc-tick, `settle-chute-idle` (chute alone, nobody takes the spare), 30,000 game ticks | 10 dropped, 2 on the plate at the end | 5 dropped (one every 6,000 game ticks, as each despawns), 1 on the plate at the end |
| Fabric, `pumpkin-carving-station` and `-deepslate`, 2 × 6,000 game ticks | 4,507 carved/h, 17,971 seeds/h | the same, 1 spare on the plate |
| Fabric, 288,000 game ticks (4 h) with the new stock | – | 17,312 carved: 4,500/h until the pumpkins ran out after 3 h 50 min. 72 shears for 72 breaks in that time, then 2 more while the player stood idle. 7 shears left. |

The unit test `SettleChute` in `packages/stdlib/src/stdlib.test.ts` fails if an observer comes back or if anything other than the torch powers the dropper. CI runs `settle-chute-idle` on mc-tick.

**Stock:** At 18.9 shears/h the shears need 72 for the 3 h 50 min of the pumpkin stock. The chute's double chest and one more chest hold 81 shears, 4.3 hours. One chest half and its hopper replace the stock double chest: 2 blocks fewer. The station has 177 blocks (was 178), and its box is still 600 cells.

**Value:** about 7 shears/h × 204 $ ≈ 1,400 $/h less cost, and the operator refills fewer shears.

**Crosstalk into the pumpkin dropper (checked on request).** The shears dropper (0, 2, 1) stands beside the pumpkin dropper (0, 2, 0), and droppers conduct.
- **Hypothesis:** the old chute's last dust points into the shears dropper and powers it. This could also fire the pumpkin dropper. That could explain the ten extra pumpkins of version 2.
- **Bare test:** two droppers side by side and a dust that points into one of them. Both a held signal and a 2-tick pulse fired both droppers.
- **In the station with the old chute:** taking the spare off the plate (by command) released the plate. In the same game tick, both droppers became triggered, and one more pumpkin reached the offhand. This happened each time, also while the player was carving.
- **Not explained:** in the hour-long runs the pumpkins taken from the stock equal the carvings (4,500 and 4,500, offhand 32 at the start and at the end), although the old chute fired 24 times. The extra pumpkins of single events do not show in the long ledger. The cause is not known.
- **New chute:** the torch powers only the dropper beside it, not through it: a torch powers a block strongly only above itself. In the same test (4 releases, the player idle), the shears dropper stayed triggered for the whole time the plate was empty. The pumpkin dropper was never triggered with it. It fired once, before one of the releases, for a reason not found. The hour-long run took 4,499 pumpkins for 4,500 carvings.

**Wrong turns and limits:**
- **An idle player still loses spares.** When nobody takes it, the spare despawns after 6,000 game ticks. The plate releases and the chute drops the next one. This is 12 shears/h while the player stands there without carving: 2 shears in the last 12,000 game ticks of the 4-hour run, after the pumpkins ran out. The old chute lost two per 6,000 game ticks. A player who logs out loses none, because the chunks unload.
- **A spare taken from the web is not replaced.** If two breaks come less than about 340 game ticks apart, the player takes the sinking spare before it reaches the plate. The plate stays empty and the dropper does not fire again. The old chute had the same limit. Real breaks are 3,808 game ticks apart.

## Squeezing: can the parts move closer? (2026-12-12)

**Question:** Can whole parts of the station move closer together, so that the box of 10 × 10 × 6 = 600 cells gets smaller and the output stays the same?

**Method:** `redstack squeeze examples/dist/scenarios.js pumpkin-carving-station pumpkin-carving-station-shears`. It moves each part that is not pinned one cell at a time and tries a smaller box for the layout search. It keeps a step only when the checks find no new error or warning. A game test follows only for a smaller box.

**Result:** No step passes the checks. The box stays 600 cells with 177 blocks, and no game run was necessary.
- **Nothing can move by hand.** The AFK player holds the design's origin, and the scenarios, the notes and the AFK spot use its coordinates. The sensors, the pumpkin feeder and the shears chute are docked onto the player's ports (`trigger`, `offhand`, `mainhand`), so they move only with the player. The stock chests are placed by hand.
- **The layout search finds no smaller box.** For five of the six faces it proves that no layout of the two shulker loaders exists inside the smaller box. The sixth face (y max) holds only fixed parts.

**What holds each face:**

| Face | Parts on it (cells) | Pinned by |
|---|---|---|
| x min = −3 | stock chests and hoppers (8), FastShulkerLoader (10) | placed by hand; no layout of the loaders with x ≥ −2 |
| x max = 6 | SculkPair (3), ShulkerLoader (1), hopper route of the carved pumpkins (3) | the sensors are docked onto the player's `trigger` port |
| y min = −6 | both loaders (8) and their collecting double chests (4) | no layout of the loaders with y ≥ −5 |
| y max = 3 | stock chests (9), PulseFeeder (2), SettleChute (2), wire (2) | docked onto the player's `offhand` and `mainhand` ports; placed by hand |
| z min = −3 | SculkPair (4), wire (5), stock (4), ShulkerLoader (8), double chest (2) | docked onto the player's `trigger` port |
| z max = 2 | SculkPair (1), SettleChute (2), FastShulkerLoader (8) | docked onto the player's ports |

**Why the loaders cannot go higher:**
- The station's outputs start at y = −2 and y = −3, and hoppers cannot carry items up. So the loaders' inputs must be at y = −3 or lower.
- Each loader is a vertical stack: the supply chest for empty boxes is above it, and the collecting double chest is below it. The FastShulkerLoader stack is 5 blocks high, and the ShulkerLoader stack is 6 blocks high (y −1 to −6).
- The search tried every position within 6 blocks of the outputs in all four rotations. No layout fits without the y = −6 layer, also with a wider `within` box than the station gives.

**What could make it smaller:** a change to the parts, not a move. For example, a loader whose supply chest or collecting chest stands beside it instead of above or below it would be one layer lower. Such a loader needs its own game test first.

## Two faults in a real build (2026-12-13)

**Question:** The user built the station on DonutSMP (20 TPS, Hard, 26.x) and reports two faults. (1) Carved pumpkins sometimes end in a seed box; that box never reaches signal 15, so the seed loader stops. The user made it work by putting fewer items into the reference dropper. (2) Sometimes the player has no shears although the chest still holds some. A spare lay on the plate for a long time with the repeater on. The user took it by hand, the repeater went off, and no new pair came. In a test by hand the chute works.

**Method:** Game code of 26.3 (decompiled server jar: `Block.popResource`, `Entity.moveTowardsClosestSpace`, `ItemEntity`, `Player.aiStep`, `Inventory.add`, `BasePressurePlateBlock`, `RedstoneWireBlock`, `DispenserBlock`). Measurements on the Fabric test server with `scripts/carving-station-run.mjs` (modes `late`, `ready`, `stand`, `foreign`, `pickup`) and the scenarios below. The 2026-12-12 station was built from its commit for the comparisons.

### Fault 1: carved pumpkins in the seed path

**Hypotheses:** (a) Hc misses the drop and it leaves P, west onto the guard and into the seed hoppers. Since `redstack shrink` removed the walls north and south of P, it can also leave north or south. (b) Hc is late because it is on cooldown, for example after a box swap or with click jitter. (c) Something else on a real server.

**Game code:** The piston destroys the carved pumpkin. `popResource` spawns the drop in P with a random offset of ±0.25 and a speed of up to 0.1 sideways and 0.2 up. Hc takes it in the same game tick if Hc is not on cooldown and not full. An item inside a block's collision box (the piston head, or the next pumpkin) is moved towards the nearest neighbour cell that is not a full block: north, south, west or up. West is the guard cell, which must stay a thin block.

**Results:**

| Test | Result |
|---|---|
| `ready`: drops with clicks every 3–5 game ticks (jitter), both block-entity orders of Hc and the hopper under it | 362 of 362 drops taken by Hc in their own game tick (cooldown 8 right after each) |
| Station, 36,000 game ticks each: clicks every 3, 4, 5, 6, 7 game ticks; and jitter 3–5 | 0 carved pumpkins in the seed path |
| `late`: Hc locked for 4 / 8 / 12 game ticks from each carving, 40 carvings each, no walls beside P | into the seed path 0 / 3 / 7; on the floor below the station 1 / 10 / 11 |
| The same with walls north and south of P | into the seed path 0 / 10 / 15; on the floor 0 / 0 / 0 |
| Hc locked for 1,600 game ticks | 85 carved pumpkins stay in Hc's bowl, 6 leave P north or south |

**Conclusion:** The leak needs a hopper under P that takes the drop 4 or more game ticks late. On vanilla 26.3 with a flowing carved path that does not happen: Hc only misses drops when it is full, that is when the carved path is backed up all the way (its hoppers buffer about 43 minutes). A Paper-based server that checks hoppers for items less often than every game tick would make Hc late; the user's server could not be checked. Of the drops that leave P, about a third went west into the seed path; the rest fell to the floor below the station and despawned.

**What a stray does in the seed path:** the hopper under the guard keeps it in a slot of its own while seeds flow, because a hopper passes its first slot (seeds) first. It lets the stray go when it runs dry, when the player stops. Then the stray goes on into a seed lane and into a box, and the box stops at signal 14.

**Candidates:**

| Candidate | Blocks | Effect |
|---|---|---|
| Walls north and south of P back | +2 | Every stray goes west into the seed path, none to the floor. Alone it makes fault 1 worse. |
| A catcher hopper in each seed lane (`StrayCatcher`) | +2 | Pulls only carved pumpkins out of the lane: its first slot holds 1 carved pumpkin, the other four a full stack of cobblestone, and it faces a block. 63 strays each. |
| Item sorter in each lane | about +12 | Same effect, more blocks and redstone. |
| Full detection that tolerates a foreign slot (break when the filling hoppers back up) | +5 to +8 | Rejected: both lanes run at a hopper's full rate, so every box swap leaves a lasting backlog of an item or two in them; after enough swaps the detection fires on a box that is not full. |
| Fewer items in the reference dropper (the user's workaround) | 0 | Every box is broken at signal 14 (25 of 27 stacks). |

**Decision:** walls beside P back and a catcher in each seed lane: +4 blocks. The catchers sit under the last sideways-moving hopper of each lane (the router now lets a route pass over a hopper declared as its `drains`). The loaders stay where the layout search put them on 2026-12-12, so a station built before needs only these four blocks.

**Wrong turn:** the first catcher stood beside the seed loader's gap. In the one-hour run a full seed box that sprang sideways when it broke got stuck under the catcher's rim and despawned: 1,728 seeds lost, 16,115 seeds/h. Under the last hopper of the lane, away from the gap, the same run gives 18,000 seeds/h.

### Fault 2: no shears although shears are left

**Hypotheses:** (a) When the shears break, another item in the player's pickup range takes the empty main-hand slot. (b) The spare despawns or the release does not fire the dropper. (c) The spare falls beside the plate, or the player takes the sinking spare from the web. (d) A real player differs from the fake player: where they stand, what they pick up.

**Game code:** A player picks up items whose box overlaps its own grown by 1 sideways and 0.5 up and down. `Inventory.add` puts an item into a matching part stack (main hand first, then the offhand), else into the first free slot: after a break, slot 1 of the hotbar. Entities are picked up in the order of their entity sections, and in a section in the order they arrived. An oak pressure plate counts every entity in its box (1/16 to 15/16 of the cell, 1/4 high), players too. A lone dust cross stays a cross on updates (`RedstoneWireBlock.updateShape`). A dropper fires on a rising edge (`neighborChanged`).

**Results:**

| Test | Result |
|---|---|
| `stand`, 2026-12-12 chute: player centre z = 0.5, 0.7 | takes the spare, the next one lands |
| z = 0.8 or more (south part of the cell) | takes the spare; the player's body holds the plate down, so no new spare comes |
| z = 0.05 (north edge of the cell) | does not reach the spare: the main hand stays empty, the spare stays on the plate, the repeater stays on |
| `pickup`, 2026-12-12 chute, the spare on the plate for 3,000 game ticks while the station carves, then taken by a second player | 4 of 4 times the torch relit and the dropper fired (release after 12 game ticks, torch after 16) |
| The same, the second player standing in the AFK cell with free slots | it takes the spare and then the next one from the web: the plate never presses, the torch stays lit, the dropper stays triggered, and no spare comes again |
| `foreign`, plate and player in one chunk section | the spare wins against a pumpkin, seeds or a carved pumpkin at the feet (it has lain there longer) |
| The same with a chunk border between the player and the plate (`ORIGIN=0,100,15`) | a surplus pumpkin (offhand full) took the main hand in 1 of 2 breaks, seeds in 2 of 2 |

**Conclusion:** The redstone does what it should; every measured failure comes from where the player stands and what the player holds. The user's observation fits this sequence: the player stands near the north edge of the AFK cell, so at a break the spare is out of reach and stays on the plate (repeater on) while the station stops. The user takes it by hand with free slots. The chute drops the next pair, which the user takes from the web as it sinks (it is within reach for most of its 17 s in the web). The plate never presses, so the chute waits forever: "no new shears", although the dropper is full. Hypothesis (b) is not supported: the release fired the dropper in every test, also after the spare had lain for minutes. (a) happens only when the build straddles a chunk border and something lies at the feet. (c) happens only with a free slot.

**Changes:**
- **Block north of the AFK cell (+1):** the player's centre stays at z ≥ 0.3, from where the spare is in reach.
- **Raised plate:** the plate lies on a solid block at the player's foot level. That block keeps the player's body at z ≤ 0.7, 0.06 blocks short of the plate's box, so no player position holds the plate down. The pressed plate powers that block, and a wall torch on its south face powers the block above it, which fires the dropper beside the web. The dropper drops north into the web. The chute has 4 blocks fewer than before (no repeater, block and dust) and the box does not grow.
- **Button on the plate's support:** it turns the torch off for a moment and drops one pair. It drops the first pair (no more throwing) and restarts the chute after a pair was taken from the web. While a pair lies on the plate it does nothing.
- **Inventory:** about 32 pumpkins in the offhand, not 64, so extra pumpkins from the feeder go there; one slot with a few seeds and one with a few carved pumpkins, so a stray drop at the feet joins them instead of taking the empty main hand.
- The unit test `from every spot the player can stand on, the spare is in reach and its plate free` computes where a real player can stand from the blocks around the AFK cell. It fails for the 2026-12-12 station on both counts.

**Limit:** a player with a free slot beside the chute still takes a pair from the web. With full slots this cannot happen: after a break the player takes the pair on the plate at once, and the next one lands 3,808 game ticks before the next break. If it happens, press the button.

### Scenarios (Fabric, new design)

| Scenario | Result |
|---|---|
| `pumpkin-carving-station` (2 × 6,000 game ticks): carved pumpkins only in the carved path, seeds only in the seed path, nothing on the ground but the spare on its plate | 4,507 carved/h, 17,971 seeds/h, all path checks pass |
| `pumpkin-carving-station-shears` (72,000 game ticks) | 4,500 carved/h, 18,000 seeds/h, 18.5 shears/h (no spare despawned) |
| `pumpkin-carving-station-strays`: 30 strays before the start, 240/h during 12,000 game ticks | 0 in the seed boxes; the 30 early strays and 2 later ones in the catchers, 36 kept by the hopper under the guard; 4,503 carved/h and 17,987 seeds/h |
| `pumpkin-carving-station-spares-north` and `-south`: the player at z = 0.3 or 0.7, a stop of 6,500 game ticks (the spare despawns and the chute drops a new one), then shears that break every 38 carvings (608 game ticks) | 4,503 carved/h; 117.8 shears/h, as computed for 38 carvings per pair |
| `pumpkin-carving-station-hand-pickup`: a player with two free slots takes the spare and the next one from the web, fills the slots, presses the button | 4,507 carved/h after the button |
| `pumpkin-carving-station-deepslate` | 4,507 carved/h |
| mc-tick `settle-chute-idle` (the chute alone, 30,000 game ticks) | one pair per item lifetime, exactly one on the plate |

**Test setup notes:**
- A `/kill` of items next to the station is an `entity_die` vibration (frequency 15). Sculk sensor B hears it while it is "deaf", so it fires the piston and the pumpkin feeder. The runner moves items away before it kills them. Mob deaths within 8 blocks of the station do the same on a real server.
- A fake player stands where it is put. The scenarios now place it at the edges that the blocks let a real player reach (`standLimits`).

## Despawn race: a chute that recovers by itself (2026-12-13)

**Question:** The user's station stopped "after a delay": the player had no shears, the dropper was full, the user never had a free slot and never held more than one pair. Does a despawned spare explain it? And can the chute recover by itself from every state in which the plate stays empty, whatever caused it?

**Hypothesis (the user's):**
1. The spare lies on the plate for more than 6,000 game ticks and despawns. In normal operation it lies 238 × 16 = 3,808 game ticks, so a pause of a few minutes is enough.
2. The plate releases, and the dropper drops a new pair into the web.
3. The shears in hand break while that pair sinks. The main hand is free, so the player takes the pair out of the web.
4. The plate never presses. The torch stays lit and the dropper stays triggered, so it never gets a new rising edge. At the next break the player has no shears.

The same end state follows from any other cause that leaves the plate empty: a pair taken by hand, a release edge that the dropper misses, a pair that lands beside the plate. So the fix must not depend on the cause.

**Method:**
- `scripts/carving-station-run.mjs race` on Fabric. The age of the spare on the plate is set so that it despawns 400 game ticks later, while the station carves. K game ticks after the plate releases, the shears in hand are replaced by a pair with damage 237, which breaks at the next carving. Then the pair the player took lasts 238 carvings; the runner waits 4,408 game ticks and 1,200 more.
- The 2026-12-12 chute was built from commit c3de62b, the 2026-12-13 chute from this branch before the change.
- `landing` mode: one drop at a time, 80 drops per variant. The pair counts as landed when the plate is pressed.

**Results: the race (Fabric):**

| Chute | Time from release to the next pair on the plate | K (game ticks) | Pair in hand | After it wore out |
|---|---|---|---|---|
| 2026-12-12 (dropper above the web) | 514 | 20, 150 | taken from the web after 33 and 154 game ticks | 0 carved in 1,200 game ticks; 9 shears in the dropper; torch lit, dropper triggered, plate empty |
| 2026-12-13 (dropper beside the web) | 359 | 20, 60, 150, 300 | taken from the web after 154–314 game ticks (out of reach for the first 150) | the same, in every round |
| new (torch clock, no web) | 19 | 0, 6 | taken before it landed, 15 game ticks after the release | the next pair came by itself: 75 carved in 1,200 game ticks (full rate), a pair on the plate |
| new | 19 | 12 | from the plate | the same |

The hypothesis holds: every forced break in the sink window left the old chutes stuck, with the dropper full. The user's server cannot be checked, so this is a cause that fits all observations, not a proof that it was theirs.

**Candidates:**

| Candidate | Blocks vs. 179 | Covers | What remains |
|---|---|---|---|
| Button on the plate's support (2026-12-13) | 0 | any stuck state, by hand | someone must notice and press it |
| Web one block higher, out of pickup reach | +3, one layer more on top | nothing: an empty-handed player still takes the pair as it falls through reach to the plate | the whole sink time is still a window |
| Detector for "carving stopped" on the sensor pulse, which blinks the plate's torch on both edges | about +7, beside the sensors | a pair taken in flight and a missed edge, once carving stops | no recovery after the stock ran out (nothing carves); each recovery costs a stop; a pause while a pair falls drops a second one |
| Slow hopper clock (two hoppers, two comparators, two sticky pistons, a redstone block) into the plate's support, web kept | about +10 | everything; a square wave with each half longer than the sink (about 500 game ticks) never drops a second pair | moving pistons, always running; no room for it beside the chute without locking the seed hoppers |
| Despawn clock: a cobblestone on a second plate | about +7 and a stock of cobblestone | everything, within 6,000 game ticks | it gives pulses, not a level: about 6 % of releases get a second pair; 12 cobblestone/h |
| **Torch clock on the plate's support, no web, closed drop cell (chosen)** | **+9 (188)** | **everything, within 36 game ticks** | **none found. A player with a free slot in the AFK cell collects a pair every 36 game ticks.** |

**Why the web had to go:** a re-fire is only safe if its period is longer than the time a pair needs to land. With the web that is 358–412 game ticks (10 drops), longer than any torch clock. Without the web:

| Drop cell | Landed on the plate | Game ticks from the torch's relight to the press |
|---|---|---|
| web (2026-12-13) | 10 of 10 | 358–412 |
| no web, open | 60 of 80; 20 lay on top of the walls west and east of the plate | 13–19 |
| no web, closed on the west, east and top | **80 of 80** | **14–17** |

The dropper throws the pair north at 0.2–0.3 blocks per game tick, 0.2 ± 0.1 upwards and up to 0.1 sideways. In the closed cell it hits the pumpkin dropper above the player's head (north), the new blocks (west, east, top), and falls straight onto the plate.

**Design (`SettleChute`):**
- The wall torch on the plate's support is lit while the plate is empty. A repeater west of it (delay 4), two dust and a repeater west of the support (delay 4) lead its signal back into the support: a torch clock with a period of 4 + 4 × 8 = 36 game ticks. Each relight fires the dropper.
- A pressed plate holds the support powered, so the clock stands still and the torch stays off.
- A pair lands 14–17 game ticks after the drop, before the next relight at 36. So a second pair never follows one that lands.
- Recovery: a pair taken before it landed, a missed edge, a despawn, a stuck start: the next pair drops within 36 game ticks. The chute also drops the first pair after it is filled; the button is gone.
- The plate stays raised (the player's body cannot press it), and the block north of the AFK cell stays.
- 13 blocks changed: −2 (web, button), +11 (2 repeaters, 2 dust, 4 supports, 3 blocks closing the drop cell). 188 blocks, the same 10 × 10 × 6 box.

**Scenarios (Fabric):**

| Scenario | 2026-12-13 chute | New chute |
|---|---|---|
| `pumpkin-carving-station-stuck-start`: built as is (the torch fired the empty dropper while it was built), nobody throws the first pair, the hand's shears break after 8 carvings | 0 carved/h | 4,507 carved/h, 17,971 seeds/h |
| `pumpkin-carving-station-hand-pickup`: a player with two free slots takes the spare and the next ones, then fills the slots; nobody presses a button | 0 carved/h | 4,507 carved/h |
| `pumpkin-carving-station-break-storm`: every pair breaks after 2 carvings, so pairs are taken before they land again and again | 0 carved/h | 1,526 carved/h for 778 shears/h: 1.96 carvings per pair, no pair wasted |
| `pumpkin-carving-station` and `-deepslate` (2 × 6,000 game ticks) | 4,507 carved/h | 4,507 carved/h, 17,971 seeds/h, each item in its own path |
| `pumpkin-carving-station-shears` (72,000 game ticks) | 4,500 carved/h, 18.5 shears/h | 4,500 carved/h, 18,000 seeds/h, 18.5 shears/h |
| `pumpkin-carving-station-strays` | – | 4,732 carved/h counted (strays included), 17,987 seeds/h, no stray in a seed box |
| `pumpkin-carving-station-spares-north` (stop of 6,500 game ticks) and `-south` (stop of 13,000, more than 10 minutes: the spare despawns twice), then breaks every 38 carvings | – | 4,503 carved/h, 117.8 shears/h each, as computed for 38 carvings per pair |
| mc-tick `settle-chute-idle` (the chute alone, 30,000 game ticks, no first pair by hand) | – | 5 pairs, one per item lifetime; one on the plate |

The break-storm bounds come from the first run: 80 % of its rate, and no more than 0.55 shears per carving at that rate.

**Wrong turns:**
- The first landing runner fired the dropper with a redstone block beside the plate's support. A redstone block does not power a solid block, so nothing fired; the misses it counted were pairs that the plate's release had dropped before. The runner now takes the torch away while it clears the area and puts it back to fire once.
- `stuck-start` first set the dropper to `triggered=true` by command. The command failed: the dropper was triggered already, because the torch fired it empty while the station was built. That is the state every new build starts in.
- The break storm first passed on the old chute: the scenario threw a new pair onto the plate, which lasted 3,808 game ticks. Scenario drops now take item components (`minecraft:shears[damage=236]`).

**Limits:**
- A player with a free inventory slot in the AFK cell collects a pair every 36 game ticks until the slot is full. The station's note says to keep every slot full.
- When the shears run out, the clock fires the empty dropper every 36 game ticks. It makes a click, which the sensors (tuned to shearing) do not hear.

## Glass under the player and a pause lever (2026-12-13)

The user rebuilt the station from the despawn-race schematic (188 blocks) and found two problems.

**1. The box supply chest did not open.** The layout search had put the seed loader's supply chest (empty shulker boxes, filled by hand) at (0,-2,0), right under the block the AFK player stands on, `M.accent` (stone). A chest does not open when the block above it conducts redstone: `ChestBlock.isChestBlockedAt` → `isBlockedChestByBlock` asks `isRedstoneConductor` of the block above (26.3 game code, read with `javap`); `EnderChestBlock` does the same, and a double chest needs both halves free.
- **Fix:** `AfkClicker` always puts `M.window` (glass) under the player. The window class conducts nothing in any palette (checked against the game tables in `palettes.test`), so the chest opens in the deepslate variant too. No option: the drop hoppers always run under the player, and containers often sit there.
- **Check:** `blocked-lid` (error) reports every chest, trapped chest and ender chest under a conductor, and every shulker box with an operator viewpoint or a note at it whose lid faces a block with a collision box (`ShulkerBoxBlock.canOpen`). A chest nobody opens accepts the code. `palettes.test` runs it over every example, plain and in deepslate with decoration.
- **Other hits:** none in a chest that people open. The kelp factory v2 and the kelp smoker station use waterlogged chests as water sources and item stops in their inlets (42 hits in the 6-module factory); they now accept the code, and the add-module slice carries the acceptances along.

**2. A pause for the spare shears.** While the player stands by without carving, the spare on the plate despawns every 6,000 game ticks and the torch clock drops the next: 12 shears an hour (about 2,400 $/h at 204 each).
- **Candidates:** a lever on the dropper keeps it powered, so the clock's edges no longer fire it. But switching it on is a rising edge when the clock is in its off half: one more pair drops. It also locks the feeding hopper.
- **Chosen:** a lever on the east face of the plate's support S0, at (1,0,1) (player's feet at (0,0,0), looking east). It powers S0 exactly as a pressed plate does: the torch goes out and the clock stands still. Switching on is a falling edge at the dropper, so it drops nothing. Switched off, S0 is free: on an empty plate the torch relights and a pair drops at once; a pair on the plate keeps S0 powered.
- **Neighbours:** the lever powers only S0. Its other neighbours are air, the player's front cell (1,0,0) and the plate's east wall (1,1,1), a plain block it does not power. S0's neighbours are the plate, the torch (meant), the clock's last repeater (which points into S0 and does not read it) and air. The chute's dropper, its hopper, the pumpkin feeder's dropper and the closed drop cell are not next to the lever or S0. No quasi-connectivity: no dropper or piston has S0 or the lever beside the cell above it.
- **Reach:** the operator flips it from the AFK cell, aiming at the lever's north part past S0 (the fake player does so in the runner). From the east, a ray to the lever hits the plate's east wall.
- 189 blocks (+1), the same 10 × 10 × 6 box. The lever is saved off.

**Results (Fabric, `scripts/carving-station-run.mjs pause` unless named):**

| Test | Result |
|---|---|
| (a) Pause on while a pair lies on the plate, pair taken away: 12,000 game ticks with an empty plate | 0 shears left the stock, 0 loose items; torch off, dropper idle, the chute's hopper not locked |
| (a) Carving during the pause, 800 game ticks | 50 carved, the offhand stayed at 33 pumpkins: the feeder dropped one per carving |
| (b) Pause off, plate empty | the pair pressed the plate 17 game ticks later; 1 pair in the 3,000 game ticks after |
| (b) Pause on and off with a pair on the plate | 0 pairs dropped in 1,800 game ticks |
| `settle-chute-paused` (chute alone, mc-tick and Fabric): first item on the plate, pause on, it despawns | stock 26 for 12,000 game ticks, nothing on the ground at the end |
| `settle-chute-resume` (mc-tick and Fabric): paused until the item despawned, then off | exactly one more item, on the plate |
| `pumpkin-carving-station` and `-deepslate` (2 × 6,000) | 4,507 carved/h, 17,971 seeds/h, each item in its own path |
| `-stuck-start`, `-hand-pickup` | 4,507 carved/h each |
| `-break-storm` | 1,526 carved/h for 778 shears/h, as before |
| `settle-chute-idle` (Fabric) | 5 pairs in 30,000 game ticks, as before |
| `-shears` (72,000 game ticks) | 4,500 carved/h, 18,000 seeds/h, 18.5 shears/h |
| `race` runner, lever off (K = 20, 120, 220; 9999) | next pair 18 game ticks after the despawn release; after each forced break 75 carved in 1,200 game ticks (full rate), a pair on the plate |

**Wrong turns:**
- The first pause run took the spare away and then switched the lever on. Taking it away released the plate, which dropped the next pair at once; that pair landed during the pause and looked like a pause that leaked. Now the lever goes on while the pair lies there.
- The first `settle-chute-paused` scenario switched the lever from the east (the default cell for `use`): the ray hit the wall above the lever, nothing switched, and the run looked like the idle chute. The scenarios now switch it from the cell north of it.

## The hub: one control area (2026-12-14)

Design and candidates: [pumpkin-carving-hub.md](../designs/pumpkin-carving-hub.md). The machine is this station's;
the pumpkins come from a carousel stock filled by dropping, the boxes from one drop hopper, the full boxes go up a
lift into the control area.

**Hypotheses:** (1) A carousel takes 15 stacks per tap per round, as in the kelp station, so 24 taps take a 5-hour
delivery (352 stacks) at once. (2) A hopper with two outlets (its push, and a hopper under it that pulls) splits
empty boxes half and half.

**Results (Horizon unless marked):**

| Test | Result |
|---|---|
| Lap probe: taps blocked with cobblestone, one stack dropped | one lap in about 128 game ticks; 3–4 game ticks per lane cell |
| 14 taps, 210 stacks as one clump | 172 in (12.3 per tap); the taps passed on 1.73 items per game tick (14 × 1/8) for the whole round |
| 14 taps, 210 stacks in loads of 36 every 100 game ticks | 210 in |
| 24 taps, 352 and 360 as one clump into an empty stock | all in |
| 24 taps, 2 × 352 five minutes apart | 352 + 286 |
| 30 taps, 2 × 352; 2 × 420 | 704 of 704 (also Fabric); 420 + 363 |
| 110 empty boxes dropped one by one onto the box hopper | 73 seed side, 37 carved side (also Fabric) |
| Fabric, the whole hub for 72,000 game ticks | 4,500.5 carved/h, 17,998 seeds/h, 12.5 full boxes/h in the control area |

**What the numbers say:**
- (1) holds only for an empty stock. A tap that passes items on looks for new ones once per 8 game ticks, and the
  clump crosses its cell in 3 or 4, so it takes a stack on about 3 of 8 laps. Into an empty stock the hoppers under
  the lower taps pull too (the line to the feeder still has room), and 24 taps took 352. With pumpkins in the stock
  the line is full and each tap passes on only what it pushes into its chest: 12 stacks per round. The default stock
  has 30 taps for that reason.
- (2) does not hold: the hopper under the drop hopper pulls each box out before the drop hopper may push again, so
  the seed side fills first and the carved side gets the rest. That is what the operator needs (seeds use four boxes
  for each carved one), and returning every empty box refills both.

**Wrong turns:**
- **A wall cut the seed loader's dust stair.** The trough's wall on the control area's side stood above the lower dust
  of a stair in the seed loader's circuit. A dust steps up only when the block above it does not conduct
  (`RedstoneWireBlock.getConnectingSide`), so the loader filled its box and never broke it; the seed path backed up
  after 3 boxes and seeds piled up on the guard. The wall is glass now, and the new static check `dust-cut` reports
  such a stair (it reports the old wall).
- **The pause lever, clicked from the wrong side.** The fake player clicked the lever from the cell east of it and it
  did not switch; from the AFK cell's east neighbour (where a player reaches it) it did. The scenario now switches it
  from there, after the first pair lies on the plate.
- **A player beside the box hopper took the boxes.** One hour run made 3 full boxes and stopped: both loaders ran out
  of empty boxes. The scenario dropped the 110 boxes while the fake player still had an empty inventory (it came from a
  run without a player); it stands next to the box hopper, picked most boxes up before the hopper took them (one per
  8 game ticks), and the next `hold-use` replaced its inventory. Dropped after the player holds a full inventory, two
  runs in a row after the same kind of run passed (12.5 full boxes/h). A real operator with free slots who stays
  beside the hopper does the same after the 2-second pickup delay: drop the boxes and step away.
- **The first lane design** was a 2-tier stock with 14 taps: 172 of 210 stacks as one clump. More taps, not a longer
  lap, raise a round.

## Whitelist instead of stray catchers (2026-12-14, work in progress)

**Question:** Can each loader input take only its own item at full hopper speed (9,000/h per seed lane), with everything else going to a junk chest, without the station growing?

**Why a lock is needed:** a hopper that holds the item in one slot and full stacks of a filler in the others fits only that item. But anything that drains it (its own push, a hopper below) empties the item slot when the flow stops, and an empty slot fits anything. So the hopper under the filter must be locked until the filter holds one item more than its reserve.

**Why no torch:** the classic sorter inverts with a torch. At 9,000/h the torch goes out once every 8 game ticks, 8 times in 56 game ticks, and `RedstoneTorchBlock` burns a torch out after 8 switches within 60 game ticks: the hopper below then stays unlocked for 160 game ticks and can empty the reserve if the flow stops meanwhile.

**Candidates:**

| Option | Blocks per lane | At 9,000/h | Foreign item: 64-stack / 16-stack / unstackable | Flow stops and restarts |
|---|---|---|---|---|
| StrayCatcher (before) | 1 | catches its one item | only the kinds it is primed with / none / none | fine |
| Loader input hopper primed with 4 shulker boxes (the box rejects them) | 0 | full speed | passes once the item slot ran dry | a foreign item after a stop goes into the box |
| Textbook sorter (comparator, 2 dust, torch) | about 8 | torch burns out (game code, not built) | to junk | the reserve can be emptied during a burnout |
| stdlib ItemFilter (reference dropper, subtract, repeater, 6 dust, torch) | about 22 | **0 of 1,024 seeds missed, reserve 18 kept** (Fabric, `classic-filter-1`; 2 in series: the same) | to junk | fine in the test; the torch stays off only because its loop delay is exactly 8 game ticks |
| **WhitelistFilter (new): filter hopper 63 + 4 full filler stacks, comparator, 2 dust, subtract comparator against a reference dropper (14), no torch** | **9 + the filter hopper** | **0 of 1,024 seeds missed, 8,915 items/h** | **all 401 foreign items to junk** | **6 stops, each restarted with a foreign item first: 0 foreign in the output, 384 of 384 seeds** |

**Measured (Fabric, `whitelist-full-speed`, `whitelist-restart`):** 16 stacks of seeds with carved pumpkins, pumpkins, eggs (16), shears, cobblestone (the filler) and dirt in between, fed at full hopper speed: every seed in the output, none in the junk chest; every foreign item in the junk chest. The filter hopper takes each item in the game tick it arrives, before the path hopper passes it on.

**Fitting it into the station (not finished):** the filter needs three levels (filter hopper, locked hopper, the lock's supports below it). Under the AFK player the seed lanes are only 2–3 hoppers long, and the carved loader's dust at x = 2, y = −4 is in the way of every lock for the lower seed lane. Searched exhaustively (filter orientations, AfkClicker exits facing sideways or left out, both loaders' positions and orientations, crosstalk rules):
- Seed lanes: 164 arrangements fit with the seed loader where it is, if the carved loader moves.
- No arrangement of the carved loader fits into 10 × 10 × 6 with them. One layer more (10 × 11 × 6 = 660 cells) fits with the carved filter as the hopper under P itself (foreign items stay in P and despawn); a carved filter with its own junk path needs 11 × 11 × 6. The hopper router did not yet accept the routes of the 660-cell candidates.

**Next:** lay the 660-cell arrangement by hand (or a loader whose supply and collecting chests stand beside it), then the station scenarios on Fabric.

## Spare shears on the hoppers (2026-12-14)

**Question:** Can the chute's dropper throw a pair out of its cell onto the drop hoppers (the user saw a pair lying on them)?

**Method:** Monte Carlo of the dropper throw with the 26.3 item physics (spawn 0.7 in front of the dropper, kick 0.2–0.3 plus ±0.1 forward, 0.2 ± 0.1 up, ±0.1 sideways; gravity 0.04, drag 0.98, ground friction 0.6 × 0.98; full-block collisions).

| Drop cell | On the plate | Elsewhere |
|---|---|---|
| Current (closed west, east and top, no web) | 100,000 of 100,000 | none |
| Open, no web (the 2026-12-13 landing test without web and seals: measured 60 of 80 on the plate) | 63 % | 30 % on the walls beside the cell, the rest over the top and down, **2 in 20,000 onto the hopper in front of the player (1,−1,0)** |
| Top block missing | 96 % | **9 in 20,000 onto the hopper (1,−1,0)**, others over the roof |
| West or east seal missing | 86 % | on that side's wall |
| Web versions (2026-12-12 and the morning of 2026-12-13) | all: the first tick moves the pair at most 0.1 sideways, then the web holds it | none |

**Conclusion:** only a drop cell without web and without its three sealing blocks, or with the top block missing, throws a pair onto the hoppers in front of the player: for example while the station was changed from the web chute to the clock chute and the web was gone before the three blocks were placed. The current schematic cannot do it (no fix needed); check that (−1,2,1), (1,2,1) and (0,3,1) are in place. A pair that lies on (1,−1,0) instead of going in means that lane was backed up, which fits a seed loader stopped by a stray in a box. Not yet confirmed on Fabric.

## Open

- **Real client:** It must hold right-click with the window focused. Network jitter cannot deadlock version 2 (see the test with clicks every game tick).
- **Server rules:** Whether DonutSMP allows AFK right-clicking.
- **Sneaking:** The player must not sneak. A sneaking player who holds an item skips the block's own use, and carving is the pumpkin's use. Tested on 2026-12-12: 0 carvings in 1,200 game ticks while sneaking, 73 after standing up. Without sneaking, other players see the name tag through walls within 64 blocks. Building at the bottom of the world keeps it out of their range.
- **Storage:** 350 stacks per hour leave the station. The towers hold about 50 minutes of seeds and 90 minutes of carved pumpkins. Selling that much is untested on DonutSMP.
- **Pickup reach:** Settled on 2026-12-13: blocks north and south of the AFK cell hold the player where the spare is in reach (see above). A pair taken before it lands no longer stops the chute (despawn race).
- **Hopper timing on DonutSMP:** whether its hoppers take items from above in every game tick, as vanilla does, is not known. The walls beside P and the catchers make a late hopper harmless.
