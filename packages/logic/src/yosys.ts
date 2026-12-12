/**
 * Yosys netlists onto the gate API: a module from `write_json`, mapped to Yosys's internal single-bit cells, becomes a
 * `Circuit` (netlist.ts), which places and wires itself like any other.
 *
 *   yosys -p "read_verilog counter.v; synth -top counter; abc -g AND,NAND,OR,NOR,XOR,XNOR,MUX; opt_clean; write_json counter.json"
 *
 * Cell mapping (one cell or a few per Yosys cell, nothing simplified):
 *   $_NOT_ → not   $_AND_ → and   $_OR_ → or   $_XOR_ → xor   $_NOR_ → nor (one torch)   $_BUF_ → or (a buffer)
 *   $_NAND_ → not(and)   $_XNOR_ → not(xor)   $_MUX_ (Y = S ? B : A) → or(and(A, not S), and(B, S))
 *   $_DFF_P_ → dff (two repeater-lock latches, rising edge)
 * Port bits become inputs and outputs named after the port, with the bit index for ports wider than one bit (q[2] →
 * "q2"). Constant bits ("0", "1", "x") and other cell types fail with a message that says what to do.
 */

import { type Circuit, type Signal, and, circuit, dff, nor, not, or, xor } from "./netlist.js";

type Bit = number | string;

export interface YosysCell {
  readonly type: string;
  readonly port_directions?: Readonly<Record<string, string>>;
  readonly connections: Readonly<Record<string, readonly Bit[]>>;
}

export interface YosysModule {
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly ports: Readonly<Record<string, { readonly direction: string; readonly bits: readonly Bit[] }>>;
  readonly cells: Readonly<Record<string, YosysCell>>;
}

export interface YosysJson {
  readonly creator?: string;
  readonly modules: Readonly<Record<string, YosysModule>>;
}

/** The Yosys cell types `importYosys` maps */
export const YOSYS_CELLS: readonly string[] = ["$_NOT_", "$_BUF_", "$_AND_", "$_OR_", "$_XOR_", "$_NAND_", "$_NOR_", "$_XNOR_", "$_MUX_", "$_DFF_P_"];

/** Output and input pin names of each cell type */
const PINS: Readonly<Record<string, { readonly ins: readonly string[]; readonly out: string }>> = {
  $_NOT_: { ins: ["A"], out: "Y" },
  $_BUF_: { ins: ["A"], out: "Y" },
  $_AND_: { ins: ["A", "B"], out: "Y" },
  $_OR_: { ins: ["A", "B"], out: "Y" },
  $_XOR_: { ins: ["A", "B"], out: "Y" },
  $_NAND_: { ins: ["A", "B"], out: "Y" },
  $_NOR_: { ins: ["A", "B"], out: "Y" },
  $_XNOR_: { ins: ["A", "B"], out: "Y" },
  $_MUX_: { ins: ["A", "B", "S"], out: "Y" },
  $_DFF_P_: { ins: ["D", "C"], out: "Q" },
};

function pickModule(json: YosysJson, top: string | undefined): [string, YosysModule] {
  const modules = Object.entries(json.modules ?? {});
  if (!modules.length) throw new Error("importYosys: the JSON has no modules (expected Yosys write_json output).");
  if (top) {
    const m = json.modules[top];
    if (!m) throw new Error(`importYosys: no module "${top}" (modules: ${modules.map(([n]) => n).join(", ")}).`);
    return [top, m];
  }
  const marked = modules.filter(([, m]) => Number(m.attributes?.["top"] ?? 0) === 1 || m.attributes?.["top"] === "00000000000000000000000000000001");
  if (marked.length === 1) return marked[0]!;
  if (modules.length === 1) return modules[0]!;
  throw new Error(`importYosys: ${modules.length} modules; name the top one (modules: ${modules.map(([n]) => n).join(", ")}).`);
}

const bitName = (port: string, width: number, i: number) => (width === 1 ? port : `${port}${i}`);

