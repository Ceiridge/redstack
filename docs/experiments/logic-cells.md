# Logic cells: delays and the wrong turns

**Question.** Do the logic cells compute their truth tables? Do their measured delays equal the delays from the game tables? Does the timing analysis of composed circuits predict the measured settle time?

**Setup.** The testbench (`packages/logic/src/testbench.ts`) puts a lever on a block at every input and an iron trapdoor at every output. The wire router connects them. Every input change is traced at every game tick:

- **mc-tick:** one run per sample from a fresh placement.
- **Fabric:** one build per bench. The levers return to off before each change, are flipped with `setblock`, and the probes are read with `execute if block` after each `tick step 1`.

Run it with `redstack test examples/dist/logic-benches.js --backend mc-tick|fabric` and with `redstack test examples/dist/four-bit-adder.js --backend …`.

**Result.** On both backends, every output equals the reference after every traced change. Every measured single-input delay equals the declared delay. The Fabric reports equal the mc-tick reports, glitch traces included.

| Cell or circuit | Changes traced | Declared → measured (game ticks) |
|---|---|---|
| Not, Or, Fanout | 2–12 | 2 → 2 |
| And | 12 | 4 → 4 |
| Xor (comparators) | 12 | 6 → 6 |
| Latch | 12-step sequence | d 2 → 2, hold released 4 → 4 |
| half adder | 12 | sum 8, carry 6 → same |
| full adder | 56 | sum 18 (cin 12), cout 10–18 → same, both ends of the range seen |
| decoder 2 → 4 | 12 | 8–14 → same |
| ROM 4 × 2 | 12 | 12–16 → same |
| 4-bit ripple adder | 559 (all 512 vectors settled, toggles, carry chains) | s3 settles 54 → 54; cin → s3 50 → 50; cout 52 → 52 |

The adder's 16 glitches are the reconvergent paths that the analysis warns about. When a0 falls in 1111 + 1111 + 1, s1 reads `…1111 000000 1111…`: it drops at tick 24 and comes back at tick 30. Its two paths from a0 are 24 and 30 ticks.

## Wrong turns

1. **A full adder's carry stayed 0 on mc-tick** in every case where it should have come from a0 ⊕ b0 and cin. Printing every torch and repeater state at tick 40 showed the cause:
   - The AND torch had turned off.
   - The OR's repeater stayed off.
   - The wire from the AND ended as dust on a block *beside* the OR's input block.

   The wire router accepts that ending for droppers, which a powered block beside them activates. For a plain block that a repeater reads, it does nothing. Now the router accepts it only for mechanisms (`targetActivated` in `wiring.ts`).
2. **A decoder measured 4 ticks for a 10-tick path, and its y0 started at 0.** The first change was traced from the moment of placement, before the torches had settled. Every traced change now starts after the design has run for its settle time plus a margin.
3. **Routing, not logic, was the hard part.** With a Fanout's three outputs handed out in a fixed order, its north output went to the southmost reader and crossed the others. Some decoders found no route at any spacing. Two changes made every bench route:
   - Readers now get the driver's outputs in row order.
   - A wire may bridge foreign dust on a support. A block powered weakly from above leaves the dust under it alone.
4. **The tiled adder's carry crossed the next bit's a and b wires.** The carry input sat at the bottom of the slice. With the carry input first (top row) and the slices on a staircase, the carry wire is short.
5. **A 4-bit adder bench did not build on Fabric** ("Could not set the block"). The test area of a 190-block-wide design is larger than the 1,000,000 blocks one `fill` may change. The fill failed with a message that names no error word, so the old build stayed. The area is now cleared in slices.
6. **Fabric's glitch started one tick earlier than mc-tick's.** In the adder, s1 dipped at tick 23 instead of 24, an odd tick where every delay is even. Listing the sampled ticks explained it: every odd tick was missing. On 26.3, `tick sprint 1` on a frozen game runs two ticks even with nobody online, so each even tick was read twice. `tick step 1` runs exactly one tick (game time +1, checked over RCON). The Fabric tracer now steps. With stepping, all 10 small benches and the adder give reports equal to mc-tick's.

## Compact adder on a 2-block pitch

**Question.** Can a full-adder slice tile on the community's 2-block pitch with a fast carry, built from the same characterised parts? What do its delays measure?

**Setup.** `compactAdder(n)` (`packages/logic/src/compact.ts`) on the same testbench: `compact-full-adder` (one slice, every vector to every other), `compact-adder-4` (all 512 vectors, every input toggled, the carry chains) and `compact-adder-8` (17 inputs: every input toggled from 5 start vectors, the edge cases and 200 fixed pseudo-random vectors from `adderVectors`, the carry chains: 301 input changes). The slice was drawn and checked in a scratch lab on mc-tick first, then moved into the package unchanged.

