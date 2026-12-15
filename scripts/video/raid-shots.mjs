import { timeline } from "./timeline.mjs";

/** Source ticks come from this take. Spawn times vary with the previous wave's last survivor. */
export function raidPlan(scenario, origin, cues, report) {
  const [deck, sorter, trash, bottles] = cues.switches;
  const { waves, stop } = cues;
  const stock = report.runs[0].samples.at(-1).stored;
  const drained = stop + scenario.durationTicks;
  // Align cuts to whole frames at 30 fps, relative to the first replay tick (5).
  const at = tick => 2 * Math.floor(tick / 2) + 1;
  const clock = { label: "Bottles", block: "lever", from: [-3.6, 2.4, -2.5], to: [-2.7, 1.8, -2.1] };
  const strip = { label: "Deck", focus: [-9.2, -0.5, 0], from: [-7.8, 2.6, 1.8], to: [-6.6, 1.7, 0.6] };
  const shots = [
    { end: 75, label: "Bed", heading: "Hard difficulty", focus: [-1, -3, 0],
      from: [22, 23, 24], to: [21, 17, 18], text: "Keep nearby terrain at least 98 blocks below the bed." },
    { end: 145, label: "Bed", focus: [0.8, 0.9, 0], from: [4, 0.6, 2.8], to: [3.9, 0.4, 1.5],
      text: "Wait for one villager to claim the bed." },
    { end: 211, label: "Totems and saddles", step: 2, heading: "Stock both loaders", focus: [0.9, 0.5, 0.5],
      from: [4.1, 3.2, 4.5], to: [3.6, 2.4, 4.1], text: "Put empty shulker boxes in both supply chests." },
    { end: at(deck - 35), label: "Bottles", block: "chest", heading: "Stock the feeder", focus: [0.5, 0.5, 0],
      from: [4.8, 2.9, 2.6], to: [3.8, 2.2, 2.6], text: "Load ominous bottles above the player." },
    { end: at(sorter - 40), label: "Deck", heading: "Start the top deck", from: [3.7, 2.8, 3], to: [3, 2.3, 2.8],
      text: "Switch the top lever OFF to start the pusher." },
    { end: at(trash - 40), label: "Sorter", heading: "Start the sorter", from: [-4, 2.9, 3.1], to: [-3.2, 2.3, 2.6],
      text: "Switch the outer lever below the shaft OFF." },
    { end: at(bottles - 40), label: "Trash", heading: "Start trash disposal", from: [-3.6, 1.9, 1.6], to: [-2.9, 1.5, 0.8],
      text: "Switch the disposal lever ON." },
    { end: at(bottles + 9), ...clock, heading: "Start bottles last", text: "Switch the bottle clock OFF at the lever." },
    { end: at(bottles + 107), label: "Stand here", heading: "Under the dropper", focus: [0.5, 2.2, 0.5],
      from: [1.4, 0.25, 2.9], to: [1.1, 0.1, 2.5], text: "Face east. Hold right-click on the glass to drink." },
    { end: at(bottles + 195), label: "Stand here", heading: "Inventory", focus: [0.5, 2.1, 0.5],
      from: [2.4, 0.3, 4.4], to: [1.5, 0.5, 4], text: "Fill every slot except the selected slot and offhand." },
    { start: at(waves[0] - 51), end: at(waves[0] + 47), ...strip, heading: "Wave 1  /  45 seconds after Raid Omen",
      text: "The slime pushes raiders off the obsidian strip." },
    { start: at(waves[2] - 28), end: at(waves[2] + 27), ...strip, heading: "Wave 3", from: [-6, 2, -4.5], to: [-6, 2, -3],
      text: "The first ravager enters the shaft." },
    { end: at(waves[2] + 85), label: "Deck", heading: "45 glass rings", focus: [-10, -5, 0],
      from: [-15, 5, 6], travel: [0, -89, 0], text: "Keep the glass rings clear all the way down." },
    { start: at(waves[4] + 27), end: at(waves[4] + 125), label: "Bed", heading: "Wave 5  /  Collection",
      focus: [-2.5, -9.5, -1.5], from: [-3, 6.5, 3], to: [-2.1, 5.3, 2.8],
      text: "The hoppers below the bed collect the drops." },
    { start: at(waves[7] - 42), end: at(waves[7] + 42), ...strip, heading: "Wave 8  /  Bonus wave",
      text: "Omen II or higher adds the eighth wave on Hard." },
    { start: at(stop - 36), end: at(stop + 50), ...clock, heading: "Stop the bottle feed",
      text: "Switch the bottle lever ON. Let the sorter drain." },
    { start: at(drained - 248), end: at(drained - 150), label: "Redstone", step: 3, heading: "Redstone output",
      focus: [1, 0.65, 0.5], from: [2, 0.35, 3.9], to: [1, 0.3, 3.3],
      text: `This raid: ${stock["minecraft:redstone"]} redstone dust in the loader.` },
    { end: at(drained - 45), label: "Totems and saddles", step: 3, heading: "Mixed output",
      focus: [1, 0.45, 0.6], from: [1.8, 0.4, 4.4], to: [1.1, 0.25, 3.6],
      text: `${stock["minecraft:totem_of_undying"]} totems and ${stock["minecraft:saddle"]} saddles. Collect full boxes here.` },
  ];
  return { ...timeline(scenario, origin, "Raid Farm", shots), cues };
}
