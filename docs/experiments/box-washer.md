# One-button box washing

## Can one aim wash, place and refill?

The [first test](december-orders.md) needed a separate click for each wash.
In Java 26.3 an empty bucket only empties a full water cauldron.
After a wash the cauldron has two levels left.
The bucket can then reach a water source closer to the player.
The next click empties that bucket into the cauldron.

The player stands at `(0.5,0,0.5)` and looks at `(4.01,0.48,0.5)`.
The box passes through the water above the slab. The bucket hits the water.
The box needs a clear cell in front of the cauldron for placement.
A repeater powers the placed box from one side. Another repeater reads the other side.
The pulse breaks the box with a piston and requests the next dyed box.

| Click | Main hand | Offhand | Result |
|---|---|---|---|
| 1 | Dyed box | Empty bucket | Plain box in hand. Two water levels left. |
| 2 | Plain box | Empty bucket | Box under piston. The piston breaks it. |
| 3 | Empty | Empty bucket | Bucket fills from the middle source. |
| 4 | Empty | Water bucket | Full cauldron. The next box arrives in slot 1. |

Use the [loading and restart instructions](../designs/box-washer.md#operate).
The machine needs a player holding use. The meter counts plain boxes in the output chest only.

## What went wrong

**Aim.** A full floor under the middle source blocked the click.
The first box replaced the water instead of reaching the cauldron. The chest received zero boxes.
A wet lower slab let water reach the repeaters. A dry bottom slab kept the gap clear.
An iron trapdoor above the gap gives the player room to aim from the edge of the tile.

**Timing.** The first feed test dropped a box by command after each 16-tick sprint.
The server ran an extra tick per sprint. Two of eight boxes reached the chest with their dye.
With a 15-tick sprint request the test delivered eight plain boxes.
The final design uses a physical dropper. The return repeater adds four game ticks.
With the first lever behind the hopper the player could not unlock it. Only one of eight boxes arrived.
Removing the lever gave eight of eight. Moving it below the walkway restored the normal click.

**Pause.** I released use at each of 16 offsets during an eight-box run.
I waited 60 ticks before resuming. Eight offsets stalled after four boxes.
At offset 8 the cauldron had one level left. A plain box stood under the piston.
The second dust lost the last unit of signal. A full block in its place preserved level one.
This also removed one support.

With the new circuit 12 offsets resumed directly. At offsets 11–14 the player already held a full bucket.
Resuming with that full bucket left a dyed box under the piston after five successful washes.
I selected an empty slot and used the full offhand bucket once before returning to slot 1.
All four runs then delivered eight plain boxes and zero dyed boxes.
The lever stops the next feed. It cannot stop the player from using the box already in hand.

## Fabric 26.3 results

```sh
pnpm build
pnpm redstack release box-washer --settle --data-version 4790 -o out/preview/washer
```

All ten scenarios passed on the exported file. No block disappeared or flooded during the 200 settling ticks.
The two sizes use the same wash cell. The short test used nine boxes in the dropper and one in hand.
The double chest test used 27 green and 26 pink boxes plus one green box in hand.
The times below include the last hopper transfers. They exclude loading and sales.

| Supply | Runs | Plain boxes per run | Test window | Server ms/tick, mean ± sample SD |
|---|---:|---:|---:|---:|
| Short, direct build | 3 | 10 ± 0 | 193 ticks | 1.42 ± 0.35 |
| Double chest, strict replay | 6 | 54 ± 0 | 897 ticks | 1.09 ± 0.06 |

Three runs used the center of the tile. Three used `(0.7,0,0.3)`.
All 324 boxes reached the output. None kept their dye.
The rate test counted 48 new boxes in 769 ticks after startup.
That gives 4,494/h against the 4,500/h model. A full test window took 44.85 seconds at 20 ticks/s.
Neither figure measures order supply or Donut client timing.

The dry test kept all seven spare boxes in the dropper. The first dyed box stayed out of the chest.
With one free slot the last saleable box filled the chest. Two more waited in the hoppers.
Five stayed in the dropper. The idle test left seven boxes in the dropper for 6,101 ticks.
The player opened the upper chest from the sea lantern and the lower chest from the copper tile.

`box-washer.litematic` SHA-256: `2337be1b1d69e6676b49b742dd664673a309ed039461544da7b9d5bd5d6d1a1a`

## AFK racks: why did the first one-hour report say 900/h?

The one-hour replay counted 0, 4,499 and 4,500 plain boxes at ticks 0,
72,001 and 72,081. The belt still held one at the middle sample. I suspected
the meter was treating the final drain as a steady production interval.
I ran `ratesFromSamples` on the same captured samples with no game changes:

| Samples used | Reported boxes/h |
|---|---:|
| All three | 900.00 |
| Start to tick 72,001 | 4,498.94 |
| Start to tick 72,081 | 4,494.94 |

The meter estimates stock in transit at startup from the slope between
the next two samples. One box in 80 ticks extrapolates to 900/h.
Sample every half hour so the first two intervals both cover production.
Keep the final drain, the exact box count and the original 0.2% tolerance.

## Full shifts

```sh
pnpm build
pnpm redstack compare box-washer 'box-washer-afk#one' box-washer-afk --market out/donut-market-2026-12-15.csv --top
pnpm redstack release 'box-washer-afk#one' --settle --data-version 4790 -o out/box-washer-1h
pnpm redstack release box-washer-afk --settle --data-version 4790 -o out/box-washer-2h
```

The test loaded green and pink boxes into opposite chest halves.
The hoppers ran for 600 ticks before startup. The player held one more green box and one empty bucket.
The player held use for the whole shift plus 80 ticks for the last transfer.
The test counted every box in the output rack once. It measured the chests separately.
It did not refill the input or empty any inventory during the shift.

Fabric 26.3 replayed both settled files with strict placement. Each row shows one run at 20 TPS equivalent.
The times per tick include the local server load during each sprint.

| Shift | Ticks | Plain boxes | In chests | In output hoppers | Boxes/h | Server ms/tick |
|---|---:|---:|---:|---:|---:|---:|
| 1 h | 72,081 | 4,500 | 4,117 | 383 | 4,495 | 0.44 |
| 2 h | 144,081 | 9,000 | 8,237 | 763 | 4,497 | 0.68 |

Both runs ended with empty inputs and a clear belt. No box kept its dye or fell on the ground.
The two-hour replay also checked the far upper chest and the marked bottom chest from their landings.
With the lever on, seven spare boxes stayed in the dropper.
After a pause and restart the player washed all eight boxes.
With the receiving chest one slot short of full, the test locked its drain.
The last slot filled. Two more boxes waited on the belt and five stayed in the dropper.

### Did 60 boxes stay in the rack?

The first collection test reported 9,000 boxes collected and 60 still in storage.
I suspected that the test counted the same 60 twice at the last sample.
Fabric reads each group **before** it empties the chests at that tick.

I filled only the 12 vertical hoppers in one column with five plain boxes each.
The test emptied only chests. The first minute yielded 55 boxes.
The second yielded five. At that sample the rack still read five.
One more reading gave zero in the rack and 60 collected.

The full test now reads the rack once more after collection.
It still requires exactly 9,000 recovered boxes and a drop of 9,000 in rack stock.

The second two-hour shift passed. The player finished with one empty bucket and no boxes.
The test took 8,237 boxes from chests at shutdown. It took another 703 after one minute and 60 after two.
The last reading found zero boxes in the rack. These times exclude manual handling.
