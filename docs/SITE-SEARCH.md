# Find a production site or a short trade

`find` answers two questions for one AFK account:

- `recommended`: What should I build before the opportunity ends?
- `combined`: What earns the most per real hour if I already own the machines?

Both subtract purchases and maker tax. Set `--uptime` for stops.
The model does not charge a wage.

## Choose a new build

```sh
pnpm redstack find --lifetime 2
pnpm redstack find --lifetime 24 --build-speed 1200 --block-cost 0 --space-scale 50000 --stack-scale 1000
pnpm redstack find --visit-minutes 5 --hours 5
pnpm redstack find --ideas --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@120
```

The second command shows the defaults. The opportunity starts when construction starts.
`--lifetime` is its duration in hours. `--build-speed` counts placements per hour.
`--block-cost` charges the same amount per placement. Include time to obtain materials
and commission machines in your speed estimate.

```text
runningHours = max(0, lifetime - blocks / buildSpeed)
windowProfit = runningHours × profitPerHour - blocks × blockCost
effort = volume / spaceScale + stacksPerHour / stackScale + visitsPerHour × visitMinutes / 60
score = windowProfit / (lifetime + runningHours × effort)
```

Read `windowProfit` for money. The score ranks alternatives. A smaller scale
gives space or handling more weight. Neither scale excludes a design.
`--visit-minutes` sets the effort per visit. It defaults to zero.
This weight changes the score only. Use `--uptime` to account for lost production.
The search sizes whole farms and fixed machines. It can choose to build nothing.
It uses linear bounds on the construction penalty and checks the actual score
after each solve. If `recommended.optimal` is false, the search stopped before
it proved the best score for this catalog. It also checks each design's
production chain and individual parts of operating plans as starting points.
This keeps a profitable small line in contention even when the complete site
takes longer than the opportunity to build.

The report adds the bounding volumes of the selected builds. It lists each
size and its basis in `build.parts`. The estimate for a thermal lane uses the
compact 80-smoker station. Other missing machines use 5 × 5 × 5 blocks.
The sum excludes shared routes, extra storage, site clearance and travel.
Check the output service intervals before committing to a long shift.

`--ideas` starts with harvest and raid rules. It skips assembly generation
and uses estimated workshop cycles and sizes. You can also name an existing
supplier. The default collection assumption is 90% for each idea.
`ideas` lists the conditions and planting tiles. `#` marks a root, `.` a
reserved cell. The pattern search checks wraparound neighbors. For example,
it fits 20 cane roots around five water cells in a repeating 5 × 5 tile.
This proves the planting density only. Build and test the winning collector.

On the December 11 sheet, two hours favored one filtered carving station and
a shears crafter: 237 placements, 760 m³, projected profit 1,063,733.
At 24 hours the search added the paper shuttle: 9,793 placements, 56,164 m³,
projected profit 27,368,858. Both assume full market access and timely service.

The CLI test places the station and player at `(0,100,0)`.
It places the shuttle at `(-34,100,14)` and the shears line at `(-10,100,0)`.
All three fit within simulation distance 3 without cell conflicts.
This checks space only. The site still needs a shears transfer and a joint game test.

`layouts[].setupPlacements` counts extra cells in the `setupPlacements` group
that are absent from the schematic. The three-layer shuttle needs 1,680 cane
placements after the lanes fill. The planted eight-layer version includes them.

