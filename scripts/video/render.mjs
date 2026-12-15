import { execFileSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, delimiter, join } from "node:path";
import { clientRuntime, manifest, root, serverDir } from "./runtime.mjs";
import { finish } from "./captions.mjs";

// Use a clean game directory, with no user worlds, settings, launcher credentials or third-party mods.
export async function render(output, replay, plan) {
  const runtime = await clientRuntime();
  const log = join(output, "client.log");
  await runClient(async attempt => {
    const file = attempt === 1 ? log : join(output, "client-retry.log");
    await exportFrames(output, replay, plan, runtime, file);
  });
}

// Two Windows clients exited with STATUS_ACCESS_VIOLATION, one at startup and one during export.
// Retry only this native crash. Keep the same verified replay but start with a clean game directory.
export async function runClient(run) {
  try {
    await run(1);
  } catch (error) {
    if (error.cause?.status !== 0xc0000005) throw error;
    console.warn(`${error.message} Retrying the Windows client once. See client-retry.log.`);
    await run(2);
  }
}

async function exportFrames(output, replay, plan, { assets, index, jars, mods }, log) {
  const dir = mkdtempSync(join(output, "client-"));
  const src = join(root, "mods/video/src");
  try {
    mkdirSync(join(dir, "mods"));
    mkdirSync(join(dir, "classes"));
    for (const file of mods) copyFileSync(file, join(dir, "mods", basename(file)));
    const tools = { cwd: dir, windowsHide: true };
    execFileSync("jar", ["xf", mods[0], "META-INF/jars"], tools);
    const api = readdirSync(join(dir, "META-INF/jars")).filter(s => /^fabric-(api-base|lifecycle-events-v1)-/.test(s))
      .map(s => join(dir, "META-INF/jars", s));
    const argfile = (args) => {
      writeFileSync(join(dir, "args.txt"), args.map(arg => JSON.stringify(arg)).join("\n"));
      return ["@args.txt"];
    };
    execFileSync("javac", argfile(["-proc:none", "-cp", [...jars, ...api, mods[1]].join(delimiter),
      "-d", "classes", join(src, "Director.java"), join(src, "Offscreen.java")]), { ...tools, stdio: "inherit" });
    for (const file of ["fabric.mod.json", "redstack-video.mixins.json"]) copyFileSync(join(src, file), join(dir, "classes", file));
    execFileSync("jar", ["cf", "mods/director.jar", "-C", "classes", "."], tools);
    writeFileSync(join(dir, "options.txt"), [
      "onboardAccessibility:false", "pauseOnLostFocus:false", "renderDistance:5", "simulationDistance:5",
      "enableVsync:false", "musicVolume:0.0", "soundCategory_master:0.0", "bobView:false", "gamma:1.0", "",
    ].join("\n"));
    const args = ["-Xmx4G", "-XX:ActiveProcessorCount=4", `-XX:ErrorFile=${log}.fatal`, "--enable-native-access=ALL-UNNAMED",
      `-Dredstack.take=${output}`, `-Dredstack.replay=${replay}`,
      "-cp", jars.join(delimiter), "net.fabricmc.loader.impl.launch.knot.KnotClient",
      "--gameDir", dir, "--assetsDir", assets, "--assetIndex", index, "--version", manifest.minecraft,
      "--username", "Director", "--uuid", "abcde000000040008000000000000000", "--accessToken", "0",
      "--width", "960", "--height", "540", "--disableMultiplayer", "--disableChat"];
    mkdirSync(join(dir, "frames"));
    const fd = openSync(log, "w");
    try {
      execFileSync(join(serverDir, "jre/bin/java"), argfile(args), { ...tools, stdio: ["ignore", fd, fd], timeout: 600_000 });
      if (!existsSync(join(dir, "export.done"))) throw new Error("Missing export receipt.");
    } catch (cause) {
      throw new Error(`Flashback failed. See ${log}`, { cause });
    } finally { closeSync(fd); }
    finish(output, dir, plan);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}
