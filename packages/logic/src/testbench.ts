/**
 * Testbenches for logic: a design under test between lever input pins and probe trapdoors, driven through input
 * changes on a backend that reads levels tick by tick (`SignalTracer`, e.g. mc-tick). Every output is compared with
 * a TypeScript reference function, and the measured delays with the static timing analysis.
 *
 *   const tb = testbench("xor", Xor, { inputs: ["a", "b"], outputs: ["out"], reference: ({ a, b }) => ({ out: a !== b }) });
 *   const report = await runTestbench(tb, new McTickBackend());
 *   assert.ok(report.passed, formatBenchReport(report));
 */

import { type Assembly, type ComponentSpec, type ComponentType, type ResolvedAssembly, type TimingAnalysis, type Vec3, add, analyzeTiming, assembly, runChecks } from "@redstack/core";
import type { SignalSample, SignalTraceRequest, SignalTracer } from "@redstack/testing";
import { InputPin, Probe } from "./cells.js";

export type Bits = Readonly<Record<string, boolean>>;
/**
 * The expected outputs for the inputs. Sequential designs (a latch) also get the outputs before the change and
 * the inputs of every step before it, oldest first (for state that the outputs do not show, such as the words of a
 * register file); the design starts with every input and output off.
 */
export type Reference = (inputs: Bits, previous: Bits, history: readonly Bits[]) => Bits;

export interface Testbench {
  readonly name: string;
  /** Pins, the design and probes, wired by the wire router */
  readonly assembly: ResolvedAssembly;
  readonly inputs: ReadonlyArray<{ readonly name: string; readonly lever: Vec3; readonly pin: string }>;
  readonly outputs: ReadonlyArray<{ readonly name: string; readonly probe: Vec3; readonly instance: string }>;
  readonly reference: Reference;
  /** Static timing analysis of the bench (wires between pins, design and probes included) */
  readonly timing: TimingAnalysis;
  /** When every output has settled after any input change, by the timing analysis */
  readonly settleTicks: number;
}

export interface TestbenchOptions {
  /**
   * Input port names, bit 0 first (vectors count in this order). `{ name, port }` drives a port under another
   * name; give one port several times for a wired OR (one wire per pin into the same block).
   */
  readonly inputs: ReadonlyArray<string | { readonly name: string; readonly port: string }>;
  readonly outputs: readonly string[];
  readonly reference: Reference;
}

export interface PinnedDesign {
  /** The design ("dut") with a lever pin per input and a probe trapdoor per output, wired */
  readonly assembly: Assembly;
  readonly pins: ReadonlyArray<{ readonly name: string; readonly lever: Vec3; readonly pin: string }>;
  readonly probes: ReadonlyArray<{ readonly name: string; readonly probe: Vec3; readonly instance: string }>;
}

/**
 * A design with a lever pin west of every input port and an iron-trapdoor probe east of every output, each in its
 * port's row, connected by the wire router: to try a circuit in game, and the frame of a testbench.
 */
export function withPins(
  name: string,
  design: ComponentType<object> | ComponentSpec<object>,
  inputs: TestbenchOptions["inputs"],
  outputs: readonly string[],
  opts: { /** Why glitches at the outputs do no harm (`timing-glitch` findings become info) */ readonly glitchesHarmless?: string } = {},
): PinnedDesign {
  const pins: Array<{ name: string; lever: Vec3; pin: string }> = [];
  const probes: Array<{ name: string; probe: Vec3; instance: string }> = [];
  const a = assembly(name, (c) => {
    const dut = c.add(design, undefined, "dut").at([0, 0, 0]);
    const cellOf = (port: string) => {
      const def = dut.template.portView.get(port);
      if (!def) throw new Error(`${name}: the design has no port "${port}" (ports: ${[...dut.template.portView.keys()].join(", ")}).`);
      if (def.kind !== "signal") throw new Error(`${name}: port "${port}" is not a signal port.`);
      return def.cells[0]!;
    };
    // Pins west of their input ports, probes east of their outputs, each in its port's row (moved along if taken)
    const taken = new Set<string>();
    const free = (p: Vec3): Vec3 => {
      let q = p;
      // A pin takes its block and the lever on top; pins at other heights in the same column are fine
      const cells = (c: Vec3) => [c, add(c, [0, 1, 0])].map((x) => x.join(","));
      while (cells(q).some((k) => taken.has(k))) q = add(q, [0, 0, 2]);
      for (const k of cells(q)) taken.add(k);
      return q;
    };
    for (const entry of inputs) {
      const { name: input, port } = typeof entry === "string" ? { name: entry, port: entry } : entry;
      const cell = cellOf(port);
      const at = free([cell[0] - 4, cell[1], cell[2]]);
      const pin = c.add(InputPin, undefined, `pin-${input}`).at(at);
      c.wire(pin.port("out"), dut.port(port), { id: `wire-${input}`, margin: 10 });
      pins.push({ name: input, lever: add(at, [0, 1, 0]), pin: pin.id });
      // The top level's ports name the inputs and outputs in the timing findings
      if (!pins.slice(0, -1).some((p) => p.name === input)) c.expose(input, pin.port("out"));
    }
    for (const output of outputs) {
      const cell = cellOf(output);
      const at = free([cell[0] + 4, cell[1], cell[2]]);
      const probe = c.add(Probe, undefined, `probe-${output}`).at(at);
      c.wire(dut.port(output), probe.port("in"), { id: `wire-${output}`, margin: 10 });
      probes.push({ name: output, probe: at, instance: probe.id });
      c.expose(output, probe.port("in"));
      if (opts.glitchesHarmless) c.accept("timing-glitch", at, opts.glitchesHarmless);
    }
  });
  return { assembly: a, pins, probes };
}

