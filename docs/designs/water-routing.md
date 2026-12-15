# Water routes for loose items

## Design to beat

The original router tries two paths on one level. If a wall blocks each elbow, both paths fail.
The [level route test](../../examples/src/tests/item-stream.ts) delivered 256 of 256 items on Fabric 26.3.
It used one bend and two dry joints. A joint connects two runs of water.

| Choice | Evidence from [water stream experiments](../experiments/water-streams.md) |
|---|---|
| Inlet | A centered burst took 27 ticks to travel seven cells in a single lane. |
| Level joint | A dry wall sign over packed ice passed 5,680 items/h at a feed of 6,000/h. A side source passed none. |
| Downhill joint | A one-block step passed 5,680 items/h under the same test. It needs no new source. |
| Receiver | One hopper delivered 9,000 items/h under a 30,000/h feed. Four shallow taps delivered only 18,000/h. |

These are transport tests. The router has no harvest cycle or processing stage.
The test fixtures feed the first source directly. They count items in a chest after the hopper drains.

## Route contract

```ts
c.route(c.port("loose"), receiver.port("in"), {
  via: "water", margin: 4, minPerHour: 6_000,
});
```

Give the router one item output cell or a position. This cell becomes the first source.
Leave the cell above it open for falling items or put a downward dropper there.
The feeder can reserve this air cell with `keepClear`. A hopper cannot eject loose items.
Enclose any dropper scatter above the inlet in the feeder design.

The target is an item input or a position. The router chooses one unlocked hopper from the target cells.
The hopper sits one block below the last water cell. Each extra block of height difference needs one downhill step.
The router rejects incompatible item filters and other feeds into the hopper. Leave its outlet clear for downstream storage.
The route ends at the hopper. Check the downstream path separately.

`minPerHour` defaults to zero. It checks the requested load against `hopperItemsPerHour(c.env)`.
One vanilla hopper transfers 9,000 items/h. The route uses this limit as an **estimate**.
It assumes that items reach the source and the receiver can drain.
The flow model handles upstream supply and downstream limits.

### Overflow and lifts

```ts
c.distribute(c.port("loose"), [first.port("in"), second.port("in"), last.port("in")], { via: "water" });
```

Give each tap one hopper. List them in flow order.
The first taps sit under the first three flowing cells after a source or step.
This keeps overflow out of the shallow hopper bowls. The last tap can sit in shallow water.
The taps take items in order. They do not split the load evenly.
The model budgets one hopper for the whole route. For higher loads see `DeepWaterDistributor`.

To reach a higher inventory, import `routeUp` from `@redstack/stdlib`.

```ts
const chest = c.add(Chest).at([12, 4, 0]);
routeUp(c, c.port("loose"), chest.port("in"), {
  height: 5, via: "water", item: "minecraft:cobblestone", minPerHour: 1200,
});
```

The helper docks a `DropperElevator` below the chest. The water flows to a short hopper line at its base.
For a hopper feed, omit `via`. Use `rotation` to turn the lift in quarter turns.
The helper checks `minPerHour` against both the hopper rate and the lift estimate of `72_000 / (8 * height)`.

## Geometry and search limits

The [planner](../../packages/core/src/water-route.ts) searches one-cell-wide channels. It tries turns and joints together.
It scores each horizontal move at 8 points. A turn adds 2 and a sign adds 1.
The default margin allows four cells of detour beyond each end on each horizontal axis.
`margin: 0` still allows walls. A layout box must fit the walls and floor as well as the inlet clearance.
Existing blocks and reserved cells exclude the lane and its shell. The router builds its own walls.

- A source or step feeds at most seven horizontal cells. A bend uses one cell like any other move.
- On level ground a wall sign keeps the next source separate. The sign stands over packed ice.
  Leave two straight moves on each side of the sign. The sign needs at least three flowing cells upstream.
- A step needs a straight approach and exit. The upper lip and the cell below stay open.
  The floor before the step closes the back of the lower run. A wall above the exit closes the upper run.
- Runs cannot cross or touch earlier runs in plan view. The search excludes uphill moves and vertical shafts.
  The receiver needs a flowing cell above it. A sign or a fresh source cannot end the route.

The search keeps the cheapest arrival for each position, direction and water state.
Two such arrivals can have different footprints. The search also stops after 50,000 queue removals per candidate.
These limits can exclude a valid route. If routing fails, check the endpoints and leave more room for straight runs.
The generated `WaterRoute` reports `length`, `bends`, `drops`, `signs` and `receivers` in `template.params`.

## Checks and measurements

The following counts come from `redstack compare`. They include obstacles and receivers.
Pulse fixtures have no continuous production rate or sale value.

| Fixture | Bends | Drops | Signs | Blocks | Box (x × y × z) |
|---|---:|---:|---:|---:|---|
| `water-detour` | 4 | 0 | 3 | 103 | 23 × 4 × 9 |
| `water-downhill` | 0 | 2 | 0 | 73 | 23 × 6 × 3 |
| `water-mixed` | 4 | 2 | 1 | 125 | 23 × 6 × 9 |
| `water-overflow` | 0 | 0 | 0 | 30 | 10 × 4 × 3 |
| `water-lift` | 1 | 0 | 1 | 78 | 15 × 7 × 6 |

Fabric 26.3 delivered 128 of 128 items in all three runs of each fixture.
The overflow test left room for 16 items in each of the first two hoppers.
Both filled to 320. The final chest received the other 96 items.
The lift delivered all 128 items to the raised chest. No loose items remained in any pulse test.

Under continuous load the mixed route delivered 8,984.2 ± 0 items/h in three runs.
The model predicted 9,000/h. See [feed calibration](../experiments/water-streams.md#feed-calibration).
The original level route still passed. The composter produced 357.3 ± 6.1 bone meal/h in three runs.

The [core tests](../../packages/core/src/water-route.test.ts) trace the built lane through four rotations.
The [bench tests](../../examples/src/tests/water-routing-bench.test.ts) check the block registry and the load model.

```sh
pnpm build
node --test packages/core/dist/water-route.test.js packages/core/dist/routing.test.js examples/dist/tests/water-routing-bench.test.js
pnpm redstack compare examples/dist/tests/water-routing-bench.js#detour examples/dist/tests/water-routing-bench.js#downhill examples/dist/tests/water-routing-bench.js#mixed examples/dist/tests/water-routing-bench.js#overflow examples/dist/tests/water-routing-bench.js#raised
node --env-file=.env apps/cli/dist/main.js test examples/dist/tests/water-routing-bench.js water-detour water-downhill water-mixed water-mixed-load water-overflow water-lift
pnpm test:game water-route
```

The [load test](../../examples/src/tests/water-routing-bench.ts) feeds an average of ten items per 80 ticks on vanilla settings.
It allows items in transit. It compares chest throughput with the model after 800 warm-up ticks.
