# Find a component and size a transport lane

```sh
pnpm build
pnpm redstack catalog list
pnpm redstack catalog search transport game-tested
pnpm redstack catalog search sorting minecraft:coal
pnpm redstack catalog show FastShulkerLoader
pnpm redstack catalog show HopperLine --json
```

`search` matches all terms in any order and ignores case.
Try a port name, item ID, material, rate basis or status.
`show` takes an exact export name from `@redstack/stdlib`.
The [catalog](../packages/stdlib/src/catalog.ts) builds each public component with its default parameters.
Each entry includes its [machine contract](FARM-PLANNING.md#give-a-machine-an-interface).
Use `interfaces` on a built design to see the installed cells.
Helper functions such as `routeUp` and `planPacking` are outside the list.

## Move 18,000 items/h across 12 blocks and up 4

```sh
pnpm redstack catalog transport --rate 18000 --distance 12 --rise 4
pnpm redstack catalog transport loose inventory --rate 18000 --distance 12 --rise 4 --max-lanes 2
pnpm redstack catalog transport inventory inventory --rate 18000 --distance 12 --rise 4 --json
```

Choose the **input and output** before you use the result.
`loose` means items in the world. `inventory` means transfer through containers.
Omit either constraint with `any`. The default accepts both kinds at each end.

| Vanilla 26.3 option | Input → output | Offset (x,y,z) | Model per lane | Lanes | Total blocks |
|---|---|---|---:|---:|---:|
| `bubble-gate` | loose → loose | (3,4,9) | 72,000/h | 1 | 84 |
| `bubble-hopper` | loose → inventory | (2,4,10) | 9,000/h | 2 | 172 |
| `dropper` | inventory → inventory | (0,4,-12) | 2,250/h | 8 | 288 |

All three route rates are **estimates**. The block counts come from the assembled lanes.
The planner ranks feasible options by total blocks. Fewer lanes break a tie.
The count excludes the external feeds and receivers.

- If another stream can catch the output, the gate uses the fewest blocks.
  `FlatStream` and the gate exit of `BubbleLift` each declare 72,000/h.
  Neither declaration measures sustained delivery through this route.
- If the items must reach chests, each top hopper limits delivery to 9,000/h.
  A single hopper under the gate has the same limit.
- If both ends need inventories, the hopper line feeds a four-block `DropperElevator`.
  Its model allows one item per wave: `min(hopperItemsPerHour(env), 72000 / (8 × height))`.
  The [box lift test](experiments/carving-hub-v2.md#box-lift) delivered 25 boxes in five bursts.
  It did not measure sustained throughput.

Hoppers alone cannot climb. `ItemStream` runs level or downhill.
Its [measured load](experiments/water-streams.md#itemstream) applies to aligned cobblestone across two joints.
The planner treats other lengths and loads as estimates.
`DeepWaterDistributor` serves many taps. Its aggregate rate does not describe one destination.

### Limits

- `--rate` counts physical items per game hour. One filled box counts as one item.
  `--item` defaults to `minecraft:cobblestone`. A different item needs its own measurement.
- `--distance` is `|Δx| + |Δz|` between the first input cell and the first output target.
  Use 0 to 4,096 whole blocks. Check the actual offset before placing a lane.
  The side exit of a bubble column turns the route.
- `--rise` is the change in y. Use `--rise=-2` for a descent.
  The default is zero. The search accepts −384 to 384 blocks and excludes zero movement.
  Check the build height at your chosen origin.
- `--max-lanes` and `--max-blocks` limit the sum across independent copies.
  Parallel lanes need separate supplies and drains. A shared bottleneck can reduce throughput.
  The planner does not place the copies or find paths around obstacles.
  For fixed endpoints see [water routing](designs/water-routing.md).
- `--profile` accepts a [server preset or JSON file](SERVER-PROFILES.md).
  It changes the model inputs. The evidence still describes the original tests.

## Use the result in a layout

```ts
import { assembly } from "@redstack/core";
import { BulkIntake, Chest, planTransport, vanilla } from "@redstack/stdlib";

const item = "minecraft:paper";
const { best, alternatives } = planTransport({
  perHour: 18_000, distance: 12, rise: 4, item, env: vanilla,
  input: "loose", output: "inventory", maxLanes: 2,
});
if (!best) throw new Error(alternatives.flatMap(o => o.reasons).join(" "));

export default assembly("paper-lift", c => {
  const pitch = best.perLane.size[0] + 1;
  for (let i = 0; i < best.lanes; i++) {
    c.add(BulkIntake, { item, perHour: 18_000 / best.lanes }).at([i * pitch, 0, 0])
      .to(best.lane).to(Chest({ item }));
  }
}, { env: vanilla });
```

`BulkIntake` models operator supply. The example needs two independent streams of paper.
Empty the chests before they fill. Check the complete assembly and measure delivery under load.

`best` is a feasible option or `null`. Each rejected alternative lists its `reasons`.
No match or no feasible option gives CLI exit code 1.
`best.lane` is a component type with ports `in` and `out`. Use the same environment for planning and assembly.
`perLane` gives the local bounds and block counts by material. Bounds include reserved cells and port targets.
`stages` lists each component's parameters, rate, status and evidence.
CLI JSON omits the callable lane. It preserves the data needed to inspect each stage.

## Read a catalog entry

`componentCatalog(env)` and `searchCatalog(text, env)` return `CatalogEntry[]`.
Use `c.add(entry.type)` to place the default build. Use the named export for typed parameter overrides.
The JSON forms of `list`, `search` and `show` also return arrays.
The CLI omits callable types. It writes an uncapped rate as `"Infinity"` and an unset parameter as `null`.

The public ports include ports that the component exposes from its children.
Each rate names the instance that declares it. Do not add all rates together.
For example, `FastShulkerLoader.in` covers the same two hoppers as `inWest` and `inSouth`.
Storage entries count items rather than items per hour.

`status` comes from the source. `game-tested` refers to [Fabric scenarios](COMPONENTS.md).
The source still marks `BubbleLift`, `TapLane` and `SmokerStack` as drafts despite tests of specific builds.
`serverTime` lists whole test fixtures with a backend and source.
An empty list means no cited timing. Do not add fixture times to predict server load.

Run the [catalog and layout tests](../packages/stdlib/src/catalog.test.ts) and CLI checks without a game server:

```sh
pnpm build
node --test packages/stdlib/dist/catalog.test.js apps/cli/dist/catalog-command.test.js
```
