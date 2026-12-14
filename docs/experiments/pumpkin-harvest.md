# Four-way pumpkin harvest on Fabric 26.3

[Design](../designs/pumpkin-harvest.md) · [Farm and scenarios](../../examples/src/pumpkin-harvest.ts)

## Can all nine farmland blocks survive harvest?

The original discovery estimate of 17.578125 fruit per stem per hour assumed a fully tilled bed.
The first question was whether the observer could clear a pumpkin before the farmland changed.
`pumpkin-harvest-soil` starts one cell with random ticks off.
After the pistons retract, the test replaces all four mud blocks with wet farmland.
It sets one pumpkin north of the stem and changes the stem to its attached state in the same frozen tick.

| Requested probe tick | North site | Soil below | Stem | Pumpkin item |
|---:|---|---|---|---|
| 0 | Pumpkin | Farmland | Attached | None |
| 2 | Moving piston | Dirt | Free | On the ground |
| 20 | Air | Dirt | Free | In storage |

The observer did not save the farmland. The drop reached storage in this trial despite the dirt.
The other eight blocks still had farmland. A hopper under the dirt cannot reliably collect through that full block.

The Java 26.3 server code explains the timing. `FarmlandBlock.updateShape` schedules a survival check one tick later.
The pumpkin is solid and absent from `#maintains_farmland`. So `FarmlandBlock.canSurvive` fails.
`ObserverBlock` waits two ticks before it powers the pistons.
`AttachedStemBlock.updateShape` restores age 7 after harvest. It does not repair the soil.

The working cell uses mud at all four fruit sites from the start.
The [growth calculation](../designs/pumpkin-harvest.md) predicts one success per four random ticks rather than one per three.
This result applies to this observer trigger. The experiment did not test a same-tick circuit.

## Known inputs

With random ticks off, each burst test sets one pumpkin per stem and the matching attached stem.
Placing only a pumpkin misses the observer. The test visits all four directions four times with 40 ticks between harvests.
Halfway through it powers the lever for 80 ticks and restarts the row.
The test gives the hoppers another 320 ticks to drain and counts only the chest.

| Trial | Stems | Pumpkins set | Delivered | Loose items | Backed-up hoppers |
|---|---:|---:|---:|---:|---:|
| `pumpkin-harvest-burst-1` | 1 | 16 | 16 | 0 | 0 |
| `pumpkin-harvest-burst-4` | 4 | 64 | 64 | 0 | 0 |

Both tests recovered every input. Their stock counts measure collection rather than growth.
`pumpkin-harvest-pause` left the lever powered at random tick speed 96 for 1,201 ticks.
The chest stayed empty. No loose items or blocked hoppers remained.

## Why did the first saved file run while paused?

The first strict replay collected ten pumpkins during the pause test.
The source build passed. I tested whether strict placement skipped the updates that extend the pistons.
I read the 219-block file with `readSnapshot` and ran `FabricCarpetBackend.probe` with random ticks off.
Each probe sampled the row after 40 ticks.

| Placement | Lever actions | Powered dust crosses | Extended bases | Heads |
|---|---|---:|---:|---:|
| With updates | None | 4 | 16 | 16 |
| Strict | None | 4 | 0 | 0 |
| Strict | Off for 40 ticks then on | 4 | 16 | 16 |

The [settler](../../apps/cli/src/settle.ts) keeps the designed piston state and skips transient heads.
The first design saved retracted pistons with the pause line high.
Without updates the sites stayed open until fruit growth triggered a piston.
The revised design saves the extended bases and all 16 heads explicitly.
The [regression test](../../examples/src/pumpkin-harvest.test.ts) checks each pair.
Strict replay of the 235-block file delivered zero while paused and all 64 pumpkins after restart.

## Natural growth

Each build starts with mature stems. A nearby player keeps the farm ticking at random tick speed 3.
The tests sample the chest every 18,000 requested ticks. The one-stem trial runs for six game hours per repeat.
The four-stem trial runs for three. Three repeats give about 237 and 475 expected deliveries respectively.
The acceptance band is ±15% around each model mean. The original discovery rate lies 33% above the mud model.

The first trials used normal block updates before the saved-state fix.

| Stems | Model pumpkins/h | Chest rate/h | Per stem/h | Whole server ms/tick |
|---:|---:|---:|---:|---:|
| 1 | 13.18 | 13.78 ± 1.83 | 13.78 | 0.124 ± 0.012 |
| 4 | 52.73 | 52.00 ± 7.00 | 13.00 | 0.123 ± 0.005 |

Values show means and sample standard deviations across runs. Timings include the test world and player.
The four-stem row delivered 98.6% of the mud estimate and 74.0% of the original discovery estimate.
The four-stem chest received 148, 182 and 147 pumpkins.
The [rate estimator](../../packages/testing/src/index.ts) adjusts the starting count for items in transit.
It credited 141, 180 and 147 pumpkins. Each run lasted 216,001 ticks.

## Final four-stem build

The revised source build delivered **56.22 ± 3.01 pumpkins/h** across three more runs.
The chest received 178, 160 and 169 pumpkins. Server time averaged 0.136 ± 0.029 ms/tick.
The change to the starting position of the pistons addressed strict placement.
The observed spread gives no reason to credit it with faster growth.

Strict replay of the settled 4790 file delivered **51.00 ± 3.18 pumpkins/h** in three runs.
The chest received 160, 162 and 142 pumpkins. Server time averaged 0.132 ± 0.017 ms/tick.
Both means passed the 52.73/h model check. The release also passed the pause and burst tests.

The CLI accepted `out/reports/pumpkin-harvest-growth-4.report.json` as a measured reference:

```sh
node apps/cli/dist/main.js discover source:pumpkin --units 4 --against examples/dist/pumpkin-harvest.js --report out/reports/pumpkin-harvest-growth-4.report.json
```

## Reproduce

Use the [managed Fabric server](../../packages/backend-fabric/README.md).

```sh
pnpm build
node --test examples/dist/pumpkin-harvest.test.js
node --env-file=.env apps/cli/dist/main.js probe examples/dist/pumpkin-harvest.js pumpkin-harvest-soil --at 0,2,20
node --env-file=.env apps/cli/dist/main.js test examples/dist/pumpkin-harvest.js pumpkin-harvest-burst-1 pumpkin-harvest-burst-4 pumpkin-harvest-pause
node --env-file=.env apps/cli/dist/main.js test examples/dist/pumpkin-harvest.js pumpkin-harvest-growth-4 pumpkin-harvest-growth-1
node --env-file=.env apps/cli/dist/main.js release examples/dist/pumpkin-harvest.js --settle --data-version 4790 -o out/pumpkin-harvest-release
```

The CLI stores trial reports under `out/reports/`. The release replays the saved four-stem schematic and writes separate reports under `out/pumpkin-harvest-release/reports/`.
