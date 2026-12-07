#!/usr/bin/env node
// Downloads the assets listed in assets-manifest.json into the redstack cache
// (default ~/.cache/redstack, override with REDSTACK_CACHE) and verifies their
// checksums: the Minecraft client jar (3D meshes) and the three.js files the
// viewer embeds (3D view without network access).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const m = JSON.parse(readFileSync(join(here, "..", "assets-manifest.json"), "utf8"));
const cache = process.env.REDSTACK_CACHE ?? join(homedir(), ".cache", "redstack");
const hash = (alg, buf) => createHash(alg).update(buf).digest("hex");

/** Downloads `url` to `out` unless a verified copy is cached; `check` tests the bytes. */
async function fetchVerified(url, out, check) {
  if (existsSync(out) && check(readFileSync(out))) {
    console.log(`ok (cached) ${out}`);
    return;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (HTTP ${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!check(buf)) {
    console.error(`checksum mismatch – nothing saved: ${url}`);
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, buf);
  console.log(`ok ${out}`);
}

await fetchVerified(m.url, join(cache, `client-${m.minecraft}.jar`), (b) => hash("sha1", b) === m.sha1 && hash("sha256", b) === m.sha256);
for (const [file, sha256] of Object.entries(m.three.files)) {
  await fetchVerified(m.three.base + file, join(cache, `three-${m.three.version}`, file), (b) => hash("sha256", b) === sha256);
}
