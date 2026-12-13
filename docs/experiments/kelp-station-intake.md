# One round of kelp into the compact kelp station (Horizon, 2026-12-13)

Design: [kelp-smoker-station.md](../designs/kelp-smoker-station.md), "Compact packing". Scenarios:
`kelp-station-intake-compact-*` in `examples/src/kelp-smoker-station.ts`. Smokers and crafters are stand-ins.

## Question

The lap model predicted 27.6 stacks per smoker per 5-minute round at N = 20 and 19.7 at N = 40 and 80. The model
assumed that a tap takes one stack per carousel lap, which the Fabric probe of the `stack` station showed. Does a
round of 20 stacks per smoker go in, and how long is a lap?

## All at once (`-burst`)

All stacks were spawned at the kelp holes at tick 0, with no motion.

| Scenario | Dropped | In the columns after 6,100 game ticks | Lap (stock jumps) |
|---|---:|---|---:|
| compact-20, 20 per smoker | 400 | **400 (100 %)**, all by tick 3,000 | ~590 game ticks |
| compact-20, 30 per smoker | 600 | **600 (100 %)**, all by tick 5,750 | ~590 |
| compact-40, 20 per smoker | 800 | **748 (93.5 %)**, 52 stacks despawned | ~680 |
| compact-80, 20 per smoker | 1,600 | **1,496 (93.5 %)**, 104 stacks despawned | ~690 |

Where the kelp is (compact-40, runs cut short, item entities per cell in one module; the other module is the same, and
every item entity was in this one cell):

| Game tick | Cell | Item entities there (of 400) |
|---:|---|---:|
| 40 | (2, 0, 0): first lane cell | 398 |
| 100 | (2, −2, 10): next tier's inlet | 378 |
| 200 | (2, 0, −1): head inlet again (the first lap took under 200 game ticks) | 358 |
| 400 | (2, 0, 9): end of the first lane | 354 |
| 700 | (3, 0, −1): head pocket | 352 |
| 1,000 | (3, −3, −3): lift entry (joint) | 311 |

**Every stack that is not taken stays in one cell with all the others.** Stacks spawned at the same point with the
same motion move the same way, tick by tick. Full stacks do not merge, and nothing spreads them. A tap picks up one
entity per pickup and then waits 8 game ticks (`HopperBlockEntity.suckInItems` returns after the first entity it adds).
So a clump that crosses a tap in a few game ticks gives it one stack, or two at the slow places. Per lap each module
took about 35–40 stacks: two per tap with 10 taps per tier (N = 20), one per tap with 20 (N = 40 and 80). The lap
(590–690 game ticks) is longer than the model's 434 and 609. The clump stops for a while at the pockets, at the end
of a lane and at the lift's joint.

The Fabric probe of the `stack` station (20 stacks per lap, 600 game ticks) showed the same clump. Nothing here looks
specific to Horizon.

## In loads (the station's operating note)

The same total amount was dropped in loads of 10 stacks per hole, every 40 game ticks (2 seconds). This is like an
operator who empties inventories one after the other. The 6,100 game ticks are counted from the last load.

| Scenario | Dropped | Dropping took | In the columns | All in |
|---|---:|---:|---|---|
| compact-40, 20 per smoker | 800 | 1,560 game ticks | **800 (100 %)** | 2,100 game ticks after the last load |
| compact-40, 30 per smoker (`kelp-station-intake-compact-40`) | 1,200 | 2,360 | **1,200 (100 %)** | 3,700 after the last load |
| compact-20, 30 per smoker (`kelp-station-intake-compact-20`) | 600 | 1,160 | **600 (100 %)** | 4,200 after the last load |
| compact-80, 30 per smoker (`kelp-station-intake-compact-80`) | 2,400 | 2,360 | **2,400 (100 %)** | 3,800 after the last load |

With loads, the 80 taps of compact-40 took 1,000 items per 100 game ticks for 2,700 game ticks: 10 items per game
tick, which is 80 hoppers at one item per 8 game ticks. **So the round is limited by the taps, not by the lap.** The
hopper bound is 2 × 16.7 = 33 stacks per smoker. 30 per smoker were all taken.

## Conclusion

- The figures (`stationFigures`) now use the measured values: a round of **30 stacks per smoker in loads**
  (`LOADS_STACKS_PER_TAP` = 15), so 5 hours (56 stacks) take **2 rounds**. All at once it is **18 per smoker**
  (`BURST_STACKS_PER_SMOKER`). The lap model is fitted to the measured laps: 362 + 9.5 game ticks per water cell.
- `kelp-station-intake-compact-N` drops 30 per smoker in loads. `-burst` drops 18 per smoker at once: compact-40 took
  all 720 stacks, compact-80 all 1,440, the last ones by game tick 5,600 in both.
- A real player's drop has a random sideways kick, so stacks thrown one by one do not form one clump. A real
  player's drop into the hole is still open.
- **Fabric (2026-12-13)** confirms the loads and the burst: `kelp-station-intake-compact-40` took all 1,200 stacks,
  3,131 game ticks after the last load (Horizon 3,700); `-40-burst` all 720, the last by game tick 5,555 (Horizon
  5,600), the stock stepping once per lap about 700 game ticks apart. `kelp-station-intake-compact-20-last`: 5,264
  kelp in the last taps' columns (Horizon 5,336).
- **Test server:** Horizon opens a local TCP connection for each RCON command. Windows keeps each closed connection
  for minutes (TIME_WAIT: 200 commands left 200). The N = 40 and N = 80 runs side by side, with one command per
  container every 50 game ticks (52,000 + 104,000), used up the local ports. A server then answered every command
  with `os error 10048` until the ports were free again. The intake scenarios now sample every 50 × N / 20 game ticks
  (about 27,000 commands per run). Run them one at a time.
