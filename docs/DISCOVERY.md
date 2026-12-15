# Find a farm to design

`discover` ranks harvest methods before you write a farm. The result gives you a target for a TypeScript design.
`profit` compares existing builds. `optimize` assigns them to sites.
Use [`find`](SITE-SEARCH.md) for mixed sites and short trades.

## Run a study

1. Run `pnpm build` from the repository root.
2. Set `REDSTACK_GAME_JAR` to the [Fabric server](../packages/backend-fabric/README.md) game JAR.
3. Run `pnpm redstack discover list` to see the units and conditions.
4. Choose a price sheet. Use `--prices` for JSON or `--market` for CSV.

```sh
pnpm redstack discover --prices examples/prices/workshop.json --units 100 --hours 2
pnpm redstack discover --automatic --top --units 840 --recovery 0.9 --hours 5 --against sugar-cane-shuttle -o out/study.json
pnpm redstack discover source:sugar_cane --top --units 840 --item paper --min-rate 2600
pnpm redstack discover --supply compact-moss --buy none --top
pnpm redstack discover --kills iron_golem=100 --top
```

The last four commands use the local `out/donut-market.csv` capture.
`--top` includes limited orders with observed volume. `--buy none` stops all purchases.
`--item` limits sales to one item. `--min-rate` requires that much net production per hour.
`--json` prints the full study. `-o` writes it to a new JSON file.

## Compare events and mobs

```sh
pnpm redstack discover --kills creeper=300,skeleton=120 --top
pnpm redstack discover spawner:skeleton --top
pnpm redstack discover raid --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@120
pnpm redstack discover event:lava_bucket --units 40 --hand-actions 150
```

The first three studies each cover one site. Extra units do not multiply them.
The spawner assumes four successful spawns per cycle and immediate removal.
Check actual kills. The raid study compares one and two bottles per Hard raid.
It searches straight spawn strips near a bed, derives the fall height and
clock period, and prices the environmental loot. It includes witch drops
that the [existing build](experiments/raid-farm.md) discards.
The sales and purchases above are assumptions. They need real fills.

The catalog also includes eggs, armadillo scutes and dripstone cauldrons.
Cauldrons require buckets and manual collection. Use [`find --ideas`](SITE-SEARCH.md)
to compare estimated build time, space and handling before choosing a layout.

## Read the result

- Each [source](SOURCES.md) describes a harvest method and its conditions.
  `--units` limits the number of whole units. The default is one.
  A pumpkin stem needs four possible fruit sites. A cane column needs water.
  Equal unit counts do not imply equal space or server load.
- `--recovery` scales net drops after replanting. The default assumes full recovery.
  Allow for harvest delays and missed drops. Keep enough planting stock for bad harvests.
- `--automatic` excludes harvest methods with a required manual pick, break or placement.
  In 26.3 this leaves 19 of 41 plant methods plus eggs and scutes. Test the machine separately.
  `--hand-actions` sets an hourly budget for these tasks instead. Allow for travel between plants.
- `--supply` uses one built bone meal farm. The crop can run only as fast as the farm delivers meal.
  The report gives the active fraction of each crop unit in `source.supply.duty`.
  The supplier alone is the default reference. With `--report`, its measured output also limits the crop.
  If you name a different `--against` build, the report applies to that build instead.
  The model gives no credit for unused feed.
- `--kills` takes the observed hourly rate for one site. The example uses a hypothetical rate.
  The [entity tables](ENTITY-LOOT.md) give mean drops per qualifying kill. They give no spawn rate.
- `--against` uses the reference farm's own flow model. The comparison includes available processing for both sides.
  `winner` names the best new candidate. `recommendation` keeps the reference on a tie.
  `unitsToBeat` gives the smallest unit budget that earns more than the reference for that candidate.
