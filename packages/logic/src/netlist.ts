/**
 * Gates in code: a netlist written as TypeScript expressions, then placed and wired as a component.
 *
 *   const c = circuit("half-adder");
 *   const a = c.input("a"), b = c.input("b");
 *   c.output("sum", xor(a, b));
 *   c.output("carry", and(a, b));
 *   export const HalfAdder = c.component();
 *
 * Not a synthesiser: every gate the code writes becomes one cell, nothing is simplified. Placement is deterministic:
 * one column per logic level, cells stacked in a column in the order of their drivers; the wire router connects
 * every net (`c.wire`). A net with more readers than its driver has outputs gets `Fanout` cells.
 */

import { type BuildContext, type ComponentTemplate, type ComponentType, DEFAULT_CONTEXT, type PortRef, type Vec3, add, component, templateShape } from "@redstack/core";
import { And, Dff, Fanout, Not, Or, Xor } from "./cells.js";

/** Gate kinds; "dff" is a rising-edge flip-flop (inputs d, clk), the only one with state */
export type GateKind = "not" | "or" | "and" | "xor" | "fanout" | "dff";

/** A net: driven by a circuit input or a gate's output */
export interface Signal {
  readonly circuit: Circuit;
  readonly id: number;
  readonly name: string;
}

export interface Gate {
  readonly id: number;
  readonly kind: GateKind;
  /** Per input port, the nets wired into it (several: a wired OR) */
  readonly inputs: ReadonlyArray<{ readonly port: string; readonly nets: readonly Signal[] }>;
  readonly output: Signal;
  /** Placed in the last column (an output buffer) */
  readonly last?: boolean;
}

/** The cell each gate kind becomes, its input ports and its driver ports (fan-out without a buffer) */
const CELLS: Record<GateKind, { readonly type: ComponentType<object>; readonly drivers: readonly string[] }> = {
  not: { type: Not, drivers: ["out"] },
  or: { type: Or, drivers: ["out"] },
  and: { type: And, drivers: ["out"] },
  xor: { type: Xor, drivers: ["out"] },
  fanout: { type: Fanout, drivers: ["out", "outS", "outN"] },
  dff: { type: Dff, drivers: ["out"] },
};

export interface PlacementOptions {
  /** Empty columns between logic levels, for the wires (default 5) */
  readonly columnGap?: number;
  /** Empty rows between cells of one column (default 2) */
  readonly rowGap?: number;
  /** Wire search margin around the ends (default 6) */
  readonly wireMargin?: number;
  /** Search budget per wire, in router nodes (default 60,000) */
  readonly wireBudget?: number;
  /** Cells of one column that want the same row go in reverse creation order (another try when nothing routes) */
  readonly reverseTies?: boolean;
}

/** Column and row gaps tried in turn, tightest first */
const SPACINGS: ReadonlyArray<readonly [number, number]> = [[5, 2], [6, 3], [7, 3], [6, 2], [8, 3], [7, 4], [9, 4], [10, 5], [13, 6], [15, 7]];

export interface PlacedCell {
  readonly gate: Gate;
  readonly id: string;
  readonly level: number;
  readonly at: Vec3;
}

export class Circuit {
  readonly name: string;
  readonly inputs: Signal[] = [];
  readonly outputs: Array<{ readonly name: string; readonly net: Signal }> = [];
  readonly gates: Gate[] = [];
  #next = 0;

  constructor(name: string) {
    this.name = name;
  }

  input(name: string): Signal {
    if (this.inputs.some((s) => s.name === name) || this.outputs.some((o) => o.name === name)) throw new Error(`${this.name}: port "${name}" exists already.`);
    const s = this.#signal(name);
    this.inputs.push(s);
    return s;
  }

  output(name: string, net: Signal): void {
    this.#own(net);
    if (this.inputs.some((s) => s.name === name) || this.outputs.some((o) => o.name === name)) throw new Error(`${this.name}: port "${name}" exists already.`);
    if (this.inputs.includes(net)) throw new Error(`${this.name}: output "${name}" is the input "${net.name}" itself; put a gate between (buffer).`);
    this.outputs.push({ name, net });
  }

