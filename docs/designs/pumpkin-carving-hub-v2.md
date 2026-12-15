# Design brief: pumpkin carving hub v2 (2026-12-14)

Follows [pumpkin-carving-hub.md](pumpkin-carving-hub.md). See the [experiment log](../experiments/carving-hub-v2.md)
for the built version. The original targets and alternatives follow the review.

## Review of the built hub

| Requirement | Result |
|---|---|
| R1 | Three Fabric runs from (−2,0,0). All three chests opened. Throws and the pause lever worked. One lamp shows the output limit. |
| R2 | The starter chest feeds both seed filters. No internal container needs calibration. |
| R3 | Five frames. Three steps link to eleven block notes in the viewer. Aim beside the frame to open the output chest. |
| R4 | 519 blocks in 11 × 14 × 11 cells. The new ring saves 550 cells over the previous ring. |
| R5 | The feeder stops at box 51. The lift retained a box behind a full chest. The idle and pause tests detected no delivery. |
| R6 | In four shifts the player carved 63,000 pumpkins. The chest received 145 full seed boxes and 36 full carved pumpkin boxes. |
| R7 | Both stations and both hubs use `CarvingCore`. The seed loader [resumes after a reload or restart](../experiments/carving-hub-v2.md#recovery-after-a-reload). |

### Operate

The numbers match the buttons in the HTML viewer. Keep all six cakes whole and all five gates open.
Build the water column with source blocks. Leave the lever on until you are ready.
Before you cover the sensors, [waterlog both of them](../experiments/carving-hub-v2.md#quiet-sensors).
The two sensor buttons share note 6.

1. **Stock (1–5).** Enter between the sea lanterns. Stand on copper. On first start, put ten stacks of seeds in the chest beside the white carpet.
   Allow 2½ minutes for the filters to fill while you load the hub.
   Throw 256 stacks of pumpkins west for one shift.
   For a full store, throw 352 stacks twice. Finish with 256 stacks. Allow seven minutes between rounds.
   Throw 110 empty shulker boxes down the north slot. Put 54 new shears in the upper chest.
   Wait ten seconds and add 14 more.
2. **Carve (7–9).** Stay on copper for inventory setup.
   Select shears. Hold 32 pumpkins in the offhand. Keep a partial stack of each product and fill all other slots.
   Switch the lever off. Walk two blocks east to the glass. Aim east below the piston and hold use without sneaking.
3. **Collect (10–11).** After 3½ hours, release use and switch the lever on to pause spare shears.
   Empty the upper north chest. Return the empty boxes through the slot below.
   Fill the shears chest twice at an interval of ten seconds.
   For four shifts from a full store, add 32 stacks of pumpkins at each of the three breaks.
   If the lamp came on, put 32 pumpkins back in the offhand before restarting.

The 960 stacks supply 13.65 hours of carving. The [14-hour test](../experiments/carving-hub-v2.md#four-shifts) includes three refills.
The 3½-hour shift leaves a margin for shears and output space.
Keep unrelated items out of the carving gap. The product hopper learns its item from the first pumpkins.

### Space trade-off

The bottom of the box clock sits at y = −8. The open water lift ends at y = 5.
Double chests carry stock across the sensor wiring. The mirrored box lift leaves space for the west intake.
The previous ring needed only five minutes between rounds. The lower ring needs seven minutes for the same stock.

### Upgrade the seed loader

The 518-block hub and the 210-block filtered station share the [same corner](../experiments/carving-hub-v2.md#a-full-box-through-the-corner).
Use the carving position as `(0,0,0)`. Stop the machine first.
Put a hopper at `(1,-7,-1)` facing west into the center hopper.
Replace the solid blocks at `(1,-6,-1)` and `(0,-6,-2)` with bottom slabs.
Keep the space directly below the working box empty.

## Original design survey

The following sections record the alternatives and estimates before construction.

## Why v1 fails the bar

1. Five places to act (pumpkin and box drop west, full boxes east, shears chest overhead, pause lever at the AFK
   feet, the ejector clock lever 7 blocks down) and hand-primed parts all through the build (reference droppers,
   catcher hoppers, sculk barrels).
2. 13 item frames, 6 of them at setup-only parts; three frames for shears.
3. 9 notes, one a 5-paragraph build guide.
4. Long and flat (12 × 19 × 23), not cubic.
5. A full box despawns when the output chests are full; the box ejector clock runs all the time; empty boxes on the
   floor hopper are in pickup reach.

## Requirements

| # | Requirement | Check |
|---|---|---|
| R1 | One control spot, at most 2 steps from the AFK cell. From there: drop pumpkins (352 stacks at once or ≤ 3 quick rounds), drop empty boxes, put in shears, take out full boxes, pause lever, 2–3 status lamps if reliable. Nothing anywhere else, also not at start-up. | scenario: every operator action from one cell |
| R2 | No hand-primed part. Every fixed signal comes from block states that a Litematica paste in survival gives. | static check: no `.containing()` outside the stock, no `referenceSetup` note |
| R3 | ≤ 5 item frames, all at the control spot; ≤ 3 short notes. | static count |
| R4 | Cubic and compact: target box ≤ 11 × 14 × 11 (1,694), ≤ 520 blocks (estimate). | `redstack compare` |
| R5 | No loss when the output is full (back up, then pause the station); no clock that runs while idle; nothing the operator can pick up by accident. | Horizon scenarios |
| R6 | Keep 4,500 carved/h, 18,000 seeds/h, each item in its own path, the self-recovering shears chute with pause. | Fabric hour run |
| R7 | The station core moves to stdlib; the compact station and the hub use the same code. | no duplicated block list |

## Replacements for the hand-primed parts

Game code read with `javap -c` from `server-26.3.jar` on 2026-12-14 (marked "verified"); the rest is unverified.

| Part today | Needs | Replacement | Evidence | Survives a survival paste? |
|---|---|---|---|---|
| Shulker loaders' reference droppers (cobblestone for signal 14 into the subtract comparator's side) | a fixed 14 | **A full cake read by the comparator.** `CakeBlock#getAnalogOutputSignal` returns `getOutputSignal(bites)` = (7 − bites) × 2, so bites = 0 gives 14. | verified | yes: a placed cake has bites = 0. Risk: someone eats it. Hide it behind the loader, out of reach. |
| (alternative) | a fixed 14 | Redstone block, then two dusts: the second dust is 14, into the comparator's side. | dust decay is common knowledge, not read here | yes, but dust can connect to other dust nearby: needs room |
| Sculk sensors' barrels (10 stacks for signal 6 = shearing) | a fixed 6 at the sensor's back block X, which the deafen input overrides with 14/15 | **A dust line from a redstone block, 10 dusts long (15 → 6), pointing into X.** | unverified: whether `CalibratedSculkSensorBlock` reads dust's power into X (dust powers a block it points into; the sensor reads `getSignal` at X). First test on mc-tick. | yes (dust power is recomputed on placement) |
| (alternative) | 6 | Composter at level 6: `ComposterBlock#getAnalogOutputSignal` returns `LEVEL`. | verified | no: a placed composter has level 0; filling it is priming |
| (alternative) | 6 | Cake with 4 bites ((7 − 4) × 2 = 6). | verified | no: someone must eat 4 slices |
| (alternative) | 6 | Item frame with any item, rotation 5: `ItemFrame#getAnalogOutput` = rotation % 8 + 1 (0 if empty). | verified | no: Litematica does not place entities in survival; and it costs a frame |
| (alternative) | 6 | Comparator in subtract mode: full cake (14) minus 8 at the side. | verified for the cake | needs a fixed 8: the same problem again |
| Stray catchers (hoppers with primed slots) | take a carved pumpkin out of a seed lane | the whitelist `ItemFilter` stdlib component another agent builds. Each seed lane gets one straight hopper run of ≥ 3 cells under the station, with a free cell beside it for the filter and a path from the filter into the carved loader's line. | design only | depends on `ItemFilter`: it must start without priming (a filter that needs primed slots fails R2) |
| Box ejector lever (switched once at build) | start the clock | gone: the full boxes move by a dropper elevator that runs only while a box waits (below) | – | yes |

If the dust line into X does not work, the fallback for R2 is a comparator that reads the sensor-tuning dust through
a block (a comparator passes 6 on unchanged); if that also fails, the barrel stays and is the only primed part,
listed as an open question to the user.

## Control spot candidates

The AFK cell is at the origin, the player looks east. The control spot C is west of the AFK cell, one step back.

| Candidate | Layout | Pickup safety | Verdict |
|---|---|---|---|
| A: floor holes (v1) | drop holes in the floor, box hopper in the floor | boxes on the floor hopper are in reach | rejected |
| **B: throw slots in the walls around C** | C is a 1 × 2 × 1 niche. West wall: a 2 × 1 pumpkin slot at eye level into a shaft to the carousel trough. South wall: a 1 × 1 box slot into a shaft to the box splitter's hopper 2 blocks under the floor. North wall: the full-box double chest at eye level (GUI). East: the AFK cell. Overhead: the shears chute's chest, opened from C (GUI). Lever and lamps on the wall beside the pumpkin slot. | items fall ≥ 2 blocks below the floor: out of the pickup box (player box + 1 horizontal, + 0.5 vertical) | **chosen** |
| C: everything by GUI (chests) | boxes into a chest, pumpkins into chests | nothing on the ground | 352 stacks by shift-click is ~10 inventory loads: fails R1 |

Frames (4): pumpkin slot, box slot, full-box chest, shears chest. Lever unlabelled, lamps labelled by the frame next
to them. Notes (3): build (one line), inventory and stance (one line), refill (one line).

Status lamps (3, all edge-free comparator reads):
- **Output full**: comparator on the full-box chest ≥ 14. The same signal locks the pumpkin feeder's dropper, so the
  station stops carving (the player keeps clicking, no pumpkin lands) before anything backs up into the seed path.
- **Boxes low**: comparator on the seed loader's box supply = 0.
- **Pumpkins low**: the vertical stock drains into one buffer chest that empties last; its comparator < 1 → about
  45 minutes left (estimate). v1 could not do this because the order its line's hoppers emptied was unknown.

## Vertical carousel candidates (30 taps, R1)

| Candidate | Shape | Taps | Box (estimate) | Blocks (estimate) | Lap |
|---|---|---:|---|---:|---|
| v1 (2 lanes of 18 stacked) | flat | 30 | 12 × 19 × 23 for the hub | 684 | ~128 game ticks, measured |
| V1: 4 lanes of 8 stacked, one gate between lanes | folded | 30 | 10 × 14 × 10 | ~330 | ~130 game ticks |
| **V2: helix around the lift**: the bubble lift is the centre column; one-wide streams run round it on 4 sides, 1 block down per side; taps under the streams push outward into barrels | spiral | 30 (4 turns of 8) | 9 × 14 × 9 | ~300 | ~140 game ticks |
| V3: drop pit over a hopper field | none | 22 | 6 × 6 × 6 | ~90 | rejected in v1: a clump lands on one hopper |

Chosen: **V2 if the corner turns keep the clump moving** (a stream turning at a corner can stall items: test first on
Horizon), else V1. Barrels instead of chests: any facing, no double-chest rules, a comparator on the last one gives
"pumpkins low". Stock: 30 barrels + 30 taps = 960 stacks, about 13.6 hours (two deliveries); v1 held 33 hours, more
than anyone fills.

## Full boxes without despawning (R5)

Replace stream + bubble lift with a **dropper elevator**: the loaders' full boxes go by hopper into a collector, a
column of droppers facing up carries them to the full-box chest at C. A comparator on the collector gates a clock
that runs only while a box waits. A dropper facing a full container keeps its item (unverified: read
`DropperBlock#dispenseFrom` before building), so a full chest backs the boxes up into the column and the collector,
and the "output full" lamp pauses the feeder before the loaders' supply of full boxes overflows. About 10 droppers
and 8 blocks of clock (estimate).

## Size and blocks

| | compact station | hub v1 | hub v2 target |
|---|---:|---:|---:|
| Blocks | 189 | 684–720 | ≤ 520 (estimate) |
| Box | 10 × 10 × 6 = 600 | 12 × 19 × 23 = 5,244 | ≤ 11 × 14 × 11 = 1,694 |
| Places to act | 7 | 5 | 1 |
| Item frames / notes | 3 / 7 | 13 / 9 | ≤ 4 / 3 |
| Hand-primed parts | 6 | 6 | 0 (1 if the dust tuning fails) |
| Pumpkin stock | 3.8 h | 33 h | ~13.6 h |

## Stdlib plan (R7)

Move into `@redstack/stdlib` as `CarvingCore` (parameters: storage `shulkers` | `chests`, tuning `dust` | `barrel`,
reference `cake` | `dropper`): `AfkClicker` + `SculkPair` + pumpkin `PulseFeeder` + `SettleChute` + the two shulker
loaders and their routed lanes with filter cells. Exposed ports: `pumpkins` (feeder hopper), `shears` (chute chest),
`emptyBoxes` (seed and carved supply), `fullBoxes` (collector), `pause`, `outputFull` (signal in, locks the feeder).
`pumpkin-carving-station.ts` keeps its hand-filled stock around `CarvingCore`; `pumpkin-carving-hub-v2.ts` adds
`HelixStock`, `ControlSpot`, `DropperElevator`. `SculkListener` and `ShulkerLoader` get the `tuning` / `reference`
parameter (default unchanged until Fabric passes).

## Test plan

Horizon (player-free, seconds):
1. `sculk-dust-tuning`: one `SculkListener` with dust tuning hears a shear and not a block placement (mc-tick first).
2. `shulker-loader-cake`: loader with a cake reference breaks the box at 15, not at 14.
3. `helix-corner`: one stack, taps blocked: lap time and no stall at the corners.
4. `hub2-intake-352`, `-704-rounds` (stock present): 352 of 352 per round.
5. `hub2-boxes`: 110 boxes thrown through the slot: none on the ground, split as in v1.
6. `hub2-output-full`: full-box chest pre-filled: boxes back up in the elevator, nothing despawns, lamp on, feeder locked.
7. `hub2-idle`: no block updates per tick from clocks while nothing moves (no running clock).

Fabric (needs the player):
8. `hub2-hour`: 72,000 game ticks: 4,500 carved/h, 18,000 seeds/h, no ground items but the spare.
9. `hub2-paused`, the chute stress cases (`stuckStart`, `storm`), and an operator scenario that does every R1 action
   from C only.

## Open questions

- Dust into the sculk sensor's back block: unverified; it decides whether R2 holds fully.
- `ItemFilter` must work without primed slots; its size decides the lane layout under the station.
- Helix corner turns: stall risk; fallback V1.
- Dropper into a full container keeps the item: read the game code before building.
- Does a real "drop all" land in a 2 × 1 wall slot? Throws go forward ~1–2 blocks from eye height; the slot may need
  to be 2 × 2 or a funnel. Test with a fake player's throw on Fabric.
- Is ~13.6 h of stock enough, or does the user want 24 h (more taps or more barrels per tap)?

## Build first (next session)

1. Horizon/mc-tick: `sculk-dust-tuning` and `shulker-loader-cake` (they decide R2).
2. Extract `CarvingCore` into stdlib with the compact station unchanged (its scenarios must still pass).
3. `helix-corner`, then the helix stock and the control spot.
