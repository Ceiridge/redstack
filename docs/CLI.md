# redstack commands

Run `pnpm build` after you edit TypeScript. Run `pnpm test` to build and run the unit tests.
`pnpm redstack` runs `node apps/cli/dist/main.js`.

```sh
pnpm redstack --help
pnpm redstack list
pnpm redstack list hub
pnpm redstack test --help
pnpm redstack all cactus-farm
```

Use an example name or a compiled module path. `hub` means `pumpkin-carving-hub-v2`. `station` means the filtered `pumpkin-carving-station`.
`list` shows the production catalog used by `compare all`, `profit --all` and `find`.
Use `list scenarios` for component tests. [Logic benches](LOGIC.md) live in `packages/logic`.
Append `#name` for a variant. `sugar-cane-shuttle` defaults to `#packed`. Use `#eight` for chest storage.
`kelp-smoker-station` defaults to `#stationCompact20`. Use `#stationBank20` for a flat bank.
Use `-b` for `--backend`, `-j` for `--json` and `-o` for `--out`.

## Plan and diagnose

```sh
pnpm redstack catalog search shulker
pnpm redstack catalog transport --rate 18000 --distance 12 --rise 4
pnpm redstack interfaces hub
pnpm redstack simulate cactus-farm --ticks 72000
pnpm redstack test hopper-line-throughput -b mc-tick --reuse
pnpm redstack diff name-tag-hub-1 name-tag-hub-2
```

Use the [catalog](CATALOG.md) to compare transport options.
`interfaces` prints the [installed machine roles](FARM-PLANNING.md) as JSON.
`simulate` accepts assemblies with several products or a [JSON flow model](DYNAMIC-FLOW.md).
Use `--stock` to set the starting inventory. Empty inputs stay empty until the model supplies them.

```sh
pnpm redstack simulate name-tag-hub --ticks 5000 --stock name-tag-hub-2.supply:minecraft:paper=60,name-tag-hub-2.supply:minecraft:copper_nugget=40
pnpm redstack stress hub --list
pnpm redstack trim apps/cli/dist/fixtures/trim-detour.js production -b mc-tick --limit 2
```

The simulation delivers 40 tags and leaves 20 paper.
`stress` generates [physical tests](PHYSICAL-CHECKS.md) for the installed equipment.
`trim` [tests physical edits](BUILD-OPTIMIZATION.md) against the original build.
Use [repair](REPAIR.md) to isolate a fault and retest a change.
Only `test` accepts [cached results](TEST-CACHE.md).
`diff` accepts designs and schematic files. It shows the first 20 changes at their original coordinates.
Use `--json` for all changes with inventory data. Use [--align](NUCLEATION.md) to compare a shifted copy.

## Choose a farm and a recipe

```sh
pnpm redstack market coverage --all
pnpm redstack find --hours 5 --share 0.1 --stacks 250
pnpm redstack find --lifetime 12 --build-speed 900 --space-scale 25000
pnpm redstack find --switches
pnpm redstack find --hours 5 --visit-minutes 5
pnpm redstack find --ideas --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@120
pnpm redstack find --capture path/to/orders.jsonl --capital 1000000
pnpm redstack find --market out/donut-market-2026-12-15.csv --previous path/to/2026-12-11.jsonl --capture path/to/2026-12-15.jsonl --hours 5
pnpm redstack discover list
pnpm redstack discover raid --assume ominous_bottle=1100@34
pnpm redstack discover --top --units 840 --recovery 0.9 --against sugar-cane-shuttle
pnpm redstack discover --supply compact-moss --buy none --top
pnpm redstack profit --all --top
pnpm redstack profit compact-moss cactus-farm --prices examples/prices/workshop.json
pnpm redstack optimize examples/workshop.json
pnpm redstack optimize examples/trading.json
pnpm redstack all craft:bone_block
pnpm redstack all craft:name_tag@iron_nugget+paper~2
pnpm redstack list craft:shears
```

These commands read the Minecraft 26.3 server JAR. Set `REDSTACK_GAME_JAR` to its path or use the local Fabric setup.
See [site search](SITE-SEARCH.md) for mixed sites and short trades.
See [farm discovery](DISCOVERY.md) for design targets and [workshop planning](WORKSHOP.md) for supply limits.

## Check and export

```sh
pnpm redstack check hub
pnpm redstack preflight hub --profile donutGuess --origin=0,100,-16
pnpm redstack flow hub
pnpm redstack all hub
```

`all` writes the schematic, the HTML viewer and its JSON model. Use `build` for the schematic alone.
Files go to `out/` by default. Hub, station, console and `craft:` previews go to `out/preview/` to protect the release copies.
Use `-o out/farm.schem` for Sponge format.
Use `render` with `-o out/hub.html` or `-o out/hub.svg` for a viewer or a plan.
Use `inspect farm.litematic -o out/farm.html` to examine a file you already have.