/** Builds the bench (`withPins`) and its timing analysis; fails on any error finding. */
export function testbench(name: string, design: ComponentType<object> | ComponentSpec<object>, opts: TestbenchOptions): Testbench {
  const pinned = withPins(name, design, opts.inputs, opts.outputs);
  const a = pinned.assembly.resolve();
  const errors = runChecks(a).filter((d) => d.severity === "error");
  if (errors.length) throw new Error(`testbench ${name} does not build: ${errors.map((d) => `${d.code}: ${d.message}${d.at ? ` at (${d.at.join(",")})` : ""}`).join("; ")}`);
  const timing = analyzeTiming(a);
  const settleTicks = Math.max(0, ...timing.ends.map((e) => e.maxTicks));
  return { name, assembly: a, inputs: pinned.pins, outputs: pinned.probes, reference: opts.reference, timing, settleTicks };
}

export interface PathResult {
  readonly input: string;
  readonly output: string;
  /** From the timing analysis of the bench */
  readonly declaredMin: number;
  readonly declaredMax: number;
  /** Over the single-input changes that changed this output; undefined if none did */
  readonly measuredMin?: number;
  readonly measuredMax?: number;
  readonly changes: number;
}

export interface BenchReport {
  readonly name: string;
  readonly backend: string;
  readonly passed: boolean;
  /** Mismatches and timing violations, each with the input vectors and the trace */
  readonly failures: readonly string[];
  readonly settleDeclared: number;
  readonly settleMeasured: number;
  readonly paths: readonly PathResult[];
  /** Output changes that went back and forth before settling */
  readonly glitches: readonly string[];
  readonly transitions: number;
  readonly samples: number;
}

export interface RunOptions {
  /**
   * Which input changes to trace tick by tick. "all-pairs": every vector to every other (default up to 4 inputs).
   * "toggles": every input toggled alone from all-zero, all-one and a few fixed pseudo-random vectors, and every
   * vector reached from all-zero, checked once it has settled (default above 4 inputs).
   */
  readonly transitions?: "all-pairs" | "toggles";
  /** Extra transitions traced tick by tick, e.g. the longest carry chain: [from, to] as bit vectors (bit 0 = first input) */
  readonly extra?: ReadonlyArray<readonly [number, number]>;
  /** Ticks traced beyond the declared settle time (default 4) */
  readonly margin?: number;
  /**
   * For sequential designs: these vectors one after another from all-off, every step traced tick by tick (instead
   * of `transitions`). The reference gets the outputs of the step before.
   */
  readonly sequence?: readonly number[];
  /**
   * With "toggles": check these vectors (reached from all-zero, once settled) instead of every vector, for designs
   * with too many inputs to enumerate (an 8-bit adder has 17). Required above 16 inputs.
   */
  readonly vectors?: readonly number[];
}

const bitsOf = (names: readonly string[], v: number): Bits => Object.fromEntries(names.map((n, i) => [n, ((v >> i) & 1) === 1]));
const vecText = (names: readonly string[], v: number) => names.map((n, i) => `${n}=${(v >> i) & 1}`).join(" ");

/** Fixed pseudo-random vectors (xorshift), so a run is repeatable */
export function pseudoRandom(n: number, count: number): number[] {
  let s = 0x9e3779b9;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out.push((s >>> 0) % (1 << n));
  }
  return out;
}

/**
 * Torches, repeaters and comparators of the bench whose saved state (lit / powered) differs from the state the tracer
 * settles them to with every input off. A block placed by a command keeps its saved state until a neighbour changes
 * (a repeater does not look at its input when it is placed), so such a block stays wrong on the Fabric server and in
 * a pasted schematic until its input first toggles. Messages name the instance, block and position.
 */
