# Dynamic item flow

Use `simulateFlow` from `@redstack/flow` to test finite stock and recovery.
Use `analyzeFlow` for steady rates.
Both are stage 1 models. Every simulation report has `basis: "estimate"`.
Use a game test to check delivery.

## Block the output and empty it

```ts
import { simulateFlow, type DynamicFlow } from "@redstack/flow";

const model: DynamicFlow = {
  item: "minecraft:stone",
  buffers: [
    { id: "feed", capacity: 8, initial: 4 },
    { id: "chest", capacity: 2, storage: true },
  ],
  links: [{
    id: "lane", from: "feed", to: "chest", delayTicks: 2,
    stalls: [{ fromTick: 0, untilTick: 2 }],
  }],
  drains: [{ buffer: "chest", amount: 2, atTick: 8 }],
};

const early = simulateFlow(model, 4);
const final = simulateFlow(model, 12);
console.log(early.balance.inFlight);           // 2
console.log(final.links.get("lane")!.blockedTicks); // 4
console.log(final.delivered, final.drainedAtTick);   // 4, 11
```

Each call starts from the same initial stock.
The lane starts at tick 2. Its first two transfers reserve both slots.
The items arrive at ticks 4 and 5.
The lane waits for space from tick 4 until the drain at tick 8.
The last two items arrive at ticks 10 and 11.

### Change the load

For periodic input, replace the initial stock with an `inputs` array:

```ts
const inputs = [{ buffer: "feed", amount: 3, atTick: 0, everyTicks: 4, untilTick: 12 }];
```

This schedule adds three items at ticks 0, 4 and 8.
Omit `everyTicks` for one batch. Use separate entries for irregular batches.
Drains use the same fields. A drain removes up to `amount` available items.
To measure recovery, stop input and run past the last expected arrival.

## Return fuel and sell the surplus

This model feeds charcoal back to a furnace. The furnace needs a starter.
The sales link leaves one charcoal in the fuel buffer.

```ts
import { simulateFlow, type DynamicFlow } from "@redstack/flow";

const kiln: DynamicFlow = {
  buffers: [
    { id: "logs", item: "log", capacity: 16, initial: 16 },
    { id: "fuel", capacity: 2 },
    { id: "sales", capacity: 16, storage: true },
  ],
  recipes: [{
    id: "burn", everyTicks: 200, delayTicks: 200,
    inputs: [
      { buffer: "logs", item: "log", amount: 1 },
      { buffer: "fuel", item: "charcoal", amount: 1 / 8 },
    ],
    outputs: [{ buffer: "fuel", item: "charcoal", amount: 1 }],
  }],
  links: [{ id: "surplus", from: "fuel", to: "sales", keep: 1, delayTicks: 8 }],
};

const cold = simulateFlow(kiln, 3300);
const inputs = [{ buffer: "fuel", item: "charcoal", amount: 1 }];
const hot = simulateFlow({ ...kiln, inputs }, 3300);
console.log(cold.recipes.burn!.runs);             // 0
console.log(hot.byItem.charcoal!.produced);       // 16
console.log(hot.byItem.charcoal!.consumed);       // 2
console.log(hot.byItem.charcoal!.delivered);      // 14
console.log(hot.buffers.get("fuel")!.stock);      // 1
```

`everyTicks` sets the time between starts. `delayTicks` sets the time from start to arrival.
Both values here are model inputs. A positive delay stops a loop from using its own output on the same tick.

The recipe charges whole inputs before use. After `n` starts it has spent `ceil(n * amount)` of each ingredient.
One charcoal pays for runs 1 through 8. Run 9 needs another.
Unused fuel credit stays with the recipe through a stop. The model omits idle burn.
Each output uses `floor(n * amount)`. A yield of `0.93` gives 93 items after 100 starts.
These fractions model average yields. They do not model random events or a physical crafting grid.

### Share a chest

Use the same destination buffer for all products.
`capacity` limits the sum of stock and reservations.
For two stacks of 64 use `capacity: 128, itemsPerSlot: 64`.
Each product needs its own slot even for a partial stack.
Without `itemsPerSlot` only the total item count matters.

