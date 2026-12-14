# Find a production site or a short trade

`find` ranks operating profit per real hour for one AFK account.
It subtracts purchases and maker tax. It assumes that you already own the machines.
Use `--uptime` for stops and `--stacks` for handling capacity.
The model does not charge a wage or include construction costs.

## Search one site

```sh
pnpm build
pnpm redstack find
pnpm redstack find --units 840 --recovery 0.9 --hours 5
pnpm redstack find sugar-cane-shuttle "kelp-smoker-station#stationCompact80" --modules 2 --stations crafting=0 --assume kelp=47@57600,coal_block=925@720
pnpm redstack find --hours 5 --uptime 0.9 --capital 15000000 --share 0.1 --stacks 250 --stations crafting=7,smoking=80 --assume kelp=47@57600,coal_block=925@720
```

Set `REDSTACK_GAME_JAR` to the Minecraft 26.3 server JAR.
Use `--market` to replace `out/donut-market.csv`.
Use `-o out/site.json` to save a new report.

| Limit | Meaning |
|---|---|
| `--modules` | Total built assemblies. Default: one. The solver can mix or repeat designs. |
| `--stations` | Extra machines outside those assemblies. Default: 64 of each automatic kind. Use `crafting=0` for built modules alone. |
| `--hours` | Real hours covered by purchases and storage. Default: one. |
| `--uptime` | Fraction of that time available for production. Default: 1. |
| `--capital` | Cash for all inputs before any sales. Default: unlimited. |
| `--stacks` | Input and output stacks per hour. A tool uses a whole slot. Internal transfers cost no slots. Default: unlimited. |
| `--share` | Fraction of measured hourly purchases and order sales available to you. Default: 1. |
| `--assume` | Your own bid before tax and supply per real hour. These replace the price and volume for those purchases. |
| `--units` | Optional [harvest study](DISCOVERY.md) for each automatic source. `--recovery` applies to these projections only. |

`combined` shares supplies and sales across all selected machines.
It can use farm products and purchases in the same chain.
`workshopOnly` buys its inputs. `designs` ranks each build with its own processing chain.
These are alternatives. Do not add their profits.

The solver assigns whole machines to fixed recipes. Recipe runs per hour are averages.
The carving and raid examples share one operating position.
`optimal` applies only to the listed processes and limits.
The search uses the [workshop](WORKSHOP.md) limit of 300 expanded recipes.
It recycles supplied equipment only.

The report lists each layout and its output storage time.
If the output fills early, empty it during the run or expand storage.
The packing plan sizes storage for the final balance.
It does not install loaders or test the combined layout.
Check the AFK range and server load before you build several modules.
Use [site planning](WORKSHOP.md) for known positions and load limits.

## Read the market cases

- `baseline` uses shop sales and measured order flows. These flows cover the whole market.
- `scenario` adds only the purchases in `--assume`. The baseline stays visible.
- `bidScenario` tests cheaper bids for items with measured flow.
  The baseline uses the higher [seller floor](ECONOMY.md). Check what your own orders receive.
- `leads` shows direct sales from one assembly with missing purchase rates.
  Each price limit assumes that all other prices stay fixed.

The December 11 capture priced paper at 430.
The [shuttle](experiments/sugar-cane-shuttle.md) delivered 2,646 paper/h on Fabric.
That gives 1,137,780/h at 100% uptime. Its output fills after 1.31 hours.

At 47 per kelp and 925 per coal block the [80-smoker station](designs/kelp-smoker-station.md) adds 1,359,336/h after tax.
It needs 57,600 kelp and 720 coal blocks per hour.
The sheet lacks both supply rates.
Together the machines need about 1,053 stacks of external transfers per hour.
Their combined 2,497,116/h is a projection.

The cheaper bid case gives 5,313,167/h with the shuttle and 64 extra crafters.
It needs about 64,689 sugar cane at 381 and 112,000 pumpkins at 81 each hour.
Those are bids before tax. The case needs about 10,813 stack transfers per hour.
At the seller floor the two purchase trades earn no margin.

## Check small orders

```sh
pnpm redstack find --capture path/to/orders.jsonl --hours 1 --share 0.1 --capital 1000000 --stacks 100
```

Use a fresh [market capture](../mods/market-capture/README.md).
The capture supplies sale prices and open quantities. The sheet supplies input costs and measured flows.
The scanner uses the newest capture day. Check the printed time range.
Identical item, price and order size count once at the smallest open amount.
The scanner fills higher bids first. Only the shop takes excess output.

`snapshot.batches` uses inputs with measured or explicit supply.
`snapshot.leads` needs at least one unmeasured input.
Each result spends the same budget independently. Profit covers one batch.
Check the order again before buying. The scanner cannot reserve it.

The scanner checks automatic crafting recipes with one deterministic output.
It compares bought ingredients with the cheapest route through intermediate crafts.
Each step uses one dedicated lane. Steps run in sequence.
The scanner rounds each craft up and charges unused pieces.
It checks every small batch up to 128 runs.
For larger orders it also checks sizes near price and capacity limits.
`exhaustiveSizes` says whether it checked every size for the selected route.
Timing excludes market waits and startup.

On December 11 one order still took 826 shears at 10,200 each.
One hour of market flow supplied at most 684 whole iron ingots at 1,530 each.
That allowed 342 shears for 2,441,880 profit before service costs.
At 10% of that flow the batch fell to 34 shears and 242,760 profit.
The capture gives no evidence that the order is still open.
