# Find a variant and compare test reports

`search` ranks variants by the delivery rate of **one item**, footprint, server time per tick or output per unit of server time.
Each variant is a named scenario from the same `scenarios` export that `redstack test` uses.
`compare-reports` reads two saved scenario reports offline.

To see both runs in the viewer, save each run in a separate directory.

```sh
pnpm redstack render examples/dist/pumpkin-carving-hub-v2.js --baseline out/recovery-proof/hub2-day.report.json --report out/hub-release/reports/hub2-day.report.json -o out/shifts.html
```

Select **Compare runs** on the test card. The table shows rates, server time per tick and ground items per run.
A dash means that the report lacks that measurement. The viewer marks problems from the second report on the build.

## Check variants first

From the repository root, build the CLI and examples:

```sh
pnpm build
node apps/cli/dist/main.js search examples/dist/kelp-smoker-station.js kelp-station-production-compact-20 kelp-station-production-compact-40 kelp-station-production-compact-80 --item dried_kelp_block --min-rate 3000 --max-footprint 200
```

The 40-smoker build fits both limits. These model rates include estimates.

| Smokers | Model: dried kelp blocks/h | Footprint (cells) | Result |
| ---: | ---: | ---: | --- |
| 20 | 1,600 | 126 | Too slow |
| 40 | 3,200 | 171 | Qualifies |
| 80 | 6,400 | 361 | Too large |

Without `--backend`, the search stops after the static checks and flow analysis.
`--static` makes this choice explicit. The command rejects `--static` together with `--backend`.

| Option | Meaning |
| --- | --- |
| `--item cobblestone` | Select one delivery item. The default namespace is `minecraft:`. |
| `--all` | Use every scenario in the module instead of listing names. Use this on a set of comparable variants. |
| `--min-rate n` | Set a minimum of `n` items/h for both the model and the measured mean. |
| `--max-footprint n` | Limit the area of the bounding box to `n` cells (X × Z). This includes reserved cells. |
| `--max-blocks n` | Exclude larger builds before running the backend. |
| `--max-frames n` | Limit item frames. Zero is valid. |
| `--max-mspt n` | Require a measured tick time of at most `n` milliseconds. |
| `--limit n` | Keep the first `n` static results or run at most `n` scenarios. Skips cost no trials. Failed tests cost one trial each. |
| `--rank rate` | Prefer the highest delivery rate. This is the default. |
| `--rank footprint` | Prefer the smallest area. Use `--min-rate` to keep the target output. |
| `--rank mspt` | Prefer the lowest milliseconds per tick. This needs a backend and timing data. |
| `--rank efficiency` | Prefer the highest measured items/h divided by ms/tick. This needs a backend and timing data. |
| `-o dir` | Write `search.json` and the individual test reports here. The default is `out/search`. |
| `--json` | Print the same JSON as `search.json` to stdout. |

The search rejects errors from the design checks or the flow model. Warnings stay in `diagnostics`.
The model counts items that reach storage. This includes items that pass through a transport line unchanged.
If the flow model has no product output, `search` can use the `delivers` rate from `compare`.
`modelSource` and `bases` show where the number comes from.
Only positive rates qualify. A missing model rate qualifies for measurement only without `--min-rate`.

## Measure the shortlist

For hopper transport, use the local mc-tick simulator after `pnpm mctick:build`:

```sh
node apps/cli/dist/main.js search examples/dist/scenarios.js hopper-line-throughput hopper-collector --item cobblestone --min-rate 8000 --backend mc-tick --rank mspt -o out/hoppers
```

For game confirmation, use a configured [Fabric test server](../packages/backend-fabric/README.md):

```sh
node --env-file=.env apps/cli/dist/main.js search examples/dist/scenarios.js hopper-line-throughput hopper-collector --item cobblestone --min-rate 8000 --backend fabric -o out/fabric
```

`--backend horizon` uses the Horizon settings from `test`. The search runs one scenario at a time.
The scenario controls the inputs, warm-up, duration and repeats.
Use the same load and measurement points across variants. For random mechanics, use several runs and compare the mean and standard deviation.

The search applies `--limit` in model order. For `mspt`, the search uses rate order until it has measurements.
For `efficiency`, it uses model output per floor cell to choose the shortlist.
The final ranking uses measured values. Simulator timings describe that simulator only.
The `frontier` lists candidates for which no other qualifying build does at least as well on all
criteria and better on one. Criteria: rate, footprint, block count and, if all candidates have it, tick time.
The report also lists hoppers and frames. The frontier covers only the candidates that reached the ranking.
Only passing reports with a qualifying measured rate enter the final ranking.
Ties favor higher rate, smaller footprint, lower tick time, fewer blocks and then name.
An unknown tick time loses a tie against a known time.

`ranked[0]` is the best qualifying variant. `excluded` gives a status and reason for every other variant outside `ranked`.
Statuses are `invalid`, `filtered`, `limited`, `skipped` and `failed`.
`measurement.report` names the full test report relative to the output directory.
Use separate directories to keep results from different searches.
If no variant qualifies or the command fails, it exits with code 1.

### Define a parameter sweep

`variantGrid` takes a name, parameter arrays, a scenario factory and an optional filter.
The filter runs before the factory. Each combination gets a stable name. Keep the grid at or below 10,000 combinations.
For example, save this module as `out/variants.mjs` after the build:

```js
import { productionScenario } from "../examples/dist/kelp-smoker-station.js";
import { variantGrid } from "../packages/testing/dist/index.js";

export const scenarios = variantGrid("smoke", {
  packing: ["compact", "bank", "stack"], smokers: [20, 40, 80],
}, p => productionScenario(p, 1));
```

```sh
node apps/cli/dist/main.js search out/variants.mjs --all --item dried_kelp_block --min-rate 3000 --rank footprint --limit 2 --json
```

Each factory builds the full variant and its test setup. The search checks and measures that same build.

[The smoker search](../examples/src/smoker-search.ts) also sizes the stock buffer. It skips duplicate tier counts.
Run a static search first. With these limits, the compact 40- and 80-smoker stations qualify:

```sh
pnpm redstack search examples/dist/smoker-search.js --all --item dried_kelp_block --min-rate 3000 --max-footprint 400 --max-blocks 2000 --max-frames 4 --static
```

Replace `--static` with `--backend fabric --rank efficiency` to measure both on the same local game server.
Load the local server settings with `node --env-file=.env apps/cli/dist/main.js` in place of `pnpm redstack`.

## Compare saved reports

Use the files from the local hopper search:

```sh
node apps/cli/dist/main.js compare-reports out/hoppers/hopper-line-throughput.mc-tick.report.json out/hoppers/hopper-collector.mc-tick.report.json
```

The first file is the baseline. Each change is the second value minus the first.
The comparison shows the backend, test result, failed expectations and total ticks.
It lists each item rate except the aggregate `*`. A missing value appears as `n/a` or JSON `null`.
The percentage uses the absolute baseline rate. A zero baseline has no percentage.

Server time is the total timed milliseconds divided by total ticks. If any run lacks timing data, the result is unknown.
Compare timings on the same backend and machine. A simulator timing does not measure Fabric load.
Ground items per run count individual items in `ground-items` events. These can include items still in transit.

By default the comparison only reports differences. For a regression check, add `--tolerance 0.02 --json`.
Both reports must pass. As in `squeeze`, each positive baseline rate must keep at least 98% of its value.
A missing product counts as zero for this check. Timing and ground-item changes do not affect the rate check.
On failure the command exits with code 1 and `regression` gives the reason.