By default a recipe must have every ingredient and space for **all** outputs.
For example, one carved pumpkin and four seeds need five free places in a shared buffer.
Four free places stop the whole recipe. A drain can restart it.
With `onFull: "spill"` the recipe runs without reservations. The destination rejects excess items on arrival.

Use `item` on a link or drain to select one product.
Otherwise the link or drain serves products in the order the buffer first saw them.
They share one batch limit. `keep` applies to the selected stock.
An input pulse uses `pulse.item ?? buffer.item ?? model.item`.
Initial stock uses the buffer or model default. Unlabelled stock appears as `"(unspecified)"`.
Use separate input pulses for mixed loads.

## Read the report

`simulateFlow(model, durationTicks)` covers ticks `0` through `durationTicks - 1`.
The event queue skips idle ticks. `eventTicks` counts distinct ticks with events.
The simulator checks this balance for each item on every run:

```text
initial + injected + produced = buffered + inFlight + consumed + drained + spilled + despawned
```

- `report.byItem[item]` gives the balance and delivery for one product.
  `report.balance` sums all items. Transport-only runs omit `produced` and `consumed` from that sum.
- A recipe start adds `consumed` and `produced` together.
  `inFlight` includes recipe outputs until arrival.
- `injected` includes rejected input. Total loss is `spilled + despawned`.
- `buffered` includes terminal storage. Reservations do not add items.
- `delivered` counts link and recipe arrivals that enter `storage: true` buffers.
  Initial storage and direct input do not count. A later drain does not reduce delivery.
- `deliveredPerHour` scales delivery over the entire run to 72,000 game ticks.
  Short runs include startup effects. Stock from before the run can raise the rate.
- `firstDeliveryTick` and `lastDeliveryTick` are absent without delivery.
- `drainedAtTick` gives the last time all transport queues and links cleared.
  It is zero for no work. Remaining stock outside storage or items in transit give `undefined`.
  This includes spare fuel. Loss can also clear a queue.

`buffers` and `links` are maps keyed by ID.
Check `stockByItem` for the contents of each buffer.
`peak` and `firstFullTick` use total stock. Separate partial stacks can block a buffer before it reaches that count.
`received` counts accepted arrivals. A spill appears on both the link and its destination.
The balance counts it once.
`recipes[id]` reports starts as `runs`. It also reports items in transit and spills.
`starvedTicks` counts time ready but missing ingredients. `blockedTicks` counts time ready but missing output space.
The `consumed` and `produced` records give totals by item for each recipe.

## Timing assumptions

Use whole items and whole game ticks except for recipe ratios and `everyTicks`.
Each link sends up to `batch` items every `everyTicks` ticks. Both default to one.
The first transfer can start as soon as stock and space exist.
The simulator rounds cumulative transfer times down to game ticks.
It groups transfers within one tick. Idle links earn no transfer credit.

`delayTicks` is the travel time and must be positive.
`maxInFlight` limits items in transit. By default only the destination limits reservations.

- `onFull: "block"` reserves space before departure. This is the default.
  A long delay can limit throughput even before storage fills.
- `onFull: "spill"` sends without reservations. Excess arrivals and excess input spill.
- `despawnTicks` sets a local lifetime on a buffer or link.
  Each admission starts a new lifetime. Buffers release the oldest items of each type first.
  A lifetime equal to the travel time expires before arrival.
- A stall stops departures in `[fromTick, untilTick)`. Items already traveling continue.
  `stalledTicks` counts time with stock ready to send during a stall.
  `blockedTicks` counts time ready but waiting for space outside stalls.

At each tick the simulator applies expiry before drains. Arrivals come next. Inputs come last.
It then applies stall changes and runs ready links and recipes in wake order.
A downstream departure can free space for another departure that tick.
Competing links have no fairness guarantee. These rules do not reproduce Minecraft block update order.

## Start from a resolved assembly

