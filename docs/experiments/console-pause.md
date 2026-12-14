# Paused intake after placement

On Minecraft 26.3 Fabric, both `auto-console` layouts accepted the operator's throw.
Both failed `paused` after `release --settle`. The receiver held seven pies at tick 0.
One remained at tick 41. At tick 82 the receiver was empty. The exported hopper had `enabled=true`.

Hypothesis: the floor lever powers its support but `setblock` does not notify the
hopper beside that support. A click and a placement need not have the same effect.

Isolated test: place a hopper facing a chest and a polished blackstone block
beside it. Place a powered floor lever on the stone. Wait 100 ticks, insert
seven pies into the hopper and sample its inventory every 40 ticks for 200 ticks.

| Placement with updates | Counts |
|---|---|
| Hopper before lever | 7, 1, 0, 0, 0, 0 |
| Lever on the hopper instead | 7, 1, 0, 0, 0, 0 |
| Place glass above the hopper after the lever | 7, 7, 7, 7, 7, 7 |
| Add and remove glass after the wait | 7, 7, 7, 7, 7, 7 |

Waiting longer is insufficient. The hopper needs to sample power after placement
of the lever. When building with updates, place explicitly locked receivers after their controls.
Strict replay must still use the stored state without extra updates.
The regression tests are `release auto-console paused operator --settle` and the
same command for `auto-console-corner`.

Both files passed strict replay at data version 4790. Both receivers kept seven pies for 200 ticks.
Each layout delivered four bone meal from 28 pies in three runs.
