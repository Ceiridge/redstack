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

## Result

v2 (`examples/src/sugar-cane-shuttle.ts`) beats v1 on every count: 3.15 instead of 2.88 cane per plant and hour,
about a quarter of the cost per plant, 6 pistons instead of 450, and a ninth of the server time. Details:
[experiments/sugar-cane-shuttle.md](../experiments/sugar-cane-shuttle.md).
