# Concepts

How designs are written in redstack. The [README](../README.md) has the overview.

## Operating instructions in the viewer

`redstack all` writes an HTML viewer beside the schematic. `redstack render` can also write the viewer.

The top of the viewer shows the headline figures:

- **Output** and **Inputs per hour**: what the assembly declares with `c.delivers(item, perHour, basis, note)` and `c.needs(item, perHour, basis, note)`. Each figure shows its basis (`measured`, `game mechanic`, `estimate`). Hover the basis to see the note. Without these declarations, the viewer shows the flow model's storage and outside inputs.
- **Test**: the result of a test report, if you give one (`redstack render x.js -o x.html --report out/x.report.json`).
- **Size**: X × Y × Z, the blocks to place and the room to dig out underground.
- **Checks**: the number of findings. Select it to open the findings.

The 3D view has view presets (**Top**, **Front**, **Side**, **Reset**) and a layer control. **Up to layer** cuts the build open above a layer. **Only layer** shows one layer, to build it row by row. `?layer=only:-3` in the URL opens the viewer at that layer. **Plan** shows the isometric debug picture with the item flows.

The side panel has four tabs:

- **Operate**: the assembly's own notes, then one numbered step for each block with an instruction. The numbers match the markers in the 3D view. Select a number to fly to that block.
- **Materials**: the material list with stacks and the shulker boxes it fills. Tick off what you have (the browser keeps the ticks), filter the list, or copy it as text.
- **Findings**: the findings grouped by check, errors first. Select a position to fly to it.
- **Parts**: the components, their status and the flow model.

Coordinates use the assembly origin. Set `description` on a port to explain what the player does there.
Use `c.note("Release the lever to start.", lever)` to attach an instruction to a block.
The viewer moves the instruction with the block when a parent rotates or mirrors the component.
Use `c.note("Build the fluid walls first.")` for an instruction about the entire assembly.

Use `operate` on the assembly to link a short step to several blocks. The buttons use the same numbers as the 3D markers.
Select one to cut away the layers above that block and read its note. **Reset** restores the whole view.

```ts
f.operate("Load", "Fill both inputs before you start.", [
  { at: stock, label: "Pumpkins", note: "Add up to 54 stacks." },
  { at: tools, label: "Shears", note: "Use fresh shears." },
]);
```

For a step that only explains preset container contents, pass `{ setupOnly: true }` as the fourth argument.
The viewer marks these containers without adding permanent item frames.
`internal()` removes instructions from a nested part. Link its controls from the assembly when you use it.
See the [carving hub](../examples/src/pumpkin-carving-hub-v2.ts) for a complete example.

## Item frames at operator containers

Every container that the operator fills, empties or sets up by hand gets an item frame with its item next to it. The operator then sees what goes where and finds it again. Declare it where the container is built:

```ts
c.label(chest, "minecraft:pumpkin");          // a stock chest
c.label([left, right], "minecraft:shears");   // both halves of a double chest: one frame
c.label(referenceDropper);                    // no item: what the container is built with (its reference items)
c.label(lever, "minecraft:shears");           // a control: the frame goes on a block beside it
```

The stdlib parts label their own containers: `SupplyChest`, `PulseFeeder`, `SettleChute` (its chest and its pause lever), `StrayCatcher`, `MeteredInput`, `ItemFilter`, the reference droppers of the shulker loaders and the crafter, and the sculk barrels. Storage takes the item it holds as a parameter: `Chest({ item })`, `DoubleChest`, `ChestTower`. For full shulker boxes, use the product they hold.

`resolve()` hangs one frame per label and puts it in `frames` of the resolved assembly. The frames are entities, not blocks. The search tries each side of the container, then the sides of the blocks right above and below it. It prefers a face inside the build's box, a chest's front, a face with free space in front of it, and a face towards the nearest viewpoint. A frame never goes where it changes how the farm works. These rules come from the 26.3 game code:

| Rule | Game code |
|---|---|
| The frame's cell is empty, the block behind it holds a frame (a container or a full block) | `ItemFrame#survives`, `BlockState#isSolid` |
| Not in or on a piston's push line: a moved frame breaks | `BlockAttachedEntity#move`, `#tick` |
| Not on a block that a comparator behind it reads through | `ComparatorBlock#getInputSignal` |
| Not in a cell kept clear (click ray, fall paths, water), a port cell, the cell a hopper, dropper, dispenser or crafter feeds, or above a hopper | hoppers take only item entities and `Container` entities (`HopperBlockEntity`); the rule keeps item paths and player paths clean |
| Not where a sculk sensor that listens to 14 or 11 hears it: hanging a frame is `entity_place` (14), putting in or turning its item is `block_change` (11) | `HangingEntityItem#useOn`, `ItemFrame#interact` |

