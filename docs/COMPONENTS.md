# Components

The standard library ([`packages/stdlib`](../packages/stdlib)) and what each component's status rests on.

| Component | Status | Evidence |
|---|---|---|
| `CactusRow` (`CactusSlice`, `CactusRowCap`) | game-tested | survival per breaker, model matches a 16-cell farm |
| `CactusCell` | game-tested | the earlier ring design, kept for comparison |
| `HopperLine` | game-tested | 9,000 items/h measured = model |
| `ItemStream` | game-tested | Two-wide water channel. All five joints passed 71,640 cobblestone/h in three runs each. Feed aligned item entities at `in`. Collect both lanes at `out`. [Geometry and test limits](experiments/water-streams.md#itemstream) |
| `DeepWaterDistributor` | game-tested | Four sources with three taps each delivered 76,016 slabs/h into boxes. Feed loose items at `in`. Connect a receiver below each tap at `out`. The first taps fill first. [Loader comparison](experiments/water-streams.md#loader-stream-comparison) |
| `Chest`, `SupplyChest` | game-tested | storage and test fixture in every scenario |
| `KelpBonemealCore` | game-tested | 18,000 bone meal/h → ≈ 16,800 kelp/h, model matches |
| `PlayerPickup` | game-tested | the AFK player as an item sink, counted in tests |
| `free()` + layout search | game-tested | two kelp cores and four chests placed by the search: 34,500 kelp/h measured, model 33,500 |
| `ShulkerLoader` | game-tested | fires only on a completely full box (subtract comparator against a reference); 3 boxes, nothing lost, 9,000 items/h |
| `FastShulkerLoader` | game-tested | piston on top pushes the full box down, the dispenser places from the side, so two hoppers fill each box: 18,000 items/h, box swap under 10 ticks |
| `ShulkerUnloader` | game-tested | breaks the box only when it just became empty (observer + locked repeater); 8,700 items/h |
| `ItemFilter` | game-tested | classic hopper sorter: took all coal from a mixed line, not one cobblestone |
| `SmelterArray` | game-tested | 4 furnaces: 1,440 stone/h after the warm-up (= model) |
| `Crafter` | game-tested | fires only on a full grid, so the recipe cannot be pre-empted: planks → 1,127 chests/h, zero buttons, plates or sticks |
| `PatternCrafter` | game-tested | any recipe, shaped with several ingredients too, fed from up to four sides. A seeded grid keeps the pattern, and it fires only while every feed is backed up, so a slot never runs empty: pistons 2,000/h, chests 3,600/h, nothing but the result, clean stop and restart when an ingredient runs out |
| `CrafterRow` | game-tested | compact and stackable: 2 blocks per crafter, one clock, gate and switch for the row, one feeding hopper per crafter; 4 crafters: 3,990 chests/h (model 4,000), nothing else |
| `TorchClock` | game-tested | any period from 12 game ticks in steps of 4, a lever that holds it (saved off), a lockable output; 12/20/36/100 ticks measured exactly on Fabric and mc-tick; cannot carry two pulses |
| `EdgeDetector` | game-tested | observer watching a note block: a 2-tick pulse on every edge (measured: twice the clock's rate) |
| `PulseCounter` | game-tested | test fixture: a dropper drops one item into a chest per rising edge |
| `route` / `collect` / `distribute` | game-tested | three chests merged past a wall and a decoy chest: 9,000/h = model, nothing drained from the decoy |
| `wire` | game-tested | a TorchClock wired over a wall to a pulse counter two blocks up, past a hopper line: every pulse arrives (3,600/h), the hopper line keeps 9,000/h; the PatternCrafter's clock line, now routed, 8 elements instead of 14, same rates |

*game-tested* = passes on the Fabric test server with Minecraft 26.3; not yet confirmed on a production server.

