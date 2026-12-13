/**
 * Adders from slices: a full adder is one routed gate netlist (netlist.ts), and an n-bit ripple-carry adder tiles
 * n of them along z, the carry wired from each slice to the next. Routing each slice once and only the carries
 * between them keeps the wire router's problems small.
 */

import { type ComponentType, component, templateShape } from "@redstack/core";
import { circuit, fullAdder } from "./netlist.js";

let slice: ComponentType<Record<string, never>> | undefined;

/** One full adder: inputs a, b, cin (west side), outputs sum, cout (east side). Routed once, shared by every bit. */
export function fullAdderSlice(): ComponentType<Record<string, never>> {
  if (slice) return slice;
  const c = circuit("FullAdder");
  // The carry input first: its cell is the slice's top row, where the carry from the slice before arrives
  // without crossing the a and b inputs
  const cin = c.input("cin");
  const [sum, cout] = fullAdder(c.input("a"), c.input("b"), cin);
  c.output("sum", sum);
  c.output("cout", cout);
  slice = c.component();
  return slice;
}


/** Extent of the slice: columns (x) and rows (z) it covers, ports included */
function sliceExtent(): { readonly width: number; readonly depth: number; readonly minX: number; readonly minZ: number } {
  const t = fullAdderSlice().instantiate();
  const cells = [...templateShape(t, 0).blocks.map((b) => b.pos), ...[...t.portView.values()].flatMap((p) => p.cells)];
  const xs = cells.map((c) => c[0]);
  const zs = cells.map((c) => c[2]);
  return { width: Math.max(...xs) - Math.min(...xs) + 1, depth: Math.max(...zs) - Math.min(...zs) + 1, minX: Math.min(...xs), minZ: Math.min(...zs) };
}

/**
 * An n-bit ripple-carry adder: full-adder slices on a staircase, bit i one slice width east and one slice depth
 * (plus a gap) south of bit i − 1, so each carry wire is short: from the east side of one slice to the west side
 * of the next. The a and b inputs of every bit enter from the west in its own rows, the sums leave east.
 * Ports a0…, b0…, cin; s0…, cout. The carry passes every slice, so the top sum bit settles last (`redstack check`).
 */
export function rippleAdder(n: number, name = `RippleAdder${n}`): ComponentType<Record<string, never>> {
  if (!Number.isInteger(n) || n < 1) throw new Error("rippleAdder: n must be a whole number ≥ 1.");
  const FullAdder = fullAdderSlice();
  const { width, depth } = sliceExtent();
  const [dx, dz] = [width + 1, depth + 2];
  return component({ name, description: `${n}-bit ripple-carry adder: full-adder slices on a staircase, ${dx} columns and ${dz} rows apart.`, status: "game-tested" }, (c) => {
    const bits = Array.from({ length: n }, (_, i) => c.add(FullAdder, undefined, `bit${i}`).at([i * dx, 0, i * dz]));
    bits.forEach((b, i) => {
      c.expose(`a${i}`, b.port("a"));
      c.expose(`b${i}`, b.port("b"));
      c.expose(`s${i}`, b.port("sum"));
      if (i > 0) c.wire(bits[i - 1]!.port("cout"), b.port("cin"), { margin: 4 });
    });
    c.expose("cin", bits[0]!.port("cin"));
    c.expose("cout", bits[n - 1]!.port("cout"));
  });
}
