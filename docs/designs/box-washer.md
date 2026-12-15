# Empty shulker box washer

The [single-click bench](../experiments/december-orders.md) washed one box per water level.
The operator confirmed sales on Donut. The target is a whole double chest with one held button.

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

## Compare the two sizes

```sh
pnpm redstack compare box-washer box-washer#short --market out/donut-market-2026-12-15.csv --top
```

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

## Operate

Build the trough with a dry bottom slab. Fill both ends above it. Fill the cauldron.
Keep the iron trapdoor closed. The lever starts on to pause the feed.

1. **Load.** Stand on the sea lantern. Look up and west. Load up to 53 empty dyed boxes in the upper chest.
   Keep one more in hotbar slot 1. Put a single empty bucket in the offhand.
2. **Wash.** Stand on copper under the dropper. Switch the lever off with an empty hand.
   Wait one second. Select slot 1. Face east through the water.
   Aim at the middle of the vertical cauldron wall under the piston.
   Hold right-click without sneaking. Keep your aim steady.
3. **Collect.** Release use after the batch. Switch the lever on. Empty the lower chest.
   Check for boxes in transit before starting another batch.

If you keep holding use after the last box, the bucket alternately drains and fills the cauldron.
Before each batch check for a full cauldron and a single empty bucket.
If you pause with a full bucket, select an empty slot. Fill the cauldron once before returning to slot 1.
If a box blocks the opening, pause the feed. Mine the box before adding water. Check its color before selling.
