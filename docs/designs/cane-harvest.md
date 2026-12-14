# Raw sugar cane: compact harvest

## Survey

The target is **3.15 cane per plant per hour** in a small stationary farm.
The [honey shuttle](../experiments/sugar-cane-shuttle.md) delivered the equivalent of that rate as paper.
Its 840 plants gave 2,646 paper/h over three hours on Fabric at 0.61 ms/tick.
The earlier [stationary farm](../experiments/sugar-cane-farm.md) reached 2.88 per plant at 5.4 ms/tick for 450 plants.
Those are whole-server timings on different builds.

| Axis | Designs and evidence |
|---|---|
| Harvest | Break the middle block for two drops or push only the top for one. The [stationary probes](../experiments/sugar-cane-farm.md) caught 10/16 and 22/24 respectively in water. |
| Collection | [Pawfix](https://abfielder.com/Products/ProductDetails.php?id=3184) uses hopper carts under a flying machine. A stationary hopper can reach through 14/16-height mud. The [shuttle](../experiments/sugar-cane-shuttle.md) caught 94% in two-wide lanes versus 56% in single lanes in sweep tests. |
| Trigger | [Minecraft Wiki](https://minecraft.wiki/w/Tutorial:Sugar_cane_farming): clock or observer. A [community build](https://www.reddit.com/r/Minecraft/comments/5j74u5/compact_observer_based_sugarcane_farm/) uses 16 observers and 16 pistons. The shuttle uses six of each for 840 plants. |
| Layout | The [earlier survey](sugar-cane.md) gives 80% crop coverage for a grid before machinery. The two built farms reached 29% and 31% per layer. |
| Processing | Keep the cane. Both benchmarks craft three cane into three paper. The 1:1 conversion permits a per-plant comparison. |

[SugarCaneBlock](../experiments/sugar-cane-farm.md) needs 16 random ticks for each new block.
At speed 3 the limit is 72,000 × 3 / (4,096 × 16) = 3.296 cane/h per plant.
Check the share that reaches storage with known inputs before measuring random growth.

## Candidate: one enclosed row

The site target is half a stack of raw cane per hour.
At 76% growth efficiency that takes 13 plants. One hopper line can carry 9,000 items/h at vanilla settings.
One chest holds 1,728 cane. All plants share that line, the chest and one control.

Each observer watches the third block from the glass side.
Dust carries the signal to an eight-game-tick repeater at the west end.
A second observer watches the repeater. Each edge sends a two-tick pulse down the opposite side.
The pistons cut the middle blocks. Glass keeps both drops over the mud.
The relay and the first turn take two dust positions. The last 13 positions reach the pistons.

Build the water channel before planting the cane.
The lever starts powered. It holds the repeater high so growth cannot trigger a sweep.
Switch it off to run. The falling edge harvests cane that grew during the pause.
Power it again to finish a sweep and pause. Empty the chest before it fills.

## Static comparison

`redstack compare` uses one unit per item bought or sold here.
This measures build effort in items. Water costs zero. The [model](../experiments/cane-harvest.md) discounts incomplete growth.

| Plants | Blocks | X × Y × Z | Footprint | Build units | Units/plant | Estimated cane or units/h | Build units per cane/h |
|---:|---:|---|---:|---:|---:|---:|---:|
| 6 | 121 | 8 × 6 × 6 | 48 | 115 | 19.17 | 15.03 | 7.65 |
| 13 | 240 | 15 × 6 × 6 | 90 | 227 | 17.46 | 32.56 | 6.97 |

Use `examples/dist/cane-harvest.js#small` and `examples/dist/cane-harvest.js` as the two targets.
For `--prices`, set `buy` and `sell` to 1 for each item in the bill of materials.
The [Fabric results](../experiments/cane-harvest.md) count only cane in the chest.
