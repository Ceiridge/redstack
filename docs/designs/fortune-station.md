# Fortune station

The target is two hours of placed ore at one player position. Beat a 64-block offhand stack without a second player.

| Choice | Source | Limit or test |
|---|---|---|
| Mine placed ore | Java 26.3 `ApplyBonusCount.OreDrops` and block loot tables | Fortune III gives 2.2 diamonds or 6 dust per ore on average. No Silk Touch. |
| Hold both buttons | `Minecraft.startUseItem`, `MultiPlayerGameMode.continueDestroyBlock` | Four ticks between uses and five ticks of break delay. Carpet handles simultaneous actions separately. Measure the complete cycle. |
| Repair | `DropExperienceBlock`, `RedStoneOreBlock`, `mending.json` | Diamond gives 3–7 XP and redstone gives 1–5. Mending repairs two points per XP. Metal ores need external repair. |
| Restock | `Inventory.getSlotWithRemainingSpace`, [box washer](box-washer.md) | After the selected slot the game tries the matching offhand stack. Request one ore per placement. An empty offhand cannot catch up. |
| Stop | [box washer](box-washer.md) versus retracting the target | A feed lock alone leaves the player mining the back wall. Remove the placement face when stock runs out. |
| Collect | [Stream tests](../experiments/water-streams.md), `ChestTower` | A single hopper moves 9,000 items/h. At 7,200 ore/h dust needs at least five lanes and 25 double chests for two hours. Keep XP within reach. |

## Build comparison

```sh
pnpm redstack compare fortune-station fortune-station#short fortune-station#diamond --market out/donut-market-2026-12-15.csv --top
```

The [Fabric trials](../experiments/fortune-station.md) set the cycle times. All versions share the same four drains and player position.
The redstone version uses Efficiency III to keep the dust below their combined limit of 36,000 items/h.
The diamond version uses Efficiency V. It has more input space and fewer output chests.

| Module | Blocks | Dig out | Ore/h | Expected items/h | Priced materials only |
|---|---:|---|---:|---:|---:|
| `fortune-station#short` | 196 | 11 × 21 × 6 | 3,857 | 23,143 dust | 273,833 |
| `fortune-station` | 304 | 11 × 38 × 6 | 3,857 | 23,143 dust | 485,283 |
| `fortune-station#diamond` | 219 | 11 × 27 × 6 | 6,750 | 14,850 diamonds | 298,855 |

The sheet lacks purchase prices for polished deepslate, redstone dust and waxed cut copper.
The material totals omit those items and the pick.

## Folded storage

The height to beat is 38 blocks for two hours of dust and 27 for diamonds.
Keep the tested cell, four drains, stop circuit and loose output.
The [stock bank](../../packages/stdlib/src/bulk-stock.ts) puts its chests above one horizontal feed.
Use that layout with one tap per double chest. Keep the final tap away from the firing wire.
The [chest tower](../../packages/stdlib/src/storage.ts) uses two hoppers per level.
Let each hopper feed a separate double chest sideways instead. The next hopper pulls from the other half one block lower.
Compare two, three and four shelves per lane. One double chest holds 3,456 loose drops.
Nine-to-one crafting would reduce storage further but change the delivered product and require four full-grid detectors.

```sh
pnpm redstack compare fortune-station#smallCube fortune-station#cube fortune-station#diamondCube --market out/donut-market-2026-12-15.csv --top
```

| Module | Shift | Blocks | Width × height × depth | Volume saved | Output chest space | Priced materials only |
|---|---|---:|---|---:|---:|---:|
| `fortune-station#smallCube` | 1 h dust | 156 | 10 × 9 × 8 | 48% | 34,560 | 156,511 |
| `fortune-station#cube` | 2 h dust | 192 | 10 × 11 × 8 | 65% | 62,208 | 237,975 |
| `fortune-station#diamondCube` | 2 h diamonds | 182 | 10 × 10 × 9 | 49% | 48,384 | 213,709 |

The footprint grows from 66 to 80 or 90 cells. The height falls by 12 to 27 blocks.
The dimensions include the walkway and space behind the piston.
The cutoff can stop the station before the last chest fills. Empty every arm before a shift.

## Operate

1. Install the hopper minecart before enclosing the cell. Find the four hoppers below the slab and ore.
2. Put an unpowered powered rail on the southeast hopper. Dispense the cart down onto it. Remove the rail.
3. Use a sticky piston to push an open oak trapdoor west into the cart cell. Face the trapdoor west. Retract it.
4. Repeat toward the north with a north-facing trapdoor. Remove the temporary blocks. Keep the cart still.
5. Leave air behind the moving target for the full reach of the pick. Keep the lever on to park.
6. Empty the output chests. Load only one type of deepslate ore above the lever.
   On a cube, fill the top row from the lever end first.
   Use 6,000 redstone ore per hour or 8,000 diamond ore per hour for a reserve. Wait ten seconds.
7. Start with full hunger and saturation. Hold 64 matching ore in the offhand.
   Equip a netherite pick with Fortune III, Unbreaking III and Mending.
   Use Efficiency III for redstone or V for diamond. Avoid Haste and other damaged Mending gear.
8. Turn the lever off. Stand centered on the copper tile under the dropper.
   Face east at pitch 0.45° just above the slab. Place one ore. Hold use and attack together.
9. Check the first breaks. The offhand count must recover after each placement.
   If the count keeps falling, release both buttons and park. Check the wire and the feed.
10. Release both buttons before leaving. Turn the lever on. Take the ladder down. Empty the lowest chests first.
    On a cube, follow the slab path around the base. Check both ends and both sides.
    Let the hoppers drain. Check the lower chests again before the next shift.

When stock runs out or either top chest backs up, the piston lifts the target.
The target returns automatically after a refill or after the chest drains.
Park before maintenance. Clear the placed block and any ore in the feeder before changing ore type.

## Donut example

Use the complete December 15 order book and compare the December 11 scan:

```sh
pnpm redstack find fortune-station fortune-station#diamond --market out/donut-market-2026-12-15.csv --capture "$captures/2026-12-15.jsonl" --previous "$captures/2026-12-11.jsonl"
```

The estimates use the highest bid plus 0.01 and 2% maker tax.
They exclude construction and the time to make diamond blocks.

| One stocked hour | Input cost | Sale | Expected margin | Observed market supply at the top bid |
|---|---:|---|---:|---:|
| 3,857 redstone ore | 503,609 | 23,142 dust at `/worth` 150 | 2,967,691 | 265.63 ore/h |
| 6,750 diamond ore | 127,372,569 | 1,650 blocks at 90,000 | 21,127,431 | 29.23 ore/h |

The station delivers loose diamonds. The block sale needs a separate crafting step.
The same batch of loose diamonds earns about 15.33 million after ore costs at the captured order prices.
At `/worth` alone it loses about 122 million.
The supply column covers all buyers over 78.68 hours. It does not predict personal fills.
