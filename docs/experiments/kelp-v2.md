# Starting Fsaulpaugh's kelp farm V2 on 26.3

Source: Fsaulpaugh, schemat.io tu7vbz. The original 1.21.x schematic stays local.
Run `pnpm test:game:benchmarks kelp-farm-v2-raw kelp-farm-v2-blocks` on the Fabric server.

## Which clock stopped?

The old benchmark measured only chests. Without fuel the smokers hold fresh kelp and their input hoppers fill.
The transient air above the stem after a piston stroke looked like a failed water refill.
With bone meal directly in all four dispensers, switching both upper levers produced an eight-tick harvest cycle.
The growth cell refilled with falling water before the next stroke. A dispenser count fell from 119 to 115 over four strokes.

The lower lever `(12,3,18)` supplies the subtract comparator for the **dried-block crafters**.
After strict placement, the feedback repeater at `(11,3,20)` remained powered while its input repeater was off.
Turning the lever off and on left the circuit stuck. One crafter held 576 dried kelp but never fired.
Resetting the stale repeater to its unpowered state started the feedback loop. The same crafter then consumed nine items per craft.

## Start sequence

1. Place the snapshot strictly over a floor that supports the bottom kelp plant.
2. Leave the lower lever on. Switch on `(11,9,10)` and `(12,9,11)`.
3. For dried blocks, fuel the smokers from the side. Reset `(11,3,20)` to `minecraft:repeater[delay=4,facing=south,powered=false]`.
4. Feed bone blocks into the upper water lane. The benchmark uses `(5,11,1)`.

The two V2 scenarios feed 2,000 bone blocks/h, equivalent to 18,000 bone meal/h before losses.
A separate test with four full bone-block chests left thousands of loose items. Filling the chests hides that supply imbalance.

## Comparison

Fabric 26.3, three runs each. Rates are means ± sample standard deviation.

| Design | Measurement | Items/h |
|---|---|---:|
| V2, smokers unfueled | Net raw kelp entering hoppers, smokers and chests | 17,056 ± 728 |
| `kelp-farm`, one redstack core | Raw kelp collected by the player at 18,000 bone meal/h | 16,631 ± 318 |
| `kelp-twin`, two redstack cores | Raw kelp collected by one player at 36,000 bone meal/h | 33,164 ± 516 |
| V2, smokers fueled with coal | Finished dried kelp blocks entering chests | 600 ± 15 |

The raw V2 test lasts 6,000 ticks with 2,000 ticks of warm-up. Its finite buffers cannot sustain that rate indefinitely without fuel.
The processed test lasts 16,000 ticks with 6,000 ticks of warm-up. It counts only finished blocks in chests.
The snapshot already has kelp in some smokers. Neither test counts the starting inventory as production.
These measurements do not establish a steady-state maximum or confirm the advertised four shulker boxes per hour.
