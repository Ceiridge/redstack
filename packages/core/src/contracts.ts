import type { ResolvedAssembly } from "./assembly.js";
import { add, key, rotateVec, type Vec3 } from "./geometry.js";
import { isContainer } from "./routing.js";

/** References are local group or port names. No absolute coordinates in a contract. */
export type Endpoint =
  | { role: "supply" | "fuel" | "boxes" | "bulk" | "reserve"; item: string; slots: number; stack?: number }
  | { role: "delivery"; item: string; slots: number; stack?: number; packed?: boolean; shared?: readonly string[] }
  | { role: "control"; startPowered: boolean }
  | { role: "start" }
  | { role: "intake" | "buffer" | "rejects" | "pickup" | "probe" | "operator"; item?: string };

export interface MachineContract {
  readonly endpoints: Readonly<Record<string, Endpoint>>;
  readonly startup: string;
  readonly full: "hold" | "overflow" | "spill" | "unknown";
  /** Operating hours between visits, which can be shorter than the fill time. */
  readonly service?: {
    readonly hours: number;
    readonly reason: string;
    /** Cap sales at the quantity collected per visit, without slowing the upstream flow model. */
    readonly measuredPickup?: { readonly counts: Readonly<Record<string, number>>; readonly source: string };
  };
  readonly mechanisms?: readonly ("filter" | "loader" | "water" | "player" | "smelter" | "crafter")[];
}

/** Include undeclared parts so missing operating information remains visible. */
export function interfaces(a: ResolvedAssembly) {
  return [...a.instances.values()].map(({ id, template: t, origin, rotation }) => {
    const world = (p: Vec3) => add(origin, rotateVec(p, rotation));
    const groups = new Map([...t.groups ?? []].map(([name, cells]) => [name, cells.map(world)]));
    const ports = [...t.portView.values()].map(p => ({ ...p, cells: p.cells.map(world) }));
    const endpoints = Object.entries(t.contract?.endpoints ?? {}).map(([name, spec]) => {
      const cells = groups.get(name) ?? ports.find(p => p.name === name)?.cells;
      if (!cells?.length) throw new Error(`${id}: declare a group or port for "${name}".`);
      if (new Set(cells.map(key)).size !== cells.length) throw new Error(`${id}: duplicate cells in "${name}".`);
      if ("slots" in spec) {
        if (!spec.item || !Number.isSafeInteger(spec.slots) || spec.slots <= 0 ||
            ![1, 16, 64].includes(spec.stack ?? 64)) throw new Error(`${id}: check item, slots and stack size of "${name}".`);
        if (spec.role === "delivery" && spec.shared && (!spec.packed || new Set([spec.item, ...spec.shared]).size !== spec.shared.length + 1)) {
          throw new Error(`${id}: use distinct products for shared packed deliveries.`);
        }
      }
      for (const cell of cells) {
        const block = a.blocks.get(key(cell))?.block;
        if (spec.role === "start" && !block?.id.endsWith("_button")) throw new Error(`${id}: place a start button at ${key(cell)}.`);
        if (spec.role === "control" && (block?.id !== "minecraft:lever" || block.props.powered !== !spec.startPowered)) {
          throw new Error(`${id}: save the lever "${name}" in the stopped position at ${key(cell)}.`);
        }
        if ("slots" in spec && (!block || !isContainer(block.id))) throw new Error(`${id}: missing inventory "${name}" at ${key(cell)}.`);
        if ("slots" in spec && block) {
          const capacity = /chest$|:barrel$|shulker_box$/.test(block.id) ? 27 : block.id === "minecraft:hopper" ? 5 :
            /:(dropper|dispenser|crafter)$/.test(block.id) ? 9 : undefined;
          if (capacity && spec.slots > capacity) throw new Error(`${id}: "${name}" exceeds ${capacity} slots at ${key(cell)}.`);
        }
      }
      return { name, cells, spec };
    });
    return {
      id, type: t.typeName, status: t.status, ports, groups: Object.fromEntries(groups), endpoints,
      startup: t.contract?.startup, service: t.contract?.service, full: t.contract?.full ?? "unknown", mechanisms: t.contract?.mechanisms ?? [],
      rates: t.rates, delays: t.delays ?? [], requirements: t.datasheet ?? [],
      blocks: t.blocks.map(b => world(b.pos)), clear: t.clear.map(world),
    };
  });
}
