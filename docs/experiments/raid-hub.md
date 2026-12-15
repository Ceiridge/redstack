# Raid Farm V2: a shorter drop and one control

## Floor test

**Question:** Can a 52-block drop kill a mounted ravager in one impact?

On Fabric 26.3 Hard, put four 5 × 5 floors at Y 100. Use hoppers for the bottom layer.
Leave one bare. Cover the others with magma, soul sand with roses or glass with upward tips.
Put stationary hopper carts in the supports under the roses and tips.
Drop a ravager with an evoker passenger from Y 155 onto each center.

The first test used `NoAI`. All four ravagers still had 100 health after 60 ticks.
Repeat with AI and zero movement speed. The tip killed the ravager on impact.
The three other ravagers still had 49 health at tick 60.
The cart under the tip also collected the test stack of seven redstone dust.
The repeatable probe adds a witch to each trial on a separate floor.
All four witches died by tick 60. Both the rose and magma ravagers had 39 health at tick 160.
Each had 8 health at tick 460. Both died by tick 660.
The bare floor left 49 health. The tip hoppers held one totem and one saddle alongside the dust.

**Raid check:** Both first builds used 1,273 blocks in a 28 × 72 × 21 box.
Use the old 4,352-tick divider. Run four periods plus 2,000 ticks.
Count completed boxes separately from the active boxes.

| Floor | Packed totems | In active box | Total | Wall ms/tick |
|---|---:|---:|---:|---:|
| Roses | 16 | 8 | 24 | 0.809 |
| Tips | 30 | 2 | 32 | 0.782 |

Use tips. The rose floor fell behind in the same time window.
The rose trial collected 19 saddles and 133 dust. The tip trial collected 28 saddles and 168 dust.
The rose estimate scales the final tip rates by these short trial ratios.
Both builds used the old packed rate as a planning estimate.
The December 15 market gave 333,243/h for each estimate. The sheet lacked a full build price.

## Control and timing

One switch replaces four local levers. A stop pulse drops cobblestone onto a wooden plate.
The plate keeps the deck and both processing clocks on while the bottle divider stops.
The first four-period run collected all 32 totems. The last totem reached the active box during shutdown.
The 18 carts held no items after 6,300 ticks. No loose items or raiders remained.

The shorter fall gives a mean cycle estimate of 4,073 ticks with a 20-tick pusher.
We tried a 4,096-tick divider first. The strict replay at 18300/150/18300 ran for 216,001 ticks.
It used 105 bottles and collected 392 totems. The output chests held 385 totems at cutoff.
The last raid brought the packed count to 400 after shutdown.
That drain time does not count towards the three-hour rate.
The old farm packed 389 in the same window.

The wave probe at X=Z=18600 showed why the mean did not suffice.
The last raider died 3,545 ticks after Raid Omen in the first raid. The second took 3,560 ticks.
The victory and celebration take another 640 ticks. Both sums exceed 4,096.
The next Raid Omen started 4,185 ticks after the first.
Each raid produced eight waves and eight totems. Neither produced a vex.
Seven first sightings per raid were outside the strip check.
These included vindicators already moving west of the strip near deck height.
The probe samples movement after spawn. It cannot identify the original cell from those positions.

Try a 16-tick pusher and five divider stages. The new base period is 132 ticks.
That gives 4,224 ticks per pair of bottles. The faster pusher shortens the wait on the strip.

The first three replays at this setting packed 387, 389 and 386 totems.
That gave 129.11 ± 0.51/h. Each run used 102 bottles.
All five divider bulbs lit during placement before the brake arrived.
The first bottle took almost half a period. This left part of the last raid outside the measurement window.

We tested the divider state after 200 ticks of settlement.
Starting with only the first bulb lit left the other four lit.
Starting with all five lit left two lit. Starting with the first two lit left all five dark.
The final export starts dark. The runner checks each bulb before it loads bottles.
The switch releases the bottle divider first. The tower takes another 66 ticks to release the deck.
The player still needs to drink the first bottle. The first wave waits another 900 ticks after Raid Omen.

## Lift and control panel

The first 34-block lift had no floor under the entrance. The villager fell through and lost 16 health.
A glass threshold stopped the fall. The signs in the doorway stopped the current too early.
The villager stopped at X +2.45 outside the pen.
Move both signs one block inside. The water then carried the villager to X +1.45 with 20 health.

The panel test uses survival mode. Five clicks must increment the chest statistic five times.
The bottle chest needs a click near the bottom edge. Aiming at its center hits the feeder.
The two lower lamps must stay dark at 50 boxes and light at 51.
The three upper lamps show stock in the chests. The hoppers still hold a reserve.

The first test cleared the far half of the bottle chest with a command.
The comparator kept signal 1 for another 100 ticks despite both halves being empty.
The test now changes slots on the near half, beside the comparator.

