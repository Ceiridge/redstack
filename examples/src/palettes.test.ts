import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { Assembly, CLASS_TAGS, PALETTES, REDSTONE_RELEVANT, type ResolvedAssembly, type ResolvedBlock, applyDecor, applyPalette, behaviourOf, formatBlock, isAssembly, isContainer, key, poweredCells, runChecks } from "@redstack/core";
import { MECHANICS_VERSION, blockFacts, mechanicsFor } from "@redstack/mechanics";
import { registry } from "@redstack/nucleation";

/** Every example module with a default export (farms and demos; not the scenario lists) */
const MODULES = readdirSync(new URL(".", import.meta.url))
  .filter((f) => f.endsWith(".js") && !f.endsWith(".test.js") && !["figures.js", "index.js", "scenarios.js", "benchmarks.js", "signal-scenarios.js"].includes(f))
  .sort();

async function load(file: string): Promise<ResolvedAssembly | undefined> {
  let d: unknown = ((await import(new URL(file, import.meta.url).href)) as { default?: unknown }).default;
  if (d === undefined) return undefined;
  if (typeof d === "function" && !("componentName" in d)) d = (d as () => unknown)();
  if (isAssembly(d)) return d.resolve();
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

describe("every chest opens", () => {
  // A chest under a redstone conductor stays shut (ChestBlock.isChestBlockedAt). The carving station of 2026-12-13
  // had its box supply chest under the AFK player's floor block; the operator could not fill it.
  for (const file of MODULES) {
    it(`${file}: no chest under a conductor, no marked shulker box with its lid against a block (plain and deepslate)`, async () => {
      const plain = await load(file);
      if (!plain) return;
      for (const a of [plain, applyDecor(applyPalette(plain, PALETTES["deepslate"]!), PALETTES["deepslate"]!)]) {
        const shut = runChecks(a, { mechanics: mechanicsFor(a.env.minecraft) }).filter((d) => d.code === "blocked-lid" && d.severity !== "info");
        assert.deepEqual(shut.map((d) => d.message), []);
      }
    });
  }
});

describe("decoration on every example", () => {
  for (const file of MODULES) {
    it(`${file}: decoration keeps the findings, stays inside the box and away from what it could disturb`, async () => {
      const plain = await load(file);
      if (!plain) return;
      const box = (a: ResolvedAssembly) => {
        const ps = [...a.blocks.values()].map((b) => b.pos).concat([...a.clear.values()].map((c) => c.pos));
        return [0, 1, 2].map((i) => [Math.min(...ps.map((p) => p[i]!)), Math.max(...ps.map((p) => p[i]!))]);
      };
      const styled = applyPalette(plain, PALETTES["deepslate"]!);
      const decorated = applyDecor(styled, PALETTES["deepslate"]!);
      assert.deepEqual(findings(decorated, "error"), findings(styled, "error"), `${file}: errors`);
      assert.deepEqual(findings(decorated, "warning"), findings(styled, "warning"), `${file}: warnings`);
      assert.deepEqual(box(decorated), box(styled), `${file}: the box to dig out stays the same`);
      const added = [...decorated.blocks.values()].filter((b) => b.instanceId === "decor");
      assert.ok(added.length <= Math.max(4, Math.ceil(0.1 * styled.blocks.size)), `${file}: within the budget`);
      const powered = poweredCells(decorated.blocks.values(), { pulses: true });
      const ports = new Set([...styled.instances.values()].flatMap((i) => [...i.ports.values()].flatMap((p) => p.absCells.map(key))));
      for (const b of added) {
        const k = key(b.pos);
        assert.ok(!styled.blocks.has(k) && !styled.clear.has(k) && !ports.has(k), `${file} ${k}: an empty, free cell`);
        assert.ok(!powered.has(k), `${file} ${k}: not powered`);
        for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
          const n = styled.blocks.get(key([b.pos[0] + d[0], b.pos[1] + d[1], b.pos[2] + d[2]]));
          assert.ok(!n || !(REDSTONE_RELEVANT.has(n.block.id) || /sculk_sensor|slime_block|honey_block/.test(n.block.id)), `${file} ${k}: next to ${n?.block.id}`);
        }
        const below = styled.blocks.get(key([b.pos[0], b.pos[1] - 1, b.pos[2]]))?.block.id;
        assert.ok(!below || !isContainer(below), `${file} ${k}: on a container`);
      }
    });
  }
  it("needs a palette", () => {
    const a = new Assembly("t");
    assert.throws(() => a.resolve({ decor: true }), /palette/);
  });
});
