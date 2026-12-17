/**
 * Test backend: a running Fabric server with Carpet, controlled over RCON.
 *
 * Per run:
 *  1. Load the test area (forceload), clear it, remove items, lay a catch floor
 *  2. Place blocks bottom-up (the game is frozen, nothing moves yet)
 *  3. Put a Carpet fake player at the AFK spot, on a glass platform unless the
 *     design has a floor there – without a player nearby there are no random
 *     ticks and no spawns; then run the preparation actions
 *  4. Keep the game frozen and advance it with `tick sprint`; measure the
 *     storage after each step, using the actual game time
 *  5. Collect events with locations (items on the ground, backed-up hoppers)
 *
 * Target version: Minecraft 26.3 (game rule names are snake_case there).
 * Server setup: see this package's README.
 */

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type ItemFrame, type ResolvedAssembly, type Vec3, add, blockEntitySnbt, bounds, formatBlock, framePosition, key, sub, useAim } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import {
  type Action,
  type Capability,
  type RunResult,
  type Sample,
  type Scenario,
  type ServiceAction,
  type SignalSample,
  type SignalTraceRequest,
  type SignalTracer,
  type TestBackend,
  type TestEvent,
  type TestReport,
  evaluateExpectations,
  missingCapabilities,
  storagePositions,
  ratesFromSamples,
  scenario,
  steadyFrom,
  summarize,
} from "@redstack/testing";
import { readRegionBlocks } from "./nbt.js";
import { Rcon } from "./rcon.js";

interface SettledBlock {
  id: string;
  props: Record<string, string>;
  data?: Record<string, string>;
}

export { Rcon } from "./rcon.js";
export { parseNbt, readRegionBlocks } from "./nbt.js";

/** Drive game-specific scenes between the stock actions and the final measurements. */
export type DirectTake = (server: Pick<Server, "command" | "ok" | "gameTime" | "step">,
  perform: (action: Action) => Promise<void>) => Promise<void>;

export interface FabricCarpetOptions {
  readonly host?: string;
  readonly port?: number;
  readonly password: string;
  /** World position the assembly origin is placed at */
  readonly origin?: Vec3;
  /** Name of the fake player */
  readonly botName?: string;
  /** Progress messages */
  readonly log?: (message: string) => void;
  /**
   * The server has no Carpet (a vanilla-like server such as Horizon): no fake player. Then there is no
   * player at the AFK spot (no random ticks, no spawns), and a `use` action works on levers only: the lever
   * is switched with `setblock`, and the block it hangs on is swapped out and back, so that the blocks
   * around it are updated as by a click.
   */
  readonly noFakePlayer?: boolean;
  /** Backend id in reports (default "fabric-carpet") */
  readonly id?: string;
  /**
   * The server's overworld folder on this machine (…/world/dimensions/minecraft/overworld). With it, `probe` reads
   * blocks from the region files after `/save-all flush` instead of one `/info block` per cell.
   */
  readonly worldDir?: string;
  /** Opt in to real restarts of a local instance managed by scripts/server.mjs. */
  readonly serverDir?: string;
}

/** The server version this backend is set up for (see server-manifest.json). */
const SERVER_MINECRAFT = "26.3";

/** Game rules set for every run (26.3 names). Scenarios can override them. */
const BASE_GAMERULES: Readonly<Record<string, string | number | boolean>> = {
  advance_time: false,
  advance_weather: false,
  max_block_modifications: 1_000_000,
};

const ITEM_ALL = "*";
/** Horizontal margin around the assembly that is cleared and covered by the catch floor */
const CATCH_MARGIN = 6;
/** Standard test area relative to the origin, cleared before every run whatever the design's size */
const CLEAR_MIN: Vec3 = [-16, -8, -16];
const CLEAR_MAX: Vec3 = [63, 63, 63];
/** Longest delay of a scheduled tick worth waiting out after clearing (lava flows every 30 ticks) */
const STALE_TICKS = 40;

/** The state of a probed build at one tick (positions in assembly coordinates). */
export interface ProbeSnapshot {
  readonly tick: number;
  /** Non-air blocks with their state, by "x,y,z" */
  readonly blocks: ReadonlyMap<string, string>;
  readonly items: ReadonlyArray<{ readonly at: Vec3; readonly item: string; readonly count: number }>;
  readonly carts: ReadonlyArray<{ readonly at: Vec3; readonly contents: ReadonlyArray<[string, number]> }>;
  readonly containers: ReadonlyArray<{ readonly at: Vec3; readonly contents: ReadonlyArray<[string, number]> }>;
}

/**
 * An item stack as SNBT for an item entity. Components in command syntax ("minecraft:shears[damage=236]") become
 * the stack's components ({"minecraft:damage":236}); their values must already be SNBT.
 */
