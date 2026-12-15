# A name tag factory

Paper and copper ingots in, name tags out, run from one floor. Build the hub version (`examples/src/name-tag-hub.ts`, below); the first two versions were removed from the examples
and are in `git show ab857d4:examples/src/name-tag-factory.ts` and `…/name-tag-compact.ts`. Experiments:
`git show a95a539:examples/src/name-tag-experiments.ts`.

## Recipes (26.3 game data)

| Recipe | Ingredients | Result |
|---|---|---|
| `name_tag` (shaped) | a `#metal_nuggets` (copper, iron or gold nugget) top right, paper bottom left | 1 name tag |
| `copper_nugget` | 1 copper ingot | 9 copper nuggets |
| `paper` | 3 sugar cane in a row | 3 paper |

## Economics

Prices from the user (Donut SMP shop, 2026-12-07), taken as prices per item: name tag sells for 600, paper costs
about 370, a copper ingot about 800 (9 nuggets), sugar cane 375. `out/donut-prices.json` holds them for
`redstack economy`.

| Per name tag | Cost | Profit |
|---|---:|---:|
| Paper and copper ingots bought | 370 + 800 / 9 = 459 | **141** |
| Sugar cane bought for the paper | 375 + 89 = 464 | 136 (worse than buying paper) |
| Paper from an own sugar cane farm | 89 | 511 |

`redstack economy` on the first factory (two grids, removed since): revenue
5,400,000/h, purchases 4,130,000/h, profit 1,270,000/h.

An own sugar cane farm saves the paper price, 370 per cane: more than the factory's whole margin per name tag.
Sugar cane grows one block per 16 random ticks; at random tick speed 3 that is one block per 21,845 game ticks,
about 3.3 per plant and hour (game mechanic, not measured here). Paper for one grid (4,500/h) needs about 1,400
plants, and random ticks only happen near a player. If the prices are per stack instead, paper costs about 6 per
item and a farm is not worth building.

## The factory

- **Name tags**: a `CrafterRow` of seeded crafters with the name tag recipe, 8 blocks apart. One clock (period 16)
  gives 4,500 crafts/h per grid. Each grid's name tags go down two hoppers into a double chest on the floor.
- **Paper**: chests at the floor → `MeteredInput` → `BubbleLift` → a `TapLane` at y = 6. Each grid's tap feeds a
  hopper column that ends in a barrel over the grid's paper hopper. A hopper there would sit beside the crafter's
  cover, which each fire pulse powers.
- **Nuggets**: copper ingots the same way up to a lane over a second `CrafterRow` (1 ingot → 9 nuggets, one
  crafter per grid, 8,100 nuggets/h each). A hopper route takes each crafter's nuggets to its grid's nugget
  hopper from the west.
- Both rows use `outputLock`. Lane overflow goes back down into the input chests. While paper overflows, a
  comparator at the paper overflow holds the paper droppers.

| Grids | Size (X × Y × Z) | Dug out | Name tags/h |
|---:|---|---:|---:|
| 1 | 17 × 25 × 21 | 8,925 | 4,500 |
| 2 | 27 × 25 × 22 | 14,850 | 9,000 |
| 4 | 43 × 25 × 24 | 25,800 | 18,000 |

## Experiments

