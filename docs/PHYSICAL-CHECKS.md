# Find lost drops and stalled routes

`runChecks` looks for places where a piston or dropper can send an item out of its path.
`stressTests` builds short scenarios for the installed equipment.
`isolateFailure` selects scenarios from a failed report.

## Check the geometry

Run `pnpm redstack check examples/dist/pumpkin-carving-hub-v2.js` after a build.
For raw geometry findings, call `checkDropPaths(assembly, registry?)` from `@redstack/core`.
Each finding names the affected instances and the cell to inspect.
`evidence` links to an earlier experiment. The exported `physicalEvidence` table contains the observations.
`runChecks` also traces steady power and applies local `accept` notes.

| Warning | What to inspect |
|---|---|
| `shulker-corner` | A downward piston breaks the box beside a feed hopper. A full block or top slab under the feed can catch the box. |
| `shulker-uncollected-slab` | A bottom slab needs a collector directly below it. |
| `shulker-comparator` | A box can land on the adjacent comparator. Read the box through a solid wall. |
| `shulker-open-gap` | A side of the fall path opens above an uncollected cell. |
| `shulker-blocked-drop`, `shulker-missing-collector` | Check the bottom of the reserved shaft. Mark a continuing item path with `keepClear` or an output port. |
| `piston-crop-corner` | Kelp can leave through a diagonal gap during a cut. Glass closes the gap. |
| `piston-drop-escape` | A drop can miss a hopper on cooldown. Close the exit or put a second hopper below it. |
| `dropper-open-chute` | Check the roof and walls above the pressure plate. |
| `piston-steady-power` | A steady signal reaches the cell above a harvest piston. A block update can leave the head extended. |

These are geometry warnings. They do not predict a loss rate.
The [Fabric trace](experiments/carving-hub-v2.md#a-full-box-through-the-corner) caught a box crossing a corner on swap 63.
Two bottom slabs with collectors then delivered all 1,000 boxes.
An earlier [comparator test](experiments/carving-hub-v2.md#a-full-box-on-the-comparator) found two of 48 boxes on the comparator.
The two faults need different fixes.

## Generate a stress suite

```sh
pnpm redstack stress hub --list
pnpm redstack stress hub --swaps 48 --repeats 3 -b fabric
pnpm redstack test physical-stress -b fabric
```

The last command fixes the shared supply at 110 boxes.
All seven hub probes passed on Fabric 26.3 in three runs each.
Each loader delivered 48 full boxes per run. All 288 boxes arrived with 1,728 items each.

```ts
import { stressTests } from "@redstack/testing";

const plan = stressTests(design.resolve(), { name: "site", repeats: 3 });
if (plan.missing.length) throw new Error(plan.missing.map(d => d.message).join("\n"));
export const scenarios = plan.suite;
```

`plan.probes` lists each test with its stage and injection cell.
The generator reads the installed contracts and follows item connections.
Names and coordinates can change with the layout.
An empty suite gives no coverage.

| Test | Setup and acceptance check |
|---|---|
| `swaps` | Prefill each working box to one item below capacity. Alternate the final arrival between feed hoppers. Count the boxes and contents at delivery. The next box must take one more item. |
| `transport` | Bypass the loader. Send up to five empty boxes through its downstream hopper or loose item path. Count them at delivery. |
| `supply` | Drop spares one at a time into a shared inlet. Count all spares and check for nine in each dispenser. |
| `intake` | Drop one stack into a bulk water inlet. All 64 items must reach the feeder. |
| `drain` | Bypass the water. Insert four items in every tap hopper. Check the same feeder and empty taps. |

Each test checks for loose items after the drain interval.
The actions run before measurement. The reported rate over that interval does not measure production.
The default is three runs. A passing batch cannot rule out a rare escape.

The loader needs a working box probe and an empty dispenser buffer.
Its intake must be an empty hopper.
A shared packed delivery needs a product probe that includes the working box.
A direct untyped storage chest uses stone as a test item.
The default test fills up to 48 delivery slots.
An explicit `swaps` count must fit and finish before despawn.

The shared inlet test uses up to 110 boxes by default. Set `boxStock` to change this count.
For a compatible empty whitelist filter, the test inserts 318 items and drops the last one above the filter.
This [real arrival](experiments/carving-hub-v2.md#two-blocked-routes) updates the comparator before the boxes arrive.
The water tests need a `bulk` group and typed `buffer` endpoints for the taps and feeder.

## Isolate a failure

```ts
import { isolateFailure, runFailureProbes } from "@redstack/testing";

const plan = isolateFailure(scenario, report, { maxProbes: 6 });
console.log(plan.windows, plan.probes, plan.findings);
const results = await runFailureProbes(backend, scenario, report);
console.log(results.probes.map(p => [p.stage, p.report.scenario, p.report.passed]));
```

Use the same scenario and build that produced the report.
`windows` brackets the first failed stock check in each run.
The bounds are sample ticks. The actual escape can happen between them.
For shared outputs, a missing product narrows the search more than the total box count.
Ground positions can locate a suspect path without an item count.

The probes keep the installed blocks and placement mode. They run with the player idle.
If the transport test passes but swaps fail, inspect the loader first.
If the drain test passes but intake fails, inspect the water route first.
`probe-unsupported` means the backend skipped that test.
[Repair](REPAIR.md) runs up to six generated probes by default.
It replays the probes on each candidate before a full trial.
Pass `autoProbes: false` to use only explicit probes.

## Reproduce the checks

Run the focused unit tests without a server:

```sh
pnpm exec tsc -b packages/testing
node --test packages/core/dist/physical-checks.test.js packages/core/dist/inventory-checks.test.js packages/testing/dist/stress.test.js packages/testing/dist/repair.test.js
```

Build the example. List the seven hub scenarios. Then run them on [Fabric](../packages/backend-fabric/README.md).

```sh
pnpm build
pnpm redstack test examples/dist/physical-stress.js --list
node --env-file=.env apps/cli/dist/main.js test examples/dist/physical-stress.js --backend fabric
```
