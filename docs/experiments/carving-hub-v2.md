# Carving hub v2 and the compact station

## Fixed signals

Can a player build the signal sources without filling containers?
The tests use Minecraft 26.3. All positions use the local coordinates of the part.

| Test | Setup | Result |
|---|---|---|
| `sculk-dust-place` and `sculk-dust-tuning` | A redstone block feeds ten dusts into the block behind the sensor. A fake player places a pumpkin. In the second test the player also carves it 40 ticks later. | Fabric: zero pulses for placement alone. One pulse with shearing. |
| `shulker-loader-cake` and `fast-shulker-loader-cake` | A whole cake supplies signal 14. The box holds 1,727 items for 80 ticks. A hopper adds one item. | Horizon and Fabric: one box with 1,728 items in the chest. |
| `whitelist-full-speed` and `whitelist-restart` | The same cake replaces the reference dropper. | Fabric: all 1,024 seeds passed. All 401 other items went to junk. Six restarts passed all 384 seeds. |

The first sensor test put the floor at the height of the dust supports.
Fabric rejected the duplicate stone block. The test now puts the floor at y = −20.
The mc-tick backend skips the player and full box tests.
The filter still needs its reserve. The cake only replaces the reference dropper.

## A full box on the comparator

The first `CarvingCore` build matched all 189 block positions, states and contents of the old station.
Eight station scenarios passed. The Fabric hour gave 4,500 carved pumpkins but only 16,114.9 seeds per hour.
The deficit fits a missing box. The hour run did not locate it.

Hypothesis: a broken box can jump onto the comparator before it falls into the gap.
`fast-shulker-swaps` fills each new box every 60 ticks. All 48 changes finish before an item can despawn.
On Fabric two boxes lay at (1,0,0) on the comparator.

The sealed loader reads the box through a solid wall. Two more walls close the gap below it.
The comparator powers a block instead of a repeater. One dust and a repeater drive the piston.
This keeps the circuit inside the old footprint.

Two Fabric runs collected 48 of 48 boxes each. Each chest held 82,944 seeds.
All nine compact station scenarios passed. The hour gave 4,500 carved pumpkins and 18,000 seeds.

## Corners and full containers

`helix-corner` sends one stack around four sides of eight cells each.
Each open gate drops the stack onto the next water source.
Horizon and Fabric collected all 64 pumpkins within 300 ticks.
This test has no taps and no return lift.

`DropperBlock.dispenseFrom` in `server-26.3.jar` tries to insert one item at bytecode offset 157.
If the target rejects it, the dropper copies the original stack at offset 186.
Only a successful insert decreases the count at offset 180.

## Compact station

The short loader uses one less column. A solid block sends strength one to the piston circuit and the dispenser repeater.
The loader passed the cake test. The 10 × 10 × 6 layouts still had conflicts.
Some filters shared dust. Other layouts left no route for the second seed lane inside the box.
The search also tried north and south branches from the guard hopper. It did not prove a lower bound.

The selected layout puts both loaders one level lower. The seed branch still points west.
The two seed filters face opposite directions. The third filter takes carved pumpkins directly from P.
Foreign items at P can despawn. The chest north of the west hopper only takes rejects from the seed path.

| `redstack compare` | Blocks | Box | Hand steps | Build cost | Profit/h |
|---|---:|---|---:|---:|---:|
| `catcherStation` with closed seed loader | 185 | 10 × 10 × 6 | 6 | 111,291 | 644,143 |
| Filtered before the reload fix | 212 | 10 × 11 × 6 | 5 | 125,038 | 644,143 |
| Filtered after the reload fix | 210 | 10 × 11 × 6 | 5 | 122,189 | 644,143 |

