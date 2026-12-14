import type { MeshBytes, SchematicBytes } from "nucleation";

// The generated signatures say number[], but the WASM bridge accepts typed arrays
// and only copies writes back to a typed array. Keep that mismatch at the boundary.
export function wasmBytes(bytes: Uint8Array): number[] {
  return bytes as unknown as number[];
}

export function readBytes(source: MeshBytes | SchematicBytes): Uint8Array {
  try {
    const bytes = new Uint8Array(source.len());
    if (source.copyInto(0, wasmBytes(bytes)) !== bytes.length) throw new Error("Nucleation returned an incomplete binary export.");
    return bytes;
  } finally {
    if ("clear" in source) source.clear();
  }
}
