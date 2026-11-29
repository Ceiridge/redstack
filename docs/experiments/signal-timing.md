# Signal timing on Minecraft 26.3

An observer watching powered stone counted zero edges. An observer watching an iron trapdoor counted both edges.
The first observer can power the stone wall. A second trapdoor on the far side then changes state.
Observers above that trapdoor carry the edges up without stairs.

`observer-wire` drives this path from a 40-tick square wave. Both Fabric and mc-tick counted 3,600 output pulses/h.
Each observer adds two game ticks. The output pulse lasts two ticks. Closely spaced edges can merge.
An earlier test used a note block as the receiver. Fabric passed but mc-tick does not model note blocks.

The hopper clock first failed a 16-tick prediction based on two standard 8-tick transfers.
Sampling the counter after each tick sprint on Fabric found arrivals at ticks 6, 20, 34, 48, 62 and 76.
The opposed hoppers pass one item back and forth in 14 ticks in this layout.

The pulse extender test applies one lever edge after placement has settled.
An observer supplies the two-tick input. Another observer counts both edges of the repeater output through a dropper.
At delay setting 4 both backends recorded two arrivals eight game ticks apart.

Run `pnpm test:game observer-wire hopper-clock comparator-clock-1 comparator-clock-2 comparator-clock-3 comparator-clock-4 pulse-extender`.
Add `--backend mc-tick` for the native simulation.
