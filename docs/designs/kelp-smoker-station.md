# Design brief: kelp smoker station (2026-12-12)

The catalog now offers `compact` and `bank` at 20, 40 and 80 smokers.
`kelp-smoker-station` selects compact-20. The stack measurements below refer to the retired prototype.

This brief follows AGENTS.md §3 step 0. It lists the mechanics that decide the design, the known designs by axis,
the design to beat, and the candidates built in
[`examples/src/kelp-smoker-station.ts`](../../examples/src/kelp-smoker-station.ts). No Fabric test has run yet;
every number says where it comes from (game code, mc-tick, static model, or an earlier Fabric measurement).

## Agreed shape

- DonutSMP, Java 26.3, 20 TPS, no ClearLag. The operator buys kelp and coal blocks by order. Deliveries arrive as
  loose stacks that the operator drops at one spot.
- The station smokes the kelp, crafts dried kelp blocks and packs them into shulker boxes. `/sell` takes a full
  box and gives the empty box back, so boxes are reused.
- It stands beside the pumpkin carving station; one AFK player keeps both loaded.
- Priorities: (1) many smokers, (2) compact and quick to build, (3) a refill every 5 hours now, 24 hours later.
  The smoker count N and the stock in hours are parameters.

## What decides (26.3 game code, `javap` on the server jar)

| Fact | Code | Consequence |
|---|---|---|
| A hopper picks up an item entity only into free room, **the whole stack at once** if it fits (`addItem` copies the stack, fills the slots and discards the entity). A partial fit takes what fits and sets **no** cooldown. | `HopperBlockEntity.suckInItems`, `addItem(Container, ItemEntity)`, `tryMoveItems` | A hopper takes 5 stacks at once, then tops its slots up from the next stack as fast as it passes items on. |
| After any move (in or out) a hopper waits 8 game ticks. | `tryMoveItems`: `setCooldown(8)` | It passes 1 item per 8 game ticks: 9,000 items/h. |
| A hopper does not pick up through a full block above it. A hopper minecart does, and it has no cooldown (one stack per game tick). It still holds only 5 slots. | `suckInItems` (`isGridAligned`), `MinecartHopper.tick` | Carts pick up faster, but they empty through a hopper at the same 9,000/h. No gain for intake. |
| An item entity despawns at age 6,000 (5 min); age counts up every tick it is loaded. Merging keeps the younger age, but only up to 64 items per entity. | `ItemEntity.LIFETIME`, `tick`, `merge` | Full stacks never merge. Every dropped stack must be in a container within 5 minutes. |
| **Intake per hopper in 5 minutes: 5 stacks + 750 items = 16.7 stacks.** | the three rows above | A drop of S stacks at once needs S / 16.7 hoppers that each pass items on at full speed. |
| Smoker: 100 game ticks per item (200 / speed multiplier 2) = **720 kelp/h**. In a smoker burn times are halved: coal block 80 items, coal and charcoal 8, dried kelp block 20. | `AbstractFurnaceBlockEntity.getTotalCookTime`, data `context_*_provider/cooking/*` | Verified by the natural kelp field study (branch `worktree-agent-a2bc19f753fc6b737`). |
| A smoker's input slot takes any item from above; coal or a box in it stops that smoker for good. | `AbstractFurnaceBlockEntity.canPlaceItem` (slot 0) | Kelp, coal and boxes need separate inputs, or a sorter that never lets anything else through. |
| A crafter fires 4 game ticks after a rising edge and crafts once. | `CrafterBlock.CRAFTING_TICK_DELAY` | As in `SmokerStack`: a shared clock; a grid with fewer than 9 matches nothing. |
| An upward bubble column raises an entity's speed by 0.06 per tick up to 0.7. | `Entity.handleOnInsideBubbleColumn` | A lift carries stacks quickly; mc-tick lifted at about 0.025 blocks per tick (see below). |

mc-tick confirms the intake figure: `packages/backend-mctick/src/mctick.test.ts` drops 30 stacks of stone on a
hopper over a chest. After 100 game ticks it holds 5 stacks; after 6,000, 5 × 64 + 750 = 1,070 items (16.7 stacks);
nothing more enters after the rest despawned. The mc-tick tool got a `drop` action for this (stacks at rest at a
point).

## Economics (`redstack compare`, sheet of 2026-12-11/12)

- **Income:** a dried kelp block sells for 750 (shop, any amount): 83.3 per kelp.
- **Kelp:** bought at 47 × 1.02 = 47.9.
- **Coal blocks:** 925 per block (orders fill at that price, user 2026-12-12), 943.50 with the maker's tax: 11.8 per
  kelp. The model's seller floor would raise them to 1,080 (a seller gets 9 × 120 for the coal); the sheet's
  `order_fills` column marks the observed price so the floor does not apply ([ECONOMY.md](../ECONOMY.md)). The
  tables below before "Compact packing" still show the floor price (315,264 $/h for 20 smokers instead of 339,834).
