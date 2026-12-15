# Choose a farm and its processing steps

Use [discovery](DISCOVERY.md) to compare new harvest methods.
`profit` compares one copy of each built farm. It selects the highest operating profit per hour.
The model can also choose to build nothing. `optimize` can combine farms at several sites.

## Run a comparison

1. Run `pnpm build`.
2. Set `REDSTACK_GAME_JAR` to the Minecraft 26.3 server JAR or use the [Fabric setup](../packages/backend-fabric/README.md).
3. Run these commands from the repository root.

```sh
pnpm redstack profit compact-moss cactus-farm --prices examples/prices/workshop.json
pnpm redstack profit cactus-farm --prices examples/prices/workshop.json --item green_dye --min-rate 40
pnpm redstack optimize examples/workshop.json
```

The [example prices](../examples/prices/workshop.json) are fictional.

| Candidate | Sale per hour | Operating profit per hour |
|---|---:|---:|
| Moss, direct | 323.3 bone meal | 646.60 |
| Moss, crafter | 35.922 bone blocks | 1,293.20 |
| Cactus, furnace and crafter | 44.297 green dye | 314.51 |
| Both farms at one site with one fixed crafter | 35.922 blocks and 44.297 dye | 1,603.28 |

The [moss farm](experiments/compact-moss.md) starts with 42 bone meal.
Six Fabric runs gave 323.3 ± 4.5 surplus bone meal per hour.
The planner uses the surplus. It does not charge the seed every hour.
The cactus plan alone buys 4.983 coal per hour. It crafts blocks for the furnace.
With both farms, the only crafter makes bone blocks. The furnace uses 5.537 loose coal per hour.
Fractional runs describe averages over many hours.

## Use a market capture

```sh
pnpm redstack profit --all --top
pnpm redstack profit compact-moss cactus-farm hub kelp-smoker-station name-tag-hub --top
pnpm redstack profit hub --buy pumpkin,iron_ingot --stations crafting=1 --json
pnpm redstack profit compact-moss --buy none
```

`--market` defaults to `out/donut-market.csv`.
Only items with measured order flow can supply a [Donut](ECONOMY.md) purchase.
`--top` fills measured orders first. The shop takes the remaining surplus at its bulk price.
Auction listings and orders without measured flow set no hourly price floor.
Other buyers compete for the same supply. The model gives an upper bound at these prices.

`--item` limits sales to one product. `--min-rate` sets its minimum net output after internal use.
The direct comparison uses the same sale filter without a minimum.
`profit` follows the products of the selected farm through recipe ingredients.
It can buy fuel and make supplies such as shears.
It excludes purchases of the farm's own product line and unrelated resale chains.
`--all` ranks the [production examples](../apps/cli/src/targets.ts) after static checks.
The JSON report lists each candidate's direct profit and the inputs and outputs of each job.
If processing adds no profit, the planner prefers direct sale.

### Example: Donut capture from 2026-12-11

The original three-layer [sugar cane shuttle](experiments/sugar-cane-shuttle.md) delivered 2,646 paper/h over three hours on Fabric.
The capture gives a paper order price of 430. Selling all the paper gives **1,137,780/h**.
The second route uses 294 iron ingots/h at 1,530 each. It crafts nuggets and then name tags.
The shop pays 600 per tag. After iron costs, both routes give 430 per paper.
The direct route needs no extra machines.
The tag route needs two fixed crafters. The [seeded rows](designs/multi-craft.md) use 0.915 crafter-hours per hour in total.

For a new comparison with the packed eight-layer build, use:

```sh
pnpm redstack profit sugar-cane-shuttle --market out/donut-market-2026-12-15.csv --top --item name_tag --stations crafting=2
```

The carving hub sells 18,000 seeds and 4,500 carved pumpkins per hour for 1,080,000.
It buys 4,500 pumpkins at 96 each and uses 37.815 iron ingots for shears.
The estimate after purchases is **590,143/h**. An order for minecarts had no measured flow.
The old calculation included that order and raised the iron price from 1,530 to 2,200.
These estimates combine Fabric rates with captured prices. They do not measure income on Donut.

## Plan several sites

