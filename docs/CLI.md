# redstack commands

Run `pnpm build` after you edit TypeScript. Run `pnpm test` to build and run the unit tests.
`pnpm redstack` runs `node apps/cli/dist/main.js`. Use a compiled module or append `#name` for a named export.

## Check and export

```sh
pnpm redstack check examples/dist/pumpkin-carving-hub-v2.js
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

## Measure and compare

Follow the [Fabric setup](../packages/backend-fabric/README.md) first. Use `node --env-file=.env apps/cli/dist/main.js` in place of `pnpm redstack` to load server settings from `.env`.

```sh
pnpm test:game water-composter
pnpm test:game hub2-day
pnpm redstack compare examples/dist/pumpkin-carving-station.js examples/dist/pumpkin-carving-hub-v2.js
node --env-file=.env apps/cli/dist/main.js release examples/dist/pumpkin-carving-hub-v2.js hub2-hour hub2-operator -o out/release
```

`release` checks palettes, runs the scenarios, reads back the exported schematic and writes a viewer and `release.json`.
Exit codes: `0` passed, `1` failed, `3` skipped a test. Use `--backend mc-tick` for supported redstone tests.
Use Fabric for tests with a player.

`hub2-day` tests 14 hours of production in four [shifts](../packages/backend-fabric/README.md#shifts-on-one-build).
The player stops three times to empty the chest and restock the hub.
See `out/reports/hub2-day.report.json` for the samples and service times.

| Command | Purpose |
|---|---|
| `test scenarios.js name` | Run an in-game scenario or logic testbench. |
| `probe scenarios.js name --at 0,100` | Inspect blocks and items at specific ticks. |
| `shrink scenarios.js name` | Find blocks that the test can do without. |
| `squeeze scenarios.js name` | Move components closer and test the result. |
| `economy farm.js` | Estimate costs, income and break-even time. |
| `optimize plan.json` | Compare plans for the available AFK spots. |
| `market` | [Value items and recipes](ECONOMY.md). |

## Publish the carving builds

Run these commands in order on one Fabric server. The last command places the files without neighbour updates.
It tests the [hub](designs/pumpkin-carving-hub-v2.md#operate) with two stock levels. The station test takes one game hour.

```sh
node --env-file=.env apps/cli/dist/main.js all examples/dist/pumpkin-carving-hub-v2.js -o out/pumpkin-carving-hub-v2.litematic --data-version 4790 --settle
node --env-file=.env apps/cli/dist/main.js all examples/dist/pumpkin-carving-station.js -o out/pumpkin-carving-station-filtered.litematic --data-version 4790 --settle
node --env-file=.env apps/cli/dist/main.js test examples/dist/carving-exports.js hub-export hub-export-day station-export
```

Share each `.litematic` with its matching `.html`. In **Operate**, select a numbered button to see the block and its instructions.
