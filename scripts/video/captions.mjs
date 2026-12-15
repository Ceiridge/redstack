import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const clock = ticks => {
  const pad = n => String(n).padStart(2, "0");
  return `${Math.floor(ticks / 72000)}:${pad(Math.floor(ticks / 1200) % 60)}:${pad(Math.floor(ticks / 20) % 60)}.${pad(ticks % 20 * 5)}`;
};

/** ASS uses centiseconds. One game tick is exactly five, even at a fractional frame boundary. */
export function captions(timeline) {
  const lines = [
    "[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080", "ScaledBorderAndShadow: yes",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Guide,Segoe UI,46,&H00FFFFFF,&H00FFFFFF,&H001B100D,&H001B100D,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  let elapsed = 0;
  for (const [i, { start, end, title, text, aim }] of timeline.chapters.entries()) {
    const show = (layer, msg) => lines.push(`Dialogue: ${layer},${clock(elapsed)},${clock(elapsed + end - start)},Guide,,0,0,0,,${msg}`);
    const rect = (x, y, w, h, color, alpha = "00") =>
      show(0, `{\\pos(${x},${y})\\p1\\1c&H${color}&\\alpha&H${alpha}&}m 0 0 l ${w} 0 ${w} ${h} 0 ${h}`);
    rect(60, 878, 1370, 144, "201811", "15");
    rect(60, 878, 8, 144, "65D6FF");
    show(1, `{\\pos(100,894)\\fs30\\fsp2\\1c&H65D6FF&}${String(i + 1).padStart(2, "0")}   /   ${title.toUpperCase()}`);
    show(1, `{\\pos(98,938)\\fs49}${text}`);
    rect(60, 50, 365, 58, "201811", "15");
    show(1, `{\\pos(82,60)\\fs30\\fsp1}REDSTACK   {\\1c&H65D6FF&}/   ${timeline.title.toUpperCase()}`);
    if (aim) {
      rect(945, 538, 30, 4, "FFFFFF");
      rect(958, 525, 4, 30, "FFFFFF");
    }
    elapsed += end - start;
  }
  return lines.join("\n") + "\n";
}

export function checkSequence(files, timeline) {
  const expected = Math.ceil((timeline.end - timeline.start) * timeline.fps / 20);
  // At 30 fps Flashback rounds 1/30 down and can sample the exclusive endpoint once.
  const endpoint = timeline.fps === 30 && (timeline.end - timeline.start) % 2 === 0;
  if (files.length < expected || files.length > expected + Number(endpoint)
      || files.some((name, i) => name !== `${String(i + 1).padStart(6, "0")}.png`)) {
    throw new Error(`Flashback must export ${expected} consecutive frames. Found ${files.length} files.`);
  }
  return expected;
}

/** Keep the frames that fall inside a shot, dropping the waits between waves. */
export function editFrames(timeline) {
  const index = tick => Math.ceil((tick - timeline.start) * timeline.fps / 20);
  return timeline.chapters.flatMap(({ start, end }) =>
    Array.from({ length: index(end) - index(start) }, (_, i) => index(start) + i));
}

export function finish(output, dir, timeline) {
  const files = readdirSync(join(dir, "frames")).sort();
  const total = checkSequence(files, timeline);
  const edit = editFrames(timeline);
  const frames = edit.length;
  const input = total === frames ? "frames" : "cut";
  if (input === "cut") {
    mkdirSync(join(dir, input));
    edit.forEach((source, i) => renameSync(join(dir, "frames", files[source]), join(dir, input, files[i])));
  }
  writeFileSync(join(dir, "operate.ass"), captions(timeline));
  const options = { cwd: dir, encoding: "utf8", windowsHide: true };
  execFileSync("ffmpeg", ["-v", "error", "-xerror", "-nostdin", "-framerate", String(timeline.fps), "-i", `${input}/%06d.png`,
    "-frames:v", String(frames), "-vf", "ass=operate.ass", "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "operate.mp4"], options);
  const progress = execFileSync("ffmpeg", ["-v", "error", "-xerror", "-nostdin", "-progress", "pipe:1",
    "-i", "operate.mp4", "-f", "null", "-"], options);
  const decoded = Number([...progress.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
  if (decoded !== frames) throw new Error(`Decoded ${decoded} frames. Expected ${frames}.`);
  renameSync(join(dir, "operate.ass"), join(output, "operate.ass"));
  renameSync(join(dir, "operate.mp4"), join(output, "operate.mp4"));
  console.log(`${frames} frames checked: ${join(output, "operate.mp4")}`);
}
