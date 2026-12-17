# Empty shulker box washer

The [single-click bench](../experiments/december-orders.md) washed one box per water level.
The operator confirmed sales on Donut. The bench washes one double chest per batch.
The [AFK racks](#afk-extension) extend the same bench to one or two hours.

| Choice | Reference | Limit |
|---|---|---|
| Wash by hand | Java 26.3 `CauldronInteractions.shulkerBoxInteraction` | Three boxes per full cauldron. A second click places the plain box. |
| Move filled cauldrons past the player | [Cauldron](https://minecraft.wiki/w/Cauldron) | 18 full cauldrons for 54 boxes before a refill. |
| Fill by dispenser | [Vanilla limitation](https://feedback.minecraft.net/hc/en-us/community/posts/360038136192-Dispensers-Filling-and-Emptying-Cauldron) and `BucketItem.emptyContents` | A dispenser cannot use the player interaction. |
| Reuse one bucket | `CauldronInteractions.fillBucket` and `BucketItem.use` | An empty bucket takes water from a full cauldron. At level two it can reach a source on the sight line instead. |
| Supply one nonstackable item | `SettleChute` in `@redstack/stdlib` | One try every 36 ticks while empty. The item can wait on the plate. |
| Supply on demand | `PulseFeeder` and the [carving station](../experiments/pumpkin-carving.md) | One drop per pulse. Held use repeats every four game ticks. |
| Clear and collect | Java 26.3 block table and `AfkClicker` | A shulker box conducts power. A piston breaks it. A hopper moves one box every eight ticks. |

The first bench tests four clicks: wash, place, take source water and fill the cauldron.
At 20 ticks/s this gives a ceiling of 4,500 boxes/h before handling.
The test must count plain and dyed boxes separately. An empty hand can drain a full cauldron through the bucket.
Compare a short supply with a double chest before a long run.

## Size comparison

The short prototype is in commit `a95a539`. The production build uses the double chest.

Both use one AFK player. Both need one dyed box per plain box.
The December 15 sheet cannot supply 4,500 green boxes/h. Neither design has a supported hourly profit at that rate.
The [order check](../experiments/december-orders.md) covers short lots across colors.

| Supply | Blocks | Size | Build estimate | Boxes per load | Active time |
|---|---:|---|---:|---:|---:|
| Dropper plus first box | 56 | 7 × 5 × 5 | 54,460 | 10 | 8 s |
| Double chest plus first box | 58 | 7 × 6 × 5 | 54,910 | 54 | 43.2 s |

The estimate uses the December 15 buy quotes. It excludes water, the reusable bucket and the optional frame labels.
For missing quotes use four iron ingots per trapdoor and one redstone block per nine dust.
Price waxed cut copper as cut copper plus honeycomb.
At 1,300.01 plus 2% tax per input and 14,800 per sale the margin is 13,473.99 per box.
This assumes stocked inputs and open orders. The estimate excludes loading and sales.

The double chest saves four visits per 50 boxes for two extra blocks.
The [Fabric replay](../experiments/box-washer.md) tests this size.

## AFK extension

Empty boxes cannot stack or go inside another shulker. At 20 TPS each side needs
4,500 slots for one hour or 9,000 for two. Both sizes keep the four-click cycle.
Each rack has 14 columns of six or twelve double chests.

| Choice | Reference | Trade-off |
|---|---|---|
| Flat input | `stockBank` | 334 single chests and as many hoppers for two hours, before the output. |
| Vertical banks | `ChestTower`, `PulseFeeder` | One hopper per pair of double chests suffices at 9,000 transfers/h. Use the same column on both sides. |
| Output | [Hopper](https://minecraft.wiki/w/Hopper) and the bench comparator | Pull below the original chest. Split into columns with hoppers below the line. Full columns keep boxes in their hoppers until collection. |
| Access | Double chest lids and player reach | Put three chest levels on each landing. Keep the wash position and switch. |

| CLI design | Slots per rack | Chests | Hoppers | Blocks | Width × height × depth | Build estimate |
|---|---:|---:|---:|---:|---|---:|
| `box-washer-afk#one` | 4,536 | 338 | 185 | 768 | 11 × 29 × 16 | 1.54M |
| `box-washer-afk` | 9,072 | 674 | 353 | 1,460 | 11 × 53 × 16 | 2.94M |

`redstack compare` gives 4,500/h for both. The build estimates add the extra
blocks to the 54,910 bench. They use the December 15 order prices plus 0.01
and 2% tax. They assume a stonecutter for polished deepslate from cobbled deepslate.
The [Fabric tests](../experiments/box-washer.md#full-shifts) start with all stock on site.

## Operate

For a single chunk, keep the AFK player facing east.
Place the copper tile at local chunk coordinates X=6 and Z=13.
Allow 26 blocks above and below the copper tile for the two-hour version.
The one-hour version needs 14 blocks on each side.

Build the trough with a dry bottom slab. Fill both ends above it. Fill the cauldron.
Keep the iron trapdoor closed. The lever starts on to pause the feed.

1. **Load.** Keep one empty dyed box in hotbar slot 1. Put a single empty bucket in the offhand.
   Mix colors freely. Leave the output empty.
   - **Bench:** Stand on the sea lantern. Look up and west. Load up to 53 more boxes in the upper chest.
   - **AFK:** Take the ladder west of the sea lantern. Load the chests above the station.
     For one hour, add 4,499 boxes. For two hours, add 8,999.
     Start at the chest with the colored label. Wait 30 seconds for the hoppers to fill the dropper.
2. **Wash.** Stand on copper under the dropper. Switch the lever off with an empty hand.
   Wait one second. Select slot 1. Face east through the water.
   Aim at the middle of the vertical cauldron wall under the piston.
   Hold right-click without sneaking. Keep your aim steady.
3. **Collect.** Release use after the batch. Switch the lever on.
   - **Bench:** Empty the lower chest.
   - **AFK:** Take the ladder down. Empty the bottom chests first. The hoppers refill them from above.
     Check the chests again after the last transfer. Leave the hoppers in place.

If you keep holding use after the last box, the bucket alternately drains and fills the cauldron.
Before each batch check for a full cauldron and a single empty bucket.
If you pause with a full bucket, select an empty slot. Fill the cauldron once before returning to slot 1.
If a box blocks the opening, pause the feed. Mine the box before adding water. Check its color before selling.