Try a shorter opportunity with the [Hard raid build](experiments/raid-farm.md#packed-output-with-glass-rings):

```sh
pnpm redstack find --lifetime 2 --build-speed 600 --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@120
```

At 600 placements/h the raid farm alone needs 2.64 hours. The search
chooses the carving station and shears instead. An installed raid farm
earns 2,432,749/h in this scenario. At 1,200 placements/h
the recommendation changes to the raid farm. The projection prorates
average rates. Allow for the first raid, unfinished boxes and site preparation
before relying on a short window.

## Find the order price and sales rate that change the decision

```sh
pnpm redstack find --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@130
pnpm redstack find --switches
```

`--sell` checks each named premium sale. `--switches` checks all limited
sales used by the selected plans on the scenario market, or on the baseline
when there is no scenario. Read `thresholds` in that market's JSON:

1. Remove one order. Keep the shop, other sales and all purchase terms.
   Re-optimize to find `fallback`.
2. At the stated demand, find the price where a plan can tie the fallback.
   Then hold the original price fixed and vary hourly demand instead.
   Each candidate gives a possible crossover. Solve again there: a smaller
   plan or a different recipe can win earlier. Each threshold lists its own
   `parts`. The two thresholds are separate tests.
3. If the order loses, also try unlimited demand at that price and up to
   four doublings of the premium at the original demand. A missing threshold
   is not a prediction. `certified` requires a solved fallback and a bound
   at the crossover within solver tolerance. Partial schedules can leave
   an estimated range instead.

`combined` compares hourly margins. `recommended` compares weighted scores.
`hoursFromNow` asks a different question: keep the current plan in operation
for the whole window, but let this order expire. How long must it last to
match the fallback? Include construction before the first sale. Keep
buying the same inputs after expiry and sell surplus at bulk if possible.
This assumes constant average production and no delay before the first boxes.

Assume up to 130 totem sales/h at 18,500 each.
Offer 34 bottles/h at 1,100 before tax.
The default 24-hour build is the raid farm plus a redstone block crafter.
It ties the alternative without this order at
55.75 premium sales/h or at 8,381.36 per totem with the original cap.
If the buyer leaves early, the plan needs 9.75 hours of premium sales
after 1.34 hours of construction. These are separate comparisons.

For installed farms the packed shuttle leads at 2,823,552/h.
The [three-hour raid calibration](experiments/raid-farm.md#packed-output-with-glass-rings)
needs 20,190.73 per totem to tie at 130 sales/h.
At 18,500 a larger order alone cannot close the gap.

The extra crafter saves handling space but lowers profit by about 3,200/h.
The [raid farm alone](experiments/raid-farm.md#sale-sensitivity) earns
2,604,321/h, or 59,066,007 over the opportunity. Its score is only 0.1%
below the combination. It is the simpler choice until the extra machine
and transfer from packed boxes have passed an in-game test.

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
| `--modules` | Cap for both comparisons. Default: one for operations. For new builds, use the time available. |
| `--stations` | Extra machines outside those assemblies. Default: 64 of each automatic kind. Use `crafting=0` for built modules alone. |
| `--hours` | Real hours covered by purchases and storage. Default: one. |
| `--uptime` | Fraction of that time available for production. Default: 1. |
| `--capital` | Cash for all inputs before any sales. Default: unlimited. |
| `--stacks` | Input and output stacks per hour. A tool uses a whole slot. Internal transfers cost no slots. Default: unlimited. |
| `--share` | Fraction of measured hourly purchases and order sales available to you. Default: 1. |
| `--assume` | Your own bid before tax and supply per real hour. These replace the price and volume for those purchases. |
| `--sell` | Assumed sale price and hourly order volume. Excess goes to the shop if available. |
| `--units` | Optional [harvest study](DISCOVERY.md) for each automatic source. `--recovery` applies to these projections and `--ideas`. |

`combined` shares supplies and sales across all selected machines.
It can use farm products and purchases in the same chain.
`workshopOnly` buys its inputs. `designs` ranks each build with its own processing chain.
`standalone` ranks one copy of each profitable design with no extra machines.
`standaloneBuild` names the highest scoring one that fits the construction window.
Both use the same flow, cash and handling limits as the combined search.
These are alternatives. Do not add their profits.

`standaloneTimeline` shows which single build earns the most money for
each opportunity length. `fromHours` starts at the first placement.
Before the first threshold it pays to wait. The calculation charges build
time and placement costs. It holds market terms and operating limits fixed.
It excludes score weights and extra processors.

At 1,200 placements/h the packed shuttle overtakes the three-layer shuttle
after 28.47 hours on the December 11 sheet. With the assumed bottle supply
and totem buyers the raid leads from 1.33 hours. The packed shuttle takes
the lead after 244.57 hours at 18,500 per totem or 319.95 hours at 18,900.
These projections use the three-hour raid calibration. The [six-hour
comparison](designs/sugar-cane.md#one-account-five-hours-between-visits-2026-12-14)
gives slightly earlier thresholds.

The solver assigns whole machines to fixed recipes. Recipe runs per hour are averages.
The carving and raid examples share one operating position.
A raid reserves the site against other farms. Check any extra machines for spawn surfaces.
`optimal` applies only to the listed processes and limits.
The search uses the [workshop](WORKSHOP.md) limit of 300 expanded recipes.
It recycles supplied equipment only.

`layouts[].outputHours` gives the time until storage fills.
`serviceHours` uses the earlier of that limit and the scheduled visit.
The score adds the average visit rates across modules. It does not merge
visits or predict maintenance for extra workshop machines.
`measuredPickup` gives the counts and source for each measured pickup.
It limits sales to the lower of stored and collected output.
The flow model still sizes transport for the full input.
The packing plan sizes storage for the final balance.
It does not install loaders or test the combined layout.
Check the AFK range and server load before you build several modules.
Use [site planning](WORKSHOP.md) for known positions and load limits.

## Read the market cases

- `baseline` uses shop sales and measured order flows. These flows cover the whole market.
- `scenario` uses `--assume` for purchases and `--sell` for sales.
  The buyer pays maker tax. `--share` scales measured flows only.
- `bidScenario` tests cheaper bids for items with measured flow.
  The baseline uses the higher [seller floor](ECONOMY.md). Check what your own orders receive.
- `leads` shows direct sales from one assembly with missing purchase rates.
  Each price limit assumes that all other prices stay fixed.
- `recommended.orderRisk` keeps production and purchase prices fixed but
  removes limited buyers. It reports the remaining margin and the hours
  of premium sales needed to cover construction over the whole opportunity.
  Products without a bulk buyer count as unsold.

The December 11 capture priced paper at 430.
The three-layer [shuttle](experiments/sugar-cane-shuttle.md) delivered 2,646 paper/h on Fabric.
That gives 1,137,780/h at 100% uptime. Its output fills after 1.31 hours.

The default catalog includes the [packed shuttle](experiments/sugar-cane-shuttle.md#five-hours-with-a-sealed-loader).
It delivered 32,832 paper in five hours from a cold start.
The model averages these pickups over time. Shorter windows can end
with unfinished boxes. Use `sugar-cane-shuttle#eight` explicitly for
the tower with visits every 15 minutes.

At 47 per kelp and 925 per coal block the [80-smoker station](designs/kelp-smoker-station.md) adds 1,359,336/h after tax.
It needs 57,600 kelp and 720 coal blocks per hour.
The sheet lacks both supply rates.
Together the machines need about 1,053 stacks of external transfers per hour.
Their combined 2,497,116/h is a projection for the three-layer shuttle.
The packed shuttle with 64 smokers and 32 furnaces projects 4,182,888/h.
Seven crafters pack the dried kelp into blocks. The site needs about
1,114 external stack transfers per hour. This combination has no game test.

The cheaper bid case gives 6,998,939/h with the packed shuttle and 64 extra crafters.
It needs about 64,689 sugar cane at 381 and 112,000 pumpkins at 81 each hour.
Those are bids before tax. The case needs about 10,874 stack transfers per hour.
At the seller floor the two purchase trades earn no margin.

## Large markets

Above 300 processing options, `find` screens routes before it builds layouts.
It first checks the workshop alone. A second pass treats farm outputs as free inputs.
Each pass keeps the ten products with the highest estimated gain per lane.
The screen also keeps cheap routes to farm inputs.
The site solver then charges farm costs and shares stock across the selected jobs.

The screen prices the main output only. It can miss alternatives with scarce inputs or valuable side products.
`screening` lists the number of options before and after each cut.
The report marks these plans with `optimal: false`.
The separate order scan below checks recipes outside that shortlist.

## Check small orders

```sh
pnpm redstack find --capture path/to/orders.jsonl --hours 1 --share 0.1 --capital 1000000 --stacks 100
pnpm redstack find --previous path/to/2026-12-11.jsonl --capture path/to/2026-12-15.jsonl --market out/donut-market-2026-12-15.csv --hours 5
```

Use a fresh [market capture](../mods/market-capture/README.md).
The capture supplies sale prices and open quantities. The sheet supplies input costs and measured flows.
The scanner uses the newest capture day. Check the printed time range.
Identical item, price and order size count once at the smallest open amount.
The scanner fills higher bids first. Only the shop takes excess output.
For finite lots it bids 0.01 above the highest open order and pays maker tax.
It keeps a higher input cost from the sheet. Explicit `--assume` orders take precedence.

`--previous` needs two complete scans in time order.
The hourly model caps flow at deliveries into orders at or above the sheet price.
Finite lots use the highest open bid for the input flow check.
Sales of finite lots still use the actual remaining quantities.
The rates cover the whole market. They cannot predict fills on your own orders.

`snapshot.batches` uses inputs with measured or explicit supply.
`snapshot.leads` needs at least one unmeasured input.
`snapshot.manual` checks one-for-one game interactions. It pools alternative inputs against one order book.
`requiredUsesPerActiveHour` gives the pace you need. The model excludes labor and tool wear.
`withoutTopTier` removes every order at the highest price. It reprices the same stock at the remaining bids.
Each result spends the same budget independently. Profit covers one batch.
Check the order again before buying. The scanner cannot reserve it.

The scanner checks automatic crafting recipes with one deterministic output.
It tries each material for each final ingredient. It compares direct buying with the cheapest route through intermediate crafts.
Each step uses one dedicated lane. Steps run in sequence.
The scanner rounds each craft up and charges unused pieces.
It checks every small batch up to 128 runs.
For larger orders it also checks sizes near price and capacity limits.
`exhaustiveSizes` says whether it checked every size for the selected route.
For supported machines the report adds their full bounding volumes.
`windowProfitPerHourPerVolume` uses the entire `--hours` window.
`serviceStops` counts visits during a primed run. It excludes the final pickup.
Timing excludes market waits and startup. Input costs exclude stock left in the machine.
See the [December 15 examples](experiments/december-orders.md).

On December 11 one order still took 826 shears at 10,200 each.
One hour of market flow supplied at most 684 whole iron ingots at 1,530 each.
That allowed 342 shears for 2,441,880 profit before service costs.
At 10% of that flow the batch fell to 34 shears and 242,760 profit.
The capture gives no evidence that the order is still open.