| Scenario | Result |
|---|---|
| `crafter-output-full` (one nugget crafter, nothing takes the nuggets) | 6,144 nuggets/h until barrel and hopper were full, then **571 nuggets on the ground**. A crafter throws out what the container in front cannot take. |
| `crafter-output-lock` (the same with `outputLock`) | Stopped after three crafts, 27 nuggets in the output hopper; nothing on the ground. |
| `name-tag-row-lock` (two grids, grid 0's chest nearly full) | Both grids stopped at 87 name tags each (chest full, 23 in the hopper); nothing on the ground. |
| `name-tag-row-resume` (the full chest swapped for an empty one) | **9,000 name tags/h**: both grids at full rate again. A `setblock` to the same block keeps the items; set air first. |

All on Horizon. Then the factory, also on Horizon, with these failures:

| Run | What happened | Change |
|---|---|---|
| `name-tag-factory-1/2/4`, clocks saved running | 0/h: a fire pulse came before the gate stood, used the seed, and paper took both slots of the empty grid. The recipe was broken for good. | Both rows saved off; seed, then switch on. |
| same, the 4-grid paper overflow into one chest | The chest filled; the rest fell out. | Overflow goes back into the input chests. |
| first fill dropped at once (7,600 paper, 1,500 ingots) | 2,856/h and 0/h in the first hour: the lane's taps take only what fits into their five slots, so most went to the overflow, and 3,600 paper that waited longer than five minutes in front of the lift despawned. | `MeteredInput`: chests, hoppers and clocked droppers. |
| `MeteredInput` with its clock saved running | The clock was dead after placement (torch out, no repeater powered). | Started with its lever. |
| `MeteredInput` with one dropper | Items stayed in the stream: its only cell was the source, still water. | Source on cell 0, droppers on the flowing cells after it. |
| `name-tag-factory-1/2/4` after the changes, output chests emptied at every sample (`measure.collect`) | **4,500, 9,000 and 18,000 name tags/h** once running (start-up after the first fill: 2, 12 and 27 minutes). About 20 items are always on their way in lanes and lifts. | |
| `name-tag-factory-2-paused`: nobody empties the output, inputs refilled at 150 % for two hours | The grids paused when their chests were full. 39 items on their way, nothing piled up: the paper overflow held the droppers. | |

First fill: the first taps keep what passes while they have room, and a row waits for its last feed. Per grid
3,712 paper (tap 320, column 1,280, barrel 1,728, feed hopper 320, grid 64). Per nugget crafter 704 ingots (tap
320, feed hopper 320, grid 64). The `buffer` check reports the same networks.

Fabric (`name-tag-factory-2`): first 0/h. The nugget crafters' clock was still off: the fake player aimed at the
middle of the lever's cell, and the ray hit the lane wall above the floor lever first. The backend now aims a few
pixels above the floor for floor levers. Then **9,000.1 name tags/h**, the same start-up (12 minutes) as on Horizon.

## Compact version (`name-tag-compact-*`)

The factory above is large: 27 × 25 × 22 = 14,850 blocks to dig for two grids, 10 % of it built. Most of that
comes from the lifts to the supply lanes and from the nugget crafters, which must sit above everything. The
compact version leaves both out. The operator crafts the nuggets in the inventory (64 ingots → 576 nuggets per
click, about 16 clicks per hour for 9,000 name tags) and fills chests at one wall.

One `NameTagCell` per grid, 6 blocks wide:

- Paper chest over a hopper into the crafter from above; nugget chest over a hopper into it from the west.
- Crafter → barrel → hopper → output double chest at the operator's feet.
- The clock line runs behind the cells. Per cell, two repeaters power a block beside the crafter, which fires it. A
  repeater pointing into the crafter would power it and lock the two feed hoppers beside it with every pulse.
- Each cell has its own gate. Paper not ready (< 23 in its hopper) or the output hopper backed up locks the first
  repeater; nuggets not ready lock the second. One empty chest stops only its own cell.

| Cells | Size | Dug out | Name tags/h |
|---:|---|---:|---:|
| 1 | 10 × 6 × 11 | 660 | 4,500 |
| 2 | 16 × 6 × 11 | 1,056 (−93 %) | 9,000 |
| 4 | 28 × 6 × 11 | 1,848 | 18,000 |

| Scenario | Horizon | Fabric |
|---|---|---|
| `name-tag-compact-1` | 4,500/h | |
| `name-tag-compact-2` | 9,000/h (first run 4,500: see below) | **9,000.3/h** |
| `name-tag-compact-2-paper`: cell 0 gets 300 paper, stands dry for half an hour, then its chest is filled | 9,000/h in the hour after the refill | **9,000.3/h** |
| `name-tag-compact-2-nuggets`: the same with nuggets | 9,000/h | |
| `name-tag-compact-2-output`: cell 0's output chest full for half an hour, then emptied | 9,000/h | |

No items on the ground in any of them. The disturbed runs show that no slot ran empty and took the wrong item: a
broken grid would stay at 0.

First run of `name-tag-compact-2`: 4,500/h, the second cell held "not ready". Its threshold dust at the cell's west
edge (y = 0) joined the western neighbour's paper dust one block higher (y = 1). Dust joins dust one step up or down
beside it when no block sits over the lower one. Two stone blocks over it fixed it. `possible-crosstalk` now
reports such diagonal joins between parts.

## Hub version (`name-tag-hub-*`)

The compact version has no central area: every cell has its own chests. The hub version puts paper and nugget
input and name tag output at one floor at the west end. Cells line up eastwards, 8 apart (one section of the water
streams). Code: `examples/src/name-tag-hub.ts`.

- **Cells**: the compact cell's core. Paper comes from a tap of the paper stream (y = 3) straight into the paper
  hopper; nuggets from a tap of the nugget stream down a short hopper chain. Name tags go along a hopper chain into
  a dropper under the clock line: one name tag per pulse into the output stream (y = -4), which flows west and ends
  over four double chests at the floor.
- **Inputs**: chests at the floor, metered by 4 droppers each (`MeteredInput`), up bubble lifts into the supply
  streams' first cells.
- **No overflow**: both supply streams end at a wall after the last cell's tap. A comparator at that tap (≥ 23 items:
  every tap before it is full) runs a line back to the hub and holds that input's droppers. The westernmost output
  tap (it fills last) holds the cells' clock, through a short torch tower up to the clock.

