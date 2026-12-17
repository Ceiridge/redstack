/**
 * Game-mechanics tables generated from the running game (docs/MECHANICS.md):
 * block facts (piston behaviour, conduction, vibration occlusion, ...), item
 * stack sizes and durability, fuels, compost chances, vibration frequencies
 * and timing. One data module per game version; the top-level functions use
 * the newest, `mechanicsFor(version)` any other.
 */

import { VERSIONS } from "./data/index.js";
import type {
  BlockData,
  BlockFacts,
  GameEventFacts,
  ItemFacts,
  ItemProcessingData,
  MechanicsData,
  PushReaction,
  StateFacts,
  StateField,
  Timing,
} from "./types.js";

export type * from "./types.js";
export * from "./raids.js";
export * from "./mining.js";

/** Block-state property values as given to a block, e.g. { extended: true, facing: "north" } */
export type StateProps = Readonly<Record<string, string | number | boolean>>;

export interface Mechanics extends ItemProcessingData {
  readonly version: string;
  readonly dataVersion: number;
  readonly timing: Timing;
  /**
   * All facts of a block. `blockId` may carry a state ("minecraft:piston[extended=true]"),
   * or pass `props`; state facts then hold for that state (unset properties keep their
   * default). Throws on an unknown block or property.
   */
  blockFacts(blockId: string, props?: StateProps): BlockFacts;
  itemFacts(itemId: string): ItemFacts;
  gameEventFacts(event: string): GameEventFacts;
  /** Comparator output of a sculk sensor hearing `event` ("shear" or "minecraft:shear"); 0 if it is no vibration. Throws on an unknown event. */
  vibrationFrequency(event: string): number;
  pushReaction(blockId: string, props?: StateProps): PushReaction;
  isConductor(blockId: string, props?: StateProps): boolean;
  occludesVibrations(blockId: string): boolean;
  dampensVibrations(blockId: string): boolean;
  /** Slime and honey: a moving sticky block takes its movable neighbours along */
  isSticky(blockId: string): boolean;
  /** Whether a moving `a` takes `b` along or the other way round (PistonStructureResolver#canStickToEachOther) */
  canStickTo(a: string, b: string): boolean;
  blockIds(): string[];
  itemIds(): string[];
  gameEventIds(): string[];
}

/** "shear" → "minecraft:shear"; ids with a namespace stay as they are. */
function namespaced(id: string): string {
  return id.includes(":") ? id : `minecraft:${id}`;
}

/** Splits "minecraft:piston[extended=true,facing=up]" into id and properties. */
function parseBlock(text: string, props: StateProps | undefined): { id: string; props: Record<string, string> } {
  const m = /^([^[\]]+)(?:\[([^\]]*)\])?$/.exec(text.trim());
  if (!m) throw new Error(`"${text}" is not a block id (expected e.g. minecraft:piston or minecraft:piston[extended=true]).`);
  const out: Record<string, string> = {};
  for (const pair of (m[2] ?? "").split(",").filter((p) => p.trim())) {
    const [k, v, ...extra] = pair.split("=");
    if (!k || v === undefined || extra.length) throw new Error(`"${text}": "${pair}" is not property=value.`);
    out[k.trim()] = v.trim();
  }
  for (const [k, v] of Object.entries(props ?? {})) out[k] = String(v);
  return { id: namespaced(m[1]!), props: out };
}

function stateFacts(id: string, block: BlockData, props: Record<string, string>): StateFacts {
  for (const k of Object.keys(props)) {
    if (!(k in block.defaultState)) {
      const known = Object.keys(block.defaultState);
      throw new Error(`${id} has no property "${k}" (it has: ${known.length ? known.join(", ") : "none"}).`);
    }
  }
  const facts: Record<StateField, StateFacts[StateField]> = { ...pick(block) };
  for (const dep of block.byState ?? []) {
    const key = dep.properties.map((p) => `${p}=${props[p] ?? block.defaultState[p]}`).join(",");
    const value = dep.values[key];
    if (value === undefined) throw new Error(`${id}: no state with ${key}.`);
    facts[dep.field] = value;
  }
  return facts as unknown as StateFacts;
}

