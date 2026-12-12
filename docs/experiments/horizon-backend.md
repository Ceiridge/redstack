# Horizon as a second test backend (spike, 2026-12-07)

[Horizon](https://github.com/horizon-rust/horizon) is a Rust rewrite of the Minecraft 26.3 server. `redstack test … --backend
horizon` runs scenarios on it over RCON, with the same runner as Fabric (`FabricCarpetBackend` with `noFakePlayer`).

## Setup used

- Kept in `../redstack-horizon` (`REDSTACK_HORIZON_DIR`): `bin/` (the three programs), `.local/` (game files), `servers/h0`
  (template) and `servers/h1…` made by `scripts/horizon-pool.mjs start n` (game port 25600+i, RCON 25700+i).
- Built from source (a fork, rdbtCVS/horizon at commit 8c40222, because the main repository [horizon-rust/horizon](https://github.com/horizon-rust/horizon) was not reachable then):
  `cargo build --release -p horizon-game --no-default-features -p horizon-server -p horizon-prepare`, 27 minutes. On
  Windows the target folder needs a short path (the linker failed at the 260-character limit).
- Game files prepared from the local 26.3 install and Mojang's `server.jar` (`horizon-prepare --prepare`).
- `server.toml`: void flat world, view and simulation distance 4, `pause-when-empty-seconds = -1`, RCON on 25576
  (password in `.env` as `REDSTACK_HORIZON_RCON_PASSWORD`).

## Differences to the Fabric backend

- **No Carpet, no fake player.** No player at the AFK spot (no random ticks, no spawns). `use` works on levers only:
  the lever is switched with `setblock`, and the block it hangs on is swapped for bedrock and back so that its
  neighbours update as after a click.
- **One RCON command per server tick** (49 ms at 20 ticks/s; Fabric answers in 0.3 ms). The backend sets
  `tick rate 1000` while the game is frozen: 2 ms per command.

## Comparison

| Scenario | Fabric + Carpet | Horizon |
|---|---:|---:|
| `hopper-line-throughput` | 9,000/h | 9,000/h, 0.46 ms/tick |
| `kelp-factory-v2-1-short` (one kelp module with the operating area, 12,000 ticks, prefilled) | 11,309 blocks/h, 776 items on the ground, 5.0 ms/tick | 11,304 blocks/h, 800 items on the ground, 2.3 ms/tick |

The kelp module uses item streams, bubble columns, hoppers, smokers, crafters, dispensers with bone meal, pistons,
observers and a shulker loader. Both servers gave the same rate within 0.05 %, and Horizon took less than half the
server time per tick. Not yet compared: scenarios that need random ticks or mob spawning (no player on Horizon).

## Faster iteration: a pool and steady-rate stopping

Horizon alone is about twice as fast per tick: it computes the same work per tick as vanilla (every hopper looks for
items every tick), only in Rust; `parallel_tick` changed nothing (it spreads mob spawning). The large gains come from
running more and shorter tests:

- **Pool.** `node --env-file=.env scripts/horizon-pool.mjs start 4`, then `redstack test … --backend horizon --parallel
  4`: each server takes the next scenario. Four kelp runs at once took 2.3–2.6 ms per tick each (2.3 alone); a server
  needs 0.3 GB and one core.
- **`--converge`.** Samples every 600 ticks and stops once the last three windows of 1,200 ticks agree within 3 %
  (items that grew by fewer than 50 units, such as full boxes, are not judged); the rate is then measured over these
  windows only, without the start-up.

| Scenario | Fixed length | With `--converge` |
|---|---|---|
| `kelp-factory-v2-1-short` | 12,000 ticks, 11,304/h (start-up included) | 4,200 ticks, 26 s, 11,520/h (the 144 smokers' limit; Fabric's three-hour run: 11,475) |
| `kelp-factory-v2-2-short` | 12,000 ticks, 22,608/h | 4,200 ticks, 47 s, 23,040/h (Fabric, three hours: 22,949) |
| `kelp-module-v2-fast` | 72,000 ticks, 10,123/h | 39,600 ticks, 9,800/h: stopped right after the warm-up; a farm whose rate moves slowly (growing stems) can stop about 3 % low |

Four scenarios with `--parallel 4 --converge` took 113 s in all. A confirmation run (AGENTS.md) still uses the fixed
length on Fabric.