export async function restStateMismatches(tb: Testbench, tracer: SignalTracer): Promise<string[]> {
  const blocks = [...tb.assembly.blocks.values()].filter((b) => /^minecraft:(repeater|comparator|redstone_torch|redstone_wall_torch)$/.test(b.block.id));
  const [samples] = await tracer.traceSignals([{ assembly: tb.assembly, before: [{ flip: [], waitTicks: tb.settleTicks + 8 }], flip: [], ticks: [0], probes: blocks.map((b) => b.pos) }]);
  const settled = samples?.[0]?.powered ?? [];
  return blocks.flatMap((b, i) => {
    const saved = String(b.block.props["lit"] ?? b.block.props["powered"]) === "true";
    return saved === settled[i] ? [] : [`${b.instanceId}: ${b.block.id} at (${b.pos.join(",")}) saved ${saved ? "on" : "off"}, ${settled[i] ? "on" : "off"} at rest`];
  });
}

/** Drives the bench through input changes on the tracer and compares levels and delays. */
export async function runTestbench(tb: Testbench, tracer: SignalTracer, opts: RunOptions = {}): Promise<BenchReport> {
  const names = tb.inputs.map((i) => i.name);
  const n = names.length;
  if (n > 30) throw new Error(`testbench ${tb.name}: ${n} inputs is too many.`);
  if (n > 16 && !opts.vectors && !opts.sequence) throw new Error(`testbench ${tb.name}: ${n} inputs is too many to enumerate; give \`vectors\` to check a sample.`);
  const margin = opts.margin ?? 4;
  const window = tb.settleTicks + margin;
  const all = 1 << n;
  const mode = opts.transitions ?? (n <= 4 ? "all-pairs" : "toggles");
  // A case: the vectors applied before (from all-off, each held for the window), then the change traced
  const cases: Array<{ history: readonly number[]; to: number; ticks: readonly number[] }> = [];
  const everyTick = Array.from({ length: window + 1 }, (_, t) => t);
  if (opts.sequence) {
    const seq = [0, ...opts.sequence];
    for (let k = 1; k < seq.length; k++) cases.push({ history: seq.slice(1, k), to: seq[k]!, ticks: everyTick });
  } else if (mode === "all-pairs") {
    for (let u = 0; u < all; u++) for (let v = 0; v < all; v++) if (u !== v) cases.push({ history: u ? [u] : [], to: v, ticks: everyTick });
  } else {
    const bases = [...new Set([0, all - 1, ...pseudoRandom(n, 3)])];
    for (const u of bases) for (let i = 0; i < n; i++) cases.push({ history: u ? [u] : [], to: u ^ (1 << i), ticks: everyTick });
    for (const v of opts.vectors ?? Array.from({ length: all - 1 }, (_, i) => i + 1)) if (v !== 0) cases.push({ history: [], to: v, ticks: [window, window + margin] });
  }
  for (const [u, v] of opts.extra ?? []) cases.push({ history: u ? [u] : [], to: v, ticks: everyTick });
  const probes = tb.outputs.map((o) => o.probe);
  const levers = (diff: number) => tb.inputs.filter((_, i) => (diff >> i) & 1).map((i) => i.lever);
  const requests: SignalTraceRequest[] = cases.map((c) => ({
    assembly: tb.assembly,
    // A freshly placed design settles first (its torches and repeaters take their states)
    before: [{ flip: [], waitTicks: window + margin }, ...c.history.map((v, k) => ({ flip: levers(v ^ (k ? c.history[k - 1]! : 0)), waitTicks: window + margin }))],
    flip: levers(c.to ^ (c.history[c.history.length - 1] ?? 0)),
    ticks: c.ticks,
    probes,
    // A sequence replays its steps from the start: on a reused placement a counter would go on counting
    ...(opts.sequence ? { fresh: true } : {}),
  }));
  const results = await tracer.traceSignals(requests);
  const off: Bits = Object.fromEntries(tb.outputs.map((o) => [o.name, false]));
  const outputsAfter = (vectors: readonly number[]) =>
    vectors.reduce((prev, v, k) => tb.reference(bitsOf(names, v), prev, vectors.slice(0, k).map((x) => bitsOf(names, x))), tb.reference(bitsOf(names, 0), off, []));

  const failures: string[] = [];
  const glitches: string[] = [];
  let settleMeasured = 0;
  const delays = new Map<string, number[]>();
  for (const [r, c] of cases.entries()) {
    const samples: readonly SignalSample[] = results[r]!;
    const u = c.history[c.history.length - 1] ?? 0;
    const v = c.to;
    const before = outputsAfter(c.history);
    const expected = tb.reference(bitsOf(names, v), before, c.history.map((x) => bitsOf(names, x)));
    const changed = names.filter((_, i) => ((u ^ v) >> i) & 1);
    const what = `${c.history.length > 1 ? `${c.history.length - 1} step(s), then ` : ""}${vecText(names, u)} → ${vecText(names, v)}`;
    for (const [k, out] of tb.outputs.entries()) {
      const trace = samples.map((s) => s.powered[k]!);
      const want = expected[out.name];
      if (want === undefined) throw new Error(`testbench ${tb.name}: the reference gives no value for output "${out.name}".`);
      const final = trace[trace.length - 1];
      // One character per tick from the first sample; "?" where the backend has no sample (a sprint that ran a
      // tick more on Fabric)
      const traceText = samples.map((s, i) => "?".repeat(i > 0 && samples[i - 1]!.tick + 1 < s.tick && s.tick - samples[i - 1]!.tick < 4 ? s.tick - samples[i - 1]!.tick - 1 : 0) + (s.powered[k] ? "1" : "0")).join("");
      if (final !== want) {
        failures.push(`${out.name} after ${what}: expected ${Number(want)}, measured ${Number(final)} (levels from tick ${samples[0]?.tick}: ${traceText}).`);
        continue;
      }
      if (samples.length < 3) continue;
      // Settle: the first tick from which the output keeps its final level
      let settle = 0;
      for (let t = trace.length - 1; t >= 0; t--) {
        if (trace[t] !== final) {
          settle = samples[t + 1]!.tick;
          break;
        }
      }
      settleMeasured = Math.max(settleMeasured, settle);
      const flips = trace.slice(1).filter((x, i) => x !== trace[i]).length;
      if (flips > 1 || (flips > 0 && before[out.name] === want)) glitches.push(`${out.name} after ${what}: ${traceText}`);
      if (settle > tb.settleTicks) {
        failures.push(`${out.name} after ${what}: settled after ${settle} game ticks, the timing analysis says ${tb.settleTicks} (levels: ${traceText}).`);
      }
      if (changed.length === 1 && trace[0] !== final) {
        const key = `${changed[0]}\u0000${out.name}`;
        delays.set(key, [...(delays.get(key) ?? []), settle]);
      }
    }
  }

  const paths: PathResult[] = [];
  for (const i of tb.inputs) {
    for (const o of tb.outputs) {
      const end = tb.timing.ends.find((e) => e.end.instanceId === o.instance);
      const from = end?.from.find((f) => f.from.instanceId === i.pin);
      if (!from) continue;
      const measured = delays.get(`${i.name}\u0000${o.name}`) ?? [];
      const result: PathResult = {
        input: i.name,
        output: o.name,
        declaredMin: from.minTicks,
        declaredMax: from.maxTicks,
        ...(measured.length ? { measuredMin: Math.min(...measured), measuredMax: Math.max(...measured) } : {}),
        changes: measured.length,
      };
      paths.push(result);
      if (result.measuredMin !== undefined && (result.measuredMin < result.declaredMin || result.measuredMax! > result.declaredMax)) {
        failures.push(`${i.name} → ${o.name}: measured ${result.measuredMin}–${result.measuredMax} game ticks, declared ${from.minTicks}–${from.maxTicks}.`);
      }
    }
  }
  return {
    name: tb.name,
    backend: tracer.id,
    passed: failures.length === 0,
    failures,
    settleDeclared: tb.settleTicks,
    settleMeasured,
    paths,
    glitches,
    transitions: cases.length,
    samples: requests.reduce((s, r) => s + r.ticks.length, 0),
  };
}

export function formatBenchReport(r: BenchReport): string {
  const range = (a: number | undefined, b: number | undefined) => (a === undefined ? "–" : a === b ? `${a}` : `${a}–${b}`);
  const lines = [
    `${r.passed ? "PASS" : "FAIL"} ${r.name} (${r.backend}): ${r.transitions} input changes, ${r.samples} samples; settles after ${r.settleMeasured} game ticks (timing analysis ${r.settleDeclared})`,
  ];
  for (const p of r.paths) lines.push(`  ${p.input} → ${p.output}: declared ${range(p.declaredMin, p.declaredMax)}, measured ${range(p.measuredMin, p.measuredMax)} game ticks (${p.changes} changes)`);
  for (const f of r.failures.slice(0, 20)) lines.push(`  FAIL ${f}`);
  if (r.failures.length > 20) lines.push(`  … ${r.failures.length - 20} more failures`);
  if (r.glitches.length) lines.push(`  ${r.glitches.length} glitch(es), e.g. ${r.glitches.slice(0, 3).join("; ")}`);
  return lines.join("\n");
}
