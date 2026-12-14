# Production planner

The [carving hub](pumpkin-carving-hub-v2.md) sets the limit for a fixed player station.
Its working layout delivers two products through a shared return.
The [name tag hub](../../examples/src/name-tag-hub.ts) tests shared input limits.
The [crafter](../COMPONENTS.md) tests a new line assembled from a recipe.

| Choice | Reference | What to compare |
|---|---|---|
| Feed | One vanilla hopper moves 9,000 items/h. | Stock per service and time to fill a batch |
| Trigger | `Crafter` fires on a full grid. The chest recipe measured 1,127 chests/h on Fabric. | Lock the input hopper with a lever between runs |
| Collection | One hopper takes the result from the crafter. | Direct docking or a shared hopper route |
| Layout | The hub uses a fixed control tile. | Compare horizontal and stacked lines with reachable supply and output |
| Packing | A single loader takes 9,000 items/h. The fast loader takes two inputs. | Loose inventory or full boxes per visit |

Use the four stone to four stone bricks recipe to test equal input and output rates.
Compare two supply layouts before running a longer test. Count only items in the final containers.
The target is one hopper of production per line with no clocks while idle.

[Fabric comparison](../experiments/production-planner.md): the compact pair delivers 18,000 bricks/h with 50 blocks.
