# @redstack/backend-fabric

Runs test scenarios on a real Minecraft server (Fabric + Carpet), controlled over RCON.

## Server setup (Linux x64)

```bash
pnpm build
pnpm run server setup ../redstack-server --accept-eula   # downloads pinned, checksum-verified files
pnpm run server start ../redstack-server
cp ../redstack-server/.env .env                       # RCON settings for the CLI
pnpm test:game                                        # all scenarios in examples/
pnpm test:game hopper-line-throughput                 # a single one
pnpm run server stop ../redstack-server
```

`--accept-eula` records that you accept the [Minecraft EULA](https://aka.ms/MinecraftEULA).

The server listens on 127.0.0.1 only, uses a void world, and does not pause when empty. Reports go to `out/reports/*.report.json`.

## How a run works

1. Force-load and clear the test area – at least a fixed 80 × 72 × 80 region around the origin, so leftovers of a larger earlier design (a TNT duper, flowing lava) cannot leak into the run – kill all entities there, lay a barrier catch floor (lost items stay visible) and, for `terrain: "flat"`, a stone ground layer
2. Place blocks bottom-up: with block updates (`placement: "with-updates"`, like a player building) or exactly as given (`"strict"`, for snapshots of working farms whose redstone would fire while half built)
3. Put a Carpet fake player at the AFK spot (on a glass platform unless the design has a floor there) – without a player nearby there are no random ticks or spawns – and run the preparation actions: fill containers, set blocks, or `use` a block like a player (levers: a replaced lever does not update the block it is attached to)
4. Keep the game frozen; advance with `tick sprint`; sample storage contents against the actual game time
   Measured are the storage ports, or the containers and the player's inventory named in the scenario (`measure`); negative rates are consumption
5. Report events with locations: items on the ground (with positions), backed-up hoppers
6. Report server time per tick while fast-forwarding (a lag indicator; meaningful for long runs)

The backend applies the design's environment (random tick speed) and refuses environments it cannot reproduce on Fabric (Spigot/Paper hopper or growth settings, another Minecraft version) instead of measuring the wrong thing.

Speed on 2 CPU cores: ~10,000–20,000 ticks per second for small farms (4 in-game hours ≈ 15–30 s).

## Shifts on one build

`pnpm test:game hub2-day` runs four shifts on the same machine.
Set `service.everyTicks` to the length of one shift. Give `durationTicks` a whole number of shifts.
The backend samples each boundary before it runs `pause`. It skips service after the last shift.

List the output containers in both `measure.containers` and `service.collect`.
The backend adds the removed products to the running total. Group counts show only the current stock.
The backend returns one empty uncolored shulker box per collected box at `returnBoxesAt`.
Use `refill` for single tools in vacant slots. Use `resume-use` to keep the player's inventory.
The report records the service time in game ticks. Hourly rates exclude that time.

`shift-range` checks the change in total stock per shift. `shift-stock` checks exact counts before each service and at the end.
Use fixed shifts without `--converge` or `measure.collect`.

## Test recovery

```sh
pnpm test:game hub2-chunk-reload hub2-server-restart --server-dir ../redstack-server
```

Use the local instance from `pnpm run server start`. `--server-dir` or `REDSTACK_SERVER_DIR` enables the restart test.
The script checks the local settings and waits for the old process to exit.
Without that directory the backend skips the restart test.

Add `{ type: "chunk-reload" }` or `{ type: "server-restart" }` to `actions` or `service.pause`.
Both actions save the world and stop held use. Neither rebuilds the machine.
For a chunk reload the player leaves the area. The backend checks each chunk before unloading and after each change.
Use `resume-use` after the break. Check the packed output as well as total stock.
The [carving hub](../../docs/experiments/carving-hub-v2.md#recovery-after-a-reload) kept producing while its loader stalled.

## Minecraft 26.3 specifics found while building this
- Game rules are snake_case (`random_tick_speed`, `advance_time`, `spawn_mobs`, …)
- The fill limit is the game rule `max_block_modifications` (Carpet's `fillLimit` is gone)
- With players online, `tick sprint N` runs N+1 ticks; the backend measures the actual game time
- The fake player's login takes a few ticks to complete
- `setblock … strict` and `fill … strict` place without block updates