These figures use the price sheet and flow model. The extra cost buys protection from other item types.
The first eight Fabric scenarios passed. The first hour run gave zero during a concurrent settle operation.
The log shows a running server after a sprint. It does not show why production stopped.
The separate hour run gave 4,500 carved pumpkins and 18,000 seeds.
The stray test sent at least 30 carved pumpkins to the reject chest. None entered a seed box.
No seed went to the reject chest. The export kept five frames after 200 ticks.

For survival builds, fill both barrels with 11 stacks each. Fill the three filter hoppers after the circuit settles.
Put 63 seeds in slot one at (1,−2,0) and (2,−2,0).
Use 63 carved pumpkins at (3,−1,0). Fill the other four slots of each hopper with cobblestone.
Keep the cakes whole. Switch the lever off to start the spare shears.

## Box lift

Can the loaders share a lift without a permanent clock or a loose item above the player?
`hub2-elevator` feeds a hopper next to the lowest of eight droppers. The destination is a chest.
Each dropper has its own measurement group.

1. An observer watched each dropper's `triggered` state. Dust above it drove the next dropper.
   The lowest dropper retained a box. A Fabric probe showed triggered droppers even before the first insert.
2. With alternating note blocks and observers, the box stopped at level one.
   The probe showed the even droppers firing. Two staggered columns still left a box at level four.
3. One vertical observer line reads a wire. A second row reads each stage and fires its own dropper.
   The wave travels up one cell every two game ticks. Five isolated boxes reached the chest on Horizon and Fabric.
4. An input that only reacts to the first arrival can stay high while a second box waits.
   The feedback repeater now subtracts 15 from the bottom comparator. The clock stops when the bottom dropper empties.
   In five bursts of five boxes, all 25 reached the chest on Horizon and Fabric.

`hub2-output-full` starts with 54 packed boxes in the chest. One more enters the lift.
The test counts all 55 across the transport and chest for 6,100 ticks, past the despawn time.
The separate `hub2-stop` test starts at 50 boxes and sends box 51 through the lift.
The player carved the 32 pumpkins in the offhand. All 64 in the feeder stayed there.
In an earlier test, command inserts after settlement left the lamp dark even at 54 boxes.
Use a real arrival to test the threshold.

## Fitting the stock and console

The first stock bench held 352 and then 704 stacks in two rounds on Horizon.
The assembled hub first gave zero output. Both seed filters held 64 seeds.
The final feeder wire turned west into the new stop wire. Its south connection to the dropper was absent.
A solid block now accepts the two signals from different sides. Fabric then measured 4,507.2 carved pumpkins
and 17,971.2 seeds per hour over 6,000 ticks.

Lowering the stock by two cells put the south return hopper next to the sensor tuning line.
A probe after 200 ticks showed `enabled=false` at (2,3,3). Moving the last stair down one cell
left every stock hopper enabled. The last dust before the second tuning comparator still read 6.

The control cell is (−2,0,0). `hub2-operator` uses Carpet's `dropStack`, with normal throw velocity.
The player opens the output at the edge of the frame and the shears chest at its far half.
The first aim at the center did not register a chest open. The test checks the `open_chest` statistic
after each click. It uses a command to put the shears in the chest. It does not automate GUI transfers.
The fake player then throws pumpkins west and boxes down to the north and uses the lever from the same cell.

## Spiral checks

| `redstack compare` | Blocks | Box | Hand steps | Build cost | Profit/h |
|---|---:|---|---:|---:|---:|
| v1 with the shared core | 680 | 12 × 19 × 23 | 6 | 443,357 | 644,143 |
| First assembled v2 | 556 | 12 × 21 × 14 | 0 | 400,945 | 644,143 |
| Lower v2 | 556 | 12 × 18 × 13 | 0 | 402,976 | 644,143 |
| Level ring with entrance | 520 | 12 × 17 × 11 | 0 | 379,879 | 644,143 |

These are model and price sheet figures. Hand steps count containers to set up, excluding frames.
The lower spiral used 46% less space than v1. The ring saves another 564 cells and meets the block budget.
It exceeds the target volume by 550 cells.