| Cells | Size | Dug out | Horizon | Fabric |
|---:|---|---:|---:|---:|
| 1 | 20 × 14 × 22 | 6,160 | 4,500/h | |
| 2 | 28 × 14 × 22 | 8,624 | 9,000/h | **8,999/h** |
| 4 | 44 × 14 × 22 | 13,552 | 18,000/h once running | |

`name-tag-hub-2-paused`: nobody empties the output for two hours while the inputs stay topped up. The cells paused
when the chests were full, the inputs held, and there were no items on the ground (Horizon and Fabric).

One more cell is a slice pasted with "Replace: All" (`name-tag-hub-add-cell`). From n to n + 1 the same 296 cells
change, shifted by 8, and a unit test pastes the slice onto 2, 3 and 4 cells. From 1 to 2 the slice reaches the
output chests under cell 0, so that step has its own slice, and the chests must be emptied first.

Found on the way:

| Problem | Cause | Fix |
|---|---|---|
| Nuggets piled at the closed end (297 to 696) | The hold line's repeater powers only what is level in front of it; the stair started one block lower | One dust at the repeater's height first |
| 875 name tags on the ground with the output full | The last dust before the torch tower's block came from the north and pointed past the block | Come from the east, so it points into the block |
| 0/h on Fabric | The fake player stood beside the paper lift's foot and picked up all the paper (players pick up items through walls) | Test spot moved; a build note tells the operator to keep two blocks away from the lifts' feet and the input streams |
| `wire` router: no route, or overlaps with itself | Long routes through the crowded hub | The three hold lines are laid by hand |
| `buffer` check silent | It does not see taps under water streams as a distribution | First fill counted by hand: 704 paper and 1,984 nuggets per cell |

## Test tooling added on the way

- `measure.collect`: containers an operator empties, counted and emptied at every sample.
- `Feed.into: "container"`: feed items into a chest as an operator would, instead of dropping them.
- `c.delivers` and `c.needs`: headline figures for the viewer and for `redstack economy` where the flow model
  finds nothing.

## Open

- Not built in game yet. Seed the crafters by hand: Litematica does not fill containers.
