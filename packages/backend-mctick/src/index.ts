/**
 * Test backend: mc-tick, Nucleation's headless tick engine (vendor/nucleation,
 * crates/mc-tick), driven through a small native tool (./native). No server,
 * no network, deterministic with a seed – for redstone and item logistics.
 *
 * What it cannot do: players (no AFK player, no pickup), mob spawning, chunk
 * behaviour. Blocks the engine does not model are refused by name, never
 * simulated wrongly; the report then carries that refusal.
 *
 * Build the tool once: `pnpm mctick:build` (needs Rust and the Nucleation
 * submodule: `git submodule update --init --checkout vendor/nucleation`).
 */

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ResolvedAssembly, type Vec3, add, bounds, key, sub } from "@redstack/core";
import { analyzeFlow } from "@redstack/flow";
import {
  type Capability,
  type RunResult,
  type Scenario,
  type SignalSample,
  type SignalTraceRequest,
  type SignalTracer,
  type TestBackend,
  type TestEvent,
  type TestReport,
  evaluateExpectations,
  missingCapabilities,
  ratesFromSamples,
  storagePositions,
  summarize,
} from "@redstack/testing";

/** Data version of Minecraft 26.3 */
const DATA_VERSION = 5023;
const CONTAINER_IDS = /^minecraft:(chest|trapped_chest|barrel|hopper|dropper|dispenser|furnace|blast_furnace|smoker|crafter|([a-z_]+_)?shulker_box)$/;

export interface McTickOptions {
  /** Path of the native tool (default: ./native/target/release/redstack-mctick, or REDSTACK_MCTICK) */
  readonly binary?: string;
  /** Seed for random mechanics; runs with different seeds differ (default: 1 + run index) */
  readonly seed?: number;
  readonly log?: (message: string) => void;
}

interface NativeResponse {
  ok: boolean;
  error?: string;
  samples: Array<{ tick: number; stored: Record<string, number> }>;
  groundItems: Array<{ item: string; count: number; pos: [number, number, number] }>;
  msPerTick?: number;
  probes?: Array<{ at: [number, number, number]; block: string }>;
  probeSamples?: Array<{ tick: number; blocks: string[] }>;
}

/** Whether a block state descriptor ("minecraft:iron_trapdoor[open=true,powered=true]") shows power */
export function poweredState(descriptor: string): boolean {
  return /[[,](powered|lit)=true[,\]]/.test(descriptor);
}

/**
 * Native processes kept for many runs: each runs the tool with `--serve` (one JSON request per line, one answer per
 * line). Up to one per core minus one, started on demand. Idle workers do not keep Node alive; on exit their stdin
 * closes and they end.
 */
class NativePool {
  readonly #binary: string;
  readonly #max: number;
  readonly #idle: NativeWorker[] = [];
  readonly #waiting: Array<(w: NativeWorker) => void> = [];
  #count = 0;

  constructor(binary: string, max = Math.max(1, availableParallelism() - 1)) {
    this.#binary = binary;
    this.#max = max;
  }

  async run(request: unknown): Promise<NativeResponse> {
    const worker = await this.#acquire();
    try {
      return await worker.send(request);
    } finally {
      if (worker.alive) {
        const next = this.#waiting.shift();
        if (next) next(worker);
        else this.#idle.push(worker);
      } else {
        this.#count--;
        // A dead worker's place goes to the next waiting request
        const next = this.#waiting.shift();
        if (next) void this.#acquire().then(next);
      }
    }
  }

