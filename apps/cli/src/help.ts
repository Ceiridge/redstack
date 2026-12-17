import { parseArgs } from "node:util";

const text = (hint: string, short?: string) => ({ type: "string" as const, hint, ...(short && { short }) });
const flag = (hint: string, short?: string) => ({ type: "boolean" as const, hint, ...(short && { short }) });

const options = {
  help: flag("Show help for this command.", "h"),
  out: text("Output file or report directory.", "o"),
  backend: text("fabric, horizon or mc-tick.", "b"),
  json: flag("Print machine-readable output.", "j"),
  list: flag("List tests without running them."),
  align: flag("Infer a translation before comparing. Keep the orientation."),
  format: text("litematic or schem. Defaults to the output extension."),
  "data-version": text("Minecraft data version, e.g. 4790 for 26.1.2."),
  rotation: text("SVG rotation in quarter turns (0–3)."),
  title: text("Title for the SVG plan."),
  "no-3d": flag("Write an HTML viewer without a 3D model."),
  settle: flag("Let Fabric update water and redstone before export."),
  palette: text("deepslate, timber, quartz or none (omit for a plain release)."),
  decor: flag("Add matching trim and lighting."),
  prices: text("Item prices in JSON."),
  reuse: flag("Reuse a matching verified test during development."),
  "cache-env": text("Exact server setup ID for --reuse on Fabric or Horizon."),
  probe: text("Map a stage to a short test, e.g. transfer=short."),
  rate: text("Required items per hour."),
  distance: text("Horizontal distance in blocks."),
  rise: text("Vertical offset. Use --rise=-2 for a descent."),
  "max-lanes": text("Maximum parallel transport lanes."),
  profile: text("Server preset or profile JSON."),
  origin: text("Build origin x,y,z."),
  afk: text("Player position x,y,z."),
  "server-dir": text("Local Fabric directory for restart tests or settlement."),
  parallel: text("Number of Horizon pool workers."),
  converge: flag("Stop after the measured rate stabilizes."),
  fee: text("Fraction lost to fees, e.g. 0.05."),
  "ms-per-tick": text("Measured server time in milliseconds per tick."),
  report: text("Test report for the viewer or the measured discovery reference."),
  baseline: text("Compare --report against an earlier report."),
  market: text("Price sheet in CSV format."),
  stations: text("Processor counts and player minutes/h, e.g. smoking=20,crafting=2,player=60 or auto (64 each, no hand work)."),
  modules: text("Maximum assemblies at one site (default one for operations, auto for new builds)."),
  assume: text("What-if purchases before tax: kelp=47@57600,coal_block=925@720."),
  sell: text("What-if order sales, e.g. totem_of_undying=18500@120."),
  switches: flag("Re-optimize price and demand thresholds for all selected limited sales (default: --sell items)."),
  "visit-minutes": text("Extra minutes of effort per farm visit in the build score (default 0)."),
  share: text("Accessible fraction of measured order flow, above 0 to 1."),
  uptime: text("Productive fraction of wall time, above 0 to 1."),
  capital: text("Cash for inputs over the whole --hours window, before any sales."),
  stacks: text("Maximum input plus output stack equivalents handled per real hour."),
  capture: text("Order capture (.jsonl) for finite crafting and manual opportunities."),
  previous: text("Earlier complete scan. With --capture, also check flow at or above each quoted order price."),
  ideas: flag("Search harvest principles and processing without resolving layouts. Optional designs supply additional inputs."),
  lifetime: text("Hours before the opportunity ends, including construction (default 24)."),
  "build-speed": text("Estimated block placements per hour (default 1200)."),
  "block-cost": text("Estimated average cost per placement (default 0, owned materials)."),
  "space-scale": text("Volume in cubic blocks for one unit of space penalty (default 50000)."),
  "stack-scale": text("Stacks per hour for one unit of handling penalty (default 1000)."),
  shared: flag("Allow recipe changes on the same machine without setup time."),
  units: text("Maximum source units per design study (default 1)."),
  recovery: text("Collected fraction of theoretical drops, above 0 to 1 (default 0.9 with --ideas, otherwise 1)."),
  hours: text("Hours between storage visits (default 1)."),
  against: text("Compare a built farm at its own modeled delivery."),
  supply: text("Use one built supplier to feed a compatible crop, e.g. compact-moss."),
  kills: text("Observed kills per hour at one site, e.g. creeper=300,skeleton=120."),
  "hand-actions": text("Maximum player harvest actions per hour at this site."),
  stock: text("Initial inventory by port, as port=count,port=count."),
  swaps: text("Box swaps per run, within installed storage capacity."),
  repeats: text("Independent runs per generated test (default 3)."),
  buy: text("Only buy these inputs (comma-separated IDs), or none."),
  top: flag("Include limited buy orders."),
  density: flag("Rank by hourly operating profit per cubic block of the full bounding box."),
  automatic: flag("Exclude conversions or harvests with required player actions."),
  all: flag("Include all candidates."),
  trading: flag("Include villager trades at base prices."),
  limit: text("Limit the number of results or trials."),
  item: text("Minecraft item ID."),
  "min-rate": text("Minimum output per hour."),
  "max-footprint": text("Maximum floor area."),
  "max-blocks": text("Maximum number of blocks."),
  "max-frames": text("Maximum number of item frames."),
  "max-mspt": text("Maximum server milliseconds per tick."),
  rank: text("Rank by rate, footprint, mspt or efficiency."),
  at: text("Comma-separated game ticks to inspect."),
  ticks: text("Duration in game ticks (72,000 per hour)."),
  tolerance: text("Allowed relative deviation, e.g. 0.02."),
  scenarios: text("Override the test module."),
  fixed: text("Comma-separated component IDs to keep in place."),
  static: flag("Use static checks without a game server."),
};

