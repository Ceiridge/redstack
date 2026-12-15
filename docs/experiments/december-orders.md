# December 15 order checks

## Can an empty dyed box fill a plain box order?

Minecraft 26.3 registers `Items.DYED_SHULKER_BOX` in `CauldronInteractions`.
The `shulker_boxes` item tag gives 16 dyed variants plus the plain box.
The recipe model excludes the plain box from the inputs.

The single-click tests are in commit `a95a539`. For the complete cycle, run `pnpm redstack test box-washer -b fabric`.

The Fabric player used one empty green box in survival mode.
Each trial allowed one click. The test counted both item IDs in the player's inventory.

| Water level | Green boxes left | Plain boxes in hand | Ground items |
|---:|---:|---:|---:|
| 3 | 0 | 1 | 0 |
| 1 | 0 | 1 | 0 |
| 0 | 0 | 0 | 0 |

Water removes the color. An empty cauldron gives no plain box.
Refill the cauldron after three uses. A second click can place the box.
The trial checks the interaction only. Donut order acceptance still needs a delivery test.

## Does the trade survive a price check?

```sh
pnpm redstack find --market out/donut-market-2026-12-15.csv --previous path/to/2026-12-11.jsonl --capture path/to/2026-12-15.jsonl --hours 5 --json
```

The two scans cover 78.68 hours. The last scan showed 250000 empty boxes open at 14800.
Market-wide supply at all prices suggested 2169 dyed boxes in five hours.
At the highest open bids the model found only 75 whole boxes.
Pink and red supplied 63 of them. Green supplied none.
At 100% market share the lot costs 323545 after tax.
The next price of 14000 still covers this cost.

The same check changed the case for crafting new boxes.
The market took about 2105 shells/h across all prices.
At 5000 or more it took only 11 shells in both scans' time interval.
The [folded line](folded-crafter.md) needs two per box.
At that flow the model cannot buy even one whole shell in five hours.

## Alternative five-hour lots

Each row uses the same capital and market independently. The estimate assumes primed machines.
The last column removes the entire top price after the inputs are bought.
It keeps all other bids and the original shop prices.

| Output | Sold | Input cost | Profit | Profit without top price |
|---|---:|---:|---:|---:|
| Crimson signs | 2316 | 1080116 | 10489996 | -961145 |
| Plain leather boots | 328 | 1271341 | 6961459 | -910541 |
| Golden apples from gold blocks | 807 | 15862688 | 2344812 | 2294012 |
| Washed empty boxes | 75 | 323545 | 786455 | 726455 |

Two orders took 2314 signs at 5000. The next price was 56.
The lot uses 1158 crimson stems and 772 sticks. It includes two extra signs at 56.
The estimate charges the seller floor of 914.29 per stem.
The plank and sign machines occupy 594 and 324 m³ respectively.
They need 4246 seconds in sequence before refills and transfers.
Their separate Fabric replays delivered 8003 planks/h and 3851 signs/h.
The plank clock drives dust directly. The checker flags its output port as unconnected.

The boot order showed 168 of 496 delivered at 25100.
The scanner excluded enchanted boots. The lot uses 1312 leather.
The 26-block machine took 100 m³ and delivered 2250 pairs/h on Fabric.
The checker flagged the lever beside the hopper. Idle and resume tests passed.
The double chest needs collection every 86 seconds.

```sh
pnpm redstack release craft:crimson_planks@crimson_stem --settle --data-version 4790 --server-dir ../redstack-server -o out/preview/planks
pnpm redstack release craft:leather_boots --settle --data-version 4790 --server-dir ../redstack-server -o out/preview/boots
```

The order screen rounds quantities. Orders can disappear between crafting and delivery.
Check the remaining quantity before each small lot.
