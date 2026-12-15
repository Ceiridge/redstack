# Design brief: sugar cane farm (2026-12-07)

This brief follows AGENTS.md §3 step 0. It lists the known designs, the numbers that decide between them, and the
design to beat.

## What decides

- **Growth:** One block per 16 random ticks, no light check, at most 3 blocks tall. At random tick speed 3 this is
  3.30 blocks per plant and hour (game code). The rate per plant is the same in every design. Designs differ in
  three ways:
  - **Harvest timing:** It loses growth while a cane waits at full height.
  - **Collection:** What share of the harvest arrives.
  - **Cost and effort per plant:** These decide how many plants get built.
- **Value per plant:** About 3 × 370 = 1,100 $/h on DonutSMP (paper orders), more through name tags. So the
  build pays back within hours in any design. **Build effort per plant** is what limits the farm's size, then the
  cost.

## Known designs, by axis

| Axis | Options | Source |
|---|---|---|
| Harvest | Piston (+ observer) per plant; flying machine sweeping rows; TNT/zero-tick (not Java) | [Minecraft Wiki: sugar cane farming](https://minecraft.wiki/w/Tutorial:Sugar_cane_farming) |
| Collection | Water stream beside the row; hopper under mud (mud is 14/16 high); hopper minecart under the soil (pulls through a block); hopper row | Wiki; our `cane-top-push`, `mud-hopper-pumpkin` |
| Trigger | Observer per plant; clock; flying machine docks | Wiki |
| Pattern | Double row (2 cane per water); grid (4 cane per water, 80 % cane) | Wiki |

The community's standard for large farms is a flying machine over rows with hopper minecarts under the soil. The
wiki also names a "lossless" variant that pushes items to collection points.

## Candidates compared (DonutSMP prices, 2026-12-07)

| Candidate | Cane share of the area | Cost per plant | Blocks per plant | Basis |
|---|---:|---:|---:|---|
| v1: a piston per plant, items pushed into a two-wide channel | 29 % | ≈ 3,700 | ≈ 17 | Built and measured: 1,297 paper/h from 450 plants |
| Piston comb: one sticky piston pushes 11 slime blocks sideways | 46 % | ≈ 1,800 (slime 1,500 each) | – | Estimate |
| Flying machine along the rows, a hopper minecart line under each cane row | 67 % | ≈ 1,100–1,800 (rails 560, carts 9,000, unloaders) | – | Estimate; carts are entities, which Donut may limit |
| **Flying machine across the lines, items pushed into two-wide lanes (v2)** | 31 % | **≈ 980** (all parts) | **≈ 9** | Measured: 2,646 paper/h from 840 plants (3.15 per plant and hour) |

The grid pattern (80 %) needs collection hardware under every plant: a hopper (8,400) or a cart line. Effort and
cost per plant rise more than the area saves.

## Design to beat

v1 (our own, measured) and the wiki's flying machine with minecarts. v2 must deliver at least as much per plant as
v1 at a fraction of the effort.

## One account, five hours between visits (2026-12-14)

For a single AFK account, beat the six-hour Hard raid result of 2.65 M/h
at 18,900 per totem. At 430 per paper this takes over 6,164 paper/h.
Compare seven, eight and nine layers with 20 lines each. Share the two
clocks, streams and paper crafter. Allow five hours of output storage.
Reject a size if its steady inflow exceeds the crafter's 7,714 paper/h.
Include two cane placements per plant in the tall builds.

The original comparison is below. Compare the two selected builds with
`pnpm redstack compare "sugar-cane-shuttle#eight" "sugar-cane-shuttle#packed"`.

| Layers | Placements | Envelope | Model paper/h | At 430 each |
|---|---:|---|---:|---:|
| 7 | 21,306 | 81 × 69 × 19 | 6,174 | 2,654,820/h |
| 8 | 24,243 | 81 × 79 × 19 | 7,056 | 3,034,080/h |
| 9 | 27,176 | 81 × 87 × 19 | 7,714 | 3,317,143/h |

Seven leaves less than 0.2% margin. Nine feeds 7,938 cane/h to a single
crafter at 102.9% of capacity. Choose eight: 2,240 plants, one crafter
and 11 double chests. The model uses 3.15 per plant from the smaller farm.
Only the selected tall build has a [Fabric measurement](../experiments/sugar-cane-shuttle.md#eight-layers-at-one-afk-spot).

The tower missed the target with one collection at five hours: 28,662
paper, or 5,732/h. Compare `#eight` with `#packed`. The latter uses the
[sealed loader](../COMPONENTS.md) and a single output chest. One hopper
can feed 9,000/h. Supply 27 reusable empty boxes plus the one in place.
Require at least 18 full boxes at five hours (31,104 paper, 6,221/h).
Count neither the box being filled nor the buffer.

`#packed` delivered [19 boxes in each of three runs](../experiments/sugar-cane-shuttle.md#five-hours-with-a-sealed-loader).
It needs five more placements than the tower but saves 13 blocks of height.
The 81 × 66 × 19 build delivers 6,566.4 paper/h over five hours.
At 430 each that gives 2,823,552/h. This beats the six-hour raid result
by 6.5% at 18,900 per totem. Paper needs a price above 403.66
at full volume or at least 6,165 sales/h at 430 with no other buyer.

At 1,200 placements/h the paper build takes 20.21 hours. The raid takes 1.32.
For each design multiply its hourly margin by the time left after construction.
At constant prices the paper build catches up after about 239 to 310 hours
from the start of construction. This uses the six-hour raid deliveries at
18,500 to 18,900 per totem. It assumes free materials and no downtime.

## Result

v2 (`examples/src/sugar-cane-shuttle.ts`) beats v1 on every count: 3.15 instead of 2.88 cane per plant and hour,
about a quarter of the cost per plant, 6 pistons instead of 450, and a ninth of the server time. Details:
[experiments/sugar-cane-shuttle.md](../experiments/sugar-cane-shuttle.md).
