# Design brief: one operator tile

The design to beat is the hand-built [carving hub console](../experiments/carving-hub-v2.md#fitting-the-stock-and-console).
One player can throw stock and click the lever and chests from one tile.
Its first chest aim hit a frame. The final design needs specific click points.
The new console must find a usable tile and place the equipment around it.

| Axis | Known design and evidence | Constraint |
|---|---|---|
| Harvest | The player brings loose stacks. [BulkIntake](../../packages/stdlib/src/bulk-stock.ts) models a rate but places zero blocks. | Build a receiver. Treat human supply as an estimate. |
| Collection | [Hopper study](kelp-smoker-station.md#what-decides-263-game-code-javap-on-the-server-jar): 5 slots and 1 item per 8 game ticks on vanilla. The game removes loose items after 6,000 ticks. | Keep throws small. Keep the receiver out of pickup range. |
| Trigger | [Hopper locking](https://minecraft.wiki/w/Hopper#Redstone_component): power stops the hopper itself. Another hopper can still pull from below. | Power a side support with a lever. Keep the cell below the receiver empty. |
| Layout | [Core access check](../../packages/core/src/operator.ts): 4.5 blocks of reach from eye height 1.62. The [hub](../../examples/src/pumpkin-carving-hub-v2.ts) fixes the control tile and three chest aims. | Search for a connected path with two air cells above each floor block. Leave the chest face free of frames. |
| Processing | [CompostCell](../../packages/stdlib/src/composting.ts): 729 ± 20 bone meal/h for moss on Fabric in three runs. [Dropper lift](../experiments/carving-hub-v2.md): all 25 boxes in five bursts. | Test the combined route separately. Neither result measures the new station. |

## Candidates

Compare a corner with an opposite-side counter at the same supply rate.
Try different tiles and lever sides. Fit the chest within reach.
Route the return from the machine for each placement.
Compare the built footprint and hopper count with the walk from the entrance.
Then repeat with a narrower room. A static ray cannot prove a throw.

## Static comparison

The [layout test](../../packages/stdlib/src/console-layout.test.ts) checks both arrangements.

| Counter | Box | Footprint | Blocks | Model output/h | Build cost | Profit/h |
|---|---|---:|---:|---:|---:|---:|
| Opposite | 7 × 8 × 4 | 28 | 49 | 500 bone meal | 24,353 | −268,320 |
| Corner | 5 × 8 × 6 | 30 | 49 | 500 bone meal | 24,353 | −268,320 |

The default local Donut sheet gives a net cost of 536.64 per bone meal before construction.
Use surplus pies for the trial. Buying them loses money at these prices.
The supply estimate is 3,500 pies/h. `compostChances` gives pumpkin pie a chance of 1 in 26.3.
The opposite counter wins on footprint. The corner fits the five-wide room.
See [operator console](../OPERATOR-CONSOLE.md) for limits and game checks.
