import {
  Block, DIR_VECTORS, M, STYLED_ROLES, type Dir, type ResolvedAssembly, type ResolvedBlock, type Vec3,
  add, behaviourOf, eq, interfaces, isContainer, isDir, key, normalizeRotation, pinnedCells, rotateDir, rotateVec, sub,
} from "@redstack/core";
import type { StaticPriceFile } from "@redstack/market-static";
import type { Scenario } from "@redstack/testing";

type Cell = { at: Vec3; instanceId: string; id: string };
export type TrimChange = Cell & (
  | { kind: "remove" }
  | { kind: "swap"; role: string; to: string; beforeBuy: number; afterBuy: number }
  | { kind: "shortcut"; from: Dir; to: Dir; localDirection: Dir; target: Vec3; remove: Vec3[] }
);

/** Production tests can fill chests remotely. Preserve the walking surface even
 * when no selected test sends a player through the entrance. Like operatorSpot,
 * follow level paths with a solid base and two cells of standing space. */
function protectAccess(a: ResolvedAssembly, feet: Vec3[], pin: (p: Vec3) => void) {
  const { up, down, north, south, east, west } = DIR_VECTORS;
  for (const { block, pos } of a.blocks.values()) {
    if (block.role === M.floor.role) feet.push(add(pos, up));
    if (block.id === "minecraft:lever" || block.id.endsWith("_button")) {
      const { facing, face } = block.props;
      if (face === "floor" || face === "ceiling") pin(add(pos, face === "floor" ? down : up));
      else if (typeof facing === "string" && isDir(facing)) pin(sub(pos, DIR_VECTORS[facing]));
    }
  }
  for (const part of interfaces(a)) {
    for (const e of part.endpoints) if (e.spec.role === "operator") feet.push(...e.cells);
  }
  for (const { pos } of a.clear.values()) if (a.clear.has(key(add(pos, up)))) feet.push(pos);
  for (const p of feet) pin(add(p, down)); // A marked tile can also rest on a partial block.
  const seen = new Set<string>();
  for (const p of feet) {
    const k = key(p);
    if (seen.has(k)) continue;
    seen.add(k);
    const base = add(p, down);
    const atFeet = a.blocks.get(k);
    if (!behaviourOf(a.blocks.get(key(base))?.block.id ?? "") || a.blocks.has(key(add(p, up)))
      || (atFeet && atFeet.block.id !== "minecraft:redstone_wire")) continue;
    pin(base);
    for (const step of [north, south, east, west]) feet.push(add(p, step));
  }
}

/** A cell protected by any one scenario is protected throughout the search. */
function protectedCells(suite: readonly Scenario[]) {
  const pinned = pinnedCells(suite[0]!.assembly);
  const pin = (p: Vec3) => pinned.add(key(p));
  for (const s of suite) {
    const feet: Vec3[] = [];
    // At a fractional standing height the footing is in the same block as the feet.
    const stand = ([x, y, z]: Vec3) => feet.push([Math.floor(x), Math.ceil(y), Math.floor(z)]);
    for (const i of s.assembly.instances.values()) {
      const world = (p: Vec3) => add(i.origin, rotateVec(p, i.rotation));
      const local = (p: Vec3) => pin(world(p));
      for (const e of i.template.essential ?? []) local(e.at);
      for (const group of i.template.groups?.values() ?? []) group.forEach(local);
      for (const port of i.ports.values()) port.absCells.forEach(pin);
      for (const v of i.template.viewpoints ?? []) {
        const p = world(v.at);
        // An operator viewpoint can also point at a chest instead of a standing cell.
        if (v.kind === "player" || !s.assembly.blocks.has(key(p))) stand(p);
      }
    }
    for (const frame of s.assembly.frames ?? []) pin(frame.on);
    if (s.world.afkSpot) stand(s.world.afkSpot);
    for (const a of [...s.actions, ...(s.service?.pause ?? []), ...(s.service?.resume ?? [])]) {
      if ("at" in a) pin(a.at);
      if (a.type === "hold-use" && a.standAt) stand(a.standAt);
      if (a.type === "use" && a.from) stand(a.from);
    }
    protectAccess(s.assembly, feet, pin);
    for (const f of s.feeds) pin(f.at);
    s.measure.containers?.forEach(pin);
    s.measure.collect?.forEach(pin);
    for (const cells of Object.values(s.measure.groups ?? {})) cells.forEach(pin);
    if (s.service) pin(s.service.returnBoxesAt);
    // Both backends fill exposed cells at ground level with stone.
    if (s.world.terrain === "flat") {
      for (const b of s.assembly.blocks.values()) if (b.pos[1] === s.world.groundY) pin(b.pos);
    }
  }
  return pinned;
}