- **Profit:** about **21.9 per kelp, 15,800 $/h per smoker** (compare: 315,264 $/h for 20 smokers). At the brief's
  925 per coal block it is 23.6 per kelp, 17,000 $/h.
- **Per 5 hours, per smoker:** 56 stacks of kelp, 45 coal blocks, 400 dried kelp blocks (0.23 boxes).

| Per refill of 5 h | N = 20 | N = 40 | N = 80 |
|---|---:|---:|---:|
| Kelp, stacks | 1,125 | 2,250 | 4,500 |
| Coal blocks, stacks | 14 | 28 | 57 |
| Full boxes out | 4.6 | 9.3 | 18.5 |
| Profit | 1.6 M | 3.2 M | 6.3 M |

**First fill of fuel (a capital cost, not a loss).** A hopper line hands fuel down by halves at each branch, so the
last smoker gets coal late. The static check `buffer` gives the bound: once every hopper of the line is full, about
700 coal blocks per smoker in the bank and up to 900 in the stack. On mc-tick ten smokers per side all had coal from
5,056 coal blocks per side (a double chest of 3,456 and the five hoppers of the entry column), about 500 per smoker;
from the double chest alone only 9 of 10 did. So the first fill is about **500–900 coal blocks per smoker**
(0.55–1 M $), which then last 55–80 hours of smoking. Every hopper-fed design stocks this much (our kelp factory:
"384 per smoker" without the entry columns; V10 the same). Coal instead of coal blocks costs a ninth as much to
stock, but needs 9 times the volume per refill: 450 coal per smoker in 5 hours instead of 45 blocks.

## Known designs, by axis

| Axis | Options | Best numbers, source |
|---|---|---|
| Intake | Drop onto a hopper field; water streams over tap hoppers (`TapLane`); a carousel (stream + lift) that brings the overflow back; hopper minecarts under a floor; chests the operator fills | Game code above: 16.7 stacks per hopper per 5 min, whatever the layout. Our `TapLane`/`seamInlet`: 76,153 items/h through one lift (Fabric, lift-to-lane) |
| Kelp stock (buffer) | Storage hall of chests and a feed out of it; chest wall over droppers (`MeteredInput`); **barrels in each smoker's column** | A chest holds 27 stacks per block; a barrel the same, and barrels never join into double chests |
| Distribution to smokers | Water lane over input hoppers, greedy from the inlet (`SmokerBank`, `SmokerStack`); hopper lines (`SmelterArray`); hopper minecarts (V10 output) | `SmokerStack`: 99.7 % of 288 smokers busy (Fabric, kelp factory v2) |
| Smoker packing | V10: rows 3 apart, alternate rows one lower, minecarts for output and fuel: **7.5 blocks of volume per smoker**; ulmic: banks of 36/37 per row, 584 smokers per deck: 47,250 / 3,504 = **13.5 per smoker** (whole plant); `SmokerStack`: 56 per smoker; `SmokerBank`: 54 per smoker (60 smokers, below) | [kelp-factory.md](../experiments/kelp-factory.md), [kelp-tower.md](../experiments/kelp-tower.md) |
| Fuel | Coal blocks (80 items, cheapest per kelp); coal or charcoal (8); own dried kelp blocks (20; 45 % of the output) | Game code; economics above |
| Crafting | A crafter per output line of 12 smokers (9,000 dried kelp/h per line) | `SmokerBank` 2,895 blocks/h from 48 smokers (Fabric) |
| Packing | `ShulkerLoader` 9,000/h; `FastShulkerLoader` 18,000/h | Fabric; one loader packs N = 80 (6,400 blocks/h) |
| Operation | One place to drop inputs and take boxes (pumpkin carving station); `inputLift` from a floor (kelp factory v2) | [pumpkin-carving.md](../experiments/pumpkin-carving.md) |

V10 and ulmic are denser because minecarts replace the output and fuel hopper lines and the crafters are few. Both
need carts placed by hand in a set order and have no kelp stock of hours.

## Design to beat

Mauschu's V10 packing (7.5 blocks of volume per smoker) for density, and our own `SmokerStack` (measured at 99.7 %
busy) for reliability. Neither holds hours of kelp: V10's and ulmic's smokers hold what their hoppers hold (about
half an hour).

## Intake: what "drop everything at once" costs

The stock for N smokers and h hours is 11.25 × N × h stacks. Taken within 5 minutes it needs S / 16.7 hoppers, each
passing items into a container at full speed:

| One drop of the whole refill | N = 20 | N = 40 | N = 80 |
|---|---:|---:|---:|
| 5 h: stacks / intake hoppers | 1,125 / 68 | 2,250 / 135 | 4,500 / 270 |
| 24 h: stacks / intake hoppers | 5,400 / 324 | 10,800 / 647 | 21,600 / 1,294 |

At 8,364 $ per hopper (model), 5 hours at N = 80 is 2.3 M in intake hoppers alone, and each needs its own chest.
There is no faster way into a container: a hopper minecart picks up a stack per tick but empties through a hopper.

