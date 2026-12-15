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
| `RegisterBit` | a `Latch` on the 2-block pitch, low or high (see [Register](#register-on-a-2-block-pitch)) | d → q 8; hold released → q 10 (low), 8 (high) | d → q 8; we → q 12 = 2 + 10 and 14 = 6 + 8 (mc-tick and Fabric) |
| `Dff` | two `Latch`es in a row: the master follows d while clk is off, the slave follows the master while clk is on; clk reaches the slave's lock through a torch on the master's lock block | clk rising → out 8 (repeater, torch, lock off, data repeater) | 8 (mc-tick, Fabric) |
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

The gate functions are `not`, `nor(...)` (a wired OR into a torch), `or(...)` (a wired OR into a repeater), `and(...)`, `xor`, `dff(d, clk)` (a rising-edge flip-flop), `halfAdder`, `fullAdder`, `decoder(address)` and `rom(address, words, width)`. Each call becomes one cell. Nothing is simplified. For feedback (a counter's next state depends on its own q), `c.flipFlop(name)` gives q first and `connect(d, clk)` later.

`component()` does the following:

1. It adds a `Fanout` cell wherever a net has more readers than its driver has outputs. A circuit input with several readers also gets a `Fanout`.
2. It adds a buffer for each output that leaves the circuit before the last column.
3. It places one column per logic level. In each column, the cells are sorted by the rows of their drivers.
4. It wires every net with `c.wire`. Each driver's outputs go to its readers in row order. Wires may bridge each other's dust.

When a wire finds no route, `component()` tries wider spacings. The tightest spacing that routes wins. A try stops at its first wire without a route (`stopOnFailure`), because the next spacing is tried anyway. Building a decoder or a ROM this way takes about 0.3 s.

`rippleAdder(n)` routes one full-adder slice once and caches it. It then tiles the slices on a staircase: bit i is one slice width east and one slice depth south of bit i − 1. The carry wire from the east side of one slice therefore reaches the carry input on the west side of the next slice without crossing the a and b inputs. The pitch is not the community's 2 blocks (see Limits).

[`packages/logic/src/benches/four-bit-adder.ts`](../packages/logic/src/benches/four-bit-adder.ts) is the template. It contains the circuit, the levers and trapdoors, the reference function and the benches.

## Compact adder on a 2-block pitch

`CompactFullAdder` ([`compact.ts`](../packages/logic/src/compact.ts)) is a hand-made bit slice. Bits lie side by side, 2 blocks apart along z (south). `compactAdder(n)` places n slices and connects each carry out to the next carry in with `connect`. The router lays no wire inside the adder.

| | Gate adder (`rippleAdder`) | Compact adder (`compactAdder`) |
|---|---|---|
| One bit | 43 × 6 × 21 blocks, 537 blocks | 19 × 11 × 2 blocks (the slice reaches 1 block into the next one), 127 blocks |
| 4 bits | 175 × 6 × 87, 2,208 blocks | 19 × 11 × 9, 509 blocks |
| 8 bits | not built | 19 × 11 × 17, 1,017 blocks |
| Carry per bit | 12 game ticks | 2 game ticks (one comparator) |
| 4 bits settle after | 54 game ticks | 26 game ticks |
| 8 bits settle after | | 34 game ticks |

Delays of one slice (declared from the game tables; the benches `compact-full-adder`, `compact-adder-4` and `compact-adder-8` measure the same on mc-tick and Fabric, report for report): carry in → carry out 2, a or b → carry out 8–10, carry in → sum 12, a or b → sum 18. For n ≥ 2 bits the adder settles after 10 + 2 (n − 2) + 12 game ticks: a0 to the carry out of bit 0, one comparator per bit up to the top bit's carry in, and that bit's carry in to its sum.

How the slice works:

- **Carry.** The carry node N is a block. A subtracting comparator C beside it, facing south, powers the next slice's N. Its side input is *kill* = NOT (a OR b): with a = b = 0 no carry passes. The *generate* G = a AND b is a torch under the next slice's N. So carry out = (carry in AND NOT kill) OR G. The idea of a carry through subtracting comparators that a side input cancels comes from the Carry-Cancel Adder (CCA) by MagicalGentleman ([Open Redstone Engineers](https://forum.openredstone.org/thread-5493.html)). The slice layout is our own.
- **Sum.** An XNOR unit takes two input blocks X and Y. Torches on their faces invert them, and the dust between two of those strongly powered blocks is NOT X OR NOT Y. A torch on that makes AND. Repeaters copy X and Y to two strongly powered blocks with one dust between them: X OR Y. A torch makes NOR. A dust line joins AND and NOR into XNOR. The first unit gives NOT (a XOR b), and with it the kill and generate signals. The second unit takes (a XOR b) and the carry in and gives NOT sum. A torch gives the sum.
- **Ports.** a and b are blocks on the west face (rows 0 and 3, at z = 2i + 1), the sum leaves on the east face (z = 2i), the carry out is a block on top of the last carry node. They take any power level. `compactAdder` also has the bus ports `a`, `b` and `s` over the same cells. `bufferRow(n)` is n repeater buffers on the same pitch with bus ports `in` and `out`; the bench `bus-adder-4` drives the adder's `b` through one with a single `connect`.

### Two planes per slice

A slice owns two vertical planes: z = 0 ("E") and z = 1 ("O"). An O cell touches the E cell of its own slice and the E cell of the next slice. Translation by 2 makes that next cell the same element in the neighbour. This gives the design rules:

- At one (x, y), dust in one plane may only sit beside air, a block that no torch or diode powers strongly, or a repeater. Dust also joins dust one block higher in the other plane unless a solid block covers the lower dust.
- A torch on the z face of a block in the other plane ("via") is the only clean way from one plane to the other. It inverts. The block above it is strongly powered.
- A comparator facing x cannot get a side input of its own: its side cells are shared with the neighbour's identical comparator. A comparator facing z is a chain from slice to slice. So the carry is the only comparator. The XNORs are torch logic.
- A repeater lock cannot tile either: the lock repeater's back is the next slice's data repeater. `register(n)` therefore alternates its bits in height (see [Register](#register-on-a-2-block-pitch)).
- An XNOR with both inputs on one side and the output on the other is not planar (K3,3). Every slice needs crossings: a torch tower in one plane beside a repeater line in the other, or a via pair.

The details and the wrong turns are in [the experiment](experiments/logic-cells.md#compact-adder-on-a-2-block-pitch).

[`packages/logic/src/benches/eight-bit-adder.ts`](../packages/logic/src/benches/eight-bit-adder.ts) is the template for the 8-bit adder.

## Register on a 2-block pitch

`register(n)` ([`register.ts`](../packages/logic/src/register.ts)) is n D latches with one write enable `we`. Bits lie 2 blocks apart along z, like the compact adder. While `we` is on, q follows d. While `we` is off, q keeps its level. The ports are `d0`…, `q0`…, `we` and the bus ports `d` and `q`. All d ports are blocks at y = 0 on the west face, and all q ports are cells at y = 0 on the east face. So the buses line up with other tiles on the pitch.

| | `register(n)` |
|---|---|
| One bit | 8 × 3 × 3 blocks (the hold branch reaches into the next bit), 22 blocks |
| 4 bits | 8 × 8 × 11, 132 blocks (with the `we` tower and the two hold lines) |
| 8 bits | 8 × 8 × 19, 252 blocks |
| d → q (we on) | 8 game ticks on every bit |
| we on → q | 12 (low bits), 14 (high bits), + 2 behind each line repeater (8 bits: up to 16) |

Each bit stores in a repeater R that a second repeater L locks from the side (the `Latch` cell). On a 2-block pitch L must point along z, so L's back lies in the next bit's plane, where that bit has its own R. The bits therefore alternate in height:

- **Low bits** (even i) store at y = 0. L's back is a block in the next bit's plane at y = 0. Dust from the bottom hold line powers it.
- **High bits** (odd i) store at y = 2. A torch on top of d takes the input up and inverts it. R stores NOT d. A torch on R's output block inverts it back, and a dust staircase brings it down to a repeater at y = 0. L's back is a block in the next bit's plane at y = 2. Dust from the top hold line powers it.
- **Hold lines.** Two dust lines run along z through every plane, at (4, −2) and (4, 4). A torch tower at the north end (z = −2) drives both from `we`. One torch gives hold = NOT `we` on the bottom line, three torches give hold on the top line. A line gets a repeater only where its strength would not reach the next branch (`lineRepeaters`). That happens first at bit 5 (top line) and bit 6 (bottom line).
- **Saved state.** The schematic is saved with `we` off and every d off: the lock repeaters are on, the data repeaters locked, and the high bits' data repeaters on (they store NOT d).

**Hold time.** The value that d has when `we` goes off is kept if d stays unchanged for 8 game ticks after that (plus 2 per line repeater before the bit). The lock reaches the high bits through three torches and L. The benches never change d in the same step as a falling `we`.

[`packages/logic/src/benches/four-bit-register.ts`](../packages/logic/src/benches/four-bit-register.ts) is the template: the register, levers and trapdoors, the reference and the bench.

## Register file

`registerFile(k, n)` ([`regfile.ts`](../packages/logic/src/regfile.ts)) is k registers of n bits (k = 2, 4 or 8) with one write port and one read port. Ports: the buses `d` (write data) and `q` (read data) with their bits `d0`…, `q0`…, the write enable `we`, the write address `wa0`… and the read address `ra0`… (bit 0 first). While `we` is on, register `wa` follows d. q shows register `ra`; while that register is written, q shows the new word. The buses are on the 2-block pitch (bit i at z = 2i), so one `connect` joins q to the compact adder's a bus (bench `register-file-adder`).

| | 2 × 4 | 4 × 4 | 8 × 4 | 4 × 8 |
|---|---|---|---|---|
| Box, blocks | 18 × 19 × 18, 565 | 29 × 35 × 18, 1,412 | 41 × 67 × 18, 3,354 | 29 × 35 × 26, 2,324 |
| d → q (the top register, read while written) | 24 | 40 | 72 | 40 |
| we → q | 34 / 36 | 50 / 52 | 82 / 84 | 50–54 |
| ra → q | 18–24 | 34–40 | 66–72 | 34–42 |
| Settles after (analysis) | 44 | 70 | 112 | 72 |

All delays in game ticks, declared from the game tables and measured equal on mc-tick and Fabric. How it works:

- **Registers.** One `register(n)` per word, stacked 8 rows apart: register r stands at (1, 8r, 0). Each register's hold lines lie 8 rows tall, so the stack has no gaps.
- **Write data.** Per bit a torch tower at x = -1 in the bit's plane. Its blocks alternate between d and NOT d every 2 rows, so every 4 rows (and every register row) a block carries d. A repeater copies it into the register's d block. The bus port `d` is the bottom block of each tower. d reaches register r after 2 + 8r game ticks.
- **Read.** Per register and bit, the register's q powers a block; a torch on it gives NOT q into a dust that powers a block X. X is also the support under a dust line along z that carries kill_r = NOT (ra = r) through every plane of register r. A torch on X gives NOT (NOT q OR kill_r) = q AND selected. Per bit, a torch tower at x = 15 ORs the registers: each AND torch feeds a d-polarity block of it. A repeater gives q at the top, east. An 8-bit kill line gets a repeater in an odd plane (`killLineRepeaters`).
- **Address decoders** (`registerFileWriteDecoder`, `registerFileReadDecoder`), north of the registers. Each address bit climbs two torch towers: one carries a_j, the other (fed through a wall torch and a dust from the first one's bottom block) NOT a_j, on the rows where the registers need them. Per register, an OR chain of blocks and repeaters taps the literals that do not match it, like the barrel ROM's decoder. The read chain ends in the block that starts kill_r. The write chain also taps a tower of NOT we; a torch on its end is we_r = NOR(NOT we, mismatches), and a dust carries it into register r's we block. The dust powers the we block only weakly: a strongly powered we block would power the hold line of the register below it.

**Hold rule.** Set d and wa while we is off. Do not change them in the step in which we rises or falls, and do not change wa while we is on. After we falls, keep d unchanged for the we → register path plus the register's 8 game ticks (the timing analysis of we → q includes the path). The bench `registerFileSequence(k, n)` obeys the rule; its unit test checks it.

The bench checks q against `registerFileModel`, which replays every write so far: the reference gets the inputs of all earlier steps (`history`). [`packages/logic/src/benches/register-file.ts`](../packages/logic/src/benches/register-file.ts) is the template (4 × 4).

## Barrel ROM

`barrelRom(words)` ([`rom.ts`](../packages/logic/src/rom.ts)) stores 2, 4, 8 or 16 words of 4 bits, one barrel per word. Each barrel holds the fewest items for which a comparator reads the word as signal strength. `barrelFill(value, item)` computes the count from the game's formula (`containerSignal` in `@redstack/mechanics`). The count depends only on the item's stack size: a barrel reads 15 when every slot holds a full stack, and each slot adds count / stack size. So the default filler is an unstackable item, the wooden shovel: 1 item reads 1, 2 read 2, 14 read 8 and 27 read 15 (64-stack cobblestone needs 1, 124, 864 and 1,728). Every strength 0–15 once takes 210 shovels against 12,967 cobblestone. Every barrel carries a note with its count. Ports: `a0`… (address, bit 0 first) and `b0`…`b3` (the word).

| | 4 words | 16 words |
|---|---|---|
| Box, blocks | 10 × 4 × 43, 250 blocks (was 21 × 5 × 43, 402) | 10 × 4 × 68, 520 blocks (was 45 × 9 × 73, 2,072) |
| Address change → word settled: analysis; measured on mc-tick and Fabric | 82; 74 (was 70; 66) | 114; 104 (was 106; 98) |
| Items: wooden shovels (the strength decoder's 6 constant barrels take 73) | 130 (was 8,027 cobblestone) | 283 (was 17,414 cobblestone; every strength 0–15 once) |

How it works:

- **Core.** Words lie 2 blocks apart along z, all at y = 0. Each barrel is read by a subtracting comparator C. Even words have the barrel at x = 0 and C facing east; odd words have the barrel at x = 4 and C facing west. Both power the block K at x = 2. A chain of comparators along x = 2 (one per word) carries the strongest word that is not killed. A repeater points into C's side from its own word's second plane. Its back, the *kill port*, lies in the next word's plane, where that word has nothing at that x. When the kill port is on, the word reads 0. Alternating the barrels between x = 0 and x = 4 is what gives every C a side of its own on the 2-block pitch.
- **Lines (`romLine`): the address as a signal strength.** The west side kills the even words, the east side the odd words. Each side has one line along z, one block outside the barrels. It carries a signal strength x and loses 2 per word: a comparator beside each barrel passes the value on unchanged, and the 3 dust after it lose 1 each. Word j of a side reads x_j = max(0, x_0 − 2j). Two parts per word decide whether it lives:
  - A repeater reads the line one dust after the word's value (x_j − 1) and points into the kill port. It kills the words with x_j ≥ 2: the ones before the address.
  - A comparator reads the block under the line (x_j) and powers the support block of the word's side repeater. A torch hangs on that block, under the kill port. It kills the words with x_j = 0: the ones after the address.

  So only the word with x_j = 1 lives. The east line is the west line mirrored about x = 2 and moved 2 blocks south, like the barrels.
- **Address head (`romHead`).** A chain of subtracting comparators north of word 0 computes U = 15 − 2·¬a1 − 4·¬a2 − 8·¬a3 = 1 + 2·(address >> 1). It starts at a redstone block. Each stage subtracts a gate comparator that reads a composter at level 2, 4 or 8. The stage's address bit cancels the weight through a repeater into the gate's side. A ROM with fewer address bits always subtracts the missing weights. The west line starts with U − 15·a0: a subtracting comparator with a0 at its side. The east line starts with U − 15·¬a0: a torch on the a0 input, and dust under the head to the east gate. Composters keep their level as block state, so the weights need no items. The inputs are blocks on the west face.
- **Strength → bits (`analogToBinary`).** Three stages, for k = 3, 2, 1: T = J − (2^k − 1) (a subtracting comparator with a constant barrel at its side) gives b_k. A gate comparator G reads 15 from a block that b_k powers and subtracts the constant 15 − 2^k, so it gives 2^k while b_k is on. The remainder R = J − G goes on to the next stage. b0 is the last remainder. The constants are barrels too.
- **No container behind a read block.** A comparator that reads a block with less than 15 reads a container behind that block instead. Every block that a comparator reads (K, J) has no barrel behind it.

Delays: the address bit through its repeater, its gate and the rest of the subtract chain (2 game ticks per comparator; the east line has 6 relay comparators more), 2 per word along the line, the line's repeater (2) or comparator and torch (4), the kill repeater and C, one comparator per word to the end of the chain, two copy comparators, and each decoder stage (6 to 14 game ticks). The output bits glitch while the old word fades and the new one arrives. Read them after they settle.

[`packages/logic/src/benches/barrel-rom.ts`](../packages/logic/src/benches/barrel-rom.ts) is the template: 16 words, every strength 0–15 once.

## Verilog through Yosys

`importYosys(json)` ([`yosys.ts`](../packages/logic/src/yosys.ts)) turns a module of a Yosys `write_json` netlist into a `Circuit`, which places and wires itself like any other. The design must be mapped to Yosys's single-bit cells:

```bash
yosys -p "read_verilog counter4.v; synth -top counter4; abc -g AND,NAND,OR,NOR,XOR,XNOR,MUX; opt_clean; write_json counter4.json"
```

| Yosys cell | Cells |
|---|---|
| `$_NOT_`, `$_AND_`, `$_OR_`, `$_XOR_` | `not`, `and`, `or`, `xor` |
| `$_NOR_` | `nor`: one torch on a wired OR |
| `$_NAND_`, `$_XNOR_` | `not(and)`, `not(xor)` |
| `$_MUX_` (Y = S ? B : A) | `or(and(A, not S), and(B, S))` |
| `$_BUF_` | `or` (a buffer) |
| `$_DFF_P_` | `dff`: the `Dff` cell |

Port bits become inputs and outputs, named after the port with the bit index for wider ports (`q[2]` → `q2`). Other cell types, constant bits, loops without a flip-flop, undriven nets and inout ports fail with a message that says what to do. `evaluateCircuit` computes a circuit's outputs and next flip-flop states in TypeScript, for tests.

**Circuits with flip-flops.** `component()` places the logic (everything but the flip-flops) as a circuit of its own, with each q as an input on its west side and each d as an output on its east side, so the logic's wires all run east. A column of `Dff` cells east of the logic takes d. A chain of `Fanout` cells under the column brings the clock to the last flip-flop first (2 game ticks of skew per flip-flop). Each q goes back to the logic's west side on a wire of its own, laid before the others. The flip-flops must share one clock, a circuit input that feeds nothing else.

The fixtures are in [`packages/logic/yosys`](../packages/logic/yosys): the Verilog source and the JSON of a 2:1 multiplexer with a NOR (`mux2`) and of a 4-bit counter (`counter4`). Yosys was not installed where they were made, so the JSON files are written by hand in the `write_json` format, as their `creator` field says. Run the command above to make them with Yosys. [`packages/logic/src/benches/yosys-netlists.ts`](../packages/logic/src/benches/yosys-netlists.ts) imports both and has their benches.

| Netlist | Cells | Box, blocks | Bench (mc-tick) |
|---|---|---|---|
| mux2 | 1 `$_MUX_`, 1 `$_NOR_` → 5 cells and fan-outs | 34 × 6 × 19, 331 blocks | 56 changes (all pairs): y 10 (s 10–12), z 8 game ticks = declared |
| counter4 | 6 gates, 4 `$_DFF_P_` | 107 × 9 × 34, 2,564 blocks | 36 clock changes: counts 0 … 15, wraps to 0, 1; clk → q0 18, q1 16, q2 14, q3 12 game ticks = declared |

Placing and wiring the counter takes about 8 s: the generic placement tries spacings and tie orders until every wire routes (18 tries for the logic, about 1 s), then lays the flip-flops' wires (about 7 s, most of it for the four q wires back to the logic's west side, each about 100 blocks long). The design is far larger than a hand-built counter. `yosys-netlists.ts` places its designs on first use, so loading the module does not wait for the router.

## Bus ports

`c.bus(name, refs)` makes one port of kind `bus` from children's signal ports, bit 0 first. Its cells are the bits' cells. `c.connect(x.port("out"), y.port("in"))` between two such buses connects them bit by bit: every bit keeps its own geometry check (`port-misaligned`) and its own timing path. A width mismatch is a `bus-width` error. A bus wired to a single signal port is a `port-kind` error. The timing findings name the bits `name[k]`.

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
- **sequence**: given vectors one after another, for sequential cells. The reference also receives the outputs from before the change and the inputs of every earlier step (for state that the outputs do not show, such as the words of a register file).
- **extra**: given transitions, such as the longest carry chains (`carryChains(n)`).
- **vectors** (with toggles): only these vectors are reached from all-zero and checked, instead of every vector. Above 16 inputs this is required: an 8-bit adder has 17 inputs. `adderVectors(n, count)` gives the edge cases (all ones, alternating bits, the ends of the carry chains) and `count` fixed pseudo-random vectors.

Every final level must equal the reference. Every output must settle within the analysed settle time. Every single-input delay must lie in the analysed range for that input → output pair. A mismatch fails with the input change, the expected level and the measured levels, tick by tick:

```
out after in=0 → in=1: expected 1, measured 0 (levels from tick 0: 1100000).
```

Run the benches with `redstack test packages/logic/dist/benches/logic-benches.js [name…] --backend mc-tick` (or `--backend fabric`). The module exports `benches`. [`packages/logic/src/benches/logic-benches.ts`](../packages/logic/src/benches/logic-benches.ts) has every standard bench.

- **mc-tick** runs once per sample from a fresh placement, in parallel, at about 10 ms per run. The 4-bit adder (559 input changes, 3,854 samples) takes 35 s.
- **Fabric** builds each bench once. Before each change it returns all levers to off. A `sequence` bench is built again for every change (`fresh`): it replays its steps from the start, and a design with state that the inputs do not set (a counter) would go on counting on the old placement. It flips levers with `setblock` (no player) and reads the probes after each `tick step 1`. A sample's tick is the game time that actually passed. The cells and small circuits take 2½ minutes. For all of them and for the 4-bit adder, the Fabric report equals the mc-tick report: the same delays, the same settle times and the same glitch traces, tick by tick.
- **Saved state.** Fabric places every block with its saved state, as a schematic paste does. A repeater keeps its saved `powered` state until a neighbour changes; it does not look at its input when it is placed. mc-tick settles every block after placement. So a design must be saved in its state at rest (all inputs off), or Fabric and a pasted schematic start from another state than mc-tick. `restStateMismatches(bench, tracer)` lists the torches and diodes saved otherwise ([register file](experiments/logic-cells.md#register-file-decoders-saved-off-their-rest-state-fabric-2026-12-13)).

## Not done on purpose

- **No logic synthesis of our own.** Yosys does it (`importYosys`): every cell of its netlist becomes one or a few of our cells, placed and wired by the generic placement. That is far from hand-built size: the imported 4-bit counter is about 100 blocks long.
- **No optimisation of placement or routing beyond what routes.** The generic placement spreads out (a 2 → 4 decoder covers 30 × 30 blocks).

## Limits

- **The gate adder is not compact.** Its full-adder slice is about 40 × 20 blocks and the carry takes 12 ticks per bit. Use `compactAdder` (2-block pitch, 2 ticks per bit). The compact slice is still longer than the best community designs (2 × 6 × 11 blocks with a 2-tick carry): it spends 9 columns on each of its two XNOR units.
- **Routing is the fragile part.** Wired ORs with many inputs, and nets that must cross, need wider spacing. A circuit that finds no route at any spacing fails with `wire-failed` at the stuck wire.
- **The barrel ROM reads slowly.** A 16-word read takes 114 game ticks. They come from the address head and the line (2 game ticks per comparator), the word chain (one comparator per word) and the strength decoder (up to 14 game ticks per stage). Small ROMs keep the full three-stage head: 4 words take 82 game ticks.
- **Wires only.** `c.wire` lays dust and repeaters. It does not lay observer chains or vertical torch towers for logic yet.
- **Fabric benches are slow.** Each sample costs a `tick step` and one command per probe. The 4-bit adder (3,854 samples) takes about 15 minutes. Confirm on Fabric. Iterate on mc-tick.
