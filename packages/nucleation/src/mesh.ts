import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ResolvedAssembly } from "@redstack/core";
import { MeshConfig, MeshResult, ResourcePack } from "nucleation";
import { toNucleationSchematic } from "./schematic.js";
import { readBytes, wasmBytes } from "./bytes.js";

/**
 * 3D meshes need block models and textures: a resource pack. The vanilla
 * client jar is one; `pnpm assets` downloads it (checksum-verified) into the
 * cache directory. It is never committed (Mojang's assets).
 */
export function defaultResourcePackPath(minecraft = "26.3"): string {
  return join(process.env["REDSTACK_CACHE"] ?? join(homedir(), ".cache", "redstack"), `client-${minecraft}.jar`);
}

const packs = new Map<string, ResourcePack>();

/** Loads (and caches) a resource pack; parsing the vanilla jar takes a few seconds. */
export function loadResourcePack(path = defaultResourcePackPath()): ResourcePack {
  const cached = packs.get(path);
  if (cached) return cached;
  if (!existsSync(path)) throw new Error(`Resource pack not found: ${path}. Run "pnpm assets" first.`);
  const pack = ResourcePack.fromBytes(wasmBytes(readFileSync(path)));
  packs.set(path, pack);
  return pack;
}

export interface MeshOptions {
  readonly resourcePack?: string;
  /** Use the bundled approximations even when a Minecraft client is available. */
  readonly procedural?: boolean;
  /** Biome used for tinting grass, leaves and water */
  readonly biome?: string;
}

/** A textured 3D model of the assembly's blocks as binary glTF (GLB). */
export function meshGlb(assembly: ResolvedAssembly, options: MeshOptions = {}): Uint8Array {
  const pack = options.procedural ? ResourcePack.builtinProcedural() : loadResourcePack(options.resourcePack);
  // The viewer draws the frames with their icons and clips them by layer. Including
  // the entities here adds a second set of empty boards that survive the cut.
  const s = toNucleationSchematic({ ...assembly, frames: [] });
  try {
    const config = MeshConfig.create();
    if (options.biome) config.setBiome(options.biome);
    const mesh = MeshResult.create(s, pack, config);
    return readBytes(mesh.toGlbBytes());
  } finally {
    s.clearContents();
  }
}

/** three.js sources the viewer embeds, by the specifier the viewer imports them as. */
export type ThreeSources = Readonly<Record<"three" | "BufferGeometryUtils" | "GLTFLoader" | "OrbitControls" | "CSS2DRenderer", string>>;

/**
 * The three.js files `pnpm assets` downloaded (checksums verified there), or undefined when they are
 * missing; the viewer then loads three.js from jsDelivr.
 */
export function loadThreeSources(): ThreeSources | undefined {
  const manifest = JSON.parse(readFileSync(new URL("../assets-manifest.json", import.meta.url), "utf8")) as {
    three: { version: string; files: Record<string, string> };
  };
  const dir = join(process.env["REDSTACK_CACHE"] ?? join(homedir(), ".cache", "redstack"), `three-${manifest.three.version}`);
  const files = Object.keys(manifest.three.files).map((f) => join(dir, f));
  if (!files.every((f) => existsSync(f))) return undefined;
  const [three, BufferGeometryUtils, GLTFLoader, OrbitControls, CSS2DRenderer] = files.map((f) => readFileSync(f, "utf8")) as [string, string, string, string, string];
  return { three, BufferGeometryUtils, GLTFLoader, OrbitControls, CSS2DRenderer };
}
