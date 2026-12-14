import type { ResolvedAssembly, ResolvedBlock } from "./assembly.js";
import { behaviourOf } from "./block-classes.js";
import type { Diagnostic } from "./diagnostics.js";
import { DIR_VECTORS, type Vec3, add, isDir, key, rotateDir, rotateVec } from "./geometry.js";
import { checkHopperLocks } from "./hopper-locks.js";
import { resolvedLabels } from "./labels.js";
import type { CheckMechanics } from "./mechanics-checks.js";
import type { BlockRegistry } from "./registry.js";
import { isContainer } from "./routing.js";

const HOPPER = "minecraft:hopper";
const BINS = /^minecraft:(barrel|chest|trapped_chest)$/;
const STEPS = Object.values(DIR_VECTORS);

/** Only a correctly joined double chest shares its slots, drain and player access. */
export function chestJoin(a: ResolvedAssembly, b: ResolvedBlock) {
  const { type, facing } = b.block.props;
  if (!/(^|:)(trapped_)?chest$/.test(b.block.id) || (type !== "left" && type !== "right")) return;
  if (typeof facing !== "string" || !isDir(facing) || facing === "up" || facing === "down") return;
  const toward = rotateDir(facing, type === "left" ? 1 : 3);
  const other = a.blocks.get(key(add(b.pos, DIR_VECTORS[toward])));
  const fits = other && other.block.id === b.block.id && other.block.props.facing === facing && other.block.props.type === (type === "left" ? "right" : "left");
  return { toward, partner: fits ? other : undefined };
}

/** Physical inventory checks. A powered hopper cannot initiate either transfer, but another
 * hopper can still insert into it or pull from it. Check the actuator, not the inventory. */
export function checkInventories(a: ResolvedAssembly, options: { mechanics?: CheckMechanics; registry?: BlockRegistry } = {},
  locks: readonly Diagnostic[] = checkHopperLocks(a, options.mechanics)): Diagnostic[] {
  const out = [...locks];
  const locked = new Set(out.map((d) => key(d.at!)));
  const at = (p: Vec3) => a.blocks.get(key(p));
  const below = (b: ResolvedBlock) => add(b.pos, DIR_VECTORS.down);
  const drains = (b: ResolvedBlock) => at(below(b))?.block.id === HOPPER && !locked.has(key(below(b)));
  const marked = new Set(resolvedLabels(a).flatMap((l) => l.cells.map(key)));
  const storage = new Set<string>();
  const outlets = new Set<string>();
  const transit = new Set<string>();
  for (const i of a.instances.values()) {
    for (const n of i.template.locatedNotes ?? []) if (!n.step?.setupOnly) marked.add(key(add(i.origin, rotateVec(n.at, i.rotation))));
    for (const v of i.template.viewpoints ?? []) if (v.kind === "operator") marked.add(key(add(i.origin, rotateVec(v.at, i.rotation))));
    for (const port of i.ports.values()) {
      if (port.kind === "items" && port.direction === "out") for (const p of port.absCells) outlets.add(key(p));
    }
    for (const r of i.template.rates) {
      if (r.type === "passes") transit.add(i.id);
      if (r.type === "stores") for (const p of i.ports.get(r.port)?.absCells ?? []) storage.add(key(p));
    }
  }
  const feeds = new Map<string, ResolvedBlock>();
  for (const b of a.blocks.values()) {
    if (b.block.id !== HOPPER || locked.has(key(b.pos))) continue;
    const facing = b.block.props.facing ?? "down";
    if (typeof facing !== "string" || !isDir(facing)) continue;
    const target = add(b.pos, DIR_VECTORS[facing]);
    const n = at(target);
    if (n && isContainer(n.block.id)) {
      feeds.set(key(target), b);
      continue;
    }
    // Reserve hoppers can face a wall deliberately. An open output awaits its next component.
    if (drains(b) || storage.has(key(b.pos)) || marked.has(key(b.pos))) continue;
    if (!n && (outlets.has(key(target)) || a.clear.has(key(target)) || !transit.has(b.instanceId))) continue;
    out.push({
      severity: "warning", code: "blocked-hopper", at: b.pos,
      instances: [...new Set([b.instanceId, ...(n ? [n.instanceId] : [])])],
      message: `${b.instanceId}: the hopper at (${key(b.pos)}) faces ${n?.block.id ?? "air"} at (${key(target)}) and has no working drain below. Point it into an inventory or add a hopper below.`,
    });
  }
  const full = (b: ResolvedBlock) => options.registry?.info(b.block.id)?.fullCube ?? !!behaviourOf(b.block.id);
  for (const b of a.blocks.values()) {
    const k = key(b.pos);
    if (!BINS.test(b.block.id) && !marked.has(k)) continue;
    if (!isContainer(b.block.id) && b.block.id !== "minecraft:ender_chest") continue;
    const partner = chestJoin(a, b)?.partner;
    if (partner && b.block.props.type === "right") continue;
    const cells = partner ? [b, partner] : [b];
    const operator = cells.find((c) => marked.has(key(c.pos)));
    const bin = BINS.test(b.block.id);
    const feeder = cells.map((c) => feeds.get(key(c.pos))).find((f) => f !== undefined);
    const drained = cells.some(drains);
    if (bin && feeder && !drained && !operator && cells.some((c) => transit.has(c.instanceId))
      && !cells.some((c) => storage.has(key(c.pos)) || outlets.has(key(below(c))) && !at(below(c)))) {
      out.push({
        severity: "warning", code: "undrained-inventory", at: b.pos,
        instances: [...new Set([feeder, ...cells].map((c) => c.instanceId))],
        message: `${b.instanceId}: the hopper at (${key(feeder.pos)}) fills the ${b.block.id.slice(10)} at (${k}) on a through route, but no hopper can pull from it. Add a working hopper directly under ${partner ? "either half" : "it"}.`,
      });
    }
    // A clear lid alone does not give a player a face to click. Only count known full cubes;
    // partial blocks can leave a narrow sight line, as at the carving hub's output chest.
    if (!operator && (feeder || drained)) continue;
    const walls: ResolvedBlock[] = [];
    const enclosed = cells.every((c) => STEPS.every((step) => {
      const n = at(add(c.pos, step));
      if (!n || (!cells.includes(n) && !full(n))) return false;
      walls.push(n);
      return true;
    }));
    if (enclosed) out.push({
      severity: "warning", code: "inaccessible-inventory", at: (operator ?? b).pos,
      instances: [...new Set([...cells, ...walls].map((c) => c.instanceId))],
      message: `${b.instanceId}: the ${b.block.id.slice(10)} at (${k}) has no exposed face${partner ? " on either half" : ""}. Leave a face open for the operator.`,
    });
  }
  return out;
}
