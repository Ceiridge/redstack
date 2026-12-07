# A pumpkin farm

Why pumpkins: DonutSMP prices captured on 2026-12-07 give pumpkins a worth of 72. The top order pays 77, and the orders still take 94 million. Code: `examples/src/pumpkin-experiments.ts`.

## Mechanics from the 26.3 game code

Read from the unobfuscated server jar (`javap`), not from the wiki.

- **Light:** `StemBlock.randomTick` grows only with raw brightness ≥ 9 at the stem.
- **Growth chance:** One chance per random tick is `1 / (int(25 / f) + 1)`, with `f` from `CropBlock.getGrowthSpeed`:
  - f starts at 1.
  - The farmland under the stem adds 3 when it is moist, else 1.
  - Each of the 8 cells around it adds a quarter of that.
  - f is halved if the same crop is diagonal to the stem, or beside it on both axes.
- **Fruit:** A ripe stem (age 7) uses the same chance to try one random horizontal side. The side must be air, and the block under it must be `#supports_pumpkin_stem_fruit`, which is `#substrate_overworld` (dirt, mud, moss, grass) or farmland. Farmland under a pumpkin turns to dirt: `#maintains_farmland` lists stems and fence gates, not pumpkins.
- **Collection:** A hopper block under a full block does not pull items, except under beehives (`#does_not_block_hoppers`). A hopper minecart is not grid-aligned, so it does.
- **Shears:** A dispenser with shears harvests beehives and shears entities, nothing else (`ShearsDispenseItemBehavior`). Carving a pumpkin needs a player.

## Experiments (Fabric 26.3)

| Scenario | Setup | Result |
|---|---|---|
| `dispenser-shears-pumpkin` | Dispenser with shears facing a pumpkin, fired twice | No seeds, the shears stayed in the dispenser. As the code says: no carving. |
| `piston-breaks-pumpkin` | Piston above a pumpkin pushes down; hopper minecart on a rail under the pumpkin's dirt, over a hopper and a chest | The pumpkin broke. Its item was in the chest within 50 ticks, nothing on the ground. |
| `mud-hopper-pumpkin` | The same on **mud** (14/16 tall, valid fruit soil) with a plain hopper under it | The pumpkin broke. The hopper collected it through the mud, nothing on the ground. **No minecarts needed.** |

So the value of a pumpkin is 72 (worth) or 77 (orders). Without a player, the best route is a crafter making 4 seeds (worth 24 each), so 96. Carving (144 plus 4 seeds) needs a player.

## Layout options (computed, not measured)

Random ticks per block at speed 3: 72,000 × 3 / 4,096 = 52.7 per hour.

| Layout | f | Chance | Free sides | Pumpkins per stem and hour |
|---|---:|---:|---:|---:|
| Row of stems, fruit cells on both sides (dirt) | 5.5 | 1/5 | 2 | 5.3 |
| One stem, one fruit cell, the rest farmland | 9.25 | 1/3 | 1 | 4.4 |
| Grid: stems at (even, even), fruit cells at (odd, even) and (even, odd), farmland at (odd, odd) | 7.0 | 1/4 | 4 | **13.2** |

- **Grid:** Fruit cells are shared by two stems, so there are 2 fruit cells per stem.
- **Hydration:** A water source at farmland height replaces one corner farmland. Its 4 stems then have f = 6.25, which gives a chance of 1/5. One source keeps farmland moist 4 blocks around.
- **Light:** A light block over each corner farmland gives the stems light 12.

## Cost per stem (prices of 2026-12-07)

Buy prices are the top orders: hopper 8,500, observer 3,400, piston 2,000, glowstone 2,100, redstone 151. A crafter turns each pumpkin into 4 seeds (worth 24), so a pumpkin is worth 96.

| Layout | Pumpkins per stem and hour | Hoppers | Observers | Cost per stem | Payback |
|---|---:|---:|---:|---:|---:|
| Grid, mud fruit cells, hoppers under every cell | 13.2 | 4 | 1 | about 42K | 33 h |
| Rows, fruit cells shared along the row, farmland rows between | 8.2 | 2 | 1 | about 22K | 28 h |
| **Lines:** stem rows and mud rows alternate; each mud cell serves the stems on both sides; one hopper line under each mud row; pistons on a clock | 5.3 | 1 | 0 | about 11K | **21 h** |

Notes on the Lines layout:
- **Growth:** Stems in a row see farmland on one axis only, so f = 5.5 and the chance is 1/5. The 2 mud sides are free.
- **Clock instead of observers:** A clock every 20 s fires all pistons. A pumpkin waits 10 s on average, against about 680 s between pumpkins of one stem: about 1.5 % less.
- **Water:** It goes into mud rows at soil height, which costs about 3 % of the fruit cells. It is contained by farmland and mud and stays over the hopper line.

## Open

- Measure the rate per stem in game (random ticks: several runs, hours of game time).