/** A Yosys `write_json` netlist (one module, mapped to single-bit internal cells) as a gate circuit */
export function importYosys(json: YosysJson, opts: { readonly top?: string; readonly name?: string } = {}): Circuit {
  const [moduleName, mod] = pickModule(json, opts.top);
  const c = circuit(opts.name ?? moduleName);
  const nets = new Map<number, Signal>();
  const where = (cell: string) => `importYosys: cell ${cell}`;

  // Inputs, bit by bit
  for (const [port, p] of Object.entries(mod.ports)) {
    if (p.direction === "inout") throw new Error(`importYosys: port ${port} is inout; only inputs and outputs map to redstone.`);
    if (p.direction !== "input") continue;
    p.bits.forEach((b, i) => {
      if (typeof b !== "number") throw new Error(`importYosys: input ${port}[${i}] is the constant "${b}".`);
      nets.set(b, c.input(bitName(port, p.bits.length, i)));
    });
  }

  // Which cell drives each net
  const drivers = new Map<number, string>();
  for (const [name, cell] of Object.entries(mod.cells)) {
    const pins = PINS[cell.type];
    if (!pins) throw new Error(`${where(name)}: type ${cell.type} is not supported. Map the design to ${YOSYS_CELLS.join(", ")} (synth; abc -g AND,NAND,OR,NOR,XOR,XNOR,MUX; and a positive-edge clock).`);
    for (const pin of [...pins.ins, pins.out]) {
      if (cell.connections[pin]?.length !== 1) throw new Error(`${where(name)}: pin ${pin} must connect one bit.`);
    }
    const y = cell.connections[pins.out]![0]!;
    if (typeof y !== "number") throw new Error(`${where(name)}: its output is the constant "${y}".`);
    if (drivers.has(y) || nets.has(y)) throw new Error(`${where(name)}: net ${y} has two drivers.`);
    drivers.set(y, name);
  }

  // Flip-flops first: their outputs are sources, their inputs are connected at the end
  const flops: Array<{ name: string; connect: (d: Signal, clk: Signal) => void; cell: YosysCell }> = [];
  for (const [name, cell] of Object.entries(mod.cells)) {
    if (cell.type !== "$_DFF_P_") continue;
    const ff = c.flipFlop(name);
    nets.set(cell.connections["Q"]![0] as number, ff.q);
    flops.push({ name, connect: ff.connect, cell });
  }

  const busy = new Set<number>();
  const net = (b: Bit, user: string): Signal => {
    if (typeof b !== "number") throw new Error(`${user} reads the constant "${b}"; remove constants before export (opt; opt_clean) or tie the input with a lever.`);
    const known = nets.get(b);
    if (known) return known;
    const name = drivers.get(b);
    if (name === undefined) throw new Error(`${user} reads net ${b}, which nothing drives.`);
    if (busy.has(b)) throw new Error(`importYosys: a loop without a flip-flop through cell ${name}.`);
    busy.add(b);
    const cell = mod.cells[name]!;
    const pin = (p: string) => net(cell.connections[p]![0]!, where(name));
    let s: Signal;
    switch (cell.type) {
      case "$_NOT_": s = not(pin("A")); break;
      case "$_BUF_": s = or(pin("A")); break;
      case "$_AND_": s = and(pin("A"), pin("B")); break;
      case "$_OR_": s = or(pin("A"), pin("B")); break;
      case "$_XOR_": s = xor(pin("A"), pin("B")); break;
      case "$_NAND_": s = not(and(pin("A"), pin("B"))); break;
      case "$_NOR_": s = nor(pin("A"), pin("B")); break;
      case "$_XNOR_": s = not(xor(pin("A"), pin("B"))); break;
      case "$_MUX_": {
        const sel = pin("S");
        s = or(and(pin("A"), not(sel)), and(pin("B"), sel));
        break;
      }
      default: throw new Error(`${where(name)}: type ${cell.type} is not supported.`);
    }
    busy.delete(b);
    nets.set(b, s);
    return s;
  };

  // Outputs, bit by bit; an output that is an input itself gets a buffer
  for (const [port, p] of Object.entries(mod.ports)) {
    if (p.direction !== "output") continue;
    p.bits.forEach((b, i) => {
      const name = bitName(port, p.bits.length, i);
      const s = net(b, `importYosys: output ${name}`);
      c.output(name, c.inputs.includes(s) ? or(s) : s);
    });
  }
  for (const f of flops) f.connect(net(f.cell.connections["D"]![0]!, where(f.name)), net(f.cell.connections["C"]![0]!, where(f.name)));
  // Cells nothing reads are dropped, as Yosys would (opt_clean)
  return c;
}

/** Bit values by signal name */
export type Levels = Readonly<Record<string, boolean>>;

/**
 * Evaluates a circuit in TypeScript: the outputs for these inputs and flip-flop states (by the flip-flop's output
 * name), and the flip-flop states after a rising clock edge. For tests of imported netlists.
 */
export function evaluateCircuit(c: Circuit, inputs: Levels, state: Levels = {}): { outputs: Levels; next: Levels } {
  const value = new Map<number, boolean>();
  for (const s of c.inputs) {
    if (!(s.name in inputs)) throw new Error(`evaluateCircuit: no value for input ${s.name}.`);
    value.set(s.id, inputs[s.name]!);
  }
  for (const g of c.gates) if (g.kind === "dff") value.set(g.output.id, state[g.output.name] ?? false);
  const of = (s: Signal): boolean => {
    const known = value.get(s.id);
    if (known !== undefined) return known;
    const g = c.driver(s);
    if (!g) throw new Error(`evaluateCircuit: net ${s.name} has no driver.`);
    const port = (p: string) => g.inputs.find((i) => i.port === p)!.nets.some(of);
    let v: boolean;
    switch (g.kind) {
      case "not": v = !port("in"); break;
      case "or": case "fanout": v = port("in"); break;
      case "and": v = port("a") && port("b"); break;
      case "xor": v = port("a") !== port("b"); break;
      default: throw new Error(`evaluateCircuit: ${g.kind} has no value here.`);
    }
    value.set(s.id, v);
    return v;
  };
  const outputs = Object.fromEntries(c.outputs.map((o) => [o.name, of(o.net)]));
  const next = Object.fromEntries(c.gates.filter((g) => g.kind === "dff").map((g) => [g.output.name, g.inputs.find((i) => i.port === "d")!.nets.some(of)]));
  return { outputs, next };
}
