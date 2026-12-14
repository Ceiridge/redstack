import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type Dir, OPPOSITE, type Vec3, add, eq, isDir, key, rotateDir, sub } from "./geometry.js";
import { type CheckMechanics, planPush } from "./mechanics-checks.js";
import { physicalEvidence } from "./physical-checks.js";
import { dustPoints } from "./routing.js";

const STEPS = Object.values(DIR_VECTORS);
const WIRE = "minecraft:redstone_wire";
const HOPPER = "minecraft:hopper";
const BLOCK = "minecraft:redstone_block";
const DIODE = /^minecraft:(repeater|comparator)$/;
const TORCH = /^minecraft:redstone_(wall_)?torch$/;
const name = (b: ResolvedBlock) => b.block.id.replace(/^minecraft:/, "");
const facing = (b: ResolvedBlock) => {
  const f = b.block.props.facing;
  return typeof f === "string" && isDir(f) ? f : undefined;
};
const sides = (d: Dir) => [DIR_VECTORS[rotateDir(d, 1)], DIR_VECTORS[rotateDir(d, 3)]];
type Lookup = (p: Vec3) => ResolvedBlock | undefined;

/** A filter can start empty. Recognize its feedback, not a component name or a saved comparator state.
 * The filter faces its reader. The first dust steps down to the side of a subtractor that drives the
 * reader's support, locking the drain below the filter. Only the reader stays high after priming. */
function filterReserve(reader: ResolvedBlock, filter: ResolvedBlock, input: Dir, at: Lookup): number {
  const p = reader.pos;
  if (facing(filter) !== OPPOSITE[input] || at(add(filter.pos, DIR_VECTORS.down))?.block.id !== HOPPER) return 0;
  const wire = sub(p, DIR_VECTORS[input]);
  if (at(wire)?.block.id !== WIRE) return 0;
  for (const side of sides(input)) {
    const lock = at(add(add(p, DIR_VECTORS.down), side));
    if (lock?.block.id !== "minecraft:comparator" || lock.block.props.mode !== "subtract") continue;
    const d = facing(lock);
    if (!d || !eq(DIR_VECTORS[d], side) || at(sub(lock.pos, DIR_VECTORS[input]))?.block.id !== WIRE) continue;
    const ref = at(add(lock.pos, side));
    if (ref?.block.id === "minecraft:cake" && Number(ref.block.props.bites ?? 0) === 0) return 14;
    // Unknown stack sizes: only rely on the first dust staying powered.
    if (ref?.block.id === "minecraft:dropper" && ref.block.items?.length) return 1;
  }
  return 0;
}

/** A drain lock pulses during transfer. Power beside the cell above a piston can hold it
 * extended without a neighbor update when the lock releases (Java quasi-connectivity). */
export function checkFilterPistons(a: ResolvedAssembly): Diagnostic[] {
  const at: Lookup = (p) => a.blocks.get(key(p));
  const findings: Diagnostic[] = [];
  for (const reader of a.blocks.values()) {
    if (reader.block.id !== "minecraft:comparator" || reader.block.props.mode === "subtract") continue;
    const d = facing(reader);
    if (!d) continue;
    const filter = at(add(reader.pos, DIR_VECTORS[d]));
    if (filter?.block.id !== HOPPER || !filterReserve(reader, filter, d, at)) continue;
    const lock = at(add(reader.pos, DIR_VECTORS.down));
    if (!lock || behaviourOf(lock.block.id)?.class !== "opaque") continue;
    for (const step of STEPS) {
      if (step[1] > 0) continue;
      const piston = at(add(add(lock.pos, step), DIR_VECTORS.down));
      if (!piston || !/^minecraft:(sticky_)?piston$/.test(piston.block.id)) continue;
      findings.push({
        severity: "warning", code: "filter-piston-power", at: piston.pos,
        instances: [...new Set([piston.instanceId, lock.instanceId, filter.instanceId])],
        message: `${piston.instanceId}: the filter lock at (${key(lock.pos)}) can keep the piston at (${key(piston.pos)}) extended through quasi-connectivity. Move the lock or piston and test a reload during use.`,
      });
    }
  }
  return findings;
}

