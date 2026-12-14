# Generated lines on Fabric 26.3

## One occupied slot

The original `craft:stone_button` used the full-grid detector.
Only one button arrived in 11,985 ticks. Idle passed.
Hypothesis: the hopper refills the grid before the detector can reset.

Feed the same line eight stone and watch the grid as well as the chest.
After 201 ticks, one batch of eight left seven stone in the grid and one
button in the chest. Inserting one stone at a time, 24 ticks apart, left
zero stone and delivered eight buttons. The recipe and slot mask were correct.
Waiting for a new full grid is unreliable for this input period.

Use the switched 8-tick comparator clock for a single occupied slot. For two
or more slots keep the full-grid trigger. An early pulse can craft another recipe.

Strict replay of settled files at data version 4790 gave these results.
The rates use the measurement window after warm-up. They assume regular chest service.

| Target | Blocks | Production /h | After restart by lever /h | Idle /h |
|---|---:|---:|---:|---:|
| `craft:stone_button` | 25 | 9,000 | 9,000 | 0 |
| `craft:shears` | 26 | 4,500 | 4,500 | 0 |
| `craft:bone_block` | 25 | 1,000 | 1,000 | 0 |

All three operator tests passed. To repeat a trial:

```sh
pnpm redstack release craft:stone_button production idle resume operator --settle --data-version 4790 -o out/validation-craft-stone_button
```

## Kelp intake

The 20-smoker stack still recommended 334 stacks at once, based on empty
hopper slots and continuous transfer. A burst of 334 left exactly 236 in
the columns at tick 6,101. This reproduces the [earlier result](../designs/kelp-smoker-station.md#fabric-results-2026-12-12-stack-packing-20-smokers-2-barrels-per-smoker).

Hypothesis: the burst passes each tap only once per lap. Drop 80 stacks
into the empty station without fuel. At ticks 101, 707 and 1,313 the columns
held 20, 44 and 68 stacks. The short probe ended at tick 1,501 with 70.
The first lap sets the initial intake.

Use ten laps of about 600 ticks and one stack per tap per lap as the working
limit. With **200 stacks** all three fresh runs reached 200 by tick 4,949.
The columns held 200 ± 0 at tick 6,101. No ground items remained. Keep the 334-stack
case as an overload probe. The burst estimate is for empty columns. Longer
paths and partly full buffers need their own capacity check.

Both `kelp-station-intake-stack-20` and `kelp-station-intake-bank-20` passed with 12,800 kelp in the columns.
The last column contained 576 kelp in the stack and 631 in the bank.
At 334 stacks the stack saved 236 and the bank saved 319.
The overload tests check the 200-stack minimum. They allow losses above it.
`kelp-station-production-compact-20` gave 1,600.1 dried kelp blocks/h against a model of 1,600.