const hopper = "minecraft:hopper";
const directions = ["north", "south", "east", "west", "down"] as const;
const cell = (b: ResolvedBlock): Cell => ({ at: b.pos, instanceId: b.instanceId, id: b.block.id });

/** Only cut a detour in the same chain. Never guess a destination from proximity.
 * The bypassed hoppers must have no other feed, drain or declared purpose. */
function shortcut(a: ResolvedAssembly, start: ResolvedBlock, pinned: Set<string>): TrimChange | undefined {
  const at = (p: Vec3) => a.blocks.get(key(p));
  const facing = (b: ResolvedBlock) => directions.find(d => d === (b.block.props.facing ?? "down"));
  const from = facing(start);
  if (!from) return undefined;
  const path = [start];
  for (let n = 0; n < 8; n++) {
    const last = path.at(-1)!;
    const dir = facing(last);
    if (!dir) break;
    const next = at(add(last.pos, DIR_VECTORS[dir]));
    if (!next || path.includes(next) || !isContainer(next.block.id)) break;
    const to = directions.find(d => eq(next.pos, add(start.pos, DIR_VECTORS[d])));
    if (path.length > 1 && to) {
      const rotation = a.instances.get(start.instanceId)!.rotation;
      return {
        ...cell(start), kind: "shortcut", from, to,
        localDirection: rotateDir(to, normalizeRotation(-rotation)), target: next.pos, remove: path.slice(1).map(b => b.pos),
      };
    }
    if (next.block.id !== hopper || next.instanceId !== start.instanceId || pinned.has(key(next.pos))
      || next.block.items || next.block.data || String(next.block.props.enabled) === "false") break;
    const above = at(add(next.pos, DIR_VECTORS.up));
    if (above && above !== last && isContainer(above.block.id)) break;
    if (at(add(next.pos, DIR_VECTORS.down))?.block.id === hopper) break;
    if (Object.entries(DIR_VECTORS).some(([d, v]) => {
      const b = at(sub(next.pos, v));
      return b && b !== last && isContainer(b.block.id) && (b.block.props.facing ?? "down") === d;
    })) break;
    path.push(next);
  }
  return undefined;
}

/** One lazy pass. Read the incumbent again after every yield: edits can overlap. */
export function* trimCandidates(suite: readonly Scenario[], current: () => ResolvedAssembly, prices?: StaticPriceFile): Generator<TrimChange> {
  const pinned = protectedCells(suite);
  for (const k of suite[0]!.assembly.blocks.keys()) {
    const a = current();
    const b = a.blocks.get(k);
    if (!b || b.block.id !== hopper || b.block.data || b.block.items || pinned.has(k) || String(b.block.props.enabled) === "false") continue;
    const edit = shortcut(a, b, pinned);
    if (edit) yield edit;
  }
  const offers = Object.entries(prices?.items ?? {}).filter(([id, q]) => id.startsWith("minecraft:") && q.buy !== undefined && behaviourOf(id))
    .sort(([x, p], [y, q]) => p.buy! - q.buy! || x.localeCompare(y));
  for (const [k, b] of current().blocks) {
    const { id, role, items, data } = b.block;
    const own = behaviourOf(id);
    if (!own || pinned.has(k) || items || data) continue;
    if (current().blocks.size > 1) yield { ...cell(b), kind: "remove" };
    if (!current().blocks.has(k) || !role || STYLED_ROLES[role] !== own.class) continue;
    const beforeBuy = prices?.items[id]?.buy;
    if (beforeBuy === undefined) continue;
    const cheaper = offers.find(([to, q]) => q.buy! < beforeBuy && behaviourOf(to)?.class === own.class);
    if (cheaper) yield { ...cell(b), kind: "swap", role, to: cheaper[0], beforeBuy, afterBuy: cheaper[1].buy! };
  }
}

/** The backend, checks and export all consume this exact map, in the original placement order. */
export function edited(a: ResolvedAssembly, change: TrimChange): ResolvedAssembly {
  const blocks = new Map(a.blocks);
  const k = key(change.at);
  const b = blocks.get(k)!;
  if (change.kind === "remove") blocks.delete(k);
  else if (change.kind === "swap") {
    blocks.set(k, { ...b, block: new Block(change.to).withRole(change.role), restyledFrom: b.restyledFrom ?? change.id });
    // A component may further restrict a styled role with its own material slot.
    const uses = a.materials.filter(m => m.instanceId === b.instanceId && m.slot.role === change.role);
    if (uses.length && !uses.some(m => m.id === change.to)) {
      return { ...a, blocks, materials: [...a.materials, { ...uses[0]!, id: change.to }] };
    }
  } else {
    const { id, props, role } = b.block;
    blocks.set(k, { ...b, block: new Block(id, props, undefined, undefined, role).outputTo(change.to) });
    for (const p of change.remove) blocks.delete(key(p));
  }
  return { ...a, blocks };
}
