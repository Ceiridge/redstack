// Regenerates the game-mechanics tables of @redstack/mechanics from the running game (docs/MECHANICS.md).
//
// Usage: pnpm mechanics:dump [--version <v>] [--keep-json]
//
// 1. Compiles mods/mechanics-dump with javac against the test server's own game jar and libraries (no Gradle,
//    no downloads: the game is unobfuscated since 26.1, so a Fabric mod needs no remapping).
// 2. Starts a separate Fabric server in out/mechanics-dump/run (void world, own port, RCON off, only this mod).
//    The mod writes out/mechanics-dump/mechanics-<v>.json and stops the server. The test server is only read.
// 3. Writes packages/mechanics/src/data/v<v>.ts and data/index.ts.
//
// Needs: the test server (REDSTACK_SERVER_DIR, default ../redstack-server; `pnpm server setup`), a JDK 25 in
// JAVA_HOME (javac and jar), and `tsc -b packages/mechanics` (the script does it through pnpm mechanics:dump).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const serverDir = join(resolve(process.env.REDSTACK_SERVER_DIR ?? join(root, "..", "redstack-server")), "server");
const versionsDir = join(serverDir, "versions");
if (!existsSync(versionsDir)) throw new Error(`No test server at ${serverDir}. Set it up (pnpm server setup ../redstack-server) or set REDSTACK_SERVER_DIR.`);
const available = readdirSync(versionsDir).filter((v) => existsSync(join(versionsDir, v, `server-${v}.jar`)));
available.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
const version = flag("--version") ?? available[available.length - 1];
if (!version || !available.includes(version)) throw new Error(`No game jar for ${version ?? "any version"} in ${versionsDir} (have: ${available.join(", ") || "none"}).`);
const gameJar = join(versionsDir, version, `server-${version}.jar`);

const javaHome = process.env.JAVA_HOME;
const exe = (name) => join(javaHome ?? "", "bin", process.platform === "win32" ? `${name}.exe` : name);
if (!javaHome || !existsSync(exe("javac"))) throw new Error(`Set JAVA_HOME to a JDK 25 (javac is needed; JAVA_HOME=${javaHome ?? "unset"}).`);

/** Every jar under dir: the game's libraries plus Fabric Loader, Mixin and ASM, as the launcher put them there. */
function jars(dir) {
  return readdirSync(dir, { recursive: true })
    .map((p) => join(dir, String(p)))
    .filter((p) => p.endsWith(".jar") && statSync(p).isFile())
    .sort();
}
const libraries = jars(join(serverDir, "libraries"));
if (!libraries.some((p) => /fabric-loader-[\d.]+\.jar$/.test(p))) throw new Error(`No Fabric Loader in ${serverDir}/libraries: start the test server once so the Fabric launcher fetches it.`);

const work = join(root, "out", "mechanics-dump");
const classes = join(work, "classes");
const run = join(work, "run");
const modSrc = join(root, "mods", "mechanics-dump", "src", "main");
const jsonOut = join(work, `mechanics-${version}.json`);
rmSync(classes, { recursive: true, force: true });
rmSync(run, { recursive: true, force: true });
rmSync(jsonOut, { force: true });
rmSync(`${jsonOut}.error`, { force: true });
mkdirSync(classes, { recursive: true });
mkdirSync(join(run, "mods"), { recursive: true });

function exec(cmd, cmdArgs, options = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", ...options });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} failed (exit ${r.status}):\n${(r.stdout ?? "") + (r.stderr ?? "")}`.slice(-6000));
  return r;
}
const sep = process.platform === "win32" ? ";" : ":";
const quote = (s) => `"${s.replace(/\\/g, "/")}"`;

// 1. Compile and package the mod
const sources = readdirSync(join(modSrc, "java"), { recursive: true })
  .map((p) => join(modSrc, "java", String(p)))
  .filter((p) => p.endsWith(".java"));
const javacArgs = join(work, "javac.args");
writeFileSync(javacArgs, ["--release", "25", "-proc:none", "-encoding", "UTF-8", "-d", quote(classes), "-cp", quote([gameJar, ...libraries].join(sep)), ...sources.map(quote)].join("\n"));
console.log(`Compiling mods/mechanics-dump against Minecraft ${version} ...`);
exec(exe("javac"), [`@${javacArgs}`]);
const modJar = join(run, "mods", "redstack-mechanics-dump.jar");
exec(exe("jar"), ["--create", "--file", modJar, "-C", classes, ".", "-C", join(modSrc, "resources"), "."]);

// 2. A throwaway server next to the test server: its own folder, port and void world
const port = await new Promise((ok, fail) => {
  const s = createServer();
  s.once("error", fail);
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
writeFileSync(join(run, "eula.txt"), "eula=true\n");
writeFileSync(
  join(run, "server.properties"),
  [
    "server-ip=127.0.0.1",
    `server-port=${port}`,
    "enable-rcon=false",
    "enable-query=false",
    "enable-status=false",
    "management-server-enabled=false",
    "online-mode=false",
    "allow-nether=true",
    "level-type=minecraft\\:flat",
    'generator-settings={"layers"\\:[{"block"\\:"minecraft\\:air","height"\\:1}],"biome"\\:"minecraft\\:the_void"}',
    "generate-structures=false",
    "spawn-protection=0",
    "",
  ].join("\n"),
);
const javaArgs = join(work, "java.args");
writeFileSync(
  javaArgs,
  [
    "-Xmx2G",
    `-Dredstack.mechanics.out=${quote(jsonOut)}`,
    `-Dfabric.gameJarPath=${quote(gameJar)}`,
    "-cp",
    quote(libraries.join(sep)),
    "net.fabricmc.loader.impl.launch.knot.KnotServer",
    "nogui",
  ].join("\n"),
);
console.log(`Starting a Fabric ${version} server in ${run} (port ${port}) ...`);
const server = spawnSync(exe("java"), [`@${javaArgs}`], { cwd: run, encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
writeFileSync(join(work, "server.log"), (server.stdout ?? "") + (server.stderr ?? ""));
if (!existsSync(jsonOut)) {
  const why = existsSync(`${jsonOut}.error`) ? readFileSync(`${jsonOut}.error`, "utf8") : ((server.stdout ?? "") + (server.stderr ?? "")).slice(-4000);
  throw new Error(`The dump did not write ${jsonOut} (server exit ${server.status}${server.error ? `, ${server.error.message}` : ""}). Log: ${join(work, "server.log")}\n${why}`);
}

// 3. The data module
const dump = JSON.parse(readFileSync(jsonOut, "utf8"));
if (dump.version !== version) throw new Error(`The server reports version ${dump.version}, expected ${version}.`);
const generate = await import(pathToFileURL(join(root, "packages", "mechanics", "dist", "generate.js")).href);
const dataDir = join(root, "packages", "mechanics", "src", "data");
mkdirSync(dataDir, { recursive: true });
const file = join(dataDir, generate.moduleFileName(version));
writeFileSync(file, generate.generateModule(dump));
writeFileSync(join(dataDir, "index.ts"), generate.generateIndex(readdirSync(dataDir).filter((f) => /^v.+\.ts$/.test(f))));
if (!args.includes("--keep-json")) rmSync(jsonOut);
const states = dump.blocks.reduce((n, b) => n + b.states.length, 0);
console.log(`Wrote ${file}: ${dump.blocks.length} blocks (${states} states), ${dump.items.length} items, ${dump.fuels.length} fuels, ${Object.keys(dump.compostChances).length} compostable items, ${dump.gameEvents.length} game events, ${dump.timing.length} timing entries.`);
