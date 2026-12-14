# Size a workshop for a production plan

Two recipes can fit in one crafter-hour but need two different grids.
`sizeWorkshop` counts the machines for each [workshop](WORKSHOP.md) job at each site.
A job uses one recipe with a fixed set of input and output quantities.

```ts
import { optimizePlan, sizeWorkshop } from "@redstack/economy";

const { plan } = optimizePlan(ctx, { maxCountPerProcess: 1 });
const rows = sizeWorkshop([...ctx.processes.values()], plan);
```

Pass the same processes that the solver used. The list includes the farms.
The report skips farms and zero runs. An unknown process ID causes an error.
The default report sizes fixed setups. Pass `ctx.sites` as the third argument to follow each site's limits.
Sites without `machineLimits` pool the time for all recipes on the same station kind.

## Read the result

Each row covers one `siteId` and `station`. Each job in `jobs` gives its `recipeId` and its `runsPerHour`.
Multiply `inputsPerRun` and `outputsPerRun` by that rate to size the supply and collection lines.

| Field | Meaning |
|---|---|
| `secondsPerHour` | Sum of runs per hour times seconds per run |
| `machines` | Sum of `ceil(job.secondsPerHour / 3600)` for fixed setups |
| `shared` | If true, add all job times before rounding up the machine count. |
| `utilization` | Fraction of the full machine hours in use: `secondsPerHour / (3600 * machines)` |
| `playerMinutes` | Minutes of hand work per hour on the `player` row |

`stationKey(process)` groups runs of the same job before rounding.
It uses the station and recipe ID plus the sorted item quantities.
Different ingredients or fuels need separate feeds. Different returns need separate drains.
Item order and process IDs do not change the setup.

Consider a target of 2,646 name tags per hour with paper and ingots as inputs.
One ingot makes nine nuggets. One nugget and one paper make one tag.

| Job | Runs/h | Estimated seconds/run | Seconds/h | Crafters |
|---|---:|---:|---:|---:|
| Ingots to nuggets | 294 | 4 | 1,176 | 1 |
| Paper and nuggets to tags | 2,646 | 0.8 | 2,116.8 | 1 |

The two crafters use 3,292.8 seconds per hour in total. Their average `utilization` is 45.7%.
The solver can share a time budget across jobs.
To enforce dedicated counts during optimization, set `site.machineLimits` as well as `site.processingSeconds`.
For two full-time crafters these limits are `{ crafting: 2 }` and `{ crafting: 7200 }`.
The report assumes continuous operation. It does not reserve time for downtime or check the physical layout.

For dried kelp blocks, each run needs nine dried kelp.
At 3,200 blocks/h the model needs 40 smokers and four single-feed crafters.
At 6,400 blocks/h it needs 80 smokers and seven crafters.
These are estimates for continuous supply with one fuel.
The [smoker station tests](experiments/farm-automation.md#which-smoker-station-uses-less-server-time-per-block) measured the output of two specific builds.

## Set a cycle time

`processingSteps` reads times from `Workshop`. A cycle is one recipe run on one machine.
For a measurement, divide elapsed seconds times active machines by completed runs.
The [two-grid test](experiments/name-tag-factory.md#compact-version-name-tag-compact-) delivered 9,000.3 tags per hour on Fabric.

```ts
const workshop = {
  stations: { crafting: 2 },
  recipeSeconds: {
    "minecraft:name_tag": {
      seconds: 2 * 3600 / 9000.3,
      ref: "docs/experiments/name-tag-factory.md: name-tag-compact-2, Fabric 26.3",
    },
  },
};
```

Use the exact conversion ID. The time applies to all variants of that ID.
Use the example only for grids and feeds that match the experiment.
`recipeSeconds` takes priority over `handSeconds` or `seconds` by kind.
It changes the time only. It does not enable a station or switch a hand job to automatic operation.

The object form needs a nonempty `ref`. The process stores it in `source.ref`.
The job reports `basis: "measured"` and the same `ref`.
A bare number such as `recipeSeconds: { "minecraft:name_tag": 1 }` gives an estimate.
`yieldBasis` describes the recipe yield separately.

## Default times for automatic stations

The defaults use `ticksPerSecond: 20` and `hopperTicks: 8` per item.
Explicit times already use seconds. Changes to the tick rate do not scale them.

| Station | Cycle in game ticks |
|---|---|
| [Single feed](../packages/stdlib/src/craft-line.ts) | For one ingredient and one product with no increase in item count: input transfer time with an eight-tick minimum. |
| [Other crafts](../packages/stdlib/src/processing.ts) | One feed per ingredient up to four. Above four the estimate uses one feed for all inputs. One drain takes all outputs and returns. |
| [Composter](../packages/stdlib/src/composting.ts) | For `n` expected inputs per meal: `(n - 1) * hopperTicks + max(hopperTicks, 20)`. The last transfer overlaps ripening. |
| Furnace, smoker or blast furnace | The longest of recipe time and transfer times. Ingredients and fuel have separate feeds. The drain takes products and fuel containers. |
| Brewing | Recipe ticks per batch. |

Other crafts use the `CrafterRow` clock estimate.
The clock uses the slower transfer time between the busiest feed and the drain.
It starts with at least 12 ticks.
It adds 10% and rounds up to a multiple of four ticks.
The estimates assume full feeds and free drains. They do not prove that the grid accepts the items.

When recipe ticks set the pace, the timing basis is `game-mechanic`.
Feed and clock estimates use `estimate`. Cooking assumes continuous fuel use.
An idle furnace can waste fuel.

## Hand work and trades

Set `handSeconds` by kind and `playerMinutes` per staffed site.
For example, `{ stations: {}, handSeconds: { stonecutting: 2, trading: 3 }, playerMinutes: 10 }` gives both tasks 600 seconds in total.
Hand jobs share one player budget. The `player` row counts full-hour operators in `machines`.
Compare `playerMinutes` with the available minutes at that site.

Trading also needs a positive finite `Conversion.maxRunsPerHour`.
The solver shares that cap across sites and variants of the same recipe ID.
The workshop skips base trades without a cap.

## Search size

The solver uses a dense matrix. `processingSteps` stops at the 301st option and names the recipe.
It merges equivalent ingredient permutations and duplicate fuels before counting options.
Nine slots with two choices each give ten distinct mixes instead of 512 permutations.
Different items remain separate because supplies can run out.
To reduce the search, limit the price sheet or station kinds.

The [workshop tests](../packages/economy/src/processing.test.ts) check these calculations. Run `pnpm test` from the repository root.
