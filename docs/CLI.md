# redstack commands

Run `pnpm build` after you edit TypeScript. Run `pnpm test` to build and run the unit tests.
`pnpm redstack` runs `node apps/cli/dist/main.js`. Use a compiled module or append `#name` for a named export.

## Check and export

```sh
pnpm redstack check examples/dist/pumpkin-carving-hub-v2.js
pnpm redstack preflight examples/dist/pumpkin-carving-hub-v2.js --profile donutGuess --origin=0,100,-16
pnpm redstack flow examples/dist/pumpkin-carving-hub-v2.js
pnpm redstack all examples/dist/pumpkin-carving-hub-v2.js -o out/hub.litematic
```

`all` writes the schematic, the HTML viewer and its JSON model. Use `build` for the schematic alone.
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

Follow the [Fabric setup](../packages/backend-fabric/README.md) first. Use `node --env-file=.env apps/cli/dist/main.js` in place of `pnpm redstack` to load server settings from `.env`.

```sh
pnpm test:game water-composter
pnpm test:game hub2-day
pnpm redstack compare examples/dist/pumpkin-carving-station.js examples/dist/pumpkin-carving-hub-v2.js
node --env-file=.env apps/cli/dist/main.js release examples/dist/pumpkin-carving-hub-v2.js hub2-hour hub2-operator -o out/release
```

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

## Set up another release

Export `releaseScenarios` from the design module. List the scenario names in order.
The viewer shows the first result. Define `scenarios` in that module or in `scenarios.js` beside it.
Without a list, redstack selects matching names and layouts. Explicit names on the command line override the list.

```sh
node --env-file=.env apps/cli/dist/main.js release examples/dist/pumpkin-carving-hub-v2.js hub2-first hub2-hour --settle --data-version 4790 -o out/quick
```

This command runs only two tests. For tests that restart the local server, add `--server-dir ../redstack-server`.
