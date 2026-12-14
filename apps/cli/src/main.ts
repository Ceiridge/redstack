#!/usr/bin/env node
import { existsSync } from "node:fs";
import { commands, help, isCommand, parseCli } from "./help.js";
import { listExamples, targets } from "./targets.js";

async function main(args: string[]) {
  const { positionals, values } = parseCli(args);
  const [action, input, ...argsAfterTarget] = positionals;
  const cmd = action === "help" ? input : action;
  if (!cmd) return console.log(help());
  if (!isCommand(cmd)) throw new Error(`Unknown command "${cmd}". Use "redstack --help" to see the commands.`);
  if (action === "help" || values.help) return console.log(help(cmd));
  const spec = commands[cmd];
  for (const option of Object.keys(values)) {
    if (!spec.flags.some(k => k === option)) throw new Error(`Use "redstack ${cmd} --help" for options. This command does not use --${option}.`);
  }
  if (cmd === "list" && !input) return listExamples(values.json);
  if (cmd === "profit" && values.all && input) throw new Error("Choose explicit designs or use --all for the production examples.");
  const name = input ?? (cmd === "discover" || cmd === "find" || cmd === "profit" && values.all ? "all" : cmd === "catalog" ? "list" : cmd === "test" && values.list ? "scenarios" : undefined);
  if (!name) throw new Error(help(cmd));
  if (["discover", "check", "flow", "build", "render", "all", "interfaces", "preflight", "simulate", "economy", "optimize", "inspect", "list"].includes(cmd) && argsAfterTarget.length) {
    throw new Error(`Unexpected argument "${argsAfterTarget[0]}". Use "redstack ${cmd} --help".`);
  }
  if (values.rotation !== undefined && !/^[0-3]$/.test(values.rotation)) throw new Error("Choose --rotation 0, 1, 2 or 3.");
  if (values["data-version"] !== undefined && !/^[1-9]\d*$/.test(values["data-version"])) throw new Error("Use a positive integer for --data-version.");
  if ((values.settle || spec.flags.includes("backend") || cmd === "probe") && existsSync(".env")) process.loadEnvFile();
  const { target, rest } = await targets(cmd, name, argsAfterTarget, values);
  const { run } = await import("./commands.js");
  await run(cmd, target, rest, values);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
