# The compact kelp station's one-cell pocket (Horizon, 2026-12-13)

Design: [kelp-smoker-station.md](../designs/kelp-smoker-station.md), "Compact packing". Component: `SmokerPair`
(`packages/stdlib/src/smoker-pair.ts`).

## Question

Between two tiers of a `SmokerPair`, the kelp leaves tier k in a stream under the exit gates. The stream runs east
and ends at an open fence gate. The kelp falls through the gate into a one-cell pocket. A water source at x = 4,
shared by the two mirrored modules, gives the pocket a current to the west. The kelp then slides under a trapdoor onto
the next lane's seam. Does the pocket take 100 stacks at once?

## Setup

`kelp-station-pocket-compact-20` on Horizon (backend `horizon`, server h0). It drops 100 stacks of kelp into the second
cell of the transition stream (2, −1, 5) at tick 0. After 6,100 game ticks it counts the kelp in the pair's
containers. Smokers and crafters are stand-ins (see `withStandIns`). To follow the items, the same scenario ran again,
cut to 1, 3, 6, 10, 20, 60 and 300 game ticks (a scratch module that shortens `durationTicks`). After each cut, RCON read `Pos` and `Motion` of the item
entities. The game is frozen between commands.

## Result before the fix

**0 of 6,400 kelp in the containers.** The items were in no container at any sample (every 100 game ticks). All
100 stacks despawned at age 6,000.

| Game tick | x (pocket = 3, source = 4) | y (−1 row: 99 … 100) | vx (blocks per game tick) |
|---:|---:|---:|---:|
| 1 | 2.50 | 99.46 | 0 (falling) |
| 3 | 2.50 | 99.26 | 0 |
| 6 | 2.62 | 99.00 (on the trapdoor of the next inlet) | 0.054 |
| 10 | 3.04 | 99.00 | 0.153 |
| 20 | 4.16 | 98.00 (on the floor of the source cell) | 0.017 |
| 60 | 4.55 | 98.32 (rising) | 0.005 |
| 300 | 4.5 | in the source cell, all 100 stacks | – |

The stream accelerates the kelp to 0.15 blocks per game tick. On Fabric a stream carried items 7 cells in 27 game
ticks, about 0.26 blocks per game tick ([water-streams.md](water-streams.md)), so this speed is normal. The items sink
while they cross the pocket. They pass under the wall over the source (y = −1), slide on across the pocket's floor and
stop in the source cell. That cell has the same pocket on both sides, so its flow vector is zero
(`FlowingFluid.getFlow` adds the height differences to its neighbours, and those cancel). Nothing moves the items out
again.

The design notes had predicted that the wall over the source stops the items. They had read the mc-tick probe, where
the stacks crossed the source into the other module's pocket, as a mc-tick effect. It was the same overshoot. On
Horizon the items stopped in the source instead of going through it.

## Fix

The shared source is now a **waterlogged chest** (as at the lane inlets). A chest is inset 1/16 on every side and is
14/16 tall. Water passes the inset, so both pockets still get their current. An item can push at most 1/16 into the
cell. At that point its box still overlaps the pocket, and the pocket's current pushes it west. The gap over the chest
is 2/16 high, under the wall at y = −1, which is too low for an item (1/4 high).

`kelp-station-pocket-compact-20` after the fix: **all 6,400 kelp in the columns**. 2,816 at game tick 500, 4,864 at
1,000, 6,400 at 1,500. No items on the ground. 0.62 ms server time per tick.

The unit test `SmokerPair … gives every inlet pocket a current` now requires the waterlogged chest at each source.

## Horizon or vanilla?

The cause is vanilla fluid physics (a source between two equal neighbours has no flow), not a Horizon difference. The
item speeds match the Fabric stream measurement.

**Fabric (2026-12-13):** `kelp-station-pocket-compact-20` with the waterlogged chest passes on vanilla 26.3 + Carpet.
All 6,400 kelp in the columns: 2,816 at game tick 505, 4,992 at 1,010, 6,400 at 1,212. No items on the ground.
1.3 ms server time per tick. This is the Horizon timeline within one sample interval.
