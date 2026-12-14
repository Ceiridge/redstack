import type { Conversion, ItemRates } from "@redstack/economy";

/** Letters refer to merged input groups, in first-use order. */
export type CraftGrid = readonly [string, string, string];

export function ingredientGrid(c: Conversion, raw: Record<string, unknown>, resolve: (value: unknown) => string[]): CraftGrid {
  const letter = (index: number) => String.fromCharCode(65 + index);
  if (raw.type === "minecraft:crafting_shapeless") {
    const cells = c.inputs.map((s, i) => letter(i).repeat(s.count)).join("").padEnd(9, ".");
    return [cells.slice(0, 3), cells.slice(3, 6), cells.slice(6)];
  }
  const symbols = new Map<string, string>([[" ", "."]]);
  const groups = c.inputs.map(s => [...s.options].sort().join("|"));
  const key = raw.key as Record<string, unknown>;
  const row = (y: number) => [...((raw.pattern as string[])[y] ?? "")].map(ch => {
    if (!symbols.has(ch)) {
      const index = groups.indexOf(resolve(key[ch]).sort().join("|"));
      if (index < 0) throw new Error(`Unknown ingredient in ${c.id}: ${ch}.`);
      symbols.set(ch, letter(index));
    }
    return symbols.get(ch)!;
  }).join("").padEnd(3, ".");
  return [row(0), row(1), row(2)];
}

/** Recover the workshop's actual materials, even if two tags overlap. */
export function gridMaterials(c: Conversion, inputs: ItemRates): string[] | undefined {
  const left = { ...inputs };
  const selected: string[] = [];
  function match(i: number): boolean {
    const group = c.inputs[i];
    if (!group) return Object.values(left).every(n => n === 0);
    for (const item of group.options) {
      if ((left[item] ?? 0) < group.count) continue;
      left[item]! -= group.count;
      selected[i] = item;
      if (match(i + 1)) return true;
      left[item]! += group.count;
    }
    return false;
  }
  return match(0) ? selected : undefined;
}
