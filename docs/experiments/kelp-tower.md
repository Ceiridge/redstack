# Scale kelp production on one AFK site

> Removed from the examples: eight decks made 6,868 dried kelp blocks/h together, one module of the kelp factory version 2 makes 11,480 ([kelp-factory.md](kelp-factory.md)). The code and its scenarios are in commit ab857d4 (`git checkout ab857d4` to rerun the commands below).

## Reference: ulmic's 3,504-smoker processor

[3504 Smoker Dried Kelp Farm (Ultra Compact)](https://www.shulkr.com/schematics/bJre8HL0Nmdg/3504-smoker-dried-kelp-farm-ultra-compact) credits **ulmic** in the schematic.
The local file contains a processing plant. It contains no kelp plants.

| Counted in the file | Layout |
|---|---|
| 35 × 45 footprint, 30 blocks high | Six processing decks on a four-block pitch, with storage and packing above |
| 584 smokers per deck | Eight banks, each with adjacent rows of 36 and 37 smokers |
| 48 crafters | One per bank, each with two hoppers pointing into it |
| Four shulker filling stations | Three hoppers point into each box |
| 3,264 powered rails | The file contains no hopper minecart entities |

The sign quotes 2,522,880 kelp for one hour. This equals 3,504 busy vanilla smokers at 720 kelp/h each.
It describes the raw input needed to keep every smoker busy. It does not measure box deliveries.
The two hopper faces per crafter can supply at most `48 × 2 × 9,000 / 9 = 96,000` blocks/h at vanilla hopper speed.
The twelve box-filling hoppers can move at most 108,000 items/h before box changes.
These are bounds for those paths. Server settings, additional carts and other input paths can change them.

The [local reference test](../../examples/src/kelp-reference.test.ts) checks the geometry and hopper directions.
If the original file is absent, the test skips this check. The tower uses redstack components throughout.
To run the check, place `3504-smoker-dried-kelp-farm-ultra-compact.litematic` in `examples/benchmarks/` and run `pnpm test`.

## What the tower shares

The tower grows the kelp it processes.
One, four and eight decks occupy **the same 23 × 13 footprint**, including supplies and output.
Their heights are 16, 40 and 72 blocks. Each deck adds twelve smokers and one crafter.
All decks use the same harvest clock, lever, product collector, box loader and output chest.
The full tower uses 2,961 blocks instead of 3,136 for eight separate one-deck farms.
It uses more hoppers: 1,008 instead of 880. The vertical supply and collection lines account for that tradeoff.

- **Harvest:** each deck has three fertilized stems and two natural stems between them. Three collection lanes deliver raw kelp directly to three points along the smoker row.
- **Fuel and fertilizer:** two decks share three bone meal chests and one charcoal chest. Two hoppers pull from each double chest into separate buffers.
  A pair needs about 5,143 bone meal/h from each fertilizer chest. One hopper can supply 9,000/h.
- **Drying and crafting:** twelve smokers can dry 8,640 items/h. The hopper above one grid can accept 9,000 dried kelp/h.
- **Packing:** the tower crafts blocks on each deck before merging the output. The shared collector thus transports one ninth as many items.
  At eight decks the 28-tick clock models 6,857 finished blocks/h. One loader can accept 9,000 items/h.
  Eight decks are the largest tested configuration.

## Design changes tested on Fabric 26.3

1. **One crop outlet and one long smoker row:** the first deck made 720 blocks/h after warm-up.
   The inlet hopper filled while the far smokers waited. Giving each fertilized plant its own collection lane raised the one-deck rate to 960/h at 24 ticks.
2. **One straight supply column with sideways taps:** eight decks made only 740 blocks/h together.
   Raw inventory grew by 16,879/h. Only half the fertilizer fired and charcoal consumption barely exceeded one working deck.
   Lower hoppers could drain items intended for the sideways taps.
3. **Paired supplies:** in the isolated test the new double chest received 256 items with both branches empty.
   Each deck received exactly 128 items on both mc-tick and Fabric. Each deck has a local reserve beyond that split.
4. **Clock speed:** eight decks at 24 ticks used 72,010 bone meal/h. Raw inventory still grew by 2,946/h at full fuel consumption.
   Two separate cold runs each shipped five boxes in 95 minutes. Another run backed up at the loader and left loose items below the tower.
   The final clock requests less raw kelp than the smoker bank can process. Glass closes the gap behind the collecting hoppers.

## Shipments at 28 ticks

The earlier 84,000–114,001 tick window still included the end of the smoker warm-up.
One deck made 790 blocks/h while its raw stock grew by 619/h. Eight decks made 6,399 blocks/h while raw stock grew by 4,168/h.
The final production comparison runs from the first sample after tick 114,000 to the end of two game hours.

| Decks | Smokers | Model, blocks/h | Finished blocks/h | Local sprint, ms per game tick |
|---:|---:|---:|---:|---:|
| 1 | 12 | 857 | 860 | 0.200 |
| 4 | 48 | 3,429 | 3,434 | 0.541 |
| 8 | 96 | 6,857 | 6,868 | 0.948 |

These are individual scale runs. The eight-deck raw stock changed by −4.8 kelp/h in the final window.
The burners used 8,523 charcoal/h and the dispensers used 61,705 bone meal/h.
The local sprint times include backend polling. They do not predict public server TPS.

The cold tests start with stocked supplies and no kelp or product. One deck shipped its first full box by the sample at tick 180,030.
Eight decks shipped four boxes in 114,001 ticks (95 game minutes) in each of two runs.
That is **6,912 blocks in the output chest per run**. The first box appeared by tick 48,008 in both runs.
The master switch test used no fertilizer while stopped. After restart all decks together used 61,740 bone meal/h.

The separate refill run started with two boxes already in the output chest. Five new boxes arrived in 65 minutes.
The first of those arrived after one minute. It was nearly full when the measurement started.
To remove that starting credit, use the interval from the first new delivery to the last:

| Refill run sample | Game tick | Boxes in output chest | Packed blocks | Bone meal remaining | Charcoal remaining |
|---|---:|---:|---:|---:|---:|
| First new delivery | 1,201 | 3 | 5,184 | 113,637 | 56,087 |
| Last delivery | 75,663 | 7 | 12,096 | 49,809 | 47,607 |
| Difference | 74,462 | **4** | **6,912** | **63,828 used** | **8,480 used** |

Those four repeat deliveries give **6,683 packed blocks per game hour** over 62 minutes.
At shutdown the active box held 253 blocks. Another 13 were in transit. The line also held 27,662 raw kelp and 89 dried kelp.
None of this stock counts toward deliveries. These runs test a single tower on Fabric 26.3.
The backend found one loose item at a collection hopper at the end of each cold run and the refill run.
The measured delivery rates do not assume lossless collection.

## Operate the tower

1. Stock the marked double chests with bone meal or charcoal. For a precharged start, also fill the barrels in those columns.
2. Put empty shulker boxes in the marked barrel above the loader. The schematic includes the first empty box.
3. Release the powered lever to run all decks. Power the lever to stop harvesting. The smokers can finish their current stock.
4. Collect full boxes from the marked chest at the base. Refill each pair of decks at its double chests.

Each full bone meal chest holds 3,456 items. On a two-deck supply this covers about 40 minutes at the clock rate.
Downstream reserves extend the first fill. To run continuously, all twelve fertilizer chests together need about 61,700 bone meal/h.
If the loader runs out of boxes, refill the barrel and place one empty box at the filling position.

## Reproduce

```sh
pnpm build
pnpm test:game kelp-column-upper kelp-column-lower kelp-tower-stop kelp-tower-restart
pnpm test:game kelp-tower-1 kelp-tower-4 kelp-tower-8
pnpm test:game kelp-tower-delivery-1 kelp-tower-delivery kelp-tower-refill
node apps/cli/dist/main.js all examples/dist/kelp-tower.js -o out/kelp-tower-96-26.1.2.litematic --data-version 4790
```

The output report for each scenario is in `out/reports/`. Production tests count finished blocks in all inventories.
Delivery tests count finished blocks only in the final chest. They count bone meal and charcoal across supplies and machines.
The refill test starts the clock and waits 84,000 ticks. It then restocks only the shared service chests.
Its initial sample includes boxes from the warm-up. Use differences between samples to exclude them.
To calculate cash flow, multiply **newly delivered** blocks by the sale price. Subtract the cost of inputs used in that interval.
Unsold inventory includes raw kelp in the smoker lines, finished blocks in transit and blocks in the active box.
For a repeating box cycle, compare the first and last delivery samples after refill. The refill test samples once per game minute.
