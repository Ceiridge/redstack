import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { B, assembly } from "@redstack/core";
import { preflight } from "./preflight-command.js";

it("loads an example across distinct workspace links", () => {
  const cli = fileURLToPath(new URL("./main.js", import.meta.url));
  const design = fileURLToPath(new URL("../../../examples/dist/pumpkin-carving-hub-v2.js", import.meta.url));
  const result = execFileSync(process.execPath, ["--preserve-symlinks", cli, "preflight", design, "--profile", "donutGuess", "--json"], { encoding: "utf8" });
  const report = JSON.parse(result) as ReturnType<typeof preflight>;
  assert.equal(report.afkSource, "viewpoint");
  assert.equal(report.uncoveredChunks, 0);
});

it("reports a changed rate assumption and misses across a negative chunk boundary without changing the model", () => {
  const a = assembly("line", (f) => f.block(B.hopper()).at([17, 0, 0])).resolve();
  const target = { ...a.env, simulationDistance: 1, hopperTransferTicks: 16 };
  const r = preflight(a, target, { origin: "-1,0,0", afk: "0,0,0" });
  assert.equal(r.uncoveredChunks, 1);
  assert.ok(r.diagnostics.some((d) => d.code === "profile-mismatch" && d.message.includes("hopperTransferTicks")));
  assert.equal(a.env.hopperTransferTicks, 8);
  assert.throws(() => preflight(a, target, { afk: "0,,0" }), /coordinates/);
});
