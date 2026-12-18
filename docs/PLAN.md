# Plan

Goal: describe Minecraft farms (later also redstone logic, up to CPUs) as code, check and test them automatically, and export them as schematics – so that an AI can reliably compose, improve and economically evaluate farms.

Guiding idea: **one graph, three resolutions.**

| Level | Question | Tooling |
|---|---|---|
| Economy | What is worth building where? | `economy` + market modules |
| Design | How do items flow through the farm? | `core` + `flow` |
| Measurement | Does it hold in-game? | `testing` + backends |

Each level checks the next: measurements calibrate the components' rate models, calibrated rate models make the economic numbers trustworthy.

## Verification stages

| Stage | What | Time | Package |
|---|---|---|---|
| 0 | Static checks: overlap, reserved cells, port alignment, kinds, crosstalk | ms | `core` |
| 1 | Flow model: rates, bottlenecks, inputs, fill times | ms | `flow` |
| 2 | Component test on a backend | seconds | `testing` + backend |
| 3 | Whole assembly, several runs, statistics | minutes | `testing` + backend |

## Phases

### Farm automation

See [planning from output targets](FARM-PLANNING.md).

- [x] Use one production catalog for `list`, `compare all`, `profit --all` and `find`. Keep logic benches in the logic package.
- [x] [Record the Box Washer](VIDEO.md) on Fabric and export an MP4 with Operate captions and a player view.
- [x] Cut the [Raid Farm tutorial](VIDEO.md) at the measured wave times and show the loot in both loaders.
- [x] Expose installed controls, stock, buffers and measurements through local contracts.
- [x] Generate integration tests from installed parts and independent acceptance limits.
- [x] Migrate the carving builds, smoker station, tag hub, filters, loaders and smelter.
- [x] Size stock and packing from output and service targets.
- [x] [Diagnose failures and retest repairs](REPAIR.md).
- [x] [Simulate finite transport queues](DYNAMIC-FLOW.md) with losses and recovery.
- [x] Compare built layouts with access and space limits.
- [x] [Reuse verified passes](TEST-CACHE.md) during development.
- [x] [Search parts and size transport lanes](CATALOG.md).
- [x] Build [supply lanes and packing lines](INFRASTRUCTURE.md) from demand and ports.
- [x] Generate [operator consoles](OPERATOR-CONSOLE.md) with a path and one standing position.
- [x] Generate one-ingredient craft lines from the game grid. Test the exported line on Fabric.
- [x] Generate [seeded rows](designs/multi-craft.md) for several ingredients and high output counts.
- [x] Fold two feeds and three detectors around one grid. [Replay](experiments/folded-crafter.md) full and empty bins for all three stack sizes.
- [x] Compare [harvest methods](DISCOVERY.md) with a built farm or a matching Fabric rate test.
- [x] [Search one AFK site](SITE-SEARCH.md) with shared purchases and extra machines. Price small orders by remaining quantity.
- [x] Check [pumpkin harvest](experiments/pumpkin-harvest.md) at two sizes and correct the growth model for repeated harvests.
- [x] Check [drop paths](PHYSICAL-CHECKS.md) with evidence from earlier experiments.
- [x] Generate stress tests for both loaders, their supply and the intake.
- [x] Search routed console layouts within room limits.
- [x] Simulate several products with shared queues and fuel.
- [x] Isolate failures with short probes from the installed contracts.
- [x] [Trim routes and blocks](BUILD-OPTIMIZATION.md) with two fresh checks per edit.
- [x] Link physical findings to the experiments that explain them.

See the [Fabric results and measurement fixes](experiments/farm-automation.md).