  /** Adds a gate; `inputs` per input port of its cell */
  gate(kind: GateKind, inputs: ReadonlyArray<{ readonly port: string; readonly nets: readonly Signal[] }>, name?: string, opts: { readonly last?: boolean } = {}): Signal {
    for (const i of inputs) {
      if (!i.nets.length) throw new Error(`${this.name}: ${kind} gate input "${i.port}" has no net.`);
      for (const n of i.nets) this.#own(n);
    }
    const output = this.#signal(name ?? `${kind}${this.gates.length + 1}`);
    this.gates.push({ id: this.gates.length, kind, inputs, output, ...(opts.last ? { last: true } : {}) });
    return output;
  }

  /**
   * A flip-flop whose inputs are connected later, for feedback (a counter's next state depends on its own q):
   * `const ff = c.flipFlop("q0"); … ff.connect(next, clk)`.
   */
  flipFlop(name?: string): { readonly q: Signal; connect(d: Signal, clk: Signal): void } {
    const q = this.#signal(name ?? `dff${this.gates.length + 1}`);
    const gate: { id: number; kind: GateKind; inputs: Gate["inputs"]; output: Signal } = { id: this.gates.length, kind: "dff", inputs: [], output: q };
    this.gates.push(gate);
    return {
      q,
      connect: (d: Signal, clk: Signal) => {
        if (gate.inputs.length) throw new Error(`${this.name}: flip-flop ${q.name} is connected already.`);
        this.#own(d);
        this.#own(clk);
        gate.inputs = [{ port: "d", nets: [d] }, { port: "clk", nets: [clk] }];
      },
    };
  }