| Option | Effect |
|---|---|
| `--palette deepslate`, `timber`, `quartz` or `none` | Select building materials by role. |
| `--decor` | Add trim and lighting with the selected palette. |
| `--data-version n` | Export for a specific Minecraft data version. |
| `--settle` | Let Fabric update blocks for 200 ticks. Save the water, redstone connections and comparator strengths. |
| `--report file.json` | Show test results and findings in the viewer. |
| `--baseline before.report.json` | Compare the earlier run with `--report` in the HTML viewer. |

## Measure and compare

Follow the [Fabric setup](../packages/backend-fabric/README.md) first.
Game commands read `.env` from the working directory. Existing environment settings take priority.
Without a test module, `test` looks up the test name in `examples/dist/scenarios.js`.
`test hub` selects the hub release list. `test hub --list` prints the names without running them.
Use `release` for a fresh test of the settled file.

```sh
pnpm redstack test compact-moss
pnpm redstack test box-washer box-washer-batch box-washer-pause
pnpm redstack compare station hub
pnpm redstack compare all craft:golden_apple --density --top --market out/latest.csv
pnpm redstack release hub hub2-hour hub2-operator --settle -o out/release
```

`compare all` includes the production catalog and any extra designs you name.
`--density` ranks by hourly profit after inputs divided by the full box volume,
including reserved cells. An unavailable input leaves the score blank in JSON.
Service time uses the earliest of scheduled visits, full outputs and empty
declared input bins. This assumes primed machines and balanced feeds. A cold
start also takes stock to fill the internal buffers.

`release` checks palettes and reads back the exported schematic.
It runs the scenarios and writes a viewer and `release.json`.
Exit codes: `0` passed · `1` failed · `3` incomplete.
Use `--backend mc-tick` for supported redstone tests.
Use Fabric for tests with a player.

`hub2-day` tests 14 hours of production in four [shifts](../packages/backend-fabric/README.md#shifts-on-one-build).
The player stops three times to empty the chest and restock the hub.
See `out/reports/hub2-day.report.json` for the samples and service times.

| Command | Purpose |
|---|---|
| `test scenarios.js name` | Run an in-game scenario or logic testbench. |
| `preflight farm.js --profile server.json` | Check [server settings and AFK coverage](SERVER-PROFILES.md) before you build. |
| `search scenarios.js --all --item id --backend fabric` | [Rank variants](OPTIMIZATION.md) by measured output. |
| `compare-reports before.report.json after.report.json --tolerance 0.02` | Detect failed tests and product rate drops above 2%. |
| `probe scenarios.js name --at 0,100` | Inspect blocks and items at specific ticks. |
| `shrink scenarios.js name` | Find blocks that the test can do without. |
| `squeeze scenarios.js name` | Move components closer and test the result. |
| `economy farm.js` | Estimate costs, income and break-even time. |
| `optimize plan.json` | Compare plans for the available AFK spots. |
| `market` | [Value items and recipes](ECONOMY.md). |

## Publish the carving builds

Start the [local Fabric server](../packages/backend-fabric/README.md) in `../redstack-server`.
Run one command at a time from the repository root.

```sh
pnpm release:hub
pnpm release:station
```

The commands write to `out/hub-release/` and `out/station-release/`.
Both use `release --settle --data-version 4790`. Fabric lets the build settle for 200 ticks.
Redstack writes the `.litematic` and reads it back. Each scenario places those blocks without neighbor updates.
The viewer shows the same blocks. Its materials list counts the blocks you place by hand.
`release.json` records the SHA-256 of the file under `replay.sha256`. Check for `status: "pass"` before sharing.

The [hub](designs/pumpkin-carving-hub-v2.md#operate) tests include four shifts and two recovery tests.
The station tests include one hour of production.
Share each `.litematic` with its matching `.html`. In **Operate**, select a numbered button to see the block and its instructions.

For copies outside the release directories, use these names for both files:

| Release file stem | Published file stem |
|---|---|
| `hub-release/pumpkin-carving-hub-v2` | `pumpkin-carving-hub-v2` |
| `station-release/pumpkin-carving-station` | `pumpkin-carving-station-filtered` |

The shorter station name outside the release directory belongs to the older catcher design.
Compare the SHA-256 of each copy with its own release report.

## Set up another release

Export `releaseScenarios` from the design module. List the scenario names in order.
The viewer shows the first result. Define `scenarios` in that module or in `scenarios.js` beside it.
Without a list, redstack selects matching names and layouts. Explicit names on the command line override the list.

```sh
pnpm redstack release hub hub2-first hub2-hour --settle --data-version 4790 -o out/quick
```

This command runs only two tests. For tests that restart the local server, add `--server-dir ../redstack-server`.
