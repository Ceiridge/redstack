# Redstone logic

`@redstack/logic` ([`packages/logic`](../packages/logic)) builds redstone logic from a library of characterised cells. Each cell declares its delay in game ticks, and a testbench measures that delay. Circuits are written as gates in TypeScript. Static timing analysis says when each output settles. A testbench checks every input against a TypeScript reference function, first on mc-tick and then on the Fabric server.

## What exists

The signal runs east in every cell. An input is a block that a wire powers. When several wires go into one input block, they form a wired OR. An output is the cell where a wire starts. That cell is beside a torch, a diode or a strongly powered block. Each signal port carries one bit.

| Cell | Form | Delay (game ticks) | Measured (mc-tick, Fabric) |
|---|---|---|---|
| `Not` | torch on the input block; wired-OR inputs make it a NOR | 2 | 2, 2 |
| `Or` | repeater reading a wired-OR block; with one wire, a buffer | 2 | 2, 2 |
| `Fanout` | repeaters on three sides of a block | 2 | 2, 2 |
| `And` | torch form: two inverters into a NOR; inputs 2 blocks apart | 4 | 4, 4 |
| `Xor` | comparator form: a − b and b − a (subtract mode) into one block; every comparator input comes through repeaters at strength 15 | 6 | 6, 6 |
| `Latch` | repeater lock: the data repeater follows `d` while `hold` is off | d → out 2; hold released → out 4 | 2 / 4, same |
| `InputPin` | lever on a block (on = 1) | 0 | |
| `Probe` | iron trapdoor: open while powered | 0 | |

The delays come from the game tables in `@redstack/mechanics`: `redstoneTorch.toggleDelayTicks`, `comparator.delayTicks` and `repeater.delayTicksBySetting`. In every testbench, the measured delays equal the declared delays.

The `Xor` is the comparator form. mc-tick models subtracting comparators and side inputs correctly: its truth table and its 6-tick delay agree with Fabric. Each path through the `Xor` is one repeater step pair (or a delay-2 repeater) plus a comparator. Because every path has the same length, the `Xor` itself does not glitch.

Circuits written as gates (all measured on mc-tick and Fabric, with every input change traced tick by tick):

| Circuit | Built from | Settles after (analysis = measured) |
|---|---|---|
| half adder | `xor`, `and`, 2 fan-outs | 8 |
| full adder | 2 `xor`, 2 `and`, `or`, fan-outs, output buffer | 18 (cout 10–18) |
| 2 → 4 decoder | 2 `not`, 4 `nor`, fan-outs | 14 |
| ROM, 4 words × 2 bits | decoder, one wired `or` per data bit | 16 |
| 4-bit ripple-carry adder (`rippleAdder(4)`) | 4 full-adder slices on a staircase | s3 54, cout 52 |

## Gates in code

```ts
import { circuit, fullAdder, rippleAdder, testbench, withPins } from "@redstack/logic";

const c = circuit("full-adder");
const [sum, carry] = fullAdder(c.input("a"), c.input("b"), c.input("cin"));
c.output("sum", sum);
c.output("cout", carry);
export const FullAdder = c.component();        // placed and wired, ports a, b, cin, sum, cout
export default withPins("fa", FullAdder, ["a", "b", "cin"], ["sum", "cout"]).assembly;  // levers and trapdoors
```

The gate functions are `not`, `nor(...)` (a wired OR into a torch), `or(...)` (a wired OR into a repeater), `and(...)`, `xor`, `halfAdder`, `fullAdder`, `decoder(address)` and `rom(address, words, width)`. Each call becomes one cell. Nothing is simplified.

`component()` does the following:

1. It adds a `Fanout` cell wherever a net has more readers than its driver has outputs. A circuit input with several readers also gets a `Fanout`.
2. It adds a buffer for each output that leaves the circuit before the last column.
3. It places one column per logic level. In each column, the cells are sorted by the rows of their drivers.
4. It wires every net with `c.wire`. Each driver's outputs go to its readers in row order. Wires may bridge each other's dust.

When a wire finds no route, `component()` tries wider spacings. The tightest spacing that routes wins. Building a decoder or a ROM this way takes about 6 s.

`rippleAdder(n)` routes one full-adder slice once and caches it. It then tiles the slices on a staircase: bit i is one slice width east and one slice depth south of bit i − 1. The carry wire from the east side of one slice therefore reaches the carry input on the west side of the next slice without crossing the a and b inputs. The pitch is not the community's 2 blocks (see Limits).

[`examples/src/four-bit-adder.ts`](../examples/src/four-bit-adder.ts) is the template. It contains the circuit, the levers and trapdoors, the reference function and the benches.

## Timing