```ts
import { assembly } from "@redstack/core";
import { dynamicFlowFromAssembly, simulateFlow } from "@redstack/flow";
import { Chest, HopperLine, SupplyChest } from "@redstack/stdlib";

const farm = assembly("demo", f => {
  f.add(SupplyChest).to(HopperLine).to(Chest);
});
const model = dynamicFlowFromAssembly(farm.resolve(), {
  initial: { "SupplyChest#1.out": 48 },
});
console.log(model.diagnostics, model.bases);
console.log(simulateFlow(model, 400).delivered); // 48 in this estimate
```

The adapter uses the same `instanceId.port` keys as `analyzeFlow`.
Each item port becomes a buffer. Each connection and simple `passes` declaration becomes a `from->to` link.
`stores` sets terminal capacity. Installed inventory contracts can also set capacity.
Other ports use `bufferCapacity` (default 64).
Links and recipes use `delayTicks` (default 1). These defaults are assumptions.
Edit the returned model with array `map` and object spread to set individual delays or stalls.

The lowest pass limit sets the transfer rate.
Ordinary connections can move the source capacity each tick.
An external `produces` rate limits the outgoing connection. It supplies no items by itself.
Internal producers start at tick zero and repeat every `72_000 / perHour` ticks.
Set `inputUntilTick` to stop them. A `consumes` rate at a port becomes a periodic drain.
Unrouted ports keep stock and produce a diagnostic.
The adapter omits links with a zero rate and reports `dynamic-closed`.

### Run a smelter with limited coal

```ts
import { assembly } from "@redstack/core";
import { dynamicFlowFromAssembly, simulateFlow } from "@redstack/flow";
import { Chest, SmelterArray, SupplyChest } from "@redstack/stdlib";

const stone = assembly("stone", f => {
  const line = f.add(SmelterArray).at([0, 0, 0]);
  f.add(SupplyChest).attach("out", line.port("in"));
  f.add(SupplyChest, { item: "minecraft:coal", role: "fuel" }).attach("out", line.port("fuel"));
  line.to(Chest);
});
const model = dynamicFlowFromAssembly(stone.resolve(), {
  initial: { "SupplyChest#1.out": 100, "SupplyChest#2.out": 10 },
});
const report = simulateFlow(model, 72_000);
console.log(report.byItem["minecraft:stone"]!.delivered);      // 80
console.log(report.byItem["minecraft:cobblestone"]!.buffered); // 20
console.log(report.byItem["minecraft:coal"]!.consumed);        // 10
```

The adapter reads the installed `crafts` inputs. These include the fuel ratio for the smelter.
It pools the same ingredient from several ports in declaration order.
`share` limits how much a recipe can take.
For example, `share: 0.25` lets it use at most one quarter of each ingredient admitted so far.
Each recipe pays for its own whole fuel items. Small loads can leave unused stock between shares.

`converts` charges one input per run. It sends the main output and any byproducts together.
The lowest matching `limit` sets the maximum input rate.
Both recipe types can send items back through installed connections.
A standalone `consumes` drain runs independently. Empty tool or box supplies do not stop a recipe.
For that behavior add the tool or box to the recipe inputs and remove its drain.

### Inventory and routing assumptions

- The adapter matches an inventory to one input port by name or cell within the same instance.
  For a separate supply bin it can match one external output by item.
  `initial` overrides stock from installed supply slots. Without `initial` other inventories start empty.
  `dynamic-unmapped-inventory` flags a missing or ambiguous match.
- Delivery slots use the declared stack size. A packed slot holds 27 stacks of one product.
  The smaller of `stores` and the installed capacity wins.
  Packed delivery counts contents as they arrive. It does not wait for a full box.
- `splitFlow` gives each tap a turn per group of incoming items.
  Several inlets share one extra finite queue named `instanceId.port:pool`.
  Each tap has its own rate limit. Overflow keeps one waiting item per tap.
  `craftOverflow` keeps one batch per recipe. Both overflow rules are estimates.
- For an ambiguous split use explicit links. The simulator does not trace blocks or redstone.
  It cannot infer travel times or the exact point where loose items spill.

Check the source `bases` and adapter `diagnostics` before comparing estimates.

## Run the checks

```sh
pnpm exec tsc -b packages/flow
node --test "packages/flow/dist/**/*.test.js"
```
