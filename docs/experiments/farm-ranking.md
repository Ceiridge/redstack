# Which farm pays most on DonutSMP? (2026-12-07)

This page ranks candidate farms by profit per hour, build cost and build effort.

- **Prices:** Captured on 2026-12-07: 1,446 worths, the orders of 444 items, and their price ladders.
- **Recipes:** Game data 26.3, including the mechanics catalogue.
- **Purchase price:** The top order, but at least what a seller gets elsewhere (docs/ECONOMY.md).
- **Rates:** Computed from the 26.3 game code (`javap`), not measured. Random tick speed 3 is assumed; Donut's value is unknown.

## Where the market absorbs volume (order ladders)

| Product | Shop worth (unlimited) | Orders: price and volume |
|---|---:|---|
| Paper | none | **21.5 M at ≥ 353** |
| Pumpkin | 72 | 192.8 M at ≥ 69 |
| Bone / bone meal | – / 3 | 100.6 M at ≥ 167 / 104.6 M at ≥ 58 |
| Gold nugget | 1.5 | 14.8 M at ≥ 235 |
| Kelp | 24 | 12.6 M at ≥ 41 |
| Iron ingot / nugget | 15 / 1.5 | 3.2 M at ≥ 1,000 / 2.1 M at ≥ 173 |
| Sugar cane | 60 | 3.7 M at ≥ 286 |
| Name tag | **600** | – (the shop takes any amount) |

## Candidates, per unit

The bone value has no farm behind it here: skeletons need a spawner.

| Farm unit | Rate (game code) | Value per item | $/h per unit | Build cost per unit | Effort |
|---|---|---:|---:|---:|---|
| **Sugar cane plant → paper (crafter)** | 3.30 cane/h (16 random ticks per block, no light needed) | 353–392 (paper orders) | **about 1,220** | piston about 2,000 (or a flying machine for a whole row) | Low: sand, water, pistons, clock. Stackable. |
| … paper into name tags (hub), nugget bought at 112 | the same | 488 (600 − 112) | about 1,610 | plus the hub | The hub is already designed |
| Kelp column | 7.4 kelp/h (14 % per random tick) | 41–45 (orders) | about 320 | observer + piston about 5,400 | Medium |
| Pumpkin stem (Lines layout) | 5.3/h | 69–77 (orders) / 96 (seeds) | about 500 | about 11,000 (hopper 8,500) | Medium |
| Bamboo stalk | 17.6/h (1 in 3 per random tick) | about 13 | about 230 | piston | Low |
| Cactus column | 2.8/h (measured survival 0.84) | 60 | about 170 | small | Low |
| Iron golem cell (3 villagers + zombie) | ≤ 450 ingots/h (upper bound from code) | 1,000–1,550 | ≤ 450,000–700,000 | small | **High:** cure a zombie villager, breed, beds, sleep cycle |

## Built: sugar cane → paper (2026-12-07)

Measured on Fabric with 5 modules × 3 layers, 450 plants:
- **Output:** 1,297 paper/h after start-up, which is 2.88 cane per plant and hour (87 % of the model).
- **Value:** About 480,000 $/h at 370 per paper (orders), or 630,000 $/h in the name tag hub.

See [sugar-cane-farm.md](sugar-cane-farm.md).

## Result

Sugar cane turned into paper by a crafter brings the most per unit of building effort:

- **Value:** About 1,220 $/h per plant, against 60 for cane sold to the shop. The paper orders take 21.5 million at ≥ 353.
- **No light:** The plants need none, so layers stack tightly. There are no mobs and no villagers.
- **Example:** 800 plants make about 2,640 paper per hour, worth about 1.0 M $/h. Build cost with one piston per plant is about 1.6 M $, paid back in about 2 hours of running. Flying machines would make it cheaper.
- **Name-tag hub:** Fed with this paper, it turns each paper into 488 instead of 370, with no limit on sales.

To check in game before building big:
- **Growth rate:** Donut's random tick speed and growth modifiers are unknown. Measure 50 plants for an hour.
- **Pistons:** Whether pistons breaking cane are allowed and work the same.
