# Components

The standard library ([`packages/stdlib`](../packages/stdlib)) and what each component's status rests on.

[Search the catalog](CATALOG.md) for ports and rates.
[Plan a farm](FARM-PLANNING.md) from a recipe or a fixed machine.

| Component | Status | Evidence |
|---|---|---|
| `CactusRow` (`CactusSlice`, `CactusRowCap`) | game-tested | survival per breaker, model matches a 16-cell farm |
| `CactusCell` | game-tested | the earlier ring design, kept for comparison |
| `HopperLine` | game-tested | 9,000 items/h measured = model |
| `farm`, `stockPlan`, `craftLine` | planning helpers | [Layout comparison](designs/production-planner.md). The planner checks installed storage and access before it ranks layouts. |
| `multiCraftLine` | assembly helper | [Seeded rows](designs/multi-craft.md) with one to four lanes. Fabric tests cover name tags, iron nuggets and pumpkin seeds. |
| `FoldedCrafter` | game-tested | Two ingredients on one grid. Both feeds and the delivery hopper can stop the clock. [Fabric trials](experiments/folded-crafter.md) cover golden apples, crimson signs and empty shulker boxes. |
| `CaneSlice` | game-tested example | [Stationary cane](experiments/cane-harvest.md) uses mud and a hopper belt. A shared sweep loses partial growth. |
| `PumpkinCell` | game-tested example | [Four-way pumpkin harvest](experiments/pumpkin-harvest.md) uses one observer per stem. Four stems delivered 56.22 ± 3.01 pumpkins/h on Fabric after the pause fix. |
| `OperatorDrop`, `OperatorCounter`, `operatorConsole` | game-tested layouts | [Two layouts](OPERATOR-CONSOLE.md) passed strict Fabric replay. Each kept seven pies while paused. Three runs per layout each delivered four bone meal. |
| `StreamCatch` | draft | Ends a water channel above one hopper. Keep the outlet free. [Infrastructure](INFRASTRUCTURE.md) |
| `packingLine`, `supplyLanes`, `stockLevels`, `boxStream` | helpers | [Infrastructure](INFRASTRUCTURE.md) checks nine station layouts and three factories against their reference builds. |
| `CompostCell` | game-tested | A hopper feeds the composter from above. A second hopper extracts bone meal below. Three Fabric runs with moss blocks: **729 ± 20 bone meal/h**. [Model and bank design](experiments/moss-composting.md) |
| `compactMossFarm` (example) | game-tested | A 10 × 10 footprint with two working composters. A 184-tick clock delivered **323 ± 5 surplus bone meal/h into the chest** in six runs. [Clock and composter comparison](experiments/compact-moss.md) |
| `ItemStream` | game-tested | Two-wide water channel. All six joints passed 71,640 cobblestone/h in three runs each. With `joint: "trapdoor"` the side inlet aligns loose items against a waterlogged chest. The other tests fed aligned items. Collect both lanes at `out`. [Geometry and test limits](experiments/water-streams.md#itemstream) |
| `DeepWaterDistributor` | game-tested | Four sources with three taps each delivered 76,016 slabs/h into boxes. Feed loose items at `in`. Connect a receiver below each tap at `out`. The first taps fill first. [Loader comparison](experiments/water-streams.md#loader-stream-comparison) |
| `Chest`, `SupplyChest` | game-tested | storage and test fixture in every scenario |
| `stockBank`, `bulkStock`, `Helix` | tested layouts | Station: 216 extra stacks and 27 extra tools. Hub: all 960 stacks enter the water ring and every tap drains. [Stock and packing](designs/farm-systems.md) |
| `planPacking`, `loadProduct`, `pack` | helpers | Size lanes from the environment, stack size and hours. Separate chests in the station and raid farm. The hub shares its empty supply, full-box collector, elevator and interlock. [Fabric checks](experiments/carving-hub-v2.md) |
| `KelpBonemealCore` | game-tested | 18,000 bone meal/h → ≈ 16,800 kelp/h, model matches |
| `KelpStemRow` | game-tested | Stems in a row, two dispensers each, fired every 6 ticks; two bone meal presses with a full-lane sensor; kelp leaves through a gate at the end of a stream. 7 stems: 102,660 kelp/h from bone blocks. [Traps found while building it](experiments/kelp-factory.md) |
| `SmokerBank` | game-tested | Two smoker rows under a pane lane, charcoal lines on both sides, a crafter beside every 12-smoker output line spitting blocks into a stream. 48 smokers, prefilled: 2,895 blocks/h at 30,000 kelp/h. [Lane measurements](experiments/kelp-factory.md#smoker-lanes-lane--bank-) `buffer`: barrels (27 + 5 stacks each) between the lane and each input hopper, the kelp stock of the smoker station (draft, mc-tick only); `exitTo`: where the overflow falls. |
| `SmokerStack` | game-tested | Layers of 12 cells stacked four blocks apart, every second one turned around; kelp runs through them as one lane, fuel trickles down, crafters put blocks into hopper columns. Six layers behind a 7-stem row: 10,720 blocks/h (144 smokers). [Stacked layers](experiments/kelp-factory.md#stacked-layers-smokerstack) `buffer` as in `SmokerBank` (layers then 4 + 2 × buffer apart), `overflowTo`, `lid`; with `merge` the outlets are also ports `outEnd`/`outHead` ([kelp smoker station](designs/kelp-smoker-station.md)). |
| `SmokerPair` | game-tested | Two mirrored 4-wide smoker modules for density: per tier a pane lane over intake hoppers that point sideways into barrel columns, so each smoker has one barrel and one intake hopper per tier (2 tiers: 80 stacks, 7.1 h). Tier transitions in the end slices drop into one-cell pockets whose current comes from a waterlogged chest shared between the modules (a plain source trapped the kelp: [pocket](experiments/kelp-station-pocket.md)); fuel through a U of hopper lines, crafters at the head fired by dust on them. 9 wide × 8 rows per 4 smokers (18 per smoker). mc-tick, Horizon and Fabric (2026-12-13: pocket, intake, production 1,600 blocks/h, lever stop; [kelp smoker station](designs/kelp-smoker-station.md#compact-packing)). |
| `TapLane` | game-tested | Two-wide pane lane with tap hoppers and an overflow exit; a hopper takes whole stacks. Bone blocks and charcoal for two kelp modules from one drop each: 20,547 blocks/h. |
| `FlatStream` | draft | One-wide stream on a floor with sign joints; `gate` keeps the water out of a drop shaft (items float on falling water). `pitch`/`phase` move the sources and joints, so that no joint lies under a shaft (a dropped item stays on a dry joint). `open`: cells without a roof to drop items into (`drop`). |
| `HoneyShuttle` | game-tested | Two observers and two sticky pistons move four honey blocks. The lower row carries the blades. A trapdoor at each dock reverses the machine. Keep movable blocks away from the flight path. [Eight layers on Fabric](experiments/sugar-cane-shuttle.md#five-hours-with-a-sealed-loader) |
| `BubbleLift` | game-tested | Soul sand bubble column with a side exit over a hopper: 573 of 600 shulker boxes/h up 24 blocks. A hopper on top of the column catches nothing. `hole`: an opening in the run's roof where a player drops items (`drop`). `entrySide: "front"`: the entry under the top run; `cage: false`: the gate exit's drop cell left to the caller; `into`: the top hopper fills a container beside it. `contents`: items the flow model counts per carried item (1,728 for full boxes). In the carving hub: 20 of 20 full boxes up 12 blocks (Horizon, Fabric). |
| `MeteredInput` | draft | Chests, hoppers and clocked droppers that put items into a stream one at a time: an operator empties whole inventories into the chests. 6,000 items/h per dropper (torch clock, period 12, started with its lever); `hold` input stops the droppers. An inventory dropped straight onto a `TapLane` passed its taps into the overflow. `contents` as for `BubbleLift`; `operator: false` for chests that hoppers fill (the carving hub's box ejector). |
| `inputLift` | game-tested | Helper: an input from the operator's floor up to a lane's inlet pocket (a two-cell stream or a `MeteredInput`, a `BubbleLift`, a dry shaft down to the pocket); `meteredHold` gives the cell that stops a metered input. 79,848 of 80,000 charcoal/h on Horizon, 76,153 on Fabric (`lift-to-lane`); used by the kelp factory v2 and the name tag hub |
| `seamInlet` | game-tested | Side pocket that puts loose items on the seam of a pane lane (waterlogged chest and top trapdoor). Used by every lane in the kelp factory. Unaligned items sink into full hoppers and block a lane. |
| `KelpStockColumn` (example) | game-tested | A shared double chest delivered 128 of 256 items to each deck without any initial stock in the buffers. |
| `PlayerPickup` | game-tested | the AFK player as an item sink, counted in tests |
| `free()` + layout search | game-tested | two kelp cores and four chests placed by the search: 34,500 kelp/h measured, model 33,500 |
| `ShulkerLoader` | game-tested | fires only on a completely full box (subtract comparator against a reference); 3 boxes, nothing lost, 9,000 items/h |
| `FastShulkerLoader` | game-tested | Two hoppers fill the box at 18,000 items/h. The piston pushes down. The dispenser places from the side. `sealed` adds [collectors under low ledges](experiments/carving-hub-v2.md#a-full-box-through-the-corner). With `drop` the full box falls through a gap instead. `fallTo: 1` leaves the next cell for a stream. |
| `ShulkerUnloader` | game-tested | breaks the box only when it just became empty (observer + locked repeater); 8,700 items/h |
| `ItemFilter` | game-tested | classic hopper sorter: took all coal from a mixed line, not one cobblestone |
| `WhitelistFilter` | game-tested | The primed filter sent 1,024 seeds to `out` and all 401 foreign items to `junk` on Fabric. With `selfFill`, the first 320 items must all be the target item. The filter keeps 319. [Experiment](experiments/pumpkin-carving.md) |
| `DropperElevator` | game-tested | A comparator starts the lift on demand. A vertical pulse drives each dropper in turn. Fabric and Horizon delivered 25 boxes in five bursts. [Tests](experiments/carving-hub-v2.md#box-lift) |
| `routeUp(c, from, to, options)` | helper | Dock a `DropperElevator` below a storage input. Set `height` and `item`. Choose a hopper feed or [water channel](designs/water-routing.md). |
| `SmelterArray` | game-tested | 4 furnaces: 1,440 stone/h after the warm-up (= model) |
| `BatchHopper` | game-tested | Buffers items that stack to 64. Two 23-item batches passed; the next 22 items stayed in the buffer. [Charcoal consumption with sparse kelp](experiments/kelp-packing.md) |
| `Crafter` | game-tested | Full-grid detector: 1,127 chests/h with no buttons, plates or sticks. A grid with one open slot needs the `fire` input. [Generated lines](experiments/automatic-lines.md) |
| `PatternCrafter` | game-tested | any recipe, shaped with several ingredients too, fed from up to four sides. A seeded grid keeps the pattern, and it fires only while every feed is backed up, so a slot never runs empty: pistons 2,000/h, chests 3,600/h, nothing but the result, clean stop and restart when an ingredient runs out |
| `CrafterRow` | game-tested | One clock, gate and switch for the row. One ingredient: 2 blocks per grid and 3,993 chests/h from four grids. Two to four ingredients: one hopper and detector per ingredient per grid. Two piston grids: 0 with one feed empty, 3,986 pistons/h after refill (model 4,000). `outputLock`: a backed-up output hopper (≥ 23 items) holds the row; without it a crafter throws out what its output cannot take (571 nuggets on the ground, Horizon). Two name tag grids stopped with a full chest and resumed at 9,000/h once it was emptied (Horizon). |
| `TorchClock` | game-tested | Periods from 12 game ticks in steps of 4. A lever holds the clock off. With `remote: true` the `brake` input replaces the lever. High stops the clock. Fabric and mc-tick measured 12/20/36/100 ticks. |
| `EdgeDetector` | game-tested | observer watching a note block: a 2-tick pulse on every edge (measured: twice the clock's rate) |
| `ComparatorClock` | game-tested | Subtract comparator and delayed feedback. Turn the lever on to start. With `remote: true` hold `enable` high instead. Period `4 + 4 × delay` game ticks for repeater settings 1–4. |
| `HopperClock` | game-tested | One item between two hoppers. Release the lever to start. Fabric: 14 ticks per round trip, 5,130 pulses/h sampled. |
| `PulseExtender` | game-tested | Feed `in` from the west. At repeater setting 4 a 2-tick input gives an 8-tick output (`arrival-pair` on both backends). |
| `PulseCounter` | game-tested | test fixture: a dropper drops one item into a chest per rising edge |
| `AfkClicker` | game-tested | The AFK player as a machine part: places from the offhand, uses the main-hand item, a piston above the target clears the result, three hopper paths take product and drops. Must not sneak. The player stands on glass (`M.window`): it conducts nothing, so a chest below opens. Blocks north and south of its cell hold a real player where the spare tool is in reach; walls beside the target send a missed drop into the drop hoppers, not onto the floor. In the `pumpkin-carving-station` scenario (`hold-use`, a click every 4 game ticks): **4,478 carved pumpkins/h, 18,000 seeds/h**, model matches. [Experiment](experiments/pumpkin-carving.md) |
| `SculkListener` | game-tested | A barrel with whole stacks sets the frequency. With `tuning: "dust"` a redstone block feeds a straight line of `16 - frequency` dusts instead. |
| `CarvingCore` | game-tested | The player faces east. The core exposes `pumpkins`, `pause` and separate box inputs and outputs for seeds and carved pumpkins. `storage: "filtered"` adds three filters and a `rest` port for seed rejects. `storage: "chests"` exposes three loose item paths instead. [Tests](experiments/carving-hub-v2.md) |
| `Helix` (hub example) | game-tested | `stock: true` closes the four sides into a level ring. The `in` port takes loose pumpkins. One hopper line feeds `out`. Load 352 stacks twice and then 256 stacks. Wait seven minutes between rounds. [Controls](designs/pumpkin-carving-hub-v2.md#operate) |
| `SculkPair` | game-tested | Two listeners take turns through a waxed copper bulb. `pulse`: one observer pulse per detection. For shearing, `tuning: "dust"` feeds both listeners from one redstone block. `waterlogged: true` [silences the clicks](experiments/carving-hub-v2.md#quiet-sensors) and adds two glass walls. The caller supplies the floors and the shared output block. |
| `SettleChute` | game-tested | Dropper, closed drop cell and a raised pressure plate keep exactly one item on the plate. The pressed plate powers its support block; a wall torch on that block fires the dropper when the plate is empty, and two repeaters lead the torch back into the block: a torch clock that drops another item every 36 game ticks while the plate stays empty. So the chute recovers by itself from any empty plate (an item taken before it landed, a missed release, a despawn). An item lands in 14–17 game ticks, before the next drop. The support keeps a player's body off the plate. A lever on the support's east face (`pause`) pauses the chute: it powers the support as a pressed plate does, so nothing drops; switched off, an empty plate gets an item at once. In the carving station: 4,500 carved/h, one pair per 238 carvings; a stuck start, pairs taken by hand and breaks every 2 carvings recover without help; paused 12,000 game ticks with an empty plate: no drop, the next pair 17 game ticks after switching off. [Experiment](experiments/pumpkin-carving.md) |
| `StrayCatcher` | game-tested | A primed hopper under a sideways-moving hopper of a path: 1 stray item in its first slot, full stacks of a filler in the other four, facing a block. It pulls only that item out of the path, so a stray never stops a shulker loader (carving station: 0 carved pumpkins in seed boxes with 240 strays/h). Declare it in the route's `drains`. |
| `PulseFeeder` | game-tested | A hopper feeds a dropper. Set `pulsesPerHour` for one item per pulse. With `chest: false`, only the `stock` connection supplies items. [Carving hub](designs/pumpkin-carving-hub-v2.md#operate) |
| `WashCell` (box washer example) | game-tested | A player washes and places one empty dyed box. The offhand bucket refills the cauldron through the same gap. The placed box triggers the piston and requests the next box. [Setup](designs/box-washer.md#operate) |
| `MiningCell`, `MiningTarget`, `OreStock`, `OreAisle` (Fortune station) | game-tested | Each ore requests one replacement. An offset hopper cart feeds four drains. Low stock or a backed-up tower retracts the target. [Setup](designs/fortune-station.md#operate) |
| `FoldedStore`, `OreGallery` (Fortune station) | game-tested | Two mirrored banks feed four arms. The chests turn at each level. A slab path gives access to the lowest row. [Cube sizes](designs/fortune-station.md#folded-storage) |
| `WasherColumn`, `WasherSupply`, `WasherStore`, `WasherAccess` (box washer example) | game-tested | A ladder serves 14 columns above and below the bench. Each rack holds 4,536 or 9,072 boxes. [AFK setup](designs/box-washer.md#afk-extension) |
| `ChestTower` | game-tested | Double chests with two hoppers per tier. Feed at the top. A window keeps the top chest openable. Above a full tier, up to 640 stackable items wait in the hoppers. [Allow time to drain](experiments/sugar-cane-shuttle.md#full-hoppers-above-a-full-chest) after emptying the chests. |
| `SpawnDeck` (raid example) | draft | A slime row sweeps the four-cell strip in the [45-ring farm](experiments/raid-farm.md). The [V2 deck](RAID-HUB.md) uses four glass pushers below the spawn height limit. |
| `KillFloorHub`, `RaidConsole`, `DeckBrake`, `RaidStockPanel` | raid example | The [V2 farm](RAID-HUB.md) uses 18 stationary hopper carts under upward tips. One lever controls all four clocks. Five lamps show stock and output levels. |
| `VillagerLift` | raid example | A temporary bubble column delivers one villager through the east wall of `VillageCore`. Align the bed heads. [Installation tests](experiments/raid-hub.md) |
| `DropSorter` (raid example) | game-tested | Sort one drop per 24 ticks. Retry unstackable items when their destination fills. Store redstone and discard other stackable items. [Bench tests](experiments/raid-farm.md) |
| `route` / `collect` / `distribute` | game-tested | three chests merged past a wall and a decoy chest: 9,000/h = model, nothing drained from the decoy |
| `wire` | game-tested | a TorchClock wired over a wall to a pulse counter two blocks up, past a hopper line: every pulse arrives (3,600/h), the hopper line keeps 9,000/h; the PatternCrafter's clock line, now routed, 8 elements instead of 14, same rates |

### Logic ([`packages/logic`](../packages/logic), [logic](LOGIC.md))

Delays in game ticks, declared from the game tables and measured tick by tick by each cell's testbench, every input change against a TypeScript reference, on mc-tick and Fabric. [Measurements and wrong turns](experiments/logic-cells.md)

| Component | Status | Evidence |
|---|---|---|
| `Not` | game-tested | torch on the input block; several wires into the block make a NOR. in → out 2 (measured 2) |
| `Or` | game-tested | repeater from a wired-OR block, two pins into one block: 2 (2) |
| `Fanout` | game-tested | repeaters on three sides of a block: 2 on every output (2) |
| `And` | game-tested | torch form, inputs 2 blocks apart: 4 (4) |
| `Xor` | game-tested | two subtracting comparators into one block, inputs through repeaters: 6 on every path (6), no glitch |
| `Latch` | game-tested | repeater lock: d → out 2 (2), hold released → out 4 (4); a 12-step sequence |
| `InputPin`, `Probe` | game-tested | lever on a block, iron trapdoor: the frame of every bench, no delay |
| `circuit(...).component()` | draft | gates placed by logic level and wired; half adder 8, full adder 18, decoder 14, ROM 4×2 16 ticks: analysis = measured on both backends. Each circuit is tested by its own bench |
| `register(n)`, `RegisterBit`, `registerControl(n)` | game-tested | n D latches with write enable on the 2-block pitch, bits alternating in height, two hold lines from a torch tower; d and q bus ports at one height. d → q 8, we → q 12 / 14 (+2 per line repeater); 4 bits 8 × 8 × 11, 132 blocks; analysis = measured on mc-tick for 1, 4 and 8 bits; Fabric (2026-12-13) gives the same reports, and with the adder on q |
| `registerFile(k, n)`, `registerFileData`, `registerFileRead`, `registerFileWriteDecoder`, `registerFileReadDecoder` | game-tested | k = 2, 4, 8 registers of n bits from `register(n)`, stacked 8 rows apart; write port d/wa/we, read port ra/q, d and q buses on the 2-block pitch; torch towers carry d and the address literals, OR chains decode, a torch tower ORs the AND-gated registers. 4 × 4: 29 × 35 × 18, 1,412 blocks; d → q 40, we → q 50/52, ra → q 34–40 game ticks; analysis = measured on mc-tick for 2 × 4, 4 × 4, 8 × 4, 4 × 8, 2 × 1 and with the adder on q; Fabric (2026-12-13): 2 × 4, 4 × 4 and with the adder, the same reports after the decoders were saved at rest ([why](experiments/logic-cells.md#register-file-decoders-saved-off-their-rest-state-fabric-2026-12-13)) |
| `barrelRom(words)`, `romCore`, `romHead`, `romLine`, `analogToBinary` | game-tested | 2–16 words of 4 bits, one barrel per word, fill from `barrelFill` (game formula; unstackable wooden shovels by default, 210 for every strength once); the address decoded as a signal strength (one line per side, composters as weights); address → bits settles after 82 (4 words) / 114 (16 words) game ticks; every address and every address change on mc-tick, analysis ≥ measured, the same reports on Fabric (4 and 16 words, 2026-12-13); 16 words 10 × 4 × 68, 520 blocks, 283 items |
| `Dff` | game-tested | rising-edge D flip-flop from two repeater-lock latches; clk → out 8 game ticks = measured on mc-tick and Fabric (14-step sequence) |
| `importYosys(json)` | draft | Yosys `write_json` netlists onto the gate cells, flip-flops in a column east of their logic; mux2 and a 4-bit counter benched on mc-tick and Fabric (the same reports); stays draft: each imported netlist is a new placement |
| `rippleAdder(n)` | game-tested | full-adder slices on a staircase; 4 bits: all 512 vectors, s3 settles after 54 ticks (analysis 54) on mc-tick and Fabric |
| `CompactFullAdder`, `compactAdder(n)` | game-tested | bit slices on a 2-block pitch, carry through one subtracting comparator per bit (CCA idea by MagicalGentleman). One slice: carry 2, a → carry 8–10, carry in → sum 12, a → sum 18 ticks; 4 bits: all 512 vectors, settles after 26 (gate adder 54); 8 bits: 301 sampled changes, settles after 34; analysis = measured; the Fabric reports equal the mc-tick reports line by line. Bus ports a, b, s; `bufferRow(n)` drives a bus (game-tested: `bus-adder-4` on Fabric, 2026-12-13) |

*game-tested* = passes on the Fabric test server with Minecraft 26.3; not yet confirmed on a production server.

`CompostCell({ recipe: mossCompost.carpet })` models a moss-carpet feed. Use `inletHopper: false` directly under a downward tap.
The composter accepts mixed compostable drops in the game. The rate model assumes the single ingredient in `recipe`.
The [composting experiment](experiments/moss-composting.md) connected three composters per segment to a common store.
The first taps fill first. More segments help only when the downstream taps get items.

`route(from, to, { via: "water" })` takes loose items from above. The target must be an unlocked hopper one block below the inlet.
The router tries both shortest horizontal axis orders. It places walls, a floor and fresh sources with dry signs over ice.
Existing blocks and reserved cells can rule out both orders. Use `ItemStream` for a stepped run or `DeepWaterDistributor` for multiple taps.
The `water-route` test delivered all 256 items around a bend across two dry joints. That is a delivery test rather than a capacity measurement.

`wire(from, to, { via: "observers" })` sends a two-tick pulse on each separated input edge.
It can cross one conducting wall block and climb vertically. The router never replaces the wall.
It tries the six axis orders on shortest paths. Keep the default dust wire for levels.
See [signal timing](experiments/signal-timing.md) for the measurements.

`CrafterRow` keeps `in0`, `in1`, … for one ingredient. For multiple ingredients use `in0_west`, `in0_north`, … for each grid.
`patternCrafterFeeds(recipe, numberOfIngredients)` gives the item for each face. Connect a receiver to each `out0`, `out1`, … .
The multi-ingredient row has an eight-block pitch. Its lever at `(-4,-1,-7)` starts the clock. The schematic starts off.
`PatternCrafter` uses the same folded detectors. For the chest recipe it uses 58 blocks with one feed (previously 115) or 106 with four (previously 134).

[Kelp comparison on 26.3](experiments/kelp-v2.md): Fsaulpaugh's V2 stored 17,056 ± 728 raw kelp/h, or 600 ± 15 dried blocks/h with coal.
One redstack core delivered 16,631 ± 318 raw kelp/h to a player. Two cores delivered 33,164 ± 516/h.

## Static checks

`redstack check` runs these before any game test. Each comes from a game test that failed:

| Code | Finds | Found in |
|---|---|---|
| `overlap`, `reserved-cell` | two parts in one cell, a part in a cell another needs free. Two parts may share a plain wall (the same block without state, nothing redstone reacts to). | everywhere |
| `unsupported` | dust, repeaters, comparators, torches, rails, floor levers and buttons without a block below | a smoker stack's bottom layer made nothing: its crafter clock's repeater had popped off |
| `leaky-water` | water carrying items, or an open fence gate, with open air beside it or below it (not a port) | kelp lost beside the exit gates |
| `hopper-wall` | a hopper as the side wall of water: items slip past it below its rim | half the harvest slid out under the block columns |
| `waterfall` | water falling through three or more cells to keep clear: loose items float at its top | bone blocks stuck over a 12-block shaft |
| `buffer` (info) | a distribution network: one source (a hopper line, or the hoppers under one body of water) feeding two or more consumers. Reports the slots and items that must fill before the last consumer is supplied for certain: the operator's first fill, and what a short test must prefill | the second of two shulker loaders got no box (the first holds 19); the bottom layers of a stack waited for about 99,000 charcoal per module |
| `build-by-hand` | a block built with contents (seed items, reference items, a crafter's locked slots) and no instruction at it (`c.note(text, at)`): Litematica places blocks only, so whoever builds the farm must put these in by hand. `crafterSetup` and `referenceSetup` word the instructions | the name tag crafters' seed and locked slots and the kelp presses' locked slots were in the schematic but in no instruction |
| `piston-blocked`, `piston-push-limit` | a piston that cannot extend: a block in its path, or one a slime or honey block drags along, does not move (obsidian, containers and other block entities, extended pistons), or the push takes more blocks than the limit (12). Push reactions, stickiness and the limit come from `@redstack/mechanics` | the compact moss lanes, saved full of stone up to the obsidian: each push ends where moss grew, so the lane accepts it; a flying machine's dock |
| `piston-breaks`, `piston-harvest` (info), `piston-into-fluid` (info) | a piston that breaks a machine part (dust, repeater, torch, rail) when it extends; what else it breaks drops as an item (cane, kelp, shulker boxes); water and lava in its path are removed | a rule from the game code (`PistonStructureResolver`); no game test has failed on it yet |
| `piston-into-clear` | a piston head or a pushed block that enters a cell another component keeps clear | a rule from the game code; no game test has failed on it yet |
| `timing` (info), `timing-glitch`, `timing-loop` (info) | when each output of a design with declared delays (`c.delay`) settles and its slowest path; an input that reaches an output along paths of different delay (it may glitch); feedback loops the analysis skips | a ripple adder's sum bits drop for 6 ticks when a0 falls in 1111 + 1111 + 1, as its paths of 24 and 30 ticks predict |
| `sticky-piston-drops` | a sticky piston powered no longer than it takes to extend (`piston.extendTicks`, 2 game ticks): it retracts while its block is still moving and leaves it behind. Traced from observers, buttons and sculk sensors through dust, repeaters (a pulse shorter than the delay leaves as long as the delay) and powered blocks; comparators, torches and quasi-connectivity are not followed | every flying machine engine (`HoneyShuttle` accepts it: that is how it moves) |
| `short-hopper-lock` (info) | a hopper locked by a pulse shorter than its move cooldown (`hopperTransferTicks`): it keeps most of its speed and may not hold back a single item | the kelp tower's stock hoppers, on purpose |
| `hopper-locked` | Steady power stops a hopper from pushing or pulling. Another hopper can still pull from it. | The [tuning wire](experiments/carving-hub-v2.md#two-blocked-routes) locked two pumpkin drains through its supports. |
| `hopper-filter-lock` | After a whitelist filter fills, its first comparator keeps nearby hoppers locked. The second comparator switches the drain on purpose. | The [box supply](experiments/carving-hub-v2.md#two-blocked-routes) stopped at `(3,-2,-3)` only after the filter filled. |
| `filter-piston-power` | The filter can power the cell above a piston. The piston can stay extended after the signal drops. | The [seed loader](experiments/carving-hub-v2.md#recovery-after-a-reload) stopped packing boxes after a chunk reload. |
| `blocked-hopper` | A hopper faces a block that cannot take items. No hopper below can drain it. On a `passes` route the check also finds gaps. | A wall can end a route. An output port can stay open. |
| `undrained-inventory` | A hopper fills a chest or barrel on a `passes` route without a working drain. Either half of a double chest can drain both. | The [stacked chest trial](experiments/carving-hub-v2.md#two-blocked-routes) lacked a transfer hopper. |
| `inaccessible-inventory` | Full blocks cover every face of an operator inventory or an isolated chest or barrel. | Glass can leave the lid free but prevent a click. |
| `blocked-lid` | a chest, trapped chest or ender chest under a block that conducts redstone: it does not open (`ChestBlock.isChestBlockedAt`; a double chest needs both halves free). Every chest counts; one that nobody opens accepts the code (the kelp stations' waterlogged chests). A shulker box with an operator viewpoint or a note at it whose lid faces a solid block | the carving station's box supply chest under the AFK player's stone floor: the operator could not fill it (2026-12-13) |
| `dust-cut` | a dust whose stair one step up is cut: the block above the lower dust conducts redstone, so neither end connects (`RedstoneWireBlock.getConnectingSide`) | the carving hub's pumpkin trough wall over a shulker loader's dust stair: the loader never broke a full box (2026-12-14) |

| `unlabelled-container`, `label-no-face`, `label-no-item`, `frame-forbidden` (error), `frame-vibration` (info) | a chest, barrel, hopper, dropper, dispenser or shulker box with an operator note or viewpoint but no `c.label`; a label with no free face for its item frame, or no item; a frame fixed on a face where it changes the farm (rules from the game code in [CONCEPTS.md](CONCEPTS.md#item-frames-at-operator-containers)); frames near calibrated sculk sensors, which hear a frame break | the operator of the carving station could not see which chest takes what (2026-12-13) |
| `style-changes-behaviour`, `flammable-near-fire`, `style-changes-instrument`, `style-blocks-vibrations` | a palette swap into another block class, wood from a material role near lava or fire, a restyled block above or below a note block, wool near a sculk sensor (see palettes in [CONCEPTS.md](CONCEPTS.md)) | palettes for exported farms |

`checkInventories(a, options)` includes `checkHopperLocks(a, options.mechanics)`. Both return warnings.
The lock check traces fixed redstone blocks, isolated torches and cake comparators through dust and ungated repeaters.
It recognizes the two comparators of `WhitelistFilter` even in an empty build.
A saved `enabled=false` or a pulse alone cannot prove a steady lock.
The check for missing drains skips declared storage and operator containers.
The access check looks for exposed faces. Neither check tests player reach or the full item route.

The piston and pulse checks need the game tables: `runChecks(a, { mechanics: mechanicsFor(a.env.minecraft) })` (the CLI passes them). Droppers, dispensers and crafters fire on the rising edge whatever the pulse length (`DispenserBlock#neighborChanged`, `CrafterBlock#neighborChanged`), so their pulses need no check.

A component can mark a judged spot with `c.accept(code, cells, reason)`; the check then reports it as info with the reason.

