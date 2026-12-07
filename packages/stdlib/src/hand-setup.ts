/**
 * Instructions for what a player must put into blocks by hand: a schematic carries container contents and a
 * crafter's locked slots, but Litematica only places the blocks. The `build-by-hand` check asks for a note at
 * every such block; these helpers word them the same way everywhere.
 */

const SLOT_NAMES = ["top left", "top middle", "top right", "middle left", "centre", "middle right", "bottom left", "bottom middle", "bottom right"];
const name = (id: string) => id.replace(/^minecraft:/, "").replace(/_/g, " ");

/** "Seed this crafter: 1 paper middle left, …; then lock the other 7 slots (click them: red cross)." */
export function crafterSetup(seed: ReadonlyArray<{ readonly slot: number; readonly id: string; readonly count: number }>, disabled: readonly number[], why = ""): string {
  const put = seed.map((s) => `${s.count} ${name(s.id)} ${SLOT_NAMES[s.slot]}`).join(", ");
  const lock = disabled.length
    ? disabled.length === 9 - seed.length && seed.length
      ? `lock the other ${disabled.length} slots`
      : `lock the slots ${disabled.map((i) => SLOT_NAMES[i]).join(", ")}`
    : "";
  const steps = [put ? `put ${put}` : "", lock ? `${lock} (click each empty slot until it shows a red cross)` : ""].filter(Boolean);
  return `By hand, before items reach it: open this crafter, ${steps.join(", then ")}.${why ? ` ${why}` : ""}`;
}

/** "Fill this dropper with 1,234 cobblestone and leave them there: …" */
export function referenceSetup(item: string, count: number, why: string): string {
  return `By hand: put exactly ${count.toLocaleString("en-US")} ${name(item)} into this dropper and leave them there. ${why}`;
}