  /** Flip-flops made with `flipFlop` and never connected */
  #checkConnected(): void {
    const open = this.gates.filter((g) => g.kind === "dff" && !g.inputs.length);
    if (open.length) throw new Error(`${this.name}: flip-flop(s) ${open.map((g) => g.output.name).join(", ")} not connected (flipFlop().connect).`);
  }

  /**
   * Copies the gates into another circuit: flip-flops first (their inputs may come from later gates), the rest in
   * order, then the flip-flops' inputs. `input` maps a gate input net to the new circuit (fan-out taps).
   */
  #copyGates(out: Circuit, map: Map<number, Signal>, input: (n: Signal) => Signal, made: (g: Gate, o: Signal) => void): void {
    const flops = new Map<number, ReturnType<Circuit["flipFlop"]>>();
    for (const g of this.gates.filter((x) => x.kind === "dff")) {
      const ff = out.flipFlop(g.output.name);
      flops.set(g.id, ff);
      map.set(g.output.id, ff.q);
      made(g, ff.q);
    }
    for (const g of this.gates.filter((x) => x.kind !== "dff")) {
      const o = out.gate(g.kind, g.inputs.map((i) => ({ port: i.port, nets: i.nets.map(input) })), g.output.name, g.last ? { last: true } : {});
      map.set(g.output.id, o);
      made(g, o);
    }
    for (const g of this.gates.filter((x) => x.kind === "dff")) {
      const inputs = new Map(g.inputs.map((i) => [i.port, input(i.nets[0]!)]));
      flops.get(g.id)!.connect(inputs.get("d")!, inputs.get("clk")!);
    }
  }

  #signal(name: string): Signal {
    return { circuit: this, id: this.#next++, name };
  }

  #own(s: Signal): void {
    if (s.circuit !== this) throw new Error(`${this.name}: signal "${s.name}" belongs to the circuit "${s.circuit.name}".`);
  }

  /** The gate driving a net, or undefined for a circuit input */
  driver(s: Signal): Gate | undefined {
    return this.gates.find((g) => g.output === s);
  }

  /**
   * Logic level of every gate: inputs are 0, a gate is one more than its deepest driver. Flip-flops are level 1 and
   * break loops: what they drive starts again after them, and their d input is wired back from a later column.
   */
  levels(): Map<number, number> {
    const level = new Map<number, number>();
    for (const g of this.gates) if (g.kind === "dff") level.set(g.id, 1);
    const of = (s: Signal): number => {
      const g = this.driver(s);
      if (!g) return 0;
      const known = level.get(g.id);
      if (known === -1) throw new Error(`${this.name}: the netlist has a loop through ${g.output.name}.`);
      if (known !== undefined) return known;
      level.set(g.id, -1);
      const l = 1 + Math.max(...g.inputs.flatMap((i) => i.nets.map(of)));
      level.set(g.id, l);
      return l;
    };
    for (const g of this.gates) of(g.output);
    return level;
  }

  /**
   * The netlist with fan-out buffers: every net with more readers (gate inputs and circuit outputs) than its
   * driver has outputs gets a tree of `fanout` gates. Circuit inputs with more than one reader get one too.
   */
  withFanout(): Circuit {
    this.#checkConnected();
    return this.#fannedOut().#buffered();
  }

  /**
   * Outputs leave on the east side: one driven by a cell before the last column gets a buffer (`or`) there, so
   * its wire out of the circuit need not cross the wires between the columns. A buffer adds one repeater delay.
   */
  #buffered(): Circuit {
    const levels = this.levels();
    const last = Math.max(0, ...levels.values());
    const late = this.outputs.filter((o) => (levels.get(this.driver(o.net)?.id ?? -1) ?? 0) < last);
    if (!late.length) return this;
    const out = new Circuit(this.name);
    const map = new Map<number, Signal>();
    for (const s of this.inputs) map.set(s.id, out.input(s.name));
    this.#copyGates(out, map, (n) => map.get(n.id)!, () => {});
    for (const o of this.outputs) {
      const net = map.get(o.net.id)!;
      out.output(o.name, late.includes(o) ? out.gate("or", [{ port: "in", nets: [net] }], `${o.name}-buffer`, { last: true }) : net);
    }
    return out;
  }

  #fannedOut(): Circuit {
    const out = new Circuit(this.name);
    const map = new Map<number, Signal>();
    for (const s of this.inputs) map.set(s.id, out.input(s.name));
    const readers = new Map<number, number>();
    for (const g of this.gates) for (const i of g.inputs) for (const n of i.nets) readers.set(n.id, (readers.get(n.id) ?? 0) + 1);
    for (const o of this.outputs) readers.set(o.net.id, (readers.get(o.net.id) ?? 0) + 1);
    // Each net: the outputs it can be read from, handed out one by one
    const taps = new Map<number, Signal[]>();
    const tap = (s: Signal): Signal => {
      const list = taps.get(s.id)!;
      const t = list.shift();
      if (!t) throw new Error(`${this.name}: no free output for net ${s.name}.`);
      return t;
    };
    const provide = (orig: Signal, mapped: Signal, capacity: number) => {
      const need = readers.get(orig.id) ?? 0;
      let free: Signal[] = Array.from({ length: Math.min(need, capacity) }, () => mapped);
      // Turn one tap into up to three until there are enough
      let made = 0;
      while (free.length < need) {
        const src = free.pop()!;
        // Cell ids come from the names: a second fan-out cell of the same net gets a number
        const f = out.gate("fanout", [{ port: "in", nets: [src] }], `${orig.name}'${made++ ? made : ""}`);
        free = [...free, f, f, f];
      }
      taps.set(orig.id, free.slice(0, Math.max(need, 0)));
    };
    // Circuit inputs: one reader is wired straight to the reading cell's input block
    for (const s of this.inputs) provide(s, map.get(s.id)!, 1);
    this.#copyGates(out, map, tap, (g, o) => provide(g.output, o, CELLS[g.kind].drivers.length));
    for (const o of this.outputs) out.output(o.name, tap(o.net));
    return out;
  }

  /**
   * The placed and wired circuit as a component; ports: the circuit's inputs and outputs. Without explicit gaps it
   * tries a few spacings, tightest first, and keeps the first where every wire finds a route.
   */
  component(opts: PlacementOptions = {}): ComponentType<Record<string, never>> {
    if (this.gates.some((g) => g.kind === "dff")) return this.#sequential(opts);
    if (opts.columnGap !== undefined || opts.rowGap !== undefined) return this.#component(opts);
    // A quick pass with a small search budget per wire, then a patient one
    // Then the same with ties in the columns broken the other way: the order of two cells that want the same row
    // can decide whether their wires cross
    let last: ComponentType<Record<string, never>> | undefined;
    for (const [wireBudget, reverseTies] of [[20_000, false], [20_000, true], [80_000, false], [80_000, true]] as const) {
      for (const [columnGap, rowGap] of SPACINGS) {
        // A try stops at its first wire without a route: the next spacing is tried anyway
        last = this.#component({ ...opts, columnGap, rowGap, wireBudget, reverseTies }, true);
        if (!last.instantiate().diagnostics.some((d) => d.code === "wire-failed")) return last;
      }
    }
    return last!;
  }

  /**
   * A circuit with flip-flops: the logic (everything but the flip-flops) is placed and wired as a circuit of its own,
   * with the flip-flops' outputs as inputs ("ffN.q") and their d as outputs ("ffN.d"), so the logic's own wires all
   * run east. A column of `Dff` cells east of it takes d; a chain of `Fanout` cells under it brings the clock (2 game
   * ticks of skew per flip-flop, the last one first); each q goes back to the logic's west side on a wire of its
   * own. A q that is also a circuit output passes a `Fanout`.
   */
  #sequential(opts: PlacementOptions): ComponentType<Record<string, never>> {
    this.#checkConnected();
    const flops = this.gates.filter((g) => g.kind === "dff");
    const pin = (g: Gate, port: string) => g.inputs.find((i) => i.port === port)!.nets[0]!;
    const logic = new Circuit(`${this.name}-logic`);
    const map = new Map<number, Signal>();
    const readers = (s: Signal) =>
      this.gates.some((g) => g.kind !== "dff" && g.inputs.some((i) => i.nets.includes(s))) || flops.some((f) => pin(f, "d") === s) || this.outputs.some((o) => o.net === s && !flops.some((f) => f.output === s));
    const clocks = new Set(flops.map((f) => pin(f, "clk")));
    const clock = [...clocks][0]!;
    if (clocks.size > 1 || !this.inputs.includes(clock)) throw new Error(`${this.name}: the flip-flops must share one clock that is a circuit input (found ${[...clocks].map((x) => x.name).join(", ")}).`);
    if (readers(clock)) throw new Error(`${this.name}: the clock ${clock.name} also feeds logic; give the logic its own input.`);
    for (const s of this.inputs) if (readers(s)) map.set(s.id, logic.input(s.name));
    // A q read once would enter the logic at its reader, possibly deep inside; a buffer keeps it on the west edge
    const readCount = (s: Signal) => this.gates.filter((g) => g.kind !== "dff").reduce((n, g) => n + g.inputs.filter((i) => i.nets.includes(s)).length, 0) + flops.filter((f) => pin(f, "d") === s).length;
    flops.forEach((f, i) => {
      if (!readers(f.output)) return;
      const q = logic.input(`ff${i}.q`);
      map.set(f.output.id, readCount(f.output) === 1 ? or(q) : q);
    });
    for (const g of this.gates.filter((x) => x.kind !== "dff")) map.set(g.output.id, logic.gate(g.kind, g.inputs.map((i) => ({ port: i.port, nets: i.nets.map((n) => map.get(n.id)!) })), g.output.name));
    const buffered = (s: Signal) => (logic.inputs.includes(s) ? or(s) : s);
    flops.forEach((f, i) => logic.output(`ff${i}.d`, buffered(map.get(pin(f, "d").id)!)));
    const flopOut = new Map(flops.map((f, i) => [f.output.id, i]));
    for (const o of this.outputs) if (!flopOut.has(o.net.id)) logic.output(o.name, buffered(map.get(o.net.id)!));
    for (const f of flops) {
      const names = this.outputs.filter((o) => o.net === f.output).map((o) => o.name);
      if (names.length > 1) throw new Error(`${this.name}: flip-flop ${f.output.name} drives the outputs ${names.join(", ")}; give it one.`);
    }
    const logicType = logic.component(opts);
    const margin = opts.wireMargin ?? 10;
    const budget = opts.wireBudget ?? 200_000;
    const circuitInputs = this.inputs.filter((s) => map.has(s.id)).map((s) => s.name);
    const clockName = clock.name;
    const outputs = this.outputs;
    return memoized(
      component({ name: this.name, description: `Sequential circuit: ${flops.length} flip-flop(s) east of their logic. ${this.inputs.map((s) => s.name).join(", ")} → ${outputs.map((o) => o.name).join(", ")}.`, status: "draft" }, (c) => {
        const l = c.add(logicType, undefined, "logic").at([0, 0, 0]);
        const view = l.template.portView;
        const east = Math.max(...[...view.values()].filter((p) => p.direction === "out").map((p) => p.cells[0]![0]));
        for (const name of circuitInputs) c.expose(name, l.port(name));
        for (const o of outputs) if (!flopOut.has(o.net.id)) c.expose(o.name, l.port(o.name));
        // The clock: a chain of fan-out cells under the flip-flops, from the last flip-flop to the first (in a
        // counter the higher bits then take their edge before the lower bits change)
        const dffs = flops.map((_, i) => c.add(Dff, undefined, `ff${i}`).at([east + 6, 0, 8 * i]));
        let feed: PortRef | undefined;
        for (let i = flops.length - 1; i >= 0; i--) {
          const fan = c.add(Fanout, undefined, `clk${i}`).at([east + 3, -3, 8 * i + 2]);
          if (feed) c.wire(feed, fan.port("in"), { margin, maxNodes: budget });
          else c.expose(clockName, fan.port("in"));
          c.wire(fan.port("out"), dffs[i]!.port("clk"), { margin, maxNodes: budget });
          feed = fan.port("outN");
        }
        // The long wires back to the logic's west side first, while the space is free; then d
        const back: Array<() => void> = [];
        flops.forEach((f, i) => {
          const at: Vec3 = [east + 6, 0, 8 * i];
          const ff = dffs[i]!;
          const out = outputs.find((o) => o.net === f.output);
          const fed = view.has(`ff${i}.q`);
          if (out && fed) {
            const fan = c.add(Fanout, undefined, `ff${i}-q`).at([at[0] + 6, 0, at[2]]);
            c.wire(ff.port("out"), fan.port("in"), { margin, maxNodes: budget });
            c.expose(out.name, fan.port("out"));
            back.push(() => c.wire(fan.port("outN"), l.port(`ff${i}.q`), { margin, maxNodes: 5 * budget }));
          } else if (out) c.expose(out.name, ff.port("out"));
          else if (fed) back.push(() => c.wire(ff.port("out"), l.port(`ff${i}.q`), { margin, maxNodes: 5 * budget }));
        });
        for (const wire of back) wire();
        flops.forEach((_, i) => c.wire(l.port(`ff${i}.d`), dffs[i]!.port("d"), { margin, maxNodes: budget }));
      }),
    );
  }

  #component(opts: PlacementOptions, stopOnFailure = false): ComponentType<Record<string, never>> {
    return memoized(this.#build(opts, stopOnFailure));
  }

  #build(opts: PlacementOptions, stopOnFailure: boolean): ComponentType<Record<string, never>> {
    const net = this.withFanout();
    const placed = placeCells(net, opts);
    const margin = opts.wireMargin ?? 6;
    return component({ name: this.name, description: `Logic circuit (${net.gates.length} cells): ${this.inputs.map((s) => s.name).join(", ")} → ${this.outputs.map((o) => o.name).join(", ")}.`, status: "draft" }, (c) => {
      const inst = new Map<number, ReturnType<typeof c.add>>();
      for (const p of placed) inst.set(p.gate.id, c.add(CELLS[p.gate.kind].type, undefined, p.id).at(p.at));
      const at = new Map(placed.map((p) => [p.gate.id, p.at]));
      const portCell = (gateId: number, port: string) => add(at.get(gateId)!, inst.get(gateId)!.template.portView.get(port)!.cells[0]!);
      // Circuit inputs: the reading cell's input block is the port (several readers got a fanout cell)
      const exposedInputs = new Set<number>();
      for (const s of net.inputs) {
        const reader = net.gates.flatMap((g) => g.inputs.filter((i) => i.nets.includes(s)).map((i) => ({ g, i })))[0];
        if (!reader) throw new Error(`${this.name}: input "${s.name}" is read by nothing.`);
        if (reader.i.nets.length > 1) throw new Error(`${this.name}: input "${s.name}" is ORed with other nets right at a cell; put a buffer (or()) between.`);
        c.expose(s.name, inst.get(reader.g.id)!.port(reader.i.port));
        exposedInputs.add(s.id);
      }
      // Every net's readers get its driver's outputs in row order (north output to the northmost reader), so the
      // wires leaving one cell do not cross; a circuit output takes the east one. Every wire keeps the other
      // wires' start cells free.
      type Reader = { readonly output?: string; readonly to?: PortRef; readonly row: number };
      const readers = new Map<number, Reader[]>();
      const read = (n: Signal, r: Reader) => readers.set(n.id, [...(readers.get(n.id) ?? []), r]);
      for (const o of net.outputs) read(o.net, { output: o.name, row: -Infinity });
      for (const p of placed) {
        for (const i of p.gate.inputs) for (const n of i.nets) if (!exposedInputs.has(n.id)) read(n, { to: inst.get(p.gate.id)!.port(i.port), row: portCell(p.gate.id, i.port)[2] });
      }
      const outputs: Array<{ name: string; ref: PortRef; cell: Vec3 }> = [];
      const wires: Array<{ from: { ref: PortRef; cell: Vec3 }; to: PortRef }> = [];
      for (const [netId, list] of readers) {
        const g = net.gates.find((x) => x.output.id === netId)!;
        const ports = CELLS[g.kind].drivers;
        if (list.length > ports.length) throw new Error(`${this.name}: ${g.output.name} has more readers than outputs.`);
        // The outputs to use: the east one first, then the sides; handed out by row
        const use = ports.slice(0, list.length).map((port) => ({ port, cell: portCell(g.id, port) }));
        const byRow = [...use].sort((x, y) => x.cell[2] - y.cell[2] || (x.port === "out" ? -1 : 1));
        const east = list.find((r) => r.output);
        const rest = list.filter((r) => r !== east).sort((x, y) => x.row - y.row);
        const free = east ? byRow.filter((u) => u.port !== "out") : byRow;
        if (east) outputs.push({ name: east.output!, ref: inst.get(g.id)!.port("out"), cell: portCell(g.id, "out") });
        rest.forEach((r, k) => {
          const u = free[k]!;
          const from = { ref: inst.get(g.id)!.port(u.port), cell: u.cell };
          if (r.output) outputs.push({ name: r.output, ...from });
          else wires.push({ from, to: r.to! });
        });
      }
      // Lay the wires from the inputs on, in placement order
      const order = new Map(placed.map((p, k) => [p.gate.id, k]));
      const rank = (ref: PortRef) => order.get(placed.find((p) => p.id === ref.instance!.id)!.gate.id) ?? 0;
      wires.sort((x, y) => rank(x.to) - rank(y.to));
      const starts = [...outputs.map((o) => o.cell), ...wires.map((w) => w.from.cell)];
      for (const w of wires) c.wire(w.from.ref, w.to, { margin, maxNodes: opts.wireBudget ?? 60_000, avoid: starts.filter((s) => s !== w.from.cell), stopOnFailure });
      for (const o of outputs) c.expose(o.name, o.ref);
    });
  }
}

