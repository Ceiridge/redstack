# redstack

**Write Minecraft farms as code. Let the solvers lay the hoppers, wires and layout. Know the real items per hour before you place a single block.**

[![CI](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml/badge.svg)](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Minecraft 26.3](https://img.shields.io/badge/Minecraft-26.3-5b8731)

<p align="center">
  <img src="docs/images/pumpkin-carving-3d.png" alt="A pumpkin carving station in the deepslate palette: stock chests on top, the carving spot with two calibrated sculk sensors and a copper bulb in the middle, and two shulker loaders with their redstone below." width="720">
  <br><sub>An AFK player holds right-click; the redstone does the rest. Two sculk sensors take turns hearing the shears, so the station carves <b>4,500 pumpkins/h</b> and packs carved pumpkins and seeds into shulker boxes. On a Fabric server it ran for 3 h 50 min without anyone touching it, until the pumpkin stock was used up. The layout search placed the shulker loaders; <code>--palette deepslate --decor</code> gives the look without changing how it works. <a href="examples/src/pumpkin-carving-station.ts">Build this station</a> · <a href="docs/experiments/pumpkin-carving.md">How it was tested</a>.</sub>
</p>

A farm is code: parts with ports and rates. The solvers lay the hoppers, the water and the wires, the flow model predicts the output, and an in-game test checks the prediction. The example below feeds one composter. Move the composter and the water channel follows it.

```ts
/** A clocked feeder and a composter. Move the composter; the water channel follows its input port. */
export function waterComposter(receiver: Vec3 = [12, -1, 6], recipe = mossCompost.block, period = 20) {
  return assembly("water-composter", (c) => {
    // A clock fires a dropper; a chest keeps it stocked through a hopper
    const clock = c.add(TorchClock, { period }).at([-3, 2, 0]);
    const dropper = c.block(B.dropper().outputTo("down")).at([0, 2, 0]);
    c.input("pulse", dropper, { kind: "signal" });
    c.connect(clock.port("out"), c.port("pulse"));
    const inlet = c.block(B.hopper().outputTo("down")).above(dropper);
    c.input("stock", inlet, { item: recipe.item });
    const supply = c.add(SupplyChest, { item: recipe.item, perHour: hopperItemsPerHour(c.env) }).at(inlet.up);
    c.connect(supply.port("out"), c.port("stock"));

    // Walls catch the dropper's sideways scatter; the clock closes the west side
    c.keepClear(dropper.down);
    for (const side of ["north", "south", "east"] as const) c.block(M.wall).nextTo(dropper.down, side);

    // One item per clock cycle: the flow model uses this rate, the in-game test checks it
    c.output("loose", dropper.neighbor("down", 2), { item: recipe.item });
    c.passes("stock", "loose", 72_000 / torchClockPeriod(period), "game-mechanic", "One item per clock cycle.");

    // The router lays a water channel to wherever the composter is
    const cell = c.add(CompostCell, { recipe }).at(receiver);
    c.route(c.port("loose"), cell.port("in"), { via: "water" });
    cell.to(Chest({ item: "minecraft:bone_meal" }));
    c.note("The lever on the clock holds the dropper off. Release it to feed the water channel.");
  });
}
```

```
$ redstack flow examples/dist/water-composter.js
Yield (into storage):
  minecraft:bone_meal: 351.9/h

$ redstack test examples/dist/scenarios.js water-composter
PASS water-composter (fabric-carpet, 3 run(s))
  measured minecraft:bone_meal: 352/h ± 6.9
  ok   matches-flow-model: Measurement matches the model.
```

## What you get

| | |
|---|---|
| **Solvers instead of hand placement** | `route` lays hopper chains, trees and splits that obey every hopper rule. `wire` lays dust, repeaters and stairs that power nothing they should not and reports the delay in game ticks. `free()` + a branch-and-bound layout search places whole components, minimising size and hoppers. |
| **A model that is checked against reality** | The flow model predicts items/h at every port, bottlenecks and fill times. Scenarios run the same design on a headless Fabric + Carpet server (or in milliseconds in the mc-tick engine) and compare. |
| **A debugger that shows where it breaks** | Static checks (block states, overlaps, kept-clear space, crosstalk) and test findings – backed-up hoppers, lost items – drawn where they happen. |
| **A library of measured parts** | Shulker loaders (18,000 items/h), a crafter for *any* recipe that can never craft the wrong thing, item filters, smelters, clocks with clean on/off switches, kelp and cactus modules. Every one passed an in-game test. [All components](docs/COMPONENTS.md) |
| **Logic in code, with timing** | Gates written as TypeScript (`xor(a, b)`, `fullAdder(a, b, cin)`, `rippleAdder(4)`) become measured cells – torch inverters and ANDs, comparator XORs, repeater-lock latches – wired by the router. `redstack check` says when each output settles ("s3 settles after 54 game ticks") and where paths reconverge; a testbench checks every input against a TypeScript reference, tick by tick. `compactAdder(8)` tiles hand-made bit slices on a 2-block pitch with a 2-tick comparator carry (8 bits settle after 34 ticks); tiles connect whole buses with one `connect`. `register(n)` (write enable, 2-block pitch), `barrelRom(words)` (fill levels read by comparators, the formula taken from the game code) and `importYosys(json)` (Yosys netlists, flip-flops included) build on the same cells. [Logic](docs/LOGIC.md) |
| **Other people's farms, measured** | Import any `.litematic`/`.schem` (contents and crafter slots included), run it, find its limit. |
| **Economy** | A farm as a process: in, out, build cost, break-even; an optimizer picks the most profitable farms per AFK spot. |

<p align="center">
  <img src="docs/images/factory-3d.png" alt="Three terraced crafter rows on oxidized copper. Colored shulker boxes mark the four piston ingredients in front, planks in the middle and cobblestone at the back." width="560">
  <br><sub>Pistons, chests and furnaces. Each row shares one clock and waits for all its ingredients. Two piston crafters delivered <b>3,986 pistons/h</b> in the component test. <a href="examples/src/factory.ts">Build this layout</a>.</sub>
</p>

## What it has found so far

<p align="center"><img src="docs/images/kelp-twin-3d.png" alt="Two kelp cores facing an AFK player, placed by the layout search." width="460"><br><sub>Placed by the layout search, measured at 34,500 kelp/h.</sub></p>



- A cactus design that passed every static check delivered **15 %** of its predicted yield in-game – items fell beside the collector. Two redesigns later: 5 hoppers per cactus instead of 11. [Story](docs/experiments/cactus.md)
- A popular kelp farm has **two dispensers that never fire**; the rebuild uses 6 hoppers and 2 chests instead of 9 and 6, same output. [Benchmarks](docs/experiments/donut-benchmarks.md)
- A 100-crafter slab factory tops out at **~42,000 slabs/h**, not because of its crafters: hoppers under the shallow end of a water stream trap items, so only the first loaders get any. Put them under deep water and four taps take **41,000/h instead of 18,000/h**. [Water streams](docs/experiments/water-streams.md)

<p align="center">
  <img src="docs/images/debugger-demo.svg" alt="Isometric debug view of a broken farm: flow labels along a hopper belt, red outlines on faulty blocks, an orange outline where a belt is overloaded." width="640">
  <br><sub>The debug view: flows per hour along the belt, faulty blocks in red, an overloaded belt in orange.</sub>
</p>

## Which tool for which job

- **A machine with a fixed shape** (a loader, a crafter core): a `component` with blocks placed by relations (`above`, `inFrontOf`, …), ports for what goes in and out, `keepClear` for space that must stay empty, and a rate (`passes`, `converts`, `crafts`, `produces`).
- **Something repeated**: make the unit a component and chain it – `last = last.to(Slice)` – or give it a parameter.
- **Items from A to B**: `route(out, in)`. Several outputs into one input: `collect`. One output to several inputs: `distribute`.
- **A signal from A to B**: `wire(out, in, { minDelayTicks })`; keep cells free for later hopper routes with `avoid`.
- **Parts whose position does not matter**: `.free({ within, rotations })` and let the layout search place them. Give it a tight box; it tells you if the result is proven optimal.
- **A mirrored copy**: `mirrored(Type)`. **Other blocks**: material roles (`c.block(M.wall)`, `M.support`, `M.window`) instead of fixed ids; `--palette deepslate|timber|quartz` restyles them on export without changing how the farm works.
- **Turning things on and off**: every farm gets a switch, saved off – use `TorchClock` (lever, lock input) instead of a raw observer clock.
- **Logic**: write gates as code (`xor`, `fullAdder`, `compactAdder(8)`, `register(4)`) or import a Yosys netlist; `redstack check` reports when each output settles, a testbench (`benches` export) checks every input against a TypeScript function.
- **Is it right?** `redstack check` → `flow` → `render` → a scenario on mc-tick for fast iteration → the Fabric server for the real number.

Concepts in depth: [docs/CONCEPTS.md](docs/CONCEPTS.md) · rules for contributors and AIs: [AGENTS.md](AGENTS.md)

## Getting started

Requirements: Node.js ≥ 22.18 and pnpm 10 (`corepack enable`).

```bash
git clone https://github.com/Ceiridge/redstack.git && cd redstack
pnpm install --frozen-lockfile
pnpm test        # build + unit tests
pnpm assets      # optional: Minecraft textures and three.js for the 3D view (downloaded, checksum-verified, never committed)
pnpm example     # checks, flow model, .litematic and viewer for the example farm
```

### Commands

```bash
redstack check   <module.js>                  # static checks
redstack flow    <module.js>                  # flow model
redstack build   <module.js> -o farm.litematic [--data-version n] [--settle]   # --settle: block states as the game settles them (Fabric test server)
redstack render  <module.js> -o farm.html     # viewer (3D if assets exist) – or .svg; --palette deepslate|timber|quartz for a styled look
redstack all     <module.js> -o farm.litematic
redstack inspect farm.litematic [-o farm.html|.svg] [--report r.json]  # analyse any schematic; a test report adds its findings in place
redstack test    <scenarios.js> [name...]      # in-game tests; a module's `benches` export runs logic testbenches
redstack probe   <scenarios.js> <name> [--at 0,100]   # a mechanism experiment in seconds: every block and item after n ticks
redstack shrink  <scenarios.js> <name> [--ticks n]   # remove blocks the game test does not need; output must stay the same
redstack squeeze <scenarios.js> <name> [name...] [--static] [--fixed id,id]   # move parts closer while checks and game tests pass; prints the new .at offsets
redstack compare <a.js> <b.js#export> …          # candidates side by side: profit/h, build cost, blocks, hand steps, box; Pareto front
redstack release <module.js> -o out/dir [--backend fabric|mc-tick] [--data-version n] [--palette p] [--decor] [--ticks n]
#   ready to publish? checks for every palette, the module's game tests (skipped = not passed), the schematic for the
#   target client read back, the viewer; release.json, exit 0 ready / 1 failed / 3 a test was skipped
#   --backend horizon --parallel 4 --converge  # on a pool of Horizon servers, each run stopped once its rate is steady
redstack economy <module.js> [--prices p.json] # in/out per hour, build cost, break-even, profit
redstack optimize <plan.json>                  # which farms how often at which AFK spot
redstack market <sheet|values|crafts|chains|item|import>  # item values through every recipe; buy → craft → sell chains; prices from captures (docs/ECONOMY.md)
```

`redstack` is `node apps/cli/dist/main.js`. A module's default export is an assembly or a component. See [`examples/src`](examples/src).

### In-game tests

```bash
pnpm server setup ../redstack-server --accept-eula   # pinned, checksum-verified downloads
pnpm server start ../redstack-server
cp ../redstack-server/.env .env
pnpm test:game
```

Four in-game hours take about 25 seconds. Details: [packages/backend-fabric](packages/backend-fabric/README.md).

## Project layout

| Package | Purpose |
|---|---|
| [`core`](packages/core) | components, ports, assemblies, materials, environments, hopper router, layout search, static checks – no dependencies |
| [`flow`](packages/flow) | flow model |
| [`stdlib`](packages/stdlib) | components and environment presets |
| [`nucleation`](packages/nucleation) | adapter for [Nucleation](https://github.com/Schem-at/Nucleation): schematic I/O, block registry, 3D meshes |
| [`viz`](packages/viz) | viewer: 3D, isometric debug view, SVG |
| [`testing`](packages/testing), [`backend-fabric`](packages/backend-fabric), [`backend-mctick`](packages/backend-mctick) | scenarios, reports, model comparison; Fabric + Carpet server over RCON; Nucleation's tick engine |
| [`economy`](packages/economy), [`market-static`](packages/market-static), [`market-donut`](packages/market-donut) | processes, AFK spots, markets, plan evaluation, item valuation over conversions |
| [`logic`](packages/logic) | logic cells with measured delays, gates in code, placement, testbenches ([logic](docs/LOGIC.md)) |
| [`mechanics`](packages/mechanics) | block, item, vibration and timing facts generated from the running game ([how](docs/MECHANICS.md)) |
| [`recipes`](packages/recipes) | the game's recipes and item tags read from the server jar, plus mechanics the data does not hold (composting, bartering, …) |
| [`planning`](packages/planning) | a farm's flow model as an economic process (inputs, outputs, build cost, break-even) |
| [`apps/cli`](apps/cli) | the `redstack` command |

More: [economy](docs/ECONOMY.md) · [concepts](docs/CONCEPTS.md) · [logic](docs/LOGIC.md) · [components](docs/COMPONENTS.md) · [architecture](docs/ARCHITECTURE.md) · [game mechanics](docs/MECHANICS.md) · [roadmap](docs/PLAN.md) · [experiments](docs/experiments) · [supply-chain policy](docs/SECURITY.md)

## Contributing

Everything in this repository is verified by code – unit tests, static checks or in-game scenarios – and built from composable components without duplication. Please read [AGENTS.md](AGENTS.md) (it applies to humans too) before opening a pull request.

## Acknowledgements

[Nucleation](https://github.com/Schem-at/Nucleation) for schematic I/O, block data and meshing · [Fabric](https://fabricmc.net) and [Carpet](https://github.com/gnembon/fabric-carpet) for the test server · [three.js](https://threejs.org) for the 3D view · the [Minecraft Wiki](https://minecraft.wiki) community for documenting the mechanics. Textures in the 3D view and its pictures come from Minecraft's resource pack.

## License

[MIT](LICENSE) © 2026 Ceiridge
