# Raw cane: collection and growth

[Design and comparison](../designs/cane-harvest.md) · [Farm and scenarios](../../examples/src/cane-harvest.ts)

## How much growth does a sweep discard?

Hypothesis: even with perfect collection, a shared sweep costs growth.
Each plant needs 16 random ticks for the middle block and 16 more for the top.
When the first top appears, a neighbor can already have a middle block with age 15.
The sweep cuts that block and loses its 15 ticks. A plant with only a root keeps its age.

The [seeded unit test](../../examples/src/cane-harvest.test.ts) assigns two million tip hits per width.
It counts the cuts after each sweep and divides by the ideal yield of 125,000.
This model assumes instant harvest. It omits simultaneous hits and redstone delay.

| Plants | Share of ideal yield in the simulation | Flow factor |
|---|---:|---:|
| 1 | 100% | 1 |
| 2 | 83.33% | 0.83 |
| 3 | 78.25% | 0.78 |
| 4–13 | 75.36–76.34% | 0.76 |

The flow model multiplies the growth rate in the selected environment by this factor.
The factor is an estimate. It does not measure collection loss.

## Known inputs on Fabric 26.3

Each test starts with one cane per mud block and random ticks off.
After the start pulse settles, the test sets the two upper blocks in one frozen tick.
The backend samples the chest every 40 requested ticks. The table gives actual ticks.

| Scenario suffix | Input | First sample with all drops | Chest at tick 321 |
|---|---:|---:|---:|
| `burst-6` | 12 | 164 | 12 |
| `burst-13` | 26 | 246 | 26 |
| `far-13` | 2 at the far sensor | 82 | 2 |
| `pause-13` | 26 after switching back to pause | No harvest | 0 |
| `restart-13` | 26 while paused for 300 requested ticks | 246 | 26 |

Both bursts delivered 100%. The fixed 321-tick window gives 0.75 and 1.62 cane/s at 20 ticks/s.
These are burst rates. No test left loose items or backed-up hoppers.
The pause and restart tests use a player to switch the lever.
The restart test plants the upper blocks while paused. It waits before it switches the lever back.
The mc-tick backend skipped the setup because it lacks `set` actions.

## Natural growth on Fabric 26.3

Each size ran three times at random tick speed 3 on 2026-12-14.
Each run lasted five game hours with a player nearby.
The first hour warmed up the row. The backend sampled the chest every 18,000 requested ticks.
Values show the mean and sample standard deviation across runs.

| Plants | Model cane/h | Measured cane/h | Cane per plant per hour | Whole server ms/tick |
|---|---:|---:|---:|---:|
| 6 | 15.03 | 14.25 ± 0.43 | 2.38 | 0.127 ± 0.012 |
| 13 | 32.56 | 31.92 ± 2.90 | 2.46 | 0.139 ± 0.022 |

After warm-up the six-plant row added 58, 55 and 58 cane.
The larger row added 120, 122 and 142.
The backend adjusts for items in transit at the start of measurement.
It credited 141 of the last 142 cane to the measured window.
Both means passed `matches-flow-model` at 10% tolerance. No hopper backed up.
The timings include the player and the test world. There was no idle control.

The larger row delivered about half a stack per hour.
The shuttle did better at 3.15 per plant.
The age simulation explains why full collection alone cannot reach that rate.
The tests cover one row per site. They do not measure stacked rows or behavior at full storage.

## Reproduce

Run the [managed Fabric server](../../packages/backend-fabric/README.md) with its local settings.
Use the module directly:

```sh
pnpm build
node --test examples/dist/cane-harvest.test.js
node --env-file=../redstack-server/.env apps/cli/dist/main.js test examples/dist/cane-harvest.js
```

The CLI saves each report in `out/reports/cane-harvest-*.report.json`.