function pick(b: BlockData): StateFacts {
  return {
    pushReaction: b.pushReaction,
    conductor: b.conductor,
    signalSource: b.signalSource,
    analogOutput: b.analogOutput,
    replaceable: b.replaceable,
    blockEntity: b.blockEntity,
    fullCube: b.fullCube,
    randomTicks: b.randomTicks,
    destroyTime: b.destroyTime,
  };
}

/** Accessors over one version's tables. */
export function mechanicsOf(data: MechanicsData): Mechanics {
  const block = (blockId: string, props?: StateProps): BlockFacts => {
    const parsed = parseBlock(blockId, props);
    const b = data.blocks[parsed.id];
    if (!b) throw new Error(`Unknown block ${parsed.id} in Minecraft ${data.version}.`);
    return { id: parsed.id, ...b, ...stateFacts(parsed.id, b, parsed.props) };
  };
  const gameEvent = (event: string): GameEventFacts => {
    const id = namespaced(event.trim());
    const e = data.gameEvents[id];
    if (!e) throw new Error(`Unknown game event ${id} in Minecraft ${data.version} (e.g. minecraft:shear, minecraft:block_place).`);
    return { id, ...e };
  };
  return {
    version: data.version,
    dataVersion: data.dataVersion,
    fuels: data.fuels,
    compostChances: data.compostChances,
    timing: data.timing,
    blockFacts: block,
    itemFacts(itemId) {
      const id = namespaced(itemId.trim());
      const i = data.items[id];
      if (!i) throw new Error(`Unknown item ${id} in Minecraft ${data.version}.`);
      return { id, ...i };
    },
    gameEventFacts: gameEvent,
    vibrationFrequency: (event) => gameEvent(event).frequency,
    pushReaction: (blockId, props) => block(blockId, props).pushReaction,
    isConductor: (blockId, props) => block(blockId, props).conductor,
    occludesVibrations: (blockId) => block(blockId).occludesVibrations,
    dampensVibrations: (blockId) => block(blockId).dampensVibrations,
    isSticky: (blockId) => block(blockId).sticky,
    canStickTo(a, b) {
      const [x, y] = [block(a), block(b)];
      return (x.sticky || y.sticky) && !(x.notStickingTo ?? []).includes(y.id) && !(y.notStickingTo ?? []).includes(x.id);
    },
    blockIds: () => Object.keys(data.blocks),
    itemIds: () => Object.keys(data.items),
    gameEventIds: () => Object.keys(data.gameEvents),
  };
}

/** Game versions with tables, oldest first. */
export const MECHANICS_VERSIONS: readonly string[] = VERSIONS.map((v) => v.version);

/** The tables of one game version. Throws when that version has none (generate them: docs/MECHANICS.md). */
export function mechanicsFor(version: string): Mechanics {
  const data = VERSIONS.find((v) => v.version === version);
  if (!data) throw new Error(`No mechanics tables for Minecraft ${version} (have: ${MECHANICS_VERSIONS.join(", ")}). Generate them: docs/MECHANICS.md.`);
  return mechanicsOf(data);
}

const newest = VERSIONS[VERSIONS.length - 1];
if (!newest) throw new Error("@redstack/mechanics has no data module; run pnpm mechanics:dump.");
const latest = mechanicsOf(newest);

/** The game version the top-level functions answer for. */
export const MECHANICS_VERSION: string = latest.version;
export const timing: Timing = latest.timing;
export const fuels = latest.fuels;
export const compostChances = latest.compostChances;
export const blockFacts = latest.blockFacts;
export const itemFacts = latest.itemFacts;
export const gameEventFacts = latest.gameEventFacts;
export const vibrationFrequency = latest.vibrationFrequency;
export const pushReaction = latest.pushReaction;
export const isConductor = latest.isConductor;
export const occludesVibrations = latest.occludesVibrations;
export const dampensVibrations = latest.dampensVibrations;
export const isSticky = latest.isSticky;
export const canStickTo = latest.canStickTo;
export const blockIds = latest.blockIds;
export const itemIds = latest.itemIds;
export const gameEventIds = latest.gameEventIds;
export * from "./container.js";
