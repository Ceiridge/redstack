import { B, M, type Vec3, component, hopperItemsPerHour, material } from "@redstack/core";

export const streamJoints = ["lichen", "fence", "pane", "sign", "step", "trapdoor"] as const;
export type StreamJoint = (typeof streamJoints)[number];

const fence = material("streamFence", "#minecraft:wooden_fences", "oak_fence");
const params = { joint: "lichen" as StreamJoint, segments: 3 };
const reachLength = (joint: StreamJoint) => joint === "step" ? 7 : 8;
const deepTaps = [1, 2, 3];

/** One source and its run of flowing water. Local +z points downstream. */
const Reach = component(
  { name: "StreamReach", params: { joint: params.joint, index: 0, collect: false } },
  (c, { joint, index, collect }) => {
    const solid = M.wall;
    const floor = c.materialBlock(M.floor);
    const switchesSides = joint !== "step" && joint !== "sign";
    const align = joint === "trapdoor" && index === 0;
    const length = reachLength(joint);
    const wet = index % 2;
    const lanes = collect ? 1 : 2;
    const walls = [-1, lanes];
    c.fill((p) => collect && deepTaps.includes(p[2]) ? B.hopper().outputTo("down")
      : align && p[0] === 1 && p[2] === 0 ? B.of("minecraft:packed_ice") : floor,
      [0, -1, 0], [lanes - 1, -1, length - 1]);
    for (const x of walls) {
      const first = align && x === lanes ? 1 : 0;
      c.line(solid, [x, 0, first], "south", length - first);
    }
    for (let x = 0; x < lanes; x++) {
      if (switchesSides && x !== wet) {
        const barrier = joint === "lichen" ? B.of("minecraft:glow_lichen", { down: true })
          : joint === "fence" ? B.of(c.material(fence)) : joint === "pane" ? B.of("minecraft:glass_pane")
          : B.of("minecraft:iron_trapdoor", { half: "top", open: false, waterlogged: false });
        c.line(barrier, [x, 0, 0], "south", length);
      } else {
        if (align) c.block(B.chest().with({ waterlogged: true })).at([x, 0, 0]);
        else if (index === 0 || joint !== "step") c.block(B.water()).at([x, 0, 0]);
        else c.keepClear([x, 0, 0]);
        for (let z = 1; z < length; z++) c.keepClear([x, 0, z]);
      }
    }
    if (align) {
      // Incoming items slide west until the chest stops them across the lane seam.
      c.line("minecraft:packed_ice", [2, -1, 0], "east", 3);
      c.line(solid, [2, 0, -1], "east", 3);
      c.line(solid, [3, 0, 1], "east", 2);
      c.block(solid).at([5, 0, 0]);
      c.block(B.water()).at([4, 0, 0]);
      c.keepClear([2, 0, 0], [3, 0, 0]);
    }
    if (index > 0 && joint === "sign") {
      c.fill("minecraft:packed_ice", [0, -1, -1], [lanes - 1, -1, -1]);
      for (const x of walls) c.block(solid).at([x, 0, -1]);
      for (let x = 0; x < lanes; x++) c.block(B.of(c.material(M.streamSign), { facing: x === 0 ? "east" : "west" })).at([x, 0, -1]);
    }
    if (index > 0 && joint === "step") {
      for (const x of [-1, 2]) c.block(solid).at([x, 1, 0]);
    }
  },
);

/**
 * Three downward taps in the deep water after each source. Feed loose items at the inlet.
 * Fabric 26.3: four segments delivered 76,016 slabs/h into twelve boxes at a nominal 80,000/h feed.
 * The first taps fill first. The output capacity applies to the sum across all receivers.
 */
export const DeepWaterDistributor = component(
  { name: "DeepWaterDistributor", status: "game-tested", params: { segments: 4 } },
  (c, { segments }) => {
    if (!Number.isSafeInteger(segments) || segments < 1) throw new Error("DeepWaterDistributor: use a positive integer for segments.");
    const outputs: Vec3[] = [];
    c.block(M.wall).at([0, 0, -1]);
    for (let i = 0; i < segments; i++) {
      const offset = 9 * i;
      c.add(Reach, { joint: "sign", index: i, collect: true }).at([0, 0, offset]);
      for (const z of deepTaps) outputs.push([0, -2, z + offset]);
    }
    c.block(M.wall).at([0, 0, segments * 9 - 1]);
    c.input("in", [0, 0, 0], { description: "Loose items in the source." });
    c.output("out", outputs, { description: "One receiver directly below each tap." });
    c.contract({ startup: "Connect each tap before loading the source.", full: "spill", mechanisms: ["water"],
      endpoints: { in: { role: "intake" }, out: { role: "pickup" } } });
    const hopperLimit = outputs.length * hopperItemsPerHour(c.env);
    c.passes("in", "out", Math.min(hopperLimit, 76_016), segments === 4 && c.env.hopperTransferTicks === 8 && c.env.hopperAmount === 1 ? "measured" : "estimate",
      "Sum across the taps, capped at the tested four-segment load. See docs/experiments/water-streams.md.");
  },
);

/**
 * Two-wide loose-item channel. Feed the seam from above, or use the trapdoor joint's self-aligning side inlet.
 * Each segment has eight cells (seven for a step). Signs add one dry cell.
 * Side-switching joints require aligned items throughout the channel.
 * Fabric 26.3: 71,640 cobblestone/h for each joint with two joints in series.
 * This is a tested load. The saturation rate is unknown.
 */
export const ItemStream = component(
  { name: "ItemStream", status: "game-tested", params },
  (c, { joint, segments }) => {
    if (!streamJoints.includes(joint)) throw new Error(`ItemStream: unknown joint "${joint}".`);
    if (!Number.isSafeInteger(segments) || segments < 1) throw new Error("ItemStream: use a positive integer for segments.");
    const length = reachLength(joint);
    const stride = length + (joint === "sign" ? 1 : 0);
    c.fill(M.wall, [0, 0, -1], [1, 0, -1]);
    for (let i = 0; i < segments; i++) {
      c.add(Reach, { joint, index: i }).at([0, joint === "step" ? -i : 0, i * stride]);
    }
    const y = joint === "step" ? 1 - segments : 0;
    const end = (segments - 1) * stride + length;
    if (joint === "trapdoor") c.input("in", [4, 0, 0], { description: "Drop loose items into the side inlet. The waterlogged chest aligns them." });
    else c.input("in", [0, 0, 0], { description: "Loose items aligned on the east edge of the source cell." });
    c.output("out", [[0, y, end], [1, y, end]], { description: "Loose items leaving the open end on the seam." });
    c.contract({ startup: "Align items on the seam. Collect both exit cells.", full: "spill", mechanisms: ["water"],
      endpoints: { in: { role: "intake" }, out: { role: "pickup" } } });
    c.passes("in", "out", 71_640, "measured", "Tested load on Fabric 26.3; see docs/experiments/water-streams.md.");
  },
);
