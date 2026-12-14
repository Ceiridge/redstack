# Server profiles and AFK coverage

A server profile supplies the settings that components use to calculate rates.
`ServerAssembly` also checks whether one stationary player can cover the build.
Both steps run offline.

## Check an existing build

```sh
pnpm redstack preflight examples/dist/pumpkin-carving-hub-v2.js --profile donutGuess --origin=0,100,-16
```

Use `--afk=0,0,0` to set the player position relative to the build.
Use `--json` for the full report. `--profile` accepts a preset or a JSON file.
The command warns about differences from the design. To change the rates, build the components with the new profile.

## Try a custom Paper profile

Save this example as `examples/server.json`. The numbers are test inputs.

```json
{
  "base": "paperDefaults",
  "id": "test-world",
  "simulationDistance": 5,
  "hopperTransferTicks": 12,
  "hopperAmount": 2,
  "growthModifiers": { "cactus": 150 },
  "notes": ["Synthetic fixture"]
}
```

Save the module as `examples/server-line.mjs`.

```js
import { Chest, HopperLine, ServerAssembly, SupplyChest, parseServerProfile } from "@redstack/stdlib";
import settings from "./server.json" with { type: "json" };

const farm = new ServerAssembly("line", {
  env: parseServerProfile(settings),
  origin: [0, 100, 0],
  afkSpot: [0, 3, 0],
});
farm.add(SupplyChest, { perHour: 18_000 }).to(HopperLine).to(Chest({ item: "minecraft:cobblestone" }));
export default farm;
```

Run these commands from the repository root:

```sh
pnpm build
pnpm redstack check examples/server-line.mjs
pnpm redstack flow examples/server-line.mjs
```

The flow model gives `72,000 / 12 × 2 = 12,000` items per game hour.
The hopper line limits the supply of 18,000 items per hour.
The model assumes one successful transfer each cycle.
Real throughput also depends on the items and the receiving inventory.

## Fill in a profile

`parseServerProfile` accepts a preset key or a JSON object.
The result is a core `Environment`.

| Preset key | Basis |
|---|---|
| `vanilla` | The repository's Minecraft 26.3 baseline. |
| `paperDefaults` | Assumes the same values for the settings in this model. |
| `donutGuess` | Assumes Paper 26.3 with vanilla rates and a simulation distance of 4 chunks. No measurement supports these assumptions. |

Donut market captures give prices. They do not show server settings.
For a custom profile, give it an `id` and choose a `base`.
The parser lists inherited settings in `notes`.
Without a `base`, supply all the settings below.
`name` defaults to `id`. `notes` takes an optional list of strings.
Use it to record the world and the source of each setting.

| Field | What to copy |
|---|---|
| `minecraft`, `dataVersion` | Set both together. The parser checks known pairs against the [mechanics tables](MECHANICS.md). Other pairs lack that check. |
| `platform` | `vanilla`, `fabric`, `spigot`, `paper`, `purpur` or `folia`. |
| `simulationDistance` | Effective `simulation-distance` in chunks for this world. Check the world override before using `server.properties`. |
| `randomTickSpeed` | The world's `random_tick_speed` game rule. Zero stops random ticks. |
| `hopperTransferTicks` | Spigot `ticks-per.hopper-transfer` in game ticks. The idle retry setting `hopper-check` has a different purpose. |
| `hopperAmount` | Spigot `hopper-amount` in items per transfer. |
| `growthModifiers` | Crop keys and percentages. For example, copy `growth.cactus-modifier` to `cactus`. Missing keys mean 100%. |

Use effective values after world overrides. The parser does not read YAML.
Use positive integers for distance and hopper settings.
Random tick speed and crop percentages also allow zero.
The parser checks integer types and rejects unknown profile fields.
It does not check the range that a particular server build accepts.
Only components that read a crop key use its modifier.
The cactus model scales growth linearly. This is a projection for custom servers.

## Read the preflight

`farm.resolve().preflight` gives the coverage report.
`runChecks` includes the findings from each `ServerAssembly.resolve()` call.
For an existing assembly, call `serverPreflight(resolved, { origin, afkSpot })` from `@redstack/stdlib`.
That call returns a separate report.
For a scenario with explicit `afkSpot` or `simulationDistance`, `serverPreflight(s.assembly, s.world)` uses those values.

`origin` is the world block at assembly `[0,0,0]`. It defaults to `[0,0,0]`.
`afkSpot` is the player's feet position in assembly coordinates.
An explicit spot takes precedence over a single distinct `player` viewpoint.
The check rotates and translates nested viewpoints. It ignores `operator` viewpoints.
With zero or several player spots, the check suggests the center above the build.
The suggestion only checks geometry. Check that the player can stand there and operate the farm.

The model divides world X and Z by 16 and rounds down.
It counts each chunk with blocks, reserved cells or ports once.
For coverage, both axis distances from the player's chunk must be at most `simulationDistance`.
Height does not affect this square.

| Finding | What to check |
|---|---|
| `simulation-distance` | `uncoveredChunks` counts missed chunks. `requiredDistance` gives the radius for this spot. `minimumDistance` gives the best possible radius at this origin. |
| `chunk-alignment` | The build fits here. A shift across a chunk boundary can break coverage. |
| `afk-suggested` | Set `afkSpot` to check the actual player position. |
| `server-profile` | Check the assumptions before using flow or economy results. A measured component rate does not verify the target server. |

Coverage has `basis: "estimate"`. It does not predict random tick eligibility or entity activation.
Plugins and chunk tickets can also change what runs.

## Limits of the other checks

- Pass `env` **before** adding components. Changing `resolved.env` leaves rates from the original build.
- Fabric and mc-tick reject custom hopper settings and nonempty growth maps. A matching baseline does not verify Paper behavior.
- Fabric can force-load the test area. A passing scenario does not prove that one player keeps the farm running.
- The economy optimizer counts accounts and site budgets. It does not place copies. Check each planned layout with the same world AFK position.

Tests: `packages/stdlib/src/environments.test.ts` runs under `pnpm test`.
