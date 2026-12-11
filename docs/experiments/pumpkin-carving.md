# Carving pumpkins with an AFK player (2026-12-11)

**Question:** Can a player who only holds right-click carve bought pumpkins without stopping, while redstone does everything else?

**Why:** On DonutSMP a pumpkin costs 81.01 × 1.02 = 82.63 by own order, and more than 80 M were delivered into pumpkin orders. Carving one gives a carved pumpkin, which the shop buys for 144 in any amount, and 4 seeds at 24 each. That is 240 per pumpkin.

**Setup:** Fabric 26.3 test server with a Carpet fake player that runs `use interval 4`, which repeats like a held right-click. Built with RCON commands; no module yet.

## Facts checked in the 26.3 game code

- A dispenser with shears shears only beehives and entities (`ShearsDispenseItemBehavior`). Only a player carves a pumpkin (`PumpkinBlock.useItemOn`).
- Shearing is vibration frequency 6 and placing a block is 13 (`VibrationSystem`). A calibrated sculk sensor with input 6 hears the carving only.
- The calibrated sensor's input is the side opposite its `facing`. A comparator's `facing` is the side its input comes from.

## Layout (player at the origin, looking east)

| Part | Position | Job |
|---|---|---|
| Target P | (3, 0, 0), stone below, stone behind at (4, 0, 0) | The player's offhand places a pumpkin here; the shears in the main hand carve it. |
| Carpet on a hopper | (2, 0, 0) | Carpet cannot be replaced, so the next click cannot place a pumpkin in front of P. The ray passes above it (1/16 high). Seeds land on it and the hopper takes them. A second hopper below pulls from the first, which doubles the rate out. |
| Piston | (3, 0, 1), facing north | Pushes into P. Pistons destroy carved pumpkins; the drop goes to a hopper at (3, −1, −1). |
| Sensor 1 | (3, 0, 2), calibrated, composter level 6 and comparator behind | Hears the carving and powers the piston. A repeater path (8 game ticks) holds the piston out for 18 ticks. |
| Sensor 2 | next to a dropper above the player | One pumpkin per carving drops onto the player and goes into the offhand. |
| Spare shears | oak pressure plate at (0, 0, 1), wall torch on the block under it, dust cross, dropper above the plate | One spare lies on the plate. When the shears break, the player picks it up, the plate releases, and the dropper drops the next. |

**The player's inventory:** Slot 1 holds shears and is selected. The offhand holds pumpkins (32 to start). The other 35 slots are full stacks of any item. A free slot would take the spare shears too early. A partly filled slot would take whatever lands nearby.

## Wrong turns

- **Glass roof over the carpet cell:** The ray crossed it at y = 101.008 and the player built a pumpkin on the roof. Only the cells at x ≥ 3 get a roof.
- **Comparator facing:** The comparator's `facing` was the wrong way round, so the sensor heard everything.
- **Plate powering its neighbour:** A pressure plate powers only the block under it, so a torch beside the plate never switched.
- **Unconnected dust dot:** It powers only the block under it. A cross powers all four sides.
- **Spare picked up too early:** A spare dropped while the player's hand is empty is picked up at once, so the plate never re-arms. To start, throw one pair of shears onto the plate while the player holds shears.

## Result

Five minutes of steady running, measured every 60 s:

- **Rate:** 50 pumpkins per minute, so 24 ticks per pumpkin and **3,000 per hour**.
- **Seeds:** Every carving's 4 seeds reached the chests (seeds = 4 × carved).
- **Offhand:** Stayed at 31, because one pumpkin is fed per carving.
- **Shears:** One swap happened by itself. Three forced breaks in a row each took the spare and dropped a new one.

**Value (prices of 2026-12-11):**
- **Per pumpkin:** 240 − 82.63 − 0.86 (shears at 204 for 238 carvings) = **156.5**.
- **Per hour:** about **470,000 $/h**.

**Volume per hour:**
- **In:** 47 stacks of pumpkins and 13 shears.
- **Out:** 47 stacks of carved pumpkins and 188 stacks of seeds.

## Open

- **Real client:** It must hold right-click with the window focused, and its clicks arrive with network jitter. If a carving reaches the server before the sensor is ready again (23 ticks after the last one), the sensor misses it and the station stops with a carved pumpkin at P. A watchdog would help: if P has not changed for about 60 ticks, fire the piston.
- **Server rules:** Whether DonutSMP allows AFK right-clicking.
- **Storage:** Storage for 235 stacks per hour and selling them.
- **Schematic:** A module in `examples/` and a schematic.