- `--stations auto` allows up to 64 machines per automatic station kind. This is the discovery default.
  `--stations crafting=2,smelting=4` limits the study to those machines.
  Each setup needs whole machines. The report gives their load and the input rate per job.
  For recycling in a furnace, discovery accepts equipment from the farm or market. It excludes manufacturing tools for scrap.
- `feeds` counts average hopper lanes for the harvest. `packing` sizes output storage for `--hours` between visits.
  It includes partial boxes and unsold stock. These are requirements for a future build.
  Each machine has its own local storage limit in `jobs[].builds[].unattendedHours`.
- `marketBalance` lists purchases and sales after internal consumption. It separates limited orders from bulk sales and unsold stock.

The ranking uses operating profit. A new source has no measured build cost or footprint.
Some harvests need a player. Check the source requirements before planning AFK operation.
The [workshop limits](WORKSHOP-CAPACITY.md) still apply.

## Example: pumpkin seeds

The Donut capture from 2026-12-11 values a pumpkin at 81 and four seeds at 96.
Buying the pumpkin costs 96. Only home-grown pumpkins gain 15 each from processing instead of direct sale.

The first study assumed wet farmland under every fruit. That put pumpkins first.
The [Fabric probe](experiments/pumpkin-harvest.md) showed why the result did not hold.
The soil turns to dirt before the observer fires. The working design uses four mud sites per stem.
Four stems delivered 52 ± 7 pumpkins/h in the first three Fabric runs.
After the pause fix they delivered 56.22 ± 3.01 in three more runs. The corrected model predicts 52.73.

At 90% recovery the model gives 9,967 pumpkins/h from 840 mature stems.
One crafter handles 2,000 pumpkins/h. It delivers 8,000 seeds/h.
The model puts five crafters at 99.7% load. The estimate is 956,812.50/h.
The original three-layer [shuttle](experiments/sugar-cane-shuttle.md) gave 1,137,780/h at the same prices.
The current `--against sugar-cane-shuttle` compares the packed eight-layer build.

Try a larger design budget:

```sh
pnpm redstack discover source:pumpkin --units 1100 --recovery 0.9 --hours 5 --top --against sugar-cane-shuttle
pnpm redstack all craft:pumpkin_seeds~4
pnpm redstack all craft:pumpkin_seeds~3
```

The model needed at least 999 stems to beat the three-layer prototype at 90% recovery.
The full build must deliver more than 11,851.875 pumpkins/h to do so.
At 1,100 stems the study proposes two rows with seven crafters at 93.2% load.
The average harvest needs two hopper lines into the distributor. The seeds need at least six lines out.
At full speed each local output chest fills in 0.432 hours. Connect the drains before a five-hour run.
The output needs 153 shulker boxes for those five hours. The projected profit is 1,252,968.75/h.
The study does not prove that the stems and transport fit at one AFK site.

## Turn the study into a test

1. Write the harvest cell and the assembly in TypeScript. See [cane-harvest.ts](../examples/src/cane-harvest.ts).
2. Check two built sizes with `pnpm redstack compare cane-harvest#small cane-harvest`.
3. Test collection with fully grown plants. Check the pause and restart separately.
4. Measure natural growth on Fabric. Use at least three repeats at random tick speed 3.
5. Compare the next idea against that measurement.

```sh
pnpm redstack test cane-harvest cane-harvest-growth-13
pnpm redstack discover source:sugar_cane --units 13 --top --against cane-harvest --report out/reports/cane-harvest-growth-13.report.json
pnpm redstack test pumpkin-harvest pumpkin-harvest-growth-4
pnpm redstack discover source:pumpkin --units 4 --top --against pumpkin-harvest --report out/reports/pumpkin-harvest-growth-4.report.json
```

Use the module's own production test without `--converge`.
Redstack checks its fingerprint and block layout. It checks the report summary and expectations again.
Only a passing Fabric rate test can replace the reference outputs. Input costs still use the assembly model.
The [cane experiment](experiments/cane-harvest.md) explains why full collection can still give poor hourly output.
