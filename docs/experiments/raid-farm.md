# Raid farm on Fabric (2026-12-13)

**Control:** [45 glass rings](#packed-output-with-glass-rings). See also the [V2 floor and console trials](raid-hub.md).
Use that section for production rates. Earlier runs explain the design changes.

**Question:** Does the raid farm of [designs/raid-farm.md](../designs/raid-farm.md) work as its model says? Raiders
must spawn only on the strip, all must die in the drop, the player must drink a dropped bottle with a held
right-click, and the sorter must split the drops.

**Setup:** Fabric 26.3 test server with Carpet. Void flat world (biome `the_void`), simulation distance 4, view
distance 4. The server runs peaceful; the runs set **difficulty hard** over RCON and restore peaceful afterwards. The
game rule `spawn_mobs` is off (no natural spawns; raids spawn anyway). Scenarios: `examples/src/raid-scenarios.ts`
(the sorter); raids: `scripts/raid-farm-run.mjs`, at a fresh void origin (4000, 100, 4000), so no blocks of earlier
tests lie within the spawn search's reach.

## S3: the drop sorter

Bench: the sorter with its chests and clocks. A double chest above the input holds a fixed sequence of 54 slots
(totems, saddles, redstone, banners, glowstone, sticks, sugar, gunpowder, spider eyes, glass bottles, interleaved).
The test fills it 100 ticks after the build (`set`), then checks the exact contents of each output after 6,000
ticks. A second bench feeds a farm-like mix at about twice the farm's rate for 30 minutes.

### Wrong turns (each one found by tracing the bench tick by tick with `redstack probe`)

| Version | What went wrong | Why |
|---|---|---|
| 1: comparator on the dropper D; a bulb + observer pulse unlocks the hopper N under D for each stackable item; D's own signal locks the input hopper | Stackables stayed in D | An observer pulse lasts 2 ticks. A redstone torch checks its block again 2 ticks after a change, so the pulse was over and the torch never went out. Fix: a delay-2 repeater stretches the pulse to 4 ticks. |
| 1 with the stretched pulse | A second item reached D, and the dropper fired a random slot | The input lock came 8 ticks late (repeater delay 4): the input hopper pushes again 8 ticks after its last push. A shorter delay unlocked it in the same tick as N locked again. |
| 2: a clock runs the sorter; an input dropper Di above D drops one item per period | D fired every period | Di is a conducting block: powered, it powered D under it. |
| 3: Di → hopper H2 → D | Every item went straight through | A hopper under a dropper pulls from it: H2 emptied Di at once, no gating at all. |
| 4: H2 above D, locked by a torch except for a window | D fired every period | **Quasi-connectivity:** a dropper also fires when the cell above it is powered, and the torch powered H2. Nothing powered may sit above D. |
| 5: H2 beside D, D fired by dust lying on it | H2 never locked | The wall torch faced the wrong way: `facing` points away from the block it hangs on. It hung on the hopper and popped off. |
| 5 fixed | Two windows per period, D held two items | An observer on a copper bulb fires on every change of the bulb's state, and `powered` changes on both edges of its input: two pulses per toggle. Fix: the observers watch a comparator that reads the bulb (it changes only when the bulb toggles). The same flaw was in `OmenClock`'s `half` output and is fixed there. |
| 5, observer into the side of a repeater | No window | A repeater reads only from behind. |
| 5 with a cactus as trash (fed bench) | 220 of about 400 junk items lay on the floor | Items bounced off the cactus. Fix: the trash dropper throws into a lava source in a closed cell. |

### Result (version 5)

| Bench | Result |
|---|---|
| `raid-sorter-stocked-unstackables` | PASS: exactly the 9 totems and 9 saddles, nothing else |
| `raid-sorter-stocked-redstone` | PASS: all 66 redstone (the last one waits in the filter's lower hopper, a property of the stdlib `ItemFilter`) |
| `raid-sorter-stocked-trash` | PASS: exactly the 30 other items, no totem, saddle or redstone |

Version 6 (the fail-safes below, after the banner fault; 2026-12-13 23:55 UTC), all on Fabric:

| Bench | Result |
|---|---|
| `raid-sorter-stocked-unstackables`, `-redstone`, `-trash` | PASS again, exact as above |
| `raid-sorter-blocked-unstackables` (the unstackables chest full of cobblestone for the first 1,500 ticks, then emptied) | PASS: exactly the 9 totems and 9 saddles, nothing else |
| `raid-sorter-blocked-trash` | PASS: exactly the 30 other items; no totem or saddle in the trash |

mc-tick cannot run these benches: it has no `set` action and no item feeds.


`raid-sorter-feed` (a farm-like mix at 1.5 times the farm's rate for 30 minutes, outputs emptied at every sample):
all totems, saddles and redstone come out in the right place, no junk in them, no hopper backed up, nothing on the
ground. Delivered 94–95 % of the fed rate over the run; the rest waited in the input queue (the sorter takes one item
per 24 ticks, 3,000/h; the farm averages about 1,450 drops/h).

## S1 and S2: spawns and kills

`scripts/raid-farm-run.mjs spawn-kill`: one villager summoned into the pen (it claimed the bed within 100 ticks), the
fake player at the AFK spot gets Bad Omen II by `/effect`, the script watches every raider's first position, wave and
death, the player's effects, and the raid's state in `raids.dat`.

### Wrong turns

| Version | What happened | Why |
|---|---|---|
| Deck as briefed | Waves with ravagers took 500–1,600 ticks; raids stopped after 3 or 7 waves; 2 of 8 totems arrived | Three faults, found one after the other (below). |
| | A ravager stood on top of the strip's two-high end cap | A ravager has step height 1, and it spawns overlapping the cap (1.95 wide on a 1-wide strip). |
| | Raids stopped in the middle (`raids.dat`: ongoing, then gone, never "loss") | `Raid.updateRaiders` drops a raider that has done nothing for 2,400 ticks outside the village (30 more checks later). In the same tick the raid has no raider left and a cooldown of 0, so it spawns the next wave at once: the search at cooldown 0 looks 7.7 blocks out, misses the strip, and after 6 × 20 tries the raid stops. **One stuck raider ends the raid.** |
| | A ravager walked east through the slime row and the piston onto the clock | The game ignores blocks a mob already overlaps, and a ravager on the strip overlaps the slime row's column. Fix: an obsidian wall behind the slime row (a ravager never overlaps it), caps across both ends. |
| | Ravagers came to rest on top of the slime row and were never pushed | They spawned on the extended slime (its top was 96 above the centre, still a spawn place), overlapped the roof slabs and stood on the retracted slime. A slime block moving sideways does not carry what stands on it. Fix: the slime moves at body height over an obsidian floor; the deck sits at 94, so the extended slime's top (97) is no spawn place; the piston gets one 4-tick push per 20 ticks, so the extended slime hides the strip from at most one of the four search calls. |
| | Totems on the floor far beside the kill floor, one on the rim | Riders sit 2.2 above their ravager: they flew over the 4-high catch wall, and their drops (they die 2 above the floor) over the 3-high rim. Fix: a catch box 7 high with side walls, a kill floor 3 wide, a rim 4 high. |
| | Totems on the rim tops and on the catch floor north of the kill floor | Raiders that fell partly over a rim died on top of it; raiders bump each other in the fall and drift north. Fix: a kill floor of 5 × 7 hoppers that reaches a block beyond every fall path. |
| Double caps (S4 build), 2 raids with the sorter watched | Both raids stopped in wave 3–4: each time a ravager stood with 1 health on the kill floor's rim (once on the south rim, once on the east rim) | A ravager is 1.95 wide; one that drifts half a block towards a rim lands on its top, 4 blocks higher than the floor: 101 blocks of fall, 98 damage of 100. It then stands there, and one stuck raider ends the raid. The rim is only 0.5 block from the fall line on the east and south. Fix: the rim's top layer is magma (no spawn place for a ravager); a ravager that lands there dies within a second. Its drops stay on the rim (rare: 2 of about 120 ravagers so far). |
| Magma rim, new sorter, 6 raids (twice, fresh sites) | Each run stopped in raid 1: a ravager stood on the villager pen (12 health left), and the next Raid Omen merged into the stuck raid | The same as the S4 ravager below: it drifted 2–2.5 blocks east and south in the fall and landed on the pen, 93 blocks down (90 damage). A watch of the deck's east side (`--watch-ravagers`) showed no ravager there: it leaves the deck over the shaft and drifts in the fall. Fix: magma on every top of the pen. |
| | 8 of 48 totems missing, 5 banners in the totem boxes | The test had not stocked the empty boxes. The totem loader stopped after its first box, the hopper line behind it filled, and when the hopper under D was full, D could not eject a totem: the stackables hopper took it into the lava, and the next item joined it in D. **Open risk:** if the empty boxes run out, totems are destroyed rather than the farm stopping. Fix still to do: lock the stackables hopper while D holds an unstackable, and fire D again each period. Until then the operating note says never to let the boxes run out. |

### Result: spawns, kills and timing (6 raids, Bad Omen II, final deck)

| Raid | Waves | Raid Omen → wave 1 | Gaps after the last death | Spawn → last death, per wave | Raid Omen → last death | Raiders (pillager, vindicator, evoker, witch, ravager) | Survivors | Vexes |
|---|---:|---:|---|---|---:|---|---:|---:|
| 1 | 8 | 900 | 300 × 7 | 60, 65, 85, 75, 80, 80, 80, 80 | 3,605 | 34, 31, 8, 8, 7 | 0 | 0 |
| 2 | 8 | 900 | 300 × 7 | 70, 80, 85, 75, 80, 85, 80, 80 | 3,635 | 39, 32, 8, 7, 6 | 0 | 0 |
| 3 | 8 | 900 | 300 × 7 | 60, 65, 85, 75, 80, 80, 80, 80 | 3,605 | 39, 30, 8, 8, 6 | 0 | 0 |
| 4 | 8 | 900 | 300 × 7 | 70, 80, 105, 80, 80, 75, 80, 80 | 3,650 | 36, 33, 8, 7, 6 | 0 | 0 |
| 5 | 8 | 900 | 300 × 7 | 70, 80, 85, 75, 80, 80, 80, 80 | 3,630 | 33, 33, 8, 6, 6 | 0 | 0 |
| 6 | 8 | 900 | 300 × 7 | 70, 80, 105, 75, 80, 80, 80, 80 | 3,650 | 35, 27, 8, 8, 6 | 0 | 0 |

(Run of 2026-12-13 22:23–22:32 UTC; the kill floor was still 5 × 6 then. Times are sampled every 4 ticks.)

- **Spawns:** every raider appeared on the strip (x −2, 95 above the bed, z −3…0) or rode a ravager spawned there.
- **Model check:** waves took 60–105 ticks from spawn to the last death (model: mean 74, worst 104); Raid Omen →
  last death 3,605–3,650 ticks, mean 3,629 (model: mean 3,599, worst 3,839). The clock's 4,096 ticks hold.
- **Raiders:** mean 36.0 pillagers, 31.0 vindicators, 8 evokers, 7.3 witches, 6.2 ravagers per raid (model: 35, 29.5,
  8, 7.5, 6.5), riders included.
- **Kills:** no raider survived the fall, riders included; no vex appeared; nothing reached the villager or the
  player.

### Result: drops (6 more raids, final build, empty boxes stocked)

The same timing again (8 waves, 895–900 ticks to wave 1, waves 65–105 ticks, Raid Omen → last death 3,630–3,655, no
survivors, no vexes). After the sixth raid the sorter worked off its queue for 6,000 ticks; then every container was
counted.

| Item | Dropped (from the raiders seen) | In the farm's containers | Loose in the world |
|---|---:|---:|---:|
| Totems | 48 (8 evokers × 6) | **43** | 0 |
| Saddles | 40 | 39 | 0 |
| Redstone | about 270 (45 witches × 6) | 245 | 0 |
| Ominous banners | 48 (8 × 6), meant for the lava | 3 (2 in the totem loader's box, 1 in its hopper line) | 0 |

**Open fault:** banners reach the totem path, and a box with a partial stack of banners never reads "full": the
totem loader stops, the hopper line behind it backs up (27 totems and 24 saddles waited in it), the hopper under the
sorter's dropper fills, and from then on unstackables that cannot leave D are taken by the stackables hopper into the
lava (5 totems lost). The bench never misrouted a banner; how a banner is classified as unstackable in the farm is not
found yet. Until it is: (1) the stackables hopper must stay locked while D holds an unstackable, and D must be fired
again each period (no loss when the totem path is full); (2) find the banner path with a probe of the sorter during a
raid.

### Result: 6 raids on the final build (magma rim and pen tops, covered hoppers, sorter version 6; 2026-12-14 00:02–00:14 UTC, fresh site 4600, 100, 4600)

| Raid | Waves | Raid Omen → wave 1 | Spawn → last death, per wave | Raid Omen → last death | Raiders (pillager, vindicator, evoker, witch, ravager) | Survivors | Vexes |
|---|---:|---:|---|---:|---|---:|---:|
| 1 | 8 | 900 | 60, 65, 80, 85, 80, 75, 80, 80 | 3,605 | 37, 31, 8, 8, 7 | 0 | 0 |
| 2 | 8 | 900 | 70, 80, 105, 75, 80, 80, 80, 80 | 3,650 | 36, 29, 8, 7, 6 | 0 | 0 |
| 3 | 8 | 900 | 70, 80, 90, 70, 80, 80, **185**, 75 | 3,735 | 34, 26, 8, 7, 7 | 0 | 0 |
| 4 | 8 | 900 | 60, 65, **185**, 75, 80, 75, 80, 80 | 3,705 | 38, 32, 8, 7, 7 | 0 | 0 |
| 5 | 8 | 900 | 70, 80, 90, 75, 80, 75, 80, 80 | 3,630 | 32, 29, 8, 9, 6 | 0 | 0 |
| 6 | 8 | 900 | 70, 80, 85, 70, **165**, 75, 80, 80 | 3,710 | 32, 29, 8, 9, 6 | 0 | 0 |

- The three long waves are ravagers that drifted onto the pen and died on its magma (the watch logged one landing
  at (0, 4, 1) and walking on the magma until it died). No raid stopped. The worst Raid Omen → last death, 3,735
  ticks, stays under the clock's 4,096 with the celebration's 640.
- **Where the ravagers come from:** they spawn half on the strip and step up onto the obsidian floor of the slime
  row (x −1, top 96): logged at (−0.98, 96, z) for 10–20 ticks until the slime pushes them. They fall from close to
  the strip's east edge, and some drift east in the fall (the logged one went from x −1.07 at y 22 to −0.31 at
  y 4). The magma tops make such a landing harmless for the raid; its drops stay on the pen.
- **Drops:** 43 of 48 totems, 36 of 39 saddles in the boxes and the hopper line; nothing loose at the end (but an
  item despawns after 6,000 ticks). The item watch below finds where they went.

### Result: 6 more raids with an item watch (00:15–00:26 UTC, fresh site 4900, 100, 4900)

`--watch-items` logs every totem and saddle item that lies anywhere but over the kill floor's hoppers (every 20
ticks); `--watch-sorter` logs D holding two items, a banner south of D, or a totem or saddle in N.

- 6 raids, 8 waves each, Raid Omen → last death 3,605–3,730; no survivor, no vex; 48 evokers, 40 ravagers, 43
  witches.
- **Totems: 47 of 48. Saddles: 38 of 40. Redstone: 242 (5.6 per witch).** No ominous banner or other junk in the
  boxes.
- The sorter never held two items, never passed a banner south, never let a totem or saddle into N.
- The 3 missing items lay on the tops: a saddle on the pen roof at (0.9, 4, 0.6) and one on the south rim at
  (−0.6, −6, 2.4), from the two ravagers that drifted there and died on the magma (the waves of 165 and 185 ticks);
  a totem on the west rim at (−5.5, −6, −3.3), from an evoker that landed on the rim (pushed raiders fall on the west
  side; a 101-block fall kills an evoker anyway). **Remaining loss: about 2 % of the totems and 5 % of the
  saddles**, from raiders that land on a rim or the pen. Making these tops collect (hoppers on the rims) would cost
  about 30 hoppers.

## S4: the omen loop with a held right-click

`scripts/raid-farm-run.mjs loop`: the farm's own omen clock (torch clock 64 ticks halved six times by copper bulbs),
the feeder chest full of ominous bottles (levels I and III alternating, so each raid starts low and needs the second
bottle for the bonus wave), the fake player at the AFK spot with every slot full except the selected one, looking at
the glass, holding right-click.

| Finding | Evidence |
|---|---|
| The clock drops one bottle every 2,048 ticks | 9 bottles left the feeder in 18,385 ticks; the observer's start-up pulse drops one at once |
| The bottle lands in the empty selected slot | The fake player's selected slot held the bottles |
| **A held click must hold**: with Carpet's `use interval 4` (click, release, click) the player never drank; with `use continuous` (the button held down, as a real player does) every bottle was drunk | 7 undrunk bottles in hand with `interval`; Bad Omen at each drop with `continuous` |
| Bad Omen becomes Raid Omen at once (the player stands 15 below the bed: in the village); the raid starts 600 + 300 ticks later | Raid Omen III at the first drink, wave 1 900 ticks later |
| A bottle drunk while the raid runs raises its omen level: 3 → 4 (a level I bottle) → 5 (a level III bottle, capped) | `raids.dat`: `raid_omen_level` 3, 4 at 1,750 ticks, 5 at 3,750 ticks into the raid |
| A ravager walked through a one-block end cap, fell beside the drop and survived (10 health left) on the villager's pen; the raid stood still for over 4,000 ticks | Ravager at (0.3, 2, 2.3); fix: the catch box's side walls run on behind the caps (two layers) |

### Result: 5 periods with the double cap (2026-12-13 23:06–23:14 UTC, 22,480 ticks)

From `raids.dat` (sampled every 100 ticks):

| Raid | Starts (game tick) | Start → start | Omen level (start → end) | Waves | Start → victory |
|---|---:|---:|---|---:|---:|
| 35 | 25,327,827 | – | 3 → 4 | 8 | 3,099 |
| 36 | 25,331,530 | 3,703 | 3 → 5 | 8 | 3,076 |
| 37 | 25,335,806 | 4,276 | 3 → 4 | 8 | 3,080 |
| 38 | 25,339,722 | 3,916 | 3 → 4 | 8 | 3,064 |
| 39 | 25,343,818 | 4,096 | 3 → 5 | (run ended in wave 3) | – |

- **Rate:** 11 bottles in 22,480 ticks (one per 2,048 ticks plus the start-up pulse), two per raid. A raid starts every
  4,096 ticks on average after the first (the start-up pulse comes early): **17.6 raids/h, as modelled**. Every raid
  had its bonus wave, none stood still, no raider survived, no vex.
- **A raid at omen level 5 delays the next one:** Bad Omen turns into Raid Omen only if the raid at the player's
  place has an omen level below 5 (`BadOmenMobEffect.applyEffectTick`), and a raid stays 640 ticks after its last
  death (40 to victory, 600 of celebration, `Raid.tick`). Raid 36 ended at level 5, so the next bottle's Bad Omen
  waited and raid 37 started 180 ticks late. The bottle is not lost; the clock's next bottle comes on time, so the
  next interval is shorter again (3,916).
- **Drops:** 27 of 32 totems, 27 saddles, 156 redstone in the farm's containers. The totem path stopped again: the
  first box held a banner in its second slot, so it never read full; 12 totems and 11 saddles waited in the hopper
  line, and 5 totems went into the lava. Same fault as in S2 (above).
- **Server time:** Carpet's `tick query` during raids: 0.4–0.8 ms per tick on average, P99 under 2 ms.
  (`msPerTick` in the runner's reports is wall time per tick including the RCON round trips, not server time.)

## The banner fault: how banners reached the totem boxes

**Question:** S2 and S4 found ominous banners in the totem boxes (a box with a banner never reads full, so the
loader stops, and then the sorter sent totems into the lava). How do banners get there?

**Experiment 1, the classification (isolated, Fabric, a dropper and a comparator at a spare site, contents set by
`item replace`):** banners stack to 16, so the reading could differ from the 64-stack items the sorter was tested
with.

| D holds | Comparator |
|---|---:|
| 1 banner; 2 banners in one slot or in two; 4 banners in four slots; 10 banners in one slot | 1 |
| 1 banner + 1 redstone; 40 or 41 redstone | 1 |
| 1 totem; 1 saddle; 1 totem + 1 banner | 2 |

The sorter classifies banners right: a banner can only go south when D holds it together with an unstackable item
(D then fires a random slot).

**Experiment 2, watching D in the farm** (`raid-farm-run.mjs --watch-sorter`: D's contents every 4 ticks, logged
when D holds two items or a banner is in the hopper south of D). 4 raids: D never held two items and no banner
passed the hopper south of D, yet 3 banners reached the totem loader. So they entered the totem path behind the
sorter.

**Cause:** a hopper picks up items that land on it. Five hoppers of the totem route, the redstone route and the two
loaders lay open to the sky, two of them right beside the kill floor's south rim. Drops thrown over the rim, and
raiders that drifted over it, landed there; their banners went straight into the totem route. **Fix:** every hopper
outside the kill floor that is open to the sky gets a glass cover (`openHoppers`, applied with the spawn caps; the
module test checks that none is left).

**Fail-safes, in case anything else ever blocks the totem path** (the boxes run out): "unstackable" in D now (1)
locks N's window, so N never takes a totem into the lava; (2) locks H2's window after a delay, so D never gets a
second item while a totem waits in it; (3) the subtracting comparator in D's fire line is blanked by N's window
pulse each period, so D fires again until the totem can leave.

## S4 again on the final build, and why totems go missing at high omen levels

**S4, final build with the 4,096 clock (2026-12-14 00:26–00:36 UTC, site 5200, 100, 5200, bottles I and III):** 5
raids (`raids.dat` ids 59–63), each with 8 waves and a victory; all ended at omen level 5. Start → start 4,272,
4,280, 4,284, 4,360 ticks: each raid at level 5 held the next Bad Omen back until it was removed (640 ticks after
its last death), so the raids drifted later against the clock (16.8 raids/h instead of 17.6; over hours the second
bottle would start to fall before the raid and be wasted). **Fix:** the model's shortest period now includes the
640 ticks, and the clock is 68 × 64 = 4,352 ticks (16.5 raids/h).

**But only 28 of 40 totems arrived** (saddles 31 of 32), and the item watch logged about a dozen totems on the rim
tops, on the pen and falling past the kill floor. The same build with Bad Omen II had lost 1 of 48.

**Experiment: the omen level alone** (`spawn-kill --omen 5`, 4 raids, site 5500, 100, 5500): 22 of 32 totems, 25 of
27 saddles; the same stray totems (rims, pen roof, outside the floor). Raider counts and wave times as at level II.
So the loss grows with the raid's omen level, and it hits totems (evokers) much more than saddles (ravagers).

**What the omen level changes (26.3 jar):** `Raid.getEnchantOdds` is 0.1 at level 2, 0.25 at 3, 0.5 at 4 and more
at 5; `Pillager.applyRaidBuffs` and `Vindicator.applyRaidBuffs` enchant the crossbow or axe with that chance. An
enchanted crossbow (Quick Charge) loads fast enough to shoot during the fall (the brief assumed 25 ticks, longer
than the ~10 ticks a falling pillager has the villager or the player in range). Hypothesis: arrows shot in the
fall knock falling evokers sideways. **Ruled out:** S4 with the 4,352 clock and an arrow count every 20 ticks
(site 5800, 100, 5800) never saw an arrow around the farm, yet totems again lay outside the kill floor: most on the
lowest blocks of the base north and south of the floor (x −4, z −7 and x −5, z 4), some on the north rim. That run
also checks the new clock: 5 raids (ids 68–72) started exactly 4,352 ticks apart, each with 8 waves and a victory
(omen levels 1→2 up to 3→4), 11 bottles in 22,480 ticks; **32 of 40 totems**, 32 saddles. **The cause is open.** Next experiment: log every evoker's position and motion from the deck down at Raid Omen V, and
compare with Bad Omen II.

## Mixed bottles on Hard: separate collection from delivery (2026-12-14)

The first three 72,009-tick runs each used 34 bottles. The watcher saw 128 evokers
per run. Its record count merged successive raids when it missed the quiet interval.
The inventory reader also missed `item: {id: "minecraft:totem_of_undying"}` inside
packed boxes. In Java 26.3 the default count of one can be absent. At the third
site a direct check found 39 packed totems and 61 elsewhere. A banner in the
loader prevented a full comparator signal. Discard the original delivery rates.

Hypothesis: separating the falling raiders from the village and the transport
will also keep stray items out of the loader. Alternate the open drop with full
glass walls at X −5 and −1, Z −5 and 2, from Y 4 to 93. Use a fresh site for
each run, Hard, two bottles per cycle, amplifiers 0–4 in rotation. Sprint one
hour from startup. Read all inventories, finished output chests and both active
boxes separately. Each run took 72,001 ticks and consumed 34 bottles.
Use commit `a95a539` for the control (`--farm openDrop`). Add `--guide` for continuous walls.

| Site X=Z | Walls | Totems in farm | Packed totems | Packed saddles | Redstone in active box | Wrong items in active totem box |
|---:|---|---:|---:|---:|---:|---|
| 7800 | No | 102 | 41 | 40 | 626 | 1 banner |
| 8100 | Yes | 128 | 119 | 97 | 677 | None |
| 8400 | No | 98 | 39 | 42 | 608 | 2 banners |
| 8700 | Yes | 128 | 117 | 99 | 735 | None |
| 9000 | No | 107 | 97 | 92 | 593 | 1 gunpowder |
| 9300 | Yes | 128 | 120 | 96 | 717 | None |

With walls the chests held 118.7 ± 1.5 totems (sample SD) in eight finished
boxes per run. No redstone box was full yet. Without walls the chests held
59 ± 32.9 totems. This isolates an effective fix. It does not establish why
the initial drift increases at higher omen levels.

## Packed output with glass rings

The continuous walls took 2,754 blocks including the farm. A raider cannot
fit through a one-block gap. Can alternate glass rings contain the fall?
Can we also stop the guide after the first twelve blocks?

`compare raid-farm#openDrop raid-farm#shortGuide raid-farm` gives 774, 882
and 1,584 blocks. All fit in 23 × 123 × 18. The first two are controls.
Alternate the two guides for one hour per fresh site:

| X=Z | Rings | Totems in farm | Packed totems | Packed saddles | Banners in active box |
|---:|---:|---:|---:|---:|---:|
| 9700 | 6 | 111 | 56 | 52 | 1 |
| 10000 | 45 | 128 | 120 | 96 | 0 |
| 10300 | 6 | 120 | 72 | 63 | 1 |
| 10600 | 45 | 128 | 120 | 96 | 0 |

Six rings still let banners block the loader. Use 45 rings from Y 93
down to Y 5 relative to the bed. The shaft stays clear. This saves 1,170
blocks compared with solid walls.

### Three independent cold starts

Export the farm with Fabric settlement and data version 4790. Use the exact
export for strict placement. Test at fresh sites with X=Z at 11100, 11400
and 11700. The first export had SHA-256
`4ee332316695ba2e695f58f7a72660c16c68b128ab72ae23f1ac4eead488774a`.
After editing the operator notes, compare both snapshots. The 1,584 blocks,
their states and inventories, and all nine frames matched.

```sh
pnpm build
pnpm redstack all raid-farm --data-version 4790 --settle -o out/raid-farm-hard-45r.litematic
node --env-file=.env scripts/raid-farm-run.mjs long --hours 3 --origin 11100,100,11100 --amplifiers 0,1,2,3,4 --delivery-only --replay out/raid-farm-hard-45r.litematic --out out/raid-packed-1.json
```

Repeat with two more origins and separate report paths. Use the same export
for all runs. Check its hash, shipment totals, clock consumption and spread:

```sh
node scripts/raid-delivery.mjs out/raid-farm-hard-45r.litematic out/raid-packed-1.json out/raid-packed-2.json out/raid-packed-3.json
```

Each run took 216,001 ticks, used 100 bottles and delivered **27 complete
boxes**. Only `shipped` counts as saleable here. `openBoxes` shows the
unfinished boxes. `drops` includes items in transit. The fast probe skips
wave sampling. Its wall time per tick includes the control connection.

| X=Z | Packed totems / saddles / dust | Open boxes: same order | All containers: net change |
|---:|---|---|---|
| 11100 | 389 / 313 / 1,728 | 3 / 5 / 492 | 393 / 319 / 2,227 |
| 11400 | 389 / 313 / 1,728 | 2 / 1 / 487 | 392 / 315 / 2,215 |
| 11700 | 389 / 313 / 1,728 | 1 / 3 / 547 | 391 / 317 / 2,275 |

Packed means per game hour: **129.67 totems, 104.33 saddles, 576 dust**.
The sample SD was zero for each packed count. The total totem count varied:
392 ± 1 over three hours. Box boundaries hide variation. A longer shift can
finish another redstone box. `raidDelivery()` uses only the finished boxes
and the 33.33 bottles/h from this test. `raidFarmModel()` keeps the ideal
wave rates for sizing. Other options use estimates.

### Six hours without service

The final settled export (data version 4790, SHA-256
`f66adcf2a7fa57992ea63edb48d43cdc69663ee89441ada44edd52ee590c024b`)
ran for 432,001 ticks on Hard at X=Z=12000. The villager claimed the bed
after 100 ticks. The feeder used 199 bottles. The two output chests held
52 mixed boxes (776 totems and 628 saddles) and two redstone boxes
(3,456 dust). The active boxes held another 9 totems, 7 saddles and 930 dust.
No other item appeared in either loader. Only two mixed-box slots remained.
Service the site before six hours to allow for variation.

This single run confirms 129.33 packed totems/h, within 0.3% of the three-hour
mean. It measures delivery, not individual wave counts, weather or player safety.

```sh
node --env-file=.env scripts/raid-farm-run.mjs long --hours 6 --origin 12000,100,12000 --amplifiers 0,1,2,3,4 --delivery-only --replay out/raid-farm-hard-45r.litematic --out out/raid-packed-six.json
node scripts/raid-delivery.mjs out/raid-farm-hard-45r.litematic out/raid-packed-six.json
pnpm redstack test raid-scenarios raid-sorter-feed --backend fabric
```

In the separate 36,001-tick feed test the sorter passed 211.8 totems,
171.5 saddles and 1,185.9 redstone per hour. No unwanted items reached
the outputs. No hopper backed up and no item remained on the ground.

### Sale sensitivity

```sh
pnpm redstack find raid-farm --assume ominous_bottle=1100@34 --sell totem_of_undying=18500@130
```

Use `combined` for the installed farm. At 1,122 per bottle after tax,
1,500 per saddle and 150 per dust, the shop alone gives **302,749/h**.
If buyers take every packed totem at 18,500–18,900, the estimate rises to
**2,604,321–2,656,188/h**. At 120 sales/h it falls to 2,432,749–2,480,749/h
with the shop taking the rest. At 18,500, 48 premium sales/h beat the
three-layer paper shuttle's 1,137,780/h. Even full orders at those prices
fall short of the [packed shuttle](sugar-cane-shuttle.md#five-hours-with-a-sealed-loader)
at 430 per paper (2,823,552/h). These are operating projections at 20 TPS.
The capture does not establish sustained orders or bottle supply.

## Missing raiders in Flashback (2026-12-15)

The first recording started on Peaceful. The script switched to Hard after ServerReplay started.
Fabric counted eight waves. The loaders received eight totems, seven saddles and 40 redstone dust.
The video showed the villager and player but no raiders.

**Hypothesis:** Playback uses the initial difficulty. Moving the cuts would not restore the raiders.

**Test:** Record the same deck twice with ServerReplay 3.6.0 and Flashback 0.50.0 on Minecraft 26.3.
At tick 8, summon a pillager, a villager and a ravager above the strip with AI and gravity disabled.
Use the same camera and export 108 frames per take. Both servers run on Hard when the mobs appear.

| Difficulty at recording start | Villager visible | First raider in the playback client |
|---|---|---|
| Peaceful, then switch to Hard | Yes | None in ticks 8–67 |
| Hard | Yes | Tick 12 |

**Result:** Start the recording server on Hard. Check for a raider in the playback client during each wave.
The [video command](../VIDEO.md) rejects the export if a wave fails that check.

## When to count the loot (2026-12-15)

The first take delivered all eight totems within 520 ticks of stopping the bottle clock.
Another take had six totems and five saddles at that point. Did the sorter lose items,
or did the measurement stop while items were still in transit?

**Isolated test:** Use the same 45-ring build, stock both loaders and start only the sorter and trash clocks.
After 100 ticks, insert a single burst into the collection floor at y = −11.
At z = −5, put 35 dust, four totems, three saddles and four totems into x = −4 through −1, respectively.
Put three more saddles at (−4, −4) in x and z. Count the two active boxes and the hoppers and droppers separately.
Subtract the 18 dust in the filter from the transit count.

| Ticks after insertion | In boxes (totems / saddles / dust) | In transit |
|---:|---:|---:|
| 0 | 0 / 0 / 0 | 8 / 6 / 35 |
| 520 | 0 / 2 / 12 | 8 / 4 / 23 |
| 1,040 | 1 / 3 / 27 | 7 / 3 / 8 |
| 1,560 | 7 / 5 / 35 | 1 / 1 / 0 |
| 2,080 | 8 / 6 / 35 | 0 / 0 / 0 |

**Result:** The first test stopped at 1,560 ticks with two items still in transit.
The repeat matched every sample and delivered all 49 items by 2,080 ticks.
In a raid, the sorter starts processing the drops several waves before the last death.
The video now samples every 520 ticks for 1,560 ticks after shutdown.
It requires all eight totems in the boxes and no totems or saddles in transit.
The failed take did not count items in transit, so its exact shortfall remains unexplained.
