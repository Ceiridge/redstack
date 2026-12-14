import { type Assembly, type ResolvedAssembly, type ResolvedBlock, assembly } from "./assembly.js";
import { blockEntitySnbt, formatBlock } from "./blocks.js";
import { type Vec3, add, key, rotateVec, sub } from "./geometry.js";
import { sliceLabels } from "./labels.js";

type Axis = 0 | 1 | 2;
const axes = [0, 1, 2] as const;
const state = (b?: ResolvedBlock) => b && formatBlock(b.block) + blockEntitySnbt(b.block);
function extent(cells: Vec3[]) {
  const end = (fn: typeof Math.min, i: Axis) => cells.reduce((n, p) => fn(n, p[i]), cells[0]![i]);
  const corner = (fn: typeof Math.min): Vec3 => [end(fn, 0), end(fn, 1), end(fn, 2)];
  return { min: corner(Math.min), max: corner(Math.max) };
}

/** A rectangular Litematica paste. All replaces air too; None only writes into air. */
export function extension(from: Assembly, to: Assembly, options: { name?: string; axis?: Axis } = {}) {
  const before = from.resolve(), next = to.resolve();
  const changed: Vec3[] = [];
  let replace: "None" | "All" = "None";
  for (const k of new Set([...before.blocks.keys(), ...next.blocks.keys()])) {
    const old = before.blocks.get(k), target = next.blocks.get(k);
    if (state(old) === state(target)) continue;
    if (old) replace = "All";
    changed.push((target ?? old)!.pos);
  }
  if (!changed.length) throw new Error("No changed blocks. Choose a larger build.");
  const box = extent(changed);
  const contains = (p: Vec3) => axes.every(i => p[i] >= box.min[i] && p[i] <= box.max[i]);
  const inSlice = (p: Vec3) => options.axis === undefined ? contains(p)
    : p[options.axis] >= box.min[options.axis] && p[options.axis] <= box.max[options.axis];
  const blocks = [...next.blocks.values()].filter(b => inSlice(b.pos));
  if (!blocks.length) throw new Error("A removal-only extension cannot be exported.");
  const paste = extent(blocks.map(b => b.pos));
  const offset = sub(paste.min, extent([...before.blocks.values()].map(b => b.pos)).min);
  const inventories = [...before.blocks.values()].filter(b => replace === "All" && inSlice(b.pos)
    && axes.every(i => b.pos[i] >= paste.min[i] && b.pos[i] <= paste.max[i])
    && (/chest|hopper|dispenser|dropper|barrel|crafter|smoker|furnace|shulker_box|brewing_stand/.test(b.block.id) || b.block.items?.length)).map(b => b.pos);
  const slice = assembly(options.name ?? `${to.name}-extension`, f => {
    for (const b of blocks) f.block(b.block).at(b.pos);
    for (const [k, c] of next.clear) if (inSlice(c.pos) && !next.blocks.has(k)) f.keepClear(c.pos);
    const seen = new Set<string>();
    for (const i of next.instances.values()) {
      const abs = (p: Vec3) => add(i.origin, rotateVec(p, i.rotation));
      for (const note of i.template.locatedNotes ?? []) {
        const at = abs(note.at), id = `${key(at)}|${note.text}`;
        if (!inSlice(at) || !next.blocks.has(key(at)) || seen.has(id)) continue;
        seen.add(id);
        f.note(note.text, at);
      }
      for (const n of i.template.accepted ?? []) if (inSlice(abs(n.at))) f.accept(n.code, abs(n.at), n.reason);
    }
    for (const l of sliceLabels(next, inSlice)) f.label(l.cells, l.item, { frame: l.frame });
    f.note(`Paste with Litematica's replace mode "${replace}". Offset the lowest north-west corner by [${offset.join(", ")}] from the current schematic.` +
      (inventories.length ? ` Empty ${inventories.length} affected containers first.` : ""));
  });
  /** Replay the actual block bounds, also on a later pair of builds to prove repeatability. */
  const verify = (a: ResolvedAssembly, b: ResolvedAssembly, shift: Vec3 = [0, 0, 0]) => {
    const result = new Map(a.blocks);
    if (replace === "All") for (const [k, v] of result) {
      if (axes.every(i => v.pos[i] >= paste.min[i] + shift[i] && v.pos[i] <= paste.max[i] + shift[i])) result.delete(k);
    }
    for (const block of blocks) {
      const k = key(add(block.pos, shift));
      if (!result.has(k)) result.set(k, block);
    }
    for (const k of new Set([...b.blocks.keys(), ...result.keys()])) {
      if (state(b.blocks.get(k)) !== state(result.get(k))) throw new Error(`Extension mismatch at ${k}. Check the offset and paste bounds.`);
    }
  };
  verify(before, next);
  return { slice, offset, replace, inventories, changed, verify };
}
