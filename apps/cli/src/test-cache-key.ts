import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import { Block } from "@redstack/core";
import type { Scenario, TestBackend } from "@redstack/testing";

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Workspace versions stay at 0.0.0 during development. Identify the code that actually runs. */
function packageCode(name: string) {
  const entry = fileURLToPath(import.meta.resolve(`@redstack/${name}`));
  const dir = dirname(entry);
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(f => f.endsWith(".js") && !f.endsWith(".test.js")).sort();
  if (!files.some(f => join(dir, f) === entry)) throw new Error(`Cannot fingerprint ${name}. Rebuild the CLI.`);
  return [name, files.map(f => [f, sha256(readFileSync(join(dir, f)))])];
}

/** Only public settings go into the fingerprint. The server behind RCON is not observable here. */
export type BackendConfig = { binary: string } | { host: string; port: number; serverDir?: string; noFakePlayer?: boolean };

export function backendFingerprint(backend: TestBackend, config: BackendConfig, cacheEnv?: string, parallel = 1): string {
  const native = "binary" in config;
  if (!native && (!config.host || !Number.isInteger(config.port))) throw new Error("Check the RCON host and port for --reuse.");
  if (!native && !cacheEnv?.trim()) throw new Error(`--reuse on ${backend.id} requires --cache-env <server-build-and-configuration-id>.`);
  if (native && !isAbsolute(config.binary)) throw new Error("Set REDSTACK_MCTICK to an absolute path for --reuse.");
  return sha256(JSON.stringify({
    version: 1, node: process.version, os: process.platform, arch: process.arch,
    backend: backend.id, capabilities: [...backend.capabilities], config, cacheEnv, parallel,
    binary: native ? sha256(readFileSync(config.binary)) : undefined,
    packages: ["core", "flow", "testing", native ? "backend-mctick" : "backend-fabric"].map(packageCode),
    runner: ["test-command", "test-cache", "test-cache-key"].map(f => sha256(readFileSync(new URL(`./${f}.js`, import.meta.url)))),
  }));
}

const recovery = (type: string) => type === "server-restart" || type === "chunk-reload";

// Workspace links can load Block more than once. Backends read its own data fields,
// never its builder methods. Reject inherited fields and accessors on other prototypes.
const blockFields = Object.keys(new Block("stone"));
function isBlockData(value: object, proto: object): boolean {
  return proto === Block.prototype || (Object.getPrototypeOf(proto) === Object.prototype
    && Object.getOwnPropertyDescriptor(proto, "constructor")?.value?.name === "Block"
    && blockFields.every(k => Object.hasOwn(value, k))
    && Reflect.ownKeys(proto).every(k => typeof Object.getOwnPropertyDescriptor(proto, k)?.value === "function"));
}

/** Fingerprint all resolved inputs, including placement order. A remote block can affect the
 * measurement through water, neighbours or power without a port connection to the output. */
export function scenarioKey(s: Scenario): string | undefined {
  const actions = [...s.actions, ...(s.service?.pause ?? []), ...(s.service?.resume ?? [])];
  if (!s.expectations.length || s.requires.some(recovery) || actions.some(a => recovery(a.type))
    || (s.placement !== "strict" && s.placement !== "with-updates")) return undefined;

  const templates = new Set<object>([...s.assembly.instances.values()].map(i => i.template));
  // JSON alone loses Maps, undefined and functions. Tag each composite type separately and
  // preserve iteration order, even for Maps with exactly the same set of entries.
  function encode(value: unknown): unknown {
    if (value === undefined) return ["undefined"];
    if (value === null || typeof value === "boolean" || typeof value === "string") return value;
    if (typeof value === "number" && Number.isFinite(value)) return Object.is(value, -0) ? ["-0"] : value;
    if (value === Infinity) return ["infinity"]; // unbounded rate declarations
    if (typeof value !== "object" || types.isProxy(value)) throw new Error("Unsupported scenario value.");
    const proto = Object.getPrototypeOf(value);
    const keys = Reflect.ownKeys(value);
    if (proto === Map.prototype && value instanceof Map && !keys.length) {
      return ["map", [...value].map(([k, v]) => [encode(k), encode(v)])];
    }
    const array = proto === Array.prototype && Array.isArray(value);
    const block = !array && proto !== null && proto !== Object.prototype;
    if (block && !isBlockData(value, proto)) {
      throw new Error("Unsupported scenario object.");
    }
    const entries = [];
    for (const k of keys) {
      if (array && k === "length") continue;
      const property = Object.getOwnPropertyDescriptor(value, k)!;
      if (typeof k !== "string" || !property.enumerable || !("value" in property)) throw new Error("Unsupported scenario property.");
      if (value === s.assembly.env && k === "notes") continue;
      if (templates.has(value) && (k === "notes" || k === "locatedNotes")) continue;
      entries.push([k, encode(property.value)]);
    }
    return [array ? `array:${value.length}` : proto === null ? "dictionary" : block ? "block" : "object", entries];
  }
  try {
    return sha256(JSON.stringify(encode(s)));
  } catch {
    // Unknown data, closures and cycles cannot safely establish equivalence.
    return undefined;
  }
}
