# From stone to bone meal

The local `tier-2-bonemeal-factory.litematic` names RavvixSMP as its file author. The benchmark needs the original file in `examples/benchmarks/`.
The library examples run without that file.

## Follow one harvest

Two towers each have eight beds spaced six blocks apart. Lava above waterlogged slabs supplies stone at the edge of each bed.
Pistons push the stone inward. A dispenser applies bone meal to the moss seed above the bed.
Moss spreads into the stone. The next push breaks moss into items and makes room for new stone.
The drops include moss blocks, moss carpet, azaleas and seeds.

Water flushes the beds. Ice carries drops through dry gaps and soul-sand bubble columns lift them.
On the roof, two-wide streams cross four rows of composters (14 + 14 + 15 + 15).
Each upper hopper inserts from above. The hopper below extracts bone meal. The supply circuit returns meal to the beds before surplus goes to storage.

## Start the snapshot

The snapshot has no supplies in its block inventories. The benchmark places blocks strictly and restores the 16 empty hopper carts with their saved velocities.
It leaves out the two item frames and the instruction text on signs. Nucleation 0.12.3 emits invalid SNBT for some of the text.
The sign blocks still stop water.

Each of the 16 seed dispensers gets 256 bone meal. Each of the 64 flush dispensers gets a water bucket.
Two more dispensers face leaves beneath the towers. These need water buckets too: the observers read the change in the leaves.
The benchmark puts 16 unstackable items in the reference chest at `(19,53,27)`. This sets its comparator signal to 9.
The original reference contents are unknown. The lever at `(19,21,22)` starts the farm.

Two cells over packed ice at the roof turns are empty in this file.
The 26.3 benchmark puts waterlogged chests at `(18,56,24)` and `(1,56,21)`.
Each chest stops an item with its hitbox across the seam between the wet lane and the lane of top trapdoors.
Those chests are benchmark repairs. They are not blocks found in the original file.

## What failed first

* Without the two buckets at the leaves, the farm consumed starter meal. After 2,800 ticks one trial had 2,560 loose items and no meal reaching the measured roof inventories.
* Water sources at the two roof turns made the isolated roof produce meal, but did not align the drops. The full farm **lost 4,072 ± 64 stored bone meal/h** in three runs.
* Waterlogged chests at the same turns changed that to a **gain of 5,137 ± 91/h** over the same window (ticks 4,000–12,000).
  All three runs started with 4,096 meal. They ended with 4,491, 4,494 and 4,481 in stationary inventories.
* In the isolated roof test, a feed of 30,000 moss blocks/h gave **2,901 ± 14 bone meal/h** over ticks 4,000–12,000.
  No moss grew in this test. It measures the distributor and composters separately.

All rates are from Fabric 26.3. The spread is the sample standard deviation over three runs.
The longer test gained **8,089 ± 154 bone meal/h** over ticks 16,000–28,000.
The final counts were 6,510, 6,470 and 6,477 after a start with 4,096 meal.
The full-farm count includes dispensers, hoppers, droppers, chests and boxes. It excludes carts and loose items.
It measures the change in stored meal after the warm-up, including consumption by the farm. It does not measure packed boxes per hour.
In the last run the stock was still in hoppers and dispensers. A separate 16,000-tick test primed the tower hoppers and supplied empty boxes to the loader.
The output box and final chests gained no meal in that trial. Sustained packed output remains unverified.

## Reuse the parts

The vanilla `compostable` providers give a guaranteed first layer. Each later input adds a layer with probability `p`.
Seven layers give one bone meal after 20 more ticks. The expected input is `1 + 6/p` items per meal.
`CompostCell` uses this yield and the environment's hopper speed. Its maximum input rate is an estimate because extraction also takes time.
A full moss-block supply gave **729 ± 20 bone meal/h** in one cell. The model predicts 767/h.
mc-tick reads the composter level for comparators but did not compost hopper input in this test. Use Fabric for composting.

The [compost bank](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/compost-bank.ts) uses three downward taps per channel segment.
Each tap doubles as a composter inlet. A routed hopper tree collects the products.
An early six-cell version used extra inlet hoppers. With only 8,000 warm-up ticks it stored 2,558 ± 13 meal/h.
Its first three taps still held most of the raw moss. Over ticks 24,000–40,000 the same version reached 2,888 ± 18/h.
Measure after the buffers fill when comparing banks.
The final bank uses six fewer hoppers. It delivered **2,887 ± 18 meal/h** at the same feed and warm-up.

The clocked [`waterComposter`](https://github.com/Ceiridge/redstack/blob/a95a5396d38f80eeb82691b2abaae33293a0bec9/examples/src/water-composter.ts) example feeds one cell through a generated channel.
Its first inlet let drops scatter onto the walls: 289 ± 6 meal/h. Closing the gap around the feeder gave **349 ± 2/h** (model: 352/h).
The `water-route` pulse test counts items after the channel drains. A running feeder normally has items in transit.

```sh
pnpm test:game:benchmarks tier-2-bonemeal-factory tier-2-compost-roof
pnpm test:game compost-cell water-route item-stream-trapdoor
```
