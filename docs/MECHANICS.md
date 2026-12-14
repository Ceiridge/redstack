# Game-mechanics tables

`@redstack/mechanics` holds facts about blocks, items, game events and timing that were read from the running game. Components and checks use them instead of numbers typed in by hand.

Since 26.1 Minecraft ships without obfuscation. Class and method names below are Mojang's own, so you can look each value up in the game code.

## Use

```ts
import { blockFacts, canStickTo, compostChances, fuels, isConductor, isSticky, itemFacts, MECHANICS_VERSION, mechanicsFor, occludesVibrations, pushReaction, timing, vibrationFrequency } from "@redstack/mechanics";

vibrationFrequency("shear");                     // 6 ("minecraft:shear" works too)
pushReaction("carved_pumpkin");                  // "destroy"
pushReaction("piston[extended=true]");           // "block"
isConductor("oak_slab", { type: "double" });     // true
occludesVibrations("white_wool");                // true
canStickTo("slime_block", "honey_block");        // false (isSticky("slime_block") is true)
itemFacts("shears").maxDamage;                   // 238
fuels.find(f => f.item === "minecraft:coal")?.smelts; // 8
compostChances["minecraft:kelp"];                // 0.3
timing.calibratedSculkSensor.activeTicks;        // 10
mechanicsFor("26.3").timing.hopper;              // another version's tables, when there are several
```

- Functions accept ids without `minecraft:`. The tables use namespaced ids.
- A block id may carry a state (`piston[extended=true]`), or you can give the properties as a second argument. Properties that you do not give keep their default values. Without a state, you get the default state.
- An unknown block, item, game event, property or version throws an error that names the problem.
- The top-level functions answer for the newest version (`MECHANICS_VERSION`, now "26.3"). `mechanicsFor(version)` gives the same functions for another version.

## Tables

### Blocks (`blockFacts`)

There is one record per block. The state facts below hold for the default state. If a fact is different in other states, `byState` lists the properties that decide it and the value for each combination. For example, a piston is `block` when `extended=true`, and only a double slab conducts. The generator finds these properties and checks that they decide the value alone.

| Field | Game code | Meaning |
|---|---|---|
| `pushReaction` | `PistonBaseBlock#isPushable` + `BlockState#getPistonPushReaction` | `normal` moves; `destroy` breaks and drops; `block` stops the piston; `push_only` can be pushed but not pulled; `ignore` |
| `conductor` | `BlockState#isRedstoneConductor` | the block carries power to its neighbours |
| `signalSource` | `BlockState#isSignalSource` | the block emits a signal itself |
| `analogOutput` | `BlockState#hasAnalogOutputSignal` | a comparator can read it |
| `replaceable` | `BlockState#canBeReplaced` | placing a block into it replaces it |
| `blockEntity` | `BlockState#hasBlockEntity` | |
| `fullCube` | `BlockState#isCollisionShapeFullBlock` | the collision box is the whole cube |
| `randomTicks` | `BlockState#isRandomlyTicking` | random ticks change it |
| `destroyTime` | `BlockState#getDestroySpeed` | hardness; -1 means it cannot be broken |
| `explosionResistance`, `friction`, `speedFactor`, `jumpFactor` | `Block#get…` | per block |
| `occludesVibrations` | block tag `minecraft:occludes_vibration_signals` | a vibration cannot pass through it |
| `dampensVibrations` | block tag `minecraft:dampens_vibrations` | wool and carpets |
| `sticky`, `notStickingTo` | `PistonStructureResolver#isSticky`, `#canStickToEachOther` | a moving slime or honey block takes its movable neighbours along; `notStickingTo` lists the blocks it does not hold (slime and honey do not hold each other) |
| `defaultState` | | the default state's property values |

Notes:
- `pushReaction` is what a piston does when it pushes the block. `isPushable` decides whether the block can move at all. Blocks with a block entity, unbreakable blocks and extended pistons cannot. The push reaction then decides how the block moves. 26.3 renamed the game's enum (`PUSH_PULL`, `POPPED`, `IMMOVEABLE`, `PUSH`, `IGNORE_ENTITY`). The table keeps the older names that most players know.
- `conductor`, `fullCube` and `destroyTime` are asked for the block alone, in an empty world (`EmptyBlockGetter`). If a block's answer depends on its neighbours, the table does not show that.

### Game events (`gameEventFacts`, `vibrationFrequency`)

| Field | Game code | Meaning |
|---|---|---|
| `frequency` | `VibrationSystem#getGameEventFrequency` | the comparator output of a sculk sensor that hears the event; 0 = not a vibration |
| `notificationRadius` | `GameEvent#notificationRadius` | blocks |
| `vibration` | game event tag `minecraft:vibrations` | sculk sensors (normal and calibrated) listen for it |
| `ignoredWhenSneaking` | game event tag `minecraft:ignore_vibrations_sneaking` | |

Several events share a frequency. For example, `entity_interact` is 6, the same as `shear`. A calibrated sensor that is set to 6 hears both.

### Items (`itemFacts`)

`maxStackSize` (`Item#getDefaultMaxStackSize`) and `maxDamage` (`ItemStack#getMaxDamage` of the default stack: the number of uses before the item breaks, 0 if it does not wear).

### Furnace fuels (`fuels`)

`fuels` is a read-only array of `{ item, smelts, remainder? }`. Minecraft 26.3 has 347 fuels. The dump checks each default item stack for `DataComponents.COOKING_FUEL`.

`smelts` gives the fuel capacity under continuous load in a regular furnace. The dump divides `AbstractFurnaceBlockEntity#getBurnDuration` by `BURN_TIME_STANDARD` (200 ticks). It checks that `getSpeedMultiplier` returns 1. A dried kelp block burns for 4,001 ticks. That gives 20.005 standard smelts. Idle time wastes fuel.

