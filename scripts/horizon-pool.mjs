// Pool of Horizon test servers for parallel scenario runs (`redstack test … --backend horizon --parallel N`).
//
// Usage: node --env-file=.env scripts/horizon-pool.mjs <start|stop|status> [count]
//
// The servers live in REDSTACK_HORIZON_DIR (default ../redstack-horizon): bin/ holds horizon-server.exe and the
// game, .local/ the prepared game files, servers/h0 the template. Server i is servers/h<i>: game port 25600+i,
// RCON port REDSTACK_HORIZON_RCON_PORT+i (default 25700+i), the same RCON password. Each needs about 0.3 GB of
// memory and one core while it sprints.

import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.env.REDSTACK_HORIZON_DIR ?? "../redstack-horizon");
const exe = join(dir, "bin", process.platform === "win32" ? "horizon-server.exe" : "horizon-server");
const rconBase = Number(process.env.REDSTACK_HORIZON_RCON_PORT ?? 25700);
const [command = "status", countArg] = process.argv.slice(2);
const count = Number(countArg ?? 1);
if (!existsSync(exe)) throw new Error(`No Horizon server at ${exe} (set REDSTACK_HORIZON_DIR).`);
if (!Number.isInteger(count) || count < 1 || count > 16) throw new Error("count: 1 to 16");

const serverDir = (i) => join(dir, "servers", `h${i}`);

/** servers/h<i> from the template h0, with its own ports */
function ensureServer(i) {
  const target = serverDir(i);
  if (i === 0 || existsSync(join(target, "server.toml"))) return target;
  mkdirSync(target, { recursive: true });
  const toml = readFileSync(join(serverDir(0), "server.toml"), "utf8")
    .replace(/^port = \d+/m, `port = ${25600 + i}`)
    .replace(/^"rcon\.port" = \d+/m, `"rcon.port" = ${rconBase + i}`);
  writeFileSync(join(target, "server.toml"), toml);
  copyFileSync(join(serverDir(0), "eula.txt"), join(target, "eula.txt"));
  return target;
}

function run(i, ...args) {
  return spawnSync(exe, ["--dir", serverDir(i), ...args], { encoding: "utf8", timeout: 60_000 });
}

for (let i = 0; i < count; i++) {
  if (command === "start") {
    ensureServer(i);
    // `start` hands the server to a supervisor that keeps running; detach so that this script can end
    const child = spawn(exe, ["--dir", serverDir(i), "start"], { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();
    console.log(`h${i}: starting (RCON ${rconBase + i})`);
  } else if (command === "stop") {
    const r = run(i, "stop");
    console.log(`h${i}: ${(r.stdout || r.stderr).trim().split("\n").pop()}`);
  } else if (command === "status") {
    const r = run(i, "status");
    console.log(`h${i} (RCON ${rconBase + i}): ${(r.stdout || r.stderr).trim().split("\n").slice(0, 2).join(" · ")}`);
  } else throw new Error(`Unknown command "${command}" (start, stop, status).`);
}
