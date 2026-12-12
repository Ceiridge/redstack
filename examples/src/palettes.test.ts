import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { Assembly, CLASS_TAGS, PALETTES, type ResolvedAssembly, type ResolvedBlock, applyPalette, behaviourOf, formatBlock, runChecks } from "@redstack/core";
import { MECHANICS_VERSION, blockFacts } from "@redstack/mechanics";
import { registry } from "@redstack/nucleation";

/** Every example module with a default export (farms and demos; not the scenario lists) */
const MODULES = readdirSync(new URL(".", import.meta.url))
  .filter((f) => f.endsWith(".js") && !f.endsWith(".test.js") && !["figures.js", "index.js", "scenarios.js", "benchmarks.js", "signal-scenarios.js"].includes(f))
  .sort();

async function load(file: string): Promise<ResolvedAssembly | undefined> {
  let d: unknown = ((await import(new URL(file, import.meta.url).href)) as { default?: unknown }).default;
  if (d === undefined) return undefined;
  if (typeof d === "function" && !("componentName" in d)) d = (d as () => unknown)();
  if (d instanceof Assembly) return d.resolve();
  const a = new Assembly(file.replace(/\.js$/, ""));
  a.add(d as Parameters<Assembly["add"]>[0]);
  return a.resolve();
}

const findings = (a: ResolvedAssembly, severity: "error" | "warning") =>
  runChecks(a, { registry })
    .filter((d) => d.severity === severity)
    .map((d) => `${d.code}@${d.at?.join(",") ?? "-"}`)
    .sort();

describe(`block classes against the game's own facts (${MECHANICS_VERSION})`, () => {
  for (const [tag, ids] of Object.entries(CLASS_TAGS)) {
    const window = tag === "redstack:window";
    it(`#${tag}: ${window ? "no conductor" : "conductor"}, moves normally, full cube, no block entity, no random ticks, normal friction, no vibration effect`, () => {
      for (const id of ids) {
        const f = blockFacts(id);
        const got = {
          conductor: f.conductor, pushReaction: f.pushReaction, fullCube: f.fullCube, blockEntity: f.blockEntity, signalSource: f.signalSource,
          analogOutput: f.analogOutput, randomTicks: f.randomTicks, friction: f.friction, speedFactor: f.speedFactor, jumpFactor: f.jumpFactor,
          occludesVibrations: f.occludesVibrations, dampensVibrations: f.dampensVibrations, breakable: f.destroyTime >= 0,
        };
        assert.deepEqual(got, {
          conductor: !window, pushReaction: "normal", fullCube: true, blockEntity: false, signalSource: false,
          analogOutput: false, randomTicks: false, friction: 0.6, speedFactor: 1, jumpFactor: 1,
          occludesVibrations: false, dampensVibrations: false, breakable: true,
        }, id);
      }
    });
  }
});

describe("palettes on every example", () => {
  for (const file of MODULES) {
    it(`${file}: every palette keeps the findings and swaps only blocks of one class`, async () => {
      const plain = await load(file);
      if (!plain) return;
      const errors = findings(plain, "error");
      const warnings = findings(plain, "warning");
      for (const palette of Object.values(PALETTES)) {
        const styled = applyPalette(plain, palette);
        assert.deepEqual(findings(styled, "error"), errors, `${file} in ${palette.name}: errors`);
        assert.deepEqual(findings(styled, "warning"), warnings, `${file} in ${palette.name}: warnings`);
        assert.equal(styled.blocks.size, plain.blocks.size);
        for (const [k, b] of plain.blocks as ReadonlyMap<string, ResolvedBlock>) {
          const s: ResolvedBlock = styled.blocks.get(k)!;
          if (s.block.id === b.block.id) {
            assert.equal(formatBlock(s.block), formatBlock(b.block), `${file} ${k}`);
            continue;
          }
          assert.ok(b.block.role && palette.roles[b.block.role], `${file} ${k}: ${b.block.id} has no styled role`);
          assert.equal(behaviourOf(s.block.id)?.class, behaviourOf(b.block.id)?.class, `${file} ${k}: ${b.block.id} → ${s.block.id}`);
        }
      }
    });
  }
});