/** Columns by logic level; in a column, cells sorted by the mean row of their drivers. */
export function placeCells(net: Circuit, opts: PlacementOptions = {}): PlacedCell[] {
  const columnGap = opts.columnGap ?? 5;
  const rowGap = opts.rowGap ?? 2;
  const levels = net.levels();
  const maxLevel = Math.max(0, ...levels.values());
  for (const g of net.gates) if (g.last) levels.set(g.id, maxLevel);
  const box = (kind: GateKind) => {
    const t = CELLS[kind].type.instantiate();
    const cells = [...templateShape(t, 0).blocks.map((b) => b.pos), ...[...t.portView.values()].flatMap((p) => p.cells)];
    const min = [0, 1, 2].map((i) => Math.min(...cells.map((c) => c[i]!)));
    const max = [0, 1, 2].map((i) => Math.max(...cells.map((c) => c[i]!)));
    return { min, max };
  };
  const z = new Map<number, number>();
  const inputRow = new Map(net.inputs.map((s, i) => [s.id, i * 4]));
  const rowOf = (s: Signal): number => {
    const g = net.driver(s);
    return g ? (z.get(g.id) ?? 0) : (inputRow.get(s.id) ?? 0);
  };
  const out: PlacedCell[] = [];
  let x = 0;
  for (let l = 1; l <= maxLevel; l++) {
    const column = net.gates.filter((g) => levels.get(g.id) === l);
    const wanted = (g: Gate) => {
      const rows = g.inputs.flatMap((i) => i.nets.map(rowOf));
      return rows.reduce((s, r) => s + r, 0) / rows.length;
    };
    column.sort((p, q) => wanted(p) - wanted(q) || (opts.reverseTies ? q.id - p.id : p.id - q.id));
    let width = 0;
    let nextZ = -Infinity;
    for (const g of column) {
      const b = box(g.kind);
      // As near the drivers' rows as the cells above allow
      // A wired OR takes its wires from the sides of the input block: room for them above and below
      const pad = Math.max(0, ...g.inputs.map((i) => i.nets.length - 1));
      const top = Math.max(Math.round(wanted(g)), nextZ - b.min[2]! + pad);
      z.set(g.id, top);
      out.push({ gate: g, id: `${g.kind}-${g.output.name}`, level: l, at: [x - b.min[0]!, 0, top] });
      nextZ = top + b.max[2]! + 1 + rowGap + pad;
      width = Math.max(width, b.max[0]! - b.min[0]! + 1);
    }
    x += width + columnGap;
  }
  return out;
}