  #acquire(): Promise<NativeWorker> {
    const idle = this.#idle.pop();
    if (idle) return Promise.resolve(idle);
    if (this.#count < this.#max) {
      this.#count++;
      return Promise.resolve(new NativeWorker(this.#binary));
    }
    return new Promise((r) => this.#waiting.push(r));
  }
}

class NativeWorker {
  readonly #child: ChildProcessWithoutNullStreams;
  #buffer = "";
  #pending: { resolve: (r: NativeResponse) => void; reject: (e: Error) => void } | undefined;
  alive = true;

  constructor(binary: string) {
    this.#child = spawn(binary, ["--serve"], { stdio: ["pipe", "pipe", "pipe"] });
    this.#child.unref();
    for (const stream of [this.#child.stdin, this.#child.stdout, this.#child.stderr]) (stream as unknown as { unref?: () => void }).unref?.();
    this.#child.stdout.setEncoding("utf8");
    this.#child.stdout.on("data", (chunk: string) => {
      this.#buffer += chunk;
      const end = this.#buffer.indexOf("\n");
      if (end < 0) return;
      const line = this.#buffer.slice(0, end);
      this.#buffer = this.#buffer.slice(end + 1);
      const pending = this.#pending;
      this.#pending = undefined;
      try {
        pending?.resolve(JSON.parse(line) as NativeResponse);
      } catch (e) {
        pending?.reject(new Error(`mc-tick: unreadable answer (${String(e)})`));
      }
    });
    const fail = (e: Error) => {
      this.alive = false;
      this.#pending?.reject(e);
      this.#pending = undefined;
    };
    this.#child.on("error", fail);
    this.#child.on("exit", (code) => fail(new Error(`mc-tick: the tool exited (code ${code})`)));
  }

  async send(request: unknown): Promise<NativeResponse> {
    if (!this.alive) throw new Error("mc-tick: the tool is not running");
    // A pending Promise alone cannot keep a command-line process alive.
    this.#child.ref();
    try {
      return await new Promise<NativeResponse>((resolve, reject) => {
        this.#pending = { resolve, reject };
        this.#child.stdin.write(`${JSON.stringify(request)}\n`);
      });
    } finally {
      this.#child.unref();
    }
  }
}

const pools = new Map<string, NativePool>();
/** The shared pool for a binary */
function nativePool(binary: string): NativePool {
  let pool = pools.get(binary);
  if (!pool) pools.set(binary, (pool = new NativePool(binary)));
  return pool;
}

export function defaultBinary(platform: NodeJS.Platform = process.platform): string {
  // Cargo names the binary with ".exe" on Windows; without it the tests' existsSync check skipped them silently
  const name = platform === "win32" ? "redstack-mctick.exe" : "redstack-mctick";
  return process.env["REDSTACK_MCTICK"] ?? resolve(dirname(fileURLToPath(import.meta.url)), "../native/target/release", name);
}

const snbtString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * Gametest-flavoured structure SNBT for an assembly, shifted so its lowest
 * corner is 0,0,0. `items` fills containers (slot by slot, 64 per slot).
 */
export function toStructureSnbt(
  a: ResolvedAssembly,
  opts: { readonly items?: ReadonlyArray<{ at: Vec3; item: string; count: number; stack?: number }>; readonly ground?: number } = {},
): { snbt: string; offset: Vec3 } {
  const box = bounds(a);
  const groundY = opts.ground;
  const minY = groundY !== undefined ? Math.min(box.min[1], groundY) : box.min[1];
  const offset: Vec3 = [box.min[0] - 1, minY, box.min[2] - 1];
  const size: Vec3 = [box.max[0] - box.min[0] + 3, box.max[1] - minY + 1, box.max[2] - box.min[2] + 3];
  const palette: string[] = [];
  const index = new Map<string, number>();
  const stateOf = (id: string, props: Readonly<Record<string, unknown>>) => {
    const entries = Object.entries(props).sort(([x], [y]) => x.localeCompare(y));
    const k = `${id}${JSON.stringify(entries)}`;
    let i = index.get(k);
    if (i === undefined) {
      i = palette.length;
      index.set(k, i);
      palette.push(
        entries.length
          ? `{Name: ${snbtString(id)}, Properties: {${entries.map(([p, v]) => `${p}: ${snbtString(String(v))}`).join(", ")}}}`
          : `{Name: ${snbtString(id)}}`,
      );
    }
    return i;
  };
  const items = new Map<string, Array<{ item: string; count: number; stack?: number }>>();
  for (const x of opts.items ?? []) items.set(key(x.at), [...(items.get(key(x.at)) ?? []), x]);
  const rel = (p: Vec3) => sub(p, offset);
  const lines: string[] = [];
  const occupied = new Set<string>();
  for (const b of a.blocks.values()) {
    occupied.add(key(b.pos));
    const r = rel(b.pos);
    const st = stateOf(b.block.id, b.block.props);
    let nbt = "";
    if (CONTAINER_IDS.test(b.block.id)) {
      const stacks: string[] = [];
      for (const it of b.block.items ?? []) stacks.push(`{Slot: ${it.slot}b, id: ${snbtString(it.id)}, count: ${it.count}}`);
      let slot = Math.max(-1, ...(b.block.items ?? []).map((it) => it.slot)) + 1;
      for (const x of items.get(key(b.pos)) ?? []) {
        const per = x.stack ?? 64;
        // "minecraft:shulker_box[container=[…]]" carries its contents as a component
        const m = /^([^[]+)\[container=(\[.*\])\]$/.exec(x.item);
        const id = m ? m[1]! : x.item;
        const comp = m ? `, components: {"minecraft:container": ${m[2]}}` : "";
        for (let left = x.count; left > 0; left -= per) stacks.push(`{Slot: ${slot++}b, id: ${snbtString(id)}, count: ${Math.min(per, left)}${comp}}`);
      }
      const data = Object.entries(b.block.data ?? {}).map(([k, v]) => `, ${k}: ${v}`).join("");
      nbt = `, nbt: {id: ${snbtString(b.block.id)}, Items: [${stacks.join(", ")}]${data}}`;
    }
    lines.push(`{pos: [${r.join(", ")}], state: ${st}${nbt}}`);
  }
  if (groundY !== undefined) {
    const stone = stateOf("minecraft:stone", {});
    for (let x = 0; x < size[0]; x++)
      for (let z = 0; z < size[2]; z++) {
        const world: Vec3 = [x + offset[0], groundY, z + offset[2]];
        if (!occupied.has(key(world))) lines.push(`{pos: [${rel(world).join(", ")}], state: ${stone}}`);
      }
  }
  const snbt = `{\n  DataVersion: ${DATA_VERSION},\n  size: [${size.join(", ")}],\n  palette: [\n    ${palette.join(",\n    ")}\n  ],\n  blocks: [\n    ${lines.join(",\n    ")}\n  ],\n  entities: []\n}\n`;
  return { snbt, offset };
}

export class McTickBackend implements TestBackend, SignalTracer {
  readonly id = "mc-tick";
  readonly capabilities: ReadonlySet<Capability> = new Set<Capability>(["redstone", "block-updates", "items", "random-ticks"]);
  readonly #opts: McTickOptions;

  constructor(opts: McTickOptions = {}) {
    this.#opts = opts;
  }

  unsupported(s: Scenario): string[] {
    const out: string[] = [];
    if (s.actions.some((x) => x.type === "hopper-minecart")) out.push("hopper minecarts are not supported");
    if (s.measure.player) out.push("mc-tick has no players: items picked up by the AFK player cannot be counted");
    if (s.measure.groups && Object.keys(s.measure.groups).length) out.push("per-group counts (measure.groups) are not supported");
    if (s.actions.some((x) => x.type === "hold-use" || x.type === "resume-use" || x.type === "stop-use" || x.type === "throw" || x.type === "open-chest")) out.push("mc-tick has no players: use Fabric for player actions");
    if (s.actions.some((x) => x.type === "chunk-reload" || x.type === "server-restart")) out.push("world recovery needs the Fabric backend");
    if (s.actions.some((x) => x.type === "set")) out.push('"set" actions are not supported yet');
    // Drops spawn stack entities at a cell's centre (native `drop`); feeds (drops on a timer) are not supported yet
    if (s.feeds.length) out.push("feeds (items dropped on a timer) are not supported");
    if (s.service) out.push("service breaks need the Fabric backend");
    if (s.world.terrain === "terrain") out.push("natural terrain is not supported");
    if (typeof s.placement === "object") out.push("mixed strict/with-updates placement is not supported");
    const ids = new Set([...s.assembly.blocks.values()].map((b) => b.block.id));
    const crafting = ["minecraft:furnace", "minecraft:blast_furnace", "minecraft:smoker", "minecraft:crafter"].filter((id) => ids.has(id));
    if (crafting.length) out.push(`the engine does not execute recipes (${crafting.join(", ")})`);
    // Empty boxes are fine (a piston breaks one and it drops, the one DESTROY drop the engine models); boxes with
    // contents are not
    const boxes = [...s.assembly.blocks.values()].some((b) => /shulker_box$/.test(b.block.id) && (b.block.items?.length ?? 0) > 0)
      || s.actions.some((a) => a.type === "insert" && (/shulker_box/.test(a.item) || /shulker_box$/.test(s.assembly.blocks.get(a.at.join(","))?.block.id ?? "")));
    if (boxes) out.push("filled shulker boxes stack and lose their contents in the engine");
    const env = s.assembly.env;
    if (env.hopperTransferTicks !== 8 || env.hopperAmount !== 1 || Object.keys(env.growthModifiers).length) {
      out.push("Spigot/Paper settings cannot be emulated");
    }
    return out;
  }

  /**
   * Levels tick by tick: one run per request from a fresh placement; the tool reads the probes at each requested
   * tick of that run. Requests run in parallel on the pool's kept processes.
   */
  async traceSignals(requests: readonly SignalTraceRequest[]): Promise<SignalSample[][]> {
    const binary = this.#opts.binary ?? defaultBinary();
    if (!existsSync(binary)) throw new Error(`mc-tick tool not built: ${binary} (run pnpm mctick:build).`);
    // One run per request: the tool reads the probes at every requested tick of that run
    const jobs = requests.map((r) => {
      const { snbt, offset } = toStructureSnbt(r.assembly);
      const rel = (p: Vec3) => sub(p, offset);
      return {
        snbt,
        settle: "placement",
        dataVersion: DATA_VERSION,
        seed: this.#opts.seed ?? 1,
        actions: [
          ...r.before.flatMap((step) => [...step.flip.map((at) => ({ type: "use", at: rel(at) })), { type: "wait", ticks: step.waitTicks }]),
          ...r.flip.map((at) => ({ type: "use", at: rel(at) })),
        ],
        durationTicks: 0,
        sampleEvery: 1,
        containers: [],
        items: [],
        probes: r.probes.map(rel),
        probeTicks: [...r.ticks],
      };
    });
    const pool = nativePool(binary);
    const out: SignalSample[][] = await Promise.all(
      jobs.map(async (body) => {
        const res = await pool.run(body);
        if (!res.ok) throw new Error(`mc-tick: ${res.error}`);
        return (res.probeSamples ?? []).map((p) => ({ tick: p.tick, powered: p.blocks.map(poweredState) }));
      }),
    );
    for (const samples of out) samples.sort((x, y) => x.tick - y.tick);
    return out;
  }

  async run(s: Scenario): Promise<TestReport> {
    const missing = missingCapabilities(this, s);
    if (missing.length) throw new Error(`${this.id} cannot provide: ${missing.join(", ")}`);
    const why = this.unsupported(s);
    if (why.length) throw new Error(`${this.id} cannot run "${s.name}": ${why.join("; ")}.`);
    const binary = this.#opts.binary ?? defaultBinary();
    if (!existsSync(binary)) throw new Error(`mc-tick tool not built: ${binary} (run pnpm mctick:build).`);

    const a = s.assembly;
    const inserts = s.actions.flatMap((x) => (x.type === "insert" ? [{ at: x.at, item: x.item, count: x.count, ...(x.stack ? { stack: x.stack } : {}) }] : []));
    const { snbt, offset } = toStructureSnbt(a, {
      items: inserts,
      ...(s.world.terrain === "flat" ? { ground: s.world.groundY ?? bounds(a).min[1] - 1 } : {}),
    });
    const rel = (p: Vec3) => sub(p, offset);
    const items = s.measure.items ?? [
      ...new Set([...Object.keys(analyzeFlow(a).storedPerHour), ...inserts.map((x) => x.item)]),
    ];
    const startedAt = new Date().toISOString();
    const runs: RunResult[] = [];
    for (let i = 0; i < s.repeats; i++) {
      this.#opts.log?.(`${s.name}: run ${i + 1}/${s.repeats} (mc-tick)`);
      const t0 = Date.now();
      const request = {
        snbt,
        settle: s.placement === "strict" ? "in-world" : "placement",
        dataVersion: DATA_VERSION,
        randomTickSpeed: a.env.randomTickSpeed,
        seed: (this.#opts.seed ?? 1) + i,
        actions: s.actions.flatMap((x): Array<{ type: "use"; at: Vec3 } | { type: "wait"; ticks: number } | { type: "drop"; at: Vec3; item: string; count: number }> =>
          x.type === "use" ? [{ type: "use", at: rel(x.at) }]
            : x.type === "wait" ? [{ type: "wait", ticks: x.ticks }]
            // The middle of the cell; a fractional coordinate moves the point (0.5 more: the boundary to the next cell)
            : x.type === "drop" ? [{ type: "drop", at: rel(x.at).map((v) => v + 0.5) as unknown as Vec3, item: x.item, count: x.count }]
            : [],
        ),
        durationTicks: s.durationTicks,
        sampleEvery: s.sampleEveryTicks,
        containers: (s.measure.containers ?? storagePositions(a)).map(rel),
        items,
      };
      const out = await nativePool(binary).run(request);
      if (!out.ok) throw new Error(`mc-tick: ${out.error}`);
      const events: TestEvent[] = [];
      if (out.groundItems.length) {
        const at = out.groundItems.map((g) => add([Math.floor(g.pos[0]), Math.floor(g.pos[1]), Math.floor(g.pos[2])], offset));
        const total = out.groundItems.reduce((n, g) => n + g.count, 0);
        events.push({
          tick: s.durationTicks,
          type: "ground-items",
          at: at[0]!,
          message: `${total} item(s) in ${out.groundItems.length} stack(s) on the ground at ${at.slice(0, 10).map((p) => `(${p.join(",")})`).join(" ")}.`,
          data: { items: total, stacks: out.groundItems.length, positions: at.slice(0, 64) },
        });
      }
      const ticks = out.samples[out.samples.length - 1]?.tick ?? 0;
      runs.push({
        run: i,
        ticks,
        measuredPerHour: ratesFromSamples(out.samples, s.warmupTicks),
        samples: out.samples,
        events,
        wallClockMs: Date.now() - t0,
        ...(out.msPerTick !== undefined ? { msPerTick: out.msPerTick } : {}),
      });
    }
    const expectations = evaluateExpectations(s, runs, analyzeFlow(a));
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
}
