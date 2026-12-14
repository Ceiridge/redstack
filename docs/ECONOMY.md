# Economy: what is an item worth?

`redstack market` rates items through the conversions below. It answers two questions:

- What does an item cost at the cheapest? Buy it, or make it from cheaper items.
- What does it bring at the most? Sell it, or turn it into something worth more first.

`economy` and `compare` use direct sales. `profit` and `optimize` can add processing steps.
See [workshop planning](WORKSHOP.md) for the limits on hourly profit.

## Data

| Part | Source | Package |
|---|---|---|
| Recipes and item tags | The server JAR supplies 2,038 recipe variants. These include brewing and tipped arrows by potion effect. Three bottles use one reagent and 1/20 blaze powder. | `@redstack/recipes` |
| Villager trades | The game JAR gives 350 base trades. `market --trading` uses base prices without limits. For hourly plans use [offers with stock and player time](TRADING.md). | `@redstack/recipes` (`trades.ts`) |
| Game rules | The [mechanics dump](MECHANICS.md) supplies 347 fuels and 122 compost probabilities. The piglin loot table gives 469 total weight. Random enchantments retain their weight but earn nothing. | `@redstack/mechanics`, `@redstack/recipes` |
| Manual rules | Crafting returns, tall flowers, pumpkin carving with tool wear, water buckets and bottles, stripping, concrete and copper oxidation | `@redstack/recipes` |
| Prices | A sheet, filled by hand or from captured screens | `@redstack/market-donut` |

Left out:
- Special recipes such as dyeing, banner and book copies, repair and armor trims. `market coverage` lists all skipped categories.
- Enchanting (random results).
- The trader's actual schedule and 41 offers with random item data or maps.

[Discovery](DISCOVERY.md) compares harvest models and loot tables. A built farm needs its own delivery test.

## DonutSMP

| Channel | How it sells | In the model |
|---|---|---|
| Server shop (`/sell`, sell axe) | A fixed worth per item, any amount. `/sell` first fills buy orders above the worth. | Unlimited sell tier `shop` |
| Orders (`/orders`) | Other players' buy orders, limited by their size. Buying: an own order at the top order's price. | Limited sell tier `orders`, only if above the worth. **Buy price** = 1.02 × max(top order, worth). |
| Auction house (`/ah`) | Single listings; someone has to buy. For selling a few items, not for buying in bulk. | Limited sell tier `auction` (0.98 × `ah_price`, per item) |

- **Order depth:** `order_price` is the price at which the orders take at least 1,000 items, not the single highest order. Orders that take fewer than 1,000 items above the worth neither sell nor set a buy price. A single order for one stone pressure plate at 2,000 had made stone cost 2,000 and put a farm’s build cost at 13.8 M instead of 1.7 M.
- **Order flow:** How many items sellers deliver into an item's orders per hour. `redstack market import` measures it when two captures of the item's orders lie at least 2 hours apart, and writes the lower bound into `order_per_day`. The note shows both bounds, for example "flow 65k–152k/h over 94 h":
  - Lower bound: what orders seen in both captures took in between, plus all that new orders took.
  - Upper bound: also what vanished orders still took. A filled order and a cancelled one look the same.
  - New and vanished orders count only when both captures were a search for the item. In the general list, a missing order may be on a page that was not opened.
  - With a measured flow, `order_price` is where the orders take a quarter hour of that flow. Small orders ahead of an own order fill within minutes, so a buyer of volume pays the price of the large orders behind them (sugar cane on 2026-12-11: 378, not the 409 of 700 items).
  - `market crafts` and `market chains` apply the hourly seller floor to input costs. The market volume gives an upper bound.
    Use [`find`](SITE-SEARCH.md) to check machines and working capital. Use `find --capture` for small orders.
- **Seller floor:** An order only fills if it pays at least what a seller gets elsewhere. Elsewhere means selling the item directly (orders included) or after crafts with one input each: a block back into its pieces, ingots into nuggets. A raw copper block therefore costs at least 9 × the raw copper price, even when its top order is lower. Without this rule, buying blocks and taking them apart looked like a bargain: copper nuggets at 26 instead of 112. Smelting does not count: on DonutSMP holders sell raw kelp into orders at 47 although smoked it brings 80, and kelp orders fill at once (owner, 2026-12-12). A furnace takes fuel, time and a build; a craft takes a click.
- **Observed fills:** The floor is a model of what should fill. Where the operator has seen own orders fill below it, that wins: write `yes` into the sheet's `order_fills` column, and the item costs 1.02 × `order_price`, not raised by the floor. Coal blocks on 2026-12-12: orders at 925 fill (user), although 9 coal bring 9 × 120 = 1,080 in orders; with `order_fills` a coal block costs 943.50, without it 1,080 (the floor). An import that captures another `order_price` clears the mark, because the fill was seen at the old price.
- **Buy price:** A buy order below the worth never fills, because `/sell` pays the worth. Without a captured order there is no buy price. Whether anyone sells the item in bulk is not known, and the worth list alone made items look cheap that nobody sells (waxed copper blocks for 15).

