import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
export const serverDir = resolve(process.env.REDSTACK_SERVER_DIR ?? join(root, "../redstack-server"));
export const manifest = JSON.parse(readFileSync(new URL("manifest.json", import.meta.url), "utf8"));
const cache = join(homedir(), ".cache", "redstack");
const client = JSON.parse(readFileSync(join(root, "packages/nucleation/assets-manifest.json"), "utf8"));
const sum = (bytes, algorithm) => createHash(algorithm).update(bytes).digest("hex");

// Only fetch files pinned here or in the pinned Mojang version and asset manifests.
export async function acquire(file, path = join(serverDir, "dl", file.name), reuse) {
  const algorithm = file.sha256 ? "sha256" : "sha1";
  if (!file[algorithm]) throw new Error(`Missing checksum for ${file.url}`);
  const matches = data => sum(data, algorithm) === file[algorithm];
  if (existsSync(path) && matches(readFileSync(path))) return path;
  mkdirSync(dirname(path), { recursive: true });
  if (reuse && existsSync(reuse) && matches(readFileSync(reuse))) {
    copyFileSync(reuse, path);
    return path;
  }
  const response = await fetch(file.url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${file.url}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (!matches(data)) throw new Error(`Checksum mismatch for ${file.url}.`);
  writeFileSync(path, data);
  return path;
}

export function loaderJars() {
  return Object.entries(manifest.loader).map(([name, hash]) => {
    const file = join(serverDir, "server/libraries", name);
    if (!existsSync(file) || sum(readFileSync(file), "sha256") !== hash) {
      throw new Error(`Missing or changed ${file}. Start the pinned Fabric test server once before recording.`);
    }
    return file;
  });
}

export async function clientRuntime() {
  const os = { win32: "windows", linux: "linux", darwin: "osx" }[process.platform];
  if (!os || process.arch !== "x64") throw new Error("The video client needs an x64 desktop with OpenGL.");
  const version = JSON.parse(readFileSync(await acquire(manifest.metadata), "utf8"));
  if (version.id !== manifest.minecraft || version.downloads.client.sha1 !== client.sha1) {
    throw new Error("Match the video and viewer manifests to the same Minecraft release.");
  }
  const assets = join(cache, "video/assets");
  const index = version.assetIndex;
  const objects = JSON.parse(readFileSync(await acquire(index, join(assets, "indexes", `${index.id}.json`)), "utf8")).objects;
  const source = process.env.REDSTACK_ASSETS_DIR;
  const files = [...new Set(Object.values(objects).map(o => o.hash))];
  console.log(`Checking ${files.length} game assets for ${version.id}...`);
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (files.length) {
      const hash = files.pop();
      const key = `${hash.slice(0, 2)}/${hash}`;
      await acquire({ sha1: hash, url: `https://resources.download.minecraft.net/${key}` },
        join(assets, "objects", key), source && join(source, "objects", key));
    }
  }));
  const jars = [];
  for (const lib of version.libraries) {
    if (lib.rules && !lib.rules.some(rule => rule.action === "allow" && rule.os.name === os)) continue;
    const artifact = lib.downloads.artifact;
    jars.push(await acquire(artifact, join(cache, "video/libraries", artifact.path)));
  }
  const game = await acquire(client, join(cache, `client-${version.id}.jar`));
  const mods = await Promise.all([manifest.api, manifest.editor].map(f => acquire(f)));
  return { assets, index: index.id, jars: [...loaderJars(), ...jars, game], mods };
}
