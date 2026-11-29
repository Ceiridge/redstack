import { B, M, component, material } from "@redstack/core";

export const streamJoints = ["lichen", "fence", "pane", "sign", "step"] as const;
export type StreamJoint = (typeof streamJoints)[number];

const fence = material("streamFence", "#minecraft:wooden_fences", "oak_fence");
const sign = material("streamSign", "#minecraft:wall_signs", "oak_wall_sign");
const params = { joint: "lichen" as StreamJoint, segments: 3 };
const reachLength = (joint: StreamJoint) => joint === "step" ? 7 : 8;

/** One source and its run of flowing water. Local +z points downstream. */
const Reach = component(
  { name: "StreamReach", params: { joint: params.joint, index: 0 } },
  (c, { joint, index }) => {
    const solid = c.material(M.solid);
    const switchesSides = joint === "lichen" || joint === "fence" || joint === "pane";
    const length = reachLength(joint);
    const wet = index % 2;
    c.fill(solid, [0, -1, 0], [1, -1, length - 1]);
    for (const x of [-1, 2]) c.line(solid, [x, 0, 0], "south", length);
    for (const x of [0, 1]) {
      if (switchesSides && x !== wet) {
        const barrier = joint === "lichen" ? B.of("minecraft:glow_lichen", { down: true })
          : joint === "fence" ? B.of(c.material(fence)) : B.of("minecraft:glass_pane");
        c.line(barrier, [x, 0, 0], "south", length);
      } else {
        if (index === 0 || joint !== "step") c.block(B.water()).at([x, 0, 0]);
        else c.keepClear([x, 0, 0]);
        for (let z = 1; z < length; z++) c.keepClear([x, 0, z]);
      }
    }
    if (index > 0 && joint === "sign") {
      c.fill("minecraft:packed_ice", [0, -1, -1], [1, -1, -1]);
      for (const x of [-1, 2]) c.block(solid).at([x, 0, -1]);
      for (const x of [0, 1]) c.block(B.of(c.material(sign), { facing: x === 0 ? "east" : "west" })).at([x, 0, -1]);
    }
    if (index > 0 && joint === "step") {
      for (const x of [-1, 2]) c.block(solid).at([x, 1, 0]);
    }
  },
);

/**
 * Two-wide loose-item channel. Feed the seam between the lanes from above.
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
    c.fill(c.material(M.solid), [0, 0, -1], [1, 0, -1]);
    for (let i = 0; i < segments; i++) {
      c.add(Reach, { joint, index: i }).at([0, joint === "step" ? -i : 0, i * stride]);
    }
    const y = joint === "step" ? 1 - segments : 0;
    const end = (segments - 1) * stride + length;
    c.input("in", [0, 0, 0], { description: "Loose items aligned on the east edge of the source cell." });
    c.output("out", [[0, y, end], [1, y, end]], { description: "Loose items leaving the open end on the seam." });
    c.passes("in", "out", 71_640, "measured", "Tested load on Fabric 26.3; see docs/experiments/water-streams.md.");
  },
);