The candidates below take what N tap hoppers take: **16.7 stacks per smoker per 5 minutes, 1.5 hours of smoking**.
A 5-hour refill goes in 4 rounds, 5 minutes apart (about 17 minutes). The other way round, a drop spread over T
minutes needs S / (5 + 2.34 × (T + 5)) hoppers: an operator who drops an inventory (36 stacks) every 20 seconds needs
92 hoppers to keep up indefinitely.

If the server lets the operator take deliveries into the inventory, **putting them into chests** is faster than
dropping: shift + double-click moves every stack of the item at once, one gesture per inventory load, and nothing
despawns. That needs a stock the operator can reach and a feed from it (hopper lines, or droppers into a lane). It is
not built yet; see the open questions.

## Candidates (`kelpSmokerStation({ smokers, bufferHours, packing })`)

Both candidates share the stock and the intake:

- **Stock in the smoker's column:** each smoker has 2 barrels between the lane and its input hopper (barrel, hopper,
  barrel, hopper): 70 stacks, **6.2 hours** (`bufferHours` picks the number of barrels; 5 hours → 2). The stock is
  where it is used: no storage hall, no feed out of one.
- **Carousel:** kelp dropped into a hole in the lift's run → gate → inlet pocket (`seamInlet`) → lane over the tap
  hoppers → exit gates → return stream → bubble lift → pocket again, until a tap has room.
- **Fuel:** a double chest of coal blocks over each fuel line (108 stacks together, 6,912 coal blocks: 9.6 h at
  N = 80 after the first fill).
- **On/off:** the lever on the crafter clock(s), saved running as in the tested components: on holds the clock, the
  output lines fill, the smokers stop when their output slots are full. The stack has one clock per layer.

| Packing | How | Operator |
|---|---|---|
| `stack` | `SmokerStack` with barrels, layers 8 apart (odd number of layers); blocks leave at the bottom; a `FastShulkerLoader` east of the carousel; full boxes come up in a box lift to a chest at the operator's floor; empty boxes fall down a glass shaft to the loader | One place, at the top of the head end |
| `bank` | One flat `SmokerBank` with barrels; crafters every 12 cells; the blocks leave in two streams at the far end; a `FastShulkerLoader` there with a double chest for full boxes and one for empty boxes | Two places: kelp and coal at the head, boxes at the far end below |

### Comparison (`redstack compare`, prices of 2026-12-11/12)

| Candidate | Smokers | Blocks/h | Profit/h | Build cost | Payback | Blocks | Blocks per smoker | Box | Volume per smoker | Full-box storage |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| stack-20 | 20 | 1,600 | 315,264 | 487,000 | 1.5 h | 765 | 38.3 | 23 × 25 × 17 | 489 | 29 h |
| **bank-20** | 20 | 1,600 | 315,264 | 322,000 | 1.0 h | 652 | 32.6 | 18 × 19 × 22 | 376 | 58 h |
| stack-42 | 42 | 3,360 | 662,054 | 1,024,000 | 1.5 h | 1,505 | 35.8 | 23 × 41 × 14 | 314 | 14 h |
| **bank-40** | 40 | 3,200 | 630,528 | 522,000 | 0.8 h | 1,049 | 26.2 | 18 × 19 × 32 | 274 | 29 h |
| stack-80 | 80 | 6,400 | 1,261,056 | 1,716,000 | 1.4 h | 2,455 | 30.7 | 23 × 57 × 15 | 246 | 7.3 h |
| **bank-80** | 80 | 6,400 | 1,261,056 | 922,000 | 0.7 h | 1,845 | 23.1 | 18 × 19 × 52 | 222 | 15 h |

Bold: the Pareto front (profit, blocks, box, unattended hours). Basis: output and inputs are game mechanics (720
kelp/h per smoker, 9 kelp per block, 80 kelp per coal block); hand steps are 1 in every candidate (the loader's
reference dropper). Build costs use the model's prices; hoppers are most of them (7–9 per smoker).

The smoker blocks alone, 60 smokers:

| Part | Blocks per smoker | Hoppers per smoker | Volume per smoker |
|---|---:|---:|---:|
| `SmokerStack` 3 × 10, no barrels | 12.3 | 4.8 | 56 |
| `SmokerStack` 3 × 10, 2 barrels | 17.9 | 7.6 | 104 |
| `SmokerBank` 30, no barrels | 15.0 | 4.0 | 54 |
| `SmokerBank` 30, 2 barrels | 19.1 | 6.2 | 90 |
| V10 (smoker part, from the schematic) | – | – | 7.5 |

Why the stations are this large: the crafter clocks stand 9 blocks west of 4-wide smoker rows, the carousel and the
loader add 3–5 columns east, and the loader, the box lift and the lift's soul sand add rows below. The smoker rows
themselves are 4 wide. This is the first thing to compact (see next steps).

### Deterministic item paths on mc-tick

