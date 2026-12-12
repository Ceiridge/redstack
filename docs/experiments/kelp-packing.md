# From kelp plant to packed dried kelp blocks

> Removed from the examples: without bone meal the bed made 2–6 blocks/h, with one fertilized stem 320/h; the kelp factory version 2 makes 11,480 per module ([kelp-factory.md](kelp-factory.md)). The code and its scenarios are in commit ab857d4 (`git checkout ab857d4` to rerun the commands below). `BatchHopper` stays in the stdlib with its own scenario.

Seven stems feed a hopper bed, five charcoal smokers, a nine-slot crafter and a single `ShulkerLoader`.
The natural variants use no bone meal. The assisted variant fertilizes **one** of the seven stems.
The harvest never passes through a player inventory.

| Design | Harvest control | Smoker input | Footprint, including storage | Height |
|---|---|---|---:|---:|
| `natural` | 24-tick square wave | Direct | 20 × 11 | 14 |
| `batch` | Same | Batches | 20 × 11 | 16 |
| `pulse` | Two-tick pulse every 98 ticks | Batches | 22 × 16 | 16 |
| `assisted` | 24-tick square wave; dispenser under one plant | Direct | 27 × 11 | 14 |

## Run the farm

Stock the fuel barrel with charcoal. For the assisted variant, fill the separate row of bone meal barrels.
The long-run export has a second tier above ten of them; it uses the same footprint.
Put empty shulker boxes in the loader's supply hopper. The first empty box is already in place.
Release the powered lever to start. Power it to stop harvesting; items already in the processing line continue to the loader.
Collect full boxes from the final chest. If the empty-box supply ran dry, place a box in the loader before restarting.
The export viewers mark these blocks.

## What the tests count

Fabric 26.3, vanilla random tick speed 3, 72,000 game ticks per hour. Each short scenario resets the farm three times.
Natural runs use the last three hours of a four-hour run. Assisted runs use the last hour of a 2.5-hour run.
We sample at 12,000-tick intervals and use the actual tick difference between samples.

- In the short tests, count finished blocks in all inventories, including the box being filled. These are **production** figures.
- To estimate harvested kelp that reached inventory, add the changes in raw kelp, dried kelp and nine times the change in blocks.
  This does not count drops that missed the collection bed. A growing raw buffer is not finished output.
- Charge the decrease in all charcoal and bone meal stocks over the same interval. A charcoal item still burning at a sample boundary has already left stock.
- The separate delivery test counts finished blocks **only inside boxes in the output chest**. It also counts the input reserves.
  The price of a reusable box can be set to zero without treating partially filled boxes as sales.

## Why the harvest clock and buffer matter

With direct feed, even a single kelp can start a fresh charcoal burn. In the first three natural runs,
the smokers used 15.8 ± 1.2 charcoal/h for only 2.0 ± 0.3 blocks/h.
Keeping the same harvest clock but holding kelp until there was enough to smoke cut that to
2.3 ± 0.6 charcoal/h for 1.9 ± 0.4 blocks/h. Each comparison uses sample standard deviation.

The `BatchHopper` opens at comparator level 2 (23 items that stack to 64). Feedback holds the gate open until the buffer empties.
In an isolated mc-tick trial, the first version left the last item in the extraction hopper. Its lock returned before the hopper cooldown ended.
The final repeater at delay 4 lets that item out. On Fabric, drops of 23, 23 and 22 sent exactly 46 kelp to the chest. The last 22 stayed upstream.

The short square wave also leaves the piston in the growth cell for half the cycle. The natural pulse variant instead uses
both edges of a 196-tick clock: two ticks of power, then time for water to refill the cell and kelp to grow.
It delivered **5.89 ± 0.19 blocks/h** and used **7.11 ± 0.38 charcoal/h**.
The duty-cycle model predicts 5.33 blocks/h; it estimates available growth time and does not predict the timing of individual batches.

For the assisted bed, the model predicts about 335 blocks/h if all collected kelp reaches the press.
The measured short-run rate was **320 blocks/h** in all three runs, at **3,000 bone meal/h** and **360 charcoal/h**.
Raw stock still increased by **129 ± 2 kelp/h**. This is why multiplying raw production by the recipe ratio overstates short-run sales.
The modeled fuel supply of 450/h is the capacity of five busy smokers, not their measured consumption.

| Final three-run series | Harvest reaching inventory, raw equivalents/h | Finished blocks/h | Charcoal used/h | Bone meal used/h |
|---|---:|---:|---:|---:|
| Natural, direct | 17.6 | 2.0 | 15.3 | 0 |
| Natural, batches | 16.9 | 2.1 | 2.7 | 0 |
| Natural, batches and short pulses | 50.7 | 5.9 | 7.1 | 0 |
| Assisted | 3,009 | 320.0 | 360.4 | 3,000.3 |

At the end of the short assisted runs, raw stocks were 1,365–1,370 and dried stocks were 3–8 items.
These stocks earned no revenue in the comparison. Natural pulse runs ended with 3–15 raw kelp, 2–8 dried kelp
and 19–20 finished blocks; none had filled a box.

## Full-box delivery

One assisted run started with no kelp or finished product. The final chest received two boxes automatically.
The samples below show the first observation of each delivery. Sampling locates a box change to within ten game minutes.

| Tick | Full boxes in chest | Blocks inside those boxes | Bone meal remaining | Charcoal remaining |
|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 36,288 | 5,184 |
| 420,035 | 1 | 1,728 | 18,787 | 3,079 |
| 792,066 | 2 | 3,456 | 3,286 | 1,004 |
| 840,001 | 2 | 3,456 | 1,288 | 824 |

Across the entire 11 h 40 min run, **296.2 blocks/h** left in full boxes. The next box contained 175 blocks at shutdown.
Another 2,393 raw kelp and four dried kelp remained in inventory. None of those three stocks counts as a delivery.
Between the two delivery samples the line used **15,501 bone meal and 2,075 charcoal** for one box in **5 h 10 min**
(334.4 delivered blocks/h). This is one observed repeat interval, not a long-run average.

## Reproduce

```sh
pnpm build
pnpm test:game batch-hopper kelp-packing-natural kelp-packing-batch kelp-packing-pulse kelp-packing-assisted kelp-packing-full-box
```

See `out/reports/kelp-packing-*.report.json` for the inventory samples. To value a run, multiply its finished block rate by the
sale price, then subtract the measured input costs. Divide by the footprint to compare farms that occupy different areas.
For cash from box sales, use the delivery samples. A tick sprint measures game hours at 20 TPS; it does not establish production-server TPS or market depth.
