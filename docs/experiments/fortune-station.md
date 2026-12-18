# Placed ore, Java 26.3

Hypothesis: use a conductive ore block to request exactly one replacement. Aim across a bottom slab at a retractable target. Compare the mined statistic with stock consumed and offhand count. Start the pick with 500 damage so that XP pickup is observable.

The first 500-tick Carpet run mined 38 deepslate redstone ore with Efficiency V. The pick went from 500 to 291 damage.
A water channel left dust on the repeater and in the inventory.
A hopper cart over four drains collected directly instead.
Two [trapdoor pushes](../designs/fortune-station.md#operate) moved the cart center from (2.5, 0.5) to (2.3125, 0.3125).

The first switch test mined 64 blocks in 1,201 ticks with Efficiency III even though the lever was high. The side repeater had no power source behind it. The hopper lost only 43 ore and the hand fell from 64 to 42. A single-tick trace showed the gap between breaks and placements can be shorter than the repeater delay. Watching the ore itself also failed: an observer dispensed 103 items for 51 redstone breaks in 960 ticks, since hitting redstone lights it. Test direct dust instead.

The floor lever held the target up. The player could not reach it from the seat.
In a loaded test the wall lever gave comparator output 0 in park and 9 in run.
With direct dust the hand stayed at 64 through 3,000 ticks of diamond mining.
Subtract mode lets the lever override even a full container.

Client cross-check: a hidden Java 26.3 client on localhost held the use and attack key mappings. An initial run during login placed one ore but did not mine. After releasing and starting again, 600 server ticks gave 51 diamond breaks (Efficiency V) or 33 redstone breaks (III). Both ended with 32 in the offhand from 32, one placed block and no product in inventory. Damage fell from 500 to 29 or 293. These short runs verify input behavior, not a long-run client rate.

The diamond trial stopped after 262 breaks. The empty hand exposed the target, which the pick broke. The feed hopper was disabled while the ore powered the dropper directly. With one block above the dropper as the power input, the hopper stayed enabled. An isolated 8,000-tick retest ended with 250 in the dropper and 50 in the hand.

## Shift tests

Carpet runs `use interval 4` and `attack continuous` in survival.
The aim point is (3.01, 1.6, 0.5) from the center of the origin tile.
The mining statistic counts actual breaks. Container counts include the tower hoppers but exclude the cart and its four drains.
The hand and tool probes leave the inventory intact.

The first three two-hour runs on Peaceful delivered 23,167.7 ± 34.3 dust/h or 14,893.7 ± 56.0 diamonds/h.
The detector originally read the hopper. This could leave nine stacks in the dropper.
The final comparator reads the dropper itself. This is the intended contact in the crosstalk warning.
The cart setup marker points to a drain. Leave that hopper empty.

```sh
pnpm redstack release fortune-station --data-version 4790 --settle -o out/fortune-redstone-2h
pnpm redstack release fortune-station#diamond --data-version 4790 --settle -o out/fortune-diamond-2h
pnpm redstack release fortune-station#short --data-version 4790 --settle -o out/fortune-redstone-1h
```

### Strict replays on Hard

Set the Fabric server to Hard before running the commands above.
All three files used data version 4790. Settlement removed no blocks.
The backend read each schematic back and placed it with strict updates.
Each run started with a full food bar. The saturation effect ended before the first action.

| File | Breaks per run | Items in both towers across three runs | Items/h, mean ± sample SD | Mean ms/tick |
|---|---:|---|---:|---:|
| `fortune-redstone-1h` | 3,857 | 22,986 / 23,194 / 23,130 | 23,103 ± 107 | 0.267 |
| `fortune-redstone-2h` | 7,714 | 46,278 / 46,028 / 46,289 | 23,088 ± 66 | 0.307 |
| `fortune-diamond-2h` | 13,500 | 29,770 / 29,755 / 29,650 | 14,849 ± 37 | 0.344 |

Each shift ran for 72,001 or 144,001 game ticks.
The hourly rates use the viewer's `ratesFromSamples` correction for items in transit at the start.
The raw two-hour totals give 23,099 ± 74 dust/h and 14,862 ± 33 diamonds/h before that correction.
Every sample showed 63 or 64 ore in the offhand.
No sample contained ore or product in the other inventory slots.
The picks finished at zero or one damage. The lowest final food level was 14 of 20.
The server times include the test world. They do not measure added server load in isolation.

The feed hopper and the lower tower hoppers held stock as the chests filled.
The reports flag those full hoppers. The four drains still fed the towers.
The parked and blocked tests recorded zero breaks. The player opened the top input and bottom output chests.
Each restart test emptied a stack and waited for more. A second stack brought the total to 128 breaks for both ores.

The `fortune-redstone-2h-drain` test starts with empty bottom chests and four full hoppers directly above them.
Each top chest contains another 1,280 dust. All 3,840 dust reached the bottom chests within 9,001 ticks.

### Client check of the exported stations

The hidden Java 26.3 client held both buttons for 1,200 server ticks per file on Hard.
The diamond pick mined 111 blocks and recovered all 500 points of damage.
The redstone pick mined 65 blocks and finished with 136 damage.
The offhand held 63 or 64 blocks at each 400-tick check.
Neither run left loose items in the test area or products in the inventory.
Only Carpet ran the full shifts. These tests used a local server.

## Folded bank access

The first ring had a full block level with the lowest chest in each bank.
The top row, middle shelves and side chests opened. Both low clicks failed.
The front click aimed 0.2 blocks above the chest base at z = 2.92 from the center of the next tile.
At the tile edge the ray was already below the floor.
Isolated clicks at 0.80 and 0.86 above the base worked on both banks.
Use a half-height walkway to expose the middle of the chest instead of requiring a precise click on its rim.
With bottom slabs, both low clicks at 0.50 passed. The side and front clicks also passed.
The player opened both ends of the five-chest input row from the same landing.

## Folded bank sizing

The four drains do not split the load evenly.
In an 18,000-tick probe the diamond arms held 1,160, 1,057, 838 and 650 diamonds.
Another two diamonds remained in a header.
The busiest arm would need 9,280 spaces over two hours at that pace.
Three double chests hold 10,368 items in each arm.
The redstone probe put 1,524, 1,497, 1,442 and 1,341 dust in the four arms.
Four double chests hold 13,824 per arm for two hours.
These probes size the shelves. Full shifts test the result.

The hopper above the lever shares a face with it. The lever can lock this hopper while parked.
Fill the first chest above the lever first. The east half also feeds the original hopper directly.

```sh
pnpm redstack release fortune-station#cube --data-version 4790 --settle -o out/fortune-redstone-2h-cube
pnpm redstack release fortune-station#diamondCube --data-version 4790 --settle -o out/fortune-diamond-2h-cube
pnpm redstack release fortune-station#smallCube --data-version 4790 --settle -o out/fortune-redstone-1h-cube
```

### Cube replays on Hard

Each row covers three strict runs on the settled file. Rates use the same correction as the tower tests.

| Cube | Breaks per run | Final stored items | Items/h, mean ± sample SD | Mean ms/tick |
|---|---:|---|---:|---:|
| Redstone 1 h | 3,857 | 23,213 / 23,032 / 23,155 | 23,108 ± 94 | 0.266 |
| Redstone 2 h | 7,714 | 46,351 / 46,268 / 46,292 | 23,152 ± 21 | 0.278 |
| Diamond 2 h | 13,500 | 29,669 / 29,688 / 29,576 | 14,810 ± 49 | 0.361 |

Both shapes mined the same number of blocks per shift. The cube samples showed 63 or 64 ore in the offhand.
The picks finished at zero or one damage. Food stayed at 13 or more at the end.
Parking or blocking a header stopped all breaks. Both restart trials mined exactly 128 ore from two separate stacks.
An extra diamond trial used only the farthest input chest for both stacks. It also mined 128 ore.
After unloading, the four lowest chests in `fortune-redstone-2h-cube-drain` received all 3,840 dust in 9,001 ticks.