The strict replay used the 106-block lift at X=Z=18600.
Three villagers arrived at 180 ticks each with full health.
The third villager claimed the bed on the first check after removal.
All five chest clicks and all five lamp tests passed.

Ordinary rails curved on the 3 × 6 floor. The carts moved off center.
Two carts ended at the same east corner. Straight powered rails with the power off fixed this.
Dispensers placed all 18 carts from above. After rail removal, pistons pushed glass onto the carts.
Every cart stayed within 0.1 block of its target. The test then ran raids on that floor.

The final installation test at X=Z=21300 used level I bottles and a 20-tick probe step.
The three villagers arrived after 190, 180 and 180 ticks. Each had 20 health.
The first two raids each had eight waves and eight evokers. Neither produced a vex.
We stopped during the third raid after four waves. It finished without the second bottle.
The loaders received five more totems. All four clocks stopped.
Restarting from the same tile delivered another 16 totems.

## Final packed output

The final hub has 1,484 blocks and 18 hopper carts. It measures 25 × 73 × 22.
The control measures 23 × 123 × 18. V2 is 50 blocks shorter. The enclosing volume drops by 21%.
The footprint grows from 414 to 550 square blocks.
The guide alone uses 414 glass blocks. We kept it after the [short guide failed](raid-farm.md#packed-output-with-glass-rings).
The temporary lift adds no blocks to the production build.

Each strict Hard replay ran for 216,001 ticks at a fresh site. The feeder used 103 bottles each time.
The hub SHA-256 was `ac09314109ab7b3408b2bad82c1153284996f92a7b57c6b68b78689925de871c`.
The lift SHA-256 was `62fa8eded482ddf28baeaa6415074c94be395d3debba57f335f8b1e5cacc558a`.

| X=Z | Packed totems | Packed saddles | Packed dust | Active box totems | Wall ms/tick |
|---:|---:|---:|---:|---:|---:|
| 20400 | 402 | 327 | 1728 | 6 | 0.655 |
| 20700 | 387 | 315 | 1728 | 13 | 0.639 |
| 21000 | 401 | 328 | 1728 | 7 | 0.636 |

Hourly means ± sample SD: **132.22 ± 2.80 totems**, **107.78 ± 2.41 saddles** and **576 ± 0 dust**.
The farm used **34.33 ± 0 bottles/h**. The control averaged 129.67 packed totems/h.
One V2 run fell below that rate. The three runs do not guarantee a gain.
The stop tests found no remaining raiders, loose items or cart contents.

The December 15 sheet gives these model results per hour. `--top` includes limited orders.
The quotes do not guarantee sustained sales or supply. The tests ran on Fabric 26.3, not Donut.

| Build | Shop | With top orders | Output basis |
|---|---:|---:|---|
| 45 rings | 333243 | 2271751 | Three strict trials |
| V2 tips | 340120 | 2316833 | Three strict trials |
| V2 roses | 245414 | 1727949 | Short trial estimate |

## Repeat the checks

Use the Fabric void server. Run one command at a time.

```sh
pnpm build
node --env-file=.env scripts/raid-floor.mjs
pnpm redstack compare raid-farm raid-hub raid-hub#rose --market out/donut-market-2026-12-15.csv
pnpm redstack compare raid-farm raid-hub raid-hub#rose --market out/donut-market-2026-12-15.csv --top
pnpm redstack all raid-lift --settle --data-version 4790 -o out/raid-farm-v2-lift.litematic
pnpm redstack all raid-hub --settle --data-version 4790 -o out/raid-farm-v2-hub.litematic
node --env-file=.env scripts/raid-farm-run.mjs loop --hub --periods 2 --step 20 --amplifiers 0 --origin 21300,150,21300 --replay out/raid-farm-v2-hub.litematic --lift out/raid-farm-v2-lift.litematic --restart --out out/hub-install.json
node --env-file=.env scripts/raid-farm-run.mjs long --hub --hours 3 --amplifiers 0,1,2,3,4 --origin 20400,150,20400 --delivery-only --replay out/raid-farm-v2-hub.litematic --out out/hub-20400.json
```

Repeat the last command at two fresh sites. Set X and Z to 20700 and then 21000.
Use a separate output file for each run. Keep the same schematic.

```sh
node scripts/raid-delivery.mjs --hub out/raid-farm-v2-hub.litematic out/hub-20400.json out/hub-20700.json out/hub-21000.json
```

`shipped` counts the contents of full boxes in the output chests at cutoff.
`openBoxes` counts the boxes still in the loaders. `drained` records the state after shutdown.
The hourly rates exclude open boxes and the shutdown interval.
The probe measures wall time during the sprint. It includes the control connection.
