# Raid Farm V2

Use `raid-farm-v2-hub.litematic` for the farm. Use `raid-farm-v2-lift.litematic` during setup only.
Open the matching HTML files. Select **Operate** to find each block.

## Choose the site

The head of the white bed is `(0,0,0)` in both plans.
X increases east. Z increases south. The coordinates below assume no rotation.
The farm extends from `(-13,-18,-5)` to `(11,54,16)`.
The 106-block lift extends below the farm.

1. Use Hard difficulty. Check that the server permits raids and keeps the farm loaded.
2. Choose open ocean. Keep land and other spawn surfaces at least 105 blocks away.
3. Alternatively, put the bed at least 98 blocks above every nearby spawn surface within 105 blocks.
4. Keep other claimed beds and village sites at least 64 blocks from the player.
5. Leave 54 blocks above the bed for the deck. Remove scaffolding before starting.

Example: put the bed head at Y 169. The soul sand sits at Y 63.
The highest glass sits at Y 223. The AFK player stands at Y 154.

## Install the pickups

1. Build the hopper floor. Leave the space above it clear.
2. Put powered rails on the 18 hoppers at X −4 through −2 and Z −4 through +1.
3. Align the rails north to south. Leave the power off.
4. Dispense one hopper minecart onto each rail from above. Remove the dispensers and rails.
5. Put glass above the carts. Use downward pistons to push the glass over the carts.
6. Remove the pistons. Put one upward dripstone tip on each glass block.

The schematic includes the carts as entities. After a paste, count the carts before adding any by hand.
Each hopper needs one centered cart inside the glass above it.

## Bring in the villager

1. Align the two bed heads. Build the pen once. Leave the two east entrance cells open.
2. Fit the glass threshold at `(2,-1,-1)`. Fit the two signs inside the pen at `(1,0,-1)` and `(1,1,-1)`.
3. Adjust the straight part of the lift to the boarding height. Keep both ends as shown.
4. Fit both lower signs. Fill the shaft with source water. Kelp can turn flowing water into sources.
5. Replace the bottom block with soul sand. Add water at `(5,1,-1)` to push west.
6. Open the east end of the lower bay into an enclosed path.
7. Push one adult villager through the signs into the bubbles. Close the bay.
8. Wait until the villager passes the upper signs. Seal `(2,0,-1)` and `(2,1,-1)` with glass.
9. Remove the signs inside the pen. Check for green particles at the bed.
10. Drain the outlet and the shaft before removing the lift walls. Keep the bed and pen.

## Load the farm

Turn the lever **on** first. The lamp behind it must light. This applies the brake.
Check the five copper bulbs from `(-10,-10,9)` to `(-2,-10,9)`. All five must be dark.
For a manual build, install the bulbs from west to east with the brake on.
Use the **Operate** markers to fill these seven containers:

| Location | Contents |
|---|---|
| Sorter hopper `(-4,-11,2)` | 18 redstone dust in slot 1. One amethyst shard in each other slot. |
| Sorter dropper `(-6,-11,3)` | 41 amethyst shards in slot 1. |
| Two loader droppers at X −8 and 0, Y −15, Z 14 | Eight stacks of 64 cobblestone. Put 63 in the last slot. |
| Two lamp droppers at X −6 and −2, Y −17, Z 16 | Eight stacks of 64 cobblestone. Leave the last slot empty. |
| Stop timer `(-4,-14,8)` | One stack of 64 cobblestone. Each stop uses one. |

Fit an empty shulker box in each loader. Stand at `(-4,-15,13)`.
The marked block under your feet is at `(-4,-16,13)`.

| Look | Action |
|---|---|
| Up west | Supply empty boxes for redstone. |
| Up east | Supply empty boxes for totems and saddles. |
| Up southwest | Load ominous bottles. Aim near the bottom of the north face of the western chest half. |
| Down west | Collect packed redstone. |
| Down east | Collect packed totems and saddles. |

The three upper lamps show stock in the chests. A dark lamp means refill that chest.
Each lower lamp lights at 51 of 54 packed boxes. Empty both outputs before starting a long shift.
Check supplies and outputs every three hours. The lamps do not stop the farm.

## Start and stop

1. Leave the selected hotbar slot and offhand empty. Fill every other inventory slot with a full stack.
2. Face north. Turn the lever **off**. The brake lamp goes dark.
3. Face south at the glass. Hold use continuously. The player drinks each bottle automatically.
4. To stop, release use. Face north. Turn the lever **on**. Check the brake lamp.
5. Stay on the AFK block for 5 minutes and 15 seconds at 20 TPS. Allow more time below 20 TPS.
6. Check that the raid ended and the deck stopped. Empty the outputs.

The stop timer uses the vanilla item lifetime of 6,000 ticks.
An item cleanup plugin can shorten the delay. Check the timer on the target server.
Refill the timer before the 65th stop. Leave the brake on during service.

See the [Fabric results](experiments/raid-hub.md) and [design comparison](designs/raid-farm.md).