export function itemSnbt(item: string, count: number): string {
  const m = /^([^[]+)(?:\[(.*)\])?$/.exec(item);
  if (!m) throw new Error(`itemSnbt: cannot read the item "${item}".`);
  const components = (m[2] ?? "").split(",").filter(Boolean).map((kv) => {
    const eq = kv.indexOf("=");
    if (eq < 0) throw new Error(`itemSnbt: component "${kv}" of "${item}" has no value.`);
    const key = kv.slice(0, eq).trim();
    return `"${key.includes(":") ? key : `minecraft:${key}`}":${kv.slice(eq + 1).trim()}`;
  });
  return `{id:"${m[1]}",count:${count}${components.length ? `,components:{${components.join(",")}}` : ""}}`;
}

export class FabricCarpetBackend implements TestBackend, SignalTracer {
  readonly id: string;
  readonly capabilities: ReadonlySet<Capability>;

  readonly #opts: Required<Omit<FabricCarpetOptions, "log" | "id" | "worldDir" | "serverDir">> & Pick<FabricCarpetOptions, "log" | "worldDir" | "serverDir">;

  constructor(opts: FabricCarpetOptions) {
    this.#opts = {
      host: opts.host ?? "127.0.0.1",
      port: opts.port ?? 25575,
      password: opts.password,
      origin: opts.origin ?? [0, 100, 0],
      botName: opts.botName ?? "redstack",
      log: opts.log,
      noFakePlayer: opts.noFakePlayer ?? false,
      ...(opts.worldDir ? { worldDir: opts.worldDir } : {}),
      ...(opts.serverDir ? { serverDir: opts.serverDir } : {}),
    };
    this.id = opts.id ?? "fabric-carpet";
    // Without a player nearby there are no random ticks and no spawns. "fake-player" stays: `use` is emulated
    // for levers, and `unsupported` refuses any other use.
    this.capabilities = new Set<Capability>(
      this.#opts.noFakePlayer
        ? ["composting", "redstone", "block-updates", "items", "fake-player"]
        : ["composting", "redstone", "block-updates", "items", "random-ticks", "mob-spawning", "villagers", "fake-player",
          "chunk-reload", ...(opts.serverDir && this.#opts.host === "127.0.0.1" ? ["server-restart" as const] : [])],
    );
  }

  unsupported(s: Scenario): string[] {
    const env = s.assembly.env;
    const out: string[] = [];
    if (s.measure.mining && (s.measure.player || this.#opts.noFakePlayer)) out.push("Mining needs a player whose inventory is not cleared at each sample.");
    for (const act of [...s.actions, ...(s.service?.pause ?? []), ...(s.service?.resume ?? [])]) {
      if (act.type === "server-restart" && !this.capabilities.has(act.type)) out.push("set REDSTACK_SERVER_DIR to a managed local Fabric test instance for server-restart");
      if (act.type === "chunk-reload" && !this.capabilities.has(act.type)) out.push("chunk-reload needs Fabric");
    }
    if (s.service && (s.converge || s.durationTicks % s.service.everyTicks)) out.push("use whole shifts without --converge for service runs");
    if (this.#opts.noFakePlayer) {
      for (const act of [...s.actions, ...(s.service?.pause ?? []), ...(s.service?.resume ?? [])]) {
        if (act.type === "hold-use" || act.type === "resume-use" || act.type === "stop-use" || act.type === "throw" || act.type === "open-chest") out.push(`no fake player: "${act.type}" needs one`);
        if (act.type !== "use") continue;
        const id = s.assembly.blocks.get(key(act.at))?.block.id;
        if (id !== "minecraft:lever") out.push(`no fake player: "use" works on levers only, not on ${id ?? "air"} at (${act.at.join(",")})`);
      }
    }
    if (env.minecraft !== SERVER_MINECRAFT) out.push(`the server runs Minecraft ${SERVER_MINECRAFT}, the design targets ${env.minecraft}`);
    if (env.hopperTransferTicks !== 8 || env.hopperAmount !== 1) out.push("custom hopper speed (Spigot/Paper setting) cannot be emulated on Fabric");
    if (Object.keys(env.growthModifiers).length) out.push("growth modifiers (Spigot/Paper setting) cannot be emulated on Fabric");
    return out;
  }

  /** One short take on a dedicated local ServerReplay instance, at normal game speed. */
  async record(s: Scenario, name: string, direct?: DirectTake): Promise<TestReport> {
    if (this.#opts.host !== "127.0.0.1" || this.#opts.noFakePlayer || !/^[\w-]{1,64}$/.test(name)) {
      throw new Error("Use a local Carpet server and a simple recording name.");
    }
    if (s.repeats !== 1 || s.service || s.actions.some(a => a.type === "server-restart" || a.type === "chunk-reload")) {
      throw new Error("Record one continuous run without service, reload or restart.");
    }
    return this.#run(s, name, direct);
  }

  async run(s: Scenario): Promise<TestReport> {
    return this.#run(s);
  }

  async #run(s: Scenario, recording?: string, direct?: DirectTake): Promise<TestReport> {
    const missing = missingCapabilities(this, s);
    if (missing.length) throw new Error(`${this.id} cannot provide: ${missing.join(", ")}`);
    const unsupported = this.unsupported(s);
    if (unsupported.length) throw new Error(`${this.id} cannot run "${s.name}": ${unsupported.join("; ")}.`);

    const startedAt = new Date().toISOString();
    const rcon = await Rcon.connect(this.#opts.host, this.#opts.port, this.#opts.password);
    const server = new Server(rcon);
    const runs: RunResult[] = [];
    try {
      await this.#prepareServer(server, s);
      for (let i = 0; i < s.repeats; i++) {
        this.#opts.log?.(`${s.name}: run ${i + 1}/${s.repeats}`);
        runs.push(await this.#runOnce(server, s, i, recording, direct));
      }
    } finally {
      try {
        if (s.measure.mining) {
          await server.command(`player ${this.#opts.botName} stop`);
          await server.command("scoreboard objectives remove rsMined");
        }
        if (server.recording) await server.ok(`replay stop chunks named ${server.recording}`);
      } finally {
        server.rcon.close();
      }
    }

    const expectations = evaluateExpectations(s, runs, analyzeFlow(s.assembly));
    return {
      schemaVersion: 1,
      scenario: s.name,
      backend: this.id,
      startedAt,
      runs,
      summary: summarize(runs),
      expectations,
      passed: expectations.length > 0 && expectations.every((e) => e.passed),
    };
  }

  /** Clears the test area and places the scenario's blocks (strict ones first, the rest bottom-up with updates). */
  async #build(server: Server, s: Scenario) {
    const a = s.assembly;
    const w = (v: Vec3) => add(this.#opts.origin, v);
    const box = bounds(a);
    const lo = w(add(box.min, [-CATCH_MARGIN, -2, -CATCH_MARGIN]));
    const hi = w(add(box.max, [CATCH_MARGIN, 4, CATCH_MARGIN]));

    // 1. Load and clear the area – at least the standard test area, so that
    // leftovers of an earlier, larger design (a running TNT duper, flowing
    // lava) cannot leak into this run
    const clo = w([0, 1, 2].map((i) => Math.min(lo[i]! - this.#opts.origin[i]!, CLEAR_MIN[i]!)) as unknown as Vec3);
    const chi = w([0, 1, 2].map((i) => Math.max(hi[i]! - this.#opts.origin[i]!, CLEAR_MAX[i]!)) as unknown as Vec3);
    await server.ok(`forceload add ${clo[0]} ${clo[2]} ${chi[0]} ${chi[2]}`, /added|already|marked/i);
    // In slices across x: one fill may change at most max_block_modifications blocks, and a larger one fails
    // with a message that names no error word (a 4-bit adder's bench left the previous build standing)
    const perSlice = Math.max(1, Math.floor(500_000 / ((chi[1] - clo[1] + 1) * (chi[2] - clo[2] + 1))));
    for (let x = clo[0]; x <= chi[0]; x += perSlice) {
      await server.ok(`fill ${x} ${clo[1]} ${clo[2]} ${Math.min(chi[0], x + perSlice - 1)} ${chi[1]} ${chi[2]} minecraft:air strict`, /Successfully filled|No blocks were filled|filled/i);
    }
    const killAll = `kill @e[type=!player,x=${clo[0]},y=${clo[1]},z=${clo[2]},dx=${chi[0] - clo[0]},dy=${chi[1] - clo[1]},dz=${chi[2] - clo[2]}]`;
    await server.ok(killAll, /./);
    // Let ticks still scheduled by the previous run (observers, pistons, fluids)
    // run out on the empty area; otherwise they fire on the new design's blocks
    await server.sprint(STALE_TICKS);
    await server.ok(killAll, /./);
    // Catch floor: in a void world, lost items would fall out of the world unseen.
    // With a floor they stay in the test area and are reported as ground items.
    await server.ok(`fill ${lo[0]} ${lo[1]} ${lo[2]} ${hi[0]} ${lo[1]} ${hi[2]} minecraft:barrier`, /./);

    if (s.world.terrain === "flat") {
      const gy = this.#opts.origin[1] + (s.world.groundY ?? box.min[1] - 1);
      await server.ok(`fill ${lo[0]} ${gy} ${lo[2]} ${hi[0]} ${gy} ${hi[2]} minecraft:stone`, /./);
    } else if (s.world.terrain === "terrain") {
      throw new Error(`${this.id}: natural terrain is not supported yet.`);
    }

    // 2. Blocks bottom-up
    for (const { block: b, strict } of placementOrder(s)) {
      const p = w(b.pos);
      const nbt = blockEntitySnbt(b.block);
      await server.ok(`setblock ${p.join(" ")} ${formatBlock(b.block)}${nbt}${strict ? " strict" : ""}`, /Changed the block/);
    }
    // 3. Item frames (labels), once their blocks stand: as a player hangs them, not fixed
    for (const f of a.frames ?? []) await server.ok(summonFrame(f, this.#opts.origin), /Summoned/);
    for (const [x,y,z] of a.hopperCarts ?? []) {
      await server.ok(`summon minecraft:hopper_minecart ${w([x + 0.5, y, z + 0.5]).join(" ")}`, /Summoned/);
    }
    return { w, box, lo, hi, clo, chi };
  }

  /**
   * Builds the assembly with block updates, lets it run `ticks` game ticks (levers as saved: clocks off), and
   * reads back the state of every block of the assembly, every cell it keeps clear and every cell beside water:
   * dust connections and power, repeater and torch states, flowing water levels, as the game settles them.
   * Air comes back as undefined. Reads the region files with `worldDir`, otherwise needs Carpet (`/info block`).
   */
  async settle(a: ResolvedAssembly, ticks = 200, placement: Scenario["placement"] = "with-updates"): Promise<Map<string, SettledBlock | undefined>> {
    // No random ticks: kelp and cane would grow during the settling
    const s = scenario(a, { durationTicks: 1, placement, world: { gamerules: { random_tick_speed: 0 } } });
    const rcon = await Rcon.connect(this.#opts.host, this.#opts.port, this.#opts.password);
    const server = new Server(rcon);
    try {
      await this.#prepareServer(server, s);
      const { w } = await this.#build(server, s);
      await server.sprint(ticks);
      // A frame whose block does not hold it drops within 100 game ticks (BlockAttachedEntity#tick)
      if (a.frames?.length) {
        const area = (() => { const { min, max } = bounds(a); const lo = w(add(min, [-1, -1, -1])), hi = w(add(max, [1, 1, 1])); return `x=${lo[0]},y=${lo[1]},z=${lo[2]},dx=${hi[0] - lo[0]},dy=${hi[1] - lo[1]},dz=${hi[2] - lo[2]}`; })();
        const left = await server.count(`execute if entity @e[type=minecraft:item_frame,${area}]`);
        this.#opts.log?.(`settle: ${left} of ${a.frames.length} item frame(s) still hang after ${ticks} game ticks`);
      }
      const cells = new Map<string, Vec3>();
      for (const b of a.blocks.values()) cells.set(key(b.pos), b.pos);
      for (const c of a.clear.values()) cells.set(key(c.pos), c.pos);
      for (const b of a.blocks.values()) {
        if (b.block.id !== "minecraft:water" && b.block.props["waterlogged"] !== true) continue;
        for (const d of Object.values(FACING)) cells.set(key(add(b.pos, d)), add(b.pos, d));
      }
      // With the world folder: every cell from the region files in one read (one /info block per cell took over an
      // hour for the sugar cane shuttle farm's 15,000 cells)
      const fromRegion = async (ps: readonly Vec3[]) => {
        await server.ok("save-all flush", /Saved/);
        const lo = [0, 1, 2].map((i) => Math.min(...ps.map((p) => p[i]!)));
        const hi = [0, 1, 2].map((i) => Math.max(...ps.map((p) => p[i]!)));
        const blocks = readRegionBlocks(`${this.#opts.worldDir}/region`, w(lo as unknown as Vec3), w(hi as unknown as Vec3));
        return (p: Vec3) => {
          const text = blocks.get(w(p).join(","));
          if (!text) return undefined;
          const m = /^([^[]+)(?:\[(.*)\])?$/.exec(text)!;
          const props: Record<string, string> = {};
          for (const kv of (m[2] ?? "").split(",").filter(Boolean)) { const [pk, pv] = kv.split("="); props[pk!] = pv!; }
          return { id: m[1]!, props };
        };
      };
      const read = async (p: Vec3) => {
        const text = await server.command(`info block ${w(p).join(" ")}`);
        const m = /Block info for (minecraft:[a-z0-9_]+)((?:, [a-z_]+=[A-Za-z0-9_]+)*) \(id/.exec(text);
        if (!m) throw new Error(`settle: no block info at (${p.join(",")}): ${text.slice(0, 120)}`);
        if (/^minecraft:(cave_|void_)?air$/.test(m[1]!)) return undefined;
        const props: Record<string, string> = {};
        // Carpet prints some values as enum names (type=LEFT): the block state spells them in lower case
        for (const kv of (m[2] ?? "").split(", ").filter(Boolean)) { const [pk, pv] = kv.split("="); props[pk!] = pv!.toLowerCase(); }
        return { id: m[1]!, props };
      };
      const out = new Map<string, SettledBlock | undefined>();
      if (this.#opts.worldDir) {
        const get = await fromRegion([...cells.values()]);
        for (const [k, p] of cells) out.set(k, get(p));
      } else for (const [k, p] of cells) out.set(k, await read(p));
      // A block that broke because it was placed before what it needs (cane before the water beside it has flowed)
      // is placed once more on the settled world. If it stays, it was the building order; if it breaks again, it is
      // reported as gone (sugar-cane-farm: 360 cane "gone" before this second pass).
      const broken = [...a.blocks.values()].filter((b) => out.get(key(b.pos)) === undefined && !/^minecraft:(piston_head|moving_piston)$/.test(b.block.id));
      if (broken.length) {
        broken.sort((x, y) => x.pos[1] - y.pos[1]);
        for (const b of broken) await server.command(`setblock ${w(b.pos).join(" ")} ${formatBlock(b.block)}`);
        await server.sprint(ticks);
        if (this.#opts.worldDir) {
          const get = await fromRegion(broken.map((b) => b.pos));
          for (const b of broken) out.set(key(b.pos), get(b.pos));
        } else for (const b of broken) out.set(key(b.pos), await read(b.pos));
      }
      // Strict placement skips neighbour updates. A powered comparator with no
      // block entity reads as zero until its input changes, even against a cake.
      for (const [k, block] of out) {
        if (block?.id !== "minecraft:comparator") continue;
        const reply = await server.command(`data get block ${w(cells.get(k)!).join(" ")} OutputSignal`);
        const signal = /block data: (1[0-5]|[0-9])\s*$/.exec(reply)?.[1];
        if (!signal) throw new Error(`settle: cannot read comparator output at (${k}): ${reply}`);
        block.data = { OutputSignal: signal };
      }
      return out;
    } finally {
      rcon.close();
    }
  }

  /**
   * A mechanism experiment in seconds: builds the scenario's assembly, runs its actions (levers are switched
   * without a player), then reads every block of the bounding box (plus `margin`), the items on the ground and in
   * containers and hopper minecarts, at each tick of `at` counted after the actions. No fake player: no random
   * ticks, so set grown plants in place. Needs Carpet (`/info block`).
   */
  async probe(s: Scenario, at: readonly number[], margin = 1): Promise<ProbeSnapshot[]> {
    if (s.actions.some((a) => a.type === "server-restart" || a.type === "chunk-reload" || a.type === "resume-use")) {
      throw new Error("Use test instead of probe for world recovery and player actions.");
    }
    const rcon = await Rcon.connect(this.#opts.host, this.#opts.port, this.#opts.password);
    const server = new Server(rcon);
    const a = s.assembly;
    try {
      await this.#prepareServer(server, s);
      const { w, lo, hi } = await this.#build(server, s);
      await server.sprint(1);
      for (const act of s.actions) {
        if (act.type === "use") await this.#switchLever(server, a, act.at);
        else if (act.type === "wait") await server.sprint(act.ticks);
        else if (act.type === "set") await server.ok(`setblock ${w(act.at).join(" ")} ${act.block}`, /Changed the block/);
        else if (act.type === "insert") await this.#insert(server, w(act.at), act.item, act.count, act.stack ?? 64);
        else if (act.type === "hopper-minecart") {
          await server.ok(`summon minecraft:hopper_minecart ${w(act.at).map((v, i) => v + (i === 1 ? 0 : 0.5)).join(" ")} {Motion:[${act.motion.map((v) => `${v}d`).join(",")}]}`, /Summoned/);
        } else if (act.type === "drop") {
          const [x, y, z] = w(act.at);
          await server.command(`summon item ${x + 0.5} ${y + 0.5} ${z + 0.5} {Item:${itemSnbt(act.item, act.count)},Motion:[0.0,0.0,0.0]}`);
        }
      }
      const box = bounds(a);
      const area = `x=${lo[0]},y=${lo[1]},z=${lo[2]},dx=${hi[0] - lo[0]},dy=${hi[1] - lo[1]},dz=${hi[2] - lo[2]}`;
      const local = (p: Vec3) => sub(p, this.#opts.origin);
      const snapshots: ProbeSnapshot[] = [];
      let tick = 0;
      for (const t of [...at].sort((x, y) => x - y)) {
        if (t > tick) await server.sprint(t - tick);
        tick = Math.max(tick, t);
        const blocks = new Map<string, string>();
        const from: Vec3 = [box.min[0] - margin, box.min[1] - margin, box.min[2] - margin];
        const to: Vec3 = [box.max[0] + margin, box.max[1] + margin, box.max[2] + margin];
        if (this.#opts.worldDir) {
          await server.ok("save-all flush", /Saved/);
          for (const [k, id] of readRegionBlocks(`${this.#opts.worldDir}/region`, w(from), w(to))) {
            blocks.set(key(local(k.split(",").map(Number) as unknown as Vec3)), id);
          }
        } else {
          for (let x = from[0]; x <= to[0]; x++)
            for (let y = from[1]; y <= to[1]; y++)
              for (let z = from[2]; z <= to[2]; z++) {
                const text = await server.command(`info block ${w([x, y, z]).join(" ")}`);
                const m = /Block info for (minecraft:[a-z0-9_]+)((?:, [a-z_]+=[A-Za-z0-9_]+)*) \(id/.exec(text);
                if (m && !/^minecraft:(cave_|void_)?air$/.test(m[1]!)) blocks.set(key([x, y, z]), `${m[1]!}${m[2] ? `[${m[2].slice(2).toLowerCase().replace(/, /g, ",")}]` : ""}`);
              }
        }
        const entities = async (type: string, path: string) => {
          const pos = await server.command(`execute as @e[type=${type},${area}] run data get entity @s Pos`);
          const data = await server.command(`execute as @e[type=${type},${area}] run data get entity @s ${path}`);
          const at = [...pos.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)].map((m) => local([Number(m[1]), Number(m[2]), Number(m[3])].map((v) => Math.round(v * 100) / 100) as unknown as Vec3));
          const parts = data.split(/has the following entity data: /).slice(1);
          return at.map((p, i) => ({ at: p, contents: countItemsInSnbt(parts[i] ?? "") }));
        };
        // An item entity's stack: {count: 2, id: "minecraft:sugar_cane"} (count before id in 26.3)
        const pos = await server.command(`execute as @e[type=item,${area}] run data get entity @s Pos`);
        const stacks = (await server.command(`execute as @e[type=item,${area}] run data get entity @s Item`)).split(/has the following entity data: /).slice(1);
        const items = [...pos.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)].map((m, i) => ({
          at: local([Number(m[1]), Number(m[2]), Number(m[3])].map((v) => Math.round(v * 100) / 100) as unknown as Vec3),
          item: /id: "([^"]+)"/.exec(stacks[i] ?? "")?.[1] ?? "?",
          count: Number(/count: (\d+)/.exec(stacks[i] ?? "")?.[1] ?? 1),
        }));
        const carts = await entities("hopper_minecart", "Items");
        const containers: Array<{ at: Vec3; contents: Array<[string, number]> }> = [];
        for (const b of a.blocks.values()) {
          if (!/chest|barrel|hopper|dropper|dispenser|crafter|shulker_box|furnace|smoker/.test(b.block.id)) continue;
          const r = await server.command(`data get block ${w(b.pos).join(" ")} Items`);
          const contents = countItemsInSnbt(r);
          if (contents.length) containers.push({ at: b.pos, contents });
        }
        snapshots.push({ tick: t, blocks, items, carts, containers });
      }
      return snapshots;
    } finally {
      rcon.close();
    }
  }

  /**
   * Levels tick by tick for logic testbenches. Each design is built once; every request then starts from all
   * levers off, held for its first step's wait (instead of a fresh placement: the same state for combinational
   * logic and for a latch that follows its input; a `fresh` request is built again, for state the inputs do not
   * set), runs its steps, flips its levers together without a player
   * (`setblock`, see `#toggleLever`) and reads the probes between `tick step`s: on 26.3 `tick sprint 1` runs two
   * ticks even with nobody online, `tick step 1` one. A sample's tick is the game time actually passed since the
   * flip, so a tick that went by unseen is missing from the samples, never misnamed.
   */
  async traceSignals(requests: readonly SignalTraceRequest[]): Promise<SignalSample[][]> {
    const rcon = await Rcon.connect(this.#opts.host, this.#opts.port, this.#opts.password);
    const server = new Server(rcon);
    const out: SignalSample[][] = [];
    try {
      let built: ResolvedAssembly | undefined;
      let on = new Set<string>();
      for (const r of requests) {
        const a = r.assembly;
        const w = (v: Vec3) => add(this.#opts.origin, v);
        if (built !== a || r.fresh) {
          const s = scenario(a, { durationTicks: 1, world: { gamerules: { random_tick_speed: 0 } } });
          await this.#prepareServer(server, s);
          for (const [rule, value] of Object.entries({ ...BASE_GAMERULES, random_tick_speed: 0 })) await server.ok(`gamerule ${rule} ${String(value)}`);
          await this.#build(server, s);
          built = a;
          on = new Set();
        }
        const flip = async (levers: readonly Vec3[]) => {
          for (const at of levers) {
            await this.#toggleLever(server, a, at);
            if (on.has(key(at))) on.delete(key(at));
            else on.add(key(at));
          }
        };
        const [first, ...rest] = r.before;
        await flip([...on].map((k) => k.split(",").map(Number) as unknown as Vec3));
        await flip(first?.flip ?? []);
        await server.sprint(first?.waitTicks ?? 1);
        for (const step of rest) {
          await flip(step.flip);
          await server.sprint(step.waitTicks);
        }
        await flip(r.flip);
        const t0 = await server.gameTime();
        const samples: SignalSample[] = [];
        const kinds = r.probes.map((p) => {
          const b = a.blocks.get(key(p))?.block;
          if (!b) throw new Error(`${this.id}: no block to probe at (${p.join(",")}).`);
          const prop = "powered" in b.props ? "powered" : "lit" in b.props ? "lit" : undefined;
          if (!prop) throw new Error(`${this.id}: ${b.id} at (${p.join(",")}) shows no powered or lit state.`);
          return `${b.id}[${prop}=true]`;
        });
        let now = t0;
        for (const tick of [...r.ticks].sort((x, y) => x - y)) {
          if (now - t0 < tick) now = await server.step(tick - (now - t0));
          if (samples.some((x) => x.tick === now - t0)) continue;
          const powered: boolean[] = [];
          for (const [i, p] of r.probes.entries()) powered.push((await server.command(`execute if block ${w(p).join(" ")} ${kinds[i]}`)).includes("passed"));
          samples.push({ tick: now - t0, powered });
        }
        out.push(samples);
      }
    } finally {
      rcon.close();
    }
    return out;
  }

  async #prepareServer(server: Server, s: Scenario): Promise<void> {
    await server.ok("tick freeze");
    // Horizon runs one RCON command per server tick (49 ms each at 20 ticks/s, 0.3 ms on Fabric): placing a
    // kelp module took minutes of idle. The game stays frozen and sprints set their own pace, so a high
    // target rate only shortens the wait between commands (2 ms).
    // (Fabric hangs with a raised tick rate: the watchdog killed it three times during probes)
    await server.ok(`tick rate ${this.#opts.noFakePlayer ? 1000 : 20}`, /\d/);
    // Leftovers of earlier runs anywhere in the world: a mob in an old force-loaded chunk hung the server thread for
    // 60 s while path-finding and the watchdog killed it (twice). Only the current test area stays loaded.
    await server.command("kill @e[type=!minecraft:player]");
    await server.command("forceload remove all");
    const rules = {
      ...BASE_GAMERULES,
      random_tick_speed: s.assembly.env.randomTickSpeed,
      spawn_mobs: s.requires.includes("mob-spawning"),
      ...s.world.gamerules,
    };
    for (const [rule, value] of Object.entries(rules)) await server.ok(`gamerule ${rule} ${String(value)}`);
  }

  /** Keep the placed world and its entities. In particular, do not call #prepareServer or #build here. */
  async #recover(server: Server, type: "chunk-reload" | "server-restart", afk: Vec3, lo: Vec3, hi: Vec3) {
    const { host, port, password, botName: bot, serverDir } = this.#opts;
    const area = `${lo[0]} ${lo[2]} ${hi[0]} ${hi[2]}`;
    const probes: string[] = [];
    for (let x = Math.floor(lo[0] / 16); x <= Math.floor(hi[0] / 16); x++) {
      for (let z = Math.floor(lo[2] / 16); z <= Math.floor(hi[2] / 16); z++) probes.push(`${x * 16} ${afk[1]} ${z * 16}`);
    }
    const verify = async (loaded: boolean) => {
      for (const p of probes) await server.ok(`execute if loaded ${p}`, loaded ? /Test passed/ : /Test failed/);
    };
    await verify(true);
    await server.command(`player ${bot} stop`);
    const survival = /Test passed/.test(await server.command(`execute if entity @a[name=${bot},gamemode=survival]`));
    await server.ok("save-all flush", /Saved/);
    if (type === "chunk-reload") {
      await server.command(`gamemode spectator ${bot}`);
      await server.ok(`tp ${bot} ${hi[0] + 1024} ${afk[1]} ${hi[2]}`, /Teleported/);
      try {
        await server.ok(`forceload remove ${area}`, /removed|unmarked/i);
        await server.sprint(400);
        await verify(false);
      } finally {
        await server.ok(`forceload add ${area}`, /added|already|marked/i);
        await server.sprint(10);
        await this.#ensureBot(server, afk);
        await server.command(`gamemode ${survival ? "survival" : "creative"} ${bot}`);
      }
    } else {
      if (!serverDir || host !== "127.0.0.1") throw new Error("A restart needs a managed local test server.");
      const script = fileURLToPath(new URL("../scripts/server.mjs", import.meta.url));
      server.rcon.close();
      await promisify(execFile)(process.execPath, [script, "restart", serverDir], {
        env: { ...process.env, REDSTACK_RCON_HOST: host, REDSTACK_RCON_PORT: String(port), REDSTACK_RCON_PASSWORD: password },
      });
      server.rcon = await Rcon.connect(host, port, password);
      await server.ok("tick freeze");
      await server.ok(`forceload add ${area}`, /added|already|marked/i);
      await this.#ensureBot(server, afk);
      await server.command(`gamemode ${survival ? "survival" : "creative"} ${bot}`);
    }
    await verify(true);
    return `${type}: ${probes.length} test chunks ${type === "chunk-reload" ? "unloaded and reloaded" : "loaded after a new server process started"}.`;
  }

  async #runOnce(server: Server, s: Scenario, run: number, recording?: string, direct?: DirectTake): Promise<RunResult> {
    const t0 = Date.now();
    const a = s.assembly;
    if (s.measure.mining) await server.command(`gamemode creative ${this.#opts.botName}`);
    const { w, box, lo, hi, clo, chi } = await this.#build(server, s);
    // 3. Fake player on a platform, after the blocks: the design may provide its floor
    const afk = w(s.world.afkSpot ?? [Math.round((box.min[0] + box.max[0]) / 2), box.max[1] + 3, Math.round((box.min[2] + box.max[2]) / 2)]);
    // The platform is only needed when the design does not provide the floor itself
    const floor = sub(afk, this.#opts.origin);
    if (!a.blocks.has(key([floor[0], floor[1] - 1, floor[2]]))) {
      await server.ok(`setblock ${afk[0]} ${afk[1] - 1} ${afk[2]} minecraft:glass`, /./);
    }
    if (!this.#opts.noFakePlayer) await this.#ensureBot(server, afk);

    // One tick so block updates and block entities settle
    await server.sprint(1);
    if (recording) {
      // The client culls the outermost ring. Include the actor even when outside the build.
      const area = replayChunks(w(box.min), w(box.max), afk);
      await server.ok("time set noon");
      await server.ok("weather clear");
      await server.ok("replay encoding default set flashback");
      await server.ok(`replay start chunks ${area} in minecraft:overworld named ${recording}`);
      server.recording = recording;
    }

    const bot = this.#opts.botName;
    if (s.measure.player) await server.command(`clear ${bot}`);
    const mining = s.measure.mining;
    if (mining) {
      // Start each shift fed. The effect expires before any player input.
      await server.command(`gamemode survival ${bot}`);
      await server.ok(`effect give ${bot} minecraft:saturation 1 4 true`, /Applied/);
      await server.sprint(21);
      await server.command("scoreboard objectives remove rsMined");
      await server.ok(`scoreboard objectives add rsMined minecraft.mined:${mining.block.replace(":", ".")}`, /Created/);
      await server.ok(`scoreboard players set ${bot} rsMined 0`);
    }
    const events: TestEvent[] = [];
    let tick = 0;
    const perform = async (act: Action | ServiceAction) => {
      if (act.type === "server-restart" || act.type === "chunk-reload") {
        const message = await this.#recover(server, act.type, afk, clo, chi);
        events.push({ type: "custom", tick, message, data: { action: act.type } });
        this.#opts.log?.(message);
      } else if (act.type === "hopper-minecart") {
        await server.ok(`summon minecraft:hopper_minecart ${w(act.at).join(" ")} {Motion:[${act.motion.map((v) => `${v}d`).join(",")}]}`, /Summoned/);
      } else if (act.type === "insert") await this.#insert(server, w(act.at), act.item, act.count, act.stack ?? 64);
      else if (act.type === "wait") await server.sprint(act.ticks);
      else if (act.type === "set") await server.ok(`setblock ${w(act.at).join(" ")} ${act.block}`, /Changed the block/);
      else if (act.type === "use") await this.#use(server, a, act.at, act.from ?? standingCell(a, act.at), afk);
      else if (act.type === "hold-use") await this.#holdUse(server, act, afk);
      else if (act.type === "resume-use") {
        await server.command(`player ${bot} look at ${w(act.lookAt).join(" ")}`);
        await server.command(`player ${bot} use interval ${act.intervalTicks ?? 4}`);
      } else if (act.type === "refill") {
        const pos = w(act.at).join(" ");
        const raw = await server.ok(`data get block ${pos} Items`, /\[/);
        const occupied = new Set([...raw.matchAll(/Slot: (\d+)b/g)].map((m) => Number(m[1])));
        for (let slot = 0; slot < act.slots; slot++) {
          if (!occupied.has(slot)) await server.ok(`item replace block ${pos} container.${slot} with ${act.item} 1`, /Replaced/);
        }
      } else if (act.type === "stop-use") await server.command(`player ${bot} stop`);
      else if (act.type === "throw" || act.type === "open-chest") {
        await server.command(`gamemode survival ${bot}`);
        await server.command(`player ${bot} look at ${w(act.lookAt).join(" ")}`);
        if (act.type === "throw") {
          await server.ok(`item replace entity ${bot} weapon.mainhand with ${act.item} ${act.count}`, /Replaced/);
          await server.command(`player ${bot} dropStack once`);
          await server.sprint(2);
        } else {
          await server.ok("scoreboard objectives add rsOpen minecraft.custom:minecraft.open_chest", /Created/);
          try {
            await server.command(`player ${bot} use once`);
            await server.sprint(2);
            await server.ok(`scoreboard players get ${bot} rsOpen`, /has 1 /);
          } finally {
            await server.command("scoreboard objectives remove rsOpen");
          }
        }
      }
      else if (act.type === "drop") {
        const [x, y, z] = w(act.at);
        for (let left = act.count; left > 0; left -= 64) {
          const n = Math.min(64, left);
          await server.command(`summon item ${x + 0.5} ${y + 0.5} ${z + 0.5} {Item:${itemSnbt(act.item, n)},Motion:[0.0,0.0,0.0]}`);
        }
      }
    };
    for (const act of s.actions) await perform(act);
    if (direct) await direct(server, perform);

    // 4. Measure
    const sinks = (s.measure.containers ?? storagePositions(a)).map(w);
    const items = s.measure.items ?? [
      ...new Set([...Object.keys(analyzeFlow(a).storedPerHour), ...s.actions.flatMap((x) => (x.type === "insert" ? [x.item] : []))]),
    ];
    const picked: Record<string, number> = {};
    const collect = (s.measure.collect ?? []).map(w);
    const collected: Record<string, number> = {};
    const samples: Sample[] = [];
    const groups = Object.entries(s.measure.groups ?? {}).map(([name, cells]) => [name, cells.map(w)] as const);
    const measure = async (tick: number) => {
      const stored = await this.#countStored(server, sinks, items);
      if (mining) {
        const score = await server.ok(`scoreboard players get ${bot} rsMined`, /has \d+/);
        stored.mined = Number(score.match(/has (\d+)/)![1]);
        stored.offhand = await server.count(`execute if items entity ${bot} weapon.offhand ${mining.block}`);
        stored.tool = await server.count(`execute if items entity ${bot} weapon.mainhand ${mining.tool}`);
        const food = await server.ok(`data get entity ${bot} foodLevel`, /: \d+$/);
        stored.food = Number(food.match(/: (\d+)$/)![1]);
        for (const item of items) {
          stored[`${item}@inventory`] = await server.count(`execute if items entity ${bot} inventory.* ${item}`) +
            await server.count(`execute if items entity ${bot} hotbar.* ${item}`);
        }
        const held = stored.tool ? await server.ok(`data get entity ${bot} SelectedItem`, /id: "/) : "";
        stored.damage = Number(held.match(/"minecraft:damage": (\d+)/)?.[1] ?? 0);
      }
      // Each group on its own, as item@group
      for (const [name, cells] of groups) {
        const got = await this.#countStored(server, cells, items);
        for (const item of items) stored[`${item}@${name}`] = got[item] ?? 0;
      }
      if (collect.length) {
        // The game stands still between commands: count, then empty, as an operator taking the output away
        const got = await this.#countStored(server, collect, items);
        for (const p of collect) await server.ok(`data merge block ${p.join(" ")} {Items:[]}`, /./);
        for (const [item, n] of Object.entries(got)) collected[item] = (collected[item] ?? 0) + n;
      }
      for (const [item, n] of Object.entries(collected)) stored[item] = (stored[item] ?? 0) + n;
      if (s.measure.player) {
        // Emptying the inventory at every sample keeps it from filling up
        for (const item of [...items, ITEM_ALL]) {
          const n = await server.removed(item === ITEM_ALL ? `clear ${bot}` : `clear ${bot} ${item}`);
          picked[item] = (picked[item] ?? 0) + n;
          if (item !== ITEM_ALL) picked[ITEM_ALL] = (picked[ITEM_ALL] ?? 0) + n;
        }
        for (const [item, n] of Object.entries(picked)) stored[item] = (stored[item] ?? 0) + n;
      }
      samples.push({ tick, stored });
    };
    let t0Game = await server.gameTime();
    const service = s.service;
    let nextService = service?.everyTicks ?? Infinity;
    let sprintMs = 0;
    await measure(tick);
    // A sprint can take an extra tick. Catch up at the next feed using actual game time.
    let fedThrough = 0;
    const feedEvery = Math.min(...s.feeds.map((f) => f.everyTicks ?? 20), s.converge ? Math.max(20, Math.floor(s.converge.windowTicks / 2)) : s.sampleEveryTicks);
    const spawn = async (through: number) => {
      for (const f of s.feeds) {
        const n = feedDue(f.perHour, fedThrough, through);
        if (n === 0) continue;
        const [x, y, z] = w(f.at);
        if (f.into === "container") {
          const left = await this.#add(server, [x, y, z], f.item, n);
          if (left > 0) this.#opts.log?.(`${s.name}: the container at (${f.at.join(",")}) is full; ${left} × ${f.item} not fed.`);
          continue;
        }
        for (let left = n; left > 0; left -= 64) {
          await server.command(`summon item ${x + 0.5} ${y + 0.5} ${z + 0.5} {Item:${itemSnbt(f.item, Math.min(64, left))},Motion:[0.0,0.0,0.0]}`);
        }
      }
      fedThrough = through;
    };
    // Converging runs sample often enough to see their windows; a steady run measures from its steady start
    const sampleEvery = s.converge ? Math.min(s.sampleEveryTicks, Math.max(20, Math.floor(s.converge.windowTicks / 2))) : s.sampleEveryTicks;
    let steadyStart: number | undefined;
    while (tick < s.durationTicks) {
      const sampleAt = Math.min(tick + sampleEvery, s.durationTicks, nextService);
      while (tick < sampleAt) {
        const step = s.feeds.length ? Math.min(feedEvery, sampleAt - tick) : sampleAt - tick;
        if (s.feeds.length) await spawn(tick + step);
        const started = Date.now();
        const now = await server.sprint(step, this.#opts.log);
        sprintMs += Date.now() - started;
        tick = now - t0Game;
      }
      await measure(tick);
      if (service && tick >= nextService && tick < s.durationTicks) {
        const before = await server.gameTime();
        for (const act of service.pause) await perform(act);
        const outputs = service.collect.map(w);
        const box = "minecraft:shulker_box";
        const got = await this.#countStored(server, outputs, [...new Set([...items, box])]);
        const boxes = got[box]!;
        for (const p of outputs) {
          if (await server.count(`execute if items block ${p.join(" ")} container.* ${ITEM_ALL}`)) {
            await server.ok(`data merge block ${p.join(" ")} {Items:[]}`, /Modified/);
          }
        }
        for (const [item, n] of Object.entries(got)) {
          if (item !== box) collected[item] = (collected[item] ?? 0) + n - (item === ITEM_ALL ? boxes : 0);
        }
        for (let i = 0; i < boxes; i++) await perform({ type: "drop", at: service.returnBoxesAt, item: box, count: 1 });
        for (const act of service.resume) await perform(act);
        const elapsed = await server.gameTime() - before;
        t0Game += elapsed;
        nextService += service.everyTicks;
        const message = `Returned ${boxes} empty boxes after ${tick} production ticks. Service took ${elapsed} ticks.`;
        this.#opts.log?.(message);
        events.push({ type: "custom", tick, message, data: { collected: got, serviceTicks: elapsed } });
      }
      const from = s.converge ? steadyFrom(samples, s.warmupTicks, s.converge) : undefined;
      if (from !== undefined) {
        steadyStart = from;
        this.#opts.log?.(`${s.name}: rates steady within ${s.converge!.tolerance * 100} % from tick ${from} to ${tick}; stopping early.`);
        break;
      }
    }

    // A held right-click would go on into the next run
    if (s.actions.some((x) => x.type === "hold-use" || x.type === "resume-use") || s.service?.resume.some((x) => x.type === "resume-use")) await server.command(`player ${bot} stop`);

    // 5. Events
    const area = `x=${lo[0]},y=${lo[1]},z=${lo[2]},dx=${hi[0] - lo[0]},dy=${hi[1] - lo[1]},dz=${hi[2] - lo[2]}`;
    const ground = await server.numbers(`execute as @e[type=item,${area}] run data get entity @s Item.count`);
    if (ground.length > 0) {
      const items = ground.reduce((x, y) => x + y, 0);
      // Positions in assembly coordinates, so the viewer and an AI can point at the leak
      // Every stack's cell (up to 64), so an expectation can allow some cells (a spare tool on its plate)
      const raw = await server.command(`execute as @e[type=item,${area},limit=64] run data get entity @s Pos`);
      const at = [...raw.matchAll(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/g)].map(
        (m) => [Math.floor(Number(m[1])) - this.#opts.origin[0], Math.floor(Number(m[2])) - this.#opts.origin[1], Math.floor(Number(m[3])) - this.#opts.origin[2]] as const,
      );
      events.push({
        tick,
        type: "ground-items",
        ...(at[0] ? { at: at[0] } : {}),
        message: `${items} item(s) in ${ground.length} stack(s) on the ground${at.length ? ` at ${at.slice(0, 10).map((p) => `(${p.join(",")})`).join(" ")}` : ""}.`,
        data: { items, stacks: ground.length, positions: at },
      });
    }
    // An item frame that broke (moved, its block gone or pushed) changes the farm or shows it was in the way
    if (a.frames?.length) {
      const left = await server.count(`execute if entity @e[type=minecraft:item_frame,${area}]`);
      if (left < a.frames.length) {
        events.push({ tick, type: "custom", message: `${a.frames.length - left} of ${a.frames.length} item frame(s) broke during the run.`, data: { frames: a.frames.length, left } });
      }
    }
    for (const b of a.blocks.values()) {
      if (b.block.id !== "minecraft:hopper") continue;
      const n = await server.count(`execute if items block ${w(b.pos).join(" ")} container.* ${ITEM_ALL}`);
      if (n >= 64) {
        events.push({ tick, type: "stuck-hopper", at: b.pos, message: `Backed up: ${n} items in a hopper of ${b.instanceId}.`, data: { items: n, instance: b.instanceId } });
      }
    }

    return {
      run,
      ticks: tick,
      measuredPerHour: ratesFromSamples(samples, steadyStart ?? s.warmupTicks),
      samples,
      events,
      wallClockMs: Date.now() - t0,
      ...(tick > 0 ? { msPerTick: sprintMs / tick } : {}),
    };
  }

  async #ensureBot(server: Server, pos: Vec3): Promise<void> {
    const name = this.#opts.botName;
    const list = await server.command("list");
    const online = new RegExp(`\\b${name}\\b`, "i").test(list.split(":").slice(1).join(":"));
    if (online) {
      await server.ok(`tp ${name} ${pos[0] + 0.5} ${pos[1]} ${pos[2] + 0.5}`, /Teleported/);
      return;
    }
    await server.command(`player ${name} spawn at ${pos[0] + 0.5} ${pos[1]} ${pos[2] + 0.5}`);
    // The login is processed asynchronously over the next ticks
    for (let i = 0; i < 20; i++) {
      await server.sprint(1);
      if (new RegExp(`\\b${name}\\b`, "i").test(await server.command("list"))) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Could not create fake player "${name}" (is Carpet installed?).`);
  }

  /**
   * A lever switched without a player: `setblock` to the other state updates the lever's neighbours, but not
   * the neighbours of the block it hangs on, which a click does. So that block is swapped for bedrock and back.
   */
  async #switchLever(server: Server, a: ResolvedAssembly, at: Vec3): Promise<void> {
    const on = await this.#toggleLever(server, a, at);
    await server.sprint(1);
    this.#opts.log?.(`switched minecraft:lever at (${at.join(",")}) to ${on ? "off" : "on"} without a player`);
  }

  /** Flips a lever without a player and without a tick passing; returns whether it was on before. */
  async #toggleLever(server: Server, a: ResolvedAssembly, at: Vec3): Promise<boolean> {
    const w = (v: Vec3) => add(this.#opts.origin, v);
    const p = w(at).join(" ");
    const lever = a.blocks.get(key(at))?.block;
    if (!lever || lever.id !== "minecraft:lever") throw new Error(`${this.id}: no lever at (${at.join(",")})`);
    // The lever's current state from the world (it may have been switched before)
    const on = (await server.command(`execute if block ${p} minecraft:lever[powered=true]`)).includes("passed");
    const next = { ...lever, props: { ...lever.props, powered: !on } };
    await server.ok(`setblock ${p} ${formatBlock(next)}`, /Changed the block/);
    const face = lever.props["face"];
    const facing = String(lever.props["facing"]);
    const dirs: Record<string, Vec3> = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0] };
    const behind: Vec3 = face === "floor" ? [0, -1, 0] : face === "ceiling" ? [0, 1, 0] : sub([0, 0, 0], dirs[facing] ?? [0, 0, 0]);
    const support = add(at, behind);
    const held = a.blocks.get(key(support))?.block;
    if (held && !blockEntitySnbt(held)) {
      const q = w(support).join(" ");
      await server.ok(`setblock ${q} minecraft:bedrock`, /Changed the block/);
      await server.ok(`setblock ${q} ${formatBlock(held)}`, /Changed the block/);
    }
    return on;
  }

  /** The fake player holds right-click from the AFK spot with the given hands, until the run ends. */
  async #holdUse(server: Server, act: Extract<Action, { type: "hold-use" }>, afk: Vec3): Promise<void> {
    const bot = this.#opts.botName;
    const [tx, ty, tz] = this.#opts.origin.map((o, i) => o + act.lookAt[i]!) as [number, number, number];
    const stand = act.standAt ? this.#opts.origin.map((o, i) => o + act.standAt![i]!) : [afk[0] + 0.5, afk[1], afk[2] + 0.5];
    await server.ok(`tp ${bot} ${stand.join(" ")}`, /Teleported/);
    // Survival: items and tool durability are used up as for a real player
    await server.command(`gamemode survival ${bot}`);
    const fill = act.fill ?? "minecraft:cobblestone";
    await server.command(`item replace entity ${bot} hotbar.0 with ${act.mainHand}`);
    for (let i = 1; i < 9; i++) await server.command(`item replace entity ${bot} hotbar.${i} with ${fill} 64`);
    for (let i = 0; i < 27; i++) await server.command(`item replace entity ${bot} inventory.${i} with ${fill} 64`);
    // The partial stacks take the last inventory slots, the empty ones the slots before them
    const partial = act.partial ?? [];
    if (partial.length + (act.empty ?? 0) > 27) throw new Error("hold-use: at most 27 partial and empty slots.");
    for (const [i, p] of partial.entries()) await server.ok(`item replace entity ${bot} inventory.${26 - i} with ${p.item} ${p.count}`, /Replaced/);
    for (let i = 0; i < (act.empty ?? 0); i++) await server.command(`item replace entity ${bot} inventory.${26 - partial.length - i} with minecraft:air`);
    await server.command(act.offHand ? `item replace entity ${bot} weapon.offhand with ${act.offHand.item} ${act.offHand.count}` : `item replace entity ${bot} weapon.offhand with minecraft:air`);
    await server.command(`player ${bot} hotbar 1`);
    await server.command(`player ${bot} look at ${tx} ${ty} ${tz}`);
    await server.command(`player ${bot} use interval ${act.intervalTicks ?? 4}`);
    if (act.attack) await server.command(`player ${bot} attack continuous`);
    this.#opts.log?.(`holding ${act.attack ? "attack and " : ""}right-click at (${act.lookAt.join(",")}) every ${act.intervalTicks ?? 4} game ticks`);
  }

  /** Right-click by the fake player, like a real player would flip a lever. */
  async #use(server: Server, a: ResolvedAssembly, at: Vec3, from: Vec3, afk: Vec3): Promise<void> {
    if (this.#opts.noFakePlayer) return this.#switchLever(server, a, at);
    const bot = this.#opts.botName;
    const [fx, fy, fz] = this.#opts.origin.map((o, i) => o + from[i]!) as [number, number, number];
    const [tx, ty, tz] = add(this.#opts.origin, useAim(a, at, from));
    await server.ok(`tp ${bot} ${fx + 0.5} ${fy} ${fz + 0.5}`, /Teleported/);
    await server.command(`player ${bot} look at ${tx} ${ty} ${tz}`);
    await server.command(`player ${bot} use once`);
    await server.sprint(1);
    await server.ok(`tp ${bot} ${afk[0] + 0.5} ${afk[1]} ${afk[2] + 0.5}`, /Teleported/);
    const block = a.blocks.get(key(at));
    if (block) this.#opts.log?.(`used ${block.block.id} at (${at.join(",")}) from (${from.join(",")})`);
  }

  /** Adds items to a container as a player would: fills up stacks of the item, then empty slots. Returns what did not fit. */
  async #add(server: Server, pos: Vec3, item: string, count: number): Promise<number> {
    const raw = await server.command(`data get block ${pos.join(" ")} Items`);
    const used = new Map<number, { id: string; count: number }>();
    for (const m of raw.matchAll(/count: (\d+), Slot: (\d+)b, id: "([^"]+)"/g)) used.set(Number(m[2]), { id: m[3]!, count: Number(m[1]) });
    let left = count;
    for (let slot = 0; left > 0; slot++) {
      const u = used.get(slot);
      if (u && (u.id !== item || u.count >= 64)) continue;
      const n = Math.min(64 - (u?.count ?? 0), left);
      // Past the container's last slot `item replace` fails: the rest does not fit
      const r = await server.command(`item replace block ${pos.join(" ")} container.${slot} with ${item} ${(u?.count ?? 0) + n}`);
      if (!/Replaced/.test(r)) break;
      left -= n;
    }
    return left;
  }

  async #insert(server: Server, pos: Vec3, item: string, count: number, stack: number): Promise<void> {
    // RCON accepts at most 1,446 bytes per command; ids inside item components
    // (a filled shulker box) are written without the default namespace
    const bracket = item.indexOf("[");
    if (bracket > 0) item = item.slice(0, bracket) + item.slice(bracket).replaceAll('"minecraft:', '"');
    let left = count;
    for (let slot = 0; left > 0; slot++) {
      if (slot >= 54) throw new Error(`insert: ${count} × ${item} does not fit into the container at (${pos.join(",")}).`);
      const n = Math.min(stack, left);
      await server.ok(`item replace block ${pos.join(" ")} container.${slot} with ${item} ${n}`, /Replaced/);
      left -= n;
    }
  }

  /**
   * Item counts across containers, items inside shulker boxes included: one
   * `data get block` per container, every {count, id} entry in it summed.
   */
  async #countStored(server: Server, sinks: readonly Vec3[], items: readonly string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = Object.fromEntries([...items, ITEM_ALL].map((i) => [i, 0]));
    for (const p of sinks) {
      const r = await server.command(`data get block ${p.join(" ")} Items`);
      for (const [id, n] of countItemsInSnbt(r)) {
        out[ITEM_ALL]! += n;
        if (id in out) out[id]! += n;
      }
    }
    return out;
  }
}

/**
 * Every item entry in `/data get` output, nested container contents included:
 * A nested stack of one uses `item: {id: "…"}` without a count in Java 26.3.
 */
export function countItemsInSnbt(text: string): Array<[string, number]> {
  return [...text.matchAll(/(?:count: (\d+)(?:, Slot: -?\d+b)?, |item: \{)id: "([^"]+)"/g)].map((m) => [m[2]!, Number(m[1] ?? 1)]);
}

/** Bill only whole items between two production deadlines. Fractions carry across sprint boundaries. */
export function feedDue(perHour: number, previous: number, through: number): number {
  return Math.floor(perHour * through / 72_000) - Math.floor(perHour * previous / 72_000);
}

const FACING: Readonly<Record<string, Vec3>> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

/**
 * A cell to stand in for using a block: free for the player's feet and head,
 * preferring the side the block faces (a lever on a wall faces away from it).
 */
export function standingCell(a: ResolvedAssembly, at: Vec3): Vec3 {
  const block = a.blocks.get(key(at));
  const facing = String(block?.block.props["facing"] ?? "");
  const dirs = [...(facing && FACING[facing] ? [FACING[facing]] : []), ...Object.values(FACING)];
  const free = (p: Vec3) => !a.blocks.has(key(p));
  for (const d of dirs) {
    const feet = add(at, d);
    if (free(feet) && free(add(feet, [0, 1, 0]))) return feet;
    const lower = add(feet, [0, -1, 0]);
    if (free(lower) && free(feet)) return lower;
  }
  throw new Error(`No free cell next to (${at.join(",")}) to use it from; give "from" explicitly.`);
}

/** A slow sprint can still make progress. Check game time only on long waits. */
export function sprintWatch(ticks: number, startMs: number) {
  const limit = startMs + 30_000 + ticks * 50; // At most real time plus startup.
  let checkAt = startMs + 30_000;
  let previous: number | undefined;
  return async (now: number, gameTime: () => Promise<number>) => {
    if (now >= limit) return false;
    if (now < checkAt) return true;
    const current = await gameTime();
    if (current === previous) return false;
    previous = current;
    checkAt = now + 30_000;
    return true;
  };
}

export function replayChunks(lo: Vec3, hi: Vec3, actor: Vec3): string {
  const edge = (i: 0 | 2, upper: boolean) => upper
    ? Math.floor(Math.max(hi[i], actor[i]) / 16) + 1
    : Math.floor(Math.min(lo[i], actor[i]) / 16) - 1;
  return `from ${edge(0, false)} ${edge(2, false)} to ${edge(0, true)} ${edge(2, true)}`;
}

/** Thin layer over RCON with error checking. */
class Server {
  recording?: string;
  constructor(public rcon: Rcon) {}

  command(cmd: string): Promise<string> {
    return this.rcon.command(cmd);
  }

  /** Runs a command; the reply must match the pattern, otherwise it throws. */
  async ok(cmd: string, expect: RegExp = /./): Promise<string> {
    const r = await this.rcon.command(cmd);
    if (/Unknown|Incorrect|not loaded|Could not|Invalid|Expected|cannot/i.test(r) || !expect.test(r)) {
      throw new Error(`Command failed: /${cmd}\n→ ${r || "(no reply)"}`);
    }
    return r;
  }

  /** Counting command (execute if …): "Count: N", or "Test failed" = 0. */
  async count(cmd: string): Promise<number> {
    const r = await this.rcon.command(cmd);
    const m = /Count:\s*(\d+)/i.exec(r);
    if (m) return Number(m[1]);
    if (/Test failed/i.test(r)) return 0;
    throw new Error(`Unexpected reply to /${cmd}: ${r}`);
  }

  /** Items removed by /clear ("Removed N item(s) from player X"); no matching items = 0. */
  async removed(cmd: string): Promise<number> {
    const r = await this.rcon.command(cmd);
    const m = /Removed (\d+) item/i.exec(r);
    if (m) return Number(m[1]);
    if (/No items were found/i.test(r)) return 0;
    throw new Error(`Unexpected reply to /${cmd}: ${r}`);
  }

  /** Numbers from a command that reports one value per entity ("... entity data: N"). */
  async numbers(cmd: string): Promise<number[]> {
    const r = await this.rcon.command(cmd);
    if (/Unknown|Incorrect|not loaded|Invalid/i.test(r)) throw new Error(`Command failed: /${cmd}\n→ ${r}`);
    return [...r.matchAll(/entity data:\s*(\d+)/g)].map((m) => Number(m[1]));
  }

  /** Advances a frozen game by exactly `ticks` with `tick step` and waits for it; returns the game time afterwards. */
  async step(ticks: number): Promise<number> {
    const start = await this.gameTime();
    await this.ok(`tick step ${ticks}`, /step/i);
    const deadline = Date.now() + 10_000 + 50 * ticks;
    for (let i = 0; ; i++) {
      const now = await this.gameTime();
      if (now >= start + ticks) return now;
      if (Date.now() > deadline) throw new Error(`tick step ${ticks} did not finish in time (game time ${now - start} of ${ticks}).`);
      await new Promise((r) => setTimeout(r, Math.min(50, 5 + i * 5)));
    }
  }

  async gameTime(): Promise<number> {
    const r = await this.rcon.command("time query gametime");
    const m = /(\d+)\s*tick/i.exec(r);
    if (!m) throw new Error(`Unexpected reply to /time query gametime: ${r}`);
    return Number(m[1]);
  }

  /**
   * Advances a frozen game by at least `ticks`, waits for the sprint to end and
   * makes sure the game is frozen again. Returns the game time afterwards.
   * Callers must use the returned time: with players online Minecraft 26.3 runs
   * one extra tick per sprint, and an unexpected unfreeze is corrected here
   * (the extra ticks are then part of the measured interval, not lost).
   */
  async sprint(ticks: number, log?: (m: string) => void): Promise<number> {
    if (ticks <= 0) return this.gameTime();
    if (this.recording) return this.step(ticks);
    await this.ok(`tick sprint ${ticks}`, /sprinting/i);
    const advancing = sprintWatch(ticks, Date.now());
    for (let i = 0; ; i++) {
      const state = await this.rcon.command("tick query");
      if (!/sprinting/i.test(state)) {
        if (!/frozen/i.test(state)) {
          await this.ok("tick freeze", /frozen/i);
          log?.("Game was running after a sprint; froze it again.");
        }
        return this.gameTime();
      }
      if (!await advancing(Date.now(), () => this.gameTime())) {
        await this.rcon.command("tick sprint stop");
        await this.ok("tick freeze", /frozen/i);
        throw new Error(`Sprint of ${ticks} ticks did not finish in time; stopped.`);
      }
      await new Promise((r) => setTimeout(r, Math.min(250, 20 + i * 10)));
    }
  }
}

/** The summon command for an item frame: its entity NBT as in the schematic (nucleation's itemFrameSnbt), `block_pos` absolute. */
export function summonFrame(f: ItemFrame, origin: Vec3): string {
  const facing = { north: 2, south: 3, west: 4, east: 5 }[f.facing];
  const pos = add(framePosition(f), origin);
  const cell = add(f.at, origin);
  return `summon minecraft:item_frame ${pos.join(" ")} {Facing:${facing}b,block_pos:[I;${cell.join(",")}],Item:{id:"${f.item}",count:1},Fixed:0b}`;
}
// setblock of a powered lever does not notify the neighbours of its support.
// Install locked receivers once their controls exist. See experiments/console-pause.md.
export function placementOrder({ assembly, placement }: Pick<Scenario, "assembly" | "placement">) {
  return [...assembly.blocks.values()].map(block => {
    const strict = typeof placement === "string" ? placement === "strict" : placement.strict(block.instanceId);
    const locked = block.block.id === "minecraft:hopper" && String(block.block.props.enabled) === "false";
    return { block, strict, phase: strict ? 0 : locked ? 2 : 1 };
  }).sort((a, b) => a.phase - b.phase || a.block.pos[1] - b.block.pos[1]);
}