Breaking a frame is `entity_die` (15). A calibrated sensor deafened with 15 hears it, so frames near calibrated sensors give the info `frame-vibration`: do not break them while the machine runs.

A frame comes out in every output:
- **Schematic**: an `item_frame` entity in the Litematica region, with the NBT that 26.1.2 (data version 4790) and 26.3 write: `Facing`, `Item`, `block_pos` relative to the region, not fixed. Litematica shows the frames and their items in the schematic overlay, also in survival: hang each frame by hand where the overlay shows it, then put the item in.
- **Viewer**: a framed icon in the plan and in 3D, a list under **Operate** (each frame flies there), and the frames and their items in **Materials**.
- **Fabric**: the test server hangs the frames after the blocks. A run reports frames that broke. `--settle` logs how many still hang.

The static check warns about a container with an operator note or viewpoint but no label (`unlabelled-container`). If no face is free, it reports `label-no-face` with the reason for each face. Change the layout. A frame fixed by hand on a forbidden face, `c.label(cells, item, { frame: { at, facing } })`, is an error (`frame-forbidden`). An extension slice takes over the frames of the whole build with `sliceLabels(whole, inSlice)`.

## Components and ports

**Components nest.** A component has blocks, ports and a rate model, and may contain other components. A farm is just the top-level component, so a cell, a row of cells, a farm and a whole base compose the same way.

```ts
export const CactusRow = component({ name: "CactusRow", params: { cells: 8 } }, (c, { cells }) => {
  let last = c.add(CactusRowCap);
  for (let i = 0; i < cells; i++) last = last.to(CactusSlice);  // dock slice after slice
  c.expose("out", last.port("out"));                             // the row's output is the last slice's
});
```

**Relations, not coordinates.** Blocks are placed with `above`, `inFrontOf`, `rightOf`, …; the first block is the anchor. `to()` docks the next component onto the only matching output → input and returns it, so pipelines read left to right: `supply.to(HopperLine({ length: 8 })).to(Chest)`.

**Transport is solved, not drawn.** `route(from, to)` lays the shortest hopper chain between two ports, `collect([...], to)` merges several outputs into one input with a shared hopper tree, `distribute(from, [...])` feeds several inputs through branches. The router knows the hopper rules: hoppers never carry items up, never sit under a foreign container (they would drain it) or above a foreign hopper, never where another hopper or dropper pushes in, never next to steady redstone power (dust counts only towards the sides it actually points to), and never in space a component keeps clear. Impossible routes are reported with the reason ("hoppers cannot move items up …"). The generated hoppers are a component with a rate like any other, so the flow model sees them – one hopper moves 9,000 items/h, and a supply line that starves a machine shows up as a bottleneck.

For loose items, use `route(from, to, { via: "water" })`.
The channel can turn and run downhill. Use `distribute` with the same option for overflow taps.
Use `routeUp` to dock a lift at a higher inventory. See [water routes](designs/water-routing.md) for examples and limits.

**Wires are routed too.** `wire(from, to, { minDelayTicks, avoid })` connects a signal output to the block it must power with dust on support blocks, repeaters where the signal would die out, and dust stairs for height; it ends pointing into the target or lying on it. It never joins foreign dust or connecting components, never powers anything that reacts to redstone except the target (no locked hoppers, no stray pistons, also through its support blocks), and takes in no foreign power. The delay in game ticks is in the generated `Wire` child; asked for a minimum delay it sets or adds repeaters. Wires are laid before hopper routes, which then keep away from them; `avoid` keeps cells free for routes that come later from outside. Signal ports declare intended contact, so a block on another component's signal port is not reported as crosstalk.

