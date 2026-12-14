import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { moduleTarget, targets } from "./targets.js";
import type { Options } from "./help.js";

function cli(args: string[], cwd?: string) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("./main.js", import.meta.url)), ...args],
    { cwd, encoding: "utf8", env: { ...process.env, REDSTACK_CACHE: cwd, REDSTACK_RCON_PASSWORD: "" } });
  assert.equal(status, 0, stderr);
  return stdout;
}

it("offers focused help and lists the shared hub suite without a running game", () => {
  const help = cli(["test", "-h"]);
  assert.match(help, /--reuse/);
  assert.doesNotMatch(help, /--palette/);
  assert.equal(cli(["help", "test"]), help);
  const tests = JSON.parse(cli(["list", "hub", "-j"])) as { name: string }[];
  assert.ok(tests.some(t => t.name === "hub2-day"));
  assert.ok(tests.every(t => t.name.startsWith("hub2-")));
  assert.deepEqual(JSON.parse(cli(["test", "water-composter", "--list", "-j"])), [{ name: "water-composter", kind: "scenario" }]);
});

it("accepts named examples and explicit paths, and keeps previews away from published files", async () => {
  assert.equal(moduleTarget("./custom.js#wide"), "./custom.js#wide");
  assert.match(moduleTarget("stone-bricks#wide"), /stone-bricks\.js#wide$/);
  const opts: Options = {};
  await targets("all", "station", [], opts);
  assert.equal(opts.out, join("out", "preview", "pumpkin-carving-station-filtered.litematic"));
  const short = await targets("test", "hopper-line-throughput", [], {});
  assert.deepEqual(short, await targets("test", "scenarios", ["hopper-line-throughput"], {}));
});

it("writes a usable viewer without a resource pack and compares the exported file", () => {
  const dir = mkdtempSync(join(tmpdir(), "redstack-cli-"));
  try {
    const report = JSON.parse(cli(["all", "cactus-farm", "-j"], dir));
    assert.ok(report.flow && Array.isArray(report.diagnostics));
    const html = readFileSync(join(dir, "out/cactus-farm.html"), "utf8");
    const model = /unpack\("([^"]+)"\)\).arrayBuffer/.exec(html)?.[1];
    assert.ok(model);
    assert.equal(gunzipSync(Buffer.from(model, "base64")).toString("ascii", 0, 4), "glTF");
    const diff = JSON.parse(cli(["diff", "cactus-farm", "out/cactus-farm.litematic", "-j"], dir));
    assert.deepEqual(diff.changes, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
