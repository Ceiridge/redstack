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
