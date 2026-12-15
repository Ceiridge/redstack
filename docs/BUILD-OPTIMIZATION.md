# Reduce build cost with `trim`

`trim` tries physical edits to one working design. It keeps an edit only after two fresh passes of every selected scenario. Each new edit starts from the last build that passed.

```text
redstack trim <module> <test> [tests...] [--limit n] [--tolerance x] [--prices file.json]
              [--static | --backend fabric|horizon|mc-tick] [--server-dir path] [-o dir] [--json]
```

## Try a six-block build

[The test fixture](../apps/cli/src/fixtures/trim-detour.ts) feeds 16 stone through three hoppers to a chest. The first hopper already touches the chest. `trim` can turn that hopper north and remove the two bends. The second edit removes a spare wall block.

Run the local simulator:

```sh
pnpm redstack trim apps/cli/dist/fixtures/trim-detour.js production --backend mc-tick --limit 2 -o out/trim-local
```

Run the same fixture on a [Fabric test server](../packages/backend-fabric/README.md):

```sh
pnpm redstack trim apps/cli/dist/fixtures/trim-detour.js production --backend fabric --limit 2 --tolerance 0.005 -o out/trim-fabric
```

Each phase runs twice for 200 ticks. Every run must deliver exactly 16 stone. A Fabric sprint can take one extra tick. The 0.5% rate allowance covers that tick without relaxing the item count. This batch tests delivery rather than sustained throughput.

Both mc-tick and Fabric 26.3 accepted the two edits. Each Fabric run delivered 16 stone.
The preview has three blocks: two chests and one hopper. Use `--limit 1` for the shortcut alone.

## Select tests for your design

1. Use `search` to pick a variant. Use `squeeze` to move whole parts or `shrink` to investigate individual removals.
2. Select tests for the same placed blocks and item frames. Include a production test with positive measured item output.
3. Check the proposals without a server:

   ```sh
   pnpm redstack trim examples/dist/tests/commission.js production idle --static --limit 4
   ```

4. Include the `operator` scenario on Fabric to test actual access to the chests.

`--static` checks each proposal against the original build. It accepts no edits. Fabric is the default backend. For hopper tests without players or crafting, `--backend mc-tick` uses the local simulator.

`--limit` counts all candidates. Static rejections count too. The default is 8. The range is 1 to 100. With four candidates and two tests the command calls the backend at most 18 times. Each call includes all repeats.

## What the command tries

- **Shorter routes.** `trim` follows up to eight hopper pushes. If the chain returns beside or below its first hopper, that hopper can feed the later container directly. The command skips bypasses with other feeds or drains.
- **Fewer blocks.** `trim` tries one removal at a time in placement order. It only considers full blocks in the [opaque and window classes](../packages/core/src/block-classes.ts).
- **Cheaper materials.** With `--prices`, `trim` tries a swap for a block that remains after the removal test. The block needs a style role such as `M.wall`. The replacement needs a lower `buy` price and the same block class. Both prices must be known.

The price file uses the `compare` format. This example prices stone at 4 and cobblestone at 1 per block:

```json
{
  "source": "example",
  "channel": "shop",
  "asOf": "2026-01-01T00:00:00Z",
  "items": { "minecraft:stone": { "buy": 4 }, "minecraft:cobblestone": { "buy": 1 } }
}
```

The command protects `c.essential(...)` cells and blocks with inventory or block data. It also protects ports, named groups and the AFK floor. A single pass can miss better combinations. The flow model uses the original port and rate declarations.

## Keep operator access

The [aisle test](../examples/src/tests/commission.ts) loads the chests remotely. It can pass without a path to the controls. `trim` preserves all four `M.floor` tiles even without the `operator` scenario. It also protects the blocks that hold levers and buttons.

Mark paths with `M.floor` or reserve both feet and head space with `keepClear`. Declare standing cells with the `operator` endpoint role. `trim` protects the footing and follows connected level paths across solid blocks. It also protects footing at explicit player positions and `use.from` cells. For stairs or other unusual paths, mark the necessary blocks with `c.essential(...)`.

## How to read the evidence

The baseline is a fresh run of the original build. Every selected test needs expectations. Static errors stop the baseline. A new error or warning from the block checks or flow model rejects an edit before a trial.

The trial and confirmation use the full duration without early stopping or cache reuse. Both must pass the original expectations. `trim` checks the reported rates against the samples. It compares each positive named rate with the original baseline. The default allows no loss. `--tolerance 0.02` allows a total drop of 2% across all edits. It does not relax test expectations.

Use an empty output directory. Without `-o`, each run gets a new directory under `out/reports/`. `--json` prints the contents of `trim.json`.

| Result | Meaning |
|---|---|
| `static` | The report lists independent proposals. |
| `complete` | The search finished. `chosen: 0` means no edit passed or none applied. |
| `failed` | The original build failed a check or test. |
| `incomplete` | The backend could not supply enough evidence. See `reason`. |

`attempts` lists the edits in order. `parent` and `chosen` use one-based edit numbers. Zero means the original build. Each entry gives the coordinates and the owning instance. The report includes block counts and a hash of the placed blocks and frames. The rates include the mean and standard deviation.

`backendPassed` covers the scenario expectations alone. An edit can pass those expectations and still lose too much output. Only `status: "accepted"` counts as a confirmed edit.

For example, compare the first test with the confirmation of edit 1:

```sh
pnpm redstack compare-reports out/trim-local/baseline-1.report.json out/trim-local/1-confirmation-1.report.json --tolerance 0
```

If a complete search accepts edits, the command writes `trimmed.litematic` as a preview. An export error gives a nonzero exit code. The backend tested the resolved build before export. The preview has no replay evidence.

Apply the accepted edits to the design source in order. Check the rebuilt design with `compare`. Run `release --settle` on Fabric for a strict replay. A passing scenario covers only the conditions it tests.

## Reproduce the focused checks

```sh
pnpm exec tsc -b examples apps/cli
node --test apps/cli/dist/trim-command.test.js
```

The local simulator test needs the `mc-tick` binary. It reads the exported file back to check the block count and hopper direction. The Fabric compatibility check only compares the fixture with the backend's supported features. Only a Fabric run gives server evidence.
