import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { FabricCarpetBackend } from "../../packages/backend-fabric/dist/index.js";
import { acquire, loaderJars, manifest, root, serverDir } from "./runtime.mjs";

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function install(dir, difficulty) {
  const original = join(serverDir, "server");
  if (!/^eula=true\s*$/m.test(readFileSync(join(original, "eula.txt"), "utf8"))) {
    throw new Error("Set up your local Redstack test server first.");
  }
  const server = JSON.parse(readFileSync(join(root, "packages/backend-fabric/server-manifest.json"), "utf8"));
  for (const f of server.files.filter(f => f.name.endsWith(".jar"))) {
    await acquire(f, join(dir, f.name), join(original, f.name));
  }
  for (const file of loaderJars()) {
    const to = join(dir, relative(original, file));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(file, to);
  }
  for (const f of [manifest.api, manifest.kotlin, manifest.recorder]) {
    copyFileSync(await acquire(f), join(dir, "mods", f.name));
  }
  copyFileSync(join(original, "eula.txt"), join(dir, "eula.txt"));
  const password = randomBytes(24).toString("hex");
  const port = await freePort();
  const template = readFileSync(join(original, "server.properties"), "utf8");
  const terrain = template.split(/\r?\n/).filter(line => /^(level-type|generator-settings)=/.test(line));
  writeFileSync(join(dir, "server.properties"), [
    "server-ip=127.0.0.1", "server-port=0", "online-mode=false", "enable-rcon=true",
    `rcon.port=${port}`, `rcon.password=${password}`, "broadcast-rcon-to-ops=false",
    ...terrain, "generate-structures=false", "gamemode=creative", `difficulty=${difficulty}`,
    "spawn-protection=0", "view-distance=4", "simulation-distance=4", "pause-when-empty-seconds=-1", "",
  ].join("\n"), { mode: 0o600 });
  return { port, password };
}

// Use a disposable world. Never place blocks or change mods on the user's own server.
export async function withRecording(scenario, output, origin, render, { direct, difficulty = "peaceful" } = {}) {
  const dir = mkdtempSync(join(serverDir, "take-"));
  const log = join(output, "server.log");
  try {
    const options = await install(dir, difficulty);
    const fd = openSync(log, "w");
    const child = spawn(join(serverDir, "jre/bin/java"), ["-Xmx3G", "-jar", "fabric-server-launch.jar", "nogui"],
      { cwd: dir, windowsHide: true, stdio: ["pipe", fd, fd] });
    closeSync(fd);
    const closed = new Promise(resolve => child.once("close", resolve));
    let failed;
    let report;
    child.once("error", err => { failed = err; });
    try {
      const deadline = Date.now() + 120_000;
      while (!readFileSync(log, "utf8").includes("RCON running on")) {
        if (failed) throw failed;
        if (child.exitCode !== null || Date.now() > deadline) throw new Error(`Video server failed to start. See ${log}`);
        await delay(250);
      }
      const backend = new FabricCarpetBackend({ ...options, origin, log: console.log });
      report = await backend.record(scenario, "tutorial", direct);
      writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2));
      if (!report.passed) throw new Error(`The demonstration failed. See ${join(output, "report.json")}`);
    } finally {
      if (child.pid && child.exitCode === null && !child.signalCode) {
        child.stdin.end("stop\n");
        const timer = setTimeout(() => child.kill(), 30_000);
        try { await closed; } finally { clearTimeout(timer); }
      }
    }
    if (await closed !== 0) throw new Error(`Video server did not stop cleanly. See ${log}`);
    const files = readdirSync(dir, { recursive: true }).filter(f => /[\\/]tutorial[\\/].*\.zip$/.test(f));
    if (files.length !== 1) throw new Error(`Expected one Flashback recording. See ${log}`);
    // Let Flashback read ServerReplay's native recording in place.
    await render(join(dir, files[0]), report);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
