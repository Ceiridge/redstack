# Generate a one-tile operator console

`operatorConsole` builds a drop hopper with a pause lever and a separate output chest.
The search places both around one marked floor tile. It also builds a path from the entrance.
Your callback connects the two ports through a machine and adds any walls or other site features.

## Try it

```sh
pnpm exec tsc -b examples apps/cli
node --test packages/stdlib/dist/operator-console.test.js examples/dist/auto-console.test.js
pnpm redstack compare examples/dist/auto-console.js examples/dist/auto-console-corner.js
pnpm redstack all auto-console
```

Open `out/preview/auto-console.html`. The [example](../examples/src/auto-console.ts) recycles surplus pumpkin pies into bone meal.
Each pie adds one compost layer in the 26.3 game tables. Seven layers give one bone meal.
This makes a missed throw visible in the final count.

| Room limit (X × Y × Z) | Selected size | Tile | Walk | Blocks | Hoppers | Feasible / tried |
|---|---|---|---:|---:|---:|---:|
| None | 7 × 8 × 4 | `(0,0,1)` | 2 | 49 | 7 | 82 / 192 |
| 5 × 8 × 6 | 5 × 8 × 6 | `(0,0,1)` | 2 | 49 | 7 | 2 / 192 |
| 4 × 8 × 7 | 4 × 8 × 7 | `(0,0,0)` | 5 | 52 | 7 | 2 / 192 |

These are static results. All three builds model 500 bone meal/h from an estimated 3,500 pies/h.
The 27-slot chest holds 1,728 bone meal. The [survey](designs/auto-console.md) gives the comparison and sources.

## Connect another machine

This example returns ender pearls through a short lift. The router fits the hoppers under the floor.

```ts
import { operatorConsole, routeUp } from "@redstack/stdlib";

const item = "minecraft:ender_pearl";
const plan = operatorConsole("pearl-return", {
  input: { item, perHour: 200 }, output: item,
  entry: [1, 0, 4], stands: { min: [0, 0, 0], max: [1, 0, 0] },
  standingSpace: [1, 2], maxWalk: 6, reach: 4.5,
  build(f, { from, to, chestTurn }) {
    routeUp(f, from, to, { item, height: 2, rotation: chestTurn });
  },
});
export default plan.design;
```

`from` is the output of `OperatorDrop`. It feeds the cell behind the receiver hopper.
`to` is the input of `OperatorCounter`. It accepts items at the chest.
Use `attach` for direct contact or `route` for a hopper path.
The callback runs once per candidate. Keep it free of external side effects.

### Search limits

- Give `stands` up to 64 feet cells in an inclusive rectangle at entrance height.
  The search tries four drop directions and both lever sides at each tile.
  The drop is two cells away. The chest can face the tile from any other cardinal direction within reach.
- `standingSpace` extends from the tile toward positive X and Z. Its default is one cell.
  Each side can span 1 to 16 cells. The tile needs space for a new floor block.
- The search finds one shortest level path around the installed machine. It reserves two air cells above each floor block.
  The path stays outside the pickup area. `maxWalk` defaults to 16 steps and accepts 0 to 64.
- The search checks sight lines from the tile to the throw aim and chest.
  It also checks every installed `control` and `start` endpoint.
  `operatorSpot` must select the marked tile from the entrance. The maximum reach is 4.5 blocks.
- The search checks the routed build against `maxSize` and static findings.
  It rejects possible crosstalk and blocked or locked hoppers.
  The output chest must get only the requested item in the flow model.

`ranked` lists feasible layouts with the lowest score first. `rejected` pairs each failed layout with a finding.
The default score is `footprint + 5 × hoppers + walk + reach`.
Here `reach` is the longest aim distance in blocks. Set `weights` to change any of the four factors.
The winner covers only the tried placements and routes. The machine can use its own layout search inside `build`.

## Check in game

Follow the [Fabric setup](../packages/backend-fabric/README.md).
Both layouts passed strict replay after the [placement fix](experiments/console-pause.md).

```sh
pnpm redstack release auto-console paused operator --settle --data-version 4790 -o out/validation-auto-console
pnpm redstack release auto-console-corner paused operator --settle --data-version 4790 -o out/validation-auto-console-corner
```

`paused` puts seven pies in the hopper. All seven must stay there for 200 ticks.
`operator` checks the chest click and uses the lever from the marked tile.
The player throws 28 pies. Each of three runs must deliver four bone meal without loose items.
The test uses `chestAim` and `throwAim` from the selected layout.

To try it by hand:

1. Walk from `(0,0,3)` to the copper tile.
2. Open the chest below the bone meal frame. Leave room for four items.
3. Switch the lever **off** to unlock the receiver.
4. Aim at the lower half of the pie frame. Throw 28 pies as one stack.
5. Check the chest for four bone meal.
6. Switch the lever **on** to pause intake. Let items already in the machine drain.

The saved lever powers the hopper. Loose items can despawn during a pause or when the receiver fills.
