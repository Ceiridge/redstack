# Record an Operate tutorial

Run this command from the repository root:

```sh
pnpm video box-washer
```

Open `out/video/box-washer/operate.mp4`. The video shows the lever, the player's aim, the wash cycle and the output chest.
The first tutorial has English captions and no audio.

## What you need

- An x64 desktop with OpenGL. The client renders in a hidden window and still needs a graphics driver.
- JDK 25 with `javac` and `jar` on `PATH`. The client uses the test server's Java runtime.
- FFmpeg with the `ass` filter and `libx264`.
- A [Redstack test server](../packages/backend-fabric/README.md) at `../redstack-server` or `REDSTACK_SERVER_DIR`.
  Start it once to install the Fabric libraries. Then stop it.
  The Linux setup script installs a Linux JRE. On Windows, use a Windows Java 25 runtime at `jre/bin/java.exe`.

The first run downloads the client files and mods. To reuse local Minecraft assets, set `REDSTACK_ASSETS_DIR` to the directory that contains `objects`.
Redstack checks the files against the [pinned manifests](../scripts/video/manifest.json) before use.

## How to check a run

1. Read `report.json`. For this batch, the output chest must contain 16 plain boxes. The hopper line must be empty.
2. Check `server.log` for the recording. See `client.log` for the replay length and the mouse checks.
3. Compare `timeline.json` with the video. Check both lever changes, the crosshair and the open chest.

Redstack starts a temporary local Fabric server. Carpet operates the farm at 20 ticks per second.
[ServerReplay](https://modrinth.com/mod/server-replay/version/ly1yAeRN) records the chunks around the player and the farm.
Redstack stops the server before it opens the replay.

The [client helper](../mods/video/src/Offscreen.java) tells SDL to create a hidden window that cannot take focus.
It blocks mouse capture and cursor movement in Minecraft and Flashback.
On each client tick, [the export job](../mods/video/src/Director.java) checks the window and mouse state.
If the window takes focus or grabs the mouse, the job stops.

The helper checks for the player and the last shot.
It gives [Flashback](https://modrinth.com/mod/flashback/version/U1mfuj15) the camera positions and saves the editor state in `camera.json`.
Flashback exports lossless frames. FFmpeg adds `operate.ass` and encodes the MP4.
Redstack checks the frame sequence and decodes the video before it replaces the previous MP4.
It removes the temporary world, replay, client and frames after the run.

If the Windows client crashes with `0xC0000005`, Redstack retries once with the same replay.
See `client-retry.log` for the second run. A failed replay or mouse check stops the export without a retry.

## Add a farm

1. Write a short scenario like [`demonstration()`](../examples/src/box-washer.ts). Include startup, shutdown and an exact output check.
   Use one run without service, chunk reloads or restarts. Add `wait` actions to give viewers time to read.
2. Create a shot list like [`box-washer.mjs`](../scripts/video/box-washer.mjs). Register it in [`main.mjs`](../scripts/video/main.mjs).
   Each `label` selects one link in the root Operate guide. `focus` is relative to that block.
   `from` and `to` are eye positions relative to the focus. For `aim: true`, Redstack follows the first `hold-use` click.
   Write the short caption in `text`. The heading defaults to the Operate step title.
3. Set `end` to the first replay tick after each shot. The first shot starts at tick 5.
4. Run `pnpm test`. Then record the farm and check the view from each camera.
