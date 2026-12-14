# Folded crafter on Fabric 26.3

## Why did the first grid lose its pattern?

The first golden apple trial gave zero output. Both feed hoppers held 320 items.
The output hopper stayed empty even with a full delivery chest.
The first hypothesis was a stalled clock. A later probe showed a triggered crafter.

The test loaded both double chests and released the lever after 40 ticks.
At release the last grid slot held one gold ingot.
After 80 ticks it held seven apples. The clock fired during startup.
The alarm wire had strength 12 next to the hold repeater.
The repeater read its rear input from the wrong direction.

The east alarm torch also went dark with zero power on the detector dust.
The support directly above it fed power back into the detector.
Replacing only that support with glass kept both alarm torches lit at tick 60.
This did not fix the hold repeater.

The clock now sits one block farther north. Both torches have air above them.
The hold repeater reads the wire from the west. A second repeater drives the crafter.
The lever stops the clock itself. A blocked hopper or low feed also stops it.

## Strict replay

Each release ran the settled file with data version 4790.
Each passed 15 scenarios including a chunk reload and a server restart.
The tests also blocked delivery and removed each input in turn.
The three operator trials opened the chests from the bottom step.

| Target | Blocks | Full box | Period in game ticks | Model per hour | Fabric per hour |
|---|---:|---|---:|---:|---:|
| `craft:golden_apple` | 80 | 7 × 6 × 9 | 72 | 1000 | 1000.8 |
| `craft:shulker_box` | 75 | 5 × 6 × 9 | 20 | 3600 | 3583 |
| `craft:crimson_sign` | 76 | 6 × 6 × 9 | 56 | 3857 | 3851 |

The old apple row used 160 blocks in 1360 m³. Both versions delivered 1000.8/h after warm-up.
The new line uses 378 m³. The gold chest still lasts 25.92 minutes after startup.
The grid needs eight gold ingots around one apple. Allow another 527 ingots and 86 apples to prime the feeds.
The shulker line needs a full reference cauldron. A double chest holds only 54 boxes.
At full speed it needs collection every 54 seconds. The production trial emptied the chest during each run.

A separate fast-clock test used `craft:name_tag@copper_nugget+paper~folded`.
It delivered 4511/h against a model of 4500/h. It also passed the full and recovery tests.

```sh
pnpm build
pnpm redstack compare craft:golden_apple~row craft:golden_apple craft:shulker_box craft:crimson_sign~row craft:crimson_sign --density --top --market out/donut-market-2026-12-15.csv
pnpm redstack release craft:golden_apple --settle --data-version 4790 --server-dir ../redstack-server -o out/preview/apple
pnpm redstack release craft:shulker_box --settle --data-version 4790 --server-dir ../redstack-server -o out/preview/box
pnpm redstack release craft:crimson_sign --settle --data-version 4790 --server-dir ../redstack-server -o out/preview/sign
```
