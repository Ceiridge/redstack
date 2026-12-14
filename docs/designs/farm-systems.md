# Reuse the stock and packing systems

The [carving hub](pumpkin-carving-hub-v2.md) sets the target. Its ring holds 960 stacks in three loads.
The [Fabric runs](../experiments/carving-hub-v2.md) cover every drain and the shared return.
The compact station uses a bank of chests above a common hopper line.
Both use the same carving mechanism.

| Choice | Station | Hub |
|---|---|---|
| Feed | Fill each chest | Drop stacks into water |
| Storage | 27 slots per chest half | Barrels and double chests around the clock |
| Trigger | Sculk pulse | Same pulse with a stop at 51 boxes |
| Packing | Separate supplies and outputs | Shared supply and return |
| Processing | 4,500 carvings/h | 4,500 carvings/h |

Use the existing layouts as templates. Choose the smallest bank that fits the requested width and depth.
Use the tested ring for a single bulk inlet. Keep the two loader circuits inside the core.
Check the number of input lanes against the hopper rate. Count spare boxes separately from full boxes.
Compare the generated builds with the saved blocks and the existing Fabric reports.
