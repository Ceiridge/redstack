# What Redstack uses from Nucleation

The [adapter](../packages/nucleation/src) and the native tick engine use [0.14.1](https://github.com/Schem-at/Nucleation/releases/tag/v0.14.1).
On December 14, 2026 this was the newest npm release past the [seven-day limit](SECURITY.md).
The npm package adds no dependencies or install scripts.

## What changed

- **Place a whole design in one call.** `setBlocksIndexed` uses a palette of block states with their inventories.
  `prepareBlock` takes plain IDs. It treated a hopper with a direction as a literal block name.
- **Read binary data directly.** The adapter copies native Litematic, Sponge and GLB bytes from WebAssembly.
  `copyInto` needs a typed array. With a plain array the call reported success but wrote no bytes.
  Conversion to data version 4790 still uses the versioned export with its loss report.
- **Open a 3D preview without a Minecraft download.** Without the client the viewer uses built-in models.
  Run `pnpm assets` for Minecraft textures and an offline viewer.
- **Compare builds at their actual coordinates.** `diff` checks block states and block entity data.
  It also checks the position, direction and item of normal item frames.
  It omits other entities and file metadata. It compares nested data as SNBT text.
  `--align` asks Nucleation for a translation without rotation. Check the reported offset before applying edits.
  Even the `exact` preset moves a shifted design before comparison.

```sh
pnpm redstack diff stone-bricks stone-bricks#wide
pnpm redstack diff before.litematic after.litematic --align --json
```

## Placement timing

Both paths used 0.14.1 and the same resolved designs.
Six local trials alternated their order. The table gives the median of the last five trials.
Timing ends before file encoding. The block states and block entity data matched in both builds.

| Design | Blocks | One call per block | One batch |
|---|---:|---:|---:|
| Carving hub | 518 | 15.7 ms | 6.5 ms |
| Kelp factory with six modules | 19,951 | 210.6 ms | 76.8 ms |

## What still needs a different tool

The npm build ran `TickSimulation.step()` on a lever and returned a machine graph.
It refused the carving hub because it cannot simulate item frames.
The [native backend](../packages/backend-mctick) already runs logic benches and records signals.
Use Fabric for the player and the packed boxes.

The package declares `RenderConfig.create` but the WebAssembly module lacks `RenderConfig_create`.
Use `render` for HTML or SVG.
