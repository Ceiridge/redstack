/**
 * `redstack probe <module.js> <name> [--at 0,20,100] [--json]` – a mechanism experiment in seconds.
 *
 * Builds one scenario of the module (`scenarios: Record<string, () => Scenario>`) on the Fabric test server, runs
 * its actions, then prints the build at each tick of `--at` (counted after the actions, default: the scenario's
 * duration): one slice per height with a letter per block, the items on the ground, in hopper minecarts and in
 * containers. No fake player and no long measurement: for deterministic mechanics (pistons, flying machines,
 * item paths, collection), with grown plants set in place.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { FabricCarpetBackend, type ProbeSnapshot } from "@redstack/backend-fabric";
import type { Vec3 } from "@redstack/core";
import type { Scenario } from "@redstack/testing";

export interface ProbeOptions {
  readonly at?: string;
  readonly json: boolean;
}

/** One letter per block kind, stable across snapshots: the first letters of its name, then digits */
export function legend(ids: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>(["."]);
  for (const full of ids) {
    const id = full.replace(/^minecraft:/, "").replace(/\[.*$/, "");
    if (out.has(id)) continue;
    const pick = [...id.replace(/_/g, "")].find((c) => !used.has(c)) ?? [...id.toUpperCase()].find((c) => !used.has(c)) ?? [..."0123456789*#@%&"].find((c) => !used.has(c)) ?? "?";
    used.add(pick);
    out.set(id, pick);
  }
  return out;
}

const FACING_MARK: Readonly<Record<string, string>> = { north: "^", south: "v", east: ">", west: "<", up: "+", down: "-" };

/** Text slices of a snapshot, top layer first: z grows downwards, x to the right */
export function slices(s: ProbeSnapshot, letters: ReadonlyMap<string, string>): string[] {
  const cells = [...s.blocks.keys()].map((k) => k.split(",").map(Number) as unknown as Vec3);
  for (const i of s.items) cells.push(i.at.map(Math.floor) as unknown as Vec3);
  if (!cells.length) return ["(empty)"];
  const lo = [0, 1, 2].map((i) => Math.min(...cells.map((c) => c[i]!)));
  const hi = [0, 1, 2].map((i) => Math.max(...cells.map((c) => c[i]!)));
  const items = new Map<string, number>();
  for (const i of s.items) {
    const k = i.at.map(Math.floor).join(",");
    items.set(k, (items.get(k) ?? 0) + i.count);
  }
  const out: string[] = [];
  for (let y = hi[1]!; y >= lo[1]!; y--) {
    const rows: string[] = [];
    for (let z = lo[2]!; z <= hi[2]!; z++) {
      let row = "";
      for (let x = lo[0]!; x <= hi[0]!; x++) {
        const b = s.blocks.get(`${x},${y},${z}`);
        const id = b?.replace(/^minecraft:/, "").replace(/\[.*$/, "");
        const facing = /facing=(\w+)/.exec(b ?? "")?.[1];
        const ch = id ? letters.get(id) ?? "?" : items.has(`${x},${y},${z}`) ? "*" : ".";
        row += ch + (facing && /piston|observer|dispenser|dropper|hopper|repeater|comparator/.test(id ?? "") ? FACING_MARK[facing] ?? " " : items.has(`${x},${y},${z}`) && id ? "*" : " ");
      }
      rows.push(`${String(z).padStart(4)} ${row}`);
    }
    out.push(`y=${y}   x ${lo[0]}…${hi[0]}\n${rows.join("\n")}`);
  }
  return out;
}

export async function probeCommand(modulePath: string, names: readonly string[], opts: ProbeOptions): Promise<void> {
  const mod = (await import(pathToFileURL(resolve(modulePath)).href)) as { scenarios?: Record<string, () => Scenario> };
  const all = mod.scenarios;
  if (!all) throw new Error(`${modulePath} exports no "scenarios".`);
  if (!names.length) throw new Error(`Name a scenario: ${Object.keys(all).join(", ")}`);
  const password = process.env["REDSTACK_RCON_PASSWORD"];
  if (!password) throw new Error("probe needs the Fabric test server: REDSTACK_RCON_PASSWORD is not set.");
  const backend = new FabricCarpetBackend({
    host: process.env["REDSTACK_RCON_HOST"] ?? "127.0.0.1",
    port: Number(process.env["REDSTACK_RCON_PORT"] ?? 25575),
    password,
    worldDir: process.env["REDSTACK_WORLD_DIR"] ?? resolve("../redstack-server/server/world/dimensions/minecraft/overworld"),
  });
  for (const name of names) {
    const make = all[name];
    if (!make) throw new Error(`No scenario "${name}" in ${modulePath}.`);
    const s = make();
    const at = opts.at ? opts.at.split(",").map(Number) : [s.durationTicks];
    const snaps = await backend.probe(s, at);
    if (opts.json) {
      console.log(JSON.stringify(snaps.map((x) => ({ ...x, blocks: Object.fromEntries(x.blocks) })), null, 2));
      continue;
    }
    const letters = legend(snaps.flatMap((x) => [...x.blocks.values()]));
    console.log(`== ${name}\nlegend: ${[...letters].map(([id, c]) => `${c}=${id}`).join(" ")}  *=items  >^<v+- facing`);
    for (const snap of snaps) {
      console.log(`\n-- tick ${snap.tick}`);
      console.log(slices(snap, letters).join("\n\n"));
      const sum = (l: ReadonlyArray<{ contents: ReadonlyArray<[string, number]> }>) => {
        const m = new Map<string, number>();
        for (const e of l) for (const [id, n] of e.contents) m.set(id, (m.get(id) ?? 0) + n);
        return [...m].map(([id, n]) => `${n} ${id.replace(/^minecraft:/, "")}`).join(", ") || "none";
      };
      const ground = new Map<string, number>();
      for (const i of snap.items) ground.set(i.item, (ground.get(i.item) ?? 0) + i.count);
      console.log(`ground: ${[...ground].map(([id, n]) => `${n} ${id.replace(/^minecraft:/, "")}`).join(", ") || "none"}${snap.items.length ? ` at ${snap.items.slice(0, 12).map((i) => `(${i.at.join(",")})`).join(" ")}` : ""}`);
      console.log(`hopper minecarts: ${snap.carts.length} holding ${sum(snap.carts)}${snap.carts.length ? ` at ${snap.carts.map((c) => `(${c.at.join(",")})`).join(" ")}` : ""}`);
      console.log(`containers: ${sum(snap.containers)}`);
    }
  }
}