// ----- Gate functions: the circuit comes from the signals -----

function circuitOf(xs: readonly Signal[]): Circuit {
  const c = xs[0]?.circuit;
  if (!c) throw new Error("A gate needs at least one input.");
  for (const x of xs) if (x.circuit !== c) throw new Error(`Signals from different circuits: ${c.name} and ${x.circuit.name}.`);
  return c;
}

export function circuit(name: string): Circuit {
  return new Circuit(name);
}

/** Torch inverter */
export function not(a: Signal): Signal {
  return circuitOf([a]).gate("not", [{ port: "in", nets: [a] }]);
}

/** Wired OR into a torch: NOR of any number of nets */
export function nor(...xs: Signal[]): Signal {
  return circuitOf(xs).gate("not", [{ port: "in", nets: xs }]);
}

/** Wired OR through a repeater (one net: a buffer) */
export function or(...xs: Signal[]): Signal {
  return circuitOf(xs).gate("or", [{ port: "in", nets: xs }]);
}

/** Torch AND; more than two inputs chain */
export function and(...xs: Signal[]): Signal {
  if (xs.length < 2) throw new Error("and() needs two inputs or more.");
  return xs.slice(2).reduce((acc, x) => and(acc, x), circuitOf(xs).gate("and", [{ port: "a", nets: [xs[0]!] }, { port: "b", nets: [xs[1]!] }]));
}

