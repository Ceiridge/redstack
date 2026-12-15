# Item transport in water streams

Measured on the Fabric + Carpet test server, Minecraft 26.3. Scenarios at commit `a95a539`: `examples/src/water-experiments.ts`
(`node --env-file=.env apps/cli/dist/main.js test examples/dist/water-experiments.js <name>`). A channel one block
wide with glass walls, items spawned in its source cell (`feeds` spawn a share every 20 ticks, like a farm's
drops), hoppers in the floor ("taps") empty into chests below.

## Feed calibration

The `water-mixed-load` test initially delivered 8,858.2 ± 0 items/h in three runs.
Was the water channel too slow? A control fed a chest directly at 9,000 items/h for 4,800 ticks.
The expected count was 600 items. At intervals of 20, 80 and 400 ticks the chest held 570, 592 and 598 items.
Fabric ran one extra tick per sprint. The feeder counted only the requested ticks.

The feeder now uses elapsed production time for the next batch.
Each control delivered 600 items. The same channel delivered 8,984.2 ± 0 items/h in three runs.
Nine items were still in transit at the last sample. The test kept the original 1% tolerance.
See the [feed regression test](../../packages/backend-fabric/src/feed.test.ts) and [water fixtures](../designs/water-routing.md).

## Results so far

| Question | Result |
|---|---|
| Speed | 7 cells in 27 ticks (≈ 5 blocks/s) from a burst of 64 at the source |
| Ice under the water | No effect: stone, packed ice and blue ice all 27 ticks. The items float and never touch the floor |
| Taps at the shallow end (30,000/h fed) | 1 tap 9,000/h, 2 taps 18,000/h, **4 taps still 18,000/h** |

Why four taps at the end do no better than two: in shallow water (the last cells of a stream) items sink into the
bowl of the first hoppers they cross. The bowl is below the water, so nothing pushes them on; they wait there for
that hopper, which takes 2.5 items/s. The taps further down never see an item. A row of hoppers under the
**shallow** part of a stream is therefore a trap, not a distributor.

## Joints: a stream longer than 8 blocks

Water runs 7 blocks from its source. A plain source further down the channel pushes the water back towards the
first one and items stall between them. Three designs in proven farms keep a long stream level:

- **A wall sign over packed ice, then a new source** (the TNT duper cobblestone farm from donut.build). Water does
  not flow into the sign, so the new source cannot push back; items fly through signs; the packed ice keeps them
  sliding across the one dry cell.
- **A two-wide lane with the water switching sides every segment** (both designs below). Each segment has its own
  source at its start (in the kelp farm partly waterlogged chests in the corners). The other lane is filled with a
  block water does not flow into but items pass: glow lichen (kelp farm), or glass panes, whose open half the items
  use (slab crafter). The items run along the line between the two lanes and always touch the side that has water.
  Fences work the same way: their post sits in the middle of the cell, the line between the lanes stays free.
- **A one-block drop** every 8 blocks (classic; costs height).

Measured (16 cells, 6,000 items/h fed, the rest in transit at the end):

| Joint | Arrives at the end |
|---|---|
| Wall sign over packed ice, new source | 5,680/h |
| One-block drop | 5,680/h |
| Waterlogged fence in the side wall of a one-wide channel (at cell 7 or 8) | 0 – items stall where the two waters meet |
| Plain source in a side pocket | 0 – same |

So a second source beside a **one-wide** channel does not work; it needs the two-wide lane, where the old and the
new water never touch.

## ItemStream

`ItemStream({ joint, segments })` runs along local +z. The default is three segments with two `lichen` joints.
Feed loose items on the boundary between the lanes at `in`. The test drops cobblestone at x = 0.99.
The item hitbox touches both lanes. A drop in the middle of one lane does not have that alignment.
The two output cells are just beyond the last segment. The receiver supplies its own floor.

| Joint | Geometry | Cobblestone/h (mean ± sample SD, 3 runs) |
|---|---|---:|
| `lichen` | Water switches lanes every 8 blocks. Glow lichen covers the dry floor. | 71,640 ± 0 |
| `fence` | Same lane change with wooden fences. | 71,640 ± 0 |
| `pane` | Same lane change with glass panes. | 71,640 ± 0 |
| `sign` | Two wall signs over packed ice separate each pair of 8-block runs. | 71,640 ± 0 |
| `step` | Both lanes descend one block after each 7-block run. Only the inlet needs sources. | 71,640 ± 0 |
| `trapdoor` | The side inlet takes centered drops. A waterlogged chest aligns them under top trapdoors before the first lane change. | 71,640 ± 0 |

Run `pnpm test:game item-stream-lichen item-stream-fence item-stream-pane item-stream-sign item-stream-step item-stream-trapdoor` on Fabric 26.3.
Each scenario crosses two joints. A player beyond the outlet collects the items.
The test requests 200 items every 200 ticks and counts arrivals after each batch.
The server took 201 ticks for a 200-tick sprint. The reported rate uses actual game time.
All 15 runs ended with no loose items. This measures a load the stream can carry.
The saturation rate and throughput for unstackable items remain unknown.

