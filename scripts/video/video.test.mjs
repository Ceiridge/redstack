import assert from "node:assert/strict";
import { it } from "node:test";
import { boxWasher } from "./box-washer.mjs";
import { captions, checkSequence } from "./captions.mjs";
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
