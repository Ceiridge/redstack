# Dynamic item flow

Use `simulateFlow` from `@redstack/flow` to test a burst, a full output or a restart.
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

## Read the report

`simulateFlow(model, durationTicks)` covers ticks `0` through `durationTicks - 1`.
The event queue skips idle ticks. `eventTicks` counts distinct ticks with events.
The simulator checks this balance on every run:

```text
initial + injected = buffered + inFlight + drained + spilled + despawned
```

- `injected` includes rejected input. `spilled` includes all rejected items.
- `buffered` includes terminal storage. Reservations do not add items.
- `delivered` counts link arrivals that enter `storage: true` buffers.
  Initial storage and direct input do not count. A later drain does not reduce delivery.
- `deliveredPerHour` scales delivery over the entire run to 72,000 game ticks.
  Short runs include startup effects. Stock from before the run can raise the rate.
- `firstDeliveryTick` and `lastDeliveryTick` are absent without delivery.
- `drainedAtTick` gives the last time all transport queues and links cleared.
  It is zero for no work and `undefined` for unfinished work. Loss can also clear a queue.

`buffers` and `links` are maps keyed by ID.
Check `stock`, `peak` and `firstFullTick` for each buffer.
`received` counts accepted arrivals. A spill appears on both the link and its destination.
The balance counts it once.

## Timing assumptions

Use whole items and whole game ticks. Only `everyTicks` can be fractional.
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
  Each admission starts a new lifetime. Buffers release the oldest items first.
  A lifetime equal to the travel time expires before arrival.
- A stall stops departures in `[fromTick, untilTick)`. Items already traveling continue.
  `stalledTicks` counts time with stock ready to send during a stall.
  `blockedTicks` counts time ready but waiting for space outside stalls.

At each tick the simulator applies expiry, drains, arrivals and inputs in that order.
It then applies stall changes and runs ready links in wake order.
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
`stores` sets terminal capacity. Other ports use `bufferCapacity` (default 64).
Each link uses `delayTicks` (default 1). These defaults are assumptions.
Edit the returned model with array `map` and object spread to set individual delays or stalls.

The lowest pass limit sets the transfer rate.
Ordinary connections can move the source capacity each tick.
An external `produces` rate limits the outgoing connection. Supply stock comes from `initial` or explicit `inputs`.
Internal producers start at tick zero and repeat every `72_000 / perHour` ticks.
Set `inputUntilTick` to stop them. A `consumes` rate at a port becomes a periodic drain.
Unrouted ports keep stock and produce a diagnostic.
The adapter omits links with a zero rate and reports `dynamic-closed`.

The adapter supports one item type. It rejects recipes, conversions, shared taps and ambiguous splits.
Use an explicit model for a transport stage with known batch sizes.
The simulator does not infer inventory contents, physical routes, redstone behavior or random growth.
Check the source `bases` and adapter `diagnostics` before comparing estimates.

## Run the checks

```sh
pnpm exec tsc -b packages/flow
node --test "packages/flow/dist/**/*.test.js"
```