**Layout is searched, not drawn either.** Mark children `free()` and the layout search picks their positions and rotations (anything docked onto a free child moves with it): nothing may overlap or sit in kept-clear space, connected ports must touch, routes must be possible, and no part's redstone may act on a part it is not wired to – and the bounding box and the hopper count are minimised (weights adjustable). The crosstalk rules are those of the `possible-crosstalk` check (dust pointing into a block, an observer watching it, a diode's output, dust joining dust one block higher), plus power through a block in between: a repeater or dust that powers a stone beside another part's hopper, dropper or piston. Signal ports declare contact that is wanted. The check does not report power through a block, because hand-made designs use it on purpose; the search refuses it, because nobody chose that contact. It is a branch-and-bound search that calls the router for every candidate, followed by improvement moves; it says whether the result is proven optimal or the best within its budget. For two kelp cores and four supply chests it finds the layout below in about a second: both cores face one AFK player, every chest sits right above the single hopper its dispenser needs (4 hoppers – the minimum), measured at **34,500 kelp/h** for one player.

<p align="center">
  <img src="images/kelp-twin-3d.png" alt="3D render of two kelp cores facing each other across a gap where the AFK player stands, each with supply chests on its sides above single hoppers." width="560">
</p>

```ts
const a = f.add(KelpBonemealCore).at([0, 0, 0]);
const b = f.add(KelpBonemealCore).free({ within: ground });          // where and which way: up to the search
const player = f.add(PlayerPickup).free({ rotations: [0] });
f.connect(a.port("kelp"), player.port("in"));
f.connect(b.port("kelp"), player.port("in"));
for (const core of [a, b]) for (const side of ["West", "East"])
  f.route(f.add(SupplyChest, supply).free({ rotations: [0] }).port("out"), core.port(`bonemeal${side}`));
```

`f.layout({ box: { min, max } })` makes a box a hard limit: the parts the search places, the cells they keep clear and the hoppers the router lays stay inside it, at the price of more hoppers if need be.

Use `part.free({ mirror: true, below: anchor, near: anchor, maxDistance: 4 })` to try both handed versions.
`below` compares origin heights. `near` limits the sum of the three coordinate differences in absolute value.
The default distance is four. The node budget is shared across reflections, with at most 256 combinations.
Use `layout({ maxSize: [11,14,11], maxBlocks: 520, maxFrames: 5 })` to check the finished assembly too.
Size includes reserved cells and ports. Frame and decoration checks run after placement.
`weights` can favor `footprint` or `height` as well as `volume` and `hoppers`.
Use [variant search](OPTIMIZATION.md) for measured server load.

### Operating areas and stock

`operatorArea(f)` resolves the machinery and routes built so far. Use `occupy` for a new lift or shaft.
`floor` fills only unoccupied cells. `light` adds a lantern with a support. Use `label` for the item frames.
`operatorSpot` searches a connected, level aisle from `entry`. It checks standing space, pickup exclusions,
reach, chest lids and sight lines through known full blocks. Use `{ aim: [x,y,z] }` for a specific click point.
Test the clicks on Fabric: partial blocks such as hoppers can obstruct part of a face.

Use `stockBank` for a rectangular bay. Give the maximum width and depth, the last hopper cell and the stack count.
The bank uses chest halves or barrels with a common east-facing outlet. `bulkStock` uses the hub's fixed water
ring for up to 960 stacks. Its trough shares a wall with the box inlet. `stockLoads(960)` gives `[352,352,256]`.
For the [packing layouts and limits](designs/farm-systems.md), specify a service interval and the rate and
stack size of each product. `planPacking` sizes hopper lanes and counts partial boxes separately per loader.
`loadProduct` connects the lanes to the chosen loaders, supplies and storage. `pack` connects existing loaders
to separate chests or the carving console. The console includes the return lift and the 51-box stop.

### Flow and acceptance

Use `supply` at an operator input and `receive` at the final containers. Pass both halves of a double chest.
`splitFlow` pools its inputs and splits demand across primed taps. Only excess arrives at the overflow port.
The equal split estimates steady operation. It does not predict which tap fills first.
For several outlets of one recipe, assign each a `share` of the inputs. The sum cannot exceed one.
`craftOverflow` sends unused ingredients to an outlet. A `delivers` entry records a headline rate separately.

Use `group(name, cells)` on a component or `instance.group(parentName, localGroupOrPort)` in a parent.
`groupCells(resolved, name)` returns the actual positions after placement. Groups survive rotation, reflection and
`internal()`. Use `downstream` to follow a hopper path. Measure finished products separately from work in progress.

