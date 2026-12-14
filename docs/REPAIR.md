# Diagnose and repair a failing scenario

`redstack repair` tests a change in memory. It reports the first change that passes a full trial and a fresh retest.
It never edits the scenario module or the design.

## Try a broken hopper

Run `pnpm build` from the repository root.
Build the local simulator with `pnpm mctick:build`.
Save this module as `out/demo.mjs`:

```js
import { B, assembly } from "../packages/core/dist/index.js";
import { scenario } from "../packages/testing/dist/index.js";

const item = "minecraft:cobblestone";
function test(name, count, durationTicks, direction = "west") {
  const design = assembly("transfer", c => {
    const hopper = c.block(B.hopper().outputTo(direction)).at([0, 0, 0]);
    c.block(B.chest()).rightOf(hopper);
  });
  return scenario(design.resolve(), {
    name, durationTicks, sampleEveryTicks: 10,
    actions: [{ type: "insert", at: [0, 0, 0], item, count }],
    measure: { containers: [[1, 0, 0]], items: [item] },
    expectations: [{ type: "stock-range", item, min: count, max: count, at: "end" }],
  });
}
export const scenarios = {
  broken: () => test("broken", 10, 120),
  short: () => test("short", 1, 20),
  east: () => test("east", 10, 120, "east"),
};
```

```sh
pnpm redstack repair out/demo.mjs broken east --probe transfer=short --backend mc-tick --limit 3 -o out/repair
```

The hopper faces west. The chest sits east of the hopper.
The short test checks one transfer. The full test checks all ten items.
The expected change is `.outputTo("east")` at `(0,0,0)`.

## Choose tests and limits

The first scenario is the baseline. Further names select optional layout alternatives from the same `scenarios` export.
The command tries automatic hopper changes first. Each candidate starts from the original build.

| Option | Meaning |
| --- | --- |
| `--limit n` | Try at most `n` changes. The default is 4. The range is 1 to 100. Rejected layouts count. |
| `--probe transfer=short,packing=box-test` | Map each measurement group or instance path to a focused scenario. |
| `--backend mc-tick` | Use the local simulator. This is the default. |
| `--backend fabric` or `--backend horizon` | Use the [test server settings](../packages/backend-fabric/README.md). Use Fabric for `measure.groups` and player actions. |
| `--json` | Print the full report to stdout. |
| `-o dir` | Save `dir/repair.json`. Choose a new directory for each report. |

## Read the evidence

`baseline` contains the first full report. `diagnosis` lists the failed expectations and event locations.
For a failed check on `item@group`, the command finds the containers in `measure.groups[group]`.
It traces hopper pushes and pulls back from the output. It also follows upstream item ports.
An adjacent hopper outside the path can feed the path with one turn.
An event at that hopper gives the change priority.

`stages` lists the affected groups and instances. `probes` contains their focused tests.
The command also runs a parent probe for a fault in a nested instance.
If the probe uses the same resolved blocks, each candidate must pass it before the full trial.
A separate test rig supplies evidence only. Its coordinates can differ from the main build.

`trials` lists each change and its reports or rejection reason.
Static checks and the flow model must show no errors.
Layout alternatives must keep the original expectations and test settings.
These include actions, feeds and service steps. The command also compares initial inventory data and the environment.
It checks the actual measurement cells and items even for defaults.
Each measurement cell must contain an inventory at the start of the test.
For `matches-flow-model` it also checks the original output targets.

The backend runs the original scenario on the candidate twice with all repeats and no early stop.
The first failure stops that candidate.
The command checks sample coverage and recalculates rates and expectations.
A missing measurement cannot count as zero.

`status` is `passed` for a clean baseline or `repaired` for a change that passes both tests.
Both return exit code 0. `unresolved` and command errors return exit code 1.
`accepted` names the layout or gives the hopper cell and direction.
`localDirection` accounts for instance rotation.

Apply the change in the source after review.
Run `redstack test` on the edited design.
Run the test on Fabric before you mark a component `game-tested`.