/** Don't treat a piston clock's moving redstone block as a steady source. */
function movingBlocks(a: ResolvedAssembly, m?: CheckMechanics): Set<string> {
  const moving = new Set<string>();
  for (const b of a.blocks.values()) {
    if (!/^minecraft:(sticky_)?piston$/.test(b.block.id)) continue;
    const d = facing(b);
    if (!d) continue;
    const front = add(b.pos, DIR_VECTORS[d]);
    if (m && String(b.block.props.extended) !== "true") {
      for (const p of planPush(a, m, b.pos, d).toPush) moving.add(key(p));
    } else {
      moving.add(key(front));
      if (b.block.id === "minecraft:sticky_piston") moving.add(key(add(front, DIR_VECTORS[d])));
    }
  }
  return moving;
}

interface Source {
  readonly origin: ResolvedBlock;
  readonly filter: boolean;
}

function torchSupport(b: ResolvedBlock): Vec3 | undefined {
  if (b.block.id === "minecraft:redstone_torch") return add(b.pos, DIR_VECTORS.down);
  const d = facing(b);
  return d && sub(b.pos, DIR_VECTORS[d]);
}

/** Only an isolated torch on a passive block is a reference. A clock can be saved lit. */
function isolatedTorch(b: ResolvedBlock, at: Lookup, pins: Set<string>): boolean {
  const p = torchSupport(b);
  if (!p || pins.has(key(p)) || !behaviourOf(at(p)?.block.id ?? "")) return false;
  return STEPS.every((step) => {
    const neighbor = add(p, step);
    const n = at(neighbor);
    return !pins.has(key(neighbor)) && (!n || n === b || n.block.id === HOPPER || !!behaviourOf(n.block.id));
  });
}

/**
 * Trace steady power, not all potential contacts as in poweredCells. Never infer a lock from
 * enabled=false, nonzero dust power or a lit/triggered snapshot. A stronger steady input can
 * reach further along a wire; a conditional input must never hide an unconditional one.
 */
