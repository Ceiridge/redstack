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
| Filtered | 212 | 10 × 11 × 6 | 5 | 125,038 | 644,143 |

Both figures use the price sheet and flow model. The extra cost buys protection from other item types.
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

## Final checks

| `redstack compare` | Blocks | Box | Hand steps | Build cost | Profit/h |
|---|---:|---|---:|---:|---:|
| v1 with the shared core | 680 | 12 × 19 × 23 | 6 | 443,357 | 644,143 |
| First assembled v2 | 556 | 12 × 21 × 14 | 0 | 400,945 | 644,143 |
| Lower v2 | 556 | 12 × 18 × 13 | 0 | 402,976 | 644,143 |

These are model and price sheet figures. The lower build uses 46% less space than v1.
It exceeds the target by 36 blocks and 1,114 cells.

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
The first 320 carvings must be free of foreign items. The self-filling filter cannot identify a wrong item during startup.
The export kept all four frames after 200 ticks. No block disappeared.
