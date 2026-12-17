# Harvest sources for farm discovery

`farmSources(game)` gives 41 harvest variants for 28 output items in vanilla Java 26.3.
Each row models one unit at harvest. It gives the long-run mean before collection losses.
A source is a candidate for a design. A built farm needs its own flow model and in-game test.

```ts
import { farmSources, findGameJar, loadGameData } from "@redstack/recipes";

const game = loadGameData(findGameJar(process.env, process.cwd()));
const sources = farmSources(game);
const carrots = sources.filter(s => s.outputsPerHour["minecraft:carrot"]);
for (const s of carrots) {
  console.log(s.id, s.unit, s.inputsPerHour, s.outputsPerHour, s.basis);
  console.log(s.evidence, s.requirements);
}
```

`source:carrots` and `source:carrots/bonemeal` are alternatives for the same crop.
Do not add their rates. Price **all** the inputs and outputs on the same row.
Each map uses `minecraft:` item IDs and positive items per hour.
The model subtracts one replacement per harvest where needed.
Only a deficit appears as an input. A new farm also needs its initial planting stock.

## Rate and unit

- **`game-mechanic`**: one block gets `20 × 3600 × 3 / 4096 = 52.734375` random ticks per hour on average.
  The model divides that mean by the expected random ticks per harvest.
  It assumes continuous random ticks at Java defaults and instant harvest and reset.
  A short run can give zero drops. Server settings and collection losses need separate checks.
- **`estimate`**: each `/bonemeal` row assumes one accepted application per second per unit.
  The model divides 3,600 by the mean meals per harvest. It ignores natural growth.
  Harvest and reset must fit between feeds.
  At half the feed rate, halve both maps.
- **`measured`**: reserved for experiments. This catalogue has no measured delivery rates.

The `unit` and `requirements` fields describe space and labor. Natural growth alone does not automate replanting or picking.
The unit excludes shared water and light sources. It also excludes collection, storage and access.
The entries below use the methods in `net.minecraft.world.level.block` in the 26.3 server jar.

| Unit | Natural growth | Bone meal and harvest |
|---|---|---|
| One wheat, carrot or potato crop | `CropBlock`: 7 advances at 1/3 | +2 to +5 ages per meal. Reserve one seed or root. |
| One beetroot crop | `BeetrootBlock`: 3 advances at 2/9 | +1 with probability 3/4. Reserve one seed. |
| One torchflower or pitcher crop | `TorchflowerCropBlock`: 2 advances at 2/9. `PitcherCropBlock`: 4 at 1/3. | One meal per age. Supply a seed or pod each cycle. Count only the lower pitcher half. |
| One cocoa pod or nether wart | `CocoaBlock`: 2 advances at 1/5. `NetherWartBlock`: 3 at 1/10. | Two meals for cocoa. No meal for wart. Reserve one bean or wart. |
| One mature pumpkin or melon stem | `StemBlock`: 1/4 with four open mud sites and wet corners | Break only the fruit. The stem returns to age 7. |
| One cane or cactus base | `SugarCaneBlock` and `CactusBlock`: 16 ticks | A fence beside the growth cell prevents flowers. An open cactus needs prompt flower removal for the 10% bonus per cycle. |
| One bamboo stalk or kelp base | `BambooStalkBlock`: 1/3. `KelpBlock`: 14%. | One meal gives 1–2 bamboo or one kelp. Cut each new tip. |
| One twisting or weeping vine | `GrowingPlantHeadBlock`: 10% | Two free cells cap growth at one tip plus 0.826 bodies on average. Each drops a vine with probability 0.33. |
| One sweet berry bush | `SweetBerryBushBlock`: 1/5 per age | One meal per age. Pick at age 2 or 3. Both return to age 1. |
| One cave vine | 10% growth × 11% berry chance on the new tip | Cut all natural tips. For the fed option, pick berries and keep the vine. |
| One sea pickle colony | No natural rate | `SeaPickleBlock`: one meal fills the center on live coral. Reserve one of four. Exclude spread. |
| One mangrove leaf | One meal starts a hanging propagule. Four random ticks mature it. | Five meals cover both creation and growth. |
| One face of budding amethyst | `BuddingAmethystBlock`: 4 stages at 1/5 × 1/6 | At most six faces per block. Break only full clusters. |
| One hanging dripstone or sulfur tip | `SpeleothemBlock`: 0.011377778 × 1/2 | Count only downward growth. Keep the original tip. |
| One mud drying cell | `PointedDripstoneBlock.maybeTransferFluid`: 0.17578125 | Supply one mud per cycle. Break clay without Silk Touch. |

