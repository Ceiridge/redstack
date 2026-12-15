# redstack

**Give Redstack a production target. Get a Minecraft farm you can test, inspect and build.**

[![CI](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml/badge.svg)](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Minecraft 26.3](https://img.shields.io/badge/Minecraft-26.3-5b8731)

<p align="center">
  <img src="docs/images/pumpkin-carving-hub-v2.png" width="520" alt="The carving hub: a water ring feeds the chests and barrels above the player. Two loaders pack shulker boxes below.">
  <br><b>One player holding right-click. 4,500 carved pumpkins and 18,000 seeds per hour.</b>
  <br><a href="examples/src/pumpkin-carving-station.ts">Compact station</a> · <a href="examples/src/pumpkin-carving-hub-v2.ts">Stocked hub</a> · <a href="docs/designs/pumpkin-carving-hub-v2.md#operate">How to run the hub</a> · <a href="docs/experiments/carving-hub-v2.md#four-shifts">14-hour Fabric test</a>
</p>

## Choose how often you visit

The [paper farm](examples/src/sugar-cane-shuttle.ts) has eight layers of sugar cane and two storage options.
The [Fabric tests](docs/experiments/sugar-cane-shuttle.md) counted paper delivered to storage.

| Design | Collect every | Delivery |
|---|---:|---:|
| `sugar-cane-shuttle#eight` | 15 minutes | 7,236 ± 55 paper/h |
| `sugar-cane-shuttle#packed` | 5 hours | 19 full shulker boxes per visit |

## Try it

Use Node.js 22.18 or later and pnpm 10. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm redstack all box-washer
```

Open `out/preview/box-washer.html` to explore the build layer by layer. Load `out/preview/box-washer.litematic` in Litematica.
Run `pnpm assets` for Minecraft textures and an offline viewer. Try `pnpm redstack list` for more builds.

## Build from components

The [cactus farm](examples/src/cactus-farm.ts) connects a whole row to one chest.
Change `cells` to size the row. The chest follows the output port.

```ts
f.add(CactusRow({ cells, breaker })).to(Chest({ item: "minecraft:cactus" }));
```

## From the first test to the finished build

- **Find the block that costs you output.** The viewer marks bottlenecks and dropped items.
  [Repair](docs/REPAIR.md) can try a hopper correction and run the full test twice before it suggests the change.
- **Test the file you share.** A [settled release](docs/CLI.md#publish-the-carving-builds) loads the exported `.litematic` back into Minecraft.
  The hub test checks all 110 boxes across four shifts. Separate tests fill the output chest and restart the server.
- **Hand the build to another player.** In the hub viewer, click a step in **Operate** to highlight the exact block.
  **Materials** gives you a checklist for the build.
- **Record a tutorial.** `pnpm video box-washer` films a complete batch in Minecraft. See [video setup](docs/VIDEO.md).

<p align="center">
  <img src="docs/images/debugger-demo.svg" width="560" alt="A hopper line with an overloaded section in orange and placement errors in red.">
</p>

## Explore

| I want to… | Start here |
|---|---|
| Find a farm to design | [Compare harvest methods and size the machines](docs/DISCOVERY.md) · [Game rules and drops](docs/SOURCES.md) |
| Design a farm | [Components](docs/COMPONENTS.md) · [Routing and layout](docs/CONCEPTS.md) · [Examples](examples/src) |
| Start from an output target | [Plan and test a farm](docs/FARM-PLANNING.md) · [Search the library](docs/CATALOG.md) |
| Check a build or export a schematic | [Commands](docs/CLI.md) · [Fabric setup](packages/backend-fabric/README.md) · [Compare schematics](docs/NUCLEATION.md) |
| Find out why a farm loses items | [Cactus collectors](docs/experiments/cactus.md) · [Water streams](docs/experiments/water-streams.md) |
| Compare designs | [Rank variants and compare runs](docs/OPTIMIZATION.md) · [Build costs and profit](docs/ECONOMY.md) |
| Decide what to sell or process | [Compare farms and plan a workshop](docs/WORKSHOP.md) |
| Plan transport and placement | [Water routes and lifts](docs/designs/water-routing.md) · [Server settings and AFK coverage](docs/SERVER-PROFILES.md) |
| Build redstone logic | [Gates, buses and timing](docs/LOGIC.md) · [Game mechanics](docs/MECHANICS.md) |
| Contribute | [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/PLAN.md) · [Guidelines](AGENTS.md) · [Security](docs/SECURITY.md) |

[MIT](LICENSE) © 2026 Ceiridge. Built with [Nucleation](https://github.com/Schem-at/Nucleation), [Fabric](https://fabricmc.net), [Carpet](https://github.com/gnembon/fabric-carpet) and [three.js](https://threejs.org). Textures come from Minecraft. Thanks to the [Minecraft Wiki](https://minecraft.wiki) community.
