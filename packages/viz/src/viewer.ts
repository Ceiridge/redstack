/**
 * The standalone HTML viewer: headline figures on top (what the build delivers, what it needs, its size, the
 * test that measured it, the checks), a large 3D view with layer cut-away, view presets and numbered notes,
 * and a side panel with tabs: operating steps (click one to fly to it), the material list (tick items off,
 * copy it), the findings grouped by check, and the parts. Without a 3D model the isometric plan takes the stage.
 */

import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { DatasheetEntry, Diagnostic, Vec3 } from "@redstack/core";
import type { VizModel } from "./index.js";

export interface HtmlOptions {
  /** Textured 3D model (from @redstack/nucleation's meshGlb); adds the 3D view */
  readonly glb?: Uint8Array;
  /**
   * three.js sources (from @redstack/nucleation's loadThreeSources), embedded so the 3D view works
   * offline and where jsDelivr is blocked. Without them the page loads three.js from jsDelivr.
   */
  readonly three?: Readonly<Record<"three" | "BufferGeometryUtils" | "GLTFLoader" | "OrbitControls" | "CSS2DRenderer", string>>;
}

/** View from +z at azimuth 0, from +x at 90. Elevation is measured from the horizon. */
export function figureDirection(camera: string | null): [number, number, number] {
  if (camera === null) return [0.9, 0.75, 0.55];
  const parts = camera.split(",");
  const [azimuth, elevation] = parts.map(Number);
  if (parts.length !== 2 || parts.some((part) => !part.trim()) || !Number.isFinite(azimuth) ||
      !Number.isFinite(elevation) || Math.abs(elevation!) >= 90) {
    throw new Error("Use ?camera=azimuth,elevation in degrees, with elevation between -90 and 90 (exclusive).");
  }
  const a = (azimuth! % 360) * Math.PI / 180;
  const e = elevation! * Math.PI / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/** three.js, pinned; loaded from jsDelivr only when a 3D model is embedded without its sources. */
const THREE_VERSION = "0.170.0";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const itemName = (id: string) => id.replace(/^minecraft:/, "").replace(/_/g, " ");
const num = (n: number) => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString("en-US");
const coord = (at: Vec3) => `(${at.join(", ")})`;

/** How many of an item make a stack in an inventory */
export function stackSize(item: string): number {
  const name = item.replace(/^minecraft:/, "");
  if (name !== "bucket" && /(^|_)(shulker_box|bucket|bed|minecart|boat|saddle|potion|totem_of_undying)$/.test(name)) return 1;
  if (/(_sign|_hanging_sign|_banner|^bucket|ender_pearl|snowball|^egg|armor_stand|honey_bottle)$/.test(name)) return 16;
  return 64;
}

/** "1,234 · 19 stacks + 18" */
function stacks(item: string, n: number): string {
  const size = stackSize(item);
  if (size === 1 || n < size) return "";
  const full = Math.floor(n / size);
  const rest = n % size;
  return `${full} × ${size}${rest ? ` + ${rest}` : ""}`;
}

const BASIS: Record<DatasheetEntry["basis"], string> = { measured: "measured", "game-mechanic": "game mechanic", estimate: "estimate" };

function figureRows(entries: readonly DatasheetEntry[], big: boolean): string {
  return entries
    .map((e, i) => {
      const cls = big && i === 0 ? "fig big" : "fig";
      return `<div class="${cls}"><span class="val">${num(e.perHour)}<small>/h</small></span> <span class="what">${esc(itemName(e.item))}</span> <span class="basis b-${e.basis}" title="${esc(e.note ?? BASIS[e.basis])}">${BASIS[e.basis]}</span></div>`;
    })
    .join("");
}

/** The cards on top: output, inputs, test, size, checks */
function headline(model: VizModel): string {
  const delivers = model.datasheet?.filter((d) => d.kind === "delivers") ?? [];
  const needs = model.datasheet?.filter((d) => d.kind === "needs") ?? [];
  // Without declared figures, the flow model's storage and outside inputs
  const flowOut = model.summary.filter((s) => s.endsWith("into storage"));
  const flowIn = model.summary.filter((s) => s.endsWith("required from outside"));
  const cards: string[] = [];
  cards.push(
    `<section class="card out"><h2>Output</h2>${
      delivers.length
        ? figureRows(delivers, true)
        : flowOut.length
          ? `<ul class="plain">${flowOut.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p class="sub">From the flow model.</p>`
          : `<p class="sub">Not declared. A build states it with <code>c.delivers(item, perHour, basis)</code>.</p>`
    }</section>`,
  );
  cards.push(
    `<section class="card in"><h2>Inputs per hour</h2>${
      needs.length
        ? figureRows(needs, false)
        : flowIn.length
          ? `<ul class="plain">${flowIn.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p class="sub">From the flow model.</p>`
          : `<p class="sub">None declared (<code>c.needs</code>).</p>`
    }</section>`,
  );
  const observations = model.highlights.filter((h) => h.code?.startsWith("test-")).length;
  if (model.test) {
    const t = model.test;
    const hours = num(t.ticks / 72_000);
    const measurements = Object.entries(t.measuredPerHour).filter(([item]) => item !== "*" && !item.includes("@"));
    // Net stock changes include inputs and reusable containers. Compare like with like
    // when the design declares outputs, keeping other measurements in the report.
    const products = measurements.filter(([item]) => delivers.some((d) => d.item === item));
    const rows = (products.length ? products : measurements)
      .map(([item, r]) => `<div class="fig"><span class="val">${num(r)}<small>/h</small></span> <span class="what">${esc(itemName(item))}</span></div>`)
      .join("");
    cards.push(
      `<section class="card test"><h2>Test <span class="badge ${t.measuredOnly ? "measured" : t.passed ? "pass" : "fail"}">${t.measuredOnly ? "measured" : t.passed ? "passed" : "failed"}</span></h2>${rows}<p class="sub">${esc(t.scenario)} · ${esc(t.backend)} · ${hours} game hour${hours === "1" ? "" : "s"}${t.runs > 1 ? ` · ${t.runs} runs` : ""}${
        observations ? ` · <button class="linkish" data-tab="findings">${observations} observation${observations > 1 ? "s" : ""}</button>` : ""
      }</p>${t.comparison ? '<button class="linkish" data-tab="findings">Compare runs</button>' : ""}</section>`,
    );
  }
  if (model.build) {
    const b = model.build;
    const frames = model.frames?.length ?? 0;
    const setup = b.handSteps - frames;
    cards.push(
      `<section class="card size"><h2>Size</h2><div class="fig big" title="room to dig out: ${b.dig.toLocaleString("en-US")} (${Math.round((100 * b.blocks) / Math.max(1, b.dig))} % of it built)"><span class="val">${b.size.join(" × ")}</span></div><p class="sub">Width × height × length</p><p class="sub">${b.blocks.toLocaleString("en-US")} blocks${frames ? ` · ${frames} item frame${frames === 1 ? "" : "s"}` : ""}${setup > 0 ? ` · ${setup} to fill or set by hand` : ""}</p></section>`,
    );
  }
  // Static checks only: what the test observed is counted on the test card
  const count = (sev: Diagnostic["severity"]) => model.highlights.filter((h) => h.severity === sev && !h.code?.startsWith("test-")).length;
  const [e, w, i] = [count("error"), count("warning"), count("info")];
  cards.push(
    `<section class="card checks"><h2>Checks</h2><button class="linkish" data-tab="findings">${
      e + w + i === 0
        ? `<span class="ok">No findings</span>`
        : `${e ? `<span class="sev-error">${e} error${e > 1 ? "s" : ""}</span> ` : ""}${w ? `<span class="sev-warning">${w} warning${w > 1 ? "s" : ""}</span> ` : ""}${i ? `<span class="sev-info">${i} accepted or info</span>` : ""}`
    }</button></section>`,
  );
  return cards.join("");
}

function operatePanel(model: VizModel): string {
  const general = model.generalNotes ?? [];
  const pins = model.notePins ?? [];
  const guide = model.guide?.map((step, index) => {
    const buttons = step.links.map(({ label, at }) => {
      const n = pins.findIndex((p) => [p.at, ...(p.also ?? [])].some((v) => v.join() === at.join()));
      return `<button class="block-link" data-at="${at.join()}" title="Show ${coord(at)}"><b>${n + 1}</b>${esc(label)}</button>`;
    });
    return `<section class="instruction">${step.title ? `<h3>${index + 1}. ${esc(step.title)}</h3>` : ""}<p>${esc(step.text)}</p>${buttons.join("")}<output hidden></output></section>`;
  }).join("");
  // Notes placed at a block, but not pinned (an older model has only `operation`)
  const steps = pins.length
    ? `<ol class="steps">${pins
        .map(
          (p, i) =>
            `<li><button class="pin-ref" data-at="${p.at.join(",")}" title="Show in 3D">${i + 1}</button><div>${p.messages.map((m) => `<p>${esc(m)}</p>`).join("")}<span class="coord">${[p.at, ...(p.also ?? [])].map(coord).join(" · ")}</span></div></li>`,
        )
        .join("")}</ol>`
    : "";
  // Item frames: what goes where, to hang by hand (Litematica shows them in the schematic)
  const frames = model.frames?.length
    ? `<h3>Item frames <span class="sub">— ${model.frames.length} to hang, each with its item; they show what goes where</span></h3><ul class="frames">${model.frames
        .map((f) => {
          const icon = model.icons?.[f.item];
          return `<li><button class="frame-ref" data-at="${f.at.join(",")}" title="Show in 3D">${icon ? `<img src="${icon}" alt="">` : ""}${esc(itemName(f.item))}</button> <span class="coord">${coord(f.at)}, facing ${f.facing}, on ${coord(f.on)}</span></li>`;
        })
        .join("")}</ul>`
    : "";
  const fallback = !general.length && !pins.length && model.operation?.length ? `<ul>${model.operation.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : "";
  const intro = guide || (general.length ? `<div class="general">${general.map((n) => `<p>${esc(n)}</p>`).join("")}</div>` : "");
  const controls = guide
    ? `<details><summary>Block notes (${pins.length})</summary>${steps}</details>${frames ? `<details><summary>Frame positions</summary>${frames}</details>` : ""}`
    : `${steps ? `<h3>At the blocks <span class="sub">— click a number to fly there</span></h3>${steps}` : fallback}${frames}`;
  return `${intro}${controls}${!intro && !controls ? `<p class="sub">No operating instructions declared.</p>` : ""}
  <p class="sub">Coordinates are relative to the assembly origin (X, Y, Z); the schematic's lowest north-west corner is (${lowCorner(model).join(", ")}).</p>
  ${model.details?.length ? `<details><summary>All details (${model.details.length})</summary><ul class="small">${model.details.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>` : ""}`;
}

function lowCorner(model: VizModel): Vec3 {
  const lo = [Infinity, Infinity, Infinity];
  for (const b of model.blocks) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k]!, b.pos[k]!);
  return (model.blocks.length ? lo : [0, 0, 0]) as unknown as Vec3;
}

function materialsPanel(model: VizModel): string {
  const b = model.build;
  if (!b) return `<p class="sub">No build information.</p>`;
  const slots = b.materials.reduce((n, m) => n + Math.ceil(m.count / stackSize(m.item)), 0);
  return `<p>${b.materials.length} kinds, ${b.blocks.toLocaleString("en-US")} blocks: ${slots.toLocaleString("en-US")} inventory slots, about ${Math.ceil(slots / 27)} shulker boxes.</p>
  <div class="mtools"><input id="mfilter" type="search" placeholder="Filter …" aria-label="Filter the material list"><button id="mcopy" title="Copy the list as text">Copy</button><button id="mreset" title="Untick all">Reset</button><span id="mprogress" class="sub"></span></div>
  <table class="materials"><thead><tr><th></th><th>Item</th><th class="num">Count</th><th class="num">Stacks</th></tr></thead><tbody>${b.materials
    .map(
      (m) =>
        `<tr data-item="${esc(m.item)}"><td><input type="checkbox" aria-label="Got ${esc(itemName(m.item))}"></td><td>${esc(itemName(m.item))}</td><td class="num">${m.count.toLocaleString("en-US")}</td><td class="num sub">${stacks(m.item, m.count)}</td></tr>`,
    )
    .join("")}</tbody></table>`;
}

const SEVERITIES: ReadonlyArray<Diagnostic["severity"]> = ["error", "warning", "info"];

function comparisonPanel(model: VizModel): string {
  const diff = model.test?.comparison;
  if (!diff) return "";
  const value = (n: number | null) => n === null ? "—" : n.toLocaleString("en-US", { maximumSignificantDigits: 5 });
  const runs = [diff.before, diff.after].map((r, i) =>
    `<p class="sub">${i ? "After" : "Before"}: ${esc(r.scenario)} · ${esc(r.backend)} · ${r.runs} run${r.runs === 1 ? "" : "s"} · ${num(r.ticks)} ticks · ${r.measuredOnly ? "measured" : r.passed ? "passed" : "failed"}</p>`).join("");
  const rows = diff.rows.map((r) =>
    `<tr><td>${esc(itemName(r.label))}</td><td class="num">${value(r.before)}</td><td class="num">${value(r.after)}</td><td class="num">${r.change !== null && r.change > 0 ? "+" : ""}${value(r.change)}</td></tr>`).join("");
  return `<h3>Compare runs</h3>${runs}<div style="overflow:auto"><table class="materials"><thead><tr><th>Metric</th><th class="num">Before</th><th class="num">After</th><th class="num">Change</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function findingsPanel(model: VizModel): string {
  if (!model.highlights.length) return `<p class="ok">No findings.</p>`;
  // Group by check, the worst first; a group of info stays closed
  const groups = new Map<string, Array<VizModel["highlights"][number]>>();
  for (const h of model.highlights) {
    const key = `${h.severity}|${h.code ?? "finding"}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  const ordered = [...groups].sort(([a], [b]) => SEVERITIES.indexOf(a.split("|")[0] as Diagnostic["severity"]) - SEVERITIES.indexOf(b.split("|")[0] as Diagnostic["severity"]));
  const chips = SEVERITIES.map((sev) => {
    const n = model.highlights.filter((h) => h.severity === sev).length;
    return n ? `<label class="chip sev-${sev}"><input type="checkbox" data-sev="${sev}" checked> ${n} ${sev}</label>` : "";
  }).join("");
  return `<div class="chips">${chips}</div>${ordered
    .map(([key, list]) => {
      const [sev, code] = key.split("|") as [Diagnostic["severity"], string];
      // Messages of one check often differ only in the place: show each distinct one once with its places
      const byMessage = new Map<string, Vec3[]>();
      for (const h of list) byMessage.set(h.message, [...(byMessage.get(h.message) ?? []), h.at]);
      return `<details class="group" data-sev="${sev}"${sev === "info" ? "" : " open"}><summary><span class="sev-${sev}">${sev}</span> <b>${esc(code)}</b> <span class="pill">${list.length}</span></summary><ul>${[...byMessage]
        .map(([message, places]) => `<li>${esc(message)} ${places.map((at) => `<button class="at" data-at="${at.join(",")}" title="Show in 3D">${at.join(",")}</button>`).join(" ")}</li>`)
        .join("")}</ul></details>`;
    })
    .join("")}`;
}

function partsPanel(model: VizModel): string {
  const types = new Map<string, { n: number; status: string }>();
  for (const i of model.instances) {
    const t = types.get(i.type) ?? { n: 0, status: i.status };
    t.n++;
    types.set(i.type, t);
  }
  const flow = model.summary.length ? `<h3>Flow model</h3><ul>${model.summary.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : "";
  return `<ul class="parts">${[...types]
    .sort((a, b) => b[1].n - a[1].n)
    .map(([t, v]) => `<li><span>${esc(t)}</span> <span class="sub">× ${v.n}</span> <span class="pill">${esc(v.status)}</span></li>`)
    .join("")}</ul>${flow}`;
}

const CSS = `
  :root { color-scheme: light dark; --bg:#f6f8fa; --panel:#fff; --fg:#1f2328; --muted:#59636e; --line:#d1d9e0; --accent:#0969da; --good:#1a7f37; --warn:#9a6700; --bad:#cf222e; --stage:#dfe7ef; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --panel:#151b23; --fg:#e6edf3; --muted:#9198a1; --line:#3d444d; --accent:#4493f8; --good:#3fb950; --warn:#d29922; --bad:#f85149; --stage:#1b222c; } }
  * { box-sizing:border-box; min-width:0; }
  body { margin:0; font:15px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; background:var(--bg); color:var(--fg); overflow-wrap:anywhere; }
  code { font-size:13px; }
  header.top { padding:12px 16px 0; }
  .titlebar { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px 14px; margin-bottom:10px; }
  h1 { margin:0; font-size:20px; }
  .sub { color:var(--muted); font-size:13px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:10px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:10px 14px; }
  .card.out { border-color:var(--accent); }
  .card h2, aside h3 { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:0 0 6px; font-weight:600; }
  .card p { margin:4px 0 0; }
  .fig { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 6px; margin:2px 0; }
  .fig .val { font-weight:650; font-variant-numeric:tabular-nums; }
  .fig .val small { font-weight:400; color:var(--muted); margin-left:1px; }
  .fig.big .val { font-size:26px; line-height:1.15; }
  .fig .what { color:var(--fg); }
  .basis { font-size:11px; padding:0 6px; border-radius:99px; border:1px solid var(--line); color:var(--muted); cursor:help; }
  .basis.b-measured { color:var(--good); border-color:currentColor; }
  .badge { font-size:11px; padding:1px 7px; border-radius:99px; margin-left:6px; text-transform:none; letter-spacing:0; }
  .badge.pass { background:var(--good); color:#fff; } .badge.fail { background:var(--bad); color:#fff; }
  ul.plain { list-style:none; padding:0; margin:0; }
  main.layout { display:grid; grid-template-columns:minmax(0,1fr) 400px; gap:14px; padding:14px 16px 16px; }
  .stage { position:relative; }
  .pane { background:var(--panel); border:1px solid var(--line); border-radius:12px; position:relative; overflow:hidden; height:70vh; min-height:360px; }
  /* Wide screens: the page fits the window, the stage takes what the cards leave, the side panel scrolls */
  @media (min-width: 981px) and (min-height: 560px) {
    body { height:100vh; display:flex; flex-direction:column; overflow:hidden; }
    main.layout { flex:1; min-height:0; }
    .stage, .pane { height:100%; min-height:0; }
    aside.side { max-height:100%; }
  }
  @media (max-width: 980px) { main.layout { grid-template-columns:minmax(0,1fr); } }
  #three { background:var(--stage); }
  #three canvas { display:block; width:100%; height:100%; }
  #view { overflow:auto; display:flex; align-items:center; justify-content:center; padding:56px 8px 8px; }
  #view svg { width:100%; height:auto; max-height:100%; }
  #view.zoom { justify-content:flex-start; align-items:flex-start; }
  #view.zoom svg { width:260%; max-height:none; }
  .toolbar { position:absolute; left:8px; right:8px; top:8px; display:flex; flex-wrap:wrap; gap:6px; align-items:center; z-index:5; pointer-events:none; }
  .toolbar > * { pointer-events:auto; }
  .toolbar .spacer { flex:1; pointer-events:none; }
  .group-box { display:flex; gap:4px; align-items:center; background:color-mix(in srgb, var(--panel) 88%, transparent); border:1px solid var(--line); border-radius:10px; padding:3px; backdrop-filter:blur(4px); }
  button, select, .tg { font:inherit; font-size:13px; min-height:32px; border:1px solid transparent; background:transparent; color:var(--fg); border-radius:7px; padding:4px 9px; cursor:pointer; user-select:none; }
  button:hover, select:hover, .tg:hover { background:color-mix(in srgb, var(--accent) 12%, transparent); }
  button[aria-pressed=true] { background:var(--accent); color:#fff; }
  .tg input { margin:0 5px 0 0; vertical-align:-1px; }
  .layer input[type=range] { width:140px; }
  .layer b { font-variant-numeric:tabular-nums; min-width:68px; display:inline-block; font-size:13px; }
  .hint { position:absolute; left:12px; bottom:10px; font-size:12px; color:var(--muted); pointer-events:none; z-index:4; }
  .note-layer { position:absolute; inset:0; pointer-events:none; }
  .note-pin { position:relative; pointer-events:auto; }
  .note-pin summary { display:grid; place-items:center; width:26px; height:26px; border-radius:50%; border:2px solid white; background:#00695c; color:white; font:bold 12px system-ui; box-shadow:0 1px 5px #0009; cursor:pointer; list-style:none; }
  .note-pin summary::-webkit-details-marker { display:none; }
  .note-pin.active summary { background:#e8590c; transform:scale(1.25); }
  .note-pin[open] { z-index:100000 !important; }
  .note-pin .note-text { position:absolute; top:28px; left:50%; transform:translateX(-50%); width:max-content; max-width:min(280px,60vw); background:var(--panel); color:var(--fg); border:1px solid var(--line); border-radius:8px; padding:8px 10px; box-shadow:0 2px 8px #0006; font-size:13px; }
  [hidden] { display:none !important; }
  aside.side { background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden; display:flex; flex-direction:column; }
  nav.tabs { display:flex; border-bottom:1px solid var(--line); }
  nav.tabs button { flex:1; border-radius:0; min-height:42px; border-bottom:2px solid transparent; }
  nav.tabs button[aria-selected=true] { border-bottom-color:var(--accent); color:var(--accent); background:transparent; font-weight:600; }
  .panel { padding:12px 14px; overflow:auto; }
  .panel p { margin:6px 0; }
  .panel h3 { margin:14px 0 6px; }
  .general { background:color-mix(in srgb, var(--accent) 8%, transparent); border-radius:8px; padding:4px 10px; margin-bottom:6px; }
  .instruction { padding:0 0 11px; margin-bottom:12px; border-bottom:1px solid var(--line); }
  .instruction h3 { margin:0; font-size:16px; color:var(--fg); text-transform:none; letter-spacing:0; }
  .instruction p { line-height:1.45; }
  .instruction output:not([hidden]) { display:block; font-size:14px; padding:8px 10px; margin:6px 0 0; border-left:3px solid #e8590c; background:var(--bg); }
  .block-link { display:inline-flex; align-items:center; gap:5px; background:color-mix(in srgb,var(--accent) 8%,transparent); border:1px solid var(--line); border-radius:20px; padding:3px 9px 3px 4px; margin:2px 4px 2px 0; min-height:30px; font-size:13px; }
  .block-link b { display:grid; place-items:center; width:20px; height:20px; background:#00695c; color:white; border-radius:50%; font-size:12px; }
  .block-link:hover b,.block-link[aria-pressed=true] b { background:#c54a08; }
  .block-link[aria-pressed=true] { border-color:#c54a08; background:var(--bg); color:var(--fg); }
  #p-operate > details { margin:8px 0; }
  ol.steps { list-style:none; padding:0; margin:0; }
  ol.steps li { display:grid; grid-template-columns:32px 1fr; gap:8px; padding:8px 0; border-bottom:1px solid var(--line); }
  ol.steps li p { margin:0 0 4px; }
  ul.frames { list-style:none; padding:0; margin:0; }
  ul.frames li { padding:4px 0; border-bottom:1px solid var(--line); }
  .frame-ref { display:inline-flex; align-items:center; gap:6px; min-height:0; padding:2px 8px; background:#8a5a2b; color:#fff; border-radius:4px; }
  .frame-ref img { width:20px; height:20px; image-rendering:pixelated; background:#6b4421; }
  .pin-ref { width:28px; height:28px; min-height:0; padding:0; border-radius:50%; background:#00695c; color:#fff; font-weight:700; }
  .pin-ref:hover { background:#e8590c; }
  .coord { font:12px ui-monospace,monospace; color:var(--muted); }
  ul { margin:0; padding-left:18px; } li { margin:3px 0; }
  ul.small { font-size:13px; }
  .mtools { display:flex; gap:6px; align-items:center; margin:8px 0; flex-wrap:wrap; }
  .mtools input { flex:1; min-width:120px; font:inherit; font-size:13px; padding:5px 8px; border:1px solid var(--line); border-radius:7px; background:var(--bg); color:var(--fg); }
  .mtools button { border-color:var(--line); }
  table.materials { border-collapse:collapse; width:100%; font-size:13px; }
  table.materials th { text-align:left; color:var(--muted); font-weight:600; border-bottom:1px solid var(--line); padding:4px 6px; }
  table.materials td { padding:3px 6px; border-bottom:1px solid color-mix(in srgb, var(--line) 50%, transparent); }
  table.materials .num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  table.materials tr.got td { opacity:.45; text-decoration:line-through; }
  table.materials tr.got td:first-child { opacity:1; text-decoration:none; }
  .chips { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px; }
  .chip { font-size:13px; border:1px solid var(--line); border-radius:99px; padding:2px 10px; cursor:pointer; }
  details.group { border:1px solid var(--line); border-radius:8px; margin:6px 0; padding:4px 8px; }
  details.group summary { cursor:pointer; }
  details.group ul { font-size:13px; margin-top:4px; }
  button.at { font:11px ui-monospace,monospace; min-height:0; padding:0 6px; border:1px solid var(--line); border-radius:99px; color:var(--muted); }
  .linkish { padding:0; min-height:0; text-align:left; }
  ul.parts { list-style:none; padding:0; } ul.parts li { display:flex; gap:6px; align-items:baseline; border-bottom:1px solid var(--line); padding:4px 0; } ul.parts li span:first-child { flex:1; }
  .sev-error { color:var(--bad); font-weight:600; } .sev-warning { color:var(--warn); font-weight:600; } .sev-info { color:var(--accent); }
  .pill { display:inline-block; font-size:11px; padding:0 7px; border-radius:99px; border:1px solid var(--line); color:var(--muted); }
  .ok { color:var(--good); }
  /* #figure: only the 3D model, e.g. for screenshots */
  body.figure header, body.figure aside, body.figure .toolbar, body.figure .hint, body.figure .note-layer { display:none !important; }
  body.figure { height:auto; display:block; overflow:hidden; }
  body.figure main.layout { display:block; padding:0; }
  body.figure .pane { height:100vh; border:0; border-radius:0; }
`;

/**
 * Standalone interactive viewer. With a GLB the 3D view is the stage and the isometric plan a second view;
 * without one the plan is the stage.
 */
export function toHtml(model: VizModel, options: HtmlOptions = {}): string {
  const renderer = readFileSync(new URL("./render.js", import.meta.url), "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, "");
  const data = JSON.stringify(model).replace(/</g, "\\u003c");
  const ys = model.blocks.map((b) => b.pos[1]);
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 0;
  const has3d = options.glb !== undefined;
  // gzip shrinks a block mesh about six times; the browser unpacks it with DecompressionStream
  const glb = has3d ? gzipSync(options.glb!, { level: 9 }).toString("base64") : "";
  const three = has3d && options.three ? gzipSync(JSON.stringify(options.three), { level: 9 }).toString("base64") : "";
  const findingsCount = model.highlights.length;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(model.name)} – redstack viewer</title>
<style>${CSS}</style>
</head>
<body>
<header class="top">
  <div class="titlebar"><h1>${esc(model.name)}</h1><span class="sub">redstack viewer · <button class="linkish" data-tab="parts">${model.instances.length} parts</button></span></div>
  <div class="cards">${headline(model)}</div>
</header>
<main class="layout">
  <div class="stage">
    ${has3d ? `<div id="three" class="pane"><span class="hint">Loading the 3D model …</span></div>` : ""}
    <div id="view" class="pane"${has3d ? " hidden" : ""}></div>
    <div class="toolbar" id="toolbar">
      ${has3d ? `<span class="group-box"><button id="tab3d" aria-pressed="true">3D</button><button id="tabplan" aria-pressed="false">Plan</button></span>` : ""}
      <span class="group-box layer" title="Cut the build open to see one layer at a time">
        <select id="lmode" aria-label="Layers"><option value="all">All layers</option><option value="upto">Up to layer</option><option value="only">Only layer</option></select>
        <button id="ydown" title="One layer down" aria-label="One layer down">−</button>
        <input id="y" type="range" min="${minY}" max="${maxY}" value="${maxY}" aria-label="Layer">
        <button id="yup" title="One layer up" aria-label="One layer up">+</button>
        <b id="yl"></b>
      </span>
      <span class="spacer"></span>
      ${has3d ? `<span class="group-box" id="tools3d"><button data-view="reset" title="Back to the first view">Reset</button><button data-view="top" title="From above">Top</button><button data-view="front" title="From the south (+Z)">Front</button><button data-view="side" title="From the east (+X)">Side</button><button id="figure" title="Open this angle as a figure, e.g. for screenshots">Figure</button><button id="full" title="Full screen">⛶</button></span>` : ""}
      <span class="group-box" id="toolsplan"${has3d ? " hidden" : ""}><button id="rl" title="Rotate left">⟲</button><button id="rr" title="Rotate right">⟳</button><label class="tg"><input type="checkbox" id="flows" checked>Flows</label><button id="zoom">Zoom</button></span>
      <span class="group-box"><label class="tg"><input type="checkbox" id="hl" checked>Findings</label>${has3d && model.notePins?.length ? `<label class="tg" id="notetoggle"><input type="checkbox" id="notes" checked>Notes</label>` : ""}</span>
    </div>
  </div>
  <aside class="side">
    <nav class="tabs" role="tablist">
      <button role="tab" data-tab="operate" aria-selected="true">Operate</button>
      <button role="tab" data-tab="materials" aria-selected="false">Materials</button>
      <button role="tab" data-tab="findings" aria-selected="false">Findings${findingsCount ? ` (${findingsCount})` : ""}</button>
      <button role="tab" data-tab="parts" aria-selected="false">Parts</button>
    </nav>
    <div class="panel" id="p-operate">${operatePanel(model)}</div>
    <div class="panel" id="p-materials" hidden>${materialsPanel(model)}</div>
    <div class="panel" id="p-findings" hidden>${comparisonPanel(model)}${findingsPanel(model)}</div>
    <div class="panel" id="p-parts" hidden>${partsPanel(model)}</div>
  </aside>
</main>
<script type="module">
${renderer}
const model = ${data};
window.redstackModel = model;
if (location.hash === "#figure") document.body.classList.add("figure");
const $ = (id) => document.getElementById(id);
let rotation = 0, selected = null;
// Tabs
const tabs = [...document.querySelectorAll("nav.tabs button")];
const openTab = (name) => {
  for (const t of tabs) t.setAttribute("aria-selected", String(t.dataset.tab === name));
  for (const p of document.querySelectorAll(".panel")) p.hidden = p.id !== "p-" + name;
};
for (const t of document.querySelectorAll("[data-tab]")) t.addEventListener("click", () => openTab(t.dataset.tab));
// Layers: one control for the 3D view and the plan
const layer = () => ({ mode: $("lmode").value, y: Number($("y").value) });
function showLayer() {
  const { mode, y } = layer();
  $("yl").textContent = mode === "all" ? "" : "y = " + y;
  for (const id of ["y", "ydown", "yup"]) $(id).disabled = mode === "all";
  draw();
  dispatchEvent(new CustomEvent("redstack:layer", { detail: layer() }));
}
const step = (d) => { const r = $("y"); r.value = String(Math.min(Number(r.max), Math.max(Number(r.min), Number(r.value) + d))); if ($("lmode").value === "all") $("lmode").value = "upto"; showLayer(); };
$("ydown").onclick = () => step(-1);
$("yup").onclick = () => step(1);
$("lmode").addEventListener("input", showLayer);
$("y").addEventListener("input", () => { if ($("lmode").value === "all") $("lmode").value = "upto"; showLayer(); });
function draw() {
  if ($("view").hidden) return;
  const { mode, y } = layer();
  const opts = { rotation, flows: $("flows").checked, highlights: $("hl").checked, unit: 16 };
  if (mode !== "all") opts.maxY = y;
  if (mode === "only") opts.minY = y;
  $("view").innerHTML = renderSvg(model, { ...opts, selected });
}
$("rl").onclick = () => { rotation = (rotation + 3) % 4; draw(); };
$("rr").onclick = () => { rotation = (rotation + 1) % 4; draw(); };
$("zoom").onclick = () => { $("view").classList.toggle("zoom"); };
for (const id of ["flows", "hl"]) $(id).addEventListener("input", draw);
// Places in the lists: fly there in 3D (or cut the plan to that layer)
const selectBlock = (at) => {
  selected = at;
  const pin = model.notePins?.find(p => [p.at, ...(p.also ?? [])].some(v => v.join() === at?.join()));
  for (const output of document.querySelectorAll(".instruction output")) output.hidden = true;
  for (const b of document.querySelectorAll(".block-link")) {
    const on = b.dataset.at === at?.join();
    b.setAttribute("aria-pressed", String(on));
    if (on && pin) {
      const output = b.parentElement.querySelector("output");
      output.textContent = pin.messages.join(" ") + " (" + at.join(", ") + ")";
      output.hidden = false;
    }
  }
};
addEventListener("redstack:select", (e) => selectBlock(e.detail));
const focusAt = (at) => {
  selectBlock(at);
  if (window.redstackFocus && !$("three").hidden) { window.redstackFocus(at); return; }
  $("lmode").value = "upto"; $("y").value = String(at[1]); showLayer();
};
for (const b of document.querySelectorAll("[data-at]")) b.addEventListener("click", () => focusAt(b.dataset.at.split(",").map(Number)));
// Findings filter by severity
for (const c of document.querySelectorAll(".chips input")) c.addEventListener("input", () => {
  for (const g of document.querySelectorAll("details.group[data-sev=" + c.dataset.sev + "]")) g.hidden = !c.checked;
});
// Materials: tick off what you have (kept in this browser), filter, copy
const key = "redstack:got:" + model.name;
const got = new Set(JSON.parse(localStorage.getItem(key) ?? "[]"));
const rows = [...document.querySelectorAll("table.materials tbody tr")];
const progress = () => { if ($("mprogress")) $("mprogress").textContent = got.size + " of " + rows.length + " ticked"; };
for (const r of rows) {
  const box = r.querySelector("input");
  box.checked = got.has(r.dataset.item); r.classList.toggle("got", box.checked);
  box.addEventListener("input", () => { box.checked ? got.add(r.dataset.item) : got.delete(r.dataset.item); r.classList.toggle("got", box.checked); localStorage.setItem(key, JSON.stringify([...got])); progress(); });
}
progress();
$("mfilter")?.addEventListener("input", (e) => { const q = e.target.value.toLowerCase(); for (const r of rows) r.hidden = !r.textContent.toLowerCase().includes(q); });
$("mreset")?.addEventListener("click", () => { got.clear(); localStorage.removeItem(key); for (const r of rows) { r.querySelector("input").checked = false; r.classList.remove("got"); } progress(); });
$("mcopy")?.addEventListener("click", async () => {
  const text = (model.build?.materials ?? []).map((m) => m.count + " " + m.item.replace(/_/g, " ")).join("\\n");
  try { await navigator.clipboard.writeText(text); $("mcopy").textContent = "Copied"; } catch { $("mcopy").textContent = "Copy failed"; }
  setTimeout(() => { $("mcopy").textContent = "Copy"; }, 1500);
});
// ?layer=upto:-3 or ?layer=only:-3 opens the page cut at that layer
const wanted = /^(upto|only):(-?[0-9]+)$/.exec(new URL(location.href).searchParams.get("layer") ?? "");
if (wanted) { $("lmode").value = wanted[1]; $("y").value = wanted[2]; }
showLayer();
${has3d ? `const show = (three) => {
  $("three").hidden = !three; $("view").hidden = three;
  $("tools3d").hidden = !three; $("toolsplan").hidden = three;
  if ($("notetoggle")) $("notetoggle").hidden = !three;
  $("tab3d").setAttribute("aria-pressed", String(three)); $("tabplan").setAttribute("aria-pressed", String(!three));
  draw();
};
$("tab3d").onclick = () => show(true);
$("tabplan").onclick = () => show(false);
show(true);
const fail3d = (why) => { const h = $("three").querySelector(".hint"); if (h.dataset.ok) return; h.textContent = "3D view not available: " + why + " The Plan view works without it."; h.style.color = "#e5484d"; };
addEventListener("error", (e) => fail3d(e.message ?? String(e)));
addEventListener("unhandledrejection", (e) => fail3d(String(e.reason)));
window.redstackFail3d = fail3d;` : ""}
</script>
${has3d ? `<script type="module">
const unpack = async (b64) => new Response((await fetch("data:application/gzip;base64," + b64)).body.pipeThrough(new DecompressionStream("gzip")));
${three ? `// three.js ${THREE_VERSION} (MIT, Copyright 2010-2024 three.js authors), embedded: each module gets a blob URL
// and the addons import three.js and each other through those URLs
const src = await (await unpack("${three}")).json();
const blob = (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
const threeUrl = blob(src.three);
const withThree = (text) => text.replaceAll("from 'three'", "from '" + threeUrl + "'");
const utilsUrl = blob(withThree(src.BufferGeometryUtils));
const urls = {
  gltf: blob(withThree(src.GLTFLoader).replace("from '../utils/BufferGeometryUtils.js'", "from '" + utilsUrl + "'")),
  orbit: blob(withThree(src.OrbitControls)), css2d: blob(withThree(src.CSS2DRenderer)),
};` : `const cdn = "https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/";
const threeUrl = cdn + "build/three.module.js";
const urls = { gltf: cdn + "examples/jsm/loaders/GLTFLoader.js", orbit: cdn + "examples/jsm/controls/OrbitControls.js", css2d: cdn + "examples/jsm/renderers/CSS2DRenderer.js" };`}
let THREE, GLTFLoader, OrbitControls, CSS2DObject, CSS2DRenderer;
try {
  [THREE, { GLTFLoader }, { OrbitControls }, { CSS2DObject, CSS2DRenderer }] = await Promise.all([import(threeUrl), import(urls.gltf), import(urls.orbit), import(urls.css2d)]);
} catch (e) {
  window.redstackFail3d(${three ? `"three.js could not be started (" + e + ")."` : `"three.js could not be loaded from cdn.jsdelivr.net (offline or blocked). Run pnpm assets and build the page again to embed it."`});
  throw e;
}
{
  const model = window.redstackModel;
  const box = document.getElementById("three");
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(getComputedStyle(box).backgroundColor);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  box.prepend(renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(4, 10, 6); scene.add(sun);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const labels = new CSS2DRenderer();
  labels.domElement.className = "note-layer";
  box.append(labels.domElement);
  document.getElementById("notes")?.addEventListener("input", (e) => { labels.domElement.hidden = !e.target.checked; });
  const resize = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); labels.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.render(scene, camera); };
  new ResizeObserver(resize).observe(box);
  const bytes = new Uint8Array(await (await unpack("${glb}")).arrayBuffer());
  const marks = new THREE.Group(); scene.add(marks);
  new GLTFLoader().parse(bytes.buffer, "", (gltf) => {
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [o.material].flat()) { if (m.map) { m.map.magFilter = THREE.NearestFilter; m.map.minFilter = THREE.NearestFilter; m.map.generateMipmaps = false; m.map.needsUpdate = true; } m.alphaTest = Math.max(m.alphaTest ?? 0, 0.1); }
    });
    scene.add(gltf.scene);
    const hint = box.querySelector(".hint");
    hint.dataset.ok = "1";
    hint.textContent = "Drag to orbit · right-drag to pan · scroll to zoom · Textures: Minecraft resource pack";
    // Align block coordinates with the mesh (same scale, possibly shifted)
    const mesh = new THREE.Box3().setFromObject(gltf.scene);
    const lo = [Infinity, Infinity, Infinity];
    for (const b of model.blocks) for (let k = 0; k < 3; k++) lo[k] = Math.min(lo[k], b.pos[k]);
    const off = new THREE.Vector3(mesh.min.x - lo[0], mesh.min.y - lo[1], mesh.min.z - lo[2]);
    const blockCenter = (at) => new THREE.Vector3(...at).addScalar(0.5).add(off);
    const colors = { error: 0xe5484d, warning: 0xf5a524, info: 0x3e9bf2 };
    // Boxes for errors and warnings; info (accepted findings, test observations) only flashes when selected
    for (const h of model.highlights.filter((x) => x.severity !== "info")) {
      const geo = new THREE.BoxGeometry(1.04, 1.04, 1.04);
      const cube = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: colors[h.severity], transparent: true, opacity: 0.3, depthTest: false }));
      cube.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: colors[h.severity], depthTest: false })));
      cube.position.copy(blockCenter(h.at));
      cube.renderOrder = 10;
      cube.userData.y = h.at[1];
      marks.add(cube);
    }
    // Item frames: a wooden board 12/16 wide and 1/16 thick against the block, the item's icon on it
    const frames3d = new THREE.Group(); scene.add(frames3d);
    const wood = new THREE.MeshLambertMaterial({ color: 0x8a5a2b });
    const step = { north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0] };
    const turn = { south: 0, north: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 };
    const iconTexture = (item) => {
      const url = model.icons?.[item];
      if (url) { const t = new THREE.TextureLoader().load(url, () => renderer.render(scene, camera)); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t; }
      const c = document.createElement("canvas"); c.width = c.height = 64;
      const g = c.getContext("2d"); g.fillStyle = "#6b4421"; g.fillRect(0, 0, 64, 64); g.fillStyle = "#fff"; g.font = "bold 18px sans-serif"; g.textAlign = "center";
      const words = item.replace(/^minecraft:/, "").split("_");
      words.slice(0, 3).forEach((w, i) => g.fillText(w.slice(0, 7), 32, 22 + i * 18));
      return new THREE.CanvasTexture(c);
    };
    for (const f of model.frames ?? []) {
      const d = new THREE.Vector3(...step[f.facing]);
      const centre = blockCenter(f.at).addScaledVector(d, -0.46875);
      const board = new THREE.Mesh(new THREE.BoxGeometry(d.x ? 0.0625 : 0.75, 0.75, d.z ? 0.0625 : 0.75), wood);
      board.position.copy(centre);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: iconTexture(f.item), transparent: true, alphaTest: 0.1 }));
      face.position.copy(centre).addScaledVector(d, 0.035);
      face.rotation.y = turn[f.facing];
      board.userData.y = face.userData.y = f.at[1];
      frames3d.add(board, face);
    }
    const pins = [];
    const registerPin = (at, details) => {
      const label = new CSS2DObject(details);
      label.position.copy(blockCenter(at));
      scene.add(label);
      pins.push({ at, label, details });
      details.addEventListener("toggle", () => {
        details.classList.toggle("active", details.open);
        if (!details.open) return;
        for (const other of pins) if (other.details !== details) other.details.open = false;
        dispatchEvent(new CustomEvent("redstack:select", { detail: at }));
      });
    };
    for (const [index, pin] of (model.notePins ?? []).entries()) {
      const details = document.createElement("details");
      details.className = "note-pin";
      const button = document.createElement("summary");
      button.textContent = String(index + 1);
      button.title = pin.messages.join("\\n");
      button.setAttribute("aria-label", "Block note at " + pin.at.join(", ") + ": " + button.title);
      const content = document.createElement("div");
      content.className = "note-text";
      const coords = document.createElement("strong");
      coords.textContent = "(" + pin.at.join(", ") + ")";
      content.append(coords);
      for (const message of pin.messages) {
        const line = document.createElement("div");
        line.textContent = message;
        content.append(line);
      }
      details.append(button, content);
      registerPin(pin.at, details);
      // The same instruction at the other copies of the part: the same number there
      for (const at of pin.also ?? []) {
        const copy = details.cloneNode(true);
        copy.querySelector("strong").textContent = "(" + at.join(", ") + ")";
        copy.querySelector("summary").setAttribute("aria-label", "Block note at " + at.join(", ") + ": " + button.title);
        registerPin(at, copy);
      }
    }
    // Views: fit the occupied cells seen from a direction
    const sphere = mesh.getBoundingSphere(new THREE.Sphere());
    const directionFor = ${figureDirection.toString()};
    let first;
    try {
      const angle = new URL(location.href).searchParams.get("camera");
      // Start lower for operator guides, so the upper store does not cover the controls.
      first = new THREE.Vector3(...directionFor(angle ?? (model.guide ? "-29,17" : null))).normalize();
    } catch (error) {
      document.body.classList.remove("figure");
      hint.textContent = error.message;
      return;
    }
    const fit = (dir) => {
      resize();
      const up0 = Math.abs(dir.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
      camera.up.copy(up0);
      const right = new THREE.Vector3().crossVectors(up0, dir).normalize();
      const up = new THREE.Vector3().crossVectors(dir, right);
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.90;
      const halfWidth = halfHeight * camera.aspect;
      const offset = new THREE.Vector3();
      let dist = 1;
      for (const block of model.blocks) {
        offset.fromArray(block.pos).addScalar(0.5).add(off).sub(sphere.center);
        // A unit cube fits inside a sphere of radius sqrt(3)/2.
        const r = Math.sqrt(3) / 2;
        const depth = offset.dot(dir);
        dist = Math.max(dist, depth + (Math.abs(offset.dot(up)) + r * Math.hypot(1, halfHeight)) / halfHeight,
          depth + (Math.abs(offset.dot(right)) + r * Math.hypot(1, halfWidth)) / halfWidth);
      }
      camera.far = Math.max(camera.far, dist + sphere.radius * 2);
      camera.updateProjectionMatrix();
      camera.position.copy(sphere.center).addScaledVector(dir, dist);
      controls.target.copy(sphere.center);
      controls.update();
    };
    fit(first);
    const views = { reset: first, top: new THREE.Vector3(0, 1, 0), front: new THREE.Vector3(0, 0.35, 1).normalize(), side: new THREE.Vector3(1, 0.35, 0).normalize() };
    for (const b of document.querySelectorAll("[data-view]")) b.addEventListener("click", () => {
      flight = null;
      for (const p of pins) { p.details.open = false; p.details.classList.remove("active"); }
      if (b.dataset.view === "reset") {
        const lm = document.getElementById("lmode");
        lm.value = "all"; lm.dispatchEvent(new Event("input"));
        dispatchEvent(new CustomEvent("redstack:select", { detail: null }));
      }
      fit(views[b.dataset.view]);
    });
    document.getElementById("full").addEventListener("click", () => document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen());
    // Layer cut-away: clipping planes in mesh space; pins and marks outside the cut are hidden
    const topPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
    const bottomPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let cut = { mode: "all", y: 0 };
    const inCut = (y) => cut.mode === "all" || (y <= cut.y && (cut.mode !== "only" || y >= cut.y));
    const applyCut = () => {
      topPlane.constant = cut.y + 1 + off.y + 0.002;
      bottomPlane.constant = -(cut.y + off.y) + 0.002;
      renderer.clippingPlanes = cut.mode === "all" ? [] : cut.mode === "only" ? [topPlane, bottomPlane] : [topPlane];
      for (const p of pins) p.label.visible = inCut(p.at[1]);
      for (const m of marks.children) m.visible = inCut(m.userData.y);
      for (const frame of frames3d.children) frame.visible = inCut(frame.userData.y);
    };
    addEventListener("redstack:layer", (e) => { cut = e.detail; applyCut(); });
    cut = { mode: document.getElementById("lmode").value, y: Number(document.getElementById("y").value) };
    applyCut();
    // Fly to a place: keep the viewing direction, come closer, mark the block for a moment
    const flash = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), new THREE.MeshBasicMaterial({ color: 0xe8590c, transparent: true, opacity: 0.45, depthTest: false }));
    flash.renderOrder = 20; flash.visible = false; scene.add(flash);
    let flight = null;
    window.redstackFocus = (at) => {
      if (pins.some((p) => p.at.join() === at.join())) {
        labels.domElement.hidden = false;
        document.getElementById("notes").checked = true;
      }
      if (model.guide || !inCut(at[1])) { const lm = document.getElementById("lmode"); if (lm.value === "all") lm.value = "upto"; document.getElementById("y").value = String(at[1]); lm.dispatchEvent(new Event("input")); }
      const target = blockCenter(at);
      const dir = camera.position.clone().sub(controls.target).normalize();
      const to = target.clone().addScaledVector(dir, Math.min(12, camera.position.distanceTo(controls.target)));
      flight = { t0: performance.now(), fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos: to, toTarget: target };
      flash.position.copy(target); flash.visible = true; setTimeout(() => { flash.visible = false; }, 2500);
      for (const p of pins) { const on = p.at.join() === at.join(); p.details.classList.toggle("active", on); p.details.open = on; }
      box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    const link = document.createElement("a");
    const updateLink = () => {
      const azimuth = THREE.MathUtils.radToDeg(controls.getAzimuthalAngle());
      const elevation = THREE.MathUtils.clamp(90 - THREE.MathUtils.radToDeg(controls.getPolarAngle()), -89.99, 89.99);
      const url = new URL(location.href);
      url.searchParams.set("camera", azimuth.toFixed(2) + "," + elevation.toFixed(2));
      url.hash = "figure";
      link.href = url.href;
    };
    controls.addEventListener("change", updateLink);
    updateLink();
    document.getElementById("figure").addEventListener("click", () => window.open(link.href, "_blank"));
    renderer.setAnimationLoop((now) => {
      if (flight) {
        const k = Math.min(1, (now - flight.t0) / 600), e = k * k * (3 - 2 * k);
        camera.position.lerpVectors(flight.fromPos, flight.toPos, e);
        controls.target.lerpVectors(flight.fromTarget, flight.toTarget, e);
        if (k === 1) flight = null;
      }
      controls.update();
      renderer.render(scene, camera);
      if (!box.hidden && !labels.domElement.hidden && !document.body.classList.contains("figure")) labels.render(scene, camera);
    });
  }, (e) => { document.body.classList.remove("figure"); window.redstackFail3d("the model could not be read (" + e + ")."); });
  document.getElementById("hl").addEventListener("input", (e) => { marks.visible = e.target.checked; });
}
</script>` : ""}
</body>
</html>
`;
}
