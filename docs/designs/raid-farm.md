# Design brief: raid farm (2026-12-12)

This brief follows AGENTS.md §3 step 0. It lists the game rules that decide a raid farm, the known designs by
axis, the design to beat, our candidates with their numbers, and what the game must confirm. Target: DonutSMP,
Java 26.3, Hard, 20 TPS, one AFK player who holds right-click, no player kill.

For Fabric results, see the [45-ring farm](../experiments/raid-farm.md) and [V2](../experiments/raid-hub.md).
See [V2 setup and controls](../RAID-HUB.md) for the lift and AFK position.

## One-position hub and shorter drop (2026-12-15)

Beat the 45-ring control below: 23 × 123 × 18, 1,584 blocks, 389 packed totems in 216,001 ticks.
Keep the two-bottle cycle and both loaders. Compare a rose floor and upward dripstone tips on the same
short shaft before running a full shift. The community builds in the survey below need a player attack
or a long drop. Neither solves both constraints.

| Axis | Options and evidence |
|---|---|
| Fall | Java 26.3 `PointedDripstoneBlock.fallOn` adds 2.5 blocks and doubles damage on an upward tip. `LivingEntity.calculateFallDamage` floors the result. Aim for more than 51 blocks of actual fall. |
| Residual damage | `WitherRoseBlock.entityInside` applies Wither for 40 ticks. Test soul sand with roses and magma against tips with an evoker riding a ravager. A slow survivor delays the next wave. |
| Trigger | The old extended slime becomes a spawn surface below Y +94. Four sticky pistons can move a glass face without exposing slime. Test for stalled waves and riders. |
| Containment | Keep the 3 × 6 guide with one-block gaps. Close it at the floor so drops stay over the pickups. |
| Collection | A hopper cannot support a tip. Test stationary hopper carts in the support blocks over a hopper floor. Count cart inventory separately from delivered boxes. |
| Processing | Keep the 24-tick sorter and two box lanes. Mirror the loaders around the AFK tile. Check all operator clicks from the same eye position. |
| Access | A removable soul sand lift reaches the east wall of the pen. Check arrival and the bed claim with a real villager. |

Use the 4,352-tick control period as an initial ceiling on raids per hour. Candidate rates are estimates.
Test a single master control with delayed shutdown so stopping the feed does not strand a wave.

## Contain the fall (2026-12-14)

The open drop lost items and stray stackables blocked the loader. A continuous glass
shaft kept all 128 totems per hour in three cold starts. It added 1,980 blocks.
Try glass rings every other level instead. A raider is taller than the gap.
Leave corners open. Each ring costs 18 blocks around a 3 × 6 shaft.
Compare six rings just below the deck (+108) with 45 down to the pen (+810).
Check for stalled raids, loose drops and stackables in the totem boxes.
Use completed boxes for sale projections. Keep the 774-block open drop as a control.

## What decides

- **Value:** On DonutSMP, totems sell to orders at 18,500–18,900 each and sell fast (user, 2026-12-12). The shop
  pays 750. One raid on Hard with the bonus wave drops 8 totems: about 150,000 at order prices. Saddles (1,500 in the
  shop) and redstone (150) add about 11 %. Bottles cost 1,122 each (own order at 1,100 + 2 % tax).
- **Raids per hour:** The game fixes most of a raid's time. Raid Omen (30 s), the first wave's wait (15 s) and 7
  pauses between waves (15 s each, counted from the last death) take 2.75 min. A farm adds the time each wave needs
  to reach its death, and the time between one raid's end and the next bottle. That added time is what designs differ
  in.
- **Bonus wave:** It needs a Raid Omen level of II or more. It adds 3 of the 8 totems.
- **Size and build effort:** The user rejects big builds. Most known designs have 1,300–2,300 blocks.
- **No lost raids:** A raid is lost when the centre stops being a village (villager dead, bed lost). It ends without
  spawning when the spawn search finds no place.

## Game rules this design relies on (26.3 jar)