export function checkSteadyPower(a: ResolvedAssembly, m?: CheckMechanics) {
  const at: Lookup = (p) => a.blocks.get(key(p));
  const lookup = (p: Vec3) => {
    const b = at(p);
    return b && { id: b.block.id, facing: facing(b) };
  };
  const conducts = (b: ResolvedBlock | undefined) => {
    if (!b) return false;
    if (!m) return behaviourOf(b.block.id)?.class === "opaque";
    try {
      return m.isConductor(b.block.id, b.block.props);
    } catch {
      return false; // invalid-block-state reports unknown blocks and properties
    }
  };
  const locks = new Map<string, Diagnostic>();
  const pistons = new Map<string, Diagnostic & { evidence: typeof physicalEvidence.tuning }>();
  const pins = new Set<string>();
  for (const i of a.instances.values()) for (const port of i.ports.values()) {
    if (port.kind === "signal" && port.direction === "in") for (const p of port.absCells) pins.add(key(p));
  }
  const seen = new Map<string, number>();
  const queue: Array<{ emitter: ResolvedBlock; source: Source; strength: number }> = [];
  const emit = (emitter: ResolvedBlock, source: Source, strength: number) => {
    const k = `${source.filter}:${key(emitter.pos)}`;
    if (!(strength > (seen.get(k) ?? 0))) return;
    seen.set(k, strength);
    queue.push({ emitter, source, strength });
  };
  // Side inputs can lock a repeater or suppress a comparator. Do not follow those gates.
  const gated = (b: ResolvedBlock, d: Dir) => String(b.block.props.locked) === "true" || sides(d).some((step) => {
    const side = add(b.pos, step);
    if (pins.has(key(side))) return true;
    const n = at(side);
    if (!n) return false;
    const f = facing(n);
    if (DIODE.test(n.block.id)) return f && eq(DIR_VECTORS[f], step);
    return b.block.id === "minecraft:comparator" && (n.block.id === WIRE || n.block.id === BLOCK);
  });
  let moving: Set<string> | undefined;
  for (const b of a.blocks.values()) {
    if (b.block.id === BLOCK) {
      moving ??= movingBlocks(a, m);
      if (!moving.has(key(b.pos))) emit(b, { origin: b, filter: false }, 15);
    } else if (TORCH.test(b.block.id) && isolatedTorch(b, at, pins)) {
      emit(b, { origin: b, filter: false }, 15);
    } else if (b.block.id === "minecraft:comparator") {
      const d = facing(b);
      if (!d || gated(b, d)) continue;
      const input = at(add(b.pos, DIR_VECTORS[d]));
      if (input?.block.id === "minecraft:cake") {
        emit(b, { origin: input, filter: false }, 2 * (7 - Number(input.block.props.bites ?? 0)));
      } else if (input?.block.id === HOPPER && b.block.props.mode !== "subtract" && conducts(at(add(b.pos, DIR_VECTORS.down)))) {
        emit(b, { origin: input, filter: true }, filterReserve(b, input, d, at));
      }
    }
  }
  for (const { emitter, source, strength } of queue) {
    const p = emitter.pos;
    const id = emitter.block.id;
    const receive = (b: ResolvedBlock, via?: ResolvedBlock) => {
      const from = via?.pos ?? p;
      if (b.block.id === HOPPER) {
        const k = key(b.pos);
        const previous = locks.get(k);
        if (previous && (source.filter || previous.code === "hopper-locked")) return;
        const origin = source.filter ? "the primed filter hopper" : `the ${name(source.origin)}`;
        const path = [emitter, ...(via ? [via] : [])].filter((n) => n !== source.origin)
          .map((n) => ` via ${name(n)} at (${key(n.pos)})`).join("");
        locks.set(k, {
          severity: "warning", code: source.filter ? "hopper-filter-lock" : "hopper-locked", at: b.pos,
          instances: [...new Set([b.instanceId, source.origin.instanceId, emitter.instanceId, ...(via ? [via.instanceId] : [])])],
          message: `${b.instanceId}: the hopper at (${k}) cannot push or pull while ${origin} at (${key(source.origin.pos)}) supplies steady power${path}. Move the hopper or insulate the power path.`,
        });
      } else if (b.block.id === WIRE) {
        // A weakly powered block cannot feed dust. Adjacent dust loses one level.
        if (!via || id !== WIRE) emit(b, source, strength - (id === WIRE ? 1 : 0));
      } else if (b.block.id === "minecraft:repeater") {
        const d = facing(b);
        if (d && eq(add(b.pos, DIR_VECTORS[d]), from) && !gated(b, d)) emit(b, source, 15);
      }
    };
    const send = (target: Vec3) => {
      // Java checks power at the cell *above* the piston, even if the cell is air.
      // Restrict this warning to downward harvesting pistons, not clocks and moving doors.
      const piston = at(add(target, DIR_VECTORS.down));
      if (piston && /^minecraft:(sticky_)?piston$/.test(piston.block.id) && facing(piston) === "down") {
        const head = add(piston.pos, DIR_VECTORS.down);
        if (at(head)?.block.id.endsWith("shulker_box") ||
            a.clear.has(key(head)) && at(add(head, DIR_VECTORS.down))?.block.id === HOPPER) {
          pistons.set(key(piston.pos), {
            severity: "warning", code: "piston-steady-power", at: piston.pos, evidence: physicalEvidence.tuning,
            instances: [...new Set([piston.instanceId, emitter.instanceId, source.origin.instanceId])],
            message: `${piston.instanceId}: steady power from (${key(source.origin.pos)}) via (${key(p)}) reaches the cell above the harvesting piston. Move the feed so the head can retract after a block update.`,
          });
        }
      }
      const b = at(target);
      if (!b) return;
      receive(b);
      // Redstone blocks power mechanisms and dust directly, not opaque blocks beside them.
      if (id === BLOCK || (TORCH.test(id) && target[1] <= p[1]) || !conducts(b)) return;
      for (const step of STEPS) {
        const n = at(add(target, step));
        if (n && n !== emitter) receive(n, b);
      }
    };
    if (id === BLOCK) {
      for (const step of STEPS) send(add(p, step));
    } else if (TORCH.test(id)) {
      const support = torchSupport(emitter)!;
      for (const step of STEPS) if (!eq(add(p, step), support)) send(add(p, step));
    } else if (id === WIRE) {
      send(add(p, DIR_VECTORS.down));
      for (const d of dustPoints(p, lookup)) {
        const side = add(p, DIR_VECTORS[d]);
        if (emitter.block.props[d] !== "none") send(side);
        const solid = conducts(at(side));
        if (solid && conducts(at(add(p, DIR_VECTORS.up)))) continue;
        const stair = at(add(side, solid ? DIR_VECTORS.up : DIR_VECTORS.down));
        if (stair?.block.id === WIRE) emit(stair, source, strength - 1);
      }
    } else {
      send(sub(p, DIR_VECTORS[facing(emitter)!]));
    }
  }
  return { hoppers: [...locks.values()], pistons: [...pistons.values()] };
}

export function checkHopperLocks(a: ResolvedAssembly, m?: CheckMechanics): Diagnostic[] {
  return checkSteadyPower(a, m).hoppers;
}