`operation` in `@redstack/testing` builds the linked guide, loading list, startup actions and service cycle.
The stock list counts inserted, dropped and thrown items. Add the player's inventory separately.
`verify` takes independent acceptance checks. `operatingTests` generates cold start, steady production, idle,
starvation and refill, stop and resume, full storage, contamination, operator, endurance, chunk reload and restart cases.
See `hubOperation` and `hubCycles` in [the hub](../examples/src/pumpkin-carving-hub-v2.ts).
Use `combined-stock` for a 1:1 conversion such as three cane to three paper.
Set `change: true` to subtract the starting stock at tick zero. Missing readings fail even when
the expected count is zero. A scenario without expectations reports `MEASURED` and cannot prove a release by itself.

### Build an extension

`extension(before, after, { axis: 0 })` computes an X slice. Omit `axis` to use the smallest changed box.
It returns `slice`, `offset`, `replace`, `inventories`, `changed` and `verify`. Empty the listed containers before
an `All` paste. `None` writes only into air. The helper replays the paste and compares block states and block data
with the target. Use `verify(old, next, shift)` on later sizes before reusing a slice at a new offset.
See the [name tag example](../examples/src/name-tag-hub-add-cell.ts).

**Squeeze: the same parts in a smaller box.** `redstack squeeze <scenarios.js> <name> [name...]` moves whole parts closer together and keeps a move only while nothing breaks. It changes the design, not a schematic, and prints the changes for the source (`CompostCell#1: .at([12, -1, 6]) → .at([1, -1, 0])`, a layout `box`).

- **What moves:** a part placed with `.at`, together with what is docked onto it (`to()`, `attach`, `offsetFrom`) and what a `connect` ties to it. Routes and wires are laid again after each move. For parts that the layout search places, squeeze gives the search a box with one face pulled in by a cell.
- **What pins a part:** it holds the design's origin (scenarios and notes use its coordinates), it is docked onto or connected to a port of the assembly itself, it touches a block that the assembly places by hand (such blocks often work with it without a port), or `--fixed id` names it. The report gives the pin of each part and the parts on each face of the box.
- **Static filter first:** each round tries every movable part one cell in each direction and every pulled-in face. It keeps the step with the smallest box, then the fewest cells on the faces, if the checks find no new error or warning.
- **Then the game:** the scenarios run on the design as written, then on the smallest box. If that box delivers less, the next larger one is tried. All named scenarios must pass with at least 98 % of the output of the design as written (`--tolerance`). `--static` stops after the checks.
- **Scenario factories take the variant:** `(v) => scenario(design.resolve(v), …)`, so actions and measured containers follow the moved parts. Squeeze refuses a factory that ignores it.

Examples: the water composter (`water-composter`) goes from 17 × 9 × 10 = 1,530 cells and 85 blocks to 6 × 9 × 4 = 216 cells and 31 blocks: the composter moves 11 blocks closer, and its water channel gets shorter. On Fabric it gives 356 bone meal/h, against 355 before. The pumpkin carving station cannot shrink: the AFK player pins everything docked onto its ports, and no layout of its shulker loaders fits a smaller box ([experiments/pumpkin-carving.md](experiments/pumpkin-carving.md)).

**Mirror images for free.** `c.add(mirrored(KelpBonemealCore))` mirrors a component east ↔ west, children and block states included (stair shapes, door hinges, chest halves, rails, sign rotation). A mirrored design is marked `unverified` until tested, because redstone update order is direction-dependent; the mirrored kelp farm measures the same as the original.

**Materials, not hard-coded blocks.** Components ask for a slot such as "any fence" (`#minecraft:fences`) or "an opaque block that conducts" (`M.wall`) with a default. Build with what you have: `assembly(name, build, { materials: { cactusBreaker: "minecraft:spruce_fence" } })` – the checks verify the choice against Minecraft's block tags.

