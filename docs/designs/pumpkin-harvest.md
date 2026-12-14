# Four-way pumpkin harvest

## Survey

The original target was **17.578125 pumpkins per mature stem per hour**.
The first discovery study assumed nine wet farmland blocks and instant harvest.
At 20 TPS and random tick speed 3 a stem gets `72000 × 3 / 4096` random ticks per hour.
One in three trials produces a pumpkin on that soil. All four directions must work.

| Axis | Designs and evidence |
|---|---|
| Harvest | The [Minecraft Wiki](https://minecraft.wiki/w/Tutorial:Pumpkin_and_melon_farming) describes pushing up from below or into the fruit. The [26.3 piston probe](../experiments/pumpkin-farm.md) broke one pumpkin from above. |
| Collection | In the same probes a cart collected through dirt within 50 ticks. A stationary hopper collected through 14/16-height mud. Each probe used one pumpkin. |
| Trigger | The wiki describes detecting a conducting fruit or watching growth. Its vertical observer design 8 fires eight pistons per event. [Ilmango](https://www.youtube.com/watch?v=z3Y_cljLdj8) shows an observer directly above the stem. |
| Layout | [Ilmango's stackable build](https://abfielder.com/Products/ProductDetails.php?id=5758) uses hoppers in 19 × 5 × 19 blocks. Our [layout estimates](../experiments/pumpkin-farm.md) give 5.3 fruit/h per stem in rows and 13.2 in a four-way grid. |
| Processing | Keep one raw pumpkin per harvest. Crafting gives four seeds. The [dispenser test](../experiments/pumpkin-farm.md) ruled out automatic carving with shears. |

The grid is the practical benchmark. The discovery rate is the hypothesis to test.
The [Java 26.3 notes](../experiments/pumpkin-farm.md) flag a conflict: a pumpkin turns the farmland below it into dirt.
That removes both the growth bonus and the pickup path for a stationary hopper.
Check the first harvest on tilled soil separately from repeated harvests on mud.

## One cell

The [farm](../../examples/src/pumpkin-harvest.ts) uses the same cell for both sizes.
Each stem owns four sites. It never has to compete with another stem for a site.

```text
      Soil            Crop level        Roof
       FMF               ...            GvG
       MFM               .S.            vOv
       FMF               ...            GvG
       #W#
        #

F wet farmland   M mud   W water   # wall   S mature stem
. air   G glowstone   v downward piston   O downward observer
```

One water pocket reaches all five farmland blocks. The farthest corner is three blocks away on the north axis.
Light travels three steps from glowstone to stem through air. That gives block light 12 while the sites are empty.
Glass encloses the crop level. Nine hoppers cover possible landing spots under the soil.
The two outer rows point into the middle row. That row runs east to a single chest.

When a fruit grows, the stem changes to an attached stem.
The observer sends a two-game-tick pulse to a dust cross on its back.
The cross powers the space above each piston. Java pistons respond to this indirect power.
Only the four pistons at that stem fire. When the fruit breaks, the stem returns to age 7.
There is no clock or moving cart.

The four mud blocks give no growth bonus.
The wet center and four wet corners give `f = 1 + 3 + 4 × 0.75 = 7`.
The success chance is `1 / (floor(25 / 7) + 1) = 1/4`.
The estimate is **13.18359375 pumpkins/h per stem** at speed 3 before downtime or missed drops.
That is 75% of the original target even with perfect collection.
[`discover source:pumpkin`](../../packages/recipes/src/sources.ts) now uses the mud layout.

## Operate

1. Fill each water pocket. Till the center and the four corners.
2. Plant only the center. Leave air above the mud and the corner farmland.
3. Keep the dust on each observer in a cross shape. A dot cannot drive the four pistons.
4. Switch the lever **off to run**. Keep the row within random tick range.
5. Switch the lever **on to pause**. The repeaters hold the four pistons down at each stem.
6. Empty the east chest before it fills. One chest holds 1,728 pumpkins.

The saved lever starts powered. The schematic includes extended heads above the mud.
In survival, let the pistons extend into these spaces. Each repeater isolates its stem from the common pause line.
The line needs 13 dust positions for four stems. A fifth needs 17 and exceeds signal range.

## Static comparison

`redstack compare` used the bulk price of 72 per pumpkin from the local 2026-12-11 Donut sheet.
The sheet lacks some build prices. A second comparison set `buy` and `sell` to 1 except for free piston heads.
The block count includes the extended heads. The material count excludes heads and water.

| Stems | Blocks | X × Y × Z | Floor area | Build units | Units/stem | Units per pumpkin/h | Model pumpkins/h | Bulk value/h | Chest full after |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 58 | 5 × 6 × 6 | 30 | 53 | 53 | 4.02 | 13.18 | 949 | 131.1 h |
| 4 | 235 | 17 × 6 × 6 | 102 | 215 | 53.75 | 4.08 | 52.73 | 3,797 | 32.8 h |

```sh
pnpm build
node apps/cli/dist/main.js compare "examples/dist/pumpkin-harvest.js#small" examples/dist/pumpkin-harvest.js --json
```

The larger row saves 18 floor cells over four separate builds.
The shared pause line and the three extra belt hoppers offset the material savings.
See the [Fabric tests](../experiments/pumpkin-harvest.md) for chest deliveries and server timings.