`CropBlock.getGrowthSpeed` gives `1 + 3 + 8 × 3/4 = 10` on hydrated 3×3 farmland without crowding.
Each growth check succeeds with probability `1 / (floor(25/10) + 1)`.
The field rows assume light level 9 or higher. Beetroots and torchflowers skip one check in three.
For seven ages, the mean meal count is `2 + 6/16 + 1/64`.
Six of sixteen pairs need a third feed. Only three consecutive +2 rolls need a fourth.

The [Fabric soil probe](experiments/pumpkin-harvest.md) ruled out the full farmland bonus for repeated observer harvests.
The stem and four wet corners give `1 + 3 + 4 × 3/4 = 7`. The four mud sites give no bonus.
That gives `1 / (floor(25/7) + 1) = 1/4`, or 13.184 fruit per stem per hour.

## Loot and limits

`loadGameData` reads `data/minecraft/loot_table/{blocks,harvest}/*.json` into `game.lootTables`.
`farmSources` evaluates only tables with a growth rule. It checks random ticks and item IDs against [mechanics](MECHANICS.md).
The `evidence` field names the rule and tables. Berry picking uses interaction loot instead of block destruction.

Growth sources assume an empty tool and no explosion. The evaluator selects alternatives by state or tool.
It sums single-roll pools and averages uniform counts and chance drops.
At Fortune zero, `binomial_with_bonus_count` still adds `extra × probability`.
For example, ripe wheat gives one wheat and `1 + 3 × 0.5714286` seeds on average.
After replanting, only `3 × 0.5714286` seeds remain. Potatoes also give a separate 2% poisonous potato drop.

A missing table omits its source. An unsupported active table raises an error with the table ID.
The model rejects weighted pools and count caps that change the distribution.
An item in a loot table alone gives no evidence of renewal or speed.
The growth catalogue excludes mobs, trees, moss spread and enchanted tools.
It has no bone-meal rows for cane, cactus, wart or already mature fruit stems.
Tall flower duplication already appears in `game.conversions`.

## Player production

`game.conversions` also includes 18 placed ores and the box washer.
`miningConversions(tables, level)` supports Fortune 0 through III. The catalogue uses III.
Each ore costs one input block. The pick needs no Silk Touch.
Fortune III multiplies most ore counts by 1, 1, 2, 3 or 4 with equal probability.
Redstone uses an additive bonus of 0 through 3 instead.

`conversion.player` gives actions and cycle time. Mining also specifies the pick, enchantments, XP range and expected wear before Mending.
Only the [two tested ore cycles](experiments/fortune-station.md) and [washing](experiments/box-washer.md#full-shifts) use measured timing.
Other ore cycles use estimates. Metal ores give no XP. Prices exclude tools and external repairs.

```sh
pnpm redstack discover player:mining/deepslate_redstone_ore --market out/donut-market-2026-12-15.csv --hours 2
pnpm redstack find --stations player=60,crafting=2 --market out/donut-market-2026-12-15.csv
```

`discover` counts one operator even with many crop units. `--automatic` excludes these jobs.
`--stations player=30` gives timed conversions 30 minutes per hour. A farm with an operator endpoint occupies the whole shift.
Nearby automatic farms can use the same site.

`find` also compares single-player batches independently of the installed workshop.
Use `--capture` and `--previous` for finite sales and input flow at the highest bid.
The `player` rows in JSON show stocked production and purchases at the observed flow limit.
Each row uses the same orders. Do not add rows together.
Packing values use whole packs from the expected drops. They exclude packing time and leftover pieces.
The shop takes surplus at `/worth` when a shop price exists.

## Check the data

Set `REDSTACK_GAME_JAR` to the inner `server-26.3.jar` or use the local test server directory.
Run these commands from the repository root:

```sh
pnpm exec tsc -b packages/recipes
node --test packages/recipes/dist/sources.test.js
```

The tests use small fixtures. If the jar is present, one test checks the full catalogue.
No server starts. To inspect a rule directly, use a JDK 25 `javap`:

```sh
javap -p -c -classpath path/to/server-26.3.jar net.minecraft.world.level.block.CropBlock
```