export function parseCli(args: string[]) {
  return parseArgs({ args, options, allowPositionals: true });
}
export type Options = ReturnType<typeof parseCli>["values"];

type Key = keyof typeof options;
const look = ["palette", "decor"] as const;
const view = ["report", "baseline", "rotation", "title", "no-3d"] as const;
const build = ["out", "format", "data-version", "settle", "server-dir", ...look] as const;
const cost = ["prices", "market", "fee", "top", "json"] as const;
const game = ["backend", "server-dir", "out"] as const;
function command(group: string, args: string, description: string, example: string, ...flags: Key[]) {
  return { group, args, description, example, flags };
}

export const commands = {
  list: command("Explore", "[module]", "List examples or the tests in one module.", "list hub", "json"),
  catalog: command("Explore", "[list|search|show|transport] [terms...]", "Find parts and size transport lines.", "catalog transport --rate 18000 --distance 12 --rise 4", "profile", "rate", "distance", "rise", "item", "max-lanes", "max-blocks", "json"),
  inspect: command("Explore", "<file.litematic|file.schem>", "Check an existing schematic.", "inspect out/cactus-farm.litematic -o out/inspect.html", "out", ...view, "json"),
  diff: command("Explore", "<before> <after>", "Locate block, inventory and frame changes.", "diff name-tag-hub-1 name-tag-hub-2", "align", "limit", "json"),
  interfaces: command("Explore", "<design>", "Print installed ports, controls and stock as JSON.", "interfaces hub", "json"),
  check: command("Design", "<design>", "Check space, wiring, states and flow.", "check hub", ...look, "json"),
  preflight: command("Design", "<design>", "Check server settings and AFK coverage.", "preflight hub --profile donutGuess --origin=0,100,-16", "profile", "origin", "afk", "json"),
  flow: command("Design", "<design>", "Find bottlenecks and estimate hourly output.", "flow cactus-farm", ...look, "json"),
  simulate: command("Design", "<design|model.json> --ticks n", "Simulate recipes, queues, delays and losses.", "simulate cactus-farm --ticks 72000", "ticks", "stock", "json"),
  compare: command("Design", "<design|all> [designs...]", "Compare size, output and cost.", "compare all craft:golden_apple --density --top", ...look, ...cost, "density"),
  test: command("Test", "<module> [tests...] | <test>", "Run game scenarios or logic benches.", "test hopper-line-throughput -b mc-tick", ...game, "list", "parallel", "converge", "reuse", "cache-env", "json"),
  stress: command("Test", "<design> [tests...]", "Generate and run probes for installed transport.", "stress hub --list", ...game, "list", "repeats", "swaps", "json"),
  probe: command("Test", "<module> <tests...>", "Sample blocks and items at specific ticks.", "probe scenarios hopper-line-throughput --at 0,40", "at", "json"),
  repair: command("Test", "<module> <test> [alternatives...]", "Isolate failures and retest a proposed fix.", "repair scenarios hopper-line-throughput -b mc-tick", ...game, "probe", "limit", "json"),
  "compare-reports": command("Test", "<before.json> <after.json>", "Find regressions between two game runs.", "compare-reports old.json new.json --tolerance 0.02", "tolerance", "json"),
  search: command("Optimize", "<module> [tests...] --item id", "Rank variants against constraints.", "search smoker-search --all --item minecraft:dried_kelp_block --static", ...game, "all", "item", "static", "min-rate", "max-footprint", "max-blocks", "max-frames", "max-mspt", "rank", "limit", "json"),
  shrink: command("Optimize", "<module> <test>", "Test which blocks can go.", "shrink scenarios hopper-line-throughput -b mc-tick", ...game, "ticks", "tolerance", "all"),
  trim: command("Optimize", "<module> <test> [tests...]", "Shorten routes and retest lower-cost builds.", "trim scenarios hopper-line-throughput -b mc-tick --limit 4", ...game, "limit", "tolerance", "prices", "static", "json"),
  squeeze: command("Optimize", "<module> <tests...>", "Move components closer together.", "squeeze station pumpkin-carving-station --static", ...game, "fixed", "static", "tolerance"),
  economy: command("Optimize", "<design>", "Estimate costs, profit and break-even time.", "economy hub", ...look, ...cost, "ms-per-tick"),
  market: command("Optimize", "<coverage|sheet|import|snapshots|values|crafts|chains|item> [args...]", "Audit game data or value recipe chains.", "market coverage", "market", "out", "top", "automatic", "all", "trading", "limit", "json"),
  discover: command("Optimize", "[source|list]", "Rank harvest mechanisms and size processing before designing a farm.", "discover --units 840 --item paper --top", ...cost, "stations", "item", "min-rate", "buy", "units", "recovery", "hours", "against", "supply", "kills", "limit", "out", "report", "automatic", "hand-actions", "assume", "sell"),
  find: command("Optimize", "[designs...]", "Search a single AFK site, processing businesses and short order opportunities.", "find --hours 5 --assume kelp=47@57600,coal_block=925@720", "market", "modules", "stations", "units", "recovery", "share", "uptime", "capital", "stacks", "hours", "assume", "sell", "switches", "capture", "previous", "lifetime", "build-speed", "block-cost", "space-scale", "stack-scale", "visit-minutes", "ideas", "limit", "json", "out"),
  profit: command("Optimize", "<design> [designs...] | --all", "Choose one farm and its processing steps together.", "profit --all --top", ...cost, "all", "stations", "item", "min-rate", "buy", "shared"),
  optimize: command("Optimize", "<plan.json>", "Allocate farms to AFK sites.", "optimize plan.json", "json"),
  all: command("Export", "<design>", "Check, model and write a schematic and viewer.", "all hub", ...build, "report", "baseline", "no-3d", "json"),
  build: command("Export", "<design>", "Write a schematic.", "build cactus-farm -o out/cactus.schem", ...build),
  render: command("Export", "<design>", "Write an HTML viewer or SVG plan.", "render station", "out", ...view, ...look, "settle", "server-dir"),
  release: command("Export", "<design> [tests...]", "Check, export, replay and report.", "release hub --settle --data-version 4790 --server-dir ../redstack-server", ...game, "data-version", "settle", ...look, "scenarios", "ticks", "no-3d", "json"),
};
export type Command = keyof typeof commands;

