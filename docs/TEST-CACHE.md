# Reuse a passing scenario during development

`redstack test` runs fresh by default. Use `--reuse` on **both** runs to save a pass and use it again.
For example, you can edit the operator notes without repeating a long game test.

```sh
pnpm build
pnpm redstack test examples/dist/scenarios.js hopper-line-throughput --backend mc-tick --reuse
```

Rebuild after each edit. Repeat the test command with the same report directory (`-o`, default `out/reports`).
On a hit the CLI prints `REUSED` with the original start time.
With `--json` the console report has `"reused": true`.
The original `*.report.json` keeps its timestamps and all samples.
Reused rates and server timings come from the original run. For new evidence or another random sample, omit `--reuse`.

## Identify the test environment

For mc-tick the CLI hashes the native binary. If you set `REDSTACK_MCTICK`, use an absolute path.

For Fabric and Horizon, supply `--cache-env` with a nonempty ID.
The CLI cannot read the full server setup through RCON.
Use an ID for the exact server build and test world. Include the mods and settings.
If any of these inputs change, change the ID. For a pool, this applies to every member.
If you cannot identify the setup, omit both flags.

```sh
pnpm test:game hopper-line-throughput --backend fabric --reuse --cache-env lab-26.3-r7
```

## When the CLI runs fresh

The CLI checks backend support before it looks for a pass.
It compares the **whole resolved build**. A block outside the measured path can redirect water or relay a redstone update.
Even the order of placement can change the result.

The cache key covers:

- Every block and its position, state and block entity data. This includes inventory slots and decoration.
- Item frames, reserved cells and the full component tree with ports and rates.
- The game version and environment. The CLI ignores only environment notes and the component fields `notes` and `locatedNotes`.
- The whole scenario after `--converge` takes effect. The key covers the world and placement mode. It also covers ordered actions and feeds, service phases, sample intervals and expectations.
- The backend and its settings. Each pool member has its own RCON endpoint. Passwords stay out of the key.
- The cache version and Node runtime. The CLI also hashes the compiled runner, backend, core, flow model and test code.

Only complete passes with expectations can enter the cache. The CLI checks the recorded expectations again before reuse.
It bypasses measurements without expectations and scenarios with inputs it cannot represent, such as a placement function.
The CLI always bypasses the cache for chunk reloads and server restarts. This includes actions in either service phase.
Logic benches and `release` always run fresh.

The CLI keeps one SHA-256 checksum per report in `<report-directory>/.test-cache/`.
The checksum binds the report to the cache key. A missing file or a mismatch forces a fresh run.
A later failure replaces the report and invalidates the old pass.
To clear the cache and keep the reports, delete `.test-cache/`.
