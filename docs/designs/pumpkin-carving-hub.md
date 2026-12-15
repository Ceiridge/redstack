# Design brief: pumpkin carving hub (2026-12-14)

Historical design. Use [the current hub](pumpkin-carving-hub-v2.md) for new builds.

This brief follows AGENTS.md §3 step 0 for the second version of the pumpkin carving station
([`examples/src/pumpkin-carving-hub.ts`](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/pumpkin-carving-hub.ts)). The machine stays the same
as in [`pumpkin-carving-station.ts`](../../examples/src/pumpkin-carving-station.ts) (4,500 carved/h, 18,000 seeds/h,
the self-recovering shears chute, the stray catchers, the shulker loaders). The hub changes how a person runs it.

## What the user asked for

The compact station is not production-ready: pumpkins go by hand into five double chests spread around, shears into
chests, empty boxes into two supply chests, full boxes come out of two chests 6 blocks below the floor, nothing is
labelled. Wanted: one control area next to the AFK spot; a whole pumpkin delivery dropped at one spot, at once or in
a few quick rounds, that distributes itself without loss; shears and boxes refilled from there; full boxes collected
there; a pause lever; labels; ideally status lamps.

**On DonutSMP:** pumpkins are bought by order and arrive as loose stacks in a server inventory that can be dropped all
at once. A 5-hour delivery is 22,500 pumpkins = 352 stacks; 24 hours are 1,688 stacks.

## What decides (26.3 game code, earlier measurements)

