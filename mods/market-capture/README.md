# redstack market capture (Fabric client mod)

Writes the items of every container screen you open to `.minecraft/redstack/captures/<date>.jsonl`. That covers server-shop worth lists, order lists and auction pages. Each page becomes one JSON line, with each item's id, count, tooltip, potion type, an enchanted flag and the contents of shulker boxes. `redstack market import` reads the prices into the price sheet (see [docs/ECONOMY.md](../../docs/ECONOMY.md)).

The mod only reads. It does not click and sends nothing to the server. You turn the pages yourself. A page is written when its contents have stayed the same for 5 ticks. The action bar then shows "redstack: page saved (n items)". The player's own inventory and the creative screen are ignored.

Built for Minecraft 26.1.2 with Fabric Loader 0.19.5 and Fabric API 0.155.2+26.1.2 (client only, Java 25). Mod Menu (18.0.0) is optional: it only gives the on/off switch a screen.

## Build

```
cd mods/market-capture
JAVA_HOME="C:/Program Files/Java/jdk-25.0.2" ./gradlew build
```

The jar is `build/libs/redstack-market-capture-0.2.0.jar`. Copy it into the instance's `mods` folder.

## Use

0. Switch it on: Mod Menu → redstack market capture → Configure → "Capture: ON". It is off by default and stays as you leave it (config/redstack-market-capture.properties). Switch it off again when you are done.
1. Open `/worth`, `/orders` or `/ah` and turn the pages.
2. For the order flow (how many items sellers deliver per hour), search the same item's orders again 2 hours or more later and turn all its pages again.
3. Run `redstack market import <path to .minecraft>/redstack/captures/<date>.jsonl`.

The import lists:
- the pages by title;
- the prices it changed in the sheet;
- every tooltip line with a `$` amount that it could not assign. If such lines appear, `packages/market-donut/src/captures.ts` needs a rule for them.

Check the server's rules on client mods. This mod changes nothing in the game. It only saves what the screen shows.