| Rule | Where in the jar |
|---|---|
| A village is an occupied village POI (bed, job site) within one section of the position | `ServerLevel.isVillage` |
| Ominous bottle: Bad Omen, amplifier 0–4 (stack size 64, no bottle back). Drinking takes 32 ticks. | `Items.OMINOUS_BOTTLE`, `Consumables.OMINOUS_BOTTLE` |
| Bad Omen becomes Raid Omen (600 ticks) while the player is in a village, if there is no raid there or its omen level is below 5 | `BadOmenMobEffect.applyEffectTick` |
| When Raid Omen ends, the raid is created at the average of the occupied village POIs within 64 blocks; an existing raid absorbs the omen instead (level + amplifier + 1, at most 5) | `Raids.createOrExtendRaid`, `Raid.absorbRaidOmen` |
| A new raid waits 300 ticks for wave 1; after a wave's last death, 1 + 300 ticks for the next | `Raid` constructor, `Raid.tick` |
| 40 ticks after the last death: victory; 600 ticks later the raid is removed | `Raid.tick` |
| Hard: 7 waves, an 8th (bonus) wave when the omen level is above 1 | `Raid.getNumGroups`, `hasBonusWave` |
| Raiders per wave and bonus spawns; riders: in wave 5 each ravager carries a pillager, from wave 7 the first ravager an evoker | `Raid$RaiderType`, `getPotentialBonusSpawns`, `spawnGroup` |
| Spawn search: every 5 ticks of the 300-tick wait (8 tries per call), the column centre + ⌊32·f·cos a⌋ + nextInt(3)·⌊f⌋ with f = 0.22·⌊cooldown/20⌋ − 0.24. So it starts about 98 blocks out and ends at the centre. The top block of the column (`WORLD_SURFACE`) must suit a ravager (sturdy top, light below 14, not glass or leaves), lie within 96 blocks (Y) of the centre, and be entity-ticking. Village columns count only in the last 8 seconds. If nothing is found, 6 × 20 tries at the end, then the raid stops. | `Raid.findRandomSpawnPos`, `Raid.tick` |
| Raiders appear 1 block above the found cell, all at the same point | `Raid.joinRaid` |
| Raiders farther than 112 blocks from the centre leave the raid | `Raid.updateRaiders` |
| Drops without a player kill: evoker 1 totem, ravager 1 saddle, witch 4–8 redstone plus 1–3 rolls of glowstone, sugar, spider eye, glass bottle, gunpowder (weight 1) or stick (2). The wave captain's ominous banner drops (chance 2.0). Emeralds need a player kill. Captains drop bottles only with no raid nearby (`has_raid: false`). | loot tables, `RaiderPredicate` |
| Fall damage ⌈distance − 3⌉; the vehicle passes its fall to its riders first | `LivingEntity.causeFallDamage`, `Entity.propagateFallToPassengers` |
| Raiders look for targets within their follow range in every direction (12 for evokers and vindicators, 16 for witches, 32 for pillagers and ravagers); a player must be in sight | `NearestAttackableTargetGoal.getTargetSearchArea` (inflate by the range on all axes) |
| Omen level is at most 5 | `Raid.getMaxRaidOmenLevel` |

Raiders per raid on Hard, expected (computed by `hardRaid`, checked in `raid-farm.test.ts`):

| | Evokers (totems) | Ravagers (saddles) | Witches | Pillagers | Vindicators |
|---|---:|---:|---:|---:|---:|
| Omen II+ (8 waves) | 8 | 6.5 | 7.5 | 35 | 29.5 |
| Omen I (7 waves) | 5 | 4 | 6 | 32 | 22 |

## Known designs, by axis

Survey of 2026-12-12. Rates are the sources' claims; none is measured by us.