- [x] Separate measurements from tests. Check for missing samples and compare the actual release fixtures.
- [x] Export named cell groups for nested components and follow hopper paths.
- [x] Model shared supplies, recipe shares and delivered outputs for the name tag hub, sugar cane shuttle and kelp factory.
- [x] Generate standard [operating tests](CONCEPTS.md#flow-and-acceptance) with independent acceptance checks.
- [x] Derive the hub guide, supply list, startup and service from an operating plan.
- [x] Size stock banks, hopper lanes, loaders and box storage from demand.
- [x] Search reflections, relative positions, footprint and height. Enforce size, block and frame limits.
- [x] Generate operator floors around routes and check standing space, walking access and click targets.
- [x] Derive expansion slices, select the paste mode and replay the block changes.
- [x] [Search parameter grids](OPTIMIZATION.md) and compare measured delivery, space and tick time.

Each phase has an exit criterion. A phase is done when it is met.

### Phase 0 – Evaluate Nucleation ✅
- [x] Write `.litematic` via npm, check block states and rotations by round trip
- [x] Independent cross-check with litemapy (older format, data version 4903): all blocks identical
- [x] Loaded in Litematica's web preview (26.3 format) by the project owner
- [x] [Nucleation 0.14.1](NUCLEATION.md): batch placement, binary export, built-in 3D models and file comparison.

### Phase 1 – Core ✅ (API v2)
- [x] Geometry with relative directions and rotation
- [x] Block states with semantic helpers and rotation of all direction-dependent properties
- [x] Components placed by relations, typed ports (items, fluid, signal, bus), reserved cells
- [x] Assemblies: docking via ports (`attach`), rows, connections
- [x] Static checks
- [x] Detect steady hopper locks, blocked outlets and missing drains. Check inventory access and [filter power near pistons](COMPONENTS.md).
- [x] One concept: components nest; `to()` docking, `expose`, `line`/`fill`, `keepClear`, callable component types
- [x] Materials with tags (vanilla and `#redstack:*`), overrides per assembly, checked against the block table
- [x] Block-state validation against Minecraft's block data (via Nucleation)
- [x] Environments (version, platform, server settings) with presets
- [x] Importing schematics as components (`schematicComponent`), `redstack inspect`
- [x] Hopper router: `route`, `collect` (Steiner tree, greedy), `distribute` (branches below network hoppers); avoids draining, injection, steady redstone power and reserved space
- [x] `converts` rates (input item → output item), so starved machines show up in the flow model
- [x] Mirroring components: `mirrored(Type)` mirrors geometry and block states (facing, connections, stair/hinge/chest handedness, rails, 16-step rotation), nested and rotated children included; the mirrored kelp farm measures the same as the original

### Phase 1b – Layout solver
The router places transport between fixed components. Choosing the positions and rotations of the components themselves – the compact, nested layouts – is a combinatorial problem for a constraint solver.
- [x] Constraint model: free components with candidate positions/rotations, no overlap, reserved space, touching ports, routable links; objective = weighted bounding-box volume + routed hoppers
- [x] Exact branch and bound (router in the loop) with improvement moves when the budget runs out; reports proven-optimal vs best-found
- [x] Rigid groups: components docked onto a free one (`to`, `attach`, `offsetFrom`) move and turn with it, and the search sees their blocks
- [ ] SAT/CP-SAT backend behind the same model for larger instances (dependency policy applies), and a proof of optimality for more than toy sizes
- [x] Route [water](designs/water-routing.md) around obstacles and down steps. Feed multiple taps or dock a `DropperElevator` with `routeUp`.
- [ ] Optimal Steiner trees for small collectors (exact search) instead of the greedy heuristic

### Phase 2 – Flow model ✅
- [x] Rates per port, bottlenecks, fill times, inputs, lost items, dead ends
- [x] Origin of every number (`game-mechanic` / `measured` / `estimate`)
- [ ] Distributions instead of means (for random mechanics)
- [ ] Fuel/energy as separate flows

### Phase 2b – Economy
- [x] Processes, sites (AFK spots), accounts, mob cap sharing, market limits, plan evaluation
- [x] Market interface, static price source (any SMP), Donut module
- [x] Optimizer: mixed-integer linear program (counts per farm and site, buy/sell per item, AFK sites ≤ accounts, mob cap, load budget, market limits, build cost over a horizon); own two-phase simplex + branch and bound, no dependency; matches brute force on random instances; `redstack optimize`
- [x] Bridge: assembly + flow model → `Process` (`@redstack/planning`): outputs into storage, converter inputs from supply chests (`external`), build cost from the bill of materials, break-even price ratio; `redstack economy`
- [x] Item values through [supported conversions](ECONOMY.md) with loop checks (`redstack market values|crafts|item`).
- [x] Trade chains over several steps: buy, craft, craft, sell, with the cost at each step and the measured flow per hour (`redstack market chains`)
- [x] Share hand time across recipe runs in a [workshop](WORKSHOP.md).
- [x] Check simulation distance for farms with explicit world positions.
- [x] Detect conflicts between fixed farm placements and make the solver choose between them at that site.
- [x] Optimize profit with recipe choices, fuel, shared stations and finite market supply.
- [x] Limit [villager trades](TRADING.md) by stock, price and player time.
- [x] Model [player production](SOURCES.md#player-production) with a shared operator, Fortune drops and separate stock and supply limits.
- [x] Size dedicated setups and charge known machine materials over the build horizon.
- [x] Rank [new builds](SITE-SEARCH.md) by profit over a finite opportunity, with weights for space and handling.
- [x] Weight service visits separately. Limit sales to measured pickups without reducing the transport load.
- [x] Find the most profitable standalone build for each opportunity length at fixed prices (`standaloneTimeline`).
- [x] Re-optimize after losing one buyer. Find the order price, hourly demand and duration needed to match the alternative (`find --switches`).
- [x] Screen full markets before layout generation. Check [finite lots](experiments/december-orders.md) against price bands and loss of the best bid.
- [x] Search periodic planting patterns and Hard raid strips from [game rules](DISCOVERY.md) before generating layouts.
- [ ] Verify shared routes, service time and server load for combined sites.
- [ ] Measure idle fuel waste and transfer costs between sites.
- [ ] Measure spawning and collection rates for more [entity loot profiles](ENTITY-LOOT.md).

**Exit:** for a price list the optimizer proposes a plan that respects account and mob cap limits.

### Phase 3 – Test environments ✅ (first backend)
- [x] Fabric + Carpet server, pinned and checksum-verified, set up by script (`pnpm run server setup`)
- [x] RCON control, frozen game + `tick sprint`, sampling against actual game time
- [x] Carpet fake player for random ticks, catch floor for lost items, backed-up hopper detection
- [x] `redstack test`, JSON reports, comparison against the flow model
- [x] First components game-tested: HopperLine, Chest, SupplyChest, CactusCell, CactusRow
- [x] Server time per tick (lag) per run; positions of lost items
- [x] Backends declare which environments they cannot reproduce
- [x] Horizon (Rust 26.3 server) as a second game backend: `--backend horizon`, a server pool for `--parallel n` (scripts/horizon-pool.mjs), `--converge` stops a run once its rate is steady and measures only the steady part (docs/experiments/horizon-backend.md)
- [x] mc-tick (Nucleation) as a fast backend for redstone and item logistics: native tool in `packages/backend-mctick` (engine from the submodule), `redstack test --backend mc-tick`; refuses unmodelled blocks (cactus), cannot do players, crafting or smelting; shulker boxes stack wrongly there, so loaders are verified on Fabric
- [ ] Use the vanilla GameTest framework for component tests
- [x] Build mc-tick in CI and require the hopper and redstone scenarios to pass.
- [ ] Run the test server in a container without network access. The Horizon pool already runs scenarios in parallel.
- [x] Run multiple shifts on one Fabric build. Keep the player inventory and return empty boxes. Check the stock and production per shift.
- [x] Test [chunk reload and server restart](experiments/carving-hub-v2.md#recovery-after-a-reload) on Fabric. Count packed output and stock after each shift.
- [x] [Settle and replay](CLI.md#publish-the-carving-builds) the exported file with `release --settle`. Record the file hash.
- [x] Run redstone testbenches on mc-tick with `traceSignals`. See the separate redpiler goal below.
- [x] Check [server profiles and AFK chunk coverage](SERVER-PROFILES.md) offline with `preflight`.
- [ ] Measure profile assumptions on a Paper backend.

**Exit reached:** a component test runs with one command, produces JSON and fails when the measurement deviates from the flow model.

### Phase 4 – Visualisation
- [x] Data model (`viz`): blocks, instances, flows, utilisation, highlighted spots
- [x] Isometric SVG renderer (no dependencies, flat colours), hopper directions, flow labels, findings
- [x] Standalone interactive viewer: rotate, cut away layers, toggle overlays, list of findings (`redstack render -o x.html`)
- [x] Textured 3D view (Nucleation mesh + three.js), findings as boxes, `#figure` mode for pictures
- [x] Choose a 3D camera angle for repeatable screenshots. The README figure shows single- and multi-ingredient crafting rows.
- [x] Colours and shapes from block facts instead of a hard-coded table
- [x] Events from in-game tests in the viewer (`--report`: backed-up hoppers, lost items, failed expectations in place)
- [x] Compare two [saved test reports](OPTIMIZATION.md) in the viewer and CLI. Show rates, server time per tick and ground items.

**Exit reached:** the [debug view](images/debugger-demo.svg) shows the faults in a deliberately broken farm.

### Phase 5 – Standard library and AI loop
- [x] Compare natural and fertilized kelp from harvest to charcoal smoking, crafting and shulker packing on Fabric. [Measurements](experiments/kelp-packing.md)
- [x] Stack fertilized kelp decks behind one harvest switch and one box output. [Reference layout and scale tests](experiments/kelp-tower.md)
- [x] Build a kelp factory module that scales by copying it: pressed bone blocks, 7 stems, a 156-smoker bank and its own box loader, one switch. 11,910 blocks/h per module. [Measurements and comparison with Mauschu's V10](experiments/kelp-factory.md)
- [ ] Fuel without hoarding: a side hopper holds five stacks before the next smoker gets any (also in V10). Charcoal limits this to about 4 h of fuel per smoker. With coal blocks the first fill is 500–900 per smoker ([kelp smoker station](designs/kelp-smoker-station.md))
- [ ] Kelp smoker station for bought kelp (DonutSMP): stock in barrels over each smoker, a carousel intake, coal blocks, shulker boxes out. Candidates and comparison: [design brief](designs/kelp-smoker-station.md); `stack` measured on Fabric (1,600 blocks/h at N = 20, 71 % of a 334-stack drop taken). `compact` (`SmokerPair`, 56–82 blocks of box per smoker instead of 222–489, one operating place): mc-tick passes clock, fuel, coal drop, blocks to the loader, box lift and shaft. Horizon (2026-12-13) passes the tier pocket (after a fix: [pocket](experiments/kelp-station-pocket.md)), production (1,600, 3,200, 6,400 blocks/h at N = 20, 40, 80), the lever stop, the coal drop at N = 80, the box lift and shaft, and a round of 30 stacks per smoker dropped in loads (5 h in 2 rounds; all at once 18 per smoker: [intake](experiments/kelp-station-intake.md)). Fabric (2026-12-13) confirms each of them: the pocket, a round in loads (N = 40) and at once, the last taps, 1,600.1 blocks/h, the lever stop, coal at N = 80, box lift and shaft; `SmokerPair` is game-tested. Open: a real player's drop into a kelp hole
- [ ] Shulker unloaders for the bone block and charcoal inputs, so a factory takes full boxes
- [ ] 10–20 proven components (rebuilt from proven designs, respecting licences and credits), each with a test and docs. Game-tested so far: HopperLine, Chest, DoubleChest, SupplyChest, CactusRow, KelpBonemealCore, PlayerPickup, ShulkerLoader, FastShulkerLoader, ShulkerUnloader, ItemFilter, SmelterArray, Crafter (single-ingredient and shapeless recipes), PatternCrafter (any recipe)
  - [x] Crafter for shaped recipes with several ingredients: `PatternCrafter` (seeded grid, fires only while all feeds are backed up; pistons 2,000/h, chests 3,600/h, game-tested including running dry and restarting); `crafts` rates in the flow model (the scarcest ingredient sets the pace)
  - [x] Fold the feed detectors under `PatternCrafter`. Share one clock across multi-ingredient `CrafterRow` grids and stop the row if any feed runs dry.
  - [x] Start and measure Fsaulpaugh's kelp V2 on 26.3: 17,056 raw kelp/h or 600 dried blocks/h at 2,000 bone blocks/h ([test](experiments/kelp-v2.md)).
  - [x] Benchmark the Tier 2 moss factory and its composting roof. Extract a reusable `CompostCell` and scale it under water taps ([measurements](experiments/moss-composting.md)).
  - [x] Build a single-bed moss farm with priority refill and a separate sale chest. Compare clock periods and composter counts on a 10 × 10 footprint ([measurements](experiments/compact-moss.md)).
  - [x] Faster shulker loading: `FastShulkerLoader`, two hoppers per box, 18,000/h (game-tested). A TNT cobblestone farm (~208,000/h) needs 12 of them
  - [ ] Water-based collection; a TNT-duper module of our own
  - [ ] Item transport modes beyond hopper chains, each a game-tested gadget with rate, cost and limits:
    - [x] `ItemStream`: level or downhill two-wide channel. The level point-to-point water router uses the sign-and-ice joint.
    - [x] `DeepWaterDistributor`: 76,016 slabs/h into boxes. Compared with the loader stream from Mauschu's slab crafter at the same feed.
    - ice (items sliding on packed/blue ice; whether ice under a water stream helps is to be measured)
    - minecarts: chest/hopper minecarts for long distances and batches; a hopper minecart pulls 20 items/s from a container above (Java), unloading stays the bottleneck
    - dropper chains and bubble columns for going up
  - [x] Choose hopper or water transport with `via`. Check the route capacity with the flow model.
  - donut.build: its terms forbid scraping and its download endpoint blocks bots, so schematics are downloaded by hand and analysed with `redstack inspect` / `schematicComponent`; originals are not committed
- [ ] Component docs written for AIs too: ports, rates, limits, known traps
- [ ] Loop: write → stage 0 → stage 1 → test → repair

**Exit:** an AI composes a new farm variant from the library that passes all tests without human intervention.

### Phase 5b – Find the best design first, and fast

Lesson from the first sugar cane farm (experiments/sugar-cane-farm.md): it took three Fabric runs of two game hours
to reach 1,297 paper/h. Then it turned out to be the wrong design. A piston per plant costs about 3,700 $ per
plant, and only 25 % of each layer is cane. Known community designs (a flying machine over rows, hopper minecarts
under them) need about a third of that cost and plant 67 % of the area. Four causes:

1. **No survey.** The design started from first principles, not from the best known designs and their numbers.
2. **No comparison before building.** Cost per plant, plants per area and build effort were noticed after the
   in-game runs, not computed for candidates before them.
3. **Slow tests.** Every finding waited for random ticks: long Fabric runs. The harvest and the collection are
   deterministic and could be tested in seconds with grown plants set in place.
4. **Missing building blocks.** The stdlib had no flying machine, no hopper minecart line and only fixed-period
   hopper clocks. So the farm used a 19-repeater torch clock where a hopper clock does.

Work, in this order:
- [x] **Survey first** (AGENTS.md §3 step 0), first brief: [designs/sugar-cane.md](designs/sugar-cane.md). For every farm, a design brief in `docs/designs/<farm>.md`. It lists
  the known designs per axis (harvest, collection, trigger, layout pattern) with their best known numbers, sources
  and the best design to beat.
- [x] Contain the Hard [raid farm](designs/raid-farm.md) drop with 45 glass rings. The 1,584-block build delivered 389 packed totems, 313 saddles and 1,728 redstone in each of three [three-hour Fabric replays](experiments/raid-farm.md#packed-output-with-glass-rings).
- [x] Fit [Raid Farm V2](RAID-HUB.md) into 73 blocks of height. Use one switch and a removable villager lift. Three [strict Hard replays](experiments/raid-hub.md) averaged 132.22 ± 2.80 packed totems/h.
- [x] Compare seven to nine planted layers with shared collection. [Eight layers](experiments/sugar-cane-shuttle.md#eight-layers-at-one-afk-spot) delivered 7,236 ± 55 paper/h in three strict Fabric replays with quarter-hour collections.
- [x] Run five hours between visits. The [packed shuttle](experiments/sugar-cane-shuttle.md#five-hours-with-a-sealed-loader) delivered 19 full boxes in each of three strict replays.
- [ ] Check the raid build on the target server and measure sustained bottle supply and totem sales.
- [x] **`redstack compare <a.js> <b.js#export> …`** (profit, build cost, payback, blocks, hand steps, box, Pareto front; still open: value per chunk of simulation area, entities): candidates side by side, computed statically in seconds. Columns:
  output value per hour (game mechanic × measured efficiency), build cost from the market sheet, cost per
  production unit, payback time, blocks to place (build effort), footprint and volume, value per hour per chunk
  of simulation area, and entities (minecarts). The Pareto front is marked.
- [x] **Mechanism tests in seconds**: `redstack probe` builds a scenario, runs its actions and reads every block
  (from the region files), item, cart and container after n ticks: about 1 s per probe on Fabric. Scenarios set
  grown plants in place and run harvest cycles; no random ticks needed. Rate = growth from the game code × the
  share that reaches the output. Still open: a `collect-ratio` expectation, and probes on the Horizon pool.
- [ ] **Time-lapse confirmation**: a scenario option `timeLapse: k` runs with random tick speed 3k and reports
  rates divided by k. Valid where growth is linear in random ticks and the harvest keeps up; the final
  confirmation stays at speed 3.
- [ ] **Building blocks** with scenarios: done: the two-way `HoneyShuttle` (docks at both ends, each trapdoor flip
  sends it back), `FlatStream` with `pitch`. Open: `HopperClock` with a period parameter (items in the hoppers), `HopperCartLine` (rails under a row, unloading
  into a hopper at the end), and an observer trigger on a sensor plant.
- [ ] **Checks from this round**: dust lying on a piston (does not power it), sugar cane without water beside its
  soil, a torch clock with a long period (use a hopper clock), a plant whose growth cell lies in a flying machine's
  engine column, a movable block beside a flying machine's path, a redstone torch saved in a state it does not
  settle in.
- [ ] **Pattern search** for plants with neighbour rules (sugar cane and water, cactus, bamboo): the densest
  periodic tile that the chosen harvester and collector can serve, found by exhaustive search over small tiles.

### Phase 6 – Discovery
- [x] [Rank named variants](OPTIMIZATION.md) with `search`. Filter by flow and footprint before measuring on the test server.
- [ ] Mechanism catalogue: ways the game produces items, with references to the (unobfuscated since 26.1) source code
  - [x] Mechanics tables generated from the running game: per-block push reaction, conduction, vibration occlusion, physics; item stack sizes and durability; vibration frequencies; timing constants with their source in the game code (`@redstack/mechanics`, [MECHANICS.md](MECHANICS.md))
  - [ ] Use them in the checks and components that still hard-code these facts
  - [x] Mechanics-based checks: what each piston pushes, breaks or cannot move (push reactions, slime and honey, the push limit), and pulses too short for a sticky piston or a hopper lock (observer, button and sensor lengths through dust and repeaters); `piston-*`, `sticky-piston-drops`, `short-hopper-lock` in [COMPONENTS.md](COMPONENTS.md)
  - [ ] Pulse checks from declared timing: a signal port that states its pulse or period (crafters and dispensers miss a rising edge closer than their trigger delay), comparators and torches in the trace, quasi-connectivity, and what a sticky piston pulls back
- [ ] Experiment mode: small isolated tests of single mechanics (see `docs/experiments/`)
- [ ] Exploit/dupe flagging, excluded by default

**Realistic expectation:** improvements and new combinations yes, fundamentally new mechanics rarely.

### Phase 7 – Redstone logic
- [x] Clocks and edge detection in the stdlib (`TorchClock` with switch and lock, `EdgeDetector`), `PulseCounter` for tests; measured on Fabric and mc-tick
- [x] Wire router `wire(from, to)`: dust, repeaters, stairs; no crosstalk; delay in game ticks
- [x] Observer chains (pulses through conducting walls and up without stairs), comparator and hopper clocks, repeater pulse extenders
- [x] Package `logic`, first increment ([LOGIC.md](LOGIC.md)): cells with declared and measured delays (torch NOT/NOR, OR, fan-out, torch AND, comparator XOR, repeater-lock latch); gates in code (`xor`, `fullAdder`, `decoder`, `rom`) placed by logic level and wired by the router; `rippleAdder(n)` from tiled full-adder slices; testbenches against a TypeScript reference, tick by tick on mc-tick and Fabric ([experiment](experiments/logic-cells.md))
- [x] Compact full-adder slice on the community's 2-block pitch: `compactAdder(n)` tiles slices without the router, 2 game ticks per bit (one comparator) instead of 12; 8 bits settle after 34 ticks; benches on mc-tick and Fabric ([LOGIC.md](LOGIC.md#compact-adder-on-a-2-block-pitch), [experiment](experiments/logic-cells.md#compact-adder-on-a-2-block-pitch))
- [x] Bus ports: `c.bus(name, refs)` from children's signal ports, `connect` bit by bit with per-bit geometry and timing; the compact adder has bus ports a, b, s
- [x] A register on `bus` ports: `register(n)`, bits alternating in height (the lock's back would be the neighbour's data repeater), two hold lines from one `we`, d and q at one height; d → q 8, we → q 12–16 ticks, analysis = measured on mc-tick and Horizon (1, 4, 8 bits, and register-adder-4); Fabric (2026-12-13) gives the same reports
- [x] Barrel ROM: `barrelRom(words)`, container fill from the game's formula (`containerSignal`), words gated by kill ports on the 2-block pitch, strength → bits from comparators and constant barrels; every address and change passes on mc-tick (16 words) and Horizon (4 words); Fabric (2026-12-13, 4 and 16 words): the same reports as mc-tick
- [x] Smaller barrel ROM: the address decoded as a signal strength on one line per side (composters as weights), unstackable fill items; 16 words 2,072 → 520 blocks, 17,414 cobblestone → 283 wooden shovels; a read 106 → 114 game ticks (declared)
- [x] Register file `registerFile(k, n)` from `register(n)`: write port d/wa/we, read port ra/q on the 2-block pitch, k = 2, 4, 8; benched against the stored words on mc-tick (2 × 4 also on Horizon); on Fabric (2026-12-13) after saving the decoders at rest, the same reports as mc-tick; a second read port is not built
- [x] Faster placement of imported circuits: the router looks up each cell once per wire, a spacing try stops at its first failed wire; counter4 65 → 8 s with the same blocks; the Yosys examples place on first use
- [ ] Shorter compact slice: the community's best 2-wide adders are 2 × 6 × 11 blocks; ours is 19 × 11 × 2 because each XNOR unit takes 9 columns. Open: no shorter layout yet ([what was tried](experiments/logic-cells.md#shorter-slice-open))
- [x] Limits with reasons (`c.limit`) and byproducts in the flow model; AfkClicker derives its cycle from game data (matches 16, 20.0, 21.2 game ticks at clicks every 4, 5, 7)
- [x] Timing model as the counterpart of the flow model: `c.delay` per component, wire delays, `analyzeTiming` (settle time, slowest path, reconvergent paths) in `redstack check`
- [ ] Timing through feedback loops (registers, clocks) and traced from blocks where no delay is declared
- [x] Verilog import via Yosys instead of own logic synthesis: `importYosys` maps `$_AND_ $_OR_ $_XOR_ $_NOT_ $_NAND_ $_NOR_ $_XNOR_ $_MUX_ $_BUF_ $_DFF_P_` onto the gate API; flip-flops (`Dff`, two latches) east of their logic; mux2 and a 4-bit counter benched on mc-tick (fixtures hand-written in the write_json format, Yosys not installed); Fabric (2026-12-13): the same reports, the counter after the tracer builds a sequence bench again for every case
- [ ] Simulation via Nucleation/redpiler

### Phase 8 – Schematics worth publishing

- [x] Extract `CarvingCore` and close the seed loader gap. Fabric collected 96 of 96 boxes in two runs. [Tests](experiments/carving-hub-v2.md)
- [x] Filter all three paths in the compact station. The 10 × 11 × 6 build has five frames and three notes. [Setup](experiments/carving-hub-v2.md#compact-station)
- [x] Carving hub v2: one control spot, 960 stacks in three rounds, automatic filtering and an output interlock. [Review](designs/pumpkin-carving-hub-v2.md#review-of-the-built-hub)
- [x] Fit the carving hub into 520 blocks. Prime both seed filters from the glass before the first cut. [3½-hour test](experiments/carving-hub-v2.md#level-ring-and-first-start)
- [x] Link the Operate steps to block notes in both carving designs. Show the settled blocks and count only construction materials.
- [x] Fit the ring into 11 × 14 × 11 at 520 blocks. Fill both seed filters from a starter chest. The 960 stacks now need seven minutes between rounds.
- [x] Run [four shifts](experiments/carving-hub-v2.md#four-shifts) on one build and repeat on the settled file. Test every drain and return boxes with the filter active.
- [x] Move the filter lock away from the loader piston.
- [x] [Catch full boxes below both feed hoppers](experiments/carving-hub-v2.md#a-full-box-through-the-corner).
- [x] [Waterlog both sensors](experiments/carving-hub-v2.md#quiet-sensors). The hub uses 519 blocks. The filtered station uses 213.
- [x] [Wash mixed empty boxes with held use](designs/box-washer.md). Refill the cauldron from the same spot and stop the feed at a full chest.
- [x] [Run the washer for one or two hours](experiments/box-washer.md#full-shifts) from a single load. Count the output before collection and after the hoppers drain.
- [x] [Mine placed ore](designs/fortune-station.md) with one player. Test automatic refills, repair, shutdown and full shifts.
- [x] [Fold the Fortune stores](designs/fortune-station.md#folded-storage) into at most 900 cells. Keep loose output and the original shift lengths.

The aim: farm schematics so good that they can be published to acclaim. Two qualities count besides profit:

- **Small and quick to build, never at the cost of profit.** Every block costs build time.
- **Optionally beautiful.** Coherent palettes, decoration where a person looks (the AFK spot, the chests, the front), an impressive whole. It comes implicitly with an export option and never makes building tedious.

Work:
- [x] `redstack shrink`: removes blocks one at a time and keeps a removal only while the game test passes with the same output; `c.essential(...)` protects blocks that guard against rare events
- [x] `sculk-crosstalk` check: tells how close two stations may stand, and where wool lets them stand closer
- [x] Palettes and material roles, behaviour-preserving by check (`--palette`)
- [x] Decoration near what a person sees (`--decor`): framed floor and lanterns, at most 10 % more blocks, inside the dug-out box
- [x] Viewpoints in the remaining components (sugar cane, name tag hub), and more decoration kinds (trim on the front face)
- [x] Hand steps (containers to fill, data to set) beside the blocks to place in the viewer
- [x] Build effort in `compare`: blocks, hand steps and the box beside profit and payback
- [x] What makes a build big: the `extent` check names the outer layers that hold few blocks but much of the box (the carving station went from 630 to 432 cells with it)
- [x] `redstack squeeze`: moves whole parts (with what is docked onto them) one cell at a time towards the middle, and gives the layout search a smaller box, while the checks pass; the game confirms the smallest box with the same output; prints the new `.at` positions. The carving station cannot shrink: its upper part is pinned to the AFK player, and no layout of the shulker loaders fits a smaller box
- [x] Layout search that keeps hoppers and mechanisms away from foreign redstone (it put a stock hopper beside the carving station's sensor dust): the `possible-crosstalk` rules plus power through a block in between are hard constraints; 12 TNT-farm shulker loaders went from 10 crosstalk warnings to none
- [x] A spare-tool chute that keeps exactly one spare: the plate's inverted level fires the dropper, so only a release drops the next one (carving station: 18.5 shears/h instead of 26, none despawned; `settle-chute-idle` on mc-tick)
- [x] Two faults from a real build of the carving station (2026-12-13): carved pumpkins in seed boxes (stray catchers, walls beside P back) and no spare shears (the player stood out of reach or held the plate down; a pair taken from the web stopped the chute: raised plate, a block north of the AFK cell, a button). Scenarios check each item's path and the spares at the edges a real player can stand at
- [x] A spare-tool chute that recovers by itself (2026-12-13, despawn race): a pair taken before it landed left the chute waiting for a release that never came. The plate's torch is now a torch clock that drops a pair every 36 game ticks while the plate stays empty; the web gave way to a closed drop cell (80 of 80 drops on the plate). Scenarios: a stuck start, pairs taken by hand, breaks every 2 carvings
- [x] Carving station rebuild fixes (2026-12-13): the AFK player stands on glass, so the box supply chest below opens; static check `blocked-lid` for chests under a conductor (all examples clean; the kelp stations' waterlogged chests accept it); a pause lever on the spare-shears chute stops the drops while the player is away (12 shears/h saved)
- [x] Item frames at operator containers (`c.label`): placed on a free face by rules from the game code, written into the schematic (data version 4790), shown in the viewer, hung on the Fabric server; the carving station carved 4,507/h and collected 17,971 seeds/h with its 16 frames, every item in its own path, no frame broken
- [x] Carving hub (2026-12-14): the carving station with one control area. Pumpkins dropped into a trough ride a carousel over 30 tap hoppers into a 33-hour stock (352 stacks at once, also with stock present; Horizon and Fabric); empty boxes onto one hopper that fills the seed loader's side first; full boxes up a lift into two chests in the control area; shears by hand into one chest. Fabric hour: 4,500 carved/h, 18,000 seeds/h. Static check `dust-cut` for dust stairs a conductor cuts
- [x] A release check, `redstack release`: static checks for the default build and every palette (with `--decor` also decorated), the module's scenarios on the chosen backend (one the backend cannot run counts as skipped, not passed: exit 3), the schematic for the target client (`--data-version`) read back and compared with the design (blocks, box, block ids, filled containers, conversion losses), the viewer of the published look; `release.json` with the figures
- [x] A long confirmation run after `shrink`: `redstack release <module> --backend fabric --ticks n` runs the edited design's scenarios for n game ticks without stopping early

## Open decisions
- Which version does the target server run? Mechanics can differ between versions.
- LP solver (phase 2b)

## Next steps
1. Prices: keep importing the owner's `/orders` and `/worth` captures (`redstack market import`); a public price history is not needed
2. Measure the capacity of generated water routes with several drains under continuous load.
3. Mirrored variants as options in the layout search (`free({ mirror: true })`)
4. Water-based collection and transport modes in the router, our own TNT-duper module
