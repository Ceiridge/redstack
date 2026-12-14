# Entity loot in vanilla 26.3

`entityLoot(files)` returns the **mean number of items per qualifying kill**. The source is the vanilla server JAR. Each row in `drops` gives the entity `id`, item counts in `outputs` and kill `requirements`.

The default mode assumes environmental damage without an attacker or player credit. `entityLoot(files, "player")` assumes a direct player kill. Both modes assume adult mobs where applicable. Neither mode uses fire or enchantments such as Looting.

| Entity | Mean drops per environmental kill |
|---|---|
| Creeper | 1 gunpowder |
| Iron golem | 4 iron ingots and 1 poppy |
| Slime of size 1 | 1 slime ball |
| Magma cube of size 2 or larger | 1/4 magma cream |
| Guardian | 1 prismarine shard plus 2/5 raw cod and 2/5 prismarine crystals |
| Witch | 6 redstone dust plus other items |
| Shulker | 1/2 shulker shell |

For an hourly estimate, multiply each mean by measured kills per hour that meet the row's requirements. Count each qualifying slime after a split. The model supplies no spawn rate or split multiplier. The means describe drops before collection losses. They exclude equipment drops and other rewards outside the loot tables.

## How the model counts drops

Each loot table has pools of possible items. A roll picks one entry by weight. The model multiplies the pool probability by the mean roll count and each entry's share of the weight. Empty entries keep their weight. The model then multiplies by the mean item count and adds the results across pools.

Uniform integer ranges include both endpoints. Each nonpositive count gives zero items. For example, magma cream counts range from −2 to 1. Only one of the four draws gives an item.

The model reads `condition` and `modifier` from the 26.3 format. It uses `unenchanted_chance` for Looting checks. The usual conditional smelt leaves meat and fish raw under these kill conditions.

## Coverage and omissions

The 26.3 JAR has 93 top-level entity tables. The model returns 56 entities with positive outputs for environmental kills and 62 for player kills. For example, only player kills give blaze rods at a mean of 1/2. An absent row means the model found no supported positive output in that mode.

`skipped` counts the first reason for each rejected file or pool. Empty tables and known false conditions need no entry. The 16 `sheep/<color>` files count as `subtable`. They describe wool colors rather than separate mobs.

An unknown condition or entry can change the odds of every item in its pool. The model skips that whole pool and keeps other pools. It also skips random entry conditions and unsupported modifiers. For example, a bogged still yields bones and arrows in the model. The model omits tipped arrows with potion data instead of pricing them as plain arrows.

## Check the data

The test reads `../redstack-server/server/versions/26.3/server-26.3.jar` with `zipTexts`. It selects `data/minecraft/loot_table/entities/` and checks `version.json`. To use another path, set `REDSTACK_GAME_JAR` to the inner 26.3 server JAR. Without a local JAR the test runner skips the JAR check.

```sh
pnpm exec tsc -b packages/recipes
node --test packages/recipes/dist/entity-loot.test.js
```
