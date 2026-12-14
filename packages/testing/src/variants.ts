import type { Scenario } from "./index.js";

type Axis = string | number | boolean;
type Grid = Record<string, readonly Axis[]>;
type Point<T extends Grid> = { readonly [K in keyof T]: T[K][number] };

/** Enumerate cheap parameter combinations now. Build only the candidates selected for screening. */
export function variantGrid<const T extends Grid>(
  prefix: string, axes: T, make: (point: Point<T>) => Scenario,
  accept: (point: Point<T>) => boolean = () => true,
): Record<string, () => Scenario> {
  const entries = Object.entries(axes);
  const safe = (s: string) => /^[a-z0-9][a-z0-9_.-]*$/i.test(s);
  if (!safe(prefix) || !entries.length) throw new Error("Specify a file-safe prefix and one or more axes.");
  let count = 1;
  for (const [key, values] of entries) {
    if (!safe(key) || !values.length || values.some(v => !safe(String(v).replace(/^-/, "")) || typeof v === "number" && !Number.isFinite(v))) {
      throw new Error(`Use file-safe names and finite values for axis ${key}.`);
    }
    count *= values.length;
    if (count > 10000) throw new Error("Narrow the grid to at most 10,000 combinations.");
  }
  const factories: Record<string, () => Scenario> = {};
  function visit(i: number, name: string, values: Record<string, Axis>) {
    const axis = entries[i];
    if (axis) {
      const [key, choices] = axis;
      for (const v of choices) visit(i + 1, `${name}-${key}-${v}`, { ...values, [key]: v });
      return;
    }
    const point = Object.freeze(values) as Point<T>;
    if (!accept(point)) return;
    if (Object.hasOwn(factories, name)) throw new Error(`Duplicate variant ${name}. Use distinct axis values.`);
    factories[name] = () => ({ ...make(point), name });
  }
  visit(0, prefix, {});
  return factories;
}