Start with [examples/workshop.json](../examples/workshop.json). Paths are relative to the plan file.
Use `prices` for static prices or `market` for a CSV capture.
Static prices can set `maxBuyPerHour` and `maxSellPerHour`. An omitted limit means unlimited volume.
`fee` applies to static sales. `top` applies to the CSV.

| Plan field | Meaning |
|---|---|
| `workshop.stations` | Number of installed processors of each kind at each site. A station has 3,600 seconds per hour. |
| `dedicated` | Each automatic setup needs whole machines by default. Set `false` to share time with free recipe changes. |
| `sites[].machineLimits` | Fixed machine limits by kind at one site. Omitted kinds get no machines. Time limits still apply. |
| `sites[].machineMaterials` | Bill of materials per machine by kind. This replaces the generated single-lane bill at that site. |
| `offers` | [Unlocked trades](TRADING.md) with finite stock. See [the librarian example](../examples/trading.json). |
| `sites[].processingSeconds` | Limit the available time at one site. For example, `{"smoking": 900}` reserves only 15 minutes per hour for smoking. |
| `workshop.seconds` | Estimated seconds per run by kind. |
| `workshop.recipeSeconds` | [Recipe timing](WORKSHOP-CAPACITY.md) by ID. Give `seconds` and a measurement `ref` or a numeric estimate. |
| `workshop.handSeconds` | Seconds of player work per run by kind. This replaces the automatic station for that kind. |
| `workshop.playerMinutes` | Shared hand work per staffed site per hour, from 0 to 60 minutes. |
| `demand` | Minimum net output per item per hour. The market can still buy this output. |
| `maxFarms` | Total farm count across all sites. A farm's `maxCount` applies per site. |
| `origins` | World origin per site ID for one copy. Set the site's `afk` and `simulationDistance` to check chunk coverage. |
| `horizonHours` | Amortize known building costs over this time. `buildCostComplete` flags missing prices. |

`optimize` shares the item balance across sites. It can select independent processing jobs.
It assumes free transport. For fixed origins within a site, `conflicts` lists
one world cell per incompatible pair. The solver can select either farm at
that site, but not both. It checks blocks, reserved cells and frame positions.
Two empty paths can overlap. Identical plain wall blocks can be shared.
The check does not place extra machines or test redstone interference.
For fixed setups it charges the known single-machine bills. Shared rows can cost less.
Chunk coverage alone cannot prove mob spawning or operator access.
The model limits accounts and mob caps. A site can also limit server time with `msptBudget`.

## Check the limits

`pnpm redstack market coverage --all` reads the JAR and checks one material per supported craft line.
Minecraft 26.3 gives 2,613 conversions and 1,202 standard craft grids.
Manual conversions include washing dyed shulker boxes, wetting dirt, tilling rooted dirt and scraping
solid copper blocks. The mud recipe reads `convertible_to_mud` from the JAR
and returns the empty bottle. These steps require manual work.
The generated lines passed 1,091 static checks.
The report lists skipped recipe types and trades. A static pass does not measure throughput.

`profit` starts with one crafter, furnace, smoker, blast furnace, brewing stand and composter.
`--stations` replaces that list. `--shared` lets jobs share a machine without setup time.
Cooking and brewing use game ticks. The CLI uses the actual flow model for supported craft lines.
Other recipes use [workshop estimates](WORKSHOP-CAPACITY.md).
The model assumes continuous fuel use. An idle furnace can waste fuel.
Fast furnaces halve the burn ticks and round down before charging fuel.
Other mechanics need a cycle time or a measured farm. Only `optimize` accepts explicit trade offers.

The direct solver accepts up to 300 expanded recipe choices.
For larger markets, use the [route screen in `find`](SITE-SEARCH.md#large-markets).
An optimal result applies to the supplied farms and model. Random yields use means.
For startup, the solver checks which inputs the selected farms can get from purchases and installed equipment.
If nothing can supply the first input, the solver rejects the loop.
It does not price the initial stock or simulate server plugins or transport between machines.
Use [dynamic flow](DYNAMIC-FLOW.md) to check queues. Use [Fabric](CLI.md) to check the actual build.