**Palettes: a look that does not change the farm.** `redstack build|render|all|check <module> --palette deepslate` (or `timber`, `quartz`; `none` drops an assembly's own) exports the same farm in another style. An assembly can choose one too: `assembly(name, build, { palette: "deepslate" })`. Without a palette the output is exactly the slot defaults.

| Palette | Walls | Pillars, rims | Base, floors | Under redstone | Accent | Windows |
|---|---|---|---|---|---|---|
| `deepslate` | deepslate bricks, some cracked | polished deepslate | deepslate tiles | polished blackstone | waxed cut copper | cyan glass |
| `timber` | spruce planks | stripped dark oak log, dark oak planks | stone bricks | dark oak planks | waxed cut copper | glass |
| `quartz` | quartz bricks | quartz pillar, smooth quartz | polished tuff | polished tuff | waxed oxidized cut copper | white glass |

*Roles.* A component places a full block by role: `c.block(M.wall)`, `c.line(M.support, …)`, `c.materialBlock(M.window)`. The block remembers its role; a palette restyles blocks by role and nothing else. Blocks placed by id (`B.of("minecraft:stone")`, hoppers, observers, `c.material(...)` strings) never change.

| Role | Use it for | Class |
|---|---|---|
| `M.floor` | floors and base layers; what items and players stand on | opaque |
| `M.wall` | walls that hold water, items or players | opaque |
| `M.frame` | pillars and beams | opaque |
| `M.support` | blocks under or behind redstone (dust, repeaters, comparators, torches, levers, rails), under sand or hoppers | opaque |
| `M.accent` | a block that marks something for the player (the switch, the input) | opaque |
| `M.window` | glass that lets light in and lets you see | window |

`withDefault(M.floor, "smooth_stone")` keeps another default. The old coarse roles still work for overrides: `materials: { solid: … }` applies to the opaque roles and `glass` to `window`, unless the new role is set itself. `M.solid` itself is never restyled: its tag also admits glowstone, obsidian, wool and ice.

*Geometry picks the variant, never the class.* Within a role a palette can give pillars for outside vertical edges that go on above or below (`corner`), a course for the lowest layer (`base`), a rim where nothing is above and a side is open (`top`), and a mix of blocks for texture, fixed by position.

*Safety rules.* A palette may only swap a block for one of the same class (`packages/core/src/block-classes.ts`, curated, cross-checked against the block registry in the tests). `definePalette` refuses any other block, and the `style-changes-behaviour` check catches a swap that got through anyway.

- **Opaque** blocks are full cubes with sturdy faces that conduct redstone, block light, move normally with pistons (pushed, pulled, stuck to slime and honey, never sticky themselves), do not fall, have no block entity, give no light, let mobs spawn, have normal friction, do not change by themselves (only waxed copper) and do nothing to vibrations or water. So a support stays a conductor, a backstop stays sturdy, and a block next to a flying machine moves as before.
- **Window** blocks are glass and stained glass: see-through for light, not conductors, movable, no spawning. A window beside dust never starts to conduct. Tinted glass is not one: it blocks light.
- **Never by palette:** slabs, stairs, carpets (not sturdy), obsidian and glazed terracotta (pistons), slime and honey, sand, gravel and concrete powder, containers, light sources (glowstone, sea lanterns, froglights), ice, soul sand, magma, wool and amethyst (vibrations), grass, moss and unwaxed copper (they change).
- **Fire:** wood burns. Within 4 blocks to the side, 4 up and 1 down of lava or fire a block keeps its own id; `flammable-near-fire` reports wood from a role there, also from an override.
- **Note blocks:** the block below a note block sets its instrument, so blocks above and below note blocks keep their id (`style-changes-instrument`).
- **Sculk:** no palette block occludes or dampens vibrations; `style-blocks-vibrations` reports a restyled wool or carpet within 16 blocks of a sculk sensor.

The info finding `palette` says how many blocks changed and why others kept their id. Every example farm is checked in every palette (`examples/src/palettes.test.ts`): the same errors and warnings, and only swaps within one class.

**Decoration: a few blocks where people look.** `--palette deepslate --decor` (or `resolve({ palette, decor: true })`) adds three things in the palette's blocks:

- a framed floor around the AFK player (floor and frame blocks);
- a lantern near each place people look. The light also stops mobs spawning there. A lantern stands on a block, or on the ground under the build's lowest layer; where neither is near (a hub that hangs in the air), it hangs under a full block;
- a trim on the front face. The front is the side of the build's box that the places people look are nearest to. The trim runs along that face's edges, in the frame block, with the accent block on the corners. It goes on edge by edge: first the bottom, then the two sides, then the top. Each edge goes on whole or not at all, so the trim never stops halfway. In the dug-out room it lines the floor, the corners and the ceiling of that wall.

Components and farms mark those places with `c.viewpoint(cell, "player" | "operator")`: `AfkClicker` and `PlayerPickup` the player's cell, the chests the operator opens (`Chest`, `SupplyChest`, `MeteredInput`, …), and in the farms the paper and name tag chests and the levers that switch them on.

- **Small:** at most 10 % more blocks (at least 4), and only inside the box that is dug out anyway. The farm does not get bigger. The lanterns come first, then the floor, then the trim. For example, with the deepslate palette the name tag hub gets 4 lanterns and a 76-block trim on its north face (80 of 97 allowed). The carving station uses 16 of its 18 blocks for lanterns and the floor, so it gets no trim.
- **Safe:** only empty cells that are not kept clear, not a port, not powered, not next to a redstone component, sculk sensor, copper bulb, slime or honey block (a flying machine would drag it along), and not right above a container or hopper. Lanterns and the palette's floors do not occlude vibrations.
- **Tested:** every example farm keeps its errors and warnings with decoration (`examples/src/palettes.test.ts`). Confirm a decorated farm with its game test, as `pumpkin-carving-station-deepslate` does: 4,478 carved pumpkins/h, the same as without.

**Environments.** Rates depend on the game version and server settings (random tick speed, Spigot/Paper hopper and growth settings, simulation distance). Presets: `vanilla`, `paperDefaults`, `donutGuess` – guesses are labelled as such. Test backends refuse environments they cannot reproduce instead of measuring the wrong thing.

**Every number has an origin** (`game-mechanic`, `measured`, `estimate`) and every component a maturity (`draft` → `unverified` → `game-tested` → `server-verified`).


## Reproduce a 3D camera angle

In the viewer's 3D view, orbit the model and select **Figure**.
Copy the resulting URL to reuse the angle in a render. For example: `factory-3d.html?camera=-24,29#figure`.
`camera` takes the azimuth and elevation in degrees. Azimuth 0 looks from +z. Azimuth 90 looks from +x.
Elevation must be greater than −90 and less than 90. The viewer fits the model to the image size.
`#figure` hides the controls. Without `camera` the viewer uses its default angle.

## Economy

With `--prices`, redstack adds revenue, purchases, profit per hour and payback time. See [`market-static`](../packages/market-static/src/index.ts) and the [sample price list](../examples/prices/example.json). The sample uses invented prices.

`redstack optimize` finds the most profitable mix of farms for your AFK spots, accounts and prices. See the [example plan](../examples/plan.json).
The solver accounts for mob caps, server load, market demand and build costs over time.
Farms can supply each other. For example, a bone meal farm can feed kelp cores.
Tests compare the solver with brute force. The same evaluation scores automatic and manual plans.


## Learning from real farms

redstack reads existing schematics, so proven designs can be measured instead of trusted. The *Small Fast Kelp Farm* from donut.build turned out to be a 1 : 1 bone meal → kelp converter (18,000/h) in which two of its four dispensers never fire successfully. The rebuild keeps its redstone core, drops the idle dispensers and lets the router lay the supply hoppers – **6 hoppers and 2 chests instead of 9 hoppers and 6 chests**, same measured output. Details, including a TNT-duper cobblestone farm at ≈ 208,000/h: [experiments/donut-benchmarks.md](experiments/donut-benchmarks.md).

That TNT farm, with its storage hall replaced by shulker loaders that the layout search places and the router connects, packs 103,000 cobblestone/h into boxes with 12 loaders (model 108,000) – and shows the real limit: one `ShulkerLoader` takes 9,000/h, so the full output would need about 23 (or 12 of the two-hopper `FastShulkerLoader`).

<p align="center">
  <img src="images/kelp-farm-3d.png" alt="3D render of the rebuilt kelp farm: a glass water column above a note block and observers, two supply chests on either side whose hoppers lead down into the two dispensers beside the kelp." width="560">
</p>

```ts
export default assembly("kelp-farm", (f) => {
  const core = f.add(KelpBonemealCore).at([0, 0, 0]);
  const west = f.add(SupplyChest, { item: "minecraft:bone_meal" }).at([-1, 3, 1]);
  const east = f.add(SupplyChest, { item: "minecraft:bone_meal" }).at([3, 3, 3]);
  f.route(west.port("out"), core.port("bonemealWest"));   // hoppers placed and oriented by the router
  f.route(east.port("out"), core.port("bonemealEast"));
  f.connect(core.port("kelp"), f.add(PlayerPickup).at([1, 1, 5]).port("in"));
});
```