mc-tick smelts and crafts nothing, so smokers become droppers with 8 junk-filled slots (one free slot of 64, like a
smoker's input or fuel slot; the hopper under it becomes stone so it cannot pull the junk), crafters become stone.

| Scenario | Result |
|---|---|
| `kelp-station-fuel-stack-20`, `-bank-20`: both coal chests full, fuel entry columns prefilled, 72,000 game ticks | **Pass:** all 20 stand-ins hold 64 coal blocks. Without the prefill only 18 did: a double chest per side (3,456) is less than the line holds. |
| `kelp-station-blocks-stack-20`, `-42`, `-80`, `-bank-20`, `-80`: dried kelp blocks put into the hoppers in front of the crafters (stack) or the stream catches (bank) | **Pass:** every block reaches the shulker box being filled (from both ends of the stack). |
| `kelp-station-box-lift-20`, `-42`, `-80`: empty boxes dropped where the loader drops a full one | **Pass:** all 6 arrive in the operator's chest. The first build used an open lift entry: the boxes stayed in front of it, as in lift-to-lane. Now a joint entry. |
| `kelp-station-return-*`: 20 stacks dropped at the bottom layer's overflow | The return stream and the lift carry all 20 into the inlet pocket (stack 20, 40, 80; bank 20, 80). The 42-block lift of stack-80 took about 1,600 game ticks on mc-tick. |
| `kelp-station-intake-*` (drop at the hole) | **Not testable on mc-tick:** items stop in the pocket's middle cell before the trapdoor joint (the same in a plain `SmokerStack` and `TapLane`). Stacks dropped onto the lane's seam instead sank into the first two taps (2,138 items in 6,000 ticks). On Fabric the same inlet passed 76,153 items/h (lift-to-lane) and the pane lanes carried kelp past full hoppers (kelp factory). For Fabric. |

mc-tick also lifted items at about 0.025 blocks per tick, much slower than the game code allows (0.7): its column
probably stays plain water, where items float up at most 0.06. On Fabric the lift is faster.

## Recommendation

**Superseded by the [compact packing](#compact-packing) below** (every in-game scenario passes on Horizon; Fabric
still has to confirm): the same profit in a quarter of the room, one operating place, a 5-hour refill in 2 rounds. The recommendation below compared
`stack` and `bank` only.

**`bank` packing, 2 barrels per smoker (6.2 hours), N as the user wants: 20, 40 or 80.** It is on the Pareto front
at every size: the same profit as the stack, 25–45 % lower build cost, 20–30 % fewer blocks and a smaller box. It is
flat, one level of repeated cells, which is the quickest to build. Dimensions (X × Y × Z, the room to dig):

| N | Box | Blocks | Hoppers | Profit/h | Refill every |
|---:|---|---:|---:|---:|---|
| 20 | 18 × 19 × 22 | 652 | 156 | 315,000 | 6.2 h (kelp), 39 h (coal chests, after the first fill) |
| 40 | 18 × 19 × 32 | 1,049 | 276 | 631,000 | 6.2 h, 19 h |
| 80 | 18 × 19 × 52 | 1,845 | 520 | 1,261,000 | 6.2 h, 9.6 h |

Two things count against it: the operator visits two places (kelp and coal at the head, boxes at the far end
below), and its kelp drop is limited like every candidate's: 16.7 stacks per smoker within 5 minutes, so a 5-hour
refill goes in 4 rounds. The stack is the choice if one operating place matters more than build effort; it needs the
box lift for that.

Not recommended: a one-shot intake for the full 5-hour drop (68–270 extra hoppers and chests) unless the server
spawns the whole delivery at once (open question 1).

## Open questions for the user

1. **How does a delivery reach the ground?** Does DonutSMP's order screen drop the whole delivery at the player's
   feet at once (then the drop must be taken within 5 minutes, see the intake table), or does the operator move
   inventory loads of 36 stacks (then chests are faster: one shift + double-click per load, no despawn)?
2. **Rounds or one drop?** Is a 5-hour refill in 4 rounds over about 17 minutes acceptable, or should the station
   take a whole refill at once (3.4 extra hoppers per smoker for 5 hours)?
3. **Fuel stock:** the first fill of coal blocks ties up about 0.55–1 M $ per smoker (lasting 55–80 hours of
   smoking). Accept, use coal instead (a ninth of the stock, but 7 stacks per smoker per refill), or limit the branch
   hoppers with junk (4 slots blocked; saves about a third)?
4. **One place or two:** the bank (cheaper, flat) has its boxes at the far end; the stack has everything at the head
   but is 25–57 rows tall. Which matters more?
5. **24 hours:** 270 stacks per smoker. Barrels in the column still work (9 barrels: 18 rows), but the drop then
   takes 16 rounds. A chest stock that the operator fills by hand is the better fit there.

## What Fabric must measure next

1. [Measured](../experiments/automatic-lines.md#kelp-intake): `kelp-station-intake-bank-20` and `-stack-20` each took 200 of 200 stacks.
   At 334 stacks (`-over`) the bank took 319 and the stack took 236.
2. Both `-last` checks reached the farthest column.
3. A 2-hour production run of `bank-20` with prefilled fuel lines: 1,600 blocks/h into boxes, the crafter clock lever
   stops it cleanly.
4. The lift speed on Fabric (how long a carousel lap takes at N = 80) and how many stacks per second the pocket's
   trapdoor joint passes in a burst of 300 stacks.
5. A real player's drop into the hole (Q while looking down): do the stacks land in the run?

## Compact packing

The user's requirements after the Fabric results: many smokers, compact (target 20–25 blocks of volume per smoker
for the whole station), quick to build, **one operating place** (kelp, coal blocks and empty boxes dropped there,
full boxes taken out there), a 5-hour refill in **at most 3 rounds** of dropping, and a lever that stops it cleanly.
The Fabric probe set the intake limit: a tap takes **one stack per carousel lap**. So a smoker needs more taps and a
shorter lap: with t intake hoppers per smoker and a lap of T game ticks, a round takes about t × 6,000 / T stacks
per smoker.

### Shape (`SmokerPair`, `packing: "compact"`)

One module is 4 wide; a pair is two mirrored modules that share the column between them (9 wide). Per cell along z,
module A (B is its mirror):

| Row | x = 0 | x = 1 / 2 | x = 3 |
|---|---|---|---|
| tier k lane, y = −2k | wall (k = 0) / hopper down (drains the barrel above) | pane lane, +z on even tiers, −z on odd | wall / hopper down |
| tier k intake, y = −2k−1 | barrel | hopper → west / hopper → east | barrel |
| S0 | hopper down | solid (a hopper here would pull from the intake hoppers) | hopper down |
| S1 | input hopper | fuel line (a U: +z at x = 1, back at x = 2) | input hopper |
| S2 | smoker | fuel branch → smoker | smoker |
| S3 | output line → −z | free | output line → −z |

Two tiers (5 hours or less): **80 stacks per smoker (7.1 h), 2 intake hoppers per smoker**; 4 tiers give 154 stacks
(13.7 h). The tiers must be even: the last one leaves at the head, next to the lift.

**Tier transitions.** A tier's exit and the next tier's inlet share the end slice (z = cells) or the head slice
(z = −1): gates on the lane row, a stream one row lower that runs east over the next inlet's chest and trapdoor and
ends in an open fence gate at x = 3; the kelp falls through it into the pocket cell (3, y, z) and slides west under
the trapdoor to the chest, onto the seam. The spec planned a one-cell pocket inside the 4-wide footprint. **A pocket
cell alone has no current** (`FlowingFluid.getFlow`): a source with no lower neighbour pushes nothing, and water
falling into the cell (from the stream above it) pushes down only, so the kelp would stay in the pocket. The current
comes from a source beside it: x = 4, the column between the modules, one source feeding both modules' pockets. The
stream must not run over the pocket either, or its water would fall in; the open gate at x = 3 ends it one cell
before. **The source is a waterlogged chest** (Horizon, [kelp-station-pocket.md](../experiments/kelp-station-pocket.md)):
as plain water, the kelp shot across the pocket under the wall into the source cell, whose current is zero between
two equal pockets, and all 100 stacks stayed there. The chest still waters both pockets through its 1/16 inset, and
no item fits into its cell.

**Head (z < 0), everything the operator touches** (operator floor at y = 1, standing at y = 2):

| What | Where | How |
|---|---|---|
| Kelp | a hole per module in the lift's run roof (3, 2, −2) and (5, 2, −2) | `BubbleLift` from the return stream (front entry, the joint under the run) up to y = 1; its gate drops into the head pocket. Lap per module: inlet, 2 lanes, a transition, the return stream, a 5-block lift. |
| Coal blocks | a hopper per module at (0, 1, −1) and (8, 1, −1) | a hopper column down to S1, then the U of fuel lines; one hopper takes 16.7 stacks per 5 minutes |
| Empty boxes | a hole at (4, 1, −5) | a dry shaft between the kelp lifts onto a hopper over the loader's box chest |
| Full boxes | a chest in a pit of the floor at (5, 0, −6) | the loader (under the head, box at (4, S3, −4)) drops each full box through its gap into a 2-cell stream, a `BubbleLift` up to a run in the floor, its hopper passes the box west into the chest |
| Switch | the lever at (0, 2, −7) | a torch clock (32 game ticks) in the floor; an observer line carries each edge down to the dust lying on the crafters (2-tick pulse every 16 game ticks). On (as saved) holds the clock. N = 80: a repeater carries the pulse to the second pair's dust |

The crafters at the head face −z into a collection line (z = −2, y = S3) that meets at x = 4 and runs into the
loader's south hopper; the second pair (N = 80) is routed into the west hopper.

### Lap and round (measured on Horizon, 2026-12-13)

The first model (17.5 game ticks per water cell from the `stack` station's Fabric lap, one stack per tap and lap)
predicted laps of 434 and 609 game ticks and 27.6 and 19.7 stacks per smoker per round. Horizon measured otherwise
([kelp-station-intake.md](../experiments/kelp-station-intake.md)):

- **Lap:** about 590 game ticks at 5 cells per module, 680–690 at 10. The model is now fitted to these:
  362 + 9.5 game ticks per water cell (water = tiers × (cells + 2) + (tiers − 1) × 3 + 7).
- **All at once,** the stacks move as one clump, and a tap takes one stack per 8 game ticks while the clump is over
  it: one or two stacks per tap and lap. compact-20 took all of 30 stacks per smoker, compact-40 and -80 took 18.7
  of 20 (93.5 %).
- **In loads** (10 stacks per hole every 2 seconds), the taps pass items on at full speed: 30 stacks per smoker went
  in at N = 20, 40 and 80. That is the round the station's note gives: **5 hours (56 stacks) in 2 rounds**.

| | cells per module | lap (game ticks, measured) | per smoker per round, in loads | all at once | rounds for 5 h |
|---|---:|---:|---:|---:|---:|
| compact-20 | 5 | ~590 | 30 | 30 | 2 |
| compact-40, -80 | 10 | ~685 | 30 | 18 | 2 (in loads) |
| stack, bank (Fabric) | – | ~600 | – | ~10 | 6 |

The spec's chain of modules (one carousel through several modules) would give a lap of about 1,000 game ticks at
N = 80; here **every module has its own carousel**, so the lap does not grow with N. The price: one kelp hole per
module (2 at N = 20 and 40, 4 at N = 80), side by side at the operating place; drop the same amount into each.

### Comparison (`redstack compare`, coal blocks at 925, 2026-12-12)

| Candidate | Profit/h | Build cost | Payback | Blocks | Per smoker | Box | Volume per smoker | Hoppers per smoker | Intake hoppers per smoker | Stock | Full-box chest |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|
| stack-20 | 339,834 | 476k | 1.4 h | 765 | 38.3 | 23 × 25 × 17 | 489 | 8.4 | 1 | 6.2 h | 29 h |
| bank-20 | 339,834 | 309k | 0.9 h | 652 | 32.6 | 18 × 19 × 22 | 376 | 7.8 | 1 | 6.2 h | 58 h |
| **compact-20** | 339,834 | 426k | 1.3 h | 662 | 33.1 | 9 × 13 × 14 | **82** | 9.6 | 2 | 7.1 h | 29 h |
| stack-42 | 713,651 | 994k | 1.4 h | 1,505 | 35.8 | 23 × 41 × 14 | 314 | 9.4 | 1 | 6.2 h | 14 h |
| bank-40 | 679,668 | 499k | 0.7 h | 1,049 | 26.2 | 18 × 19 × 32 | 274 | 6.9 | 1 | 6.2 h | 29 h |
| **compact-40** | 679,668 | 662k | 1.0 h | 946 | 23.6 | 9 × 13 × 19 | **56** | 8.8 | 2 | 7.1 h | 15 h |
| stack-80 | 1,359,336 | 1,661k | 1.2 h | 2,455 | 30.7 | 23 × 57 × 15 | 246 | 8.9 | 1 | 6.2 h | 7.3 h |
| bank-80 | 1,359,336 | 880k | 0.6 h | 1,845 | 23.1 | 18 × 19 × 52 | 222 | 6.5 | 1 | 6.2 h | 15 h |
| **compact-80** | 1,359,336 | 1,254k | 0.9 h | 1,792 | 22.4 | 19 × 13 × 19 | **59** | 8.9 | 2 | 7.1 h | 7.3 h |

`redstack compare` marks bank and compact as the Pareto front at every size: the compact station needs **4–5 times
less room** than the bank, about as many blocks, and 33–42 % more build cost (more hoppers: two intake hoppers per
smoker, the drain, separator and input hoppers). Profit is the same (it is set by the smokers). Basis: outputs and
inputs are game mechanics; prices from the sheet of 2026-12-11/12 with coal blocks at the observed 925.

**The 20–25 target is not reached.** Where compact-40's 2,223 cells go: the modules with their end slices (9 × 9 ×
12 = 972, **24 per smoker**: the target is met by the smoker part), the head (7 slices × 9 × 13 = 819: lifts, loader,
box lift, clock) and the rows above and below the modules that the head needs (1 above, 3 below: 432). What would
close the gap: more smokers per head (the head is the same for 20 and 40; only 12 cells per module and the lap limit
the length), and a loader that fits in the modules' rows. The first fill of coal is high, as in every hopper-fed
design: the U lines and the column hold about 9,600 coal blocks per module of 10 smokers (~960 per smoker, 0.9 M $);
on mc-tick ten rounds of 16 stacks per hole filled every fuel slot of compact-20.

### Deterministic paths on mc-tick (compact)

Stand-ins as above. All pass:

| Scenario | Result |
|---|---|
| `kelp-station-clock-compact-20`, `-40`, `-80` (crafters replaced by droppers facing their collection hoppers) | lever off: −18,042 sticks/h at 20 and 40 (4 droppers × 4,500), −36,085 at 80 (8, across the repeater) |
| `kelp-station-clock-compact-20-held` | lever as saved: nothing moves |
| `kelp-station-blocks-compact-20`, `-40`, `-80` | every block from the hoppers in front of the crafters reaches the box being filled |
| `kelp-station-coal-compact-20`, `-40`, `-80` | 15 stacks per coal hopper at once (60 at N = 80) all taken within 6,100 game ticks, none despawned |
| `kelp-station-fuel-compact-20` | ten rounds of 16 stacks per coal hopper, 6,000 game ticks apart: every smoker stand-in holds 64 coal blocks |
| `kelp-station-box-lift-compact-20`, `kelp-station-box-shaft-compact-20` | 6 boxes up into the pit chest; 10 boxes down the shaft into the loader's chest |
| `kelp-station-return-compact-20`, `-40`, `-80` | 20 stacks dropped under the last tier's gates ride the return stream and the lift into the head pocket (3, 0, −1) |
| `kelp-station-intake-compact-20`, `kelp-station-pocket-compact-20` | **not testable on mc-tick:** the kelp stops in the pockets, before the trapdoor joint, as with every lane. In the pocket probe the stacks crossed the shared source into the other module's pocket. On Horizon they stopped in the source (fixed, see the tier transitions above). |

### Operating the compact station

1. Coal: drop the coal blocks onto the two (N = 80: four) hoppers at the outer columns; one hopper takes about 16
   stacks per 5 minutes. The first fill takes several rounds (about 150 stacks per module of 10 smokers).
2. Kelp: per round, drop at most 30 stacks per smoker, split evenly over the kelp holes (N = 20: 300 per hole,
   N = 40 and 80: 600 per hole), in loads one after the other (an inventory every few seconds), not all at once;
   the next round 5 minutes later. 5 hours = 56 stacks per smoker in 2 rounds. All at once, at most 18 per smoker.
3. Empty boxes into the box hole, full boxes out of the chest in the pit beside it.
4. Lever off to run, on to stop (saved on).

### Horizon results (compact, 2026-12-13)

Horizon pool (h0, h1), stand-ins for smokers and crafters except in production and stop. Write-ups:
[kelp-station-pocket.md](../experiments/kelp-station-pocket.md), [kelp-station-intake.md](../experiments/kelp-station-intake.md).

| Scenario | Result |
|---|---|
| `kelp-station-pocket-compact-20`: 100 stacks into the transition stream | First **0 of 100**: the stacks shot across the pocket into the shared source cell (no current there) and despawned. With a waterlogged chest as the source: **all 100 in the columns** by game tick 1,500 |
| `kelp-station-intake-compact-20-burst` (then 20 per smoker, all at once) | **PASS: 400 of 400 stacks** by game tick 3,000; none on the ground; lap ~590 game ticks. 30 per smoker: 600 of 600 by 5,750 |
| `kelp-station-intake-compact-20-last` | **PASS:** the last taps' columns got 5,336 kelp (at least 1,536 expected); lap ~600 game ticks |
| `kelp-station-production-compact-20`, 2 h | First 0/h: the scenario put no coal into the pair's fuel branches (fixed). Then **1,600.0 dried kelp blocks/h** (model 1,600), 0.50 ms per tick |
| `kelp-station-stop-compact-20` | **PASS:** 1,596 blocks after the running hour, **0 more** in the hour after the lever; nothing on the ground |
| `kelp-station-coal-compact-80`: 60 stacks onto the 4 coal hoppers | **PASS:** all 3,840 coal blocks taken by game tick 3,000 (2.5 min); none on the ground |
| `kelp-station-box-lift-compact-20`, `kelp-station-box-shaft-compact-20` | **PASS:** 6 of 6 boxes in the pit chest, 10 of 10 in the loader's chest, both within 500 game ticks |
| `kelp-station-intake-compact-40`, `-80` (then 20 per smoker, all at once) | **FAIL: 748 of 800 and 1,496 of 1,600 stacks (93.5 %)**; lap ~680 and ~690 game ticks. Cause: one clump, one stack per tap and lap |
| `kelp-station-intake-compact-20`, `-40`, `-80` (30 per smoker in loads of 10 per hole every 40 game ticks) | **PASS: 600, 1,200 and 2,400 stacks**, all in 3,700–4,200 game ticks after the last load |
| `kelp-station-intake-compact-40-burst`, `-80-burst` (18 per smoker, all at once) | **PASS: 720 of 720 and 1,440 of 1,440 stacks**, the last ones by game tick 5,600 (close to the 6,000 limit) |
| `kelp-station-production-compact-40`, `-80`, 1 h | **3,200.0 and 6,400.0 blocks/h** (model 3,200 and 6,400), 1.0 and 1.1 ms per tick |

**Compared with the `stack` station on Fabric:** the lap is about the same (stack-20: ~600 game ticks; compact:
590–690), and so is the production rate (1,600.1/h there, 1,600.0/h here). The intake share is higher: 71 % of 16.7
stacks per smoker there (one tap per smoker), 100 % of 20 at N = 20 here and 93.5 % at N = 40 and 80 (two taps per
smoker). Nothing in these results looks specific to Horizon. The pocket trap follows from vanilla fluid rules
(`FlowingFluid.getFlow`), and the clump was also seen on Fabric. Two things are specific to the test server: Horizon
needs a local port per RCON command (the intake scenarios now sample less often), and it took 0.3–1.1 ms per tick
for the runs without many items but 4–21 ms per tick with thousands of item entities.

### Fabric results (compact, 2026-12-13)

A second Fabric 26.3 + Carpet server (the same files as the main test server, its own folder and ports), one
scenario at a time. Stand-ins for smokers and crafters as on Horizon, except in production and stop.

| Scenario | Fabric | Horizon | Verdict |
|---|---|---|---|
| `kelp-station-pocket-compact-20` (waterlogged chest source) | **PASS: 100 of 100 stacks** in the columns; 2,816 kelp at game tick 505, 4,992 at 1,010, all 6,400 at 1,212; nothing on the ground; 1.3 ms per tick | 100 of 100; 2,816 at 500, 4,864 at 1,000, all by 1,500 | same |
| `kelp-station-intake-compact-40` (30 per smoker in loads of 10 per hole every 40 game ticks) | **PASS: 1,200 of 1,200 stacks**, all in 3,131 game ticks after the last load; 2.5 ms per tick | 1,200 of 1,200, all in 3,700 after the last load | same (Fabric a little faster) |
| `kelp-station-intake-compact-40-burst` (18 per smoker at once) | **PASS: 720 of 720 stacks**, the last ones by game tick 5,555; the stock steps once per lap, about 700 game ticks apart; 7.2 ms per tick | 720 of 720 by 5,600; lap ~680 | same |
| `kelp-station-intake-compact-20-last` | **PASS:** the last taps' columns got 5,264 kelp (at least 1,536 expected) | 5,336 | same |
| `kelp-station-production-compact-20`, 2 h | **PASS: 1,600.1 dried kelp blocks/h** (model 1,600); 132–136 blocks per 6,000 game ticks from the first sample on; 0.23 ms per tick | 1,600.0/h, 0.50 ms per tick | same |
| `kelp-station-stop-compact-20` | **PASS:** 1,596 blocks after the running hour, **0 more** in the hour after the lever; nothing on the ground | 1,596, then 0 | same |
| `kelp-station-coal-compact-80` (60 stacks onto the 4 coal hoppers) | **PASS:** all 3,840 coal blocks taken by game tick 3,006; nothing on the ground | all by 3,000 | same |
| `kelp-station-box-lift-compact-20`, `kelp-station-box-shaft-compact-20` | **PASS:** 6 of 6 boxes in the pit chest, 10 of 10 in the loader's chest, both by game tick 501 (the first sample) | the same, within 500 | same |

Every Horizon result holds on vanilla, within one sample interval. No difference needed a cause. `SmokerPair` and
`DropSpot` are now `game-tested`.

### Still open (compact)

1. A real player's drop into a kelp hole (Q, Ctrl+Q): do the stacks land in the run, and do they spread out? The
   test server has no real player; the scenarios spawn the stacks at the hole with no motion (the worst case: one
   clump).

## Fabric results (2026-12-12, `stack` packing, 20 smokers, 2 barrels per smoker)

| Scenario | Result |
|---|---|
| `kelp-station-production-stack-20`: barrels prefilled, 64 coal blocks per fuel branch, 27 empty boxes, 2 game hours | **1,600.1 dried kelp blocks/h** in the second hour (model 1,600); 0.20 ms server time per tick |
| `kelp-station-intake-stack-20`: 334 stacks dropped at once into the hole | **236 stacks (71 %) in the columns** after 6,100 game ticks; 98 stacks despawned |
| `kelp-station-intake-stack-20-last` | the last column got 11 stacks: the carousel reaches the end of the lane |
| Probe: 80 stacks into the hole or straight into the pocket, 1,500 game ticks | the same both ways: 20 stacks taken at tick 101, then 20 more every ~600 game ticks (one carousel lap) |
| `kelp-station-box-lift-20`: 6 empty boxes at the loader's drop cell | all 6 in the operator's chest |
| `kelp-station-box-shaft-20`: 10 empty boxes dropped into the box hole | all 10 in the chest over the loader and the loader |

**What limits a round:** a burst passes a tap in a few game ticks, so each tap takes **one stack per carousel lap**,
not five. A lap of the 20-smoker station takes about 600 game ticks, so one 5-minute round takes about 10–12 stacks
per smoker (236 of 334 here), not the 16.7 a hopper could. Drop at most about **10 stacks per smoker per round**
(200 for N = 20); a 5-hour refill (56 stacks per smoker) is then about 5–6 rounds. A shorter lap (a lower lift, a
shorter return stream) or a burst released over time would raise it.

The lane and the pocket's trapdoor joint carry kelp past full hoppers on Fabric (the last column filled), unlike
mc-tick.