- **Tax:** 2 %, burnt, and only the maker pays it (user, 2026-12-11). Whoever places a buy order pays the price plus 2 %. Whoever lists on the AH receives the price less 2 %. Whoever delivers to an order, sells to the shop or buys a listing pays or receives the price shown. So a farm that delivers to orders pays no tax, and buying inputs by an own order costs 1.02 × the order price.
- **Slots:** 18 order slots and 18 auction slots per player limit how much goes through `/orders` and `/ah`. The server shop has no limit, so a farm's bulk sells there.
- **Price data:** There is no public list of worths and no API any more. The tracker sites show only `/orders` and `/ah` prices. The server shows worths (`/worth`), orders and auction listings as container screens. The client mod [`mods/market-capture`](../mods/market-capture/README.md) writes those pages down, and `redstack market import` reads them into the sheet.

## Captured screens (DonutSMP, 2026-12-07)

The server runs 26.3. A 26.1.2 client gets stand-in items for newer blocks, named for example `26.3 Poplar Log`. The importer takes the item from that name.
Order screens can omit the version and use plurals. The reader recognizes replacement
families such as Cinnabar and Poplar on these screens. Otherwise a Cinnabar order
would pay for ordinary granite in the model.

| Screen title | Tooltip line | Read as |
|---|---|---|
| `Item Prices (Page n)` (`/worth`) | `$ 6.4B` | Worth of one item |
| `Orders (Page n)` | `$ 62.61 each`, `895k/2.4m Delivered` | Price per item, still open = 2.4m − 895k |
| `Auction (Page n)` | `$ 80.5K` | Price of the whole listing. 64 obsidian for 80.5K is 1,258 each. The AH sorts by this total. |

- **Enchanted books:** They are their own items, for example `enchanted_book{sharpness_5}`.
- **Left out:** Other enchanted gear and shulker boxes with mixed contents. They are not a plain item's price.
- **`order_open`:** The amount the orders above the worth still take. It is a lower bound when not every order page was opened.

### Two full order scans

Use `market snapshots` only when both files cover the market in the same sort
order. The last scan in each file must start on page 1. The reader rejects gaps
and keeps the last copy of a repeated page. It cannot verify the last page.
It preserves shop and auction prices from `--market` and rebuilds order columns
from the two scans. Use a separate output file. Use `market import` for searches.

The hourly estimate includes deliveries on matched orders and qualifying new
orders. It excludes vanished orders, which buyers could have cancelled. The
counts cover **all** prices above worth. They do not prove that the reported
depth price will last, or that a single buyer can acquire that volume.

## Commands

```
redstack market sheet                 # out/donut-market.csv: farm products first, then what they make in one step; keeps values
redstack market values [--top]        # farm products: sell directly or process first, and how
redstack market crafts [--top]        # buy every input, convert once, sell: best margins
redstack market chains [--top]        # buy, convert in two or more steps, sell: margin per item, profit per hour
redstack market item <id>             # one item: cost, value, chain to the sale, best uses
redstack market import <capture.jsonl…>  # prices from the capture mod into the sheet
redstack market snapshots older.jsonl newer.jsonl --market out/donut-market.csv -o out/latest.csv
redstack economy <module.js>          # direct sales with measured supply
redstack market coverage --all        # conversion counts, skipped files and static craft line checks
  --trading                           # include villager trades (see above)
  --automatic                         # only conversions without a player (crafter, furnace, composter, dispenser)
  --all                               # every item, not only farm products
  --market file.csv                   # another sheet
```

- **Default (bulk):** An item's value counts only channels that take any amount. That is the server shop, where a farm's output goes.
- **`--top`:** Also counts the best buy order. That is the right price for the first few thousand items.