export function isCommand(name: string): name is Command {
  return Object.hasOwn(commands, name);
}

export function help(name?: Command) {
  if (name) {
    const c = commands[name];
    const flags = c.flags.map(k => {
      const option = options[k];
      const label = `${option.short ? `-${option.short}, ` : "    "}--${k}${option.type === "string" ? " <value>" : ""}`;
      return `  ${label.padEnd(30)}${option.hint}`;
    });
    const notes = {
      discover: "Use discover list for units and evidence. Results are design targets. Use --against to compare a built module. -o writes a JSON design brief.",
      find: "Uses all production examples by default. Stations are additional to built designs. --units adds an automatic harvest study. --capture checks one-off orders separately.",
      test: "Use list <module> to see its test names. Try test craft:shears production for a generated line.",
      catalog: "Try catalog search shulker, catalog show HopperLine or catalog transport [loose|inventory|any] [loose|inventory|any].",
      profit: "Default: one crafter, furnace, smoker, blast furnace, composter and brewing stand. --item limits sales to one product. CSV purchases require measured order volume.",
      diff: "Compare designs or .litematic and .schem files. Coordinates refer to the second build. Use --json for all edits.",
      release: "Use --settle for a strict replay of the actual file. A release always runs fresh tests.",
    };
    return [`redstack ${name} ${c.args}`, c.description, "", `  pnpm redstack ${c.example}`, "",
      ...flags, "", name in notes ? notes[name as keyof typeof notes] : "Use an example name or a file path. Append #export for a named design."].join("\n");
  }
  const lines = ["redstack <command> [target] [options]", "", "Try: pnpm redstack all cactus-farm    → out/cactus-farm.html + .litematic"];
  let group = "";
  for (const [key, c] of Object.entries(commands)) {
    if (group !== c.group) lines.push("", group = c.group);
    lines.push(`  ${key.padEnd(18)}${c.description}`);
  }
  return [...lines, "", "Targets: hub, station, sugar-cane-shuttle#packed or a path such as examples/dist/cactus-farm.js.",
    "Use 'redstack list' for examples and 'redstack <command> --help' for options."].join("\n");
}
