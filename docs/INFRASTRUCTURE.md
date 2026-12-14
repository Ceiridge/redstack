# Farm infrastructure

`@redstack/stdlib` sizes stock columns from demand. It builds supply lanes and box transport from machine ports.
The [smoker station](../examples/src/kelp-smoker-station.ts) uses local storage and two lift layouts.
The [factory](../examples/src/kelp-factory-v2.ts) shares lanes across a row of modules.

## Packing a product

`atPorts` places a fixed part and returns its ports in the parent frame.
`port(name, index)` selects a cell for placement. The connection still carries the whole port.
The part can have a rotation or a reflection.

This example puts two paper outlets on one loader. `press` is a part with separate `front` and `back` outputs.
The layout sets the loader position and the two service points.

```ts
const unit = atPorts(f.add(press), [0, 0, 0]);
const line = packingLine(f, {
  at: [10, -8, -1],
  item: "minecraft:paper",
  hours: 3,
  feeds: ["front", "back"].map(name => ({ from: unit.port(name), perHour: 6000 })),
  delivery: { column: [10, 3], chest: [8, 9, 3] },
});
```

`packingLine` checks each feed against the server hopper rate.
It assigns the least loaded input first. Distance breaks ties.
It connects aligned ports directly and routes the other feeds in priority order.
`stream: true` on a feed adds a catch hopper at a southbound water outlet.
Each line uses one `FastShulkerLoader`. The helper assigns feeds in order without backtracking.
If the feeds do not fit, split them across more lines.

`planPacking` uses the game stack size and rounds up each line separately.
The example needs 21 boxes for 36,000 paper. `line.plan` gives the box count and capacity.

| `delivery` | Full boxes | Empty boxes |
|---|---|---|
| `"local"` | One chest or a double chest for 28 to 54 boxes | Matching supply chest |
| `{ column, chest }` | A stream and bubble lift to one chest for up to 27 boxes | Dry shaft above the supply chest |
| `"stream"` | `boxStream` collects a row of loaders | `emptyBoxLane` feeds the row |

The lift column and loader must share an X or Z coordinate.
The stream ends at a dry joint before the column.
The chest sits two cells to either side of the column.
`recessed: true` allows an offset along the stream and reserves access from above.
`walls` lists the shaft walls the surrounding machinery does not supply.
`line.hole` marks the top of the shaft.

The local and lift layouts reuse boxes. The shared stream uses new boxes and assumes 64 items per stack.
`boxStream` runs west. It selects a water source pitch that keeps drops and the final drain off dry joints.
`minimumSlots` reserves expansion space. The factory reserves five hours for six modules: 34 boxes each or four double chests.

## Supplying the machines

- `stockLevels` subtracts the slots already in the machine. It rounds the remaining demand up to complete levels.
  The compact station takes tiers in pairs. `bufferHours` sizes kelp stock. `serviceHours` limits the time between box pickups.
- `supplyHeaders` divides demand among parallel chests. `transferGroups` adds a hopper at each drop port and names it for tests.
- `carouselIntake` returns overflow to the inlet lift. A falling outlet needs a return stream. A flowing outlet meets the lift joint directly.
  The flow model counts fresh stock once.
- `supplyLanes` builds eastbound lanes from aligned target cells. Each lane needs a distinct item.
  `lead` leaves room before the first tap. `shelf` carries stock south before it drops to the machines.
  Each lane has an input lift and an overflow chest.

```ts
const boxes = boxStream(f, lines, { endX: -9 });
const { drops, overflow } = supplyLanes(f, {
  empty: emptyBoxLane(lines, "north"),
  fuel: { item: "minecraft:charcoal", entry: "south", targets: fuelPorts, perHour: 12960 },
}, { floor: -13, lead: 4 });
```

`drops.empty` and `drops.fuel` give the supply points.
The factory scenario primes `boxDispenser`, `loaderBoxHoppers` and `emptyBoxTaps` from the installed cells.
The tap limit checks hopper capacity. The water path can still limit delivery.

## Evidence and limits

`kelp-infrastructure.test.ts` compares nine stations and three factories with commit `06748f9`.
The hashes cover block states, contents and palette roles. They also cover reserved cells and item frames.
The tests compare modelled delivery separately. These checks do not measure in-game output.
The [Fabric checks](experiments/automatic-lines.md) cover the 20-smoker intake and compact production.
The two-module factory also passed `kelp-factory-v2-2-short`. It delivered one full box in the short window.
The batch rate includes work in progress. This test does not check steady operation.
The six-module model still gives about 61,269 blocks/h. The earlier Fabric run measured 68,730 blocks/h.
The static checks still warn about box ejection near the loader and unconnected ports.

```sh
pnpm exec tsc -b examples
node --test packages/stdlib/dist/infrastructure.test.js examples/dist/kelp-infrastructure.test.js examples/dist/kelp-smoker-station.test.js examples/dist/kelp-factory-v2.test.js examples/dist/production-flow.test.js
node --test --test-name-pattern="kelp smoker station" examples/dist/examples.test.js
```
