# Check the processing targets on Fabric

## Question

Can a fixed row sustain the rates in the [workshop plan](../WORKSHOP.md)?
Can one blocked lane stop the row without spilling its product?

## Setup

The [row tests](../designs/multi-craft.md) use Minecraft Java 26.3 on Fabric.
Each test fills the upper chests. The grid already holds one of each ingredient in its slot.
The test waits for the feeds to fill. Then it measures delivery over 128 clock periods.
Server time includes the test world. It is not the marginal cost of a lane.

| Product | Lanes | Model/h | Fabric/h | ms/tick | Blocks |
|---|---:|---:|---:|---:|---:|
| Name tags | 1 | 4,500 | 4,511.0 | 0.948 | 152 |
| Name tags | 2 | 9,000 | 9,022.0 | 1.241 | 274 |
| Name tags | 4 | 18,000 | 17,938.3 | 1.116 | 518 |
| Iron nuggets | 2 | 16,200 | 16,187.5 | 0.283 | 143 |

These are short deterministic trials. The sampling window can include one extra batch.
The two-lane tag row delivered zero with one input empty. It resumed at 9,022/h after refill.
With the far chest full it stopped at the output threshold. It resumed at 8,986/h after collection.
The inputs accumulated stock as intended. No test found items on the ground.

## Replay the exported files

```sh
pnpm run server start ../redstack-server
pnpm redstack release craft:name_tag@iron_nugget+paper~2 --settle --data-version 4790 --server-dir ../redstack-server -o out/validation-craft-name_tag-iron_nugget-paper-2
pnpm redstack release craft:iron_nugget --settle --data-version 4790 --server-dir ../redstack-server -o out/validation-craft-iron_nugget
pnpm redstack release craft:pumpkin_seeds --settle --data-version 4790 --server-dir ../redstack-server -o out/validation-craft-pumpkin_seeds
pnpm redstack release cane-harvest cane-harvest-burst-13 cane-harvest-far-13 cane-harvest-pause-13 cane-harvest-restart-13 cane-harvest-growth-13 --settle --data-version 4790 -o out/validation-cane-harvest
pnpm run server stop ../redstack-server
```

| Settled file | Passing scenarios | Production per hour |
|---|---:|---:|
| Two tag lanes | 20 | 9,022.0 tags |
| One nugget lane | 12 | 8,093.8 nuggets |
| One pumpkin seed lane | 12 | 8,003.5 seeds |
| Thirteen cane plants | 5 | 30.33 ± 0.95 cane |

The row scenarios include a chunk reload and server restart.
The [cane tests](cane-harvest.md) use three growth runs and four separate harvest checks.
Only the natural growth trial measures hourly production.

## Conclusion

One nugget lane produces enough for one tag lane. Two tag lanes at full speed need a second nugget lane.
The shuttle needs only 2,646 tags/h. At that rate the two recipes use 0.915 machine-hours in total.
They still need two different setups.

The single seed lane confirms the design rate of 8,000 seeds/h.
The [seven-lane study](../DISCOVERY.md#example-pumpkin-seeds) still needs a test of the combined harvest and distribution system.