**Result.**

| Bench | mc-tick | Fabric |
|---|---|---|
| compact-full-adder | pass: carry in → out 2, a → out 8–10, carry in → sum 12, a → sum 18 = declared | same, tick by tick |
| compact-adder-4 | pass, settles after 26 (declared 26); carry in → carry out 8 | the same report, line by line (glitch traces included) |
| compact-adder-8 | pass, settles after 34 (declared 34) | the same report, line by line (3,858 samples, about 15 minutes) |
| bus-adder-4 (b through a `bufferRow` joined by one bus `connect`) | pass, all 512 vectors, settles after 26 (analysis 30: b0 → s3 through the buffer; no traced toggle of b0 carries into s3, so the traces never see it) | pass, settles after 26 |

The gate adder needs 54 game ticks for 4 bits; the compact one 26. One slice has 127 blocks in a 19 × 11 × 2 box per bit, against 537 blocks in 43 × 6 × 21 for the gate slice.

### Why the slice looks the way it does

On a 2-block pitch every cell of the second plane (z = 1) touches the first plane of its own slice (z = 0) and of the next slice (z = 2), which holds the same element shifted by one bit. Three consequences decided the design:

1. **Comparators facing x have no side input of their own.** The side cells are shared with the neighbour's identical comparator: dust there feeds both; a repeater pointing into one side reads its back from the neighbour's comparator, which outputs nothing sideways. So a comparator XOR (the `Xor` cell) cannot tile. The only comparator with private side inputs faces z, and a z-facing comparator always reads the previous slice and powers the next: exactly the carry chain.
2. **Repeater locks do not tile either.** The lock repeater must point into the data repeater's side (along z), so its back is the neighbour's data repeater. A 2-pitch register needs bits that alternate in height (odd bits 2 rows higher, so each lock repeater's back is free). Not built yet.
3. **The two planes share one grid for dust.** Dust may not stand beside dust, a torch or a strongly powered block in the other plane at the same (x, y), and it joins dust one row higher or lower in the other plane unless a solid block covers the lower one. So both planes together are one routing layer; crossings are a dust line beside a repeater in the other plane, or a torch ("via") on the other plane's block. An XNOR with both inputs on the west and its output on the east is not planar (it contains K3,3), so the slice needs such crossings. The XNOR unit gets them for free: the torches on the input blocks' z faces form the NAND in the other plane.

### Wrong turns

1. **The carry node was always on.** The generate torch of slice i hangs under slice i + 1's carry node, so it belongs to slice i, placed at z = 2. A first draft placed it in every slice at z = 0 as well: in bit 0 it hung on nothing, stayed lit and powered the carry in. Every output with a or b set read carry out = 1.
2. **A carry tap latched the carry.** Dust beside the carry node N picked up the carry for the sum, but dust beside a block also points into it: N powered the dust, the dust powered N, and the carry stayed on once set. The sum now takes NOT carry from a torch on top of N (a torch cannot feed back) and inverts once more in the second unit.
3. **The XNOR net powered the generate block.** The dust that joins AND and NOR started beside the AND block, which therefore was powered whenever kill was on. The torch under the carry comparator's block (NOT G) went off, the generate torch came on: carry out = 1 for a = b = 0. A repeater between the AND block and the net fixed it.
4. **The testbench could not wire the 4-bit adder.** Pins counted as taken per column (x, z), so the b pin (3 rows above the a pin) moved 2 blocks south into the next bit's column, and the wire found no route. Pins now take their two cells only.

## Register on the 2-block pitch

**Question.** Can a repeater-lock register tile on the adder's 2-block pitch, with all d ports and all q ports at one height? Do its delays measure as declared?

**Setup.** `register(n)` (`packages/logic/src/register.ts`) on the testbench with a `sequence` (`registerSequence(n)`): for 7 values (all ones, alternating bits, their complement, zero and 3 fixed pseudo-random values) set d with `we` off, write (`we` on), hold (`we` off), then change d under hold. Then, with `we` on, toggle every d bit alone twice, and hold again. d never changes in the same step as a falling `we`. Benches `register-1` (14 steps), `register-4` (36 steps) and `register-8` (48 steps, a repeater in each hold line).

**Result (mc-tick).**

| Bench | d → q | we → q | Settles after (analysis) |
|---|---|---|---|
| register-1 | 8 → 8 | 12 → 12 | 12 (12) |
| register-4 | 8 → 8 on every bit | low bits 12 → 12, high bits 14 → 14 | 14 (14) |
| register-8 | 8 → 8 on every bit | 12, 14, and 16 → 16 for bits 5 and 7 (behind the top line's repeater) | 16 (16) |

Every output equals the reference after every step: held values stay when d changes under hold, and written values appear. Fabric (2026-12-13): the same reports for all four benches ([Fabric confirmation](#fabric-confirmation-2026-12-13)).

### How the layout was found

The register was drawn on paper against the plane rules of the compact adder and passed on mc-tick at the first run. The ideas that did not work on paper:

1. **One hold line along x = 1.** The lock repeaters, the data repeaters and their supports fill the column x = 1 in every plane between y = −1 and y = 2. A line along z needs a free (x, y) in every plane.
2. **Dust beside L's back block, fed from the side.** Dust powers a block only if it points into it. Dust with one connection along x points along x, not along z, and a plain block makes no connection. So the dust that powers L's back must run towards it along x: (2, 0) → (1, 0), fed from a staircase.
3. **A repeater in front of L's back.** Its own back is again in the next bit's plane, at the height of that bit's data repeater: the same conflict one block further.
4. **Ports at alternating heights.** The simplest bits store at y = 0 and y = 2 with their ports at the same heights. Such a bus does not line up with the adder's or a buffer row's. The high bit now goes up through a torch on its d block and comes down through a torch and a dust staircase. Two inversions cancel, and d → q is 8 game ticks on both kinds of bit (the low bit's last repeater is set to 3 for that).
5. **A hold line that ripples from bit to bit.** A high bit's hold can come from the next low bit's hold through two torches. But each pair of bits would add 4 game ticks, so the lines run straight and are refreshed only where their strength runs out.

## Register file

**Question.** Can k registers from `register(n)` share one write port and one read port with both data buses on the 2-block pitch, built without the wire router? Do its delays measure as declared?

**Setup.** `registerFile(k, n)` (`packages/logic/src/regfile.ts`) on the testbench with a `sequence` from `registerFileSequence(k, n)`: every register written with its own word (all ones, alternating bits, the complement, zero, pseudo-random), every register read back while d and wa change with we off (nothing may be written), register 1 rewritten with zero and with all ones and every register read after each, the last register read while it is written (every d bit toggled alone), and a write address change with we off. The reference is `registerFileModel`, which replays the writes of all earlier steps: the testbench now passes the earlier inputs to the reference (`history`; unit test in `regfile.test.ts`).

**Result (mc-tick).**

| Bench | Steps | Settles after (analysis) | Single-input delays = declared |
|---|---|---|---|
| register-file-2x1 | 24 | 34 (42) | d0 → q0 24, we → q0 34, ra0 → q0 18 |
| register-file-2x4 | 27 | 36 (44) | d → q 24, we → q 34 / 36, ra0 → q 18 |
| register-file-4x4 | 39 | 52 (70) | d → q 40, we → q 50 / 52, ra0 → q 34 |
| register-file-8x4 | 63 | 94 (112) | d → q 72, we → q 82 / 84, ra0 → q 66–72 |
| register-file-4x8 | 43 | 54 (72) | d → q 40, we → q 50–54 (bit 5 and 7 behind the register's line repeater), ra0 → q7 36 (behind the kill line's repeater) |
| register-file-adder (2 × 4, q on the compact adder's a bus) | 27 | 54 (68) | d → s 42, we → s 52–54, ra0 → s 36 |

Every output equals the model after every step. The analysis is higher than the measured settle time because its slowest path (wa through the bottom register's we and up the whole OR tower) is never one single change. The glitches are on read address changes: for 2 ticks no register or two registers are selected. Fabric (2026-12-13): the same reports for 2 × 4, 4 × 4 and the adder bench, after the decoders were saved at rest ([Fabric confirmation](#fabric-confirmation-2026-12-13)).

### How the layout was found

1. **Stack, do not line up.** Registers side by side along x put one register's q where the next one's d is, and a d line along x cannot branch down in its own plane (a dust staircase would run under the line). Stacked registers need the data to climb instead.
2. **Torch towers carry levels up.** A dust staircase in one plane cannot turn back, so it costs a column per row. A torch tower climbs in place: 1 game tick per row, inverting every 2 rows. With registers 8 rows apart (a multiple of 4), every register row has a block with the tower's own polarity.
3. **Select with a line through every plane.** A comparator facing x cannot gate a bit on the pitch (its sides are shared with the neighbour bit). The read select is the same for every bit of a register, though, so it can be one dust line along z through both planes. The block under the line in each bit's plane is an AND input: the line powers it weakly from above, NOT q from the side, and a torch on it is the AND. A block above the NOT q dust keeps it from climbing onto the line.
4. **we fed through a dust, not a repeater** (on paper). A repeater would power register r's we block strongly, and the top hold line of register r − 1 runs under that block: it would turn on with we_r. A dust powers the we block weakly, which the register's torch reads and the hold line ignores.
5. **The reference sees the history** (on paper). The testbench recomputes each case's expected outputs from that case's own steps, so a model with state in a closure would mix the cases. The reference now gets the earlier inputs, and `registerFileModel` replays them.

### Wrong turns

1. **A generic decoder with routed wires.** The first version decoded the addresses with `circuit(...).component()` and let the router take each output to its register. For 4 registers the write decoder (a wired NOR of NOT we and two literals) found no route at any spacing. Split into an OR and a NOR it routed, but its wire to the top register's we block (21 rows up) found no route within 400,000 router nodes. The decoders are now hand-made towers and OR chains, like the barrel ROM's, and the file has no routed wire.
2. **One tower per address bit** (found while drawing the decoder). A tower has one fixed polarity on the rows 8 apart where the registers need a literal, and a register needs a_j or NOT a_j depending on its number. A second tower per bit, fed from the first one's bottom block through a wall torch and a dust, gives the other literal on the same rows.

## Barrel ROM

**Question.** Do barrels filled by the game's formula give the intended signal strengths? Does a ROM that gates them on the 2-block pitch and decodes the strength into bits read every address correctly, within its declared delays?

**Setup.** `barrelRom(words)` (`packages/logic/src/rom.ts`) on the testbench with every address change traced tick by tick (all pairs): `barrel-rom-4` (the first 4 words) and `barrel-rom-16` (16 words holding every strength 0–15 once: 5, 12, 0, 15, 9, 3, 14, 6, 1, 10, 7, 13, 2, 8, 11, 4). The barrels hold unstackable wooden shovels (first runs: 64-stack cobblestone); the counts come from `barrelFill`, which follows `AbstractContainerMenu.getRedstoneSignalFromContainer` in the 26.3 bytecode (float sum of count / stack size, divided by the slots, `Mth.lerpDiscrete(f, 0, 15)`).

**Result (mc-tick).**

| Bench | Address changes | Settles after (analysis) | Single-bit delays |
|---|---|---|---|
| barrel-rom-4, literal-line decoder | 12 (all pairs) | 66 (70) | a0 → b0 38–66 (declared 38–68), a1 → b2 36 (34–44) |
| barrel-rom-16, literal-line decoder | 240 (all pairs), 26,640 samples | 98 (106) | every measured range inside the declared one; a3 → b0 72–90 (60–106) |
| barrel-rom-4, analog decoder | 12 (all pairs), 1,044 samples | 74 (82) | a0 → b0 48–74 (40–74), a1 → b2 36 (34–56) |
| barrel-rom-16, analog decoder | 240 (all pairs), 28,560 samples | 104 (114) | every measured range inside the declared one; a3 → b0 70–90 (64–114) |

Every output equals the word after every change, so all 16 strengths decode to the right bits. The outputs glitch on most changes (588 traces in the 16-word bench): the old word fades through the chain while the new one arrives. Fabric (2026-12-13): the same reports for `barrel-rom-4`, `barrel-rom-16` and `barrel-rom`, the 549 glitch traces of 16 words included ([Fabric confirmation](#fabric-confirmation-2026-12-13)).

### A smaller decoder and fewer items

The literal-line decoder and its address head took 1,835 of the 2,072 blocks of 16 words: each side had 2k − 1 lines along the whole ROM, 3 blocks apart, and an OR chain across all of them in every kill plane. The analog decoder replaces them with one line per side that carries the address as a signal strength (docs/LOGIC.md). The core and the strength decoder did not change.

| 16 words | Literal lines | Analog line |
|---|---|---|
| Decoders and head, blocks | 764 + 791 + 280 = 1,835 | 100 + 100 + 83 = 283 |
| ROM, box and blocks | 45 × 9 × 73, 2,072 | 10 × 4 × 68, 520 |
| Read, analysis (measured) | 106 (98) | 114 (104) |

The items: a container's comparator signal depends only on count / stack size per slot, so any 64-stack item needs the same count and an unstackable one the fewest (27 fill a barrel). For the 16 strengths 0–15 once:

| Filler | Barrel (27 slots) | Dropper (9) | Hopper (5) |
|---|---|---|---|
| 64-stack | 12,967 | 4,327 | 2,407 |
| 16-stack | 3,247 | 1,087 | 607 |
| unstackable | 210 | 75, but 6 strengths unreachable | 45, but 10 strengths unreachable |

Barrels with wooden shovels need the fewest items and reach every strength exactly. The 16-word ROM now holds 283 items (210 in the words, 73 in the strength decoder's 6 constant barrels) instead of 17,414 cobblestone. The head's weights are composters at levels 2, 4 and 8: their level is block state, so they hold no items.

#### Wrong turns

1. **mc-tick was thought to count every item as stacking to 64.** The note in its inventory module says so, but its comparator reads go through a stack-size table (`max_stack` in vanilla.rs: unstackables, 16-stack items, 64 otherwise). A 4-word ROM filled with snowballs (16) and one filled with wooden shovels (1) both passed `barrel-rom-4`; with counts read as 64-stack, word 5 would have read 2.
2. **A one-line decoder cannot hold 16 words.** A word is alive at line value 1, and the words before it need at least 2, so 16 words need 17 levels. Two lines (one per side) with 8 words each, losing 2 per word, fit into 1–15.
3. **One threshold per word is not enough.** A repeater kills the words before the address (x ≥ 2), but the words after it read 0, and only an inverter turns 0 into a kill: the torch under the kill port, on a block that a comparator reading the line powers. That block is the side repeater's support, the one free block next to the kill port.
4. **A dust tap would have fed the line from the kill port.** The first draft on paper reached the kill port with dust from the line. When the torch under the kill port powered it strongly, the dust took 15 and fed it back into the line, which would then read too high for every later word. The tap is a repeater.
5. **The east value passed a dust next to the chain's first block.** The relay from the head to the east line had one dust at (2,0,−1), beside K of word 0, which word 0's comparator powers strongly. When word 0 was alive with 5, the east line started at 5 instead of 1 and kept the next word dead for 6 game ticks: `barrel-rom-4` measured a0 → b3 40 against 34 declared. A comparator there fixed it; dust beside a strongly powered block takes its level, whether it points at it or not.

### How the layout was found

The ROM passed on mc-tick at its first run. The decisions on paper:

1. **Every comparator needs a side of its own.** On the 2-block pitch a comparator facing x shares its side cells with the neighbouring word's comparator (the problem of the compact adder and the register). With the barrels alternating between x = 0 and x = 4, the comparators alternate between x = 1 and x = 3, both feed the chain at x = 2, and each side repeater's back lies in the next word's plane at an x that word does not use.
2. **A dust tap cannot pick one of two lines.** In a kill plane the chain must take some lines and pass others. A line that sits on the chain's block as dust powers it; as a repeater it does not. So a line changes between dust and repeater from plane to plane, and its repeaters refresh it.
3. **A comparator reads a container behind the block it reads.** The first drafts of the strength decoder put constant barrels north and south of the chain. A comparator reading the chain's block J from the south would have read the barrel north of J whenever J carried less than 15. All decoder stages now lie on the north side, and the cells south of the chain stay empty.
4. **Probes east.** The testbench puts a probe east of every output. With the decoder stages alternating north and south, half the bits left on the west side, where the bench could not wire them. With all stages on one side and the decoder turned so that its north is the ROM's east, every bit leaves on the east.
5. **The first decoder stage met the last kill port.** Its constant barrel landed on the last odd word's kill port. A second copy comparator at the end of the chain moves the decoder 2 blocks south (2 game ticks).

## Verilog through Yosys

**Question.** Do Yosys netlists mapped onto our cells compute what the Verilog says, combinational and with flip-flops, and do their delays measure as declared?

**Setup.** `importYosys` (`packages/logic/src/yosys.ts`) on the fixtures in `examples/yosys`: `mux2` (one `$_MUX_`, one `$_NOR_`) and `counter4` (`$_NOT_`, `$_XOR_` ×2, `$_AND_`, `$_NAND_`, `$_XNOR_`, four `$_DFF_P_`). Yosys was not installed, so the JSON files are hand-written in the `write_json` format (their `creator` field says so). Benches in `examples/src/yosys-netlists.ts`: `yosys-mux2` (all pairs) and `yosys-counter4` (clk on and off 18 times, 40 game ticks of margin so the next state settles between edges). The `Dff` cell has its own bench (`dff`, 14 steps).

**Result (mc-tick).**

| Bench | Result |
|---|---|
| dff | pass: clk → out 8 = declared; takes 1 and 0 on rising edges, ignores d without an edge |
| yosys-mux2 | pass: 56 changes, y 10 (s 10–12), z 8 = declared |
| yosys-counter4 | pass: 0 … 15, 0, 1; clk → q0 18, q1 16, q2 14, q3 12 = declared (the clock reaches the last flip-flop first, 2 game ticks per fan-out) |

Fabric (2026-12-13): the same reports for all three; the counter after a fix to the Fabric tracer ([Fabric confirmation](#fabric-confirmation-2026-12-13)).

### Wrong turns

1. **The counter's q stayed 0 on every edge.** A 1-bit toggle flip-flop showed the same. Tracing the cells tick by tick showed the clock fan-out on, the flip-flop's clock repeater off. The router had climbed 3 blocks to the flip-flop's clock block and ended with a stair beside it. It treated dust that arrives by a stair as a cross. Dust with one connection is a line along it, so that dust pointed past the block. The router now accepts a stair as the last step only when it heads into the target (test in `wiring.test.ts`); the adders' benches route and pass as before.
2. **Routing the counter as one circuit took 7 minutes and failed.** With the flip-flops in the first column, every next-state wire ran back west through the logic. Now the logic is a circuit of its own (q in on the west, d out on the east), and the flip-flops stand east of it.
3. **Buffered clocks inside the logic did not route.** Four clock outputs more on the logic's east side left no room. The clock now runs through a chain of fan-out cells under the flip-flop column.
4. **The same logic routed in one gate order and not in another.** Two cells that want the same row in a column were placed in creation order, and the importer creates gates in another order than code does. When no spacing routes, the placement now tries again with such ties broken the other way.
5. **A q read once entered the logic deep inside.** A circuit input with one reader is that reader's input block, and q3's reader sat in the fourth column. Such a q now gets a buffer, which sits in the first column.
6. **Fan-out cells of one net got the same id** (`clk'`), which the component builder refuses. The second and later ones are numbered.
7. **Placing the counter took 65 s.** A CPU profile put all of it in the wire router: 29 s in the logic's 18 spacing tries (306 wires, 475,000 search nodes) and 39 s in the four q wires back to the logic (500,000 nodes, up to 200,000 for one wire). A node cost 60–80 µs, because every expanded node rebuilt the string-keyed cell sets of its whole path, asked the world about the same cells again and again, and checked each of its up to 16 moves from scratch. Now each world lookup is made once per cell and wire (cells are small numbers on a grid of the search box), the path's cells are marked incrementally, the checks that do not depend on the next cell run once per node, and a spacing try stops at its first wire without a route. The router expands the same nodes in the same order: every placed design is block for block the same (compared by a hash of the block list for mux2, the full adder, the decoder, the ROM, the 4-bit ripple adder and counter4). Times: counter4 65 s → 8 s, decoder and ROM 5 s → 0.3 s.
   A tie-break that expands deeper nodes first among equal costs needed 3 times fewer nodes for the long q wires, but it picks other wires among the equally short ones, in the farms too. It is not used: the game-tested wires stay as they are.

## Horizon cross-check

**Question.** Does Horizon (docs/experiments/horizon-backend.md) give the same tick-by-tick reports as mc-tick, so that it can stand in while Fabric is busy?

**Setup.** `redstack test examples/dist/logic-benches.js <bench> --backend horizon --parallel 2` on two pool servers, then the same benches on mc-tick, and the two reports compared line by line.

| Bench | Horizon | Same report as mc-tick |
|---|---|---|
| compact-full-adder, dff | pass | yes, glitch traces included |
| register-1, register-4, register-8, register-adder-4 | pass, settle 12, 14, 16, 32 (analysis 12, 14, 16, 38) | yes |
| barrel-rom-4 (wooden shovels) | pass, settle 74 (analysis 82) | yes |
| register-file-2x4 | pass, settle 36 (analysis 44) | all lines but one: Horizon lists 4 glitches, mc-tick 6. In one read-address change mc-tick shows a 6-tick dip on q1 and q3 that Horizon does not. Final levels and delays are equal. Cause: repeaters saved off their rest state (below); fixed. |

The six benches took 12 minutes on two servers. Horizon is the first run with real stack sizes for the barrel ROM. Fabric is still needed for `game-tested`.

## Fabric confirmation (2026-12-13)

**Question.** Do the register, register file, barrel ROM, flip-flop, Yosys netlists and the earlier benches give on Fabric the reports they give on mc-tick (and Horizon)?

**Setup.** Up to three Fabric 26.3 + Carpet servers of their own (copies of the test server's files, own folders and ports), one bench at a time per server: `redstack test examples/dist/logic-benches.js <bench> --backend fabric`, and the example modules `four-bit-register`, `register-file`, `barrel-rom`, `yosys-netlists`, `four-bit-adder`. The same benches on mc-tick, and the two reports compared field by field: pass, settle time, every input → output delay range and every glitch trace. The sequence benches ran again after the tracer fix below (a fresh placement per case); the table gives those runs.

| Bench | Fabric | mc-tick | Horizon | Verdict |
|---|---|---|---|---|
| not, or, fanout, and, xor, latch | pass, settle 2, 2, 2, 4, 6, 4 | the same | – | same report |
| dff | pass, settle 8, 0 glitches | the same | pass | same report |
| half-adder, full-adder | pass, settle 8, 18; 0 and 22 glitches | the same | – | same report |
| decoder, rom | pass, settle 14, 16; 0 and 3 glitches | the same | – | same report |
| ripple-adder-4, `four-bit-adder` | pass, 559 changes, settle 54, 16 glitches | the same | – | same report |
| compact-full-adder, compact-adder-4 | pass, settle 18, 26; 20 and 0 glitches | the same | pass (compact-full-adder) | same report |
| bus-adder-4 | pass, 556 changes, settle 26 (analysis 30) | the same | – | same report |
| register-1, register-4, register-8, `four-bit-register` | pass, settle 12, 14, 16, 14 | the same | settle 12, 14, 16 | same report |
| register-adder-4 | pass, settle 32 (analysis 38) | the same | settle 32 | same report |
| barrel-rom-4 | pass, settle 74 (analysis 82), 15 glitches | the same | settle 74 | same report |
| barrel-rom-16, `barrel-rom` | pass, 240 changes, 28,560 samples, settle 104 (analysis 114), 549 glitches | the same | – | same report |
| register-file-2x4 | first: pass, 4 glitches. After the fix: pass, settle 36 (analysis 44), 6 glitches | pass, 6 glitches | pass, 4 glitches | same report after the fix (below) |
| register-file-4x4, `register-file` | pass, settle 52 (analysis 70), 14 glitches | the same | – | same report (before and after the fix) |
| register-file-adder | first: 4 glitches. After the fix: pass, settle 54 (analysis 68), 6 glitches | pass, 6 glitches | – | same report after the fix |
| yosys-mux2 | pass, settle 12, 4 glitches | the same | – | same report |
| yosys-counter4 | first: FAIL, 61 wrong final levels. After the tracer fix: pass, 0 … 15, 0, 1, settle 18 | pass | – | same report after the fix (below) |

Every delay range is the same on both backends, so the declared delays hold on vanilla too. Two differences had causes outside the cells:

1. The register file's decoders were saved off their state at rest (next section). Fixed in the design.
2. The Fabric tracer reused one placement for all cases of a sequence. A counter kept counting ([below](#the-counter-on-fabric-a-sequence-needs-a-fresh-placement-2026-12-13)). Fixed in the tracer.

Run times with up to three servers side by side: ripple-adder-4 about 30 minutes, barrel-rom-16 (28,560 samples) about 26 minutes, the sequence benches a few minutes each (a build per case).

## Register file: decoders saved off their rest state (Fabric, 2026-12-13)

**Question.** `register-file-2x4` lists 4 glitches on Horizon and 6 on mc-tick. Fabric also lists 4. Which backend is right, and why?

**Setup.** The missing glitches are a 6-tick dip on q1 and q3 in step 7: read address 0 → 1 (register 0 holds 1111, register 1 holds 1010) while d and wa change with we off. Step 17 (0 → 1 with both registers 1111) dips on every backend.

1. On mc-tick, the same change with only ra changed still dips; d alone or wa alone does not. So the dip belongs to the read-address change.
2. Every torch, repeater and comparator of the bench was traced tick by tick through step 7 on mc-tick and on a Fabric server. Only 9 blocks differed. Already at tick 0, before the change, Fabric had kill_1's OR chain off: its tap repeater, the two chain repeaters and the repeater that starts the kill line. So register 1's AND torches were on, and **both registers were read**. With ra = 1, kill_0 rises and register 0's 1 fades through the OR tower. Register 1's 1 was there already, so q1 and q3 did not dip.
3. The same trace right after the build, all inputs off: Fabric differs from mc-tick in 7 blocks, all repeaters, all saved off and on at rest. Besides kill_1's chain, there was the write decoder's chain for register 1 and the NOT we tap of register 0.

**Cause.** A repeater placed by `setblock` keeps the saved `powered` state. It looks at its input only when a neighbour changes (`DiodeBlock.onPlace` updates the blocks in front of it; only a player's placement, `setPlacedBy`, schedules a check of the input). The tap repeaters are placed after the tower block that feeds them, and that block never changes until its address bit first toggles. In the bench, ra0 first toggles in step 7. mc-tick settles every block after placement, so it showed the design as intended. Horizon listed the same 4 glitches as Fabric, so it keeps the saved states as well.

The consequence is more than a missing glitch. In a schematic pasted with its saved states, register 1 is read together with register 0, and its write chain is off. Until each address bit has toggled once, the file can read the OR of two registers. The bench passed only because register 0 held 1111 while register 1 was read with it.

**Fix.** The decoders' OR chains are saved in their state at rest (`orChain(…, onAtRest)`): a tap repeater is on when its literal is on with every input off (NOT we, the NOT a_j literals), and a chain repeater is on when a tap farther from the end is on. The kill-line repeaters of every register but 0 are saved on. A register's hold-line refresh repeaters (8 bits and more) were saved off too; they carry NOT we and are now saved on.

**Check.** `restStateMismatches(bench, tracer)` (`testbench.ts`) lists every torch, repeater and comparator whose saved state differs from its state at rest on the tracer. The mc-tick tests require none for the cells, the gate adders, `register(1, 4, 8)` and the register files 2 × 4, 4 × 4, 8 × 4 and 4 × 8. Before the fix, register-8 and the four register files failed. After the fix, Fabric gives `register-file-2x4` the same report as mc-tick, the 6 glitches included.

**Not yet at rest:** the gate decoder and ROM (`decoder`, `rom`), the compact adder slice and the barrel ROM have torches and repeaters saved in another state than at rest (`decoder` 16, `rom` 17, 8 per compact slice, `barrel-rom-4` 45). On Fabric they reach their state at rest during the bottom-up build: right after the build, 0 blocks differ from mc-tick's rest state in each of them (the register file before the fix: 7). A block placed later beside them gives them the update. Their Fabric reports equal mc-tick's. A schematic pasted without block updates can still start wrong; saving them at rest is open.

## The counter on Fabric: a sequence needs a fresh placement (2026-12-13)

**Observation.** `yosys-counter4` failed on Fabric with 61 wrong final levels, from the second change on: after the first rising edge q0 read 0 and q1 read 1. On mc-tick it passes.

**Cause.** The design was right; the bench was not. A `sequence` bench traces case k as "steps 1 … k − 1 from all-off, then step k". mc-tick runs every case from a fresh placement. Fabric built each bench once and, before each case, only returned the levers to off and replayed the steps. A register or register file ends in the same state after the replay, because its state is what its inputs wrote. A counter counts every rising edge of every earlier case too. Right after the build, the counter's torches and repeaters matched mc-tick's state at rest (checked block by block). So the state at the start was right, and the drift came from the replay.

**Fix.** A trace request can ask for a fresh placement (`SignalTraceRequest.fresh`). `runTestbench` sets it for every case of a sequence, and the Fabric tracer then builds the design again (unit test: sequence cases are fresh, all-pairs cases are not). `yosys-counter4` then passes on Fabric with mc-tick's report: 0 … 15, 0, 1, clk → q0 18, q1 16, q2 14, q3 12.

## Shorter slice (open)

**Question.** Can the sum part of `CompactFullAdder` be shorter than its two 9-column XNOR units, with the 2-tick carry kept?

**What was found on paper (not built yet).**

- The sum needs only the net of unit 1 (NOT P = K OR G) and NOT carry in. S = XOR(NOT P, NOT cin) takes three torches as NOR gates: T1 = NOR(NOT P, NOT cin), Y1 = NOR(NOT P, T1), Y2 = NOR(NOT cin, T1), S = Y1 OR Y2. That is 3 torches instead of the second unit's 5 torches and 2 repeater pairs, and carry in → sum would fall from 12 to 6 game ticks.
- A comparator XOR still cannot tile: a comparator facing x shares its sides with the neighbour's copy, and one facing z forms a chain from slice to slice (the carry chain is the only useful one). This holds for every translation-symmetric slice. Alternating two slice types (as the register does) would allow it, but at the cost of two layouts.
- Every placement tried by hand failed on the same cells: unit 1 has only one exit for NOT P (the repeater at E(7,4)), NOT cin only leaves the carry node through the torch on top, and the kill line (O plane, x 2–7, y 3–6) forbids dust and torches at E(3..7, 5..6) and O(6..7, 5..6). The torch outputs of T1 point up or sideways, while the line supports that carry the other input lie below the lines.
- A 2026 community design by RubenHillier fits a 2 × 6 × 8 box with torches and dust only, using an XOR without its last torch as an XNOR, and two XNORs for the sum. It tiles with a gap between adders, so not on a 2-block pitch.

**Next step.** A small layout search over the E and O planes (the plane rules in docs/LOGIC.md as constraints, mc-tick as the check) instead of hand placement, or moving the carry comparator into the E plane so that the net can feed its side and the kill line disappears (G must then reach the comparator).
