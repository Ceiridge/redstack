# Sugar cane → paper farm

> Superseded by version 2, [sugar-cane-shuttle.md](sugar-cane-shuttle.md): a honey flying machine per layer instead of a piston per plant. It has about an eighth of the cost per plant and a ninth of the server time per tick.

Why: paper orders on DonutSMP take 21.5 million at ≥ 353 (captured 2026-12-07). Cane sold to the shop brings 60, as paper about 370, and in the name tag hub 488. See [farm-ranking.md](farm-ranking.md). Code: removed from the examples because version 2 replaces it; `git show ab857d4:examples/src/sugar-cane-farm.ts` has it. Experiments: `examples/src/sugar-cane-experiments.ts`.

## Mechanics from the 26.3 game code

- **Growth:** `SugarCaneBlock.randomTick` grows a block when the cell above is empty and the cane is shorter than 3. That takes 16 random ticks (age 0–15) and has **no light check**. At random tick speed 3 that is 72,000 × 3 / 4,096 / 16 = 3.30 blocks per plant and hour.
- **Soil:** It must be in `#supports_sugar_cane` (= `#substrate_overworld` + `#sand`, so mud too). A horizontal neighbour of the soil must hold water: a fluid in `#supports_sugar_cane_adjacently`, which includes flowing water.

## Experiments (Fabric 26.3)

| Scenario | Setup | Result |
|---|---|---|
| `cane-push-into-water`, first try | 8 canes 3 tall on mud, dust on top of the pistons | Only the piston next to the lever fired. **Dust lying on a piston does not switch it.** Fixed: dust on the stone behind the piston. |
| `cane-push-into-water` | Pistons at height 2 push the middle block toward a still-water channel with hoppers under it | 10 of 16 items in the channel. 6 on the ground: mostly on the cane's own mud (the top block falls straight down through the cane, which has no collision), one on a piston, one past the far wall. |
| `cane-top-push`, 3 runs | Pistons at height 3 push only the top block; far wall 3 high | **22 of 24** items in the channel. The 2 others flew sideways past a row end onto the end wall. |

So the farm harvests only the top block. A cane kept at 2 blocks regrows its top at the same rate (growth only needs the cell above free and a height below 3), and one push makes one item. That item goes into the channel, not onto the mud. No hopper under every plant is needed: a hopper costs about 8,500 on DonutSMP.

## Design

See the header of `examples/src/sugar-cane-farm.ts`.

- **Module:** 2 rows of 15 plants around a 2-lane channel that flows to gates in the middle.
- **Spacing:** Modules are 7 apart across the rows, and layers 6 apart in height.
- **Clock:** One torch clock with a torch tower, plus a 2-game-tick edge detector per layer.

## Runs of the farm (Fabric 26.3, 5 modules × 3 layers = 450 plants, 2 game hours)

| Run | Change | Paper/h | Finding |
|---|---|---:|---|
| 1 | Cane in the build | 206 | Only cane next to a source survived (4 of 5 plants gone). Cane placed before the channel water has flowed breaks at once. The test now plants the cane after 40 ticks. Build note: water first, then cane. |
| 2 | Planted after the water | 903 | 35 loose items, most on the far row's mud: with a one-lane channel, a pushed cane often flies over it and falls through the other row's cane. |
| 3 | **Two-lane channel** (modules 7 apart) | **1,297** after start-up | All 450 plants alive. Only 2–3 items lost at a time, the rest in transit. |

- **Start-up:** In run 3 no paper came for the first 25,000 ticks (21 min), while the crafter filled its three slots to 64. After that it ran at 1,215–1,365 per 0.2 h.
- **Rate:** 1,297 paper/h is **2.88 cane per plant and hour**, 87 % of the model's 3.30. Two causes are known: about 2.5 % of the items are lost, and the piston head blocks the growth cell for a few ticks per pulse. The rest of the gap is not explained.
- **Server load:** 5.4 ms per tick for the whole test (farm, hub, fake player), against 1.2 ms in run 1, when 80 % of the canes were gone.
- **Growth measured outside the test frame:** Not usable. Random ticks only happen near a player; a forceloaded area far away barely grew, and leftovers of the farm kept running.
