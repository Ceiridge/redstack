# Production planning on Fabric 26.3

## Why did the single lane deliver nothing?

The [stone brick line](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/stone-bricks.ts) had one feed lever per lane.
The two-lane build delivered 18,000 bricks/h. The single lane delivered zero.
The server logged a click in both tests. That log records the target, not the block the player hit.

Hypothesis: a frame or the output hopper blocked the click from `(0,-1,2)`.
I loaded 1,728 stone and aimed at the wall lever at `(-1,1,0)`.
I counted the stone left in the upper chest and the bricks in the lower chest after 401 ticks.

| Test | Stone left | Bricks delivered |
|---|---:|---:|
| Original position | 1,728 | 0 |
| Remove all frames | 1,728 | 0 |
| Also remove the output hopper at `(0,0,1)` | 1,677 | 0 |
| Restore all parts and click from `(-1,-1,2)` | 1,677 | 45 |

Without the hopper, the feed started and 48 bricks landed on the ground.
Moving the player west cleared the hopper rim and kept the collector in place.
The planner now uses the same aim point as the Fabric player.
It checks the ray against the rim and the opening in the hopper.
The single lane needs one more floor block. The outside dimensions stay the same.

## Compare the built lines

Each production test ran for 12,001 ticks. The rate excludes the first 400 ticks.
The model uses one input hopper per lane. Four stone make four bricks.
The measured rate counts bricks in the output chests only.
Build costs come from `redstack compare`. Each timing describes one local run.

| Layout | Blocks | Size | Build cost | Model /h | Fabric /h | ms/tick |
|---|---:|---|---:|---:|---:|---:|
| Single | 25 | 5 × 5 × 4 | 8,278 | 9,000 | 9,000 | 0.443 |
| Compact | 50 | 10 × 5 × 4 | 16,555 | 18,000 | 18,000 | 0.456 |
| Wide | 52 | 12 × 5 × 4 | 16,592 | 18,000 | 18,000 | 0.448 |

The compact line met the target with the fewest blocks.
The stacked version had no single position for all clicks.
The static checks flagged the feed levers beside the hoppers. Those levers lock the feeds.
The operator opened the chests on the single and compact lines.

On the compact line, idle and missing-input tests gave zero output.
After a refill the rate reached 17,987.6/h.
After a pause and after a chunk reload it reached 18,000/h.
After a server restart it reached 17,993.8/h. All 25 test chunks loaded.

## Check other machines

| Test | Fabric result |
|---|---|
| Smelter without coal, then a separate refill test | 0/h and 1,440.2 stone/h |
| Two name tag cells | 9,000.1 tags/h. The separate two-hour test filled the chests with 13,824 tags. |
| Name tag water route | Both drops sent 16 tags. All 32 reached storage in 801 ticks. |
| Compact smoker with 20 furnaces | The pocket held 6,400 kelp after 6,101 ticks. The lift delivered six boxes. The shaft delivered ten. |
| Whitelist at full speed and after restart | Both checks passed. No foreign item reached the product chest at any sample. |
| Single loader | 3 new full boxes in 42,001 ticks |
| Fast loader | 2 new full boxes in 14,201 ticks |

Each delivered box held 1,728 cobblestone.
The tests count the new boxes separately from the contents of the working box.
The [carving tests](farm-automation.md) also check the return path after a restart.

## Repeat the tests

Start the [local server](../../packages/backend-fabric/README.md).
Run the restart test last.

```sh
pnpm build
pnpm test:game smelter-without-coal smelter-refill-coal smelter
pnpm test:game whitelist-full-speed whitelist-restart shulker-loader fast-shulker-loader
pnpm redstack test name-tag-hub name-tag-hub-2 name-tag-hub-2-paused name-tag-hub-2-water
pnpm redstack test kelp-smoker-station kelp-station-pocket-compact-20 kelp-station-box-lift-compact-20 kelp-station-box-shaft-compact-20
pnpm redstack test examples/dist/tests/commission.js idle operator production resume without-stone refill-stone chunk-reload server-restart --server-dir ../redstack-server
```
