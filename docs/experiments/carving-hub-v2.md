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