| Fabric test | Observation |
|---|---|
| `hub2-intake-960` | 352, 352 and 256 stacks at intervals of 6,000 ticks. All 61,440 pumpkins were in containers at the end. |
| `hub2-boxes` | 110 empty boxes in storage. Both dispensers held nine. No boxes on the floor. |
| `hub2-operator` | Each of three runs stored all 768 pumpkins and 12 boxes. Four of five shears remained in the chute stock. |
| `hub2-idle`, `hub2-paused` | No delivery from the top dropper or pumpkin feeder in 6,100 ticks. All 54 shears stayed in stock for 12,000 ticks. These tests detect deliveries, not every block update. |
| `hub2-stuck`, `hub2-storm` | The player continued after a tool broke after eight uses, and with tools that lasted only two uses. |
| `hub2-strays` | After 5,600 ticks of carving, all 30 injected carved pumpkins went to the reject chest. No seeds went there. |
| `hub2-hour` | After 5,600 ticks of startup, 72,001 measured ticks: 4,499.9 carved pumpkins/h, 17,999.8 seeds/h, 19 shears/h. Server time: 0.370 ms/tick. |

The hour includes loose items inside the machine and products in boxes.
The output chest received ten seed boxes and two carved pumpkin boxes.
Items in partial boxes and the filter reserves are not yet available to sell.
The spiral needed clean input for its first 320 carvings. See the seed filter procedure below for the ring.
The export kept all four frames after 200 ticks. No block disappeared.

## Level ring and first start

**Can the water turn without losing height?** A square bench used eight blocks per side.
An ice block under a dry joint lets items slide onto the next source. The last hopper caught all 64 pumpkins.
The first version used signs. Open gates also stop water and leave a clear path for items.
The full build has 27 taps, 27 barrels and 30 drain hoppers. The drains also store pumpkins.
`hub2-intake-960` counted all 61,440 pumpkins after three rounds. This tests intake, not 13.65 hours of continuous use.

**Can the tuning lines share more dust?** The first shortened line crossed two blocks above the piston.
The probe showed a piston head and a strength of six on the tuning line. The player produced nothing.
Moving the feed away from the piston restored 4,507 carved pumpkins/h over 6,001 ticks.
Both branches now share five dusts. The lift clock also turns one block earlier.
`hub2-elevator` delivered all 25 boxes in five bursts with the shorter clock.

**Can both seed filters reject a stray before the first cut?** Throwing seeds into an empty carving gap failed.
In one run 256 seeds entered the product hopper. A whole pumpkin closes the gap.
Five stacks twice worked in a bench run but did not reliably fill both filters in the player test.
The first test also stopped the player after five ticks with a 20-tick click interval.
The new test gives the player 22 ticks to place a pumpkin and aims higher.

`hub2-first` throws 12 stacks from the glass at the top of the piston face. After three minutes, both filters held 319 seeds.
All 768 seeds were in containers. All 30 carved pumpkins injected on the carpet went to the reject chest in each of three runs.
This tests the known stray path. It does not identify arbitrary items thrown into the empty product hopper.

**Can one chest supply a full shift?** The first run stopped at 3,721.5 carved pumpkins/h averaged over 3½ hours.
The test wrote the top-up into occupied slots. Two isolated fills put 54 shears into the chest and waited 200 ticks.
Writing 14 more into the half at z = 1 failed the 68-shears check. The half at z = 2 passed.
Players can use the empty slots in the shared chest. Its hopper and dropper hold the extra 14 pairs.

`hub2-shift` includes the first-start throws, 256 stacks of pumpkins, 110 empty boxes and the top-up.
Fabric measured 4,500 carved pumpkins/h and 18,000 seeds/h over 252,001 ticks at 0.312 ms/tick.
The final count was 15,750 carved pumpkins and 63,768 seeds, including 768 starter seeds.
The output chest held 13,824 carved pumpkins and 62,208 seeds in 44 full boxes.
No seed entered the reject chest. The separate `hub2-hour` test measured 4,499.94 and 17,999.75 per hour at 0.328 ms/tick.