| Fact | Source | Consequence |
|---|---|---|
| A dropped stack despawns after 6,000 game ticks (5 min) | `ItemEntity` | Every stack must be in a container within 5 minutes. |
| A hopper picks up one item entity per pickup, the whole stack into a free slot, and then waits 8 game ticks; it passes one item per 8 game ticks on | `HopperBlockEntity.suckInItems`, kelp station brief | A pickup hopper absorbs at most 5 + 6,000 / 8 / 64 = **16.7 stacks per 5 minutes**. 352 stacks need at least 22 pickup hoppers ("taps"). |
| A hopper that passes items on looks for new ones only once per 8 game ticks (pickup and push share one cooldown) | `HopperBlockEntity.tryMoveItems` | A clump that crosses its cell in 3 game ticks is caught about 3 times in 8. |
| Stacks spawned in one point move as one clump | kelp station intake (Horizon and Fabric) | The worst case: all taps see the stacks at the same moment, once per lap. |
| The feeder needs its stock at y ≥ 3 (chest over a hopper over the feeder's hopper at y = 2) | station geometry | Everything dropped at the AFK floor must go up: a lift. |
| The full boxes leave the loaders 6 blocks below the AFK floor | station geometry | They must come up to the control area: a lift. |
| Shears and shulker boxes do not stack | items | Merge-based item sorters (a filter hopper with primed slots) cannot pick them out of a mixed stream. |

## Known designs, by axis

| Axis | Options | Source |
|---|---|---|
| Bulk intake from the ground | hopper field under a drop pit; water stream over tap hoppers; carousel (stream + lift, the overflow rides again); hopper minecarts; bubble lift into a chest hall | kelp smoker station (`docs/designs/kelp-smoker-station.md`, `docs/experiments/kelp-station-intake.md`), community storage halls |
| Sorting a mixed drop | item sorter (filter hopper + comparator + lock) under a hopper line | community sorters: 9,000 items/h per line, stackable items only |
| Full boxes to the operator | box lift (stream + bubble lift into a chest) | kelp smoker station `packAndLift`: 6 of 6 boxes |
| Several consumers from one input | hopper splitter (a hopper that pushes and one under it that pulls) | carving station seed cell: two outlets of 9,000/h |

The design to beat: the kelp smoker station's carousel (compact-20: 30 stacks per smoker, 15 per tap, in one round),
and for the operator the compact station's 5 chests filled by hand (about 10 inventory loads per refill).

## Intake candidates

| Candidate | Blocks for 5 h | Stacks per round (one clump) | Rounds for 5 h | Robustness | Verdict |
|---|---:|---:|---:|---|---|
| A: hand-filled chests (compact station) | 0 | – (by hand) | ~10 inventory loads | nothing despawns; chests spread over the build | the baseline |
| B: hopper field under a drop pit (22 hoppers over chests) | ~70 | 16.7 if the clump lands on one hopper | 21 | depends on how the stacks fall | rejected |
| C: one stream over taps, ending on a catch hopper | ~70 | about 1 per tap + 16.7 at the end | many | the clump passes each tap once | rejected |
| **D: carousel: trough → bubble lift → two lanes over tap hoppers → back into the trough** | 350–500 (with 24–33 h of stock) | **14 taps: 172 (measured); 24 taps: 352; 30 taps: 363 with stock present (measured)** | **1** (30 taps) | the clump rides until a tap takes it; tested with one clump | **chosen** |
| E: a pile of hopper minecarts in the drop cell | 70 carts | 352 at once (5 stacks per cart per game tick) | 1 | 70 colliding carts tick every game tick (lag); servers limit carts; carts placed by hand; they unload at 9,000/h per hopper | rejected |
| F: bubble lift into one chest via its top hopper | ~40 | 16.7 | 21 | one hopper | rejected (needs taps: = D) |
| G: one drop spot for everything, item sorter after it | +12 per item | a burst cannot pass a sorter line (9,000/h) in 5 min | – | shears and boxes do not stack | rejected: separate drop spots |

## The chosen design

**Pumpkin stock** (`PumpkinStock`, west of the control area): two lanes stacked, one over the other, each a one-wide
water stream over a row of tap hoppers. Each tap pushes sideways into a chest column; the upper chests drain into
the lower ones, the lower ones into a hopper line that runs into the feeder's hopper. The dropped pumpkins ride a
trough under the floor into a bubble lift, up to the upper lane, down a gate into the lower lane, down a shaft into
the trough again: a lap of about 128 game ticks. `cells` sets the lane length:

| cells | taps | stock | blocks | box | one clump, empty stock | one clump, stock present |
|---:|---:|---:|---:|---|---:|---:|
| 8 | 14 | 15 h | 541 | 12 × 19 × 13 | 172 of 210 (Horizon) | – |
| 14 | 24 | 26 h | 626 | 12 × 19 × 19 | 352 of 352, 360 of 360, 380 of 420 (Horizon) | 286 of 352 (Horizon) |
| **18 (default)** | **30** | **33 h** | **684** | **12 × 19 × 23** | **420 of 420 (Horizon)** | **352 of 352 (Horizon, Fabric), 363 of 420 (Horizon)** |

"Stock present": the second of two rounds 5 minutes apart. Then the line to the feeder is full, the hoppers under
the lower taps no longer pull from them, and each tap passes on only what it pushes into its chest: 12 stacks per
round instead of 15. That is what a real refill meets, so the default has 30 taps: **a 5-hour delivery (352 stacks)
goes in at once**, also as one clump. Thrown inventory by inventory, the stacks form several clumps and the taps
take more (14 taps: 210 of 210 in loads of 36 against 172 of 210 as one clump).

**24 hours** (1,688 stacks): the default stock holds 33 hours, so the room is there. A delivery of 24 hours goes in 5
rounds of 352, 5 minutes apart (about 25 minutes). Taking 24 hours at once would need about 140 taps (1,688 / 12),
4.7 times the lanes: about 1,900 blocks.

**Empty shulker boxes** (`BoxSplitter`): one hopper in the floor at the AFK entrance. The hopper under it pulls the
boxes into the seed loader's double chest; when that side is full, the hopper passes them north into a line of
hoppers to the carved loader's box hopper. Seeds use four boxes for each carved one. Measured: 110 boxes → 73 on the
seed side (7 hours), 37 on the carved side (14 hours), nothing on the ground (Horizon and Fabric). Dropping back every
empty box that /sell returns refills both sides. First fill: about 100 boxes.

**Full boxes** (`BoxCollector`, `MeteredInput`, `BubbleLift`, `FullBoxChests`): both loaders' boxes go by hopper into
one chest under the station; a dropper on a torch clock throws them into a two-cell stream, a bubble lift carries
them up 12 blocks, and its top hopper fills two double chests on the east side of the control area: one at eye level,
one in the floor below it (it fills first). 108 boxes: 8.3 hours. The full boxes ride as items for a few seconds; the
chests must not be full, or a box waits on the lift's top hopper and despawns after 5 minutes.

**Shears**: a second double chest beside the chute's, above the control area; the operator looks up and fills it by
hand (127 shears together: 6.7 hours). No drop spot: the chute's dropper sits at y = 2, so dropped shears would need
a lift of their own (about 35 blocks and a second trough), and shears cannot be sorted out of the pumpkin carousel.

**Pause**: the shears chute's lever (`SettleChute` `pause`), at the player's feet. Fabric: switched on with a pair on
the plate, 12,000 game ticks idle: the pair despawned and no other dropped.

**Labels**: item frames at the drop holes (pumpkins), the box hopper and the full-box chests (shulker boxes), the
shears chests and the pause lever (shears), and the stdlib parts' own (barrels, reference droppers, catchers).

**Status lamps**: not built. A "pumpkins low" lamp would read one chest of 60; which chest empties first depends on
the order the line's hoppers pull, so a lamp would light at an unknown stock. The stock lasts 33 hours, the box
supply 7 hours, the full-box chests 8.3 hours: a refill every 5–6 hours keeps all of them clear.

## Size and blocks against the compact station

| | compact station | hub (default) |
|---|---:|---:|
| Blocks | 189 | 684 (122 hoppers, 83 chest halves, 184 glass, 30 water) |
| Box | 10 × 10 × 6 = 600 | 12 × 19 × 23 = 5,244 |
| Pumpkin stock | 270 stacks, 3.8 h | 2,369 stacks, 33 h |
| Refill | by hand into 5 double chests, shears into 2 chests, boxes into 2 chests, full boxes from 2 chests 6 blocks down | drop pumpkins and boxes at one spot each, shears into one chest, full boxes from two chests, all within 7 blocks of the AFK spot |
| Build cost (model prices) | 112,000 | 444,000 |
| Output | 4,500 carved/h, 18,000 seeds/h, 644,000 $/h | the same |

The hub is 3.6 times the blocks; most of it is the pumpkin stock (taps and chests), which also holds 33 hours.

## Tests

| Scenario | Backend | Result |
|---|---|---|
| `pumpkin-hub-intake-14-352`, `-14-360` (one clump into an empty stock, 24 taps) | Horizon | 352 of 352, 360 of 360, the last by game tick 5,400–6,000 |
| `pumpkin-hub-intake-14-420` | Horizon | 380 of 420: the rest despawned |
| `pumpkin-hub-intake-14-704-rounds` (2 × 352, 5 minutes apart) | Horizon | 352 + 286 |
| `pumpkin-hub-intake-18-704-rounds` (default, 30 taps) | Horizon, Fabric | 704 of 704 (Fabric: the second round all in 4,515 game ticks after it was dropped) |
| `pumpkin-hub-intake-18-840-rounds` (2 × 420) | Horizon | 420 + 363 |
| `pumpkin-hub-intake-8-210`, `-loads` (14 taps) | Horizon | one clump 172 of 210; loads of 36 every 100 game ticks 210 of 210 |
| `pumpkin-hub-boxes` (110 boxes dropped one by one) | Horizon, Fabric | 73 seed side, 37 carved side, none on the ground |
| `pumpkin-hub-full-boxes` (20 full boxes into the ejector) | Horizon, Fabric | 20 of 20 in the full-box chests |
| `pumpkin-hub-hour` (72,000 game ticks: 90 stacks dropped into the trough, 110 boxes onto the box hopper, shears by hand) | Fabric | **4,500.5 carved/h, 17,998 seeds/h**, 12.5 full boxes/h in the full-box chests, no carved pumpkin in the seed path, nothing on the ground but the spare on its plate |
| `pumpkin-hub-paused` | Fabric | no pair dropped in 12,000 game ticks |
| `pumpkin-hub` (6,000 game ticks) | Fabric | 4,507 carved/h, 17,971 seeds/h |

The 14-cell stock ran the same hour on Fabric before the default became 18 cells: 4,500.5 carved/h, 17,998 seeds/h.

## Operating the hub

1. Stand in the AFK cell, hold right-click (as the compact station). The pause lever is at your feet (south-east).
2. Every 5–6 hours, step west into the control area:
   - Drop the pumpkin delivery into the holes over the trough on the west side: up to 360 stacks (5 hours) at once.
     More: wait 5 minutes and drop the next 360.
   - Drop the empty boxes /sell returned onto the hopper in the floor at the AFK entrance, and step back.
   - Take the full boxes out of the chest at eye level on the east side and the one in the floor below it.
   - Look up: top up the shears chest.

## Open

- A real player's "drop all" from the order screen: the scenarios spawn the stacks at rest in one point (one clump,
  the worst case). A real drop gives each stack a sideways kick and spreads the clump, which only helps.
- The operator picks items up within 1 block: the trough's water is 2 blocks below the floor, out of reach, but boxes
  lying on the box hopper are in reach (it takes one per 8 game ticks: 110 boxes need 44 seconds). Drop them and step
  away; the AFK player holds a full inventory and takes none. A fake player with free slots took most of them in one
  test run.
- The full-box chests hold 8.3 hours. If they fill up, a box waits on the lift's hopper and despawns.
- Shears by hand (one chest). A drop spot would need its own lift.
- The box ejector's torch clock runs all the time (a dropper every 12 game ticks); its lever must be switched on once
  when building.
