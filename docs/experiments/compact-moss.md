# Compact moss farm

The [farm](../../examples/src/compact-moss.ts) fits in a 10 × 10 × 10 cube, including the chest and clock.
The target was saleable bone meal per hour on that footprint. Only the output chest counts toward the rate.
The dispenser starts with 42 bone meal. Nothing enters the farm during measurement.

## How the bed pays for its seed

Four pistons push fresh stone into a bed above a permanent moss seed.
An upward-facing dispenser feeds the seed. An observer and a downward piston clear the vegetation above it.
Lava above waterlogged slabs replaces the stone after each push.
The gate releases water across the bed. Six hoppers collect the drops along its far edge.

Two composters process the harvest. A third composter stays at level 2 as a comparator reference.
Below 42 bone meal in the dispenser, the circuit locks the hopper that would divert meal into the chest.
The return line can then refill the dispenser. Once its signal reaches 2, the chest can receive surplus.
The farm needs no cart or player inventory for collection.

## What changed in the trials

- An isolated seed below a stone bed converted 15 stones on one application. Vegetation above the seed blocked the next application.
  The downward piston keeps this space clear.
- One early generator let slab water drain under the clock. Water destroyed its repeaters. The generator now has side walls and a floor.
- Bucket dispensers sometimes left water over the bed during the growth phase. Piston gates follow a signal level and do not remember the last pulse.
- The original drive extended beyond the bed. Moving the clock underneath reduced the footprint to 100 blocks.
  Three observers read the return repeaters. A fourth clock connection controls the water gate.
  These four intentional contacts account for the static crosstalk warnings.

## Choose the clock and composter count

Fabric 26.3, three runs per configuration. The table gives the mean and sample standard deviation over ticks 8,000–36,000.
The feed is the actual mixed moss harvest. Each run starts from an empty output chest.

| Working composters | Clock (game ticks) | Bone meal in output chest/h |
|---:|---:|---:|
| 1 | 184 | 326.6 ± 4.5 |
| 1 | 192 | 305.2 ± 14.2 |
| 1 | 196 | 306.0 ± 4.5 |
| 2 | 176 | 0 |
| 2 | 180 | 58.3 ± 11.6 |
| 2 | 184 | 325.7 ± 7.4 |

The 184-tick clock worked best in this comparison. Changing its period shifts both the push and flush times.
The two layouts at 184 ticks initially gave similar results. A longer measurement separated them:

| Working composters | Net chest gain/h, ticks 8,000–80,000 | Harvest left at the last tap |
|---:|---:|---|
| 1 | 308.7 ± 11.4 | 102–175 items at the end of each run |
| 2 | 324.3 ± 6.0 | No hopper backlog reported |

The export uses two working composters. Each takes three collection hoppers. Both fit under the original bed.
These measurements compare the tested layouts. They do not prove a global maximum.

Three more runs on the exported layout gave 322.3 ± 3.5/h. Across all six runs the result was **323.3 ± 4.5 bone meal/h**.
Each run measured one game hour after warm-up. Some drops stayed loose at the sample boundary. Only items in the output chest count.
In six separate reserve runs, every sample held 40–43 bone meal in the dispenser. The six final counts were 42, 41, 40, 42, 42 and 41.
The stopped farm delivered 0/h after the harvest drained. After a stop and restart, three runs delivered 323.3 ± 10.3/h.

## Run the tests

```sh
corepack pnpm test:game compact-moss compact-moss-single compact-moss-reserve compact-moss-stopped compact-moss-restart
```

The output and reserve tests use separate placements so their item counts cannot be confused.
The reserve test counts only the seed dispenser. The restart test uses strict placement and stops the clock mid-cycle.
Inspect the samples in `out/reports/` to see the stock and the chest deliveries.
