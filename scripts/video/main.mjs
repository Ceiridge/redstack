import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxWasher } from "./box-washer.mjs";
import { withRecording } from "./record.mjs";
import { render } from "./render.mjs";
import { root } from "./runtime.mjs";

const tutorials = new Map([["box-washer", boxWasher]]);
const [name, ...extra] = process.argv.slice(2);
const make = tutorials.get(name);
if (!make || extra.length) throw new Error(`Usage: pnpm video <${[...tutorials.keys()].join("|")}>`);

const output = join(root, "out/video", name);
const origin = [8, 100, 8];
const { scenario, plan } = make(origin);
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "timeline.json"), JSON.stringify(plan, null, 2));
await withRecording(scenario, output, origin, replay => render(output, replay, plan));
