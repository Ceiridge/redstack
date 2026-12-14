# Farm automation on Fabric 26.3

## Did the hub lose pumpkins?

`hub2-cycle-idle` and `hub2-cycle-full` each expected all 16,384 pumpkins in storage.
The first sample found 15,616. The next sample found all 16,384.
Hypothesis: the intake still carried the missing 12 stacks.

I ran the idle setup with a sample every 150 ticks.
I counted pumpkins in the same containers as the production test.

| Ticks after setup | Pumpkins in storage |
|---:|---:|
| 0 | 15,616 |
| 151 | 15,840 |
| 302 | 16,336 |
| 453 | 16,384 |
| 1,501 | 16,384 |

The ring needed more time to drain. The two stock tests now wait 600 ticks before the first sample.
Both held exactly 16,384 pumpkins throughout. With full output the player carved only the 32 pumpkins in the offhand.
Cold start still tests the machine with items in transit.

All eleven `hub2-cycle-*` cases passed. The operator opened the three chests in each of three runs.
Both recovery tests checked 25 chunks. Each shift produced 750 carvings and 3,000 seeds.
The output chest held 1,728 packed seeds before service and 3,456 after the next shift.
The tests accounted for all 110 boxes at each boundary.

## Did the shuttle lose a quarter of its harvest?

The first test counted 601 items from 840 plants after 2,401 ticks.
Fabric still saw 241 items on the ground. Several stacks waited over the intake hopper.
The small field had the opposite problem: 86 items from 84 plants.

I sampled the large dirt field every 400 ticks without random growth.
I counted cane and paper together because three cane make three paper.

| Tick | Total stock |
|---:|---:|
| 0 | 3 |
| 2,406 | 603 |
| 3,208 | 701 |
| 4,010 | 803 |
| 4,411 | 829 |
| 4,801 | 828 |

The crafter started with three cane. The hopper moved about 50 items per 400 ticks after its initial fill.
The last inventory count can miss items in transit. Fabric found 13 items on the ground at the end.
The test now subtracts the starting stock. The large field gets 4,800 ticks to drain.
The minimum stays at 95% of the plants. The maximum stays at one top per plant.

| Field | Net items in one run | Plants |
|---|---:|---:|
| 6 × 1 | 82 | 84 |
| 6 × 2 | 163 | 168 |
| 20 × 3 on dirt | 819 | 840 |
| 20 × 3 on mud | 817 | 840 |

These are checks of one harvest. See [the growth runs](sugar-cane-shuttle.md) for paper per hour.

## Can a stalled loader pass?

The station counts production in the hoppers and loader as well as the final chest.
Each generated smoker test now checks the chest separately. Each delivered box must contain 1,728 blocks.
The smallest candidate runs for two hours so it can fill a box.

The first compact station with 40 smokers delivered one box at the sample at tick 42,007.
The chest held that one box through tick 72,001.
The rate calculation put the box at the start of the measurement window and reported zero.
If the next two samples show no rise, the calculation now keeps the starting count.
The check uses actual counts in the chest regardless of the rate.

## Which smoker station uses less server time per block?

The [smoker search](../OPTIMIZATION.md#check-variants-first) checked 15 builds.
The frame, footprint, block and rate limits left two compact stations.
I ran each twice on the same local server. Each run lasted one game hour.
The production rate uses the last half hour. The delivery count covers the whole run.

| Smokers | Floor area | Build blocks | Model /h | Production /h in both runs | Blocks in full boxes per run | ms/tick in each run |
|---:|---:|---:|---:|---:|---:|---:|
| 40 | 171 | 946 | 3,200 | 3,200.44 | 1,728 | 0.365 and 0.321 |
| 80 | 361 | 1,792 | 6,400 | 6,400.89 | 5,184 | 0.548 and 0.516 |

The larger station produced twice as much for less than twice the server time in both runs.
The smaller station used less floor space and less server time per tick.
Both stayed on the Pareto frontier. Neither won on every measure.
These timings apply to the local Fabric server.

## Other checks

All three 20-smoker layouts recovered 1,280 kelp from the return path without spills.
The short factory run produced 1,883 dried kelp blocks. The deck chest received 1,728 of them.
The name tag hub held 13,824 tags in its four full double chests without spills.