`remainder` names the item that `AbstractFurnaceBlockEntity#consumeFuel` gets from `Item#getCraftingRemainder`. Only `minecraft:lava_bucket` leaves a `minecraft:bucket` in 26.3.

### Composter probabilities (`compostChances`)

`compostChances[item]` gives the probability that a hopper adds one layer at levels 1 through 6. The first compostable item always adds a layer. The table lists 122 compostable items in 26.3. Other ids return `undefined`.

The dump resolves `DataComponents.COMPOSTABLE` for each default item stack. It uses the block state for each level as in `ComposterBlock#addLayer`. For a weighted list, it divides the weight of the one-layer outcomes by the total weight. The dump checks that level 0 always succeeds and that levels 1 through 6 share one probability.

Both tables also appear on `mechanicsFor("26.3")`.

### Timing (`timing`)

The constants are in game ticks (20 per second). The generated file names the source of each value in a comment. Where the game keeps a value as a literal inside a method, the dump reads it from the class file. For example, the observer's 2-tick pulse is the delay argument of `scheduleTick` in `ObserverBlock#tick`. If a field with the same meaning exists (`COOLDOWN_TICKS`, `TRIGGER_DURATION`, `CRAFTING_TICK_DELAY`, `TICKS_TO_EXTEND`), the dump checks that the two agree.

| Entry | Value (26.3) | Source |
|---|---|---|
| `sculkSensor.activeTicks` / `cooldownTicks` / `listenerRadius` | 30 / 10 / 8 | `SculkSensorBlock#getActiveTicks`, `#deactivate`, `SculkSensorBlockEntity.VibrationUser#getListenerRadius` |
| `calibratedSculkSensor.…` | 10 / 10 / 16 | `CalibratedSculkSensorBlock#getActiveTicks`, same cooldown, its own listener radius |
| `hopper.moveCooldownTicks`, `slots` | 8, 5 | `HopperBlockEntity.MOVE_ITEM_SPEED`, `HOPPER_CONTAINER_SIZE` |
| `dispenser.triggerDelayTicks` | 4 | `DispenserBlock#neighborChanged` (droppers too) |
| `observer.delayTicks`, `pulseTicks` | 2, 2 | `ObserverBlock#startSignal`, `#tick` |
| `piston.extendTicks` | 2 | `PistonMovingBlockEntity#tick` (progress + 0.5 per tick) |
| `piston.pushLimit` | 12 | `PistonStructureResolver.MAX_PUSH_DEPTH`: blocks a piston moves at most (a count, not ticks) |
| `comparator.delayTicks` | 2 | `ComparatorBlock#getDelay` |
| `repeater.delayTicksBySetting` | 2, 4, 6, 8 | `RepeaterBlock#getDelay` |
| `redstoneTorch.…` | 2; burnout after 8 toggles in 60, relights after 160 | `RedstoneTorchBlock` constants |
| `crafter.triggerDelayTicks`, `craftingTicks` | 4, 6 | `CrafterBlock#neighborChanged`, `MAX_CRAFTING_TICKS` |
| `water.flowTicks`, `lava.flowTicks`, `lava.flowTicksNether` | 5, 30, 10 | `Fluid#getTickDelay` in the overworld and the nether |
| `buttons.pressedTicks`, `pressurePlates.pressedTicks` | per block id | `ButtonBlock.ticksToStayPressed`, `BasePressurePlateBlock#getPressedTime` |

## Regenerate

```
JAVA_HOME="C:/Program Files/Java/jdk-25.0.2" pnpm mechanics:dump
```

Requirements:
- The test server is set up (`pnpm run server setup`; `REDSTACK_SERVER_DIR`, default `../redstack-server`) and has been started once, so that the Fabric launcher has put Fabric Loader into `libraries/`.
- `JAVA_HOME` points to a JDK 25. The script needs `javac` and `jar`; the server's JRE does not have them.

The script does the following:
1. It compiles `mods/mechanics-dump` with `javac` against the test server's game jar and libraries.
2. It starts a separate Fabric server in `out/mechanics-dump/run`. That server has its own folder, a free port, a void world, RCON off and only this mod. The mod waits until the worlds and data packs are loaded, asks the game, writes `out/mechanics-dump/mechanics-<version>.json` and stops the server. This takes about 10 seconds.
3. It writes `packages/mechanics/src/data/v<version>.ts` and `data/index.ts`.

The script only reads from the test server's folder. A running test server is not affected. `--version <v>` picks a game version from `versions/` (default: the newest). `--keep-json` keeps the raw dump. If the dump fails, the script prints the error and the path of `out/mechanics-dump/server.log`.

### A new game version

Each version has its own data module, so a new version is added beside the old ones:
1. Put the new server into the test server folder, as `pnpm run server setup` does.
2. Change `minecraft` in `mods/mechanics-dump/src/main/resources/fabric.mod.json` if necessary.
3. Run `pnpm mechanics:dump --version <v>`. If the game code changed, `javac` or the dump stops with an error that names the class or method. Fix `MechanicsDump.java` and run the script again.
4. Review the diff against the previous version's module, then run `pnpm test`. The tests check the measured facts against the newest version.

## Why a mod built with javac, not Gradle

The game is not obfuscated, so a Fabric mod needs no remapping. Fabric Loom and Fabric API are not needed: the mod uses one Mixin into `DedicatedServer#initServer`, and Fabric Loader and Mixin are already in the test server's `libraries/`. The build therefore adds no dependencies and downloads nothing. It compiles against the jars that the test server already runs (see [SECURITY.md](SECURITY.md)).
