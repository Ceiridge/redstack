import { M, type Vec3, add } from "@redstack/core";
import { compostChances } from "@redstack/mechanics";
import { CompostCell, type OperatorRequest, operatorConsole, routeUp } from "@redstack/stdlib";
import { verify } from "@redstack/testing";

// A 100% compost ingredient makes a missing throw visible in the final count.
const item = "minecraft:pumpkin_pie";
const output = "minecraft:bone_meal";
const recipe = { item, chance: compostChances[item]! };

/** Place the receiver against a composter. Return the bone meal from below the floor. */
export function recyclingStation(name: string, maxSize?: Vec3) {
  const request: OperatorRequest = {
    input: { item, perHour: 3500 }, output, palette: "deepslate",
    entry: [0, 0, 3], stands: { min: [0, 0, 0], max: [0, 0, 1] }, maxWalk: 6, maxSize,
    build(f, { from, to, chestTurn }) {
      // The entrance has a post on the east side.
      f.line(M.frame, [1, -1, 3], "up", 3);
      const bin = f.add(CompostCell, { recipe }).attach("in", from);
      routeUp(f, bin.port("out"), to, { item: output, height: 4, rotation: chestTurn });
    },
  };
  return operatorConsole(name, request);
}

export const station = recyclingStation("auto-console");
export default station.design;

export function consoleTrials(plan: typeof station) {
  const { design, operator, drop, lever, chest, throwAim, chestAim } = plan;
  const receiver = add(drop, [0, -1, 0]);
  return {
    paused: () => verify(design.resolve(), {
      name: `${design.name}-paused`, durationTicks: 200, sampleEveryTicks: 40,
      actions: [{ type: "wait", ticks: 100 }, { type: "insert", at: receiver, item, count: 7 }],
      measure: { containers: [receiver], items: [item] },
    }, { throughout: { [item]: 7 }, clean: true }),
    operator: () => verify(design.resolve(), {
      name: `${design.name}-operator`, requires: ["fake-player", "items", "block-updates", "redstone"],
      world: { terrain: "flat", groundY: -20, afkSpot: operator },
      durationTicks: 1200, sampleEveryTicks: 200, repeats: 3,
      actions: [
        { type: "wait", ticks: 100 },
        { type: "open-chest", lookAt: chestAim },
        { type: "use", at: lever, from: operator },
        { type: "wait", ticks: 10 },
        { type: "throw", item, count: 28, lookAt: throwAim },
      ],
      measure: { containers: [chest], items: [output] },
    }, { end: { [output]: 4 }, clean: true }),
  };
}

export const scenarios = consoleTrials(station);
