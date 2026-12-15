# Villager trades in a workshop

One librarian can trade paper **96 times per hour** at two restocks per day and 20 game ticks per second.
That limit describes stock. The librarian can charge more than 24 paper after the first restock.
At eight trades per restock, the same offer supports 48 trades per hour without increasing demand.

## Select unlocked offers

Run `pnpm redstack optimize examples/trading.json` for a complete example.
The fictional shop pays 30 per emerald. The librarian takes 1,152 paper for 48 emeralds per hour.
The [packed shuttle](experiments/sugar-cane-shuttle.md#five-hours-with-a-sealed-loader) averages 6,566.4 paper/h over five-hour visits.
The farm sells the remaining 5,414.4 paper at one each. The model gives 6,854.4 per hour.

Use the [workshop](WORKSHOP.md) API with the 26.3 game JAR.
Count only villagers who have the offer and can reach their workstation.
Use one entry per trade ID. All villagers in a group must share the same price and restock assumptions.

```ts
import { findGameJar, loadGameData, tradeOffers } from "@redstack/recipes";
import { processingSteps, workshopSeconds, type Quote } from "@redstack/economy";

const game = loadGameData(findGameJar(process.env, process.cwd()));
const trades = tradeOffers(game.conversions, [{
  id: "trade:librarian/1/paper_emerald",
  count: 1,
  restocksPerDay: 2,
  usesPerRestock: 8,
  price: { basis: "estimate", demand: 0, reputation: 0 },
}]);

const workshop = { stations: {}, handSeconds: { trading: 2 }, playerMinutes: 1 };
const processingSeconds = workshopSeconds(workshop);
const market = { channel: "example", source: "fictional", asOf: new Date(0) };
const quotes = new Map<string, Quote>([
  ["minecraft:paper", { ...market, item: "minecraft:paper", buyPrice: 1 }],
  ["minecraft:emerald", { ...market, item: "minecraft:emerald", sellPrice: 30 }],
]);
const steps = processingSteps([], trades, [], quotes, workshop);
```

Pass `steps` as processes to the optimizer. Give the staffed site its `processingSeconds`.
At two seconds per trade, one player minute buys 30 trades per hour.
Two minutes allow 60 trades but the stock policy limits the player to 48.
Other hand jobs share those minutes. All sites share the offer limit.
Include travel and time in the trade screen in your estimate.

`tradeOffers` returns only the selected conversions. To include other recipes, add `game.conversions.filter(c => c.kind !== "trading")`.
The workshop ignores base trades. The API rejects unknown IDs and wandering traders.
The catalog skips random item modifiers and unresolved counts.

| `TradeOffer` field | Meaning |
|---|---|
| `id` | Full `trade:` ID from the game catalog. |
| `count` | Positive whole number of villagers with this offer. |
| `restocksPerDay` | Average successful restocks per villager per game day, from 0 to 2. |
| `usesPerRestock` | Optional whole number from 1 to `trade.maxUses`. The default uses all stock. |
| `ticksPerSecond` | Optional server speed above 0 and up to 20. The default is 20. Use the same speed as the workshop. |
| `price` | Observed first payment or an estimate from demand and reputation. |

For an observation, set `price` to `{ basis: "measured", count: n, source: ref }`.
Use the displayed item count for `n`. Cite the player, villager and time in `ref`.
The price already includes discounts. The conversion keeps the source in `note`.

## Reprice after a restock

An estimate needs signed integers for `demand` and `reputation`.
Use the reputation score that this villager gives the player. `heroLevel` defaults to 0. Hero of the Village I uses 1.
Only the first payment changes. The second payment and output stay fixed.

```text
maxRunsPerHour = count × usesPerRestock × restocksPerDay × ticksPerSecond × 3600 / 24000
nextDemand = demand + 2 × actualUses − maxUses
extra = max(0, floor(base × demand × priceMultiplier))
hero = 0 if absent, else max(1, floor(base × (0.30 + 0.0625 × (heroLevel − 1))))
price = clamp(base + extra − floor(reputation × priceMultiplier) − hero, 1, stackLimit)
```

The hourly limit excludes initial stock. It assumes normal days without time skips.
The optimizer holds the quoted price fixed. It does not predict gossip changes or schedule workstation visits.
After a restock, call `tradeDemandAfterRestock(trades[0]!, demand, actualUses)` for one villager.
Pass the result as `price.demand` to `tradeOffers` with the original `game.conversions`.

At neutral reputation without Hero, repeated paper sellouts give these estimates:

| Demand at start | Paper per emerald | Uses before restock | Next demand |
|---:|---:|---:|---:|
| 0 | 24 | 16 | 16 |
| 16 | 43 | 16 | 32 |
| 32 | 62 | 16 | 48 |
| 48 | 64 | 16 | 64 |

For sustained sellouts, use the high-demand price. For a stable base price, limit uses to half the stock.
When the villager restocks other offers, an unused offer loses demand.
Negative demand alone gives no discount. Missed restocks can also reduce demand during the daily reset.

## Evidence from the 26.3 server JAR

Source: `versions/26.3/server-26.3.jar`, SHA-256 `a362163eec5d1612d520772bc16e5b39c09e3b234fdc045f56bf544284ee8ae6`.
The figures above come from game data and bytecode. The example player time is an estimate.

| JAR entry or method | Evidence |
|---|---|
| `data/minecraft/villager_trade/librarian/1/paper_emerald.json` | 24 paper for one emerald. `max_uses` is 16. `reputation_discount` is 0.05. |
| `data/minecraft/trade_set/librarian/level_1.json` and `data/minecraft/tags/villager_trade/librarian/level_1.json` | The librarian gets two of three offers. Paper is one choice. |
| `VillagerTrade.CODEC` and `getOffer` | Missing stock defaults to 4. Missing multiplier defaults to 0. The multiplier applies to demand and reputation. |
| `TradeCost.toItemCost` | The base cost cannot exceed one stack. The librarian takes one writable book despite the file listing two. |
| `MerchantOffer.getModifiedCostCount`, `getCostB`, `isOutOfStock`, `updateDemand` | First payment only. Stock ends at `maxUses`. Demand changes by uses minus unused stock. |
| `Villager.updateSpecialPrices` | Reputation uses the offer multiplier. Hero uses the base cost and effect amplifier. |
| `Villager.allowedToRestock`, `shouldRestock`, `restock`, `catchUpDemand` | Two restocks per counter cycle. The second needs more than 2,400 ticks. Demand updates before uses reset. |
| `WorkAtPoi.start` and `data/minecraft/timeline/villager_schedule.json` | Adults start work at tick 2,000 and meet at 9,000. Workstation access matters. |
| `SharedConstants` | 24,000 ticks per game day and 20 ticks per second. |

Run these checks from the repository root in PowerShell:

```powershell
$env:REDSTACK_GAME_JAR = "../redstack-server/server/versions/26.3/server-26.3.jar"
Get-FileHash $env:REDSTACK_GAME_JAR
javap -classpath $env:REDSTACK_GAME_JAR -c -p net.minecraft.world.item.trading.VillagerTrade net.minecraft.world.item.trading.TradeCost net.minecraft.world.item.trading.MerchantOffer
javap -classpath $env:REDSTACK_GAME_JAR -c -p net.minecraft.world.entity.npc.villager.Villager net.minecraft.world.entity.ai.behavior.WorkAtPoi
javap -classpath $env:REDSTACK_GAME_JAR -constants net.minecraft.SharedConstants
pnpm exec tsc -b packages/recipes
node --test packages/recipes/dist/trades.test.js
```

The [tests](../packages/recipes/src/trades.test.ts) check the parser, prices and player budget.
With `REDSTACK_GAME_JAR` set, they also check the catalog against the JAR.