/** Rising-edge D flip-flop (two repeater-lock latches) */
export function dff(d: Signal, clk: Signal): Signal {
  return circuitOf([d, clk]).gate("dff", [{ port: "d", nets: [d] }, { port: "clk", nets: [clk] }]);
}

/** Comparator XOR */
export function xor(a: Signal, b: Signal): Signal {
  return circuitOf([a, b]).gate("xor", [{ port: "a", nets: [a] }, { port: "b", nets: [b] }]);
}

export function halfAdder(a: Signal, b: Signal): [sum: Signal, carry: Signal] {
  return [xor(a, b), and(a, b)];
}

/** sum = a ⊕ b ⊕ cin, carry = a·b + cin·(a ⊕ b) */
export function fullAdder(a: Signal, b: Signal, cin: Signal): [sum: Signal, carry: Signal] {
  const p = xor(a, b);
  return [xor(p, cin), or(and(a, b), and(p, cin))];
}

/** 2^k word lines from k address bits: line w is on when the address is w (NOR of the right literals) */
export function decoder(address: readonly Signal[]): Signal[] {
  const inverted = address.map((a) => not(a));
  return Array.from({ length: 1 << address.length }, (_, w) => nor(...address.map((a, i) => ((w >> i) & 1 ? inverted[i]! : a))));
}

