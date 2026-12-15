export function camera(tick, origin, eye, aim, cut = false) {
  const [dx, dy, dz] = aim.map((p, i) => p - eye[i]);
  const [x, y, z] = eye.map((p, i) => p + origin[i]);
  return { tick, x, y, z, yaw: Math.atan2(-dx, dz) * 180 / Math.PI,
    pitch: -Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI, cut };
}

const plus = (a, b) => a.map((v, i) => v + b[i]);

/** Shots end on exclusive game ticks. Camera offsets follow the block linked in Operate. */
export function timeline(s, origin, title, shots) {
  const notes = s.assembly.instances.get(s.assembly.name).template.locatedNotes;
  const frames = [];
  const chapters = [];
  let start = 5; // Allow time for the initial chunk snapshot.
  for (const { end, label, from, to = from, focus = [0.5, 0.5, 0.5], text, aim, heading } of shots) {
    const matches = notes.filter(n => n.step?.label === label);
    if (matches.length !== 1) throw new Error(`Expected one Operate link for ${label}. Found ${matches.length}.`);
    const [note] = matches;
    if (!Number.isInteger(end) || end < start + 2) throw new Error(`Check the end tick for ${label}.`);
    if (aim) {
      const hold = s.actions.find(a => a.type === "hold-use");
      const feet = hold.standAt ?? plus(s.world.afkSpot, [0.5, 0, 0.5]);
      const eye = plus(feet, [0, 1.62, 0]);
      // Move just beyond the actor's head along the exact click ray.
      const ray = hold.lookAt.map((v, i) => v - eye[i]);
      const pov = plus(eye, ray.map(v => v * 0.42 / Math.hypot(...ray)));
      frames.push(camera(start, origin, pov, hold.lookAt), camera(end - 1, origin, pov, hold.lookAt, true));
    } else {
      const target = plus(note.at, focus);
      frames.push(camera(start, origin, plus(target, from), target), camera(end - 1, origin, plus(target, to), target, true));
    }
    chapters.push({ start, end, label, step: note.step.index + 1, title: heading ?? note.step.title, text, aim });
    start = end;
  }
  return { title, width: 1920, height: 1080, fps: 30, start: frames[0].tick, end: start, frames, chapters };
}
