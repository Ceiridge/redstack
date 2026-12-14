# Security and dependencies

Many libraries in this space are small and maintained by individuals. Therefore:

## npm packages
- **Exact versions**, no `^`/`~` (`save-exact=true` in `.npmrc`).
- **Lockfile** (`pnpm-lock.yaml`) is committed; CI installs with `--frozen-lockfile`.
- **No install scripts**: `ignore-scripts=true` and `onlyBuiltDependencies: []` with `strictDepBuilds`. A package that needs scripts must be allowed explicitly.
- **Cool-down**: `minimumReleaseAge` = 7 days. Freshly published (possibly compromised) versions are not installed.
- **Updates only by hand**, after looking at the package diff. No automatic merges.
- As few dependencies as possible. At runtime currently only `nucleation`.

| Package | Version | Reason |
|---|---|---|
| nucleation | 0.14.1 | [Batch export, block comparison and 3D models](NUCLEATION.md) |
| typescript | 6.0.3 | build (dev) |
| @types/node | 22.20.5 | types (dev) |

## Git submodules
- `vendor/nucleation` uses `v0.14.1` (`113d18211e561e1d0144a6bdf3ab14d0e95fd9f3`). The npm package uses the same commit.
- `update = none`: not checked out on a normal clone. Only when needed (simulation build):
  `git -c submodule.vendor/nucleation.update=checkout submodule update --init vendor/nucleation`
- Take new commits only after reviewing the diff.

## GitHub Actions
- Pinned to commit SHAs, the tag is in a comment.
- Minimal permissions (`contents: read`), no credentials persisted on checkout.

## Test server
- Never in the repository. `packages/backend-fabric/scripts/server.mjs` downloads the files listed in `server-manifest.json` and refuses any file whose SHA-256 does not match.
- Upstream checksums: Java (Adoptium), server.jar (Mojang SHA-1), Carpet (Modrinth SHA-512). The Fabric launcher has no published checksum; its hash was recorded on first download (trust on first use). On first start it fetches Fabric Loader libraries from maven.fabricmc.net over HTTPS – not pinned by us.
- The server listens on 127.0.0.1 only, with a random RCON password. Mods are arbitrary Java code; running the server in a container without network access is planned (phase 3).
- Unreviewed mods (e.g. FarmBench) only in such a container.

## Game assets and browser libraries
- The 3D view uses Minecraft's client jar as resource pack: `pnpm assets` downloads it into `~/.cache/redstack` (URL, SHA-1 and SHA-256 pinned in `packages/nucleation/assets-manifest.json`). Mojang's assets are never committed.
- three.js `0.170.0` (MIT): `pnpm assets` also downloads its five files from jsDelivr into the cache (SHA-256 recorded at first download, pinned in the same manifest). The viewer embeds them, so a page with a 3D model works offline and where jsDelivr is blocked. Without them in the cache the page loads the same version from jsDelivr.

## Fabric client mod (`mods/market-capture`)
- Gradle wrapper pinned to Gradle 9.9.3 with `distributionSha256Sum` (checked against services.gradle.org).
- Exact versions, each at least 7 days old when chosen: Fabric Loom 1.19.6, Fabric Loader 0.19.5, Fabric API 0.155.2+26.1.2.
- `gradle/verification-metadata.xml` pins the SHA-256 of every artifact the build uses (169, recorded on first build: trust on first use). A changed artifact fails the build.
- Build: `cd mods/market-capture && ./gradlew build` with a JDK 25 (`JAVA_HOME`).

## Mechanics dump mod (`mods/mechanics-dump`)
- No Gradle, no Loom, no Fabric API and no downloads. `scripts/mechanics-dump.mjs` compiles the mod with the JDK's `javac` against the jars in the test server's `libraries/` and its game jar. The checksums of these jars are pinned in `server-manifest.json`, except Fabric Loader, Mixin and ASM, which the Fabric launcher fetches over HTTPS (see "Test server" above).
- The mod runs only on a throwaway server in `out/mechanics-dump/run`. That server listens on 127.0.0.1 on a free port, with RCON, query and status off, and stops after the dump. It is a dev tool, not for a real server.

## Secrets
- API keys and RCON passwords only in `.env` (in `.gitignore`). Template: `.env.example`.