Components declare their delays with `c.delay(from, to, ticks | { min, max }, basis)`. Wires report the delay of their repeaters. `analyzeTiming` in `@redstack/core` adds the delays along the connections. For each end point it gives the following:

- The fastest and slowest change after an input changes.
- The slowest path.
- For each input, the distinct path totals.

`redstack check` shows the result:

```
[info] timing: four-bit-adder: s3 settles after 54 game ticks (fastest change 18); slowest path pin-a0 → dut/bit0/fanout-a' → dut/bit0/xor-xor1 → … → probe-s3.
[warning] timing-glitch: s3: a0 (48, 54); a1 (36, 42); … reach it along paths of different delay (game ticks), so it may change more than once before it settles after 54 ticks (a glitch).
```

`timing-glitch` is a warning about reconvergent paths: one input reaches an output along paths of different delay. Where the output is read after it settles, accept the warning with the reason: `withPins(..., { glitchesHarmless: "..." })` or `c.accept("timing-glitch", cell, reason)`. The testbench shows the glitches that the warning predicts. For example, in 1111 + 1111 + 1, s1 drops for 6 ticks when a0 falls, which matches its paths of 24 and 30 ticks.

The analysis follows declared delays only. It does not trace dust and blocks itself. The pulse checks in `mechanics-checks.ts` do that, but they do not follow torches or comparators. Feedback loops, such as a latch fed back into itself, are skipped and reported as `timing-loop`.

## Testbenches

```ts
const tb = testbench("full-adder", FullAdder, { inputs: ["a", "b", "cin"], outputs: ["sum", "cout"], reference });
const report = await runTestbench(tb, new McTickBackend(), { transitions: "all-pairs" });
```

The bench puts a lever pin west of every input port and a trapdoor probe east of every output port, wired by the router. It then drives one of the following:

- **all-pairs** (the default up to 4 inputs): every vector to every other vector, traced at every tick up to the settle time plus 4.
- **toggles** (the default above 4 inputs): every input toggled alone from all-zero, from all-one and from 3 fixed pseudo-random vectors, traced at every tick. In addition, every vector is reached from all-zero and checked once it has settled.
- **sequence**: given vectors one after another, for sequential cells. The reference also receives the outputs from before the change.
- **extra**: given transitions, such as the longest carry chains (`carryChains(n)`).

Every final level must equal the reference. Every output must settle within the analysed settle time. Every single-input delay must lie in the analysed range for that input → output pair. A mismatch fails with the input change, the expected level and the measured levels, tick by tick:

```
out after in=0 → in=1: expected 1, measured 0 (levels from tick 0: 1100000).
```

Run the benches with `redstack test <module> [name…] --backend mc-tick` (or `--backend fabric`). The module exports `benches`. [`examples/src/logic-benches.ts`](../examples/src/logic-benches.ts) has every standard bench.

- **mc-tick** runs once per sample from a fresh placement, in parallel, at about 10 ms per run. The 4-bit adder (559 input changes, 3,854 samples) takes 35 s.
- **Fabric** builds each bench once. Before each change it returns all levers to off. It flips levers with `setblock` (no player) and reads the probes after each `tick step 1`. A sample's tick is the game time that actually passed. The cells and small circuits take 2½ minutes. For all of them and for the 4-bit adder, the Fabric report equals the mc-tick report: the same delays, the same settle times and the same glitch traces, tick by tick.

## Not done on purpose

- **No logic synthesis.** Other projects compile Verilog through Yosys to slow NOR cells and get designs about 100 times larger than hand-built ones. Here every gate the code writes becomes one cell. Importing Yosys JSON netlists onto these cells comes later (PLAN Phase 7).
- **No optimisation of placement or routing beyond what routes.** The generic placement spreads out (a 2 → 4 decoder covers 30 × 30 blocks).
- **No barrel ROM.** It needs comparators that read container fill levels and decode signal strengths into bits. Not in this first increment.

## Limits

- **The adder is not compact.** A full-adder slice is about 40 × 20 blocks and the carry takes 12 ticks per bit. A community full adder with a 2-block pitch and 2 to 4 ticks per bit needs a hand-made slice cell. That is the next step.
- **Routing is the fragile part.** Wired ORs with many inputs, and nets that must cross, need wider spacing. A circuit that finds no route at any spacing fails with `wire-failed` at the stuck wire.
- **Wires only.** `c.wire` lays dust and repeaters. It does not lay observer chains or vertical torch towers for logic yet.
- **Fabric benches are slow.** Each sample costs a `tick step` and one command per probe. The 4-bit adder (3,854 samples) takes about 15 minutes. Confirm on Fabric. Iterate on mc-tick.