The sheet columns are `item`, `worth`, `order_price`, `order_open`, `order_per_day`, `ah_price` and `order_fills` (`yes` or empty, see "Observed fills"). Leave unknown cells empty. Amounts can be written as `600`, `1.2K`, `$3M`, `45,000` or `2,5`.

## How the values are computed

Both values are computed by fixed-point iteration over all conversions:

- **Cost:** The cheapest of buying the item and making it from its cheapest inputs. Smelting adds the cheapest fuel per item. A lava bucket gives its bucket back. A conversion makes its first output; the others are remainders (a cake gives back three buckets). A remainder counts at its cost, but never above what it brings: it saves buying one only if one is needed again. On the 2026-12-11 sheet a bucket costs 6,700 (holders fill it for water bucket orders) but brings 150 in bulk; counted at its cost, three buckets made cakes free.
- **Value:** The best of selling the item and putting it into a conversion and selling what comes out.

The other inputs of that conversion count at what they give up: their price, or more if they bring more elsewhere. An input therefore gets only what it adds. Honeycomb on a copper block that is worth as much unwaxed adds nothing. The exception is the value an input has through the same conversion. Paper and a nugget in a name tag would otherwise each charge the other the name tag's margin. For that case, the second-best value from another source is used.

**Loops create no value.** An item's value is never built on itself. Four honey bottles make a honey block and give the four empty bottles back; the block and four empty bottles make four honey bottles again. If each direction took the other's value, the bottle would gain the empty bottles' value every round: with `--top` prices, honey bottles reached 4 × 10²⁴ after 100 rounds. So the value of an output whose own value comes through the item being rated (here: the block's value comes from taking it apart into honey bottles) counts only at its direct sale price. Every value is then a finite chain of conversions that ends in sales, and the iteration settles. Only what leaves the loop counts: a honey bottle brings its own sale (960) or a block sold at 3,000 plus four empty bottles, whichever is more.

Unit tests: `packages/economy/src/valuation.test.ts`, `packages/recipes/src/recipes.test.ts`, `packages/market-donut/src/market-donut.test.ts`.

## Trade chains

`redstack market chains` lists products that sell for more than they cost to make in two or more steps: buy A, craft B, craft C, sell C. The chain is the product's cost route from the valuation above, so nothing is priced twice:

- Every input is bought or made, whichever is cheaper, down to bought items. Buying is an own order at the top order price plus the maker's 2 % tax, raised to what sellers get elsewhere (seller floor). `market crafts` uses the raw order price without that floor.
- Smelting steps pay the cheapest fuel. Remainders count as in the cost above.
- For each step the output lists the inputs (bought at which price, or made in an earlier step), the fuel, what comes back, the cost per item made so far, and the runs per item sold.
- **runs:** conversion runs per item sold, over all steps. It is the work, not its time.
- **items/h:** The lowest limit from supplies, product sales and orders for credited returns. Other traders share the same flow. Without a measured flow the table shows "–".
- Two lists: by margin per item, and by profit per hour where the flows are measured.
- Per product, only the cheapest way to make it is listed. Another chain to the same product has the same sale price and a smaller margin.

With bulk prices (the shop only) no chain pays on the 2026-12-11 sheet: every bought item costs at least its worth. With `--top`, the best margins are thin, high orders (splash potions of the Turtle Master at 95,000 with 4,250 open, granite at 28,000). Their flow is not measured.

## Limits

- **Expected values:** Compost and bartering use expected values from game rules, not measurements.
- **Throughput:** Values are per item. How many items per hour a station makes (a crafter, a furnace, a piglin) is a farm's design question. `ticks` on smelting conversions gives the furnace time.
- **No volume limit in bulk mode:** If an order only takes 10,000 a day, the bulk value ignores it. The `--top` value counts it at any amount.
- **Only vanilla mechanics:** The conversions come from the game data and the mechanics catalogue. DonutSMP's plugin mechanics are not in the model. The largest of them are stacked spawners ("Smart Spawners"): they make mob drops without mobs while a player is near, the stack's rate grows with its size, and players buy spawners on the AH. Fan sites report the top earners' income from tens of thousands of skeleton spawners, for example 11.9 B in 24 h from 50,000. These are not verified. To value them, capture the AH's spawner listings and measure the drops of one owned spawner per hour.
- **Hand crafting time:** `market chains` counts runs per item sold. Use `handSeconds` and `playerMinutes` in a [workshop plan](WORKSHOP.md) to limit player time.