| Design | Version | Size | Omen loop | Kill | Rate (claimed) | Source |
|---|---|---|---|---|---|---|
| Lemon_Iced self-sustaining (TMC) | 1.21+, 1.21.2+ files | 49 × 133 × 26, 2,306 blocks (724 glass, 164 iron blocks, 122 chests, 84 hoppers) | Self-sustaining: raiders pick up a dead captain's banner, a boat structure takes them away; bottles II–IV in the offhand, a clock gates the drink | Player sword (Looting III) | 11k–25k items/h, 1.7 mspt with Lithium | [shulkr](https://www.shulkr.com/en/schematics/GuyfqqIcknsd/lemon-iced-s-11k-25k-self-sustaining-raid-farm) |
| "Raid Farm 1.21.2 afkable" (DonutSMP) | 1.21.2 | 11 × 133 × 20, 1,271 blocks | Not described | Not described (133 tall: probably a long drop) | – | [donutsmp-schematics 1767](https://donutsmp-schematics.com/schematic/1767) |
| Rays Works "Auto Raid Farm that never stops" | 1.21.2–26.3 | about 400 blocks plus a 164-gold-block beacon | Banner pickup makes new captains; player drinks in an armour-stand spot | Player (needs Prot IV armour) | – | [video](https://www.youtube.com/watch?v=Oq47modgU6s) |
| ShulkerCraft stacking raid farm | 1.21.2+ | 25 × 137 × 33 | AFK right-click chamber | Fireworks from a TNT duper; "normal rockets won't kill witches" | 18,000–20,000 items/h | [video](https://www.youtube.com/watch?v=9umfBPmBlfc) |
| Wiki "high-class" design | 1.21+ | Over ocean, 6–7 chunks from land | 30 s clock; an armour stand blocks the held click except when moved | Trapdoors to a player with a sword; ravagers through lava cauldrons or portals | – | [wiki](https://minecraft.wiki/w/Tutorial:Raid_farming) |
| Guides for DonutSMP | – | – | Manual | – | 6–10 raids/h, 10–30 totems/h | [coflnet](https://donut.coflnet.com/guide/raid-farm), [donutschematics](https://donutschematics.com/guides/donutsmp-raid-farm) |

| Axis | Options seen | Notes |
|---|---|---|
| Spawn control | Ocean with nothing spawnable within ~96 blocks; simulation distance set low | The ring search starts ~98 blocks out, so a farm on land spawns raiders far away. They walk 10–20 s per wave. |
| Village core | Villagers on composters or beds, spaced a chunk apart; one villager in a pod | A dead villager or a lost POI loses the raid |
| Omen loop | Manual drinking; armour-stand gate with a clock (one bottle per click window); self-sustaining captains carried > 96 blocks away (big); client mods (AutoOmen) detect victory | Drinking during a raid wastes the bottle. A Raid Omen that ends during the 600-tick celebration merges into the old raid. |
| Kill | Player sword (most; not allowed here), fireworks, fall, lava blades, Nether portals | Ravagers (100 health) need a fall of 103+ blocks or a lot of damage. Witches drink fire resistance in lava and heal when hurt; only an instant kill is safe. |
| Collection | Hopper floors into chests (122 chests in Lemon_Iced's), shulker loaders | Totems and saddles do not stack: a chest holds 27 of them |
| Cycle | 6–7 min per raid in the guides | Walking time and manual drinking |
| Lag | 10–20 raiders alive during walks | |
| Build effort | 1,271–2,306 blocks | |

**Design to beat:** donutsmp-schematics 1767 (1,271 blocks, sold for DonutSMP, mechanism not public) and
Lemon_Iced's farm (2,306 blocks, the best documented rate, but its kill is a player's sword). None of the surveyed
designs is documented as fully AFK with every raider killed by the environment and a held right-click as the only
input. Ours must use fewer than 1,271 blocks, need no player kill, and deliver more than the guides' 10–30 totems
per hour.

## Our design: one spawn strip over the bed (`examples/src/raid-farm.ts`)

The raid centre is one bed, claimed by one villager. Coordinates are relative to the bed head, y up.

- **Spawn strip (top, 94 above the bed):** 4 obsidian blocks at x = −2, z = −3…0. The spawn search reaches the
  4 × 4 columns −3…0 (x and z) only in the last second of each wave's wait. One try in three hits the strip, and 32
  tries miss it with probability 2.3 × 10⁻⁶ per wave (`spawnSearchMiss`, from the formula above). A single cell
  would lose 2.3 % of the waves, two cells 0.03 %. Every other top block of the build is made unspawnable: glass caps
  where needed. The test checks that the strip is the only spawn place.
- **Pusher (as rebuilt after Fabric):** a sticky piston pushes a row of 4 slime blocks one block west, at raider
  body height (the slime row lies on an obsidian floor east of the strip), 4 ticks in every 20. Raiders on the strip
  are flung west and fall. The top of the slime (97 above the bed) is beyond the 96-block limit, so no raider spawns
  on the slime, and the extended slime hides the strip from at most one of the four search calls in each second. An
  obsidian wall behind the slime row and obsidian end caps two blocks deep keep ravagers (1.95 wide, they overlap the
  cells beside a 1-wide strip and walk through them) on the strip. Sea lanterns on the caps light the strip.
- **Catch box:** walls 7 high west of the strip and on both sides, 2 blocks away: riders sit 2.2 above their ravager
  and would fly over a lower wall.
- **Drop:** 105 blocks onto a 5 × 7 hopper floor with a glass rim 4 high: 102 damage. A ravager has 100 health, and
  its rider takes the same fall. No raider has armour; witches cannot heal mid-air. Falling raiders bump each other
  and drift; the floor reaches one block beyond every fall path seen on Fabric.
- **Village core (y 0):** a bed in a glass pen with one villager. The strip is 94 blocks above it, beyond every
  raider's follow range (32 at most), so no raider has a target there. A falling raider is within range of the
  villager for at most about 10 ticks before it dies. That is too short to charge a crossbow (25 ticks), cast a spell
  (20) or throw a potion (60 or more). A lightning rod on the deck keeps bolts off the villager (a struck villager
  becomes a witch). The pen's tops and the kill floor's rim are magma: a ravager that drifts in the fall and lands
  there (90–98 damage) dies within seconds instead of standing there and stopping the raid (Fabric).
- **Omen loop:** a torch clock (68 ticks) halved by 6 waxed copper bulbs: period 4,352 ticks (4,096 before Fabric, see below). An observer on the last
  bulb pulses every 2,048 ticks and fires a dropper above the player's head. The player's inventory is full except
  the selected hotbar slot, so the bottle lands there, and the held right-click drinks it (Fabric: a held button
  drinks; Carpet's click-release-click `use interval` does not). The second bottle of each
  period comes after the raid exists. It raises a level I omen to II (the bonus wave), and wastes itself when the
  level is already high. Variant 1b drinks once per period (comparator on the last bulb).
- **Sorter (as rebuilt after Fabric):** a clock (24 ticks) runs it one item per period. A window lets one item from
  the input hopper into the dropper D; a comparator on D gives 2 for a non-stacking item (also with a banner beside
  it) and 1 for any stackable (banners included, measured). "2" fires D into the totem and saddle loader; later in
  the period a second window opens the hopper under D, which takes a stackable. "2" also locks that second window
  (N never takes a totem), locks the input window (D never holds two items), and D fires again each period until
  the totem can leave. Stackables pass over a redstone filter (stdlib `ItemFilter`); the rest drops into lava (a
  cactus let half the items bounce off). Every hopper outside the kill floor has a cover: open hoppers beside the
  kill floor caught stray drops and sent banners into the totem boxes.
- **Storage:** totems and saddles go into shulker boxes (27 per box), redstone into a second loader. Full boxes
  collect in double chests. /sell leaves the empty box, so boxes are reused.
- **On/off:** the omen clock's lever (saved off). The pusher has its own lever on the deck.

### Cycle model per raid (`raidCycle`, assumptions stated)

| Step | Game ticks | Basis |
|---|---:|---|
| Clock pulse → dropper (4) → next held click (≤ 4) → drunk (32) → Raid Omen | 41 | game rules; the bottle is assumed to land on the head at once |
| Raid Omen → raid created → wave 1 | 600 + 300 | game rules |
| Each wave: wait for the pusher (mean 10, worst 40: a raider that landed on another waits a second stroke) + fall 62 + 2 | mean 74, worst 104 | model |
| Between waves: 1 + 300 after the last death | 301 | game rules |
| Raid Omen → last death of 8 waves | mean 3,599, worst 3,839 | model |
| The next Raid Omen may start 42 ticks after the last death if the old raid is below omen level 5; at level 5 its Bad Omen waits until the raid is removed, 640 ticks after the last death (`BadOmenMobEffect`, `Raid.tick`; found on Fabric) | mean 4,241 | game rules |
| Clock period | 4,352 (111 ticks over the mean; a slow raid delays only the next one) | design |

So **16.5 raids per hour (3.6 minutes per raid)**; 17.6 with the first clock of 4,096, which Fabric showed too short: raids that reached level 5 pushed the next one later each time (4,272–4,360 ticks from start to start). After the mean raid, about 450 ticks pass before the next Raid
Omen. Detecting the victory would not be faster: redstone cannot see the raid's state, only the deaths. A detector
must therefore wait longer than the longest pause inside a raid (301 + 104 ticks) before it drinks.

Lag: raiders live about 74 ticks each. That makes about 6,400 raider-ticks per 4,352-tick raid: 1.6 alive on
average, at most one wave (≤ 17) at once, for about 3 seconds.

## Historical comparison before containment (sheet of 2026-12-11)

These are ideal drops from the old open shaft. Use the
[packed results](../experiments/raid-farm.md#packed-output-with-glass-rings)
for the current build. The current CLI excludes unmeasured hourly purchases.

Profit at shop worth (`out/donut-market.csv`, bulk) and with totems at 18,700 (orders; the sheet's worth for
totems replaced by 18,700, everything else at shop worth). Bottles cost 1,122. Build cost from the sheet; it counts
the 2 shulker boxes placed in the loaders at 11,894 each, but not the empty boxes in stock.

| Candidate | Totems/h | Saddles/h | Redstone/h | Bottles/h | Profit/h at 750 | Profit/h at 18,700 | Build cost | Blocks | Box | Runs alone |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|
| **2b-shulkers**: 2 bottles per raid | 132 | 108 | 744 | 33.1 | 335,000 | **2,711,000** | 504,000 | 774 | 23 × 123 × 18 | 6.1 h |
| 1b-shulkers: 1 bottle per raid (20 % of raids without the bonus wave) | 122 | 99 | 715 | 16.5 | 329,000 | 2,527,000 | 503,000 | 772 | 23 × 123 × 18 | 6.6 h |
| 2b-chest: redstone into a double chest | 132 | 108 | 744 | 33.1 | 335,000 | 2,711,000 | 463,000 | 721 | 23 × 121 × 17 | 4.6 h |
| For scale: pumpkin carving station (measured) | – | – | – | – | 644,000 | – | 110,000 | 177 | 10 × 10 × 6 | 5.2 h |

Basis: every rate is a game mechanic × the cycle model. The level I share (20 %) assumes bottles with amplifiers
0–4 evenly, as captains drop them; it is an estimate. "Runs alone" is the flow model's first full storage: the 54
full boxes of totems and saddles (2b-shulkers), the redstone chest (2b-chest).

At shop worth the raid farm earns about half of the carving station. At order prices it earns 4.2 times as much.
Whether it pays therefore depends on the totem orders.

The second bottle costs 18,500/h and brings 10 more totems: +184,000/h at order prices, about break-even at
shop worth.

## Recommendation

**2b-shulkers-45r**: 1,584 blocks. Use `raid-farm` for the guided build.
The [control results](../experiments/raid-farm.md#packed-output-with-glass-rings) explain why all 45 rings are required.
Run `pnpm video raid-farm` to [record the startup sequence and one raid](../VIDEO.md).
The video counts items in the active loaders. The hourly trials count only full boxes.

- **Deck:** 13 × 7 × 8, 201 blocks, from 94 to 100 above the bed: strip, pusher, clock, catch box, caps, roof.
- **Base:** 23 × 25 × 18, 573 blocks, from 22 below to 2 above the bed: pen, hopper floor, sorter, loaders,
  chests, omen clock, AFK spot.
- **Between them:** 45 glass rings of 18 blocks each. Leave the corners
  and every other level open. The rings contain drift and keep stray items
  out of the shulker boxes.

The operating place is the AFK spot. The bottle chest, the full-box chests and the empty-box chests are within a
few blocks of it. The base is laid out by hand and not squeezed yet; `redstack squeeze` comes after the game tests.

The wave model expects 132 totems/h. The settled export delivered 129.67/h
in complete boxes over three independent three-hour trials. Stock 100 bottles
per three hours. Put 54 empty boxes in the first supply chest and 27 in the
second. Service both before the first output chest fills.

## Open questions for the user (check on DonutSMP)

1. **Totem orders:** do they take ~140 totems/h (3,400 a day) at 18,500+? Can you deliver them from a shulker box,
   or only from the inventory?
2. **Ominous bottles:** can you buy ~35 an hour (850 a day) at about 1,100? Do orders or the AH show the level
   (I–V)? Buying only II+ would make the second bottle unnecessary (1b-shulkers, 16.5 bottles/h).
3. **Site:** is there a place where the bed can stand at least 98 blocks above all land within 105 blocks (for
   example the bed at y 170 over plains up to y 72, the deck at y 264)? Or open ocean at least 105 blocks from land and from other
   players' builds? Are builds at y 160–260 allowed in your claim?
4. **Server settings:** is the difficulty Hard? What is the simulation distance? Does a plugin change raids,
   villager AI, hoppers, redstone clocks or entity limits?
5. **Mixed boxes:** totems and saddles share the boxes. You open them and sort by hand: totems to /orders, saddles
   to /sell. A full box into /sell would sell the totems at 750. Is that acceptable, or should saddles be thrown away
   (−171,000/h at shop worth) to keep pure totem boxes?
6. **Ominous banners** (8 per raid) go into the cactus now. Does /sell pay for them (white banner worth 150:
   ~21,000/h)?
7. **Rules:** are raid farms and a held right-click for hours allowed (as for the carving station)?

## Fabric scenarios to run next (in this order)

| Scenario | Setup | Must show |
|---|---|---|
| S1 `raid-spawn-strip` | Void world. VillageCore + SpawnDeck + KillFloor, one villager that has claimed the bed. Give the fake player Raid Omen II by an ominous bottle (amplifier 1) in the village. Log every raider's position at its first tick. 10 raids. | Every raider of every wave appears on the strip (x −2, y 95/96, z −3…0); wave 1 spawns 900 ± 2 ticks after the Raid Omen starts; each wave 301 ± 1 ticks after the last death of the previous one; 8 waves; no raid stops. |
| S2 `raid-kill` | As S1 with the pusher on; count drops on the hopper floor. ≥ 10 raids. | No raider survives the fall: ravagers, wave-5 pillager riders and wave-7/8 evoker riders all die. Spawn to death ≤ 104 ticks per wave. Per raid: 8 totems, 6.5 ± 1 saddles, ~45 redstone; no emeralds, crossbows or axes. No vexes are summoned. |
| S3 `raid-sorter` (mc-tick first, then Fabric) | DropSorter alone. Insert mixed sequences into I: totems, saddles, redstone, banners, glowstone, sticks, sugar, glass bottles. | Totems and saddles only in the unstackables output, redstone only below the filter, the rest destroyed. Nothing stays stuck. N never takes a totem. At least 1 item per 20 ticks. |
| S4 `raid-omen-loop` | Whole farm with a shortened clock (period 2 × 2,048), the fake player holding use with an empty selected slot and full other slots; bottles of level I and III. | Each bottle lands in the selected slot and is drunk. Raid Omen starts within 50 ticks of the pulse; a level I bottle plus the second bottle gives the bonus wave. No Raid Omen ends during a raid or its celebration (no bottle merges into a finished raid). |
| S5 `raid-farm-long` | The whole farm, 6 h. | Totems/h within 5 % of 132, no raid lost, villager alive with its bed, boxes cycling, mspt. Also: night (no mob spawns on the build), a thunderstorm (the rod takes the bolts), the player never takes damage. |

The model can be refined without Fabric first: S3 and the omen clock's period (4,352 ticks, bulbs built unlit) run
on mc-tick.

## Open engineering items

- **Shorter clock:** the margin covers a raider that lands on another and waits a second push. If S2 shows that this
  never happens, the period can drop by up to 256 ticks (a 60-tick base: 3,840; +7 % raids).
- **Sorting totems from saddles:** no container sorts non-stacking items by type. Copper golems (1.21.9+) and allays
  could; both are entities and untested.
- **Squeeze** the base once S3–S5 pass.