An early fixture measured zero for all five joints. Its assembly contained the receiver but omitted the channel.
A second test fed 64-tick batches. It still had items in transit at the last sample.
Sampling at the end of each 200-tick batch gives the items time to reach the player.

## Taps under deep water

Four taps under the first cells after the source (water 7–4 deep) plus one at the end, 60,000 items/h fed:
**41,200/h** taken – against 18,000/h for four taps at the shallow end. In deep water the items float over full
hoppers and reach the next one; collectors and distributors belong right behind a source.

## Two designs studied

### Loader stream comparison

Does moving the taps closer to each source get slabs past full hoppers? Each test feeds finished tuff slabs directly into the stream.
The nominal input is 80,000/h in batches every 80 ticks. Each run lasts 12,000 ticks with a 4,000-tick warm-up.
The measurement counts slabs in boxes and storage chests. It excludes slabs still in hoppers.

| Fabric 26.3, three runs each | Slabs/h (mean ± SD) | Loose items at the end |
|---|---:|---:|
| `slab-loader-stream`: Mauschu's original loaders, feed at (17,5,4) | 11,182 ± 0 | 5,256 |
| `slab-stream-control`: same stream and floor taps, each tap pointing down into its own empty box | 36,005 ± 0 | 3,829 |
| `deep-water-distributor`: independent boxes under taps at distances 1, 2 and 3 from each of four sources | 76,016 ± 0 | 0 |

In the control, stacks stopped at (13,4,4) even with an empty box below each tap.
The deep-water layout delivered 2.11 times the control rate. Its first hoppers backed up but later taps still collected slabs.
One empty box per tap lasts the full test. This result does not measure box replacement.
The 41,600/h whole-farm benchmark below uses raw block input and a different delivery pattern.

An early fixture counted only the first box and reported 9,003/h. Giving each box its own storage port counted all twelve.
The default distributor model uses the measured aggregate. Rates for other segment counts or hopper speeds are estimates.
Run `pnpm test:game deep-water-distributor` and `pnpm test:game:benchmarks slab-loader-stream slab-stream-control`.

### Benchmark farms

Both downloaded by hand, not part of the repository (`examples/benchmarks/`, git-ignored); block entities
(crafter slots, contents) are now imported too.

Both are fed by throwing items into their water (`feeds` in the benchmarks).

**Kelp farm V2 "4 shulkers of kelp blocks per hour"** by Fsaulpaugh (schemat.io tu7vbz), 17 × 16 × 27, 1,779 blocks,
saved in data version 4671 (1.21.x). Bone blocks from four double chests → a one-slot crafter makes bone meal →
four dispensers around one kelp, an observer clock and a piston harvest it → bubble columns and two-wide lichen lanes
carry the kelp over 2 × 17 hopper pairs into 60 smokers → full-grid crafters press dried kelp blocks → a stream and a
bubble column carry them to storage. A chest-only benchmark incorrectly suggested that no kelp grew.
The raw kelp was in the smoker feed buffers. The lever at (12, 3, 18) drives the dried-block crafter clock.
See [the 26.3 start sequence and measurements](kelp-v2.md).

**Mauschu's Tuff and Deepslate Slab Crafter** (shulkr.com; design Mauschu, schematic Shadow), 48 × 9 × 23,
2,791 blocks, data version 5023 (26.3). 100 crafters with only the top row enabled (three blocks → six slabs), fed
from two-wide pane lanes over hopper rows and chests; the slabs drop into a water lane, a bubble column lifts them
into a serpentine stream over 25 shulker loaders. Raw blocks are thrown into the start of the top lanes (next to the
waterlogged chest at (20, 8, 1)); the lever at (32, 5, 4) switches it on (off: the blocks are distributed, nothing is
crafted).

| Fed (cobbled deepslate) | Slabs into boxes and chests | Notes |
|---|---|---|
| 20,000/h, 10 min | 16,600/h | 38 items on the ground |
| 40,000/h, 30 min | 24,400/h | 50 hoppers backed up |
| 80,000/h, 20 min | 41,600/h, falling | 65 hoppers backed up, 1,500 items fall out below |

The limit is the slab stream over the loaders, the same trap as in the experiment above: only the loader
hoppers of the first two rows are full (z = 4 and 8), the three rows after them get almost nothing – items lie in
the bowls of the full hoppers instead of floating on. 100 crafters could press far more (three blocks per craft). `redstack inspect tuff-deepslate-slab-crafter.litematic --report out/reports/slab-crafter-lever-80k.report.json -o x.svg` shows it: the backed-up hoppers cluster at the first loader rows, lost items lie in the stream above them and below the build.
