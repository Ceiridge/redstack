import { demonstration } from "../../examples/dist/box-washer.js";
import { timeline } from "./timeline.mjs";

export function boxWasher(origin) {
  const scenario = demonstration();
  const lever = { label: "Feed", focus: [0.5, 0.5, 0.78], from: [-2, 1.25, -2.18], to: [-1.5, 1.05, -1.88] };
  const cauldron = { label: "Cauldron", focus: [0.35, 0.6, 0.5], from: [2.45, 2.9, 1.3], to: [2.15, 2.7, 1.2] };
  const shots = [
    { end: 65, label: "Water", focus: [-0.2, 1, 0.5], from: [2.2, 7.5, -5], to: [1.2, 6.6, -5],
      text: "Fill both ends of the trough. Keep the slab dry." },
    { end: 115, ...cauldron, text: "Fill the cauldron to level 3." },
    { end: 185, label: "Input", from: [-2.8, 1.2, -2.7], to: [-2.5, 1.1, -2.5],
      text: "Keep one dyed box. Load up to 53 more above." },
    { end: 255, ...lever, text: "Switch the lever OFF with an empty hand. Wait 1 s." },
    { end: 331, label: "Stand", heading: "Stand under the dropper",
      focus: [0.5, 1.95, 0.5], from: [0.75, 0.15, -2.25], to: [0.45, 0.07, -1.45],
      text: "Dyed box in slot 1. One empty bucket offhand." },
    { end: 407, label: "Stand", aim: true, text: "Face east. Aim below the piston. Hold right-click." },
    { end: 467, label: "Stand", heading: "Wash and place", focus: [3.62, 1.45, 0.5], from: [0.02, 0.35, -1.12], to: [0.18, 0.35, -1.12],
      text: "Keep holding. The piston breaks each plain box." },
    { end: 535, ...cauldron, heading: "Automatic refill", from: [1.55, 2.8, 0.7], to: [1.35, 2.65, 0.55],
      text: "The bucket refills the cauldron every cycle." },
    { end: 605, ...lever, heading: "Pause the feed", text: "After the last box, release and switch the lever ON." },
    { end: 695, label: "Output", heading: "Collect the batch", focus: [1, 0.4, 0.6], from: [1.4, 0.97, 2.8], to: [1, 0.85, 2.4],
      text: "Collect the 16 plain boxes from the lower chest." },
  ];
  return { scenario, plan: timeline(scenario, origin, "Box Washer", shots) };
}