The release check passed all 13 hub scenarios and the schematic round trip at data version 4790.
After 200 ticks the settled export retained all four frames and all 520 original cells. Water occupied 28 more cells.
See [Operate](../designs/pumpkin-carving-hub-v2.md#operate) for the corresponding viewer buttons.

## Strict placement of the exported file

The first settled file passed the block count and frame checks. It produced nothing in the hour test under strict placement.
The shorter 6,001-tick replay produced 1,958.4 carved pumpkins/h. The product hopper held 198 items instead of 319.

**Hypothesis:** `powered=true` is not enough for a comparator. The file also needs its numeric `OutputSignal`.
Setting only the sensor reference at (5,1,1) to six left the short result at 1,958.4/h.
Setting only the output interlock reference at (−2,1,−2) to 14 gave 4,492.8/h.
Setting all powered references gave 4,507.2/h. The trials did not isolate every update that occurred during placement.

`--settle` now reads the actual strength of every comparator from Fabric. Import keeps it as block entity data.
Players who build by hand get this strength from the circuit. They do not have to set it.
The [file tests](../CLI.md#publish-the-carving-builds) read the blocks and inventories from disk and check the frames.
They retain the design's player actions, flow model and measurement groups.

| Strict replay, data version 4790 | Ticks | Carved pumpkins/h | Seeds/h | Server ms/tick |
|---|---:|---:|---:|---:|
| `hub-export` | 252,001 | 4,500 | 18,000 | 0.302 |
| `station-export` | 72,001 | 4,500 | 18,000 | 0.296 |

The hub accounted for all 110 boxes. The 44 in the output chest held 62,208 seeds and 13,824 carved pumpkins.
The hourly rates count production, including the items still in the filters and loaders.

## Lower ring and starter chest

**Can the hub fill both filters from one chest?** Two hoppers feed the collection line from the south.
One bench used a third hopper to feed the west filter directly.
Both benches retained 319 seeds per filter from 640 seeds. Both rejected 30 carved pumpkins.
The simpler bench needs two hoppers. Glass above the chest leaves the lid free.
The player opened all three chests from the copper tile in three runs.

**Can the intake move one block east?** The first trough left 320 pumpkins at (−4,−1,0) in one player test.
The new trough has three glass sides under the opening. Its source sits directly below the opening.
Three player tests each stored all 768 pumpkins and 12 boxes.

**Can the lift end at the water surface?** An open lift collected all 22,528 pumpkins in the first round.
The lower ring crosses two sensor wires. Double chests bridge the wires without moving the dust.
The first layout lost items under sustained load. At five minutes between rounds it stored only 56,224 of 61,440 pumpkins.
The second round alone left only 41,200 of 45,056 in containers at the next drop.
At eight minutes the final count rose to 60,720. The south and west barrels were full.

Two more taps share a double chest on the south side. At five minutes this trial stored 59,611 pumpkins.
More double chests on the west and south sides gave the same result.
The final layout uses the two extra taps and keeps the five double chests in the north.
Four dry ice joints need no outside wall. One shorter drain saves the fifth block.
At seven minutes between rounds the hub stored all 61,440 pumpkins. A bench with three equal rounds also passed at 6½ minutes.

| `redstack compare` | Blocks | Box | Cells | Build cost | Profit/h |
|---|---:|---|---:|---:|---:|
| Previous ring | 520 | 12 × 17 × 11 | 2,244 | 379,879 | 644,143 |
| Lower ring before the refill tests | 520 | 11 × 14 × 11 | 1,694 | 379,996 | 644,143 |
| Lower ring with both detours | 520 | 11 × 14 × 11 | 1,694 | 380,678 | 644,143 |

Costs and profit use the price sheet. The lower ring saves 24.5% of the space.
The final stock circuit uses 14 barrels and eleven double chests. Its 61 hoppers include the taps.

## Two blocked routes

**Why did carving stop in the last shift?** The first three shifts each delivered 15,750 carved pumpkins.
The fourth delivered only 3,011. Seed production continued. The carved loader had no box and its dispenser was empty.
The hopper at (3,−2,−3) held five empty boxes. Fabric showed `enabled=false`.
The product filter powers the block beside that hopper.

The first bench inserted 319 carved pumpkins directly into the filter. Both dispensers filled to nine.
The command did not update the comparator. The second bench inserted 318 and dropped the last one above the filter.
The seed dispenser received nine boxes. The product dispenser received none.
Moving the line one level down failed. A chest bridge also failed.
The detour through z = −4 filled both dispensers. `hub2-boxes` tests the real arrival.
A single chest in the seed line and one less pane beside the lever pay for the two extra hoppers.

**Why did a smaller fill run dry?** After the box fix the full store passed four shifts.
With only 256 stacks the player stopped at 15,213 carvings. A separate 10,000-tick test counted all the stock.
After 1,001 ticks the containers held 16,322 pumpkins and the machine had carved 62.
The input had lost nothing. Fabric showed two locked drains at (4,2,−3) and (5,2,−3).
The tuning wire powers the blocks next to them. A stacked chest trial passed the intake count but lacked a transfer hopper.
The final layout drains both lanes one block farther north. `hub2-drain` put four pumpkins in each of 26 taps.
All 104 reached the feeder within 1,500 ticks.

## Four shifts

`hub2-day` starts with 640 seeds in the starter chest and 61,440 pumpkins in the store.
The player keeps the same inventory throughout the run. Each break stops held use and pauses the tool supply.
The test empties the output chest and returns one empty box per full box.
It fills only vacant tool slots and adds 32 stacks of pumpkins.
Commands transfer the items. `hub2-operator` checks chest access and player throws separately.

| Shift | Carved | New seeds | Full carved boxes | Full seed boxes | Pumpkin stock left |
|---|---:|---:|---:|---:|---:|
| 1 | 15,750 | 63,000 | 8 | 36 | 45,691 |
| 2 | 15,750 | 63,000 | 10 | 36 | 31,989 |
| 3 | 15,750 | 63,000 | 9 | 37 | 18,287 |
| 4 | 15,750 | 63,000 | 9 | 36 | 4,585 |

Each boundary accounted for all 110 boxes. No sample showed either product in the other lane or the reject chest.
The output chest received 62,208 carved pumpkins and 250,560 seeds in 181 full boxes.
The machine retained 792 carved pumpkins and 2,080 seeds including the 640 starter seeds.
Only the spare tool lay on the plate at the end.

The original build and the settled file gave the same counts. Each ran for 1,008,001 production ticks.
The three breaks took 1,307 ticks each. The 14 production hours exclude these 196 seconds and the initial fill.
Fabric measured 0.297 ms/tick on the build and 0.293 ms/tick in `hub-export-day`.
`hub-export` tested 256 stacks separately. It delivered 15,750 carvings in 252,001 ticks at 0.292 ms/tick.

All 15 release scenarios passed on that revision. The settled file kept all five frames and all 520 blocks.
Flowing water filled 27 more cells. The [replay commands](../CLI.md#publish-the-carving-builds) use data version 4790.

## Recovery after a reload

**Can the hub still pack seeds after a break?** The four-shift test kept all chunks loaded.
The recovery tests run two shifts of 12,000 ticks each. The player pauses the hub between shifts.
One test unloads and reloads all 25 test chunks. The other starts a new Fabric process on the saved world.
The control keeps the world loaded.

All three tests produced 750 carvings and 3,000 seeds per shift.
The control delivered two full seed boxes in shift two. Both recovery tests delivered only one.
The inventory count rose from 110 boxes to 111. Counting production alone missed the fault.

The dispenser held nine boxes. A piston head occupied the cell for the next box.
The seed filter lock at `(1,-3,-1)` sent power level 1 to the cell above the piston at `(0,-4,-1)`.
In Java Edition this signal can keep the piston extended until the next block update.
The `filter-piston-power` check now warns about this layout.

Swapping and mirroring the filters moved the lock away from the piston.
The piston now supports a whole cake at `(0,-3,-1)`. A solid block at `(2,-1,-2)` keeps the dust lines separate.
The `dust-cut` here is intentional. The hub now needs 518 blocks. The compact station needs 210.

Both `hub2-chunk-reload` and `hub2-server-restart` delivered 1,728 packed seeds before the break and 3,456 after it.
The tests accounted for 110 boxes at both boundaries. The 14-hour test repeated the four counts in each column above.
Fabric measured 0.339 ms/tick on the source build and 0.305 ms/tick on the settled file.
All 17 scenarios passed on the exported hub. Each test used the same file at data version 4790.
The [station release](../CLI.md#publish-the-carving-builds) passed all eight scenarios on its exported file.
In 72,001 ticks the station averaged 4,500 carved pumpkins/h and 18,000 seeds/h at 0.288 ms/tick.

## A full box through the corner

The next strict replay lost one box between ticks 174,029 and 180,030.
All 15,750 carvings were present. The output chest lacked exactly 1,728 seeds.
The file differed from the previous one at ten positions in the sensor circuit.
The box counter alone could not show where the box went.

**Hypothesis:** a full box can escape the sealed loader before it enters the lift.
On the same file I left the player idle and filled the working seed box every 55 ticks.
Four batches of 48 reached the chest. The fifth delivered 47.
Fabric found the missing box on the catch floor at `(1,-9,2)`.
The original shift lasted long enough for a dropped box to disappear.

I recorded the position of the item on each tick with a repeating command block.
The first trace followed a cactus outside the test area. I limited the selector to nine blocks around the loader.
An ordinary swap took two samples before pickup. On swap 63 the box escaped again.

| Sample | x | y relative to the hub | z |
|---|---:|---:|---:|
| 1 | 0.241 | −4.760 | −0.833 |
| 2 | 0.167 | −5.000 | −0.926 |
| 3 | 0.113 | −5.030 | −1.172 |
| 4 | −0.118 | −5.049 | −1.280 |
| Last | −1.209 | −9.000 | −1.525 |

The piston drove the box onto the ledge under a feed hopper.
The item crossed the corner of the solid wall before the next empty box arrived.
The dispenser delay cannot prevent this failure.
I replaced the two ledges with bottom slabs. The output hopper already covers one slab.
One more hopper under the second slab points into the center collector.
The [upgrade](../designs/pumpkin-carving-hub-v2.md#upgrade-the-seed-loader) fits without moving either feed.

I filled the working box from a barrel with 27 stacks of seeds per swap.
Each swap had a fresh empty box in the dispenser. I let the lift drain after 40 swaps and emptied the chest.
In 25 batches the chest received 40 ± 0 boxes per batch. All 1,000 reached the chest.
The new `hub2-swaps` scenario uses the actual empty box supply and checks all 110 boxes.
It also checks the contents of the 48 full boxes in each run.

| `redstack compare station hub` | Blocks | Hand steps | Build cost | Modeled profit/h |
|---|---:|---:|---:|---:|
| Filtered station | 211 | 5 | 123,608 | 644,143 |
| Hub | 519 | 0 | 379,073 | 644,143 |

Two other tests stopped during the 8,400-tick intake wait.
The old timeout allowed 38.4 seconds. At 7 ms/tick the server needs 58.8 seconds.
The runner now checks game time every 30 seconds on long sprints.
It stops on stalled game time or after real time plus 30 seconds.
The game ticks and stock limits stay the same.

### Strict replay with low ledges

Fabric passed all 18 hub tests and all eight filtered station tests at data version 4790.
Each of the three `hub2-swaps` runs delivered 48 full boxes with 82,944 seeds.
The [four shifts](#four-shifts) again delivered 44, 46, 46 and 45 full boxes.
Each shift accounted for all 110 boxes. In 1,008,001 production ticks the player carved 63,000 pumpkins and produced 252,000 seeds.
The separate 256-stack run delivered 44 boxes. The two recovery tests also passed.
Both builds produced 4,500 carved pumpkins/h and 18,000 seeds/h to the nearest item.

The [release reports](../CLI.md#publish-the-carving-builds) identify the files by SHA-256:

| Published file | SHA-256 |
|---|---|
| `pumpkin-carving-hub-v2.litematic` | `5df28556821ed23171596bb9dcbfb8acccacd3c7f230f47e3cc207792de36228` |
| `pumpkin-carving-station-filtered.litematic` | `9331a532a845398035ab90c0189f194a9ac9f1015a7ae6aecba694a689751194` |

## Restoring the older catcher station

The 189-block station from `87b2818` uses a different clock for spare shears.
Its settled file saved both repeaters powered and the wall torch off.
Strict placement skips the block update that starts the clock.

I tested the file with a player at `(0,0,0)` facing east.
Without an update the counter stopped at 240 carvings. Switching the lever twice gave the same result.
A spare on the plate let the player reach 478 carvings in each of two runs.
It did not restart the clock.

I put a temporary stone block at `(-1,0,3)` beside the repeater and removed it.
Both runs then reached 752 carvings in 12,001 ticks.
The [filtered station](../CLI.md#publish-the-carving-builds) starts with its pause lever on. It needs no temporary block.

The restored file matches all 189 block positions of the surviving deepslate copy.
The differences are 59 palette substitutions and eight explicit comparator outputs.
Only the old station uses the short file name `pumpkin-carving-station.litematic` outside the release directories.

## Quiet sensors

Minecraft 26.3 checks `WATERLOGGED` before both sound calls in `SculkSensorBlock`.
When the sensor holds water, the game skips `SCULK_CLICKING` and `SCULK_CLICKING_STOP`.
The piston still makes its own sound.

### Build or upgrade

Use the AFK cell as `(0,0,0)` with the player facing east.
In **Operate** select the sensor buttons in the first step.
They share note 4 on the filtered station and note 6 on the hub.

1. Pause the machine. Check the floor and all four sides of each sensor.
2. Close the two gaps with full glass blocks at `(2,1,-1)` and `(4,1,1)`.
3. If you upgrade a hub, remove the dust and glass directly above the second sensor at `(4,1,0)`.
4. Use a water bucket on each sensor from above: `(3,1,-1)` and `(4,1,0)`.
5. On the hub, fit the glass above the second sensor. Put the redstone dust back on top.

The station now has 213 blocks in the same 10 × 11 × 6 space.
The hub has two sea lanterns in the floor instead of two lanterns on stands.
This keeps the total at 519 blocks. An existing hub can keep its entrance lights.

### Fabric replay

After 200 ticks both files at data version 4790 had two sensors with `waterlogged=true`.
The hub kept the same 31 water blocks outside the sensors. The station had none.
All eight station tests and all 18 hub tests passed.
The station ran for one hour. The hub ran for four 3½-hour shifts.
Both produced 4,500 carved pumpkins and 18,000 seeds per hour.
The hub also resumed after a chunk reload and a server restart.

| Published file | SHA-256 |
|---|---|
| `pumpkin-carving-station-filtered.litematic` | `7bc1baf58901160480e410ba260f2dca3b42c2849384477136a11df373297654` |
| `pumpkin-carving-hub-v2.litematic` | `85ae80fe04b33b9ec1b7fc9843ef2b6f647d42c65fef6470efe7fbea9fa471e9` |