/**
 * A torch ROM from data: a decoder, and per data bit a wired OR of the word lines whose word has that bit set.
 * `words[w]` is the word at address w, bit 0 first; a data bit that is 0 in every word is an error (it would have
 * no driver).
 */
export function rom(address: readonly Signal[], words: readonly number[], width: number): Signal[] {
  if (words.length !== 1 << address.length) throw new Error(`rom: ${address.length} address bits need ${1 << address.length} words, got ${words.length}.`);
  const lines = decoder(address);
  return Array.from({ length: width }, (_, j) => {
    const set = lines.filter((_, w) => (words[w]! >> j) & 1);
    if (!set.length) throw new Error(`rom: data bit ${j} is 0 in every word; leave it out.`);
    return or(...set);
  });
}

/**
 * An n-bit ripple-carry adder as one gate netlist: inputs a0…, b0…, cin; outputs s0…, cout. The placement routes
 * one bit; for more bits use `rippleAdder` (adders.ts), which tiles routed full-adder slices.
 */
export function rippleAdderCircuit(n: number, name = `ripple-adder-${n}`): Circuit {
  const c = circuit(name);
  const a = Array.from({ length: n }, (_, i) => c.input(`a${i}`));
  const b = Array.from({ length: n }, (_, i) => c.input(`b${i}`));
  let carry = c.input("cin");
  for (let i = 0; i < n; i++) {
    const [s, co] = fullAdder(a[i]!, b[i]!, carry);
    c.output(`s${i}`, s);
    carry = co;
  }
  c.output("cout", carry);
  return c;
}

/**
 * The same component type, built once per parameters and build context: routing a circuit takes up to seconds, and
 * every copy is the same (the spacing search, every bit of an adder). Templates are immutable, so the copies can share one.
 */
function memoized<P extends object>(type: ComponentType<P>): ComponentType<P> {
  const cache = new Map<string, ComponentTemplate>();
  const m = ((params?: Partial<P>) => ({ type: m, params: params ?? {} })) as ComponentType<P>;
  Object.defineProperties(m, {
    componentName: { value: type.componentName, enumerable: true },
    description: { value: type.description, enumerable: true },
    status: { value: type.status, enumerable: true },
    defaults: { value: type.defaults, enumerable: true },
    instantiate: {
      value(params?: Partial<P>, ctx?: BuildContext): ComponentTemplate {
        // The context (environment, material choices) is plain data: equal contexts build equal templates
        const context = ctx ?? DEFAULT_CONTEXT;
        const key = JSON.stringify([params ?? {}, context]);
        const hit = cache.get(key);
        if (hit) return hit;
        const t = type.instantiate(params, context);
        cache.set(key, t);
        return t;
      },
    },
  });
  return m;
}
