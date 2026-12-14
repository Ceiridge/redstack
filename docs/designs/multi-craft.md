# A seeded crafting line

## Compact two-input study

Beat the single golden apple line: 160 blocks, 8 × 10 × 17 including aisles,
1,000/h modeled and 1,000.8/h after warm-up on Fabric. Keep the two 54-slot
inputs, 54-slot delivery, one lever, saved seed and automatic recovery.

| Axis | Baseline and source | Candidate |
|---|---|---|
| Feed | The [row](../../packages/stdlib/src/processing.ts) extends the inlets to clear the overhead bus. One vanilla hopper carries 9,000 items/h. | Opposed hoppers directly under the supply chests. Each hopper pulls only one item per cooldown, so comparator level 2 still requires a backlog. |
| Timing | A [torch clock](../../packages/stdlib/src/redstone.ts) at 72 game ticks covers eight gold transfers at eight ticks each. | Keep that period. Stop the oscillator itself on either low input or a backed-up output. |
| Detection | The existing row routes the output alarm around the perimeter. The [comparator rule](https://minecraft.wiki/w/Redstone_Comparator) gives signal 2 at 23 of 320 items. | Stack the output detector between and below the two parallel input detectors. Combine the three alarms before the clock. |
| Access | Two aisles and a ladder underneath the row. | Put the accessible halves of all three chests on the same side. Descend three steps to one service point. |

Compare the two geometries on the same recipe before replay. A shorter line
must pass empty input, refill, pause, blocked delivery, restart and click tests.

Nonstackable output is a second target. A shulker box uses two shells and
one chest (26.3 `shulker_box` recipe). The general row rejects a stack size
of one: a single item in transit already gives signal 3. Compare the folded
line with and without a reference. Subtract a full water cauldron (3) at the
output detector. Two occupied hopper slots give 6 and trip the existing
two-dust threshold. The reference stays full. Each box still costs a slot.

The CLI now folds single grids with two ingredients by default.
Use `craft:golden_apple~row` to compare the original line.
The [Fabric trials](../experiments/folded-crafter.md) cover three output stack sizes.

## Shared rows

The target is 9,000 name tags per hour from two grids. Each grid needs one paper and one iron nugget per craft.
The [name tag experiments](../experiments/name-tag-factory.md) give the benchmark with copper nuggets.
The 26.3 recipe also accepts iron nuggets.

| Choice | Evidence | Design decision |
|---|---|---|
| Feed | The compact factory made 9,000 tags/h on Fabric with separate chests. The hub matched it with water streams. | Give each ingredient its own hopper and double chest per grid. |
| Pattern | [PatternCrafter](../COMPONENTS.md) made 2,000 pistons/h with four feeds. | Seed each open slot. Wait for all feed hoppers to reach comparator level 2. |
| Trigger | Two [CrafterRow](../COMPONENTS.md) grids made 3,986 pistons/h on one clock. | Share the clock and lever. A missing ingredient stops every grid. |
| Collection | An unguarded crafter spilled 571 nuggets on Horizon. The guarded row resumed at 9,000 tags/h. | Keep the barrel and monitored hopper above each output chest. |
| Layout | The compact factory used six blocks per grid. The general row uses eight. | Trade width for more recipes. Move the inputs out one block to clear the overhead clock supports. |

## What fits

`multiCraftLine(name, recipe, { lanes: 2 })` returns an `Assembly`. The default is one lane. The limit is four.
Use one to four distinct ingredients with a stack size of 64.
Use namespaced item IDs and a 3×3 grid. A dot or space marks an empty slot.
The caller supplies a valid game recipe without remainders or special item data.
The result must stack to 16 or 64. For two inputs and one lane, `{ folded: true }` also accepts nonstackable results.
One craft can produce up to one stack.

The [example](../../examples/src/multi-craft.ts) also unpacks iron ingots into nuggets.
For one ingredient the row uses a two-block pitch. Each chest feeds its grid from above.
The clock drives dust directly. The checker reports an unconnected signal port inside this version of `CrafterRow`.
The row models all deliveries at `out0`. The line splits that total equally across the installed chests.

With several ingredients the clock crosses the hold line at `(-1,-2,-5)` on longer rows.
The stone between the two wires keeps them separate. The line accepts `dust-cut` only at that crossing.

## Static comparison

| Build | Input per hour | Output per hour | Blocks | X × Y × Z | Minutes to fill output |
|---|---|---:|---:|---|---:|
| `#single` | 4,500 paper + 4,500 iron nuggets | 4,500 tags | 152 | 8 × 10 × 15 | 46.08 |
| default | 9,000 paper + 9,000 iron nuggets | 9,000 tags | 274 | 16 × 10 × 15 | 46.08 |
| `#wide` | 18,000 paper + 18,000 iron nuggets | 18,000 tags | 518 | 32 × 10 × 15 | 46.08 |
| `#nuggets` | 1,800 iron ingots | 16,200 nuggets | 143 | 8 × 9 × 12 | 25.60 |

`redstack compare` gives these steady rates for Vanilla 26.3. The clock period is 16 game ticks for tags and 80 for nuggets.
The model assumes regular refills. Each lane has 54 slots per ingredient and 54 output slots.
The local market sheet lacks a nugget purchase price. It also cannot supply 1,800 ingots/h.
The table gives flow estimates. See [Fabric measurements](../experiments/discovery.md) for output and tick time.

## Operation

1. Keep the west lever powered during setup.
2. Before you enclose each crafter, put one item in each recipe slot. Disable the empty slots.
3. Fill the labelled upper chests. For each tag grid allow 86 extra paper and 86 extra nuggets for startup.
4. Release the lever. One low feed or backed-up output holds all lanes.
5. Use the west ladder or the folded line's steps to reach the output chests. Empty them to resume.
6. To stop crafting, power the lever. The hoppers still load the grids and drain the last batch.

## Checks

`multiCraftTrials(design, recipe)` in `@redstack/testing` returns a map of scenario factories.
The production trials measure delivery after startup. `starved` withholds one input at the far end.
`full` blocks one output and checks the stock in its hopper and barrel.
`full-resume` empties the chest before measuring recovery. Each `operator` trial opens one double chest from the aisle.

```sh
pnpm build
pnpm redstack compare examples/dist/multi-craft.js#single examples/dist/multi-craft.js examples/dist/multi-craft.js#wide examples/dist/multi-craft.js#nuggets
pnpm redstack list examples/dist/multi-craft.js
node --env-file=.env apps/cli/dist/main.js test examples/dist/multi-craft.js production idle pause resume starved starved-resume full full-resume
node --env-file=.env apps/cli/dist/main.js test examples/dist/multi-craft.js single wide nuggets nuggets-full nuggets-resume
```
