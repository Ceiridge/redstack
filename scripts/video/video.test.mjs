import assert from "node:assert/strict";
import { it } from "node:test";
import { evaluateExpectations } from "../../packages/testing/dist/index.js";
import { boxWasher } from "./box-washer.mjs";
import { captions, checkSequence, editFrames } from "./captions.mjs";
import { raidFarm } from "./raid-farm.mjs";
import { raidPlan } from "./raid-shots.mjs";
import { timeline } from "./timeline.mjs";
import { runClient } from "./render.mjs";

it("retries a native client crash once but never retries a failed window or replay check", async t => {
  const warning = t.mock.method(console, "warn", () => {});
  const crash = new Error("native crash", { cause: { status: 0xc0000005 } });
  let attempts = 0;
  await assert.rejects(runClient(async () => { attempts++; throw crash; }), /native crash/);
  assert.equal(attempts, 2);
  const check = new Error("window check failed");
  await assert.rejects(runClient(async () => { attempts++; throw check; }), /window check failed/);
  assert.equal(attempts, 3);
  assert.equal(warning.mock.callCount(), 1);
});

it("keeps the click target centered without filming the inside of the player's head", () => {
  const origin = [-12, 72, 39];
  const { scenario, plan } = boxWasher(origin);
  const aim = plan.chapters.find(c => c.aim);
  const f = plan.frames.find(frame => frame.tick === aim.start);
  const eye = [f.x, f.y, f.z].map((n, i) => n - origin[i]);
  assert.ok(eye[0] > 0.8 && eye[0] < 1, "between the head and the trough");
  assert.equal(f.yaw, -90);
  const target = scenario.actions.find(a => a.type === "hold-use").lookAt;
  assert.equal(eye[2], target[2]);
  const y = eye[1] - (target[0] - eye[0]) * Math.tan(f.pitch * Math.PI / 180);
  assert.ok(Math.abs(y - target[1]) < 1e-6);
});

it("films both lever clicks, the complete wash and the chest opening during their own shots", () => {
  const { scenario, plan } = boxWasher([8, 100, 8]);
  const label = tick => plan.chapters.find(c => c.start <= tick && tick < c.end)?.label;
  let tick = 0;
  const clicks = [];
  for (const a of scenario.actions) {
    if (a.type === "wait") tick += a.ticks;
    if (a.type === "use") {
      clicks.push(label(tick));
      tick++;
    }
    if (a.type === "hold-use") assert.equal(label(tick), "Stand");
    if (a.type === "stop-use") assert.ok(tick > plan.chapters.find(c => c.aim).end);
    if (a.type === "open-chest") clicks.push(label(tick));
  }
  assert.deepEqual(clicks, ["Feed", "Feed", "Output"]);
  assert.ok(plan.end <= tick + scenario.durationTicks);
  const ass = captions(plan);
  assert.match(ass, /0:00:00\.00,0:00:03\.00,.*Fill both ends/);
  assert.match(ass, /0:00:30\.00,0:00:34\.50,.*16 plain boxes/);
});

it("refuses a stale Operate link and a missing frame even if the file count matches", () => {
  const { scenario } = boxWasher([0, 0, 0]);
  assert.throws(() => timeline(scenario, [0, 0, 0], "Test", [{ label: "Retired" }]), /Operate link/);
  const plan = { start: 5, end: 7, fps: 30 };
  assert.throws(() => checkSequence(["000001.png", "000003.png", "000004.png"], plan), /consecutive/);
  assert.equal(checkSequence(["000001.png", "000002.png", "000003.png"], plan), 3);
  assert.equal(checkSequence(["000001.png", "000002.png", "000003.png", "000004.png"], plan), 3);
  assert.throws(() => checkSequence(["000001.png", "000002.png"], plan), /consecutive/);
});

function raidTake(origin) {
  const { scenario } = raidFarm(origin);
  const cues = { switches: [300, 381, 462, 543], waves: [1500, 1872, 2250, 2622, 3004, 3380, 3752, 4132], stop: 4270 };
  const stored = { "minecraft:totem_of_undying": 8, "minecraft:saddle": 7, "minecraft:redstone": 46 };
  const report = { runs: [{ measuredPerHour: {}, samples: [{ stored }] }] };
  return { scenario, cues, report, plan: raidPlan(scenario, origin, cues, report) };
}

it("starts on Hard before ServerReplay captures the initial difficulty", () => {
  assert.equal(raidFarm([8, 100, 8]).difficulty, "hard");
});

it("waits for the last items in transit before showing the raid totals", () => {
  const { scenario, cues, report } = raidTake([0, 0, 0]);
  const samples = report.runs[0].samples;
  const stock = samples[0].stored;
  const early = { tick: 520, stored: { ...stock, "minecraft:totem_of_undying": 6, "minecraft:saddle": 5,
    "minecraft:totem_of_undying@transit": 2, "minecraft:saddle@transit": 2 } };
  const late = { tick: 1040, stored: { ...stock, "minecraft:totem_of_undying@transit": 0, "minecraft:saddle@transit": 0 } };
  samples.splice(0, 1, early, late);
  const plan = raidPlan(scenario, [0, 0, 0], cues, report);
  assert.ok(plan.chapters.at(-2).start >= cues.stop + late.tick);
  assert.match(captions(plan), /8 totems and 7 saddles/);
  assert.ok(evaluateExpectations(scenario, report.runs).every(e => e.passed));
  late.stored["minecraft:saddle"] = 6;
  late.stored["minecraft:saddle@transit"] = 1;
  assert.deepEqual(evaluateExpectations(scenario, report.runs).filter(e => !e.passed).map(e => e.expectation.item),
    ["minecraft:saddle@transit"]);
});

it("cuts the raid waits on frame boundaries and keeps captions in sync with delayed waves", () => {
  const origin = [8, 100, 8];
  const { scenario, cues, report, plan } = raidTake(origin);
  const delayed = raidPlan(scenario, origin, { ...cues, waves: cues.waves.map(t => t + 60), stop: cues.stop + 60 }, report);
  const edit = editFrames(plan);
  const later = editFrames(delayed);
  assert.equal(later.length, edit.length);
  assert.equal(later.at(-1) - edit.at(-1), 90);
  assert.equal(captions(delayed), captions(plan));
  assert.match(captions(plan), /8 totems and 7 saddles/);
  assert.match(captions(plan), /46 redstone dust/);
  const included = new Set(edit);
  for (const tick of [...cues.switches, cues.waves[0], cues.waves[2], cues.waves[7], cues.stop]) {
    assert.ok(included.has(Math.ceil((tick - plan.start) * 1.5)));
  }
  assert.ok(!included.has(1500), "omit the wait for Raid Omen");
  assert.equal(included.size, edit.length);
  assert.throws(() => timeline(scenario, origin, "Raid", [{ label: "Bottles" }]), /Found 2/);
});

it("keeps the disposal lever in sight past the bottle clock supports", () => {
  const { scenario, plan } = raidTake([0, 0, 0]);
  const shot = plan.chapters.findIndex(c => c.label === "Trash");
  const target = scenario.assembly.instances.get(scenario.assembly.name).template.locatedNotes.find(n => n.step?.label === "Trash").at;
  for (const { x, y, z } of plan.frames.slice(shot * 2, shot * 2 + 2)) {
    for (let i = 0; i < 100; i++) {
      const key = [x, y, z].map((p, axis) => Math.floor(p + (target[axis] + 0.5 - p) * i / 100)).join(",");
      if (key === target.join(",")) break;
      assert.ok(!scenario.assembly.blocks.has(key), `Blocked sight line at ${key}`);
    }
  }
});
