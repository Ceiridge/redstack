# redstack

**Design Minecraft farms in TypeScript. Test them in Minecraft. Build them with Litematica.**

[![CI](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml/badge.svg)](https://github.com/Ceiridge/redstack/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Minecraft 26.3](https://img.shields.io/badge/Minecraft-26.3-5b8731)

<p align="center">
  <img src="docs/images/pumpkin-carving-hub-v2.png" width="520" alt="The carving hub: a water ring feeds the chests and barrels above the player. Two loaders pack shulker boxes below.">
  <br><b>One player holding right-click. 4,500 carved pumpkins and 18,000 seeds per hour.</b>
  <br><a href="examples/src/pumpkin-carving-station.ts">Compact station</a> · <a href="examples/src/pumpkin-carving-hub-v2.ts">Stocked hub</a> · <a href="docs/designs/pumpkin-carving-hub-v2.md#operate">How to run the hub</a> · <a href="docs/experiments/carving-hub-v2.md#four-shifts">14-hour Fabric test</a>
</p>

## Try a farm

Use Node.js 22.18 or later and pnpm 10. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm assets
pnpm example
```

Open `out/cactus-farm.html` to explore the farm layer by layer. **Operate** shows the instructions. **Materials** gives you a checklist. Load `out/cactus-farm.litematic` in Litematica.

`pnpm assets` downloads the textures and 3D viewer. Skip it for the isometric plan alone.

With the [local Fabric server](packages/backend-fabric/README.md) running, use `pnpm release:hub` or `pnpm release:station`.
Redstack tests the exported file in Minecraft. It writes the [viewer and test reports](docs/CLI.md#publish-the-carving-builds) beside the schematic.

## Move a part. Let redstack reconnect it.

In the [water composter](examples/src/water-composter.ts), change `receiver` to move the composter. The router builds the water channel to its new position.

```ts
const cell = c.add(CompostCell, { recipe }).at(receiver);
c.route(c.port("loose"), cell.port("in"), { via: "water" });
cell.to(Chest({ item: "minecraft:bone_meal" }));
```

The flow model predicts **351.9 bone meal/h**. Three Fabric runs measured **352 ± 6.9**. When the numbers disagree, the viewer marks where items pile up or fall out.

<p align="center">
  <img src="docs/images/debugger-demo.svg" width="560" alt="A hopper line with an overloaded section in orange and placement errors in red.">
</p>

## Explore

| I want to… | Start here |
|---|---|
| Design a farm | [Components](docs/COMPONENTS.md) · [Routing and layout](docs/CONCEPTS.md) · [Examples](examples/src) |
| Check a build or export a schematic | [Commands](docs/CLI.md) · [Fabric setup](packages/backend-fabric/README.md) |
| Find out why a farm loses items | [Cactus collectors](docs/experiments/cactus.md) · [Water streams](docs/experiments/water-streams.md) |
| Compare designs | [Rank variants and compare runs](docs/OPTIMIZATION.md) · [Build costs and profit](docs/ECONOMY.md) |
| Plan transport and placement | [Water routes and lifts](docs/designs/water-routing.md) · [Server settings and AFK coverage](docs/SERVER-PROFILES.md) |
| Build redstone logic | [Gates, buses and timing](docs/LOGIC.md) · [Game mechanics](docs/MECHANICS.md) |
| Contribute | [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/PLAN.md) · [Guidelines](AGENTS.md) · [Security](docs/SECURITY.md) |

[MIT](LICENSE) © 2026 Ceiridge. Built with [Nucleation](https://github.com/Schem-at/Nucleation), [Fabric](https://fabricmc.net), [Carpet](https://github.com/gnembon/fabric-carpet) and [three.js](https://threejs.org). Textures come from Minecraft. Thanks to the [Minecraft Wiki](https://minecraft.wiki) community.
