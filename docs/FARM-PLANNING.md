# Plan a farm from its output

The planner needs a machine that can build layouts.
`craftLine` builds a hopper-fed bank from one recipe.
The [carving hub](../examples/src/pumpkin-carving-hub-v2.ts) supplies one fixed layout.
The [name tag hub](../examples/src/name-tag-hub.ts) varies its cell count.
See the [measured layouts and click tests](experiments/production-planner.md).

## Start with a recipe

```ts
import { craftLine, farm } from "@redstack/stdlib";
import { commission } from "@redstack/testing";

const machine = craftLine({
  pattern: ["SS.", "SS.", "..."], key: { S: "minecraft:stone" },
  result: "minecraft:stone_bricks", count: 4,
});
const result = farm("stone-bricks", {
  machine, production: { "minecraft:stone_bricks": 18000 },
  hours: 1, serviceHours: 1 / 6, operator: "single-spot",
  packing: "loose", limits: { blocks: 50 },
});
export default result.design;
export const scenarios = commission(result.design.resolve(), {
  durationTicks: 12000, warmupTicks: 400, sampleEveryTicks: 400,
  minimum: { "minecraft:stone_bricks": 17900 },
  operator: { at: result.operator! }, clean: true,
}).suite;
```

`production` gives the minimum hourly output for each item.
`hours` includes all shifts. `serviceHours` sets the time between visits.
The planner sizes stock for the actual machine rate.
It includes the items that stay in the machine during startup.
`first` and `shift` count stacks. `topUp` gives the refill target per visit.
Only vacant slots can take a refill.

`craftLine` accepts one ingredient that stacks to 64. The result can stack to 1, 16 or 64.
One output hopper must carry each lane. The craft must yield at most one item per input item.
The [one-slot line](experiments/automatic-lines.md) uses a switched comparator clock with an eight-tick period.
Other lines use a full-grid detector. Their levers lock the feed.
The output has no automatic stop. Empty the lower chests on schedule.

`pnpm redstack all craft:shears` reads the grid from the server JAR.
For a material tag, choose a member with `craft:chest@oak_planks`.
`pnpm redstack list craft:shears` shows the generated tests.
The shears chest holds 54 tools. At full speed it fills in 43.2 seconds.

For several ingredients or a larger output count, use a [seeded row](designs/multi-craft.md).
`craft:name_tag@iron_nugget+paper~2` uses two lanes. Give the materials in the order of first use in the grid.
`craft:pumpkin_seeds~4` uses four lanes. Each lane needs a separate feed and drain.
The `~` suffix always requests the protected row. It can change the cycle time of a compact line.

## Read the result

`ranked` lists the layouts that passed the checks.
`rejected` gives the reason for each other layout.
The planner checks physical inventory space after it places the parts.
It checks delivered flow after routing.
`single-spot` also checks the walk from the entrance and the sight line to each target.
The check covers solid blocks and hopper rims. Other partial blocks can still block a click.
The game test checks the actual clicks.

The lowest score wins. Each hopper costs five points in addition to its block.
Each block costs one point. Each floor cell in the bounding rectangle costs one point.
Each layer costs one point. `weights` changes these costs.
Rates carry their sources in `bases`. A layout score gives no evidence about server time.

```sh
pnpm build
pnpm redstack compare examples/dist/stone-bricks.js#single examples/dist/stone-bricks.js examples/dist/stone-bricks.js#wide
pnpm redstack interfaces examples/dist/stone-bricks.js
node --env-file=.env apps/cli/dist/main.js test examples/dist/stone-bricks.js idle operator production resume
```

## Give a machine an interface

1. Name the local cells with `group`. For a port, use the port name directly.
2. Call `contract` once per part.
3. Give each inventory its item and role. Count slots per block.
4. Declare the lever state that starts the machine. Save the lever in the opposite state.
5. Describe startup and the response to a full output.
6. Use `interfaces` on the resolved assembly to get the installed positions.

```ts
c.contract({
  startup: "Stock the chest and release the lever.",
  full: "hold",
  endpoints: {
    coal: { role: "fuel", item: "minecraft:coal", slots: 27 },
    enable: { role: "control", startPowered: false },
    output: { role: "delivery", item: "minecraft:stone", slots: 27 },
  },
});
```

The interface includes the ports and rates of each part.
It lists reserved cells and named groups after rotation or reflection.
An internal part keeps its interface. A missing contract leaves the full-output response `unknown`.
`reserve` counts stock that the feed line holds. `bulk` counts storage behind a loose-item intake.
Use `start` for a button. The test presses it once. Only `control` levers toggle during a pause.

## Test the installation

`commission` reads the installed inventories and controls.
The caller supplies the acceptance limits separately.
The suite covers startup and idle operation. It tests a refill for each ingredient and fuel.
For a single product it also checks that a missing input stops production.
With controls it also tests pause and resume. With operator access it tests chest clicks.
The recovery cases need Fabric. Server restart needs a managed server directory.

For `full: "hold"` with loose products, the full test keeps the output in storage.
Allow enough time and stock to fill all output slots.
For packed output, set `fullBoxes` per item.
The production count includes the box under the loader.
The delivery check counts only new boxes in the final chest.
It checks the contents at every sample.

`missing` lists special mechanisms that still need a probe.
Use `separationTest` for filters. Give it independent totals for the accepted item and each reject.
Use `operatingTests` for a player inventory or a shared box return.
The hub tests production and delivery after each restart.

## Find a bottleneck

1. [Search for parts](CATALOG.md) by item or port.
2. [Simulate a transport path](DYNAMIC-FLOW.md) with a burst or blocked output.
3. [Test a repair](REPAIR.md) against the original acceptance case.
4. During development, [reuse a passing result](TEST-CACHE.md) for identical inputs.
5. [Release the settled schematic](CLI.md#publish-the-carving-builds) with fresh tests.
