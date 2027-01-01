# @hot-updater/server

## 1.3.0

### Minor Changes

- fd519a4: Compress bsdiff patches with Brotli (`bsdiff-brotli`, 4 MB sliding window `lgwin=22`, `quality=11`) instead of bzip2, cutting patch decompression time 5–7x on a single thread while shrinking incremental OTA patch transfer sizes by ~20% and keeping mobile decoder memory low.
  - `@hot-updater/bsdiff`: Drop `bzip2` from `hdiff.wasm` (shrinking the WASM binary from ~122 KB to ~23 KB), tune bsdiff diff-extension and suffix-search tie-breaking for Hermes bytecode incremental OTAs while staying 100% standard `ENDSLEY/BSDIFF43`, and compress patches with Brotli (`lgwin=22`, `quality=11`).
  - `hot-updater` & `@hot-updater/server`: Publish single-format `.bsdiff.br` patches and serve `"bsdiff-brotli"` for `.bsdiff.br` rows while continuing to serve `"bsdiff"` for existing `.bsdiff` patches with no database schema migration.
  - `@hot-updater/native-core` & `@hot-updater/react-native`: Decompress `"bsdiff-brotli"` patches using the existing Android (`BrotliInputStream`) and Apple (`COMPRESSION_BROTLI`) decoders while keeping legacy `"bsdiff"` (bzip2) support and full-file fallback intact. Older v1.2 native binaries ignore `"bsdiff-brotli"` and fall back cleanly to downloading the full JS bundle.

  Based on the native decompression prototype and benchmarks by @HealGaren (#2173).

### Patch Changes

- Updated dependencies [fd519a4]
  - @hot-updater/protocol@1.3.0
  - @hot-updater/plugin-insights@1.3.0
  - @hot-updater/plugin-core@1.3.0
  - @hot-updater/plugin-remote-config@1.3.0
  - @hot-updater/plugin-api-keys@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/protocol@1.2.15
  - @hot-updater/plugin-api-keys@1.2.15
  - @hot-updater/plugin-insights@1.2.15
  - @hot-updater/plugin-core@1.2.15
  - @hot-updater/plugin-remote-config@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/protocol@1.2.14
  - @hot-updater/plugin-api-keys@1.2.14
  - @hot-updater/plugin-insights@1.2.14
  - @hot-updater/plugin-core@1.2.14
  - @hot-updater/plugin-remote-config@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/protocol@1.2.13
  - @hot-updater/plugin-api-keys@1.2.13
  - @hot-updater/plugin-insights@1.2.13
  - @hot-updater/plugin-core@1.2.13
  - @hot-updater/plugin-remote-config@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/plugin-insights@1.2.12
  - @hot-updater/plugin-core@1.2.12
  - @hot-updater/plugin-remote-config@1.2.12
  - @hot-updater/plugin-api-keys@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/protocol@1.2.11
  - @hot-updater/plugin-api-keys@1.2.11
  - @hot-updater/plugin-insights@1.2.11
  - @hot-updater/plugin-core@1.2.11
  - @hot-updater/plugin-remote-config@1.2.11

## 1.2.10

### Patch Changes

- Updated dependencies [ab31395]
  - @hot-updater/plugin-core@1.2.10
  - @hot-updater/plugin-api-keys@1.2.10
  - @hot-updater/plugin-insights@1.2.10
  - @hot-updater/plugin-remote-config@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-core@1.2.9
  - @hot-updater/plugin-remote-config@1.2.9
  - @hot-updater/plugin-api-keys@1.2.9
  - @hot-updater/plugin-insights@1.2.9
  - @hot-updater/protocol@1.2.9

## 1.2.8

### Patch Changes

- 426eee3: Prevent Insights storage exhaustion across all providers (#2138) and classify definite database rejections during deploy with unreferenced bundle cleanup (#2139):
  - **Insights storage protection (#2138):**
    - Lower default raw Insights event retention (`retention.rawDays`) from 90 days to 30 days (daily rollups remain 400 days) and default `httpResponse` capture to `"errors"` on both server and client plugins.
    - Fix full-day SQLite/PostgreSQL pruning scans (`pruneStatements`) and bounded backlog draining so pruning stays fast even with large expired backlogs.
    - Add cross-provider `DatabaseStorageFullError` classification (`POST /events` sheds with `204` + `X-Hot-Updater-Insights-Dropped`, admin writes surface HTTP `507 DATABASE_STORAGE_FULL`) and passive 92% D1 headroom protection via `meta.size_after`.
    - Expose `HOT_UPDATER_INSIGHTS_RAW_DAYS`, `HOT_UPDATER_INSIGHTS_DAILY_DAYS`, `HOT_UPDATER_INSIGHTS_HTTP_RESPONSE`, and `HOT_UPDATER_D1_MAX_BYTES` on managed servers, add `hot-updater insights prune`, and report passive D1 size warnings in `hot-updater doctor`.
  - **Definite D1/SQL write rejection & deploy cleanup (#2139):**
    - Classify definite client-side D1 HTTP 4xx rejections (`400`, `401`, `403`, `404`, `405`, `413`, `414`, `415`, `422`), deterministic SQLite/D1/SQL write rejections, and storage-full rejections as `DatabaseTransactionError` (with `DatabaseStorageFullError extends DatabaseTransactionError`) instead of `DatabaseAmbiguousCommitError`. Timeouts, network failures, `408`/`409`/`429`/`499`/`5xx`, D1 overload/timeout/reset envelopes (including code `7429`), and transient D1 errors remain `DatabaseAmbiguousCommitError`.
    - Disable automatic Cloudflare SDK retries on D1 REST write batches (`maxRetries: 0`) so timed-out writes are never resent blindly.
    - Propagate `DATABASE_TRANSACTION_REJECTED` over self-hosted admin routes (`standalone`).
    - Automatically delete newly uploaded per-bundle objects (`bundle.tar.br`, `manifest.json`) — never shared `/assets/*` — when a `deploy` commit is definitely rejected or exits before commit, and list any remaining URIs if deletion fails.

  ### Upgrade Notes & Cautions
  1. **Preserve 31–90 day raw Insights events BEFORE upgrading the CLI or server:** No database schema migration is required, but default raw retention (`retention.rawDays`) is lowered from **90 days → 30 days** (`bundle_events` and hourly rollups; daily rollups and `bundle_event_heads` stay at 400 days). Because direct-database CLI commands (`hot-updater deploy`, `channel`, `bundle delete`) run retention in-process using `hot-updater.config.ts`, **both** CLI writes and server writes apply this default. If you must keep 31–90 days of raw events, configure **both** `insights({ retention: { rawDays: ... } })` in `hot-updater.config.ts` **and** `HOT_UPDATER_INSIGHTS_RAW_DAYS` on managed servers **before** upgrading the CLI or deploying the server.
  2. **Redeploy your server/Worker alongside the CLI (and migrate any manual `dist/index.js` edits):** Upgrading only the CLI applies the 30-day retention default on direct-DB CLI writes, but you must redeploy the server/Worker to activate server-side `POST /events` storage-full shedding (`204`), `httpResponse: "errors"` stripping, passive D1 92% headroom protection, and `DATABASE_STORAGE_FULL` (507) / `DATABASE_TRANSACTION_REJECTED` admin responses. If you previously hand-edited a managed Cloudflare Worker bundle to change retention, move those values to `HOT_UPDATER_INSIGHTS_RAW_DAYS` / `HOT_UPDATER_INSIGHTS_DAILY_DAYS` / `HOT_UPDATER_INSIGHTS_HTTP_RESPONSE` before regenerating/upgrading so future upgrades preserve them. Cloudflare Workers **Free** plan users (500 MB D1 cap) should set `HOT_UPDATER_D1_MAX_BYTES=500000000` (default is `10000000000` for the 10 GB Workers Paid cap).
  3. **Recovering an already-full database:** On Supabase databases locked in disk-quota read-only mode (`25006`), temporarily lift read-only mode in the Supabase Dashboard first (`DELETE` also fails while read-only is active). Then run `npx hot-updater insights prune --raw-days 14` (or `--raw-days 30`) to reclaim space before deploying releases. On SQLite/D1, `DELETE` returns freed pages to SQLite's internal freelist rather than always immediately shrinking reported `size_after`; subsequent writes reuse those freed pages.
  4. **Behavior changes for `httpResponse` and CI error handling:** `httpResponse` capture now defaults to `"errors"` (`UPDATE_FAILED` only) instead of `"all"`; set `httpResponse: "all"` on both server and client (or `HOT_UPDATER_INSIGHTS_HTTP_RESPONSE=all`) if you require `2xx` HTTP response bodies. Programmatic callers (`core.deploy()` / `db.transaction()`) now receive `DatabaseTransactionError` / `DatabaseStorageFullError` instead of `DatabaseAmbiguousCommitError` on definite D1 4xx and quota rejections; CLI `hot-updater deploy` logs the rejection message directly (without `"The commit outcome is unknown."`), deletes newly uploaded per-bundle objects, and exits with code 1. Update any CI log/error checks that looked for `"DatabaseAmbiguousCommitError"` or `"The commit outcome is unknown."`.

- Updated dependencies [426eee3]
  - @hot-updater/plugin-core@1.2.8
  - @hot-updater/plugin-insights@1.2.8
  - @hot-updater/plugin-api-keys@1.2.8
  - @hot-updater/plugin-remote-config@1.2.8
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/protocol@1.2.7
  - @hot-updater/plugin-api-keys@1.2.7
  - @hot-updater/plugin-insights@1.2.7
  - @hot-updater/plugin-core@1.2.7
  - @hot-updater/plugin-remote-config@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/plugin-insights@1.2.6
  - @hot-updater/plugin-core@1.2.6
  - @hot-updater/plugin-remote-config@1.2.6
  - @hot-updater/plugin-api-keys@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/plugin-insights@1.2.5
  - @hot-updater/plugin-core@1.2.5
  - @hot-updater/plugin-remote-config@1.2.5
  - @hot-updater/plugin-api-keys@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/protocol@1.2.4
  - @hot-updater/plugin-api-keys@1.2.4
  - @hot-updater/plugin-insights@1.2.4
  - @hot-updater/plugin-core@1.2.4
  - @hot-updater/plugin-remote-config@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/protocol@1.2.3
  - @hot-updater/plugin-api-keys@1.2.3
  - @hot-updater/plugin-insights@1.2.3
  - @hot-updater/plugin-core@1.2.3
  - @hot-updater/plugin-remote-config@1.2.3

## 1.2.2

### Patch Changes

- 1a83853: On Cloudflare Workers, a client that disconnects mid-request no longer makes later requests in the same isolate fail with 500 or 503. When a shared Release Catalog read, schema check, Remote Config read, Drizzle first use, or aggregate batching check or compaction fails for a request that was waiting on it, that request now runs it once more instead of returning the error.
- Updated dependencies [1a83853]
  - @hot-updater/plugin-core@1.2.2
  - @hot-updater/plugin-remote-config@1.2.2
  - @hot-updater/plugin-api-keys@1.2.2
  - @hot-updater/plugin-insights@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- Updated dependencies [ae77014]
  - @hot-updater/plugin-insights@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-api-keys@1.2.1
  - @hot-updater/plugin-core@1.2.1
  - @hot-updater/plugin-remote-config@1.2.1

## 1.2.0

### Minor Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- ba720fd: A release can require an opaque native compatibility key. A device selects it only when its own key matches exactly. A build adapter's `build` returns it as `nativeCompatibilityKey`, an opaque ID of 1 to 128 ASCII letters, digits, `.`, `_`, `:` or `-`. Deploy records it in `manifest.json`, which bundle signing covers, and in the new nullable column `releases.native_compatibility_key`, which the 1.2.0 migration adds. The release catalog carries it as each descriptor's optional `nativeCompatibilityKey`, and a descriptor whose `nativeCompatibilityKey` is present but malformed makes the catalog invalid. A device without a compatibility key, or with another one, selects updates, rollbacks and forced updates as if the release weren't there. A promoted release keeps its source's key. A republished bundle uses the key of its releases.

  `nitroUI()` now compiles every update as the app bytecode a Release build of the same sources runs on its static framework, with `nitro-ui bundle --static-framework-output`, and prefixes the ID from the bundler's `staticFrameworkId` with `nitro-ui.static-framework.v1:`. The app SDK derives the same key from the installed framework, so the first update after a store build patches from the embedded bundle. App edits keep the framework. A build whose framework differs, after a React or Nitro UI update, keeps its bundle until a new binary ships. The adapter passes the app’s bundler plugin configuration to the framework ID helper so the store build and deploy use the same inputs. With Nitro UI 0.3.0, use the SDK’s backports. Nitro UI releases that ship those Release APIs work directly. The earlier `nativeBuild.builtInTargetFile` and `build({ builtInTarget })` contract, and the `built_in_target` bundle metadata it recorded, are removed.

- 43605fd: Native builds and Bundles now lead with the rows that matter and fold the rest where they sit.
  - **Native builds** lead with the newest build of each distribution path, and with the store build. A distribution path is a platform, a channel, sandbox or not, and how the build reaches people: the store track it was submitted to, or else its artifact. An `.ipa` is split by its export method.
  - **Bundles** lead with the reachable bundles. The selected bundle shows as a row wherever it sits.
  - **Folds.** Every run of other rows between two leading rows is one fold in its place, such as "5 older builds" or "2 unreachable bundles". Each fold opens on its own and shows exactly those rows, in order.
  - **Filters.** The Disabled and artifact filters fold nothing.

  **Paging.** A page holds 20 leading rows, plus the run under its last one, so the next page starts with a leading row.
  - The Console server reads ahead through the list's own index, at most 200 rows a page, counting the rows it reads to classify them.
  - A run that outlasts the budget ends the page in a fold that goes on, and the next page continues it.
  - A fold's count is exact up to 100 and "100+" beyond. A fold's rows are read when it opens, exactly its range, 50 at a time.
  - A page's cursor remembers where the 20 pages before it started, so Previous shows a page exactly as Next did. Past those, Previous reads up from the page's first row: its page breaks may differ, but no row is skipped or repeated.
  - Rows are in build ID order, which is the order they were registered in.

  **Keyset reads.** A keyset read, such as `listNativeBuilds`, takes `through`, a key it ends with, so one read covers one range. The admin API and the standalone adapter pass it as the `through` query parameter.

  **Newer build.** A native build is older when the list has read a newer build (a greater ID) on its path: on its own page, or above the page through its channel's existing index. A newer build further up than that read reaches leaves the build leading.

  **Export method.** `native_builds` records `export_method` (`app-store`, `ad-hoc`, `development`, `enterprise`, or null). When the CLI builds an `.ipa`, it takes the `method` of the export options it exported with and confirms it with the `.ipa`'s embedded profile: devices listed mean ad hoc or development, all devices mean enterprise, neither means the App Store. It records null when the two disagree or either is missing, as for an imported `.ipa`, and a build registered before this has null too. A null `.ipa` is on the plain `ipa` path.

  If you migrated a database with a 1.2.0 prerelease, add the column by hand:
  - Cloudflare D1, SQLite: `ALTER TABLE "native_builds" ADD COLUMN "export_method" TEXT;`
  - Supabase: `ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN "export_method" varchar(16) COLLATE "C";`
  - PostgreSQL: `ALTER TABLE "native_builds" ADD COLUMN "export_method" varchar(16) COLLATE "C";`
  - MySQL: ``ALTER TABLE `native_builds` ADD COLUMN `export_method` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;``
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to do; a row without the field reads as null.

- 28dfe97: The Console's **Native builds** tab lists the native builds Hot Updater tracks, installs them, and shows each one's built-in bundle, the diff baseline its OTAs patch from.
  - **Native builds** (`/native-builds`) lists the tracked builds, newest first, one read per page, with each build's channel, fingerprint or app version, built-in bundle, and commit. `?channel=<name>` lists only the builds that embed a channel, also one read per page. A row opens the build's page.
  - A build's page, `/native-builds/<id>`, reads five times whatever the build. **Install** shows an APK's QR code and `adb install` command, a simulator app's `xcrun simctl install` command, TestFlight for an IPA's testers, and a download for every build. **Built-in bundle** shows the min bundle ID its OTAs patch from, how many bundles patch from it, and whether it is its scope's newest build, which new deploys patch from, or the build that superseded it. **Served now** lists what the update check offers an install of the build, newer than its built-in bundle, and whether each first OTA downloads as a patch or as the full bundle. **Patches from this build** pages the patches from its built-in bundle.
  - `/api/native-builds/<id>/download` redirects to the storage's download URL on each request, so the link never expires; a browser without a Console session goes to the build's page, which signs it in and returns to the build. The APK QR code holds the storage URL itself, read again every 30 seconds while it shows, so a phone needs no Console sign-in.
  - **Import a build**, beside the refresh button and in an empty list's next steps, shows the `npx hot-updater native-build import <path-to-.ipa|.aab|.apk|.app|.app.zip>` command that tracks a build made elsewhere, with its `-c/--channel` option and a link to the import guide; the Console uploads nothing.
  - Sign-in returns to the Console page that asked for it.
  - A bundle's detail sheet links to the newest native build of its release's scope, and says whether the bundle has a patch from it.
  - `hot-updater channel delete <channel>` disables and deletes a channel's bundles, then the channel, as when a pull request closes. A missing channel succeeds without a change; a channel a native build embeds is kept, and the command exits with status 1.
  - Core's API adds `getNativeBuild(id)`, one read by key, served at `GET /native-builds/:id`, and `listNativeBuilds({ channelId })`, one read of the channel's builds, served at `GET /native-builds?channelId=`; `standaloneRepository` maps both.

- b03f1be: Add the iOS device registry: the iPhones and iPads a team asks to install ad hoc builds on, kept in the server's database (new core tables `ios_devices`, and `ios_device_account`, the one Apple account the registry belongs to), as requested, approved, or registered with Apple.
  - Console: **Native builds** gets an **iOS devices** view, beside Builds, with no new menu. A tester opens it on an iPhone, names it, and installs a profile that reads its UDID; the iPhone is listed as requested. On a build's page, an iPhone the `.ipa` doesn't list gets **Request access** instead of a command to copy, and an ad hoc build's page lists the devices its `.ipa` includes, by registry name. The profile link is a short-lived capability signed with `BETTER_AUTH_SECRET`, and Request access takes the UDID only from a receipt the profile's answer signed for the same signed-in person. Approvers approve, rename, and remove devices: the emails in the new `console.deviceApprovers` of `defineConsoleConfig`, or anyone on the local Console. Without `deviceApprovers`, a hosted Console approves nothing. The Console still holds no Apple key.
  - CLI: an ad hoc `native-build ios` registers the approved devices with the Apple account of the scheme's `signing.ascApiKey` before it archives, one at a time, recording each answer. When the exported `.ipa` still lacks an approved device Apple has enabled, it deletes this app's saved Xcode-managed ad hoc profiles (matched by team and application identifier) and exports once more; a device still missing fails the build before it is tracked. A scheme with no key, with manual signing, or signing with another Apple account than the registry's registers nothing and says so. `--json` reports `devices`. `native-build devices add` picks from the requested devices at a terminal without `--udid`, and records what it registers; `devices list` shows the registry beside the Apple account; the new `devices rename` renames a device in both, and `devices remove` deletes it from the registry and, once confirmed or with `--yes`, disables it at Apple.
  - The per-build profile routes under `/_hot-updater/native-builds/<id>/device*` are replaced by `/_hot-updater/devices/device.mobileconfig` and `device-response`. The shell command that removed saved profiles is gone: the build handles it.
  - One Apple account per registry: before a build sends Apple its first device, it claims the registry for its key's issuer in `ios_device_account`, whose single key makes the claim atomic on every store; a build of another account sends Apple nothing, and an approved device another account registered before is never sent by a different account.
  - Server: core gains `claimIosDeviceAccount`, `listIosDevices`, `findIosDevice`, `requestIosDevice`, `approveIosDevice`, `renameIosDevice`, `recordIosDeviceOutcome`, `markIosDevicesInBuild`, and `deleteIosDevice`, with admin routes under `/ios-devices` that `standaloneRepository` uses. No client route changes.
  - Protocol: `readIpaInstallInfo` reports the `.ipa`'s `teamId`, and `readProvisioningProfile` reads a saved profile.

  The table is part of the 1.2.0 migration. A database a 1.2 prerelease already migrated needs it created by hand, before this version is deployed over it: until then, an ad hoc build and the Console's iOS devices view fail to read the registry. Upgrade in this order: create the table, deploy the server, deploy the Console, then upgrade the CLI.
  - D1 or SQLite:

    ```sql
    CREATE TABLE IF NOT EXISTS "ios_devices" ("id" TEXT NOT NULL, "udid" TEXT NOT NULL, "name" TEXT NOT NULL, "status" TEXT NOT NULL, "requested_by" TEXT, "created_at_ms" INTEGER NOT NULL, "approved_by" TEXT, "approved_at_ms" INTEGER, "registered_at_ms" INTEGER, "apple_issuer_id" TEXT, "apple_error" TEXT, "build_id" TEXT, "_v" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
    CREATE INDEX IF NOT EXISTS "ios_devices_byStatus" ON "ios_devices" ("status", "id");
    CREATE UNIQUE INDEX IF NOT EXISTS "ios_devices_udid" ON "ios_devices" ("udid");
    CREATE TABLE IF NOT EXISTS "ios_device_account" ("id" TEXT NOT NULL, "apple_issuer_id" TEXT NOT NULL, "claimed_at_ms" INTEGER NOT NULL, "_v" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
    ```

  - Supabase: the `hot_updater_v1_ios_devices` table with its two indexes and the `hot_updater_v1_ios_device_account` table, each with `ENABLE ROW LEVEL SECURITY`, as in `0002_hot-updater_1.2.0.sql`, then that file's `CREATE OR REPLACE FUNCTION public.hot_updater_v1_apply`, whose table allowlist names both.
  - PostgreSQL (Vercel, Neon, or your own): the same as Supabase without the `hot_updater_v1_` prefix, row level security, or the function, as in `@hot-updater/postgres`'s `sql/bundles.sql`.
  - MySQL: the `ios_devices` table with its two indexes and the `ios_device_account` table, as `hot-updater db generate --sql mysql` prints them.
  - MongoDB: `hot-updater db migrate` on the server, or these, which are the adapter's own index definitions:

    ```js
    db.ios_devices.createIndexes([
      { name: "byStatus", key: { status: 1, id: 1 } },
      { name: "all", key: { id: 1 } },
      { name: "udid", key: { udid: 1 }, unique: true },
    ]);
    db.ios_device_account.createIndexes([{ name: "all", key: { id: 1 } }]);
    ```

  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  DynamoDB, Firestore, and Cosmos DB need nothing. Nor does `standaloneRepository`: its server's database takes the table. An AWS deployment re-runs `hot-updater init` only to keep its Lambda role's DynamoDB policy listing every core table; the Lambda never reads this one.

- 6d1b8f8: A pull request preview can offer an iPhone build and a Simulator build of the same native code, and the Console links them.

  **Preview action.** `ios-scheme` takes several schemes, comma-separated, such as `sandbox, sandboxSimulator`.
  - **One run, one bundle, one comment.**
    - Each scheme's build is found, or built, before the platform's single bundle deploys.
    - The schemes must build the same native code. Schemes with different fingerprints or app versions fail the platform before anything deploys.
    - A scheme that fails doesn't stop the others. The comment names it, and `ios-build-log` lists every failed scheme's log.
  - **Outputs.** With several schemes, each `previews` entry carries its `scheme`, and the platform's other outputs are its first successful scheme's. `ios-submit` takes one `ios-scheme`.
  - **A single scheme** works exactly as before. The one change is a sandbox Simulator scheme: its comment and `ios-install-url` give `npx hot-updater native-build install <id> --open <channel>` instead of a QR code a Simulator can't scan.

  **CLI.** `hot-updater native-build install <id> --open <channel>` installs a sandbox Simulator build on the selected Simulator and opens the channel's latest bundle through its preview link, as the QR code does on a phone. It refuses a normal build, which opens the channel it embeds. A sandbox build of an app version installs and launches as it is, since its link would need a fingerprint, and the command says so.

  **`native-build find --scheme`** finds the newest build of the scheme's own artifact kind, so a newer Simulator `.app` of the same channel and fingerprint no longer hides the `.ipa`, or the reverse, and a preview reuses each one instead of building or downloading it again.

  **Console.** The Install card of a sandbox build switches between **iPhone** and **Simulator**, a link to the newest build of the other target of the same native code, when there is one.
  - An `.ipa` qualifies when it was exported for direct install, no store took it, and it isn't the store build. The same rule applies on both sides.
  - The build page reads it with one more query. The Native builds list and its pages are unchanged.

  **Core.**
  - `findNativeBuild(scope, { artifactKind })` reads a new `native_builds_byScopeKind (scope_key, artifact_kind, id)` index, and keeps to the kind with `buildKey` or `storeBuild` too. When the index has no row, it falls back to the scope's newest row and keeps it only if its kind matches.
  - `findNativeBuildSibling(build)` is new, with the admin route `GET /native-builds/:id/sibling`.

  If a 1.2.0 prerelease migrated your database before this release:
  - **SQL and MongoDB** find any matching row with or without the index, since they read rows by their fields. Create the index once for speed; this is safe to run again.
  - **DynamoDB, Firestore, and Cosmos DB** keep no copy of the new index for a row written before it. Such a build is found only while it is its scope's newest. A cached build behind a newer build of the other kind, such as an `.app` behind a newer `.ipa`, isn't found until the native code changes. The cost is a download of the build again, never a build of the wrong kind.

  The statements:
  - Cloudflare D1, SQLite, PostgreSQL, Neon: `CREATE INDEX IF NOT EXISTS "native_builds_byScopeKind" ON "native_builds" ("scope_key", "artifact_kind", "id");`
  - Supabase: `CREATE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byScopeKind" ON "hot_updater_v1_native_builds" ("scope_key", "artifact_kind", "id");`
  - MySQL: run `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'native_builds' AND index_name = 'native_builds_byScopeKind';`. Only when it returns 0, run ``CREATE INDEX `native_builds_byScopeKind` ON `native_builds` (`scope_key`, `artifact_kind`, `id`);``.
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to run.

- 79c81f6: `hot-updater native-build ios` and `native-build android` reuse a build instead of building again when nothing that can change the artifact changed. After the build adapter's prebuild, each build computes a native build key (`nbk1:` and a SHA-256) of every file of the git repository, the ignored native project files, `.env*` files, the install state and installed native packages it reads, what Expo and React Native CLI autolinking link (the config it prints, without this machine's directories, and each linked package file by file, wherever it is, with the ignored files of the repository's packages), the scheme's settings and files, the channel and fingerprint or app version, the signing identity (never a password or key), the toolchain, and the environment variables the build reads. A build the registry tracks with that key, whose artifact storage holds, is copied or downloaded to the output path, and nothing is built, tracked, or uploaded; else this machine's cached build with the key, such as a `--dry-run`'s, is tracked with its own min bundle ID; else the CLI builds and says what changed since the cached build. The CLI keeps one build per platform and scheme under `cacheDir`. A build no key can cover (Debug, outside git, autolinking that can't run, no `Podfile.lock` or `Package.resolved`, a dynamic Gradle version without a lockfile, environment reads by a computed name, device-list export methods, uninstalled provisioning profiles) always builds, and says why. `--no-cache` builds anyway and still records the key; `--submit` skips a reused build the store already has (`findTestFlightBuild` in `@hot-updater/apple-helper`, `findPlayInternalRelease` and `readBuiltVersionCode` in `@hot-updater/android-helper`); `--json` adds `cache: { hit, key, uncacheable, changed }`. The key is separate from the fingerprint, which keeps deciding which OTA updates a build takes, and `native-build find` keeps finding builds by scope.

  Core's `native_builds` table has the nullable `build_key` column and the `byBuildKey` index, in the managed `0002_hot-updater_1.2.0.sql` migrations and the PostgreSQL schema. `NativeBuildRegistration` takes `buildKey`, `NativeBuildRow` has `build_key`, and `findNativeBuild(scope, { buildKey })` finds the newest build of a scope with a key in one read, also through `GET /native-builds/latest?buildKey=` and `standaloneRepository`, which reads a server's answer without the key as no build.

- 4d8e0d2: Every native build `hot-updater native-build ios|android` makes is tracked in Hot Updater's native build registry, with no flag to opt out.
  - Core's schema moves to 1.2.0 with the `native_builds` table, in the managed D1 and Supabase `0002_hot-updater_1.2.0.sql` migrations; `hot-updater init`, run again with its saved inputs, applies it. The table changes no existing one: its references to `channels` and `bundles` keep no counters.
  - Before it builds, and before any Apple or Google sign-in, the CLI checks read-only that it can track the build: it asks the registry for the build's scope (for its newest build when the build adapter's prebuild has yet to generate the native project), and reads back (`exists`) the artifact of a build the registry already tracks there; when the database or the storage can't be reached, it stops in seconds naming which, and builds nothing. A Debug build, which loads its JavaScript from Metro and has no built-in bundle, is not tracked: the CLI says so before it builds, and `--json` reports `registration: { skipped: "debug" }`. When tracking fails after the build, the CLI exits with the artifact's path and submits it to no store.
  - `--dry-run` builds but records and submits nothing, as `npm publish --dry-run` does: it runs the checks read-only, reads the store key `--submit` would use without signing in or issuing one, keeps the artifact on this machine, and prints what it would have recorded and where it would have submitted. A missing store key is reported, the build still runs, and the command exits 1 at the end. With `--json`, the last line has `dryRun: true`, `registration: { skipped: "dry-run" }`, and `submission: { skipped: "dry-run", destination }`.
  - Tracking takes the JavaScript bundle a release build compiled in out of the artifact (`assets/index.android.bundle` in an `.apk`, `base/assets/index.android.bundle` in an `.aab`, `main.jsbundle` in an `.ipa` or `.app`), uploads the artifact to `native-builds/<platform>/<id>/` in the config's storage (a simulator `.app` as one `.app.zip`), uploads that bundle as the build's built-in bundle, a bundle whose ID is the MIN_BUNDLE_ID and whose manifest lists only that file at an OTA bundle's asset path, then registers both. It uses the config's `database` and `storage`, as deploy does.
  - A tracked build records the build number its artifact reports, `build_number` (`CFBundleVersion` from the app's Info.plist, `versionCode` read with `aapt2`), which the Console shows; registrations without it, as from an earlier CLI, store null.
  - A tracked build records the store track it was submitted to: `native_builds` has nullable `submitted_to` (`testflight` or `play-internal`), `submitted_at_ms`, and `submitted_version`, the store's version and build number. Core's `recordNativeBuildSubmission(id, { destination, version })` writes them in one read and one write, refusing another platform's store, and answers null for an unknown build; the admin API serves it at `POST /native-builds/:id/submission`, and `standaloneRepository` maps it.
  - Core's API adds `registerNativeBuild`, which writes the build and its built-in bundle's row in one transaction, `findNativeBuild`, the newest build of a platform, channel, and fingerprint or exact app version in one indexed read, and `listNativeBuilds`. The admin API serves them at `POST /native-builds`, `GET /native-builds/latest`, and `GET /native-builds`, and `standaloneRepository` maps them; a server without these routes answers 404, which the CLI reports as a server to upgrade.
  - A built-in bundle is no OTA bundle: no release publishes it, the bundle totals leave it out, core refuses to delete it or to release it, and `storage prune` keeps its files and the artifact. Update checks and artifact responses do not change.
  - `azureBlobStorage` and `firebaseStorage` stream uploads instead of reading them into memory.
  - `@hot-updater/android-helper` and `@hot-updater/apple-helper` export `extractBuiltInBundle`, and `@hot-updater/apple-helper` exports `archiveAppBundle`.

- a823198: Record which native builds are sandbox builds and tag them **Sandbox** like the Store build tag, and make the native build booleans `is_*` and never null.
  - `native_builds.store_build` (true or null) is now `is_store_build`, and the new sandbox fact is `is_sandbox`. Both are required booleans, true or false, in v1.2's existing `0002` migrations; `schema.core` stays `1.2.0`. One store build per scope is now kept by `store_build_scope_key`, a column the engine derives from `is_store_build` (the scope key on the store build, null on every other), under the unique index `byStoreBuild`. Boolean columns follow one rule: `is_*` for a fact about the row or `should_*` for an instruction to the client, never null.
  - Derived string fields take `maxLength` and `ascii` like declared ones, so a derived key renders the right column on MySQL.
  - `native-build android|ios` records `is_sandbox` from the scheme's `sandbox: true`, and `native-build import` from the artifact's sandbox layer. The admin API takes `isSandbox: boolean` on a registration, and refuses null.
  - The registry refuses a registration whose `isSandbox` disagrees with its channel. A sandbox build registers only on a `sandbox-*` channel, and only a sandbox build registers there. A 1.2 prerelease CLI that registers a sandbox build without the field is refused with a 400 naming the reserved channel; upgrade the CLI with the server. Normal builds register as before.
  - Everything that asks "is this a sandbox build" reads `is_sandbox`, not the channel. The Console tags the build **Sandbox** beside its kind in the Native builds list, its card, and the build's page, and hides **Mark as store build** for it. `native-build mark` refuses it by the record, and `find`, `download`, `delete` and `import` print `Kind  apk · sandbox`. `find --json`'s `nativeBuild` carries `is_sandbox` and `is_store_build`. The preview action tells a sandbox scheme from `find`'s `sandbox` result.
  - `native-build mark --json` now reports the refusal `reason` as `sandbox_build`, not `sandbox_channel`.

  If you deployed a 1.2.0 prerelease, its database already ran `0002` with `store_build`, and nothing reports it: the schema check, `hot-updater doctor` and `db migrate` all pass. Upgrade it in a maintenance window: stop everything that registers or marks native builds (CI jobs that run `native-build`, `deploy`, and the Console), run your database's SQL below, then deploy this release's server and CLI before you start them again. Until then, native build commands, `deploy`, and the Console's native build page fail; OTA update checks keep working. The SQL marks each scope's store build again and records the sandbox builds already registered (from their `sandbox-*` channel, once). It uses the default table names; with a `tablePrefix`, prepend it.
  - Cloudflare D1, and Kysely on SQLite or libSQL. SQLite keeps the `DEFAULT 0`; nothing reads it, and the engine writes both columns:

    ```sql
    DROP INDEX IF EXISTS "native_builds_byStoreBuild";
    ALTER TABLE "native_builds" ADD COLUMN "is_store_build" INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE "native_builds" ADD COLUMN "is_sandbox" INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE "native_builds" ADD COLUMN "store_build_scope_key" TEXT;
    UPDATE "native_builds" SET "is_store_build" = 1, "store_build_scope_key" = "scope_key" WHERE "store_build" = 1;
    UPDATE "native_builds" SET "is_sandbox" = 1
      WHERE "channel_id" IN (SELECT "id" FROM "channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "native_builds" DROP COLUMN "store_build";
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("store_build_scope_key");
    ```

  - Supabase:

    ```sql
    DROP INDEX IF EXISTS "hot_updater_v1_native_builds_byStoreBuild";
    ALTER TABLE "hot_updater_v1_native_builds"
      ADD COLUMN "is_store_build" boolean NOT NULL DEFAULT false,
      ADD COLUMN "is_sandbox" boolean NOT NULL DEFAULT false,
      ADD COLUMN "store_build_scope_key" varchar(2048) COLLATE "C";
    UPDATE "hot_updater_v1_native_builds" SET "is_store_build" = true, "store_build_scope_key" = "scope_key" WHERE "store_build" = true;
    UPDATE "hot_updater_v1_native_builds" SET "is_sandbox" = true
      WHERE "channel_id" IN (SELECT "id" FROM "hot_updater_v1_channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "hot_updater_v1_native_builds"
      DROP COLUMN "store_build",
      ALTER COLUMN "is_store_build" DROP DEFAULT,
      ALTER COLUMN "is_sandbox" DROP DEFAULT;
    CREATE UNIQUE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byStoreBuild" ON "hot_updater_v1_native_builds" ("store_build_scope_key");
    ```

  - PostgreSQL (`@hot-updater/postgres`, its Neon and Vercel re-exports, and Kysely on PostgreSQL):

    ```sql
    DROP INDEX IF EXISTS "native_builds_byStoreBuild";
    ALTER TABLE "native_builds"
      ADD COLUMN "is_store_build" boolean NOT NULL DEFAULT false,
      ADD COLUMN "is_sandbox" boolean NOT NULL DEFAULT false,
      ADD COLUMN "store_build_scope_key" varchar(2048) COLLATE "C";
    UPDATE "native_builds" SET "is_store_build" = true, "store_build_scope_key" = "scope_key" WHERE "store_build" = true;
    UPDATE "native_builds" SET "is_sandbox" = true
      WHERE "channel_id" IN (SELECT "id" FROM "channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "native_builds"
      DROP COLUMN "store_build",
      ALTER COLUMN "is_store_build" DROP DEFAULT,
      ALTER COLUMN "is_sandbox" DROP DEFAULT;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("store_build_scope_key");
    ```

  - Kysely on MySQL:

    ```sql
    DROP INDEX `native_builds_byStoreBuild` ON `native_builds`;
    ALTER TABLE `native_builds`
      ADD COLUMN `is_store_build` boolean NOT NULL DEFAULT false,
      ADD COLUMN `is_sandbox` boolean NOT NULL DEFAULT false,
      ADD COLUMN `store_build_scope_key` varchar(2048) CHARACTER SET ascii COLLATE ascii_bin;
    UPDATE `native_builds` SET `is_store_build` = 1, `store_build_scope_key` = `scope_key` WHERE `store_build` = 1;
    UPDATE `native_builds` SET `is_sandbox` = 1
      WHERE `channel_id` IN (SELECT `id` FROM `channels` WHERE BINARY SUBSTRING(`name`, 1, 8) = 'sandbox-');
    ALTER TABLE `native_builds`
      DROP COLUMN `store_build`,
      ALTER COLUMN `is_store_build` DROP DEFAULT,
      ALTER COLUMN `is_sandbox` DROP DEFAULT;
    CREATE UNIQUE INDEX `native_builds_byStoreBuild` ON `native_builds` (`store_build_scope_key`);
    ```

  - Prisma and Drizzle: run `hot-updater db generate` so the ORM schema matches, then apply your dialect's SQL above by hand rather than the ORM's generated migration, which would drop `store_build` before copying it and can't add a NOT NULL column to a table with rows. Record the migration as applied (`prisma migrate resolve --applied <name>`, or Drizzle's journal) so the next diff is empty.
  - MongoDB: drop the old index, then run `hot-updater db migrate <server file>`, whose schema step creates the new `byStoreBuild`. Prefix the collection name with your `tablePrefix`, if any:

    ```js
    for (const name of ["byStoreBuild", "native_builds_byStoreBuild"]) {
      if (db.native_builds.getIndexes().some((index) => index.name === name)) {
        db.native_builds.dropIndex(name);
      }
    }
    ```

  MongoDB, DynamoDB, Firestore and Cosmos DB get no data backfill. A build registered before this release reads `is_store_build` and `is_sandbox` as false until it is written again. If you marked a store build on a prerelease, mark it again after upgrading with `hot-updater native-build mark <id>`; until then deploys patch from the scope's newest build. A sandbox build registered there before this release shows no **Sandbox** tag and can be marked as the store build: build the sandbox scheme again, or remove the old build with `hot-updater native-build delete <id>`.

- 1e85609: Mark the build the store sells, so a fresh install's first OTA stays a patch however many builds follow it.
  - `hot-updater native-build mark <id> [--clear]` marks a build as its scope's store build, replacing the scope's mark in one write, or clears it. A build on a `sandbox-*` channel can't be marked. Run it again and it changes nothing. It changes no OTA already out: when the OTA a fresh install gets first has no patch from the build, it prints the `hot-updater patch` command that adds one, and `--json` carries it as `missingPatch`. The Native builds page in the Console has the same action, and shows the same command.
  - `hot-updater deploy` patches from exactly one built-in bundle of its scope: the store build, or with no mark the most recently registered build, in one more indexed read. It prints which one, and whether it was marked. A build made after the deployed bundle is passed over for an older one instead of leaving the deploy with no built-in base.
  - A target range such as `1.x.x`, and a default target such as `1.7.x` for a project at `1.7`, use the project's app version for that lookup when the range holds it. They found no build before.
  - `native_builds` has a nullable `store_build` and a unique `byStoreBuild` index, in v1.2's existing `0002` migrations. `schema.core` stays `1.2.0`, so a database a v1.2 prerelease migrated needs the column and the index by hand.

  If you deployed a 1.2.0 prerelease, its database already ran `0002` without `store_build`, and nothing reports it: the schema check, `hot-updater doctor` and `db migrate` all pass. Apply this before you deploy this release's server or CLI, or native build registration and `native-build mark` fail:
  - Cloudflare D1, and Kysely on SQLite or libSQL:

    ```sql
    ALTER TABLE "native_builds" ADD COLUMN "store_build" INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("scope_key", "store_build");
    ```

  - Supabase:

    ```sql
    ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN "store_build" boolean;
    CREATE UNIQUE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byStoreBuild" ON "hot_updater_v1_native_builds" ("scope_key", "store_build");
    ```

  - PostgreSQL (`@hot-updater/postgres`, and Kysely on PostgreSQL):

    ```sql
    ALTER TABLE "native_builds" ADD COLUMN "store_build" boolean;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("scope_key", "store_build");
    ```

  - Kysely on MySQL:

    ```sql
    ALTER TABLE `native_builds` ADD COLUMN `store_build` boolean;
    CREATE UNIQUE INDEX `native_builds_byStoreBuild` ON `native_builds` (`scope_key`, `store_build`);
    ```

  - MongoDB:

    ```js
    db.native_builds.createIndex(
      { scope_key: 1, store_build: 1 },
      {
        name: "native_builds_byStoreBuild",
        unique: true,
        partialFilterExpression: { store_build: { $exists: true } },
      },
    );
    ```

  - Prisma and Drizzle: run `hot-updater db generate`, then apply it with the ORM.

  DynamoDB, Firestore and Cosmos DB need nothing.

- 0d8a448: Select Google Play closed, open, or production tracks, optionally use staged rollout, and promote builds with a recorded Play submission without uploading them again. Keep sandbox submissions on internal testing.

  Keep release-action OTA updates working after promotion and allow reruns with an explicit `--rollout` to update or complete public-track rollouts. Skip implicit reruns and downward promotions, and preserve release metadata when updating a rollout.

  Upgrade a self-hosted server and Console before the CLI: older RC servers reject the new destinations with HTTP 400 after Play has released the build, and older RC Consoles crash on the new `submitted_to` labels.

- 97f063d: Sandbox builds live on the project's channel. A sandbox build embeds the channel `channel set` writes, or `-c`, like any scheme's build, and registers on it, so in a pull request preview it is one more native build on `pr-<n>`. The `sandbox-<scheme>` channels are no longer reserved: a normal build can use a channel named `sandbox-*`, and nothing about a channel makes a build a sandbox build. The artifact's sandbox layer and the registry's `is_sandbox` do.
  - Pull requests reuse a sandbox build across channels. Its registry scope names no channel: the app ID its artifact reports, its URL scheme, its artifact kind, and whether it installs directly (APK, simulator `.app`, ad hoc `.ipa`) or through a store (AAB, App Store `.ipa`). `native-build find --scheme <sandbox scheme>` finds it on any channel, and `--json`'s `sandbox` names the found build's `channel` in place of `otherBuilds`. A store build never hides an installable ad hoc build of the same native code, nor the reverse. An `.ipa` whose export no profile confirmed is never reused. Sandbox previews need the `fingerprint` update strategy to tell native changes apart.
  - A sandbox registration needs `sandboxUrlScheme` and the new `sandboxAppId`. `GET /native-builds/latest` takes `sandboxAppId`, `sandboxUrlScheme`, `artifactKind` and `distribution`, all four or none, and `NativeBuildScope` takes `sandbox` for them.
  - `native-build find --json` adds `iosDevices` for a found ad hoc `.ipa`: whether it still installs on the device registry's iPhones. For an iPhone the `.ipa` lacks, it reads Apple's devices with the scheme's `signing.ascApiKey`, as a build does, and writes nothing. The preview action builds again, with `--no-cache`, when a build now would add one (enabled at Apple, or approved and not at Apple yet), or the profile expired or can't be read. An iPhone Apple has disabled or refused, another account's, one in a registry another Apple account holds, or one a scheme can't add (no `signing.ascApiKey`, a pinned profile, or an export other than `release-testing`, as the build decides), gets a note in the job's log and no build. `findIosDeviceAccount()` and `GET /ios-devices/account` read the registry's Apple account without claiming it.
  - The preview action keeps sandbox builds when a pull request closes, merged or not: `channel delete --native-builds --keep-sandbox-builds` deletes the bundles and normal builds and keeps the sandbox builds and their channel, and succeeds with `reason: "sandbox_builds"` and `keptNativeBuildIds` when nothing else is left. Delete a kept build with `native-build delete` or `channel delete --native-builds`.
  - `ios-install-url` is the Console build page for a direct-install `.ipa`, where "Install on iPhone" checks the device. `ios-download-url` keeps the `.ipa` itself.
  - The comment names the pull request whose sandbox build a preview reuses, and the Console's "newer build" suggestion for an iPhone finds a sandbox build another pull request made.
  - The release action refuses a sandbox scheme on any channel.
  - `@hot-updater/protocol/native-artifact` drops `sandboxChannelOf` and `isSandboxChannel`, `sandboxArtifactProblem` takes no channel.

  For a release candidate already in use:
  - `android-fallback-scheme` and `ios-fallback-scheme` are removed. Remove them from your workflow: a pull request with new native code gets a new sandbox build.
  - Deploy the server first, then the CLI (1.2.0-rc.41 or later), the actions and the Console. A server of this release refuses an older CLI's sandbox registration, which sends no `sandboxAppId`, and says to upgrade the CLI. An older CLI's lookup also misses the new builds.
  - No migration runs. Sandbox builds already on `sandbox-*` channels stay where they are, and the first preview after the upgrade builds a new sandbox build once per platform. Delete the old ones with `npx hot-updater channel delete sandbox-<scheme> --native-builds` once you no longer need them.

### Patch Changes

- 39021d1: perf(server): four admin reads no longer grow with the size of a table. None of them is on a device's update path.
  - **`native-build import`** finds an artifact that is already registered with one read of the unique `min_bundle_id` index. It no longer pages through the whole native build registry. Core adds `findNativeBuildByBuiltInBundle(bundleId)`, and the admin API adds the route `GET /native-builds/built-in/:bundleId`. A self-hosted server without this route answers 404, and the CLI asks you to upgrade it.
  - **`findNativeBuild(scope, { builtInOlderThan })`**, the lookup a deploy uses to pick its patch base, keeps its result: the newest build of the scope whose built-in bundle is older than the bundle. When newer builds are in the way, it now reads at most 5 pages of 20 builds before the newest. It answers null when none of those 100 builds qualifies, where it used to read the whole scope. A deploy then makes no automatic patch, as it does for a scope with no older build.
  - **The iOS device registry's account**, read before any claim, comes from one read of a new `ios_devices_byRegistration (registered_at_ms, id)` index. The registry is no longer scanned 200 rows at a time.
  - **The Console's device list for an `.ipa`** names its devices from the registry's registered and approved devices, read by status, which Apple's device cap bounds. It no longer reads the pending requests any signed-in user can add, and makes no request per device.

  If a 1.2.0 prerelease migrated your database before this release:
  - **SQL and MongoDB** answer correctly without the index, which only makes the read fast. Create it once with the statement below; it is safe to run again.
  - **DynamoDB, Firestore, and Cosmos DB** keep no copy of the new index for a row written before it. Such a row is missed only by the account read of a registry with no account claimed yet. Builds always claim the account before they register a device, so that combination doesn't occur.

  The statements:
  - Cloudflare D1, SQLite, PostgreSQL, Neon: `CREATE INDEX IF NOT EXISTS "ios_devices_byRegistration" ON "ios_devices" ("registered_at_ms", "id");`
  - Supabase: `CREATE INDEX IF NOT EXISTS "hot_updater_v1_ios_devices_byRegistration" ON "hot_updater_v1_ios_devices" ("registered_at_ms", "id");`
  - MySQL: run `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'ios_devices' AND index_name = 'ios_devices_byRegistration';`. Only when it returns 0, run ``CREATE INDEX `ios_devices_byRegistration` ON `ios_devices` (`registered_at_ms`, `id`);``.
  - MongoDB: `db.ios_devices.createIndex({ registered_at_ms: 1, id: 1 }, { name: "byRegistration" })`, with your collection prefix.
  - DynamoDB, Firestore, Cosmos DB: nothing to run.

- b54eddc: Remove `aggregateBatching: { mode: "memory" }`, which kept a process's aggregate changes in a buffer until a timer wrote them, so a crash lost them. Batched aggregates now always go through log rows, in the same write as the transaction that made them. `aggregateBatching: { windowMs }` and `aggregateBatching: false` stay, and `mode` is gone from the type, so `{ mode: "log" }` and `{ mode: "memory" }` are TypeScript errors: delete the key.
  - A JavaScript config that still passes `mode` runs the same way: the key is ignored. Its `windowMs`, or 60 seconds without one, is how often a commit compacts.
  - `dynamoDB`, `firebaseDatabase`, and `cosmosDatabase` need no migration: log rows live in the same table, collection, or container, under the same indexes. A hand-written DynamoDB policy with a `dynamodb:LeadingKeys` condition must list `aggregate_log_0` to `aggregate_log_7` and `aggregate_lease`, as the managed policy does.
  - A report on these stores costs about 3 more write units than it did in memory mode, for its log row and the row's delete. Totals on other shards keep counting: reads sum every shard.
  - `hot-updater db migrate` creates no log tables. A store with a table per model that you passed `aggregateBatching` yourself, such as a custom SQL adapter, used to run memory mode without them; its batched writes now fail until you run `adapter.migrations.apply(aggregateBatchingTables)` or drop the option.
  - `hotUpdater.flush()` stays and merges pending log rows. A server no longer needs it before exiting. `createEngine(...).dispose()`, which only stopped the removed timer, is gone: delete the call.

- 610f038: fix(server): never call a release catalog stale, or rewrite it without its fields, because a later Hot Updater compiled fields this one doesn't know
  - An rc.50 CLI against catalogs rc.51 compiled with labels reported `RELEASE_CATALOG_STALE` on every labeled scope, and its deploy or `bundle update` rewrote the scope's catalog without labels, so apps read `getReleaseLabel()` as null until a newer CLI rebuilt it. From this release on, an older Hot Updater handles a later one's catalogs safely.
  - Core compares a stored catalog by the fields its compiler writes. A catalog that matches in those, with keys only a later release writes, is verified: doctor reports no issue, and a rebuild or the label fill leaves it as it is.
  - A release change in such a scope, such as a deploy, `bundle update`, or enabling or disabling a bundle, is refused with `CATALOG_FROM_LATER_RELEASE` before anything is written: "The ios release catalog of channel "production" was written by a later Hot Updater. Upgrade hot-updater, then try again." A standalone server's refusal reaches its CLI with the same code.
  - `hot-updater deploy` to both platforms ends a refusal core words for the user, this one or a catalog over its size limit, with that message and exit code 1. Before, it printed a stack trace.

- f7884ec: fix(server): an update check of a scope without a catalog reads the database once per 5 seconds, like a scope that has one.
  - A store version before its first OTA release has no catalog, and the server read the database on every update check for it. Firebase, Azure and Supabase have no CDN in front, so every such check cost one database read. The server's 5-second per-scope memo now remembers the missing catalog too. Concurrent checks still share one read.
  - A remembered miss never pushes a live catalog out of the memo. Past its 128 scopes, expired entries go first, then the oldest miss.
  - A scope's first release shows within 5 seconds at the origin, and within 15 seconds behind a CDN, as a deploy to a scope that has a catalog already did.

- 9851868: fix(server): an update check reads its scope's catalog once per 5 seconds, whatever app version asks, and the Console's iOS devices page reads one page of the registry.
  - The server's 5-second catalog memo was keyed by scope and app version, but the catalog row is per scope. Twenty app versions of one channel and platform read the same row twenty times. They now share one read and one parse of the row, and each check is projected for its own app version.
  - The Console's iOS devices page read the whole registry, pending requests included, on every view and refocus. It now lists 50 devices a page, newest first, with Previous, Next and Newest, as the native build list does. An iPhone that registers still sees its approval when Safari comes back to the page.
  - The release list, its folds and a native build's patch pages stay fresh for a minute, so switching back to the tab no longer reads them again. Changes made in the Console still refresh them at once.

- 21cf534: fix(cli): channel lookups, `bundle list`, and `doctor` no longer read whole tables.
  - **Channels by ID.** `bundle list`, `bundle show`, `bundle promote`, `native-build delete`, and `insights --bundle` used to read every channel to name the ones they show. They now read only those channels, in one batch read. `bundle list --channel` finds the channel by its name. The preview and release actions run `bundle list -c <channel> -p <platform> --limit 1` after every deploy, and that now reads 2 rows, however many preview channels a project keeps. Core adds `getChannels(ids)`, and `listChannels` takes an optional page.
  - **Admin `GET /channels`** also takes `ids=<channel id>,...` (1 to 100) and `limit`/`cursor` pages by name. Without them it answers every channel, as before. A CLI on this release still works with an older self-hosted server, which ignores the new parameters.
  - **`bundle list --platform` without `--channel`, and `--target-app-version`,** read at most 5 pages of 100 bundles. When nothing matched by then, the list prints how many bundles it scanned and a `--cursor` to continue, or you can narrow it with `--channel`. With `--json`, that line goes to stderr.
  - **`hot-updater doctor`** checks the scopes in the catalog index, and finds every scope with releases but no catalog row by seeking from one scope to the next: one limit-1 read per scope. It no longer reads every release, and its reads grow with scopes, not with releases or channels: 4 rows per scope with one enabled release, where it read the scope's releases plus 7. Core adds `listReleaseScopeKeys`, and the admin API `GET /release-scopes` (`limit` up to 100, `cursor`). Against a self-hosted server without that route, doctor checks the scopes with a catalog row and warns `RELEASE_SCOPES_UNCHECKED`, naming the server as older. When a scope with a catalog row and releases is missing from the walk, doctor warns `RELEASE_SCOPES_UNINDEXED` and names the migration that writes the missing index items.
  - **Catalog preflight** (`preflightReleaseCatalogRebuild`, `POST /release-catalogs/:scopeKey/preflight`) reads the catalog row once and the scope's enabled releases, outside a transaction: 2 reads where it took 6.
  - **Core schema:** `releases` declares a `scopes` index ordered by scope key. SQL and MongoDB read it through the existing `byScope` index, so their schemas don't change. DynamoDB, Firestore, and Cosmos DB keep one index item per release. Every migration (`hot-updater init` for a managed deployment, `db migrate` for your own server) writes the items that releases lack: those stored before 1.2.0, and those a 1.1.x server still running after the migration writes, since its schema fence keeps a check that passed. `db migrate` on a database whose schema settings match offers that write when it finds releases without their item. Each migration on those stores reads every release and its index item once. A database adapter's `migrations` may implement the optional `fillIndex(table, index, { dryRun })`; the key-value kit does.
  - **Admin `POST /ios-devices/in-build`** takes at most 100 IDs a request, and answers 400 for more. The standalone client sends devices in requests of 100. `POST /bundles/delete` stays uncapped: a released `doctor --fix` sends every unreferenced artifact in one request.

- 8c675a2: CLI prompts refuse to ask without a terminal instead of waiting: `keys export-public` names `-y` and `-p`, `keys remove`, `db migrate`, `db generate`, and `native-build ios|android` without `--scheme` name the option that skips the prompt, and every other prompt fails with an error. `native-build find` no longer runs the build adapter's prebuild, so a lookup leaves `ios/` and `android/` as they are: the Expo adapter reports the app version and channel `expo prebuild` would write from the Expo config (`nativeBuild.getNativeProjectValues`), and other adapters' native projects are read as they are. `hot-updater native-build delete <id>` deletes a registered native build, its built-in bundle, and its stored artifact, through core's new `deleteNativeBuild` and the admin API's `DELETE /native-builds/:id`.
- 36e1f23: fix(db): the Drizzle schema converges under `drizzle-kit push`, and `db migrate` refuses a newer or incomplete schema.
  - `hot-updater db generate` writes a Drizzle schema that matches what drizzle-kit reads back, so a second `drizzle-kit push` plans nothing. The push after upgrading adds only the new tables and indexes, with no data-loss prompt. On PostgreSQL its columns leave out `COLLATE "C"`, which `db migrate` sets where the database lacks it. On MySQL, apply it with `drizzle-kit generate` and `drizzle-kit migrate`. A project that applies it with `drizzle-kit generate` deletes the statements on Hot Updater's existing tables and indexes from the first migration after upgrading, as the 1.2.0 upgrade notes say.
  - `db migrate` and a managed provider's init refuse a database whose `schema.core` is newer than this release's. They write nothing and name the version to upgrade to. Doctor reports it as `SCHEMA_NEWER_THAN_CLI` with the same step.
  - On Drizzle and Prisma, `db migrate` checks that every table and index exists before it writes the settings rows, and names what is missing. Doctor reports it as `SCHEMA_TABLES_MISSING`.
  - `hot-updater doctor` exits after a passing run on a MySQL or MongoDB config.
  - `db migrate` lists only the tables and indexes it creates, and the settings it changes.

- ef2db86: The Insights release-ref backfill and the release-label fill now fit a store's write capacity.
  - **Smaller transactions and a pause when the store is busy.** `hot-updater init` caps an AWS table at 100 write units a second, and one backfill transaction of 13 event rewrites costs about 260 of them. DynamoDB throttled the backfill until a transaction ran out of attempts, and init stopped before it deployed the server. Both bulk writers now halve their transactions whenever the store stays busy through a transaction's attempts, as they already did for a transaction too large to write. They also wait before writing again: 1 second, doubling after each further busy refusal and starting over after a commit. A refusal after the 32-second wait fails the run, and the next run resumes it.
  - **One batch size per run.** The backfill keeps one batch size for the whole run, so it no longer reads a refused batch again at full size.
  - **Backfill after deploy.** AWS, Supabase, and Firebase init now run the backfill after they deploy the new server, as Cloudflare, Vercel, and Azure init already did. A backfill that stops leaves a working deployment, and the next init resumes it.
  - **Clearer error.** A transaction that runs out of attempts on a busy store now says so, instead of reporting a conflict.
- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- 4c7a992: fix(doctor): report a database without release labels' schema as unchecked and name its repair, print each issue's commands, and renew an expired Wrangler login in Cloudflare init
  - A dry run of the release label fill now reads one pair's counter and label index first. A database a 1.2 prerelease migrated, which lacks the `label` column or the `label_sequences` table, fails it with the database's error, instead of counting its releases as unlabeled.
  - Doctor reports that failure as `RELEASE_LABELS_UNCHECKED` and names the repair: the three `wrangler d1 execute` statements on Cloudflare, the release's migration run again with `supabase db query` on Supabase, and the migration elsewhere. `RELEASE_LABELS_MISSING` stays for a migrated database whose releases lack labels.
  - Doctor's plain output prints the commands an issue names under its resolution, unless the resolution already spells them out. A resolution ending in ":" was printed without its command.
  - Cloudflare init renews an expired Wrangler login with `wrangler whoami` before it asks for `wrangler login`, so `init --from-env-file` no longer stops at "Cloudflare Wrangler login is required." on a machine that logged in before.

- 4f7650b: A client request that answers 503 because the API key check threw now logs the error, so a Worker or function log shows why.
- d4341b4: Every native build now shows the app version its artifact reports, whatever the update strategy.

  **What is recorded.** `native_builds` records `native_app_version`, the artifact's own `CFBundleShortVersionString` or `versionName`. It is read when the build registers and never changes.
  - A build reads it from the app it built: the archived `.app` of an `.ipa`, the simulator `.app`, or the manifest of an `.apk` or `.aab`.
  - An import reads it from the imported artifact.
  - It is null when the artifact's can't be read, and on a build registered before it was recorded.
  - `app_version` is unchanged: it is still the version OTAs target, and it stays null on a fingerprint build.

  **Where it shows.**
  - **Console:** a fingerprint build's Target shows its version over the fingerprint, in the Native builds table, on its card, and on its page. A build without a version shows its fingerprint alone. An app-version build shows its version once, as before.
  - **`native-build find`:** names a fingerprint build's app version, and `--json` carries it on `nativeBuild`.
  - **Build summary:** a fingerprint build's heading names its version, such as `Android release 1.6.0 (66)`.

  The admin API takes `nativeAppVersion` on `POST /native-builds` and returns `native_app_version` on every native build.

  If a 1.2.0 prerelease migrated your database before this release, the column is missing; add it once. A database created from this release's migration already has it, so check first and skip the ALTER when `native_app_version` is listed.
  - Cloudflare D1, SQLite: run `PRAGMA table_info("native_builds");`. Only when no row is named `native_app_version`, run `ALTER TABLE "native_builds" ADD COLUMN "native_app_version" TEXT;`. SQLite has no `IF NOT EXISTS` for a column, and running the ALTER again fails with `duplicate column name`.
  - Supabase: `ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN IF NOT EXISTS "native_app_version" text COLLATE "C";` This is safe to run again.
  - PostgreSQL, Neon: `ALTER TABLE "native_builds" ADD COLUMN IF NOT EXISTS "native_app_version" text COLLATE "C";` This is safe to run again.
  - MySQL: run `SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'native_builds' AND column_name = 'native_app_version';`. Only when it returns 0, run ``ALTER TABLE `native_builds` ADD COLUMN `native_app_version` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;``. MySQL has no `IF NOT EXISTS` for a column.
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to do; a row without the field reads as null.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- e833260: feat(release): each bundle gets a label, `v1`, `v2`, …, numbered per channel and platform.
  - A deploy prints the bundle's label beside its ID, and `bundle list` shows it first. `--json` rows gain `label`, a number, or `null` until the database labels the bundle.
  - A label never changes, and no other bundle of that channel and platform takes it while the channel exists: deleting a bundle leaves a gap, disabling or enabling one keeps its label, and a rollback takes none. A promotion takes the target channel's next label, and prints `Label  production v5 (from staging v12)`.
  - `bundle show`, `update`, `enable`, `disable`, `delete` and `promote` take a label in place of the ID, with its channel and platform: `bundle show v12 -c production -p ios`.
  - Release catalogs carry each bundle's label, so apps can read it.
  - `hot-updater init` and `db migrate` label the bundles a database already holds, in the order they were deployed, and rebuild the catalogs that lack their labels. The first deploy to a channel and platform does it too. `hot-updater doctor` reports bundles without a label as `RELEASE_LABELS_MISSING`, and catalogs without them as `RELEASE_CATALOGS_WITHOUT_LABELS`, naming the command that migrates the database.
  - `db migrate` adds the `label` column to an existing `releases` table on PostgreSQL, MySQL and SQLite, including a database a 1.2 release candidate migrated. Drizzle and Prisma add it through their own tooling after `db generate`, and `db migrate` names it while it is missing.
  - A self-hosted server serves `GET /release-labels` and `POST /release-labels/fill` on its admin API. Against a server older than this release, the CLI says it can't look up labels: pass the bundle's ID.
  - Database adapters may implement the optional `migrations.addColumns`, which the SQL kit implements; `lateColumnStatements` gives migration-file generators the `ALTER TABLE` statements for columns added to existing tables.

- ee805d9: fix: 1.2.0 keeps one release catalog row per scope, with its 256 KiB limit, and drops the partitioned release catalogs that `next` carried after 1.2.0-rc.49. No published release had them. Gone: the `release_catalog_partitions` table in every migration, schema and scaffold; `db partition-catalogs`; `GET` and `POST /release-catalog-partitioning`; the app-version tiling kit and `DatabaseAdapter`'s `readSnapshot` and `maxQueriesPerRequest` in `@hot-updater/plugin-core`; and the partitioning parts of init, doctor and the docs.
  - **The size limit.** A release change whose catalog would be over 256 KiB is still refused before anything is written. The refusal now names the channel and platform, and says to disable or delete old bundles on that channel. Over `standaloneRepository` the server answers it as 400 `CATALOG_OVERSIZE`, which the CLI throws as `ReleaseCatalogCompilationError`, as in process; before, it was a 500.
  - **Doctor** warns `RELEASE_CATALOG_NEAR_LIMIT` when a scope's catalog reaches 80% of the limit, from the reads it already makes.
  - **Strong reads.** The MongoDB adapter reads on the primary, whatever read preference its client has. The Prisma and Drizzle adapters run every statement on the primary under a read-replica extension (`$primary()`) or `withReplicas` (`$primary`). The adapter contract page lists how each built-in adapter reads strongly, and the conformance suite checks that a read sees the write committed just before it.
  - **AWS.** The CloudFront distribution never caches a 500, 502, 503 or 504 (`ErrorCachingMinTTL: 0`, no replacement page), on a new distribution and on the existing one init updates.

- f1f0d01: A sandbox build's built-in bundle is no longer a patch base. `findNativeBuild(scope, { builtInOlderThan })` answers null for a sandbox scope without a read, so a deploy to a `sandbox-*` channel makes no patch from a sandbox build, and the CLI also passes over a sandbox build that an older server answers. Core refuses a new patch from a sandbox build's built-in bundle, in `updateBundle` and in a deploy's new bundles, with a 400 (one read of each new patch's base; a deploy without patches reads nothing more). Patches already stored stay.

  `hot-updater patch --base-artifact-id` refuses a sandbox build's built-in bundle in one line before it makes the patch, on any server: it pages the builds of the `sandbox-*` channels, where only sandbox builds register. When core refuses a patch, the CLI deletes the patch file it uploaded; any other failure, such as a lost answer after the server stored the patch, keeps the file.

  The Console names no patch base on a sandbox build's page and reads none: its Built-in bundle card says deploys make no patches from it, the Patches card's empty state says the same, and a release on a sandbox channel shows no native build. The Console no longer shows the `npx hot-updater testflight` command on any IPA. A sandbox IPA also gets no TestFlight clause under its QR code, and its App Store export says only that it doesn't install from the page. A build already on TestFlight keeps its store state.

- 211e584: Set a sandbox build's URL scheme on its scheme: `sandbox: { urlScheme: "acme-preview" }` in `hot-updater.config.ts` turns the sandbox on with that scheme, and `sandbox: true` keeps `hu-sandbox-<app ID>`. The config refuses a scheme that isn't lower case URI syntax of up to 64 characters, or is `http`, `https`, `file`, `data`, `javascript`, `true` or `false` (which Android's manifest compiles as booleans), and the build refuses one the app registers itself.

  The build registers the scheme in its sandbox URL type on iOS, which also records it in the Info.plist key `HOT_UPDATER_SANDBOX_URL_SCHEME`, and on the sandbox activity on Android, which also names it in `com.hotupdater.sandbox.URL_SCHEME`, and the scheme is part of the native build key. Import and registration read it from the artifact (on Android, the sandbox activity's link scheme that its meta-data names; on iOS, the one scheme of the sandbox URL type) into the registry's new `native_builds.sandbox_url_scheme`, `native-build find --json` returns it as `sandbox.urlScheme`, and the preview action's link and QR code use it, so a reused build keeps the scheme it was built with. A sandbox build accepts only its own scheme's links: another scheme's link "isn't a link for this app". A preview link's scheme is ASCII alone. The iOS build refuses an app whose own URL type is named `hot-updater-sandbox`, and, when it patches an app it patched before, anything but exactly one `hot-updater-sandbox` URL type holding the one recorded scheme. The patch, the artifact reader and the build itself read the recorded scheme by one rule: absent, it's a prerelease's build, read as before; present, it must be a lower-case ASCII scheme that the one `hot-updater-sandbox` URL type holds alone, or the build has no scheme of its own and refuses every link. Builds registered before the column read as the derived scheme.

  The column is part of the 1.2.0 migration. A SQL database a 1.2 prerelease already migrated needs it added by hand, before this version is deployed over it: until then, reads still work, but registering any native build, a normal one too, fails. Upgrade in this order: add the column, deploy the server, then upgrade the CLI. A new CLI that registers through `standaloneRepository` with an older server loses the scheme, since that server's admin route drops `sandboxUrlScheme`: the row stores null, and its links fall back to the derived scheme.
  - D1 or SQLite: `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme TEXT;`
  - Supabase: `ALTER TABLE hot_updater_v1_native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - PostgreSQL (Vercel, Neon, or your own): `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - MySQL: ``ALTER TABLE native_builds ADD COLUMN `sandbox_url_scheme` varchar(255) CHARACTER SET ascii COLLATE ascii_bin;``
  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  Key-value and document stores (DynamoDB, Firestore, Cosmos DB, MongoDB) need nothing: a row stored before the column has no such field, which reads as null. Nor does `standaloneRepository`, which stores nothing itself: its server's database takes the ALTER.

- Updated dependencies [819ef19]
- Updated dependencies [657a6a0]
- Updated dependencies [ba720fd]
- Updated dependencies [39021d1]
- Updated dependencies [b54eddc]
- Updated dependencies [51c4afb]
- Updated dependencies [24fc70c]
- Updated dependencies [610f038]
- Updated dependencies [21cf534]
- Updated dependencies [13cb1ee]
- Updated dependencies [8c675a2]
- Updated dependencies [ad99046]
- Updated dependencies [43605fd]
- Updated dependencies [28dfe97]
- Updated dependencies [36e1f23]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1e72e05]
- Updated dependencies [42f5b23]
- Updated dependencies [7709b2b]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [ef2db86]
- Updated dependencies [f7884ec]
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
- Updated dependencies [6d1b8f8]
- Updated dependencies [1ad0ebe]
- Updated dependencies [89cd5ce]
- Updated dependencies [08aee10]
- Updated dependencies [d4341b4]
- Updated dependencies [79c81f6]
- Updated dependencies [4d8e0d2]
- Updated dependencies [a823198]
- Updated dependencies [1e85609]
- Updated dependencies [ed37acf]
- Updated dependencies [b70e4ef]
- Updated dependencies [0d8a448]
- Updated dependencies [6b45f64]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
- Updated dependencies [4e4ddfb]
- Updated dependencies [97f063d]
- Updated dependencies [20006f2]
- Updated dependencies [f424a4e]
- Updated dependencies [3d95e55]
- Updated dependencies [f1f0d01]
- Updated dependencies [211e584]
- Updated dependencies [f35618e]
- Updated dependencies [8e77373]
- Updated dependencies [c463534]
- Updated dependencies [f017e61]
- Updated dependencies [5e7a045]
- Updated dependencies [2fd1c83]
- Updated dependencies [5358377]
  - @hot-updater/plugin-core@1.2.0
  - @hot-updater/protocol@1.2.0
  - @hot-updater/plugin-insights@1.2.0
  - @hot-updater/plugin-remote-config@1.2.0
  - @hot-updater/plugin-api-keys@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-core@1.2.0-rc.65
  - @hot-updater/plugin-insights@1.2.0-rc.65
  - @hot-updater/plugin-remote-config@1.2.0-rc.65
  - @hot-updater/plugin-api-keys@1.2.0-rc.65

## 1.2.0-rc.64

### Patch Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- Updated dependencies [b70e4ef]
  - @hot-updater/plugin-core@1.2.0-rc.64
  - @hot-updater/protocol@1.2.0-rc.64
  - @hot-updater/plugin-api-keys@1.2.0-rc.64
  - @hot-updater/plugin-insights@1.2.0-rc.64
  - @hot-updater/plugin-remote-config@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.63
  - @hot-updater/plugin-api-keys@1.2.0-rc.63
  - @hot-updater/plugin-insights@1.2.0-rc.63
  - @hot-updater/plugin-core@1.2.0-rc.63
  - @hot-updater/plugin-remote-config@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.62
  - @hot-updater/plugin-api-keys@1.2.0-rc.62
  - @hot-updater/plugin-insights@1.2.0-rc.62
  - @hot-updater/plugin-core@1.2.0-rc.62
  - @hot-updater/plugin-remote-config@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.61
  - @hot-updater/plugin-api-keys@1.2.0-rc.61
  - @hot-updater/plugin-insights@1.2.0-rc.61
  - @hot-updater/plugin-core@1.2.0-rc.61
  - @hot-updater/plugin-remote-config@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.60
  - @hot-updater/plugin-api-keys@1.2.0-rc.60
  - @hot-updater/plugin-insights@1.2.0-rc.60
  - @hot-updater/plugin-core@1.2.0-rc.60
  - @hot-updater/plugin-remote-config@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- ef2db86: The Insights release-ref backfill and the release-label fill now fit a store's write capacity.
  - **Smaller transactions and a pause when the store is busy.** `hot-updater init` caps an AWS table at 100 write units a second, and one backfill transaction of 13 event rewrites costs about 260 of them. DynamoDB throttled the backfill until a transaction ran out of attempts, and init stopped before it deployed the server. Both bulk writers now halve their transactions whenever the store stays busy through a transaction's attempts, as they already did for a transaction too large to write. They also wait before writing again: 1 second, doubling after each further busy refusal and starting over after a commit. A refusal after the 32-second wait fails the run, and the next run resumes it.
  - **One batch size per run.** The backfill keeps one batch size for the whole run, so it no longer reads a refused batch again at full size.
  - **Backfill after deploy.** AWS, Supabase, and Firebase init now run the backfill after they deploy the new server, as Cloudflare, Vercel, and Azure init already did. A backfill that stops leaves a working deployment, and the next init resumes it.
  - **Clearer error.** A transaction that runs out of attempts on a busy store now says so, instead of reporting a conflict.
- Updated dependencies [ef2db86]
  - @hot-updater/plugin-insights@1.2.0-rc.59
  - @hot-updater/plugin-core@1.2.0-rc.59
  - @hot-updater/plugin-api-keys@1.2.0-rc.59
  - @hot-updater/plugin-remote-config@1.2.0-rc.59
  - @hot-updater/protocol@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- Updated dependencies [7709b2b]
- Updated dependencies [e7ae1dc]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0-rc.58
  - @hot-updater/plugin-insights@1.2.0-rc.58
  - @hot-updater/plugin-core@1.2.0-rc.58
  - @hot-updater/plugin-remote-config@1.2.0-rc.58
  - @hot-updater/plugin-api-keys@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- 4f7650b: A client request that answers 503 because the API key check threw now logs the error, so a Worker or function log shows why.
- @hot-updater/protocol@1.2.0-rc.57
  - @hot-updater/plugin-api-keys@1.2.0-rc.57
  - @hot-updater/plugin-insights@1.2.0-rc.57
  - @hot-updater/plugin-core@1.2.0-rc.57
  - @hot-updater/plugin-remote-config@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.56
  - @hot-updater/plugin-api-keys@1.2.0-rc.56
  - @hot-updater/plugin-insights@1.2.0-rc.56
  - @hot-updater/plugin-core@1.2.0-rc.56
  - @hot-updater/plugin-remote-config@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.55
  - @hot-updater/plugin-api-keys@1.2.0-rc.55
  - @hot-updater/plugin-insights@1.2.0-rc.55
  - @hot-updater/plugin-core@1.2.0-rc.55
  - @hot-updater/plugin-remote-config@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.54
  - @hot-updater/plugin-api-keys@1.2.0-rc.54
  - @hot-updater/plugin-insights@1.2.0-rc.54
  - @hot-updater/plugin-core@1.2.0-rc.54
  - @hot-updater/plugin-remote-config@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.53
  - @hot-updater/plugin-api-keys@1.2.0-rc.53
  - @hot-updater/plugin-insights@1.2.0-rc.53
  - @hot-updater/plugin-core@1.2.0-rc.53
  - @hot-updater/plugin-remote-config@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- 610f038: fix(server): never call a release catalog stale, or rewrite it without its fields, because a later Hot Updater compiled fields this one doesn't know
  - An rc.50 CLI against catalogs rc.51 compiled with labels reported `RELEASE_CATALOG_STALE` on every labeled scope, and its deploy or `bundle update` rewrote the scope's catalog without labels, so apps read `getReleaseLabel()` as null until a newer CLI rebuilt it. From this release on, an older Hot Updater handles a later one's catalogs safely.
  - Core compares a stored catalog by the fields its compiler writes. A catalog that matches in those, with keys only a later release writes, is verified: doctor reports no issue, and a rebuild or the label fill leaves it as it is.
  - A release change in such a scope, such as a deploy, `bundle update`, or enabling or disabling a bundle, is refused with `CATALOG_FROM_LATER_RELEASE` before anything is written: "The ios release catalog of channel "production" was written by a later Hot Updater. Upgrade hot-updater, then try again." A standalone server's refusal reaches its CLI with the same code.
  - `hot-updater deploy` to both platforms ends a refusal core words for the user, this one or a catalog over its size limit, with that message and exit code 1. Before, it printed a stack trace.

- Updated dependencies [610f038]
- Updated dependencies [f35618e]
  - @hot-updater/plugin-core@1.2.0-rc.52
  - @hot-updater/plugin-api-keys@1.2.0-rc.52
  - @hot-updater/plugin-insights@1.2.0-rc.52
  - @hot-updater/plugin-remote-config@1.2.0-rc.52
  - @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- 4c7a992: fix(doctor): report a database without release labels' schema as unchecked and name its repair, print each issue's commands, and renew an expired Wrangler login in Cloudflare init
  - A dry run of the release label fill now reads one pair's counter and label index first. A database a 1.2 prerelease migrated, which lacks the `label` column or the `label_sequences` table, fails it with the database's error, instead of counting its releases as unlabeled.
  - Doctor reports that failure as `RELEASE_LABELS_UNCHECKED` and names the repair: the three `wrangler d1 execute` statements on Cloudflare, the release's migration run again with `supabase db query` on Supabase, and the migration elsewhere. `RELEASE_LABELS_MISSING` stays for a migrated database whose releases lack labels.
  - Doctor's plain output prints the commands an issue names under its resolution, unless the resolution already spells them out. A resolution ending in ":" was printed without its command.
  - Cloudflare init renews an expired Wrangler login with `wrangler whoami` before it asks for `wrangler login`, so `init --from-env-file` no longer stops at "Cloudflare Wrangler login is required." on a machine that logged in before.

- e833260: feat(release): each bundle gets a label, `v1`, `v2`, …, numbered per channel and platform.
  - A deploy prints the bundle's label beside its ID, and `bundle list` shows it first. `--json` rows gain `label`, a number, or `null` until the database labels the bundle.
  - A label never changes, and no other bundle of that channel and platform takes it while the channel exists: deleting a bundle leaves a gap, disabling or enabling one keeps its label, and a rollback takes none. A promotion takes the target channel's next label, and prints `Label  production v5 (from staging v12)`.
  - `bundle show`, `update`, `enable`, `disable`, `delete` and `promote` take a label in place of the ID, with its channel and platform: `bundle show v12 -c production -p ios`.
  - Release catalogs carry each bundle's label, so apps can read it.
  - `hot-updater init` and `db migrate` label the bundles a database already holds, in the order they were deployed, and rebuild the catalogs that lack their labels. The first deploy to a channel and platform does it too. `hot-updater doctor` reports bundles without a label as `RELEASE_LABELS_MISSING`, and catalogs without them as `RELEASE_CATALOGS_WITHOUT_LABELS`, naming the command that migrates the database.
  - `db migrate` adds the `label` column to an existing `releases` table on PostgreSQL, MySQL and SQLite, including a database a 1.2 release candidate migrated. Drizzle and Prisma add it through their own tooling after `db generate`, and `db migrate` names it while it is missing.
  - A self-hosted server serves `GET /release-labels` and `POST /release-labels/fill` on its admin API. Against a server older than this release, the CLI says it can't look up labels: pass the bundle's ID.
  - Database adapters may implement the optional `migrations.addColumns`, which the SQL kit implements; `lateColumnStatements` gives migration-file generators the `ALTER TABLE` statements for columns added to existing tables.

- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
  - @hot-updater/protocol@1.2.0-rc.51
  - @hot-updater/plugin-core@1.2.0-rc.51
  - @hot-updater/plugin-insights@1.2.0-rc.51
  - @hot-updater/plugin-remote-config@1.2.0-rc.51
  - @hot-updater/plugin-api-keys@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

- f7884ec: fix(server): an update check of a scope without a catalog reads the database once per 5 seconds, like a scope that has one.
  - A store version before its first OTA release has no catalog, and the server read the database on every update check for it. Firebase, Azure and Supabase have no CDN in front, so every such check cost one database read. The server's 5-second per-scope memo now remembers the missing catalog too. Concurrent checks still share one read.
  - A remembered miss never pushes a live catalog out of the memo. Past its 128 scopes, expired entries go first, then the oldest miss.
  - A scope's first release shows within 5 seconds at the origin, and within 15 seconds behind a CDN, as a deploy to a scope that has a catalog already did.

- 9851868: fix(server): an update check reads its scope's catalog once per 5 seconds, whatever app version asks, and the Console's iOS devices page reads one page of the registry.
  - The server's 5-second catalog memo was keyed by scope and app version, but the catalog row is per scope. Twenty app versions of one channel and platform read the same row twenty times. They now share one read and one parse of the row, and each check is projected for its own app version.
  - The Console's iOS devices page read the whole registry, pending requests included, on every view and refocus. It now lists 50 devices a page, newest first, with Previous, Next and Newest, as the native build list does. An iPhone that registers still sees its approval when Safari comes back to the page.
  - The release list, its folds and a native build's patch pages stay fresh for a minute, so switching back to the tab no longer reads them again. Changes made in the Console still refresh them at once.

- 21cf534: fix(cli): channel lookups, `bundle list`, and `doctor` no longer read whole tables.
  - **Channels by ID.** `bundle list`, `bundle show`, `bundle promote`, `native-build delete`, and `insights --bundle` used to read every channel to name the ones they show. They now read only those channels, in one batch read. `bundle list --channel` finds the channel by its name. The preview and release actions run `bundle list -c <channel> -p <platform> --limit 1` after every deploy, and that now reads 2 rows, however many preview channels a project keeps. Core adds `getChannels(ids)`, and `listChannels` takes an optional page.
  - **Admin `GET /channels`** also takes `ids=<channel id>,...` (1 to 100) and `limit`/`cursor` pages by name. Without them it answers every channel, as before. A CLI on this release still works with an older self-hosted server, which ignores the new parameters.
  - **`bundle list --platform` without `--channel`, and `--target-app-version`,** read at most 5 pages of 100 bundles. When nothing matched by then, the list prints how many bundles it scanned and a `--cursor` to continue, or you can narrow it with `--channel`. With `--json`, that line goes to stderr.
  - **`hot-updater doctor`** checks the scopes in the catalog index, and finds every scope with releases but no catalog row by seeking from one scope to the next: one limit-1 read per scope. It no longer reads every release, and its reads grow with scopes, not with releases or channels: 4 rows per scope with one enabled release, where it read the scope's releases plus 7. Core adds `listReleaseScopeKeys`, and the admin API `GET /release-scopes` (`limit` up to 100, `cursor`). Against a self-hosted server without that route, doctor checks the scopes with a catalog row and warns `RELEASE_SCOPES_UNCHECKED`, naming the server as older. When a scope with a catalog row and releases is missing from the walk, doctor warns `RELEASE_SCOPES_UNINDEXED` and names the migration that writes the missing index items.
  - **Catalog preflight** (`preflightReleaseCatalogRebuild`, `POST /release-catalogs/:scopeKey/preflight`) reads the catalog row once and the scope's enabled releases, outside a transaction: 2 reads where it took 6.
  - **Core schema:** `releases` declares a `scopes` index ordered by scope key. SQL and MongoDB read it through the existing `byScope` index, so their schemas don't change. DynamoDB, Firestore, and Cosmos DB keep one index item per release. Every migration (`hot-updater init` for a managed deployment, `db migrate` for your own server) writes the items that releases lack: those stored before 1.2.0, and those a 1.1.x server still running after the migration writes, since its schema fence keeps a check that passed. `db migrate` on a database whose schema settings match offers that write when it finds releases without their item. Each migration on those stores reads every release and its index item once. A database adapter's `migrations` may implement the optional `fillIndex(table, index, { dryRun })`; the key-value kit does.
  - **Admin `POST /ios-devices/in-build`** takes at most 100 IDs a request, and answers 400 for more. The standalone client sends devices in requests of 100. `POST /bundles/delete` stays uncapped: a released `doctor --fix` sends every unreferenced artifact in one request.

- 36e1f23: fix(db): the Drizzle schema converges under `drizzle-kit push`, and `db migrate` refuses a newer or incomplete schema.
  - `hot-updater db generate` writes a Drizzle schema that matches what drizzle-kit reads back, so a second `drizzle-kit push` plans nothing. The push after upgrading adds only the new tables and indexes, with no data-loss prompt. On PostgreSQL its columns leave out `COLLATE "C"`, which `db migrate` sets where the database lacks it. On MySQL, apply it with `drizzle-kit generate` and `drizzle-kit migrate`. A project that applies it with `drizzle-kit generate` deletes the statements on Hot Updater's existing tables and indexes from the first migration after upgrading, as the 1.2.0 upgrade notes say.
  - `db migrate` and a managed provider's init refuse a database whose `schema.core` is newer than this release's. They write nothing and name the version to upgrade to. Doctor reports it as `SCHEMA_NEWER_THAN_CLI` with the same step.
  - On Drizzle and Prisma, `db migrate` checks that every table and index exists before it writes the settings rows, and names what is missing. Doctor reports it as `SCHEMA_TABLES_MISSING`.
  - `hot-updater doctor` exits after a passing run on a MySQL or MongoDB config.
  - `db migrate` lists only the tables and indexes it creates, and the settings it changes.

- ee805d9: fix: 1.2.0 keeps one release catalog row per scope, with its 256 KiB limit, and drops the partitioned release catalogs that `next` carried after 1.2.0-rc.49. No published release had them. Gone: the `release_catalog_partitions` table in every migration, schema and scaffold; `db partition-catalogs`; `GET` and `POST /release-catalog-partitioning`; the app-version tiling kit and `DatabaseAdapter`'s `readSnapshot` and `maxQueriesPerRequest` in `@hot-updater/plugin-core`; and the partitioning parts of init, doctor and the docs.
  - **The size limit.** A release change whose catalog would be over 256 KiB is still refused before anything is written. The refusal now names the channel and platform, and says to disable or delete old bundles on that channel. Over `standaloneRepository` the server answers it as 400 `CATALOG_OVERSIZE`, which the CLI throws as `ReleaseCatalogCompilationError`, as in process; before, it was a 500.
  - **Doctor** warns `RELEASE_CATALOG_NEAR_LIMIT` when a scope's catalog reaches 80% of the limit, from the reads it already makes.
  - **Strong reads.** The MongoDB adapter reads on the primary, whatever read preference its client has. The Prisma and Drizzle adapters run every statement on the primary under a read-replica extension (`$primary()`) or `withReplicas` (`$primary`). The adapter contract page lists how each built-in adapter reads strongly, and the conformance suite checks that a read sees the write committed just before it.
  - **AWS.** The CloudFront distribution never caches a 500, 502, 503 or 504 (`ErrorCachingMinTTL: 0`, no replacement page), on a new distribution and on the existing one init updates.

- Updated dependencies [24fc70c]
- Updated dependencies [21cf534]
- Updated dependencies [36e1f23]
- Updated dependencies [f7884ec]
  - @hot-updater/plugin-core@1.2.0-rc.50
  - @hot-updater/plugin-insights@1.2.0-rc.50
  - @hot-updater/plugin-api-keys@1.2.0-rc.50
  - @hot-updater/plugin-remote-config@1.2.0-rc.50
  - @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.49
  - @hot-updater/plugin-api-keys@1.2.0-rc.49
  - @hot-updater/plugin-insights@1.2.0-rc.49
  - @hot-updater/plugin-core@1.2.0-rc.49
  - @hot-updater/plugin-remote-config@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.48
  - @hot-updater/plugin-api-keys@1.2.0-rc.48
  - @hot-updater/plugin-insights@1.2.0-rc.48
  - @hot-updater/plugin-core@1.2.0-rc.48
  - @hot-updater/plugin-remote-config@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.47
  - @hot-updater/plugin-api-keys@1.2.0-rc.47
  - @hot-updater/plugin-insights@1.2.0-rc.47
  - @hot-updater/plugin-core@1.2.0-rc.47
  - @hot-updater/plugin-remote-config@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.46
  - @hot-updater/plugin-api-keys@1.2.0-rc.46
  - @hot-updater/plugin-insights@1.2.0-rc.46
  - @hot-updater/plugin-core@1.2.0-rc.46
  - @hot-updater/plugin-remote-config@1.2.0-rc.46

## 1.2.0-rc.45

### Patch Changes

- 39021d1: perf(server): four admin reads no longer grow with the size of a table. None of them is on a device's update path.
  - **`native-build import`** finds an artifact that is already registered with one read of the unique `min_bundle_id` index. It no longer pages through the whole native build registry. Core adds `findNativeBuildByBuiltInBundle(bundleId)`, and the admin API adds the route `GET /native-builds/built-in/:bundleId`. A self-hosted server without this route answers 404, and the CLI asks you to upgrade it.
  - **`findNativeBuild(scope, { builtInOlderThan })`**, the lookup a deploy uses to pick its patch base, keeps its result: the newest build of the scope whose built-in bundle is older than the bundle. When newer builds are in the way, it now reads at most 5 pages of 20 builds before the newest. It answers null when none of those 100 builds qualifies, where it used to read the whole scope. A deploy then makes no automatic patch, as it does for a scope with no older build.
  - **The iOS device registry's account**, read before any claim, comes from one read of a new `ios_devices_byRegistration (registered_at_ms, id)` index. The registry is no longer scanned 200 rows at a time.
  - **The Console's device list for an `.ipa`** names its devices from the registry's registered and approved devices, read by status, which Apple's device cap bounds. It no longer reads the pending requests any signed-in user can add, and makes no request per device.

  If a 1.2.0 prerelease migrated your database before this release:
  - **SQL and MongoDB** answer correctly without the index, which only makes the read fast. Create it once with the statement below; it is safe to run again.
  - **DynamoDB, Firestore, and Cosmos DB** keep no copy of the new index for a row written before it. Such a row is missed only by the account read of a registry with no account claimed yet. Builds always claim the account before they register a device, so that combination doesn't occur.

  The statements:
  - Cloudflare D1, SQLite, PostgreSQL, Neon: `CREATE INDEX IF NOT EXISTS "ios_devices_byRegistration" ON "ios_devices" ("registered_at_ms", "id");`
  - Supabase: `CREATE INDEX IF NOT EXISTS "hot_updater_v1_ios_devices_byRegistration" ON "hot_updater_v1_ios_devices" ("registered_at_ms", "id");`
  - MySQL: run `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'ios_devices' AND index_name = 'ios_devices_byRegistration';`. Only when it returns 0, run ``CREATE INDEX `ios_devices_byRegistration` ON `ios_devices` (`registered_at_ms`, `id`);``.
  - MongoDB: `db.ios_devices.createIndex({ registered_at_ms: 1, id: 1 }, { name: "byRegistration" })`, with your collection prefix.
  - DynamoDB, Firestore, Cosmos DB: nothing to run.

- Updated dependencies [39021d1]
- Updated dependencies [51c4afb]
- Updated dependencies [08aee10]
  - @hot-updater/plugin-core@1.2.0-rc.45
  - @hot-updater/plugin-api-keys@1.2.0-rc.45
  - @hot-updater/plugin-insights@1.2.0-rc.45
  - @hot-updater/plugin-remote-config@1.2.0-rc.45
  - @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
  - @hot-updater/plugin-core@1.2.0-rc.44
  - @hot-updater/plugin-api-keys@1.2.0-rc.44
  - @hot-updater/plugin-insights@1.2.0-rc.44
  - @hot-updater/plugin-remote-config@1.2.0-rc.44
  - @hot-updater/protocol@1.2.0-rc.44

## 1.2.0-rc.43

### Minor Changes

- 6d1b8f8: A pull request preview can offer an iPhone build and a Simulator build of the same native code, and the Console links them.

  **Preview action.** `ios-scheme` takes several schemes, comma-separated, such as `sandbox, sandboxSimulator`.
  - **One run, one bundle, one comment.**
    - Each scheme's build is found, or built, before the platform's single bundle deploys.
    - The schemes must build the same native code. Schemes with different fingerprints or app versions fail the platform before anything deploys.
    - A scheme that fails doesn't stop the others. The comment names it, and `ios-build-log` lists every failed scheme's log.
  - **Outputs.** With several schemes, each `previews` entry carries its `scheme`, and the platform's other outputs are its first successful scheme's. `ios-submit` takes one `ios-scheme`.
  - **A single scheme** works exactly as before. The one change is a sandbox Simulator scheme: its comment and `ios-install-url` give `npx hot-updater native-build install <id> --open <channel>` instead of a QR code a Simulator can't scan.

  **CLI.** `hot-updater native-build install <id> --open <channel>` installs a sandbox Simulator build on the selected Simulator and opens the channel's latest bundle through its preview link, as the QR code does on a phone. It refuses a normal build, which opens the channel it embeds. A sandbox build of an app version installs and launches as it is, since its link would need a fingerprint, and the command says so.

  **`native-build find --scheme`** finds the newest build of the scheme's own artifact kind, so a newer Simulator `.app` of the same channel and fingerprint no longer hides the `.ipa`, or the reverse, and a preview reuses each one instead of building or downloading it again.

  **Console.** The Install card of a sandbox build switches between **iPhone** and **Simulator**, a link to the newest build of the other target of the same native code, when there is one.
  - An `.ipa` qualifies when it was exported for direct install, no store took it, and it isn't the store build. The same rule applies on both sides.
  - The build page reads it with one more query. The Native builds list and its pages are unchanged.

  **Core.**
  - `findNativeBuild(scope, { artifactKind })` reads a new `native_builds_byScopeKind (scope_key, artifact_kind, id)` index, and keeps to the kind with `buildKey` or `storeBuild` too. When the index has no row, it falls back to the scope's newest row and keeps it only if its kind matches.
  - `findNativeBuildSibling(build)` is new, with the admin route `GET /native-builds/:id/sibling`.

  If a 1.2.0 prerelease migrated your database before this release:
  - **SQL and MongoDB** find any matching row with or without the index, since they read rows by their fields. Create the index once for speed; this is safe to run again.
  - **DynamoDB, Firestore, and Cosmos DB** keep no copy of the new index for a row written before it. Such a build is found only while it is its scope's newest. A cached build behind a newer build of the other kind, such as an `.app` behind a newer `.ipa`, isn't found until the native code changes. The cost is a download of the build again, never a build of the wrong kind.

  The statements:
  - Cloudflare D1, SQLite, PostgreSQL, Neon: `CREATE INDEX IF NOT EXISTS "native_builds_byScopeKind" ON "native_builds" ("scope_key", "artifact_kind", "id");`
  - Supabase: `CREATE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byScopeKind" ON "hot_updater_v1_native_builds" ("scope_key", "artifact_kind", "id");`
  - MySQL: run `SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'native_builds' AND index_name = 'native_builds_byScopeKind';`. Only when it returns 0, run ``CREATE INDEX `native_builds_byScopeKind` ON `native_builds` (`scope_key`, `artifact_kind`, `id`);``.
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to run.

### Patch Changes

- Updated dependencies [6d1b8f8]
  - @hot-updater/plugin-core@1.2.0-rc.43
  - @hot-updater/plugin-api-keys@1.2.0-rc.43
  - @hot-updater/plugin-insights@1.2.0-rc.43
  - @hot-updater/plugin-remote-config@1.2.0-rc.43
  - @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.42
  - @hot-updater/plugin-api-keys@1.2.0-rc.42
  - @hot-updater/plugin-insights@1.2.0-rc.42
  - @hot-updater/plugin-core@1.2.0-rc.42
  - @hot-updater/plugin-remote-config@1.2.0-rc.42

## 1.2.0-rc.41

### Minor Changes

- 97f063d: Sandbox builds live on the project's channel. A sandbox build embeds the channel `channel set` writes, or `-c`, like any scheme's build, and registers on it, so in a pull request preview it is one more native build on `pr-<n>`. The `sandbox-<scheme>` channels are no longer reserved: a normal build can use a channel named `sandbox-*`, and nothing about a channel makes a build a sandbox build. The artifact's sandbox layer and the registry's `is_sandbox` do.
  - Pull requests reuse a sandbox build across channels. Its registry scope names no channel: the app ID its artifact reports, its URL scheme, its artifact kind, and whether it installs directly (APK, simulator `.app`, ad hoc `.ipa`) or through a store (AAB, App Store `.ipa`). `native-build find --scheme <sandbox scheme>` finds it on any channel, and `--json`'s `sandbox` names the found build's `channel` in place of `otherBuilds`. A store build never hides an installable ad hoc build of the same native code, nor the reverse. An `.ipa` whose export no profile confirmed is never reused. Sandbox previews need the `fingerprint` update strategy to tell native changes apart.
  - A sandbox registration needs `sandboxUrlScheme` and the new `sandboxAppId`. `GET /native-builds/latest` takes `sandboxAppId`, `sandboxUrlScheme`, `artifactKind` and `distribution`, all four or none, and `NativeBuildScope` takes `sandbox` for them.
  - `native-build find --json` adds `iosDevices` for a found ad hoc `.ipa`: whether it still installs on the device registry's iPhones. For an iPhone the `.ipa` lacks, it reads Apple's devices with the scheme's `signing.ascApiKey`, as a build does, and writes nothing. The preview action builds again, with `--no-cache`, when a build now would add one (enabled at Apple, or approved and not at Apple yet), or the profile expired or can't be read. An iPhone Apple has disabled or refused, another account's, one in a registry another Apple account holds, or one a scheme can't add (no `signing.ascApiKey`, a pinned profile, or an export other than `release-testing`, as the build decides), gets a note in the job's log and no build. `findIosDeviceAccount()` and `GET /ios-devices/account` read the registry's Apple account without claiming it.
  - The preview action keeps sandbox builds when a pull request closes, merged or not: `channel delete --native-builds --keep-sandbox-builds` deletes the bundles and normal builds and keeps the sandbox builds and their channel, and succeeds with `reason: "sandbox_builds"` and `keptNativeBuildIds` when nothing else is left. Delete a kept build with `native-build delete` or `channel delete --native-builds`.
  - `ios-install-url` is the Console build page for a direct-install `.ipa`, where "Install on iPhone" checks the device. `ios-download-url` keeps the `.ipa` itself.
  - The comment names the pull request whose sandbox build a preview reuses, and the Console's "newer build" suggestion for an iPhone finds a sandbox build another pull request made.
  - The release action refuses a sandbox scheme on any channel.
  - `@hot-updater/protocol/native-artifact` drops `sandboxChannelOf` and `isSandboxChannel`, `sandboxArtifactProblem` takes no channel.

  For a release candidate already in use:
  - `android-fallback-scheme` and `ios-fallback-scheme` are removed. Remove them from your workflow: a pull request with new native code gets a new sandbox build.
  - Deploy the server first, then the CLI (1.2.0-rc.41 or later), the actions and the Console. A server of this release refuses an older CLI's sandbox registration, which sends no `sandboxAppId`, and says to upgrade the CLI. An older CLI's lookup also misses the new builds.
  - No migration runs. Sandbox builds already on `sandbox-*` channels stay where they are, and the first preview after the upgrade builds a new sandbox build once per platform. Delete the old ones with `npx hot-updater channel delete sandbox-<scheme> --native-builds` once you no longer need them.

### Patch Changes

- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41
  - @hot-updater/plugin-core@1.2.0-rc.41
  - @hot-updater/plugin-insights@1.2.0-rc.41
  - @hot-updater/plugin-remote-config@1.2.0-rc.41
  - @hot-updater/plugin-api-keys@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.40
  - @hot-updater/plugin-api-keys@1.2.0-rc.40
  - @hot-updater/plugin-insights@1.2.0-rc.40
  - @hot-updater/plugin-core@1.2.0-rc.40
  - @hot-updater/plugin-remote-config@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.39
  - @hot-updater/plugin-api-keys@1.2.0-rc.39
  - @hot-updater/plugin-insights@1.2.0-rc.39
  - @hot-updater/plugin-core@1.2.0-rc.39
  - @hot-updater/plugin-remote-config@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.38
  - @hot-updater/plugin-api-keys@1.2.0-rc.38
  - @hot-updater/plugin-insights@1.2.0-rc.38
  - @hot-updater/plugin-core@1.2.0-rc.38
  - @hot-updater/plugin-remote-config@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.37
  - @hot-updater/plugin-api-keys@1.2.0-rc.37
  - @hot-updater/plugin-insights@1.2.0-rc.37
  - @hot-updater/plugin-core@1.2.0-rc.37
  - @hot-updater/plugin-remote-config@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.36
  - @hot-updater/plugin-api-keys@1.2.0-rc.36
  - @hot-updater/plugin-insights@1.2.0-rc.36
  - @hot-updater/plugin-core@1.2.0-rc.36
  - @hot-updater/plugin-remote-config@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- f1f0d01: A sandbox build's built-in bundle is no longer a patch base. `findNativeBuild(scope, { builtInOlderThan })` answers null for a sandbox scope without a read, so a deploy to a `sandbox-*` channel makes no patch from a sandbox build, and the CLI also passes over a sandbox build that an older server answers. Core refuses a new patch from a sandbox build's built-in bundle, in `updateBundle` and in a deploy's new bundles, with a 400 (one read of each new patch's base; a deploy without patches reads nothing more). Patches already stored stay.

  `hot-updater patch --base-artifact-id` refuses a sandbox build's built-in bundle in one line before it makes the patch, on any server: it pages the builds of the `sandbox-*` channels, where only sandbox builds register. When core refuses a patch, the CLI deletes the patch file it uploaded; any other failure, such as a lost answer after the server stored the patch, keeps the file.

  The Console names no patch base on a sandbox build's page and reads none: its Built-in bundle card says deploys make no patches from it, the Patches card's empty state says the same, and a release on a sandbox channel shows no native build. The Console no longer shows the `npx hot-updater testflight` command on any IPA. A sandbox IPA also gets no TestFlight clause under its QR code, and its App Store export says only that it doesn't install from the page. A build already on TestFlight keeps its store state.

- Updated dependencies [f1f0d01]
  - @hot-updater/plugin-core@1.2.0-rc.35
  - @hot-updater/plugin-api-keys@1.2.0-rc.35
  - @hot-updater/plugin-insights@1.2.0-rc.35
  - @hot-updater/plugin-remote-config@1.2.0-rc.35
  - @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.34
  - @hot-updater/plugin-api-keys@1.2.0-rc.34
  - @hot-updater/plugin-insights@1.2.0-rc.34
  - @hot-updater/plugin-core@1.2.0-rc.34
  - @hot-updater/plugin-remote-config@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.33
  - @hot-updater/plugin-api-keys@1.2.0-rc.33
  - @hot-updater/plugin-insights@1.2.0-rc.33
  - @hot-updater/plugin-core@1.2.0-rc.33
  - @hot-updater/plugin-remote-config@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.32
  - @hot-updater/plugin-api-keys@1.2.0-rc.32
  - @hot-updater/plugin-insights@1.2.0-rc.32
  - @hot-updater/plugin-core@1.2.0-rc.32
  - @hot-updater/plugin-remote-config@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- d4341b4: Every native build now shows the app version its artifact reports, whatever the update strategy.

  **What is recorded.** `native_builds` records `native_app_version`, the artifact's own `CFBundleShortVersionString` or `versionName`. It is read when the build registers and never changes.
  - A build reads it from the app it built: the archived `.app` of an `.ipa`, the simulator `.app`, or the manifest of an `.apk` or `.aab`.
  - An import reads it from the imported artifact.
  - It is null when the artifact's can't be read, and on a build registered before it was recorded.
  - `app_version` is unchanged: it is still the version OTAs target, and it stays null on a fingerprint build.

  **Where it shows.**
  - **Console:** a fingerprint build's Target shows its version over the fingerprint, in the Native builds table, on its card, and on its page. A build without a version shows its fingerprint alone. An app-version build shows its version once, as before.
  - **`native-build find`:** names a fingerprint build's app version, and `--json` carries it on `nativeBuild`.
  - **Build summary:** a fingerprint build's heading names its version, such as `Android release 1.6.0 (66)`.

  The admin API takes `nativeAppVersion` on `POST /native-builds` and returns `native_app_version` on every native build.

  If a 1.2.0 prerelease migrated your database before this release, the column is missing; add it once. A database created from this release's migration already has it, so check first and skip the ALTER when `native_app_version` is listed.
  - Cloudflare D1, SQLite: run `PRAGMA table_info("native_builds");`. Only when no row is named `native_app_version`, run `ALTER TABLE "native_builds" ADD COLUMN "native_app_version" TEXT;`. SQLite has no `IF NOT EXISTS` for a column, and running the ALTER again fails with `duplicate column name`.
  - Supabase: `ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN IF NOT EXISTS "native_app_version" text COLLATE "C";` This is safe to run again.
  - PostgreSQL, Neon: `ALTER TABLE "native_builds" ADD COLUMN IF NOT EXISTS "native_app_version" text COLLATE "C";` This is safe to run again.
  - MySQL: run `SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'native_builds' AND column_name = 'native_app_version';`. Only when it returns 0, run ``ALTER TABLE `native_builds` ADD COLUMN `native_app_version` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;``. MySQL has no `IF NOT EXISTS` for a column.
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to do; a row without the field reads as null.

- Updated dependencies [d4341b4]
  - @hot-updater/plugin-core@1.2.0-rc.31
  - @hot-updater/protocol@1.2.0-rc.31
  - @hot-updater/plugin-api-keys@1.2.0-rc.31
  - @hot-updater/plugin-insights@1.2.0-rc.31
  - @hot-updater/plugin-remote-config@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.30
  - @hot-updater/plugin-api-keys@1.2.0-rc.30
  - @hot-updater/plugin-insights@1.2.0-rc.30
  - @hot-updater/plugin-core@1.2.0-rc.30
  - @hot-updater/plugin-remote-config@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.29
  - @hot-updater/plugin-api-keys@1.2.0-rc.29
  - @hot-updater/plugin-insights@1.2.0-rc.29
  - @hot-updater/plugin-core@1.2.0-rc.29
  - @hot-updater/plugin-remote-config@1.2.0-rc.29

## 1.2.0-rc.28

### Minor Changes

- 43605fd: Native builds and Bundles now lead with the rows that matter and fold the rest where they sit.
  - **Native builds** lead with the newest build of each distribution path, and with the store build. A distribution path is a platform, a channel, sandbox or not, and how the build reaches people: the store track it was submitted to, or else its artifact. An `.ipa` is split by its export method.
  - **Bundles** lead with the reachable bundles. The selected bundle shows as a row wherever it sits.
  - **Folds.** Every run of other rows between two leading rows is one fold in its place, such as "5 older builds" or "2 unreachable bundles". Each fold opens on its own and shows exactly those rows, in order.
  - **Filters.** The Disabled and artifact filters fold nothing.

  **Paging.** A page holds 20 leading rows, plus the run under its last one, so the next page starts with a leading row.
  - The Console server reads ahead through the list's own index, at most 200 rows a page, counting the rows it reads to classify them.
  - A run that outlasts the budget ends the page in a fold that goes on, and the next page continues it.
  - A fold's count is exact up to 100 and "100+" beyond. A fold's rows are read when it opens, exactly its range, 50 at a time.
  - A page's cursor remembers where the 20 pages before it started, so Previous shows a page exactly as Next did. Past those, Previous reads up from the page's first row: its page breaks may differ, but no row is skipped or repeated.
  - Rows are in build ID order, which is the order they were registered in.

  **Keyset reads.** A keyset read, such as `listNativeBuilds`, takes `through`, a key it ends with, so one read covers one range. The admin API and the standalone adapter pass it as the `through` query parameter.

  **Newer build.** A native build is older when the list has read a newer build (a greater ID) on its path: on its own page, or above the page through its channel's existing index. A newer build further up than that read reaches leaves the build leading.

  **Export method.** `native_builds` records `export_method` (`app-store`, `ad-hoc`, `development`, `enterprise`, or null). When the CLI builds an `.ipa`, it takes the `method` of the export options it exported with and confirms it with the `.ipa`'s embedded profile: devices listed mean ad hoc or development, all devices mean enterprise, neither means the App Store. It records null when the two disagree or either is missing, as for an imported `.ipa`, and a build registered before this has null too. A null `.ipa` is on the plain `ipa` path.

  If you migrated a database with a 1.2.0 prerelease, add the column by hand:
  - Cloudflare D1, SQLite: `ALTER TABLE "native_builds" ADD COLUMN "export_method" TEXT;`
  - Supabase: `ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN "export_method" varchar(16) COLLATE "C";`
  - PostgreSQL: `ALTER TABLE "native_builds" ADD COLUMN "export_method" varchar(16) COLLATE "C";`
  - MySQL: ``ALTER TABLE `native_builds` ADD COLUMN `export_method` varchar(16) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;``
  - MongoDB, DynamoDB, Firestore, Cosmos DB: nothing to do; a row without the field reads as null.

- b03f1be: Add the iOS device registry: the iPhones and iPads a team asks to install ad hoc builds on, kept in the server's database (new core tables `ios_devices`, and `ios_device_account`, the one Apple account the registry belongs to), as requested, approved, or registered with Apple.
  - Console: **Native builds** gets an **iOS devices** view, beside Builds, with no new menu. A tester opens it on an iPhone, names it, and installs a profile that reads its UDID; the iPhone is listed as requested. On a build's page, an iPhone the `.ipa` doesn't list gets **Request access** instead of a command to copy, and an ad hoc build's page lists the devices its `.ipa` includes, by registry name. The profile link is a short-lived capability signed with `BETTER_AUTH_SECRET`, and Request access takes the UDID only from a receipt the profile's answer signed for the same signed-in person. Approvers approve, rename, and remove devices: the emails in the new `console.deviceApprovers` of `defineConsoleConfig`, or anyone on the local Console. Without `deviceApprovers`, a hosted Console approves nothing. The Console still holds no Apple key.
  - CLI: an ad hoc `native-build ios` registers the approved devices with the Apple account of the scheme's `signing.ascApiKey` before it archives, one at a time, recording each answer. When the exported `.ipa` still lacks an approved device Apple has enabled, it deletes this app's saved Xcode-managed ad hoc profiles (matched by team and application identifier) and exports once more; a device still missing fails the build before it is tracked. A scheme with no key, with manual signing, or signing with another Apple account than the registry's registers nothing and says so. `--json` reports `devices`. `native-build devices add` picks from the requested devices at a terminal without `--udid`, and records what it registers; `devices list` shows the registry beside the Apple account; the new `devices rename` renames a device in both, and `devices remove` deletes it from the registry and, once confirmed or with `--yes`, disables it at Apple.
  - The per-build profile routes under `/_hot-updater/native-builds/<id>/device*` are replaced by `/_hot-updater/devices/device.mobileconfig` and `device-response`. The shell command that removed saved profiles is gone: the build handles it.
  - One Apple account per registry: before a build sends Apple its first device, it claims the registry for its key's issuer in `ios_device_account`, whose single key makes the claim atomic on every store; a build of another account sends Apple nothing, and an approved device another account registered before is never sent by a different account.
  - Server: core gains `claimIosDeviceAccount`, `listIosDevices`, `findIosDevice`, `requestIosDevice`, `approveIosDevice`, `renameIosDevice`, `recordIosDeviceOutcome`, `markIosDevicesInBuild`, and `deleteIosDevice`, with admin routes under `/ios-devices` that `standaloneRepository` uses. No client route changes.
  - Protocol: `readIpaInstallInfo` reports the `.ipa`'s `teamId`, and `readProvisioningProfile` reads a saved profile.

  The table is part of the 1.2.0 migration. A database a 1.2 prerelease already migrated needs it created by hand, before this version is deployed over it: until then, an ad hoc build and the Console's iOS devices view fail to read the registry. Upgrade in this order: create the table, deploy the server, deploy the Console, then upgrade the CLI.
  - D1 or SQLite:

    ```sql
    CREATE TABLE IF NOT EXISTS "ios_devices" ("id" TEXT NOT NULL, "udid" TEXT NOT NULL, "name" TEXT NOT NULL, "status" TEXT NOT NULL, "requested_by" TEXT, "created_at_ms" INTEGER NOT NULL, "approved_by" TEXT, "approved_at_ms" INTEGER, "registered_at_ms" INTEGER, "apple_issuer_id" TEXT, "apple_error" TEXT, "build_id" TEXT, "_v" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
    CREATE INDEX IF NOT EXISTS "ios_devices_byStatus" ON "ios_devices" ("status", "id");
    CREATE UNIQUE INDEX IF NOT EXISTS "ios_devices_udid" ON "ios_devices" ("udid");
    CREATE TABLE IF NOT EXISTS "ios_device_account" ("id" TEXT NOT NULL, "apple_issuer_id" TEXT NOT NULL, "claimed_at_ms" INTEGER NOT NULL, "_v" INTEGER NOT NULL DEFAULT 0, PRIMARY KEY ("id"));
    ```

  - Supabase: the `hot_updater_v1_ios_devices` table with its two indexes and the `hot_updater_v1_ios_device_account` table, each with `ENABLE ROW LEVEL SECURITY`, as in `0002_hot-updater_1.2.0.sql`, then that file's `CREATE OR REPLACE FUNCTION public.hot_updater_v1_apply`, whose table allowlist names both.
  - PostgreSQL (Vercel, Neon, or your own): the same as Supabase without the `hot_updater_v1_` prefix, row level security, or the function, as in `@hot-updater/postgres`'s `sql/bundles.sql`.
  - MySQL: the `ios_devices` table with its two indexes and the `ios_device_account` table, as `hot-updater db generate --sql mysql` prints them.
  - MongoDB: `hot-updater db migrate` on the server, or these, which are the adapter's own index definitions:

    ```js
    db.ios_devices.createIndexes([
      { name: "byStatus", key: { status: 1, id: 1 } },
      { name: "all", key: { id: 1 } },
      { name: "udid", key: { udid: 1 }, unique: true },
    ]);
    db.ios_device_account.createIndexes([{ name: "all", key: { id: 1 } }]);
    ```

  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  DynamoDB, Firestore, and Cosmos DB need nothing. Nor does `standaloneRepository`: its server's database takes the table. An AWS deployment re-runs `hot-updater init` only to keep its Lambda role's DynamoDB policy listing every core table; the Lambda never reads this one.

### Patch Changes

- Updated dependencies [43605fd]
- Updated dependencies [b03f1be]
  - @hot-updater/plugin-core@1.2.0-rc.28
  - @hot-updater/protocol@1.2.0-rc.28
  - @hot-updater/plugin-api-keys@1.2.0-rc.28
  - @hot-updater/plugin-insights@1.2.0-rc.28
  - @hot-updater/plugin-remote-config@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.27
  - @hot-updater/plugin-api-keys@1.2.0-rc.27
  - @hot-updater/plugin-insights@1.2.0-rc.27
  - @hot-updater/plugin-core@1.2.0-rc.27
  - @hot-updater/plugin-remote-config@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- Updated dependencies [f424a4e]
  - @hot-updater/protocol@1.2.0-rc.26
  - @hot-updater/plugin-insights@1.2.0-rc.26
  - @hot-updater/plugin-core@1.2.0-rc.26
  - @hot-updater/plugin-remote-config@1.2.0-rc.26
  - @hot-updater/plugin-api-keys@1.2.0-rc.26

## 1.2.0-rc.25

### Minor Changes

- 0d8a448: Select Google Play closed, open, or production tracks, optionally use staged rollout, and promote builds with a recorded Play submission without uploading them again. Keep sandbox submissions on internal testing.

  Keep release-action OTA updates working after promotion and allow reruns with an explicit `--rollout` to update or complete public-track rollouts. Skip implicit reruns and downward promotions, and preserve release metadata when updating a rollout.

  Upgrade a self-hosted server and Console before the CLI: older RC servers reject the new destinations with HTTP 400 after Play has released the build, and older RC Consoles crash on the new `submitted_to` labels.

### Patch Changes

- 211e584: Set a sandbox build's URL scheme on its scheme: `sandbox: { urlScheme: "acme-preview" }` in `hot-updater.config.ts` turns the sandbox on with that scheme, and `sandbox: true` keeps `hu-sandbox-<app ID>`. The config refuses a scheme that isn't lower case URI syntax of up to 64 characters, or is `http`, `https`, `file`, `data`, `javascript`, `true` or `false` (which Android's manifest compiles as booleans), and the build refuses one the app registers itself.

  The build registers the scheme in its sandbox URL type on iOS, which also records it in the Info.plist key `HOT_UPDATER_SANDBOX_URL_SCHEME`, and on the sandbox activity on Android, which also names it in `com.hotupdater.sandbox.URL_SCHEME`, and the scheme is part of the native build key. Import and registration read it from the artifact (on Android, the sandbox activity's link scheme that its meta-data names; on iOS, the one scheme of the sandbox URL type) into the registry's new `native_builds.sandbox_url_scheme`, `native-build find --json` returns it as `sandbox.urlScheme`, and the preview action's link and QR code use it, so a reused build keeps the scheme it was built with. A sandbox build accepts only its own scheme's links: another scheme's link "isn't a link for this app". A preview link's scheme is ASCII alone. The iOS build refuses an app whose own URL type is named `hot-updater-sandbox`, and, when it patches an app it patched before, anything but exactly one `hot-updater-sandbox` URL type holding the one recorded scheme. The patch, the artifact reader and the build itself read the recorded scheme by one rule: absent, it's a prerelease's build, read as before; present, it must be a lower-case ASCII scheme that the one `hot-updater-sandbox` URL type holds alone, or the build has no scheme of its own and refuses every link. Builds registered before the column read as the derived scheme.

  The column is part of the 1.2.0 migration. A SQL database a 1.2 prerelease already migrated needs it added by hand, before this version is deployed over it: until then, reads still work, but registering any native build, a normal one too, fails. Upgrade in this order: add the column, deploy the server, then upgrade the CLI. A new CLI that registers through `standaloneRepository` with an older server loses the scheme, since that server's admin route drops `sandboxUrlScheme`: the row stores null, and its links fall back to the derived scheme.
  - D1 or SQLite: `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme TEXT;`
  - Supabase: `ALTER TABLE hot_updater_v1_native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - PostgreSQL (Vercel, Neon, or your own): `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - MySQL: ``ALTER TABLE native_builds ADD COLUMN `sandbox_url_scheme` varchar(255) CHARACTER SET ascii COLLATE ascii_bin;``
  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  Key-value and document stores (DynamoDB, Firestore, Cosmos DB, MongoDB) need nothing: a row stored before the column has no such field, which reads as null. Nor does `standaloneRepository`, which stores nothing itself: its server's database takes the ALTER.

- Updated dependencies [0d8a448]
- Updated dependencies [211e584]
  - @hot-updater/plugin-core@1.2.0-rc.25
  - @hot-updater/protocol@1.2.0-rc.25
  - @hot-updater/plugin-api-keys@1.2.0-rc.25
  - @hot-updater/plugin-insights@1.2.0-rc.25
  - @hot-updater/plugin-remote-config@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.24
  - @hot-updater/plugin-api-keys@1.2.0-rc.24
  - @hot-updater/plugin-insights@1.2.0-rc.24
  - @hot-updater/plugin-core@1.2.0-rc.24
  - @hot-updater/plugin-remote-config@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.23
  - @hot-updater/plugin-api-keys@1.2.0-rc.23
  - @hot-updater/plugin-insights@1.2.0-rc.23
  - @hot-updater/plugin-core@1.2.0-rc.23
  - @hot-updater/plugin-remote-config@1.2.0-rc.23

## 1.2.0-rc.22

### Minor Changes

- a823198: Record which native builds are sandbox builds and tag them **Sandbox** like the Store build tag, and make the native build booleans `is_*` and never null.
  - `native_builds.store_build` (true or null) is now `is_store_build`, and the new sandbox fact is `is_sandbox`. Both are required booleans, true or false, in v1.2's existing `0002` migrations; `schema.core` stays `1.2.0`. One store build per scope is now kept by `store_build_scope_key`, a column the engine derives from `is_store_build` (the scope key on the store build, null on every other), under the unique index `byStoreBuild`. Boolean columns follow one rule: `is_*` for a fact about the row or `should_*` for an instruction to the client, never null.
  - Derived string fields take `maxLength` and `ascii` like declared ones, so a derived key renders the right column on MySQL.
  - `native-build android|ios` records `is_sandbox` from the scheme's `sandbox: true`, and `native-build import` from the artifact's sandbox layer. The admin API takes `isSandbox: boolean` on a registration, and refuses null.
  - The registry refuses a registration whose `isSandbox` disagrees with its channel. A sandbox build registers only on a `sandbox-*` channel, and only a sandbox build registers there. A 1.2 prerelease CLI that registers a sandbox build without the field is refused with a 400 naming the reserved channel; upgrade the CLI with the server. Normal builds register as before.
  - Everything that asks "is this a sandbox build" reads `is_sandbox`, not the channel. The Console tags the build **Sandbox** beside its kind in the Native builds list, its card, and the build's page, and hides **Mark as store build** for it. `native-build mark` refuses it by the record, and `find`, `download`, `delete` and `import` print `Kind  apk · sandbox`. `find --json`'s `nativeBuild` carries `is_sandbox` and `is_store_build`. The preview action tells a sandbox scheme from `find`'s `sandbox` result.
  - `native-build mark --json` now reports the refusal `reason` as `sandbox_build`, not `sandbox_channel`.

  If you deployed a 1.2.0 prerelease, its database already ran `0002` with `store_build`, and nothing reports it: the schema check, `hot-updater doctor` and `db migrate` all pass. Upgrade it in a maintenance window: stop everything that registers or marks native builds (CI jobs that run `native-build`, `deploy`, and the Console), run your database's SQL below, then deploy this release's server and CLI before you start them again. Until then, native build commands, `deploy`, and the Console's native build page fail; OTA update checks keep working. The SQL marks each scope's store build again and records the sandbox builds already registered (from their `sandbox-*` channel, once). It uses the default table names; with a `tablePrefix`, prepend it.
  - Cloudflare D1, and Kysely on SQLite or libSQL. SQLite keeps the `DEFAULT 0`; nothing reads it, and the engine writes both columns:

    ```sql
    DROP INDEX IF EXISTS "native_builds_byStoreBuild";
    ALTER TABLE "native_builds" ADD COLUMN "is_store_build" INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE "native_builds" ADD COLUMN "is_sandbox" INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE "native_builds" ADD COLUMN "store_build_scope_key" TEXT;
    UPDATE "native_builds" SET "is_store_build" = 1, "store_build_scope_key" = "scope_key" WHERE "store_build" = 1;
    UPDATE "native_builds" SET "is_sandbox" = 1
      WHERE "channel_id" IN (SELECT "id" FROM "channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "native_builds" DROP COLUMN "store_build";
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("store_build_scope_key");
    ```

  - Supabase:

    ```sql
    DROP INDEX IF EXISTS "hot_updater_v1_native_builds_byStoreBuild";
    ALTER TABLE "hot_updater_v1_native_builds"
      ADD COLUMN "is_store_build" boolean NOT NULL DEFAULT false,
      ADD COLUMN "is_sandbox" boolean NOT NULL DEFAULT false,
      ADD COLUMN "store_build_scope_key" varchar(2048) COLLATE "C";
    UPDATE "hot_updater_v1_native_builds" SET "is_store_build" = true, "store_build_scope_key" = "scope_key" WHERE "store_build" = true;
    UPDATE "hot_updater_v1_native_builds" SET "is_sandbox" = true
      WHERE "channel_id" IN (SELECT "id" FROM "hot_updater_v1_channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "hot_updater_v1_native_builds"
      DROP COLUMN "store_build",
      ALTER COLUMN "is_store_build" DROP DEFAULT,
      ALTER COLUMN "is_sandbox" DROP DEFAULT;
    CREATE UNIQUE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byStoreBuild" ON "hot_updater_v1_native_builds" ("store_build_scope_key");
    ```

  - PostgreSQL (`@hot-updater/postgres`, its Neon and Vercel re-exports, and Kysely on PostgreSQL):

    ```sql
    DROP INDEX IF EXISTS "native_builds_byStoreBuild";
    ALTER TABLE "native_builds"
      ADD COLUMN "is_store_build" boolean NOT NULL DEFAULT false,
      ADD COLUMN "is_sandbox" boolean NOT NULL DEFAULT false,
      ADD COLUMN "store_build_scope_key" varchar(2048) COLLATE "C";
    UPDATE "native_builds" SET "is_store_build" = true, "store_build_scope_key" = "scope_key" WHERE "store_build" = true;
    UPDATE "native_builds" SET "is_sandbox" = true
      WHERE "channel_id" IN (SELECT "id" FROM "channels" WHERE substr("name", 1, 8) = 'sandbox-');
    ALTER TABLE "native_builds"
      DROP COLUMN "store_build",
      ALTER COLUMN "is_store_build" DROP DEFAULT,
      ALTER COLUMN "is_sandbox" DROP DEFAULT;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("store_build_scope_key");
    ```

  - Kysely on MySQL:

    ```sql
    DROP INDEX `native_builds_byStoreBuild` ON `native_builds`;
    ALTER TABLE `native_builds`
      ADD COLUMN `is_store_build` boolean NOT NULL DEFAULT false,
      ADD COLUMN `is_sandbox` boolean NOT NULL DEFAULT false,
      ADD COLUMN `store_build_scope_key` varchar(2048) CHARACTER SET ascii COLLATE ascii_bin;
    UPDATE `native_builds` SET `is_store_build` = 1, `store_build_scope_key` = `scope_key` WHERE `store_build` = 1;
    UPDATE `native_builds` SET `is_sandbox` = 1
      WHERE `channel_id` IN (SELECT `id` FROM `channels` WHERE BINARY SUBSTRING(`name`, 1, 8) = 'sandbox-');
    ALTER TABLE `native_builds`
      DROP COLUMN `store_build`,
      ALTER COLUMN `is_store_build` DROP DEFAULT,
      ALTER COLUMN `is_sandbox` DROP DEFAULT;
    CREATE UNIQUE INDEX `native_builds_byStoreBuild` ON `native_builds` (`store_build_scope_key`);
    ```

  - Prisma and Drizzle: run `hot-updater db generate` so the ORM schema matches, then apply your dialect's SQL above by hand rather than the ORM's generated migration, which would drop `store_build` before copying it and can't add a NOT NULL column to a table with rows. Record the migration as applied (`prisma migrate resolve --applied <name>`, or Drizzle's journal) so the next diff is empty.
  - MongoDB: drop the old index, then run `hot-updater db migrate <server file>`, whose schema step creates the new `byStoreBuild`. Prefix the collection name with your `tablePrefix`, if any:

    ```js
    for (const name of ["byStoreBuild", "native_builds_byStoreBuild"]) {
      if (db.native_builds.getIndexes().some((index) => index.name === name)) {
        db.native_builds.dropIndex(name);
      }
    }
    ```

  MongoDB, DynamoDB, Firestore and Cosmos DB get no data backfill. A build registered before this release reads `is_store_build` and `is_sandbox` as false until it is written again. If you marked a store build on a prerelease, mark it again after upgrading with `hot-updater native-build mark <id>`; until then deploys patch from the scope's newest build. A sandbox build registered there before this release shows no **Sandbox** tag and can be marked as the store build: build the sandbox scheme again, or remove the old build with `hot-updater native-build delete <id>`.

### Patch Changes

- Updated dependencies [a823198]
  - @hot-updater/plugin-core@1.2.0-rc.22
  - @hot-updater/protocol@1.2.0-rc.22
  - @hot-updater/plugin-api-keys@1.2.0-rc.22
  - @hot-updater/plugin-insights@1.2.0-rc.22
  - @hot-updater/plugin-remote-config@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.21
  - @hot-updater/plugin-api-keys@1.2.0-rc.21
  - @hot-updater/plugin-insights@1.2.0-rc.21
  - @hot-updater/plugin-core@1.2.0-rc.21
  - @hot-updater/plugin-remote-config@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- Updated dependencies [1e72e05]
  - @hot-updater/plugin-core@1.2.0-rc.20
  - @hot-updater/plugin-api-keys@1.2.0-rc.20
  - @hot-updater/plugin-insights@1.2.0-rc.20
  - @hot-updater/plugin-remote-config@1.2.0-rc.20
  - @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.19
  - @hot-updater/plugin-api-keys@1.2.0-rc.19
  - @hot-updater/plugin-insights@1.2.0-rc.19
  - @hot-updater/plugin-core@1.2.0-rc.19
  - @hot-updater/plugin-remote-config@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- Updated dependencies [42f5b23]
  - @hot-updater/plugin-core@1.2.0-rc.18
  - @hot-updater/plugin-api-keys@1.2.0-rc.18
  - @hot-updater/plugin-insights@1.2.0-rc.18
  - @hot-updater/plugin-remote-config@1.2.0-rc.18
  - @hot-updater/protocol@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.17
  - @hot-updater/plugin-api-keys@1.2.0-rc.17
  - @hot-updater/plugin-insights@1.2.0-rc.17
  - @hot-updater/plugin-core@1.2.0-rc.17
  - @hot-updater/plugin-remote-config@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.16
  - @hot-updater/plugin-api-keys@1.2.0-rc.16
  - @hot-updater/plugin-insights@1.2.0-rc.16
  - @hot-updater/plugin-core@1.2.0-rc.16
  - @hot-updater/plugin-remote-config@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.15
  - @hot-updater/plugin-api-keys@1.2.0-rc.15
  - @hot-updater/plugin-insights@1.2.0-rc.15
  - @hot-updater/plugin-core@1.2.0-rc.15
  - @hot-updater/plugin-remote-config@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.14
  - @hot-updater/plugin-api-keys@1.2.0-rc.14
  - @hot-updater/plugin-insights@1.2.0-rc.14
  - @hot-updater/plugin-core@1.2.0-rc.14
  - @hot-updater/plugin-remote-config@1.2.0-rc.14

## 1.2.0-rc.13

### Minor Changes

- 1e85609: Mark the build the store sells, so a fresh install's first OTA stays a patch however many builds follow it.
  - `hot-updater native-build mark <id> [--clear]` marks a build as its scope's store build, replacing the scope's mark in one write, or clears it. A build on a `sandbox-*` channel can't be marked. Run it again and it changes nothing. It changes no OTA already out: when the OTA a fresh install gets first has no patch from the build, it prints the `hot-updater patch` command that adds one, and `--json` carries it as `missingPatch`. The Native builds page in the Console has the same action, and shows the same command.
  - `hot-updater deploy` patches from exactly one built-in bundle of its scope: the store build, or with no mark the most recently registered build, in one more indexed read. It prints which one, and whether it was marked. A build made after the deployed bundle is passed over for an older one instead of leaving the deploy with no built-in base.
  - A target range such as `1.x.x`, and a default target such as `1.7.x` for a project at `1.7`, use the project's app version for that lookup when the range holds it. They found no build before.
  - `native_builds` has a nullable `store_build` and a unique `byStoreBuild` index, in v1.2's existing `0002` migrations. `schema.core` stays `1.2.0`, so a database a v1.2 prerelease migrated needs the column and the index by hand.

  If you deployed a 1.2.0 prerelease, its database already ran `0002` without `store_build`, and nothing reports it: the schema check, `hot-updater doctor` and `db migrate` all pass. Apply this before you deploy this release's server or CLI, or native build registration and `native-build mark` fail:
  - Cloudflare D1, and Kysely on SQLite or libSQL:

    ```sql
    ALTER TABLE "native_builds" ADD COLUMN "store_build" INTEGER;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("scope_key", "store_build");
    ```

  - Supabase:

    ```sql
    ALTER TABLE "hot_updater_v1_native_builds" ADD COLUMN "store_build" boolean;
    CREATE UNIQUE INDEX IF NOT EXISTS "hot_updater_v1_native_builds_byStoreBuild" ON "hot_updater_v1_native_builds" ("scope_key", "store_build");
    ```

  - PostgreSQL (`@hot-updater/postgres`, and Kysely on PostgreSQL):

    ```sql
    ALTER TABLE "native_builds" ADD COLUMN "store_build" boolean;
    CREATE UNIQUE INDEX IF NOT EXISTS "native_builds_byStoreBuild" ON "native_builds" ("scope_key", "store_build");
    ```

  - Kysely on MySQL:

    ```sql
    ALTER TABLE `native_builds` ADD COLUMN `store_build` boolean;
    CREATE UNIQUE INDEX `native_builds_byStoreBuild` ON `native_builds` (`scope_key`, `store_build`);
    ```

  - MongoDB:

    ```js
    db.native_builds.createIndex(
      { scope_key: 1, store_build: 1 },
      {
        name: "native_builds_byStoreBuild",
        unique: true,
        partialFilterExpression: { store_build: { $exists: true } },
      },
    );
    ```

  - Prisma and Drizzle: run `hot-updater db generate`, then apply it with the ORM.

  DynamoDB, Firestore and Cosmos DB need nothing.

### Patch Changes

- b54eddc: Remove `aggregateBatching: { mode: "memory" }`, which kept a process's aggregate changes in a buffer until a timer wrote them, so a crash lost them. Batched aggregates now always go through log rows, in the same write as the transaction that made them. `aggregateBatching: { windowMs }` and `aggregateBatching: false` stay, and `mode` is gone from the type, so `{ mode: "log" }` and `{ mode: "memory" }` are TypeScript errors: delete the key.
  - A JavaScript config that still passes `mode` runs the same way: the key is ignored. Its `windowMs`, or 60 seconds without one, is how often a commit compacts.
  - `dynamoDB`, `firebaseDatabase`, and `cosmosDatabase` need no migration: log rows live in the same table, collection, or container, under the same indexes. A hand-written DynamoDB policy with a `dynamodb:LeadingKeys` condition must list `aggregate_log_0` to `aggregate_log_7` and `aggregate_lease`, as the managed policy does.
  - A report on these stores costs about 3 more write units than it did in memory mode, for its log row and the row's delete. Totals on other shards keep counting: reads sum every shard.
  - `hot-updater db migrate` creates no log tables. A store with a table per model that you passed `aggregateBatching` yourself, such as a custom SQL adapter, used to run memory mode without them; its batched writes now fail until you run `adapter.migrations.apply(aggregateBatchingTables)` or drop the option.
  - `hotUpdater.flush()` stays and merges pending log rows. A server no longer needs it before exiting. `createEngine(...).dispose()`, which only stopped the removed timer, is gone: delete the call.

- Updated dependencies [b54eddc]
- Updated dependencies [ad99046]
- Updated dependencies [1e85609]
- Updated dependencies [20006f2]
- Updated dependencies [3d95e55]
  - @hot-updater/plugin-core@1.2.0-rc.13
  - @hot-updater/protocol@1.2.0-rc.13
  - @hot-updater/plugin-api-keys@1.2.0-rc.13
  - @hot-updater/plugin-insights@1.2.0-rc.13
  - @hot-updater/plugin-remote-config@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.12
  - @hot-updater/plugin-api-keys@1.2.0-rc.12
  - @hot-updater/plugin-insights@1.2.0-rc.12
  - @hot-updater/plugin-core@1.2.0-rc.12
  - @hot-updater/plugin-remote-config@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.11
  - @hot-updater/plugin-api-keys@1.2.0-rc.11
  - @hot-updater/plugin-insights@1.2.0-rc.11
  - @hot-updater/plugin-core@1.2.0-rc.11
  - @hot-updater/plugin-remote-config@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.10
  - @hot-updater/plugin-api-keys@1.2.0-rc.10
  - @hot-updater/plugin-insights@1.2.0-rc.10
  - @hot-updater/plugin-core@1.2.0-rc.10
  - @hot-updater/plugin-remote-config@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.9
  - @hot-updater/plugin-api-keys@1.2.0-rc.9
  - @hot-updater/plugin-insights@1.2.0-rc.9
  - @hot-updater/plugin-core@1.2.0-rc.9
  - @hot-updater/plugin-remote-config@1.2.0-rc.9

## 1.2.0-rc.8

### Patch Changes

- Updated dependencies [c463534]
- Updated dependencies [5358377]
  - @hot-updater/plugin-core@1.2.0-rc.8
  - @hot-updater/plugin-api-keys@1.2.0-rc.8
  - @hot-updater/plugin-insights@1.2.0-rc.8
  - @hot-updater/plugin-remote-config@1.2.0-rc.8
  - @hot-updater/protocol@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.7
  - @hot-updater/plugin-api-keys@1.2.0-rc.7
  - @hot-updater/plugin-insights@1.2.0-rc.7
  - @hot-updater/plugin-core@1.2.0-rc.7
  - @hot-updater/plugin-remote-config@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.6
  - @hot-updater/plugin-api-keys@1.2.0-rc.6
  - @hot-updater/plugin-insights@1.2.0-rc.6
  - @hot-updater/plugin-core@1.2.0-rc.6
  - @hot-updater/plugin-remote-config@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- Updated dependencies [2fd1c83]
  - @hot-updater/plugin-core@1.2.0-rc.5
  - @hot-updater/plugin-api-keys@1.2.0-rc.5
  - @hot-updater/plugin-insights@1.2.0-rc.5
  - @hot-updater/plugin-remote-config@1.2.0-rc.5
  - @hot-updater/protocol@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.4
  - @hot-updater/plugin-api-keys@1.2.0-rc.4
  - @hot-updater/plugin-insights@1.2.0-rc.4
  - @hot-updater/plugin-core@1.2.0-rc.4
  - @hot-updater/plugin-remote-config@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.3
  - @hot-updater/plugin-api-keys@1.2.0-rc.3
  - @hot-updater/plugin-insights@1.2.0-rc.3
  - @hot-updater/plugin-core@1.2.0-rc.3
  - @hot-updater/plugin-remote-config@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.2
  - @hot-updater/plugin-api-keys@1.2.0-rc.2
  - @hot-updater/plugin-insights@1.2.0-rc.2
  - @hot-updater/plugin-core@1.2.0-rc.2
  - @hot-updater/plugin-remote-config@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.1
  - @hot-updater/plugin-api-keys@1.2.0-rc.1
  - @hot-updater/plugin-insights@1.2.0-rc.1
  - @hot-updater/plugin-core@1.2.0-rc.1
  - @hot-updater/plugin-remote-config@1.2.0-rc.1

## 1.2.0-rc.0

### Minor Changes

- 28dfe97: The Console's **Native builds** tab lists the native builds Hot Updater tracks, installs them, and shows each one's built-in bundle, the diff baseline its OTAs patch from.
  - **Native builds** (`/native-builds`) lists the tracked builds, newest first, one read per page, with each build's channel, fingerprint or app version, built-in bundle, and commit. `?channel=<name>` lists only the builds that embed a channel, also one read per page. A row opens the build's page.
  - A build's page, `/native-builds/<id>`, reads five times whatever the build. **Install** shows an APK's QR code and `adb install` command, a simulator app's `xcrun simctl install` command, TestFlight for an IPA's testers, and a download for every build. **Built-in bundle** shows the min bundle ID its OTAs patch from, how many bundles patch from it, and whether it is its scope's newest build, which new deploys patch from, or the build that superseded it. **Served now** lists what the update check offers an install of the build, newer than its built-in bundle, and whether each first OTA downloads as a patch or as the full bundle. **Patches from this build** pages the patches from its built-in bundle.
  - `/api/native-builds/<id>/download` redirects to the storage's download URL on each request, so the link never expires; a browser without a Console session goes to the build's page, which signs it in and returns to the build. The APK QR code holds the storage URL itself, read again every 30 seconds while it shows, so a phone needs no Console sign-in. `/_hot-updater/native-builds/qr?build=<id>` serves the QR code of a build's download link without a session and without a read.
  - **Import a build**, beside the refresh button and in an empty list's next steps, shows the `npx hot-updater native-build import <path-to-.ipa|.aab|.apk|.app|.app.zip>` command that tracks a build made elsewhere, with its `-c/--channel` option and a link to the import guide; the Console uploads nothing.
  - Sign-in returns to the Console page that asked for it.
  - A bundle's detail sheet links to the newest native build of its release's scope, and says whether the bundle has a patch from it.
  - `hot-updater channel delete <channel>` disables and deletes a channel's bundles, then the channel, as when a pull request closes. A missing channel succeeds without a change; a channel a native build embeds is kept, and the command exits with status 1.
  - Core's API adds `getNativeBuild(id)`, one read by key, served at `GET /native-builds/:id`, and `listNativeBuilds({ channelId })`, one read of the channel's builds, served at `GET /native-builds?channelId=`; `standaloneRepository` maps both.

- 79c81f6: `hot-updater native-build ios` and `native-build android` reuse a build instead of building again when nothing that can change the artifact changed. After the build adapter's prebuild, each build computes a native build key (`nbk1:` and a SHA-256) of every file of the git repository, the ignored native project files, `.env*` files, the install state and installed native packages it reads, what Expo and React Native CLI autolinking link (the config it prints, without this machine's directories, and each linked package file by file, wherever it is, with the ignored files of the repository's packages), the scheme's settings and files, the channel and fingerprint or app version, the signing identity (never a password or key), the toolchain, and the environment variables the build reads. A build the registry tracks with that key, whose artifact storage holds, is copied or downloaded to the output path, and nothing is built, tracked, or uploaded; else this machine's cached build with the key, such as a `--dry-run`'s, is tracked with its own min bundle ID; else the CLI builds and says what changed since the cached build. The CLI keeps one build per platform and scheme under `cacheDir`. A build no key can cover (Debug, outside git, autolinking that can't run, no `Podfile.lock` or `Package.resolved`, a dynamic Gradle version without a lockfile, environment reads by a computed name, device-list export methods, uninstalled provisioning profiles) always builds, and says why. `--no-cache` builds anyway and still records the key; `--submit` skips a reused build the store already has (`findTestFlightBuild` in `@hot-updater/apple-helper`, `findPlayInternalRelease` and `readBuiltVersionCode` in `@hot-updater/android-helper`); `--json` adds `cache: { hit, key, uncacheable, changed }`. The key is separate from the fingerprint, which keeps deciding which OTA updates a build takes, and `native-build find` keeps finding builds by scope.

  Core's `native_builds` table has the nullable `build_key` column and the `byBuildKey` index, in the managed `0002_hot-updater_1.2.0.sql` migrations and the PostgreSQL schema. `NativeBuildRegistration` takes `buildKey`, `NativeBuildRow` has `build_key`, and `findNativeBuild(scope, { buildKey })` finds the newest build of a scope with a key in one read, also through `GET /native-builds/latest?buildKey=` and `standaloneRepository`, which reads a server's answer without the key as no build.

- 4d8e0d2: Every native build `hot-updater native-build ios|android` makes is tracked in Hot Updater's native build registry, with no flag to opt out.
  - Core's schema moves to 1.2.0 with the `native_builds` table, in the managed D1 and Supabase `0002_hot-updater_1.2.0.sql` migrations; `hot-updater init`, run again with its saved inputs, applies it. The table changes no existing one: its references to `channels` and `bundles` keep no counters.
  - Before it builds, and before any Apple or Google sign-in, the CLI checks read-only that it can track the build: it asks the registry for the build's scope (for its newest build when the build adapter's prebuild has yet to generate the native project), and reads back (`exists`) the artifact of a build the registry already tracks there; when the database or the storage can't be reached, it stops in seconds naming which, and builds nothing. A Debug build, which loads its JavaScript from Metro and has no built-in bundle, is not tracked: the CLI says so before it builds, and `--json` reports `registration: { skipped: "debug" }`. When tracking fails after the build, the CLI exits with the artifact's path and submits it to no store.
  - `--dry-run` builds but records and submits nothing, as `npm publish --dry-run` does: it runs the checks read-only, reads the store key `--submit` would use without signing in or issuing one, keeps the artifact on this machine, and prints what it would have recorded and where it would have submitted. A missing store key is reported, the build still runs, and the command exits 1 at the end. With `--json`, the last line has `dryRun: true`, `registration: { skipped: "dry-run" }`, and `submission: { skipped: "dry-run", destination }`.
  - Tracking takes the JavaScript bundle a release build compiled in out of the artifact (`assets/index.android.bundle` in an `.apk`, `base/assets/index.android.bundle` in an `.aab`, `main.jsbundle` in an `.ipa` or `.app`), uploads the artifact to `native-builds/<platform>/<id>/` in the config's storage (a simulator `.app` as one `.app.zip`), uploads that bundle as the build's built-in bundle, a bundle whose ID is the MIN_BUNDLE_ID and whose manifest lists only that file at an OTA bundle's asset path, then registers both. It uses the config's `database` and `storage`, as deploy does.
  - A tracked build records the build number its artifact reports, `build_number` (`CFBundleVersion` from the app's Info.plist, `versionCode` read with `aapt2`), which the Console shows; registrations without it, as from an earlier CLI, store null.
  - A tracked build records the store track it was submitted to: `native_builds` has nullable `submitted_to` (`testflight` or `play-internal`), `submitted_at_ms`, and `submitted_version`, the store's version and build number. Core's `recordNativeBuildSubmission(id, { destination, version })` writes them in one read and one write, refusing another platform's store, and answers null for an unknown build; the admin API serves it at `POST /native-builds/:id/submission`, and `standaloneRepository` maps it.
  - Core's API adds `registerNativeBuild`, which writes the build and its built-in bundle's row in one transaction, `findNativeBuild`, the newest build of a platform, channel, and fingerprint or exact app version in one indexed read, and `listNativeBuilds`. The admin API serves them at `POST /native-builds`, `GET /native-builds/latest`, and `GET /native-builds`, and `standaloneRepository` maps them; a server without these routes answers 404, which the CLI reports as a server to upgrade.
  - A built-in bundle is no OTA bundle: no release publishes it, the bundle totals leave it out, core refuses to delete it or to release it, and `storage prune` keeps its files and the artifact. Update checks and artifact responses do not change.
  - `azureBlobStorage` and `firebaseStorage` stream uploads instead of reading them into memory.
  - `@hot-updater/android-helper` and `@hot-updater/apple-helper` export `extractBuiltInBundle`, and `@hot-updater/apple-helper` exports `archiveAppBundle`.

### Patch Changes

- 8c675a2: CLI prompts refuse to ask without a terminal instead of waiting: `keys export-public` names `-y` and `-p`, `keys remove`, `db migrate`, `db generate`, and `native-build ios|android` without `--scheme` name the option that skips the prompt, and every other prompt fails with an error. `native-build find` no longer runs the build adapter's prebuild, so a lookup leaves `ios/` and `android/` as they are: the Expo adapter reports the app version and channel `expo prebuild` would write from the Expo config (`nativeBuild.getNativeProjectValues`), and other adapters' native projects are read as they are. `hot-updater native-build delete <id>` deletes a registered native build, its built-in bundle, and its stored artifact, through core's new `deleteNativeBuild` and the admin API's `DELETE /native-builds/:id`.
- Updated dependencies [8c675a2]
- Updated dependencies [28dfe97]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1ad0ebe]
- Updated dependencies [89cd5ce]
- Updated dependencies [79c81f6]
- Updated dependencies [4d8e0d2]
- Updated dependencies [ed37acf]
- Updated dependencies [4e4ddfb]
- Updated dependencies [f017e61]
- Updated dependencies [5e7a045]
  - @hot-updater/plugin-core@1.2.0-rc.0
  - @hot-updater/protocol@1.2.0-rc.0
  - @hot-updater/plugin-api-keys@1.2.0-rc.0
  - @hot-updater/plugin-insights@1.2.0-rc.0
  - @hot-updater/plugin-remote-config@1.2.0-rc.0

## 1.1.22

### Patch Changes

- @hot-updater/protocol@1.1.22
  - @hot-updater/plugin-api-keys@1.1.22
  - @hot-updater/plugin-insights@1.1.22
  - @hot-updater/plugin-core@1.1.22
  - @hot-updater/plugin-remote-config@1.1.22

## 1.1.21

### Patch Changes

- ccd81c9: Log why client authentication failed before a client route answers 503. The `authenticate` catch answered `{"error":"Service unavailable"}` without logging, so a Worker or server operator saw nothing in their logs (#2035). The response stays the same.
- @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-api-keys@1.1.21
  - @hot-updater/plugin-insights@1.1.21
  - @hot-updater/plugin-core@1.1.21
  - @hot-updater/plugin-remote-config@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/protocol@1.1.20
  - @hot-updater/plugin-api-keys@1.1.20
  - @hot-updater/plugin-insights@1.1.20
  - @hot-updater/plugin-core@1.1.20
  - @hot-updater/plugin-remote-config@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/protocol@1.1.19
  - @hot-updater/plugin-api-keys@1.1.19
  - @hot-updater/plugin-insights@1.1.19
  - @hot-updater/plugin-core@1.1.19
  - @hot-updater/plugin-remote-config@1.1.19

## 1.1.18

### Patch Changes

- fd9bc70: fix(db): `hot-updater db migrate` no longer moves a database back to an older schema. If a newer Hot Updater (such as 1.2) already migrated the database, `db migrate` changes nothing and exits 1:

  ```
  kysely: the database was migrated by Hot Updater 1.2.0 (schema.core "1.2.0", this CLI's "1.0.0"). Upgrade hot-updater to 1.2.0 or later; nothing was written.
  ```

  Before, it rewrote the schema version, and every server of the newer release answered 503. Commands such as `deploy` now stop on such a database with one line that names the upgrade, instead of a stack trace and a `db migrate` hint.

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/plugin-api-keys@1.1.18
  - @hot-updater/plugin-insights@1.1.18
  - @hot-updater/plugin-remote-config@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/protocol@1.1.17
  - @hot-updater/plugin-api-keys@1.1.17
  - @hot-updater/plugin-insights@1.1.17
  - @hot-updater/plugin-core@1.1.17
  - @hot-updater/plugin-remote-config@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/plugin-api-keys@1.1.16
  - @hot-updater/plugin-insights@1.1.16
  - @hot-updater/plugin-remote-config@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/protocol@1.1.15
  - @hot-updater/plugin-api-keys@1.1.15
  - @hot-updater/plugin-insights@1.1.15
  - @hot-updater/plugin-core@1.1.15
  - @hot-updater/plugin-remote-config@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/plugin-api-keys@1.1.14
  - @hot-updater/plugin-insights@1.1.14
  - @hot-updater/plugin-remote-config@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/protocol@1.1.13
  - @hot-updater/plugin-api-keys@1.1.13
  - @hot-updater/plugin-insights@1.1.13
  - @hot-updater/plugin-core@1.1.13
  - @hot-updater/plugin-remote-config@1.1.13

## 1.1.12

### Patch Changes

- @hot-updater/protocol@1.1.12
  - @hot-updater/plugin-api-keys@1.1.12
  - @hot-updater/plugin-insights@1.1.12
  - @hot-updater/plugin-core@1.1.12
  - @hot-updater/plugin-remote-config@1.1.12

## 1.1.11

### Patch Changes

- @hot-updater/protocol@1.1.11
  - @hot-updater/plugin-api-keys@1.1.11
  - @hot-updater/plugin-insights@1.1.11
  - @hot-updater/plugin-core@1.1.11
  - @hot-updater/plugin-remote-config@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/protocol@1.1.10
  - @hot-updater/plugin-api-keys@1.1.10
  - @hot-updater/plugin-insights@1.1.10
  - @hot-updater/plugin-core@1.1.10
  - @hot-updater/plugin-remote-config@1.1.10

## 1.1.9

### Patch Changes

- @hot-updater/protocol@1.1.9
  - @hot-updater/plugin-api-keys@1.1.9
  - @hot-updater/plugin-insights@1.1.9
  - @hot-updater/plugin-core@1.1.9
  - @hot-updater/plugin-remote-config@1.1.9

## 1.1.8

### Patch Changes

- @hot-updater/protocol@1.1.8
  - @hot-updater/plugin-api-keys@1.1.8
  - @hot-updater/plugin-insights@1.1.8
  - @hot-updater/plugin-core@1.1.8
  - @hot-updater/plugin-remote-config@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/protocol@1.1.7
  - @hot-updater/plugin-api-keys@1.1.7
  - @hot-updater/plugin-insights@1.1.7
  - @hot-updater/plugin-core@1.1.7
  - @hot-updater/plugin-remote-config@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/protocol@1.1.6
  - @hot-updater/plugin-api-keys@1.1.6
  - @hot-updater/plugin-insights@1.1.6
  - @hot-updater/plugin-core@1.1.6
  - @hot-updater/plugin-remote-config@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/protocol@1.1.5
  - @hot-updater/plugin-api-keys@1.1.5
  - @hot-updater/plugin-insights@1.1.5
  - @hot-updater/plugin-core@1.1.5
  - @hot-updater/plugin-remote-config@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/protocol@1.1.4
  - @hot-updater/plugin-api-keys@1.1.4
  - @hot-updater/plugin-insights@1.1.4
  - @hot-updater/plugin-core@1.1.4
  - @hot-updater/plugin-remote-config@1.1.4

## 1.1.3

### Patch Changes

- @hot-updater/protocol@1.1.3
  - @hot-updater/plugin-api-keys@1.1.3
  - @hot-updater/plugin-insights@1.1.3
  - @hot-updater/plugin-core@1.1.3
  - @hot-updater/plugin-remote-config@1.1.3

## 1.1.2

### Patch Changes

- @hot-updater/protocol@1.1.2
  - @hot-updater/plugin-api-keys@1.1.2
  - @hot-updater/plugin-insights@1.1.2
  - @hot-updater/plugin-core@1.1.2
  - @hot-updater/plugin-remote-config@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/protocol@1.1.1
  - @hot-updater/plugin-api-keys@1.1.1
  - @hot-updater/plugin-insights@1.1.1
  - @hot-updater/plugin-core@1.1.1
  - @hot-updater/plugin-remote-config@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [7eaad78]
- Updated dependencies [60db3ea]
- Updated dependencies [99d0356]
  - @hot-updater/plugin-core@1.1.0
  - @hot-updater/protocol@1.1.0
  - @hot-updater/plugin-insights@1.1.0
  - @hot-updater/plugin-api-keys@1.1.0
  - @hot-updater/plugin-remote-config@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/protocol@1.0.8
  - @hot-updater/plugin-api-keys@1.0.8
  - @hot-updater/plugin-insights@1.0.8
  - @hot-updater/plugin-core@1.0.8
  - @hot-updater/plugin-remote-config@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/protocol@1.0.7
  - @hot-updater/plugin-api-keys@1.0.7
  - @hot-updater/plugin-insights@1.0.7
  - @hot-updater/plugin-core@1.0.7
  - @hot-updater/plugin-remote-config@1.0.7

## 1.0.6

### Patch Changes

- 5702bf5: Make the first OTA of an asset-heavy app fast (#1549).
  - Artifact protocol v2: `GET /artifacts/v2/:target/from/:current` signs only the manifest, archive, and Hermes patch URLs. The app then asks `POST /artifacts/v2/:target/files` for just the files it downloads one by one, after reusing local and built-in files and choosing the archive. Signing and the response no longer grow with a Bundle's file count, on every storage. Redeploy the server to serve v2; until then the SDK falls back to `/artifacts/v1`, which apps on older SDKs keep using.
  - `cloudFrontDownloadUrl` signs one CloudFront policy for a Bundle's files and one for the shared assets, instead of one RSA signature per file.
  - `firebaseStorage` reuses each object's signed URL until half its lifetime has passed, instead of a `signBlob` request per file on every update check.
  - The app downloads up to 16 files at once, and takes the Bundle's archive when the files left would cost more in requests than the archive's extra bytes.
  - On Android, the native build records each asset's source hash, so the first OTA reuses built-in PNGs that the release build re-encoded (AAPT2 crunch) instead of downloading them.

- Updated dependencies [5702bf5]
  - @hot-updater/plugin-core@1.0.6
  - @hot-updater/protocol@1.0.6
  - @hot-updater/plugin-api-keys@1.0.6
  - @hot-updater/plugin-insights@1.0.6
  - @hot-updater/plugin-remote-config@1.0.6

## 1.0.5

### Patch Changes

- @hot-updater/protocol@1.0.5
  - @hot-updater/plugin-api-keys@1.0.5
  - @hot-updater/plugin-insights@1.0.5
  - @hot-updater/plugin-core@1.0.5
  - @hot-updater/plugin-remote-config@1.0.5

## 1.0.4

### Patch Changes

- @hot-updater/protocol@1.0.4
  - @hot-updater/plugin-api-keys@1.0.4
  - @hot-updater/plugin-insights@1.0.4
  - @hot-updater/plugin-core@1.0.4
  - @hot-updater/plugin-remote-config@1.0.4

## 1.0.3

### Patch Changes

- @hot-updater/protocol@1.0.3
  - @hot-updater/plugin-api-keys@1.0.3
  - @hot-updater/plugin-insights@1.0.3
  - @hot-updater/plugin-core@1.0.3
  - @hot-updater/plugin-remote-config@1.0.3

## 1.0.2

### Patch Changes

- @hot-updater/protocol@1.0.2
  - @hot-updater/plugin-api-keys@1.0.2
  - @hot-updater/plugin-insights@1.0.2
  - @hot-updater/plugin-core@1.0.2
  - @hot-updater/plugin-remote-config@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [4e7c9c9]
  - @hot-updater/protocol@1.0.1
  - @hot-updater/plugin-insights@1.0.1
  - @hot-updater/plugin-core@1.0.1
  - @hot-updater/plugin-remote-config@1.0.1
  - @hot-updater/plugin-api-keys@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/plugin-api-keys@1.0.0
  - @hot-updater/plugin-core@1.0.0
  - @hot-updater/plugin-insights@1.0.0
  - @hot-updater/plugin-remote-config@1.0.0
  - @hot-updater/protocol@1.0.0

## 1.0.0-rc.47

### Patch Changes

- ccf3e2f: Remove the `EMBEDDED` Release kind. Every Release points at a Bundle, and a device goes back to its built-in bundle through the `BUILTIN` selection.
  - `getActiveUpdateState().kind` is `"BUNDLE"` or `"BUILTIN"`, and `transitionKind` no longer includes `"USE_EMBEDDED"`; no server creates bundle-less Releases.
  - `ReleaseKind` and `ReleaseRow.kind` are `"BUNDLE"`. The `kind` column and the `kind` field of catalog descriptors stay, so no migration is needed and catalogs are unchanged.
  - `parseReleaseCatalog` accepts only `BUNDLE` descriptors that carry a `bundleId`.
  - `compileReleaseCatalog` rejects an enabled Release without a Bundle with `INVALID_RELEASE`.

- 7132080: A database whose settings carry `schema.core` without `schema.engine` is no longer refused separately: the schema fence and `hot-updater db migrate` treat it like any unmigrated database. A v0 database is still refused, with the advice to create a new empty database and run `hot-updater db migrate`. `standaloneRepository` no longer sends a `v` query parameter with admin requests, and `hot-updater init` no longer looks for a `hotUpdater.plugins.ts` file or, on Firebase and Supabase, for collections and tables outside the storage engine's layout. A plugin with a `kind` key fails with the unknown-key error.
- Updated dependencies [5891d9b]
- Updated dependencies [ccf3e2f]
- Updated dependencies [7132080]
- Updated dependencies [ccf3e2f]
  - @hot-updater/plugin-core@1.0.0-rc.47
  - @hot-updater/protocol@1.0.0-rc.47
  - @hot-updater/plugin-insights@1.0.0-rc.47
  - @hot-updater/plugin-api-keys@1.0.0-rc.47
  - @hot-updater/plugin-remote-config@1.0.0-rc.47

## 1.0.0-rc.46

### Minor Changes

- 47638d6: Remove code that only served v0. No v1 code called it.
  - `@hot-updater/cli-tools` no longer exports the copy-promote helpers `createCopiedBundleArtifacts` and `LEGACY_BUNDLE_ERROR`, or `writeStorageFile` and `writeStorageResponseFile`. Promotion runs through core.
  - `hot-updater` no longer exports `getPublicKeyFromPrivate` or `loadPrivateKey`. `hot-updater channel set` help names AndroidManifest.xml, where the channel is written.
  - `@hot-updater/protocol` no longer exports `stripBundleArtifactMetadata`, which returned its input.
  - `@hot-updater/plugin-core` no longer exports `filterCompatibleAppVersions`.
  - `@hot-updater/server` no longer re-exports protocol's `Bundle` type from its root; import it from `@hot-updater/protocol`. `@hot-updater/server/adapters/kysely` no longer exports the `SQLProvider` alias; use `SqlDialect` from `@hot-updater/plugin-core`.
  - `@hot-updater/cloudflare` no longer exports `./worker/config` or `./worker/wrangler.json`.
  - `@hot-updater/react-native` calls `getBundleId()`, `getManifest()`, and Android's `reloadProcess()` directly, which every v1 native module implements. It no longer reads a `PROMOTED` launch report or manifest assets given as plain strings.
  - The Expo config plugin no longer rewrites the `getJSBundleFile` code that its v0 releases injected without a debug check.
  - `@hot-updater/supabase/edge` exports `supabaseStorage` directly. The name and config are unchanged.
  - The Console drops the unused `getBundles` and `getConfigLoaded` server functions and their query hooks.

- 19be90f: Remove options and messages left over from v0.
  - `drizzleAdapter` no longer takes `schema`, which it ignored. TypeScript now reports it: delete it.
  - `MigrateOptions` no longer has `mode`: every migration already ran from the schema. Delete `mode: "from-schema"` from `migrateToLatest` calls.
  - `@hot-updater/js` is no longer published. It only copied `semverSatisfies` and `filterCompatibleAppVersions` from `@hot-updater/plugin-core`.
  - Messages say what is wrong without naming a version:
    - `createHotUpdater` refuses a `database` that is not a Hot Updater database adapter, such as `kyselyAdapter(...)` or `postgres(...)`.
    - The Kysely, Drizzle, and Prisma adapters list the supported providers.
    - `standaloneRepository` refuses a server whose `/version` does not report admin API protocol 2, and asks for the path where the server mounts `handlers.admin`.
    - Firebase `init` refuses an incompatible Function `hot-updater-v1` with its own message.
    - `hot-updater doctor` names `com.hotupdater.FINGERPRINT_HASH` in `AndroidManifest.xml` when it does not match `fingerprint.json`.
  - The Expo config plugin no longer deletes `hot_updater_*` strings from `strings.xml`. They have no effect: prebuild writes the manifest meta-data the app reads.

### Patch Changes

- Updated dependencies [47638d6]
- Updated dependencies [19be90f]
  - @hot-updater/protocol@1.0.0-rc.46
  - @hot-updater/plugin-core@1.0.0-rc.46
  - @hot-updater/plugin-insights@1.0.0-rc.46
  - @hot-updater/plugin-remote-config@1.0.0-rc.46
  - @hot-updater/plugin-api-keys@1.0.0-rc.46

## 1.0.0-rc.45

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.45
  - @hot-updater/plugin-api-keys@1.0.0-rc.45
  - @hot-updater/plugin-insights@1.0.0-rc.45
  - @hot-updater/plugin-core@1.0.0-rc.45
  - @hot-updater/plugin-remote-config@1.0.0-rc.45

## 1.0.0-rc.44

### Minor Changes

- 13d2119: `createHotUpdater` requires one storage adapter, `storage: s3Storage({ ... })`, the same adapter `hot-updater.config.ts` uploads with, and `hotUpdater.storage` is that adapter. Startup throws without it. `setupDatabaseTestSuite`'s `createHttpClient` receives one adapter too.

  `clientAccess` takes only `"public"`. Options that no longer exist, in `createHotUpdater` and `hot-updater.config.ts`, are left to TypeScript instead of runtime checks.

  A Release Catalog path with a channel name in place of its key, or a malformed fingerprint hash, answers `400` instead of `500`. `standaloneRepository` stops with a message when `baseUrl` points at the client mount instead of `handlers.admin`. `hot-updater init` no longer writes a storage call that uses a helper it removed.

- 13d2119: Storage adapters return the URL devices download from, and the server no longer serves downloads itself.
  - `s3Storage` and `r2Storage` presign their download URLs again, as in v0: a URL signed with the adapter's credentials that expires in an hour, so devices download from the private bucket. `downloadUrlSigningKey` is removed from both. `s3Storage`'s `getDownloadUrl`, such as `cloudFrontDownloadUrl(...)`, still replaces the presigned URL.
  - `r2Storage` from `@hot-updater/cloudflare/worker` takes `accountId` and `credentials`, R2's S3-compatible credentials, in place of `downloadUrlSigningKey`, and presigns the same URLs; without them it has no `getDownloadUrl`, as a Console needs. The managed Worker reads them from the `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` secrets and the `ACCOUNT_ID` variable, which `hot-updater init` sets in place of `STORAGE_DOWNLOAD_URL_SIGNING_KEY`.
  - The client handler's `GET /storage/:token/:signature` route is removed, with `createStorageDownloadUrl`, `createStorageDownloadPath`, and `parseStorageDownloadPath` from `@hot-updater/plugin-core`. `getDownloadUrl` returns an absolute `http(s)` URL, which the storage adapter test suite requires, and the React Native SDK takes only absolute artifact URLs.

- 92971a0: Consolidate the official server plugin factories, types, and helpers under `@hot-updater/server/plugins`. Replace the individual `plugins/api-keys`, `plugins/insights`, and `plugins/remote-config` imports with the shared entry.

### Patch Changes

- Updated dependencies [13d2119]
  - @hot-updater/plugin-core@1.0.0-rc.44
  - @hot-updater/plugin-insights@1.0.0-rc.44
  - @hot-updater/plugin-remote-config@1.0.0-rc.44
  - @hot-updater/plugin-api-keys@1.0.0-rc.44
  - @hot-updater/protocol@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- 23c14fa: Release Catalog responses add `CDN-Cache-Control: public, max-age=5, stale-while-revalidate=5, stale-if-error=0`. `s-maxage` forbids serving stale, so Cloudflare's Workers Cache held update checks at a location while it revalidated an expired catalog; it now answers with the expired catalog for up to five more seconds while it revalidates in the background. `Cache-Control` is unchanged for devices and other caches. Behind Workers Cache, a deploy or a Roll back reaches devices within 15 seconds instead of 10.
- @hot-updater/protocol@1.0.0-rc.43
  - @hot-updater/plugin-api-keys@1.0.0-rc.43
  - @hot-updater/plugin-insights@1.0.0-rc.43
  - @hot-updater/plugin-core@1.0.0-rc.43
  - @hot-updater/plugin-remote-config@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- Updated dependencies [72fd2de]
  - @hot-updater/plugin-insights@1.0.0-rc.42
  - @hot-updater/plugin-remote-config@1.0.0-rc.42
  - @hot-updater/protocol@1.0.0-rc.42
  - @hot-updater/plugin-api-keys@1.0.0-rc.42
  - @hot-updater/plugin-core@1.0.0-rc.42

## 1.0.0-rc.41

### Minor Changes

- 545f059: Add Remote Config: change values the app reads without a new build or bundle.
  - **Server:** `remoteConfig()` from `@hot-updater/server/plugins/remote-config` stores templates of parameters (String, Number, Boolean, or JSON, each with a default value or the app's in-app default) and conditions on platform, channel, app version range, cohort, a percentage of installs over the numeric cohorts, fingerprint, and a date and time range on the server's clock. Conditions are ordered: the first one that matches and that a parameter has a value for decides it. Every publish is a version; `hotUpdater.api.remoteConfig` publishes against the version an edit started from (`conflict` otherwise), rolls back by publishing a copy, lists versions, and resolves what a device gets. Devices fetch `GET /remote-config` on the client handler, which answers only their values, cacheable for five seconds with an `ETag`, from one keyed read of the active template that each server reuses for five seconds. Admin routes manage templates for the Console. Templates are at most 60,000 characters of JSON. `hot-updater db migrate` creates its `remote_config_active` and `remote_config_versions` tables.
  - **App:** `remoteConfig({ defaults, minimumFetchIntervalMs })` from `@hot-updater/react-native` goes in `HotUpdater.init`'s `plugins`, fetches on its `baseURL`, headers, and timeout, and is `hotUpdater.remoteConfig` on the instance `init` returns, typed by its `defaults`. `getValue`, `getString`, `getNumber`, `getBoolean`, and `getAll` read synchronously: the active remote value, else the in-app default, else `null`, with `remote` and `default` sources. `false`, `0`, and `""` are values; a key `defaults` declares is typed non-null and any other key `T | null`; `fetch`, `activate`, and `fetchAndActivate` move new values in, with a 12-hour minimum fetch interval, which a failed fetch does not start, and which `fetch({ force: true })` and a change of channel, app version, cohort, or fingerprint skip; `lastFetchStatus` and `fetchedAtMs` report the last fetch. Activated values persist on the device and load before `init` returns, and `subscribe` reports activations.
  - **Console:** a Remote Config page edits a draft's parameters and conditions, previews what a device gets, publishes it with a summary of changes, and lists versions to view and roll back, over the database or a self-hosted server's admin API.
  - **Managed servers:** the AWS, Cloudflare, Firebase, and Supabase servers run `remoteConfig()` beside `insights()` and `apiKeys()`, and their initialization schema creates its tables.
  - **`standaloneRepository`:** `fetchAdmin(path, init?)` sends any method, body, and headers to the server's admin handler, after the repository's headers.

### Patch Changes

- Updated dependencies [545f059]
- Updated dependencies [545f059]
- Updated dependencies [545f059]
  - @hot-updater/protocol@1.0.0-rc.41
  - @hot-updater/plugin-insights@1.0.0-rc.41
  - @hot-updater/plugin-remote-config@1.0.0-rc.41
  - @hot-updater/plugin-core@1.0.0-rc.41
  - @hot-updater/plugin-api-keys@1.0.0-rc.41

## 1.0.0-rc.40

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.40
  - @hot-updater/plugin-api-keys@1.0.0-rc.40
  - @hot-updater/plugin-insights@1.0.0-rc.40
  - @hot-updater/plugin-core@1.0.0-rc.40

## 1.0.0-rc.39

### Patch Changes

- 2071bc6: Release health's **Adoption** draws each bundle's downloads as a dashed line beside its launches, solid, in the bundle's color, per interval, and its table shows both counts for the period. After a forced update the two lines nearly meet; otherwise launches follow downloads as apps restart. The **Per interval** and **Cumulative** switch is gone, with its `adoptionTotal` URL value. The Console uses one vocabulary, Downloaded, Launched, and Crashed: event lists name `UPDATE_APPLIED` **Launched** and `RECOVERED` **Crashed**, Release health's crash count is **Crashed**, a download waiting for a restart is **Not launched yet**, and the Release health and bundle tooltips are a sentence or two.

  A download that a launch or crash implied, when its download report never arrived, now counts in the bundle's `UPDATE_DOWNLOADED` outcome counter too, in the hour of that launch or crash. So `countEventSeries` and `countEvents` for a bundle's downloads cover the downloads its release counts, and the reporting overview's `downloadedReports` counts them in whole hours. The launch or crash stays the row, so a download filter's counter can exceed the download rows its hour holds. No table changes: no migration is needed.

- Updated dependencies [2071bc6]
  - @hot-updater/plugin-insights@1.0.0-rc.39
  - @hot-updater/plugin-core@1.0.0-rc.39
  - @hot-updater/protocol@1.0.0-rc.39
  - @hot-updater/plugin-api-keys@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- bbbdd8c: Insights no longer miscounts two report orders. A launch report made, by its event ID, before the installation's latest report is late even after a later report, such as a user switch or the next day's launch, replaced the apply it preceded: it no longer counts a launch and a download of the bundle the installation left, or moves the installation back to it. A download that repeats the installation's pending one, from the same bundle to the same bundle, counts nothing, so a download reported twice before its launch counts once and the launch implies no second one. Both are kept in history as late reports, as before; the Console notes that the installation had already downloaded or run the bundle. Event IDs are made on the device, so a device whose clock jumps back has its launch reports judged late until its clock passes its latest report.
- Updated dependencies [bbbdd8c]
  - @hot-updater/plugin-insights@1.0.0-rc.38
  - @hot-updater/plugin-core@1.0.0-rc.38
  - @hot-updater/protocol@1.0.0-rc.38
  - @hot-updater/plugin-api-keys@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- 5a5dd3e: Keep an `UNCHANGED` report as an event when it changes what its installation runs, and count each release's downloads, launches, and crashes once per installation. The server compares a report with the installation's latest report and keeps it when it is the installation's first report (**First seen**), a new app version or native build (**App updated**), another bundle with no apply report for it (**Launched**), another Release of the bundle it already runs (**Release adopted**), or another channel. A user switch, and a launch that changes nothing, keep no event, so daily launches cost what they did. All Events and installation history show each change once, with what came before.

  A release's launches count its apply reports and the kept reports that moved an installation onto it when no apply report came. A launch or crash whose download report never arrived counts that download too. A download or apply that arrives after its installation already ran the bundle, as a reload can deliver it, counts nothing and moves no latest report. Once every installation restarts, a release's downloads equal its launches plus crashes. The Console's Bundles list shows **Downloaded**, **Launched**, and **Crashed**, and the bundle detail shows downloads not launched yet; a release of the built-in bundle shows no downloads. Release health's **Adoption** counts launches per interval or as a running total, and the crash rate is crashes ÷ (launches + crashes). `InsightsBundleEventFilter` accepts `UNCHANGED`, under a new `on:` key that `UNCHANGED` rows kept by older servers never used, so those count as no launch. No table changes: no migration is needed.

- Updated dependencies [5a5dd3e]
  - @hot-updater/plugin-insights@1.0.0-rc.37
  - @hot-updater/plugin-core@1.0.0-rc.37
  - @hot-updater/protocol@1.0.0-rc.37
  - @hot-updater/plugin-api-keys@1.0.0-rc.37

## 1.0.0-rc.36

### Patch Changes

- c527bb2: Report installations on the built-in bundle. A client plugin's context has `minBundleId`, the ID of the bundle the native build ships, and the Insights client sends it with each report. Insights counts an installation that runs its build's built-in bundle again in the new `insights_builtin_distribution` gauge, by the release it runs and the bundle's ID, and `getAppUsage` returns `builtinBundleId` with each `bundleDistribution` row. The Console's **Distribution** shows **Built-in app** with the bundle ID under its app version, where it showed **Unknown bundle**, and event and installation details mark the built-in bundle. Reports from SDKs that do not send `minBundleId` count as before.

  The Insights schema version stays 1.0.0 while the 1.0.0 baseline gains the `insights_builtin_distribution` table; existing tables don't change. On SQL databases, create it as the baseline does (Supabase prefixes it with `hot_updater_v1_` and enables row level security); Drizzle and Prisma projects regenerate their schema with `hot-updater db generate` and migrate it. On AWS the DynamoDB policy allows the new partition: rerun `hot-updater init`. Firestore and MongoDB need no change. Installations count in it from their first report after the upgrade.

- Updated dependencies [c527bb2]
  - @hot-updater/protocol@1.0.0-rc.36
  - @hot-updater/plugin-insights@1.0.0-rc.36
  - @hot-updater/plugin-core@1.0.0-rc.36
  - @hot-updater/plugin-api-keys@1.0.0-rc.36

## 1.0.0-rc.35

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.35
  - @hot-updater/plugin-api-keys@1.0.0-rc.35
  - @hot-updater/plugin-insights@1.0.0-rc.35
  - @hot-updater/plugin-core@1.0.0-rc.35

## 1.0.0-rc.34

### Patch Changes

- 48241d4: Remove crash exit reasons. Android 11 and later reported only why the previous process exited, such as `CRASH` or `ANR`, with no stack trace or message, and iOS reported nothing, so they could not show what crashed. The SDK no longer reads `ApplicationExitInfo` or sends `previousProcessExit`. `AppReadyResult` and `UpdateError` drop the field, Insights keeps no exit-reason rows, `getUpdateFailures` drops `recoveries`, and the Console drops **Crashes by exit reason**. A bundle's crash count in Release health is no longer a link. The server still accepts reports from SDKs that send the field and ignores it. Update failure reads count only the stages a failure records, so exit-reason rows already stored are ignored until they expire.

  The Insights schema version is 1.0.0, as core's is, while the 1.0.0 baseline changes in place: set the `schema.insights` setting to `1.0.0`. The Console's tooltips are shorter.

- Updated dependencies [48241d4]
  - @hot-updater/protocol@1.0.0-rc.30
  - @hot-updater/plugin-insights@1.0.0-rc.34
  - @hot-updater/plugin-core@1.0.0-rc.30
  - @hot-updater/plugin-api-keys@1.0.0-rc.27

## 1.0.0-rc.33

### Patch Changes

- 9fe6dfd: Count each release's applies instead of its active days. A release's lifetime counters count its `UPDATE_APPLIED` reports in `applies`, where they counted each installation once for each UTC day it launched the release, and `getReleaseActivity` returns `applies` instead of `launches`. A launch report changes no release or channel counter, and a recovery counts only the crash on the bundle it left, not an apply of the bundle it returned to. The Bundles list and detail show **Applied** instead of **Active days**, and rate known crashes over applied plus known crashes, as Release health does. Hourly and daily counters drop `launches` and `failed_updates`, which no read summed, and a daily launcher costs about 36 DynamoDB write units a day instead of 38.

  The Insights schema moves to 1.4.0 in the 1.0.0 baseline. A server, a Console, and a database on different Insights schemas refuse each other, so migrate the database and upgrade both together. On SQL databases, drop the `launches` and `failed_updates` columns of `insights_overview` and `insights_overview_daily`, and rename `launches` on `insights_overview_lifetime` to `applies`, set to 0 (Supabase prefixes these tables with `hot_updater_v1_`); Drizzle and Prisma projects regenerate their schema with `hot-updater db generate` and migrate it. Then set the `schema.insights` setting to `1.4.0`; DynamoDB, Firestore, and MongoDB need only the setting. Applied counts the apply reports received from then on, since the old counts included days an installation only relaunched.

- Updated dependencies [9fe6dfd]
  - @hot-updater/plugin-insights@1.0.0-rc.33
  - @hot-updater/plugin-core@1.0.0-rc.29

## 1.0.0-rc.32

### Patch Changes

- Updated dependencies [384a5b6]
  - @hot-updater/protocol@1.0.0-rc.29
  - @hot-updater/plugin-insights@1.0.0-rc.32
  - @hot-updater/plugin-core@1.0.0-rc.29
  - @hot-updater/plugin-api-keys@1.0.0-rc.27

## 1.0.0-rc.31

### Patch Changes

- d846556: Rebuild Release health around one question: is a newly deployed bundle taking over, and is it crashing? It follows the two newest bundle deployments of the channel and platform, or a focused release and the one deployed before it, on the card's timeline (hourly for 24h, every six hours for 7d, daily for 30d), with each deployment marked and one color per bundle. Add a bundle from the ten newest deployments, up to four, or remove one; the choice and the tab are kept in the URL. **Adoption** charts the installations that applied each bundle, with its update failures; **Crashes** charts the launches that crashed on each bundle and recovered, with its crash rate, and recommends rolling a bundle back once it crashes for 5% of at least 20 installations that tried it. **Roll back** disables its release, as the bundle details do. A bundle's update failures or crashes open the Failures details on it, and View adoption on a bundle opens Release health on it.

  Remove what the old Release health used: the Bundle share chart and its daily observation heads, the Downloads and Adoption tabs, the metrics row, and the Launch failures tab. Insights drops `getDistributionHistory`, the `bundle_daily_heads` and `insights_distribution_history` tables, the per-report daily head writes, the per-hour release launch sketches, launches on hourly and daily rows (a release keeps its lifetime count), and the unread recent-events index; a repeated launch on the same UTC day writes nothing again, and a daily launcher costs about 38 DynamoDB write units a day instead of 58. `getReleaseActivity` reads lifetime release counts only, without `coverage`. The DynamoDB batching gate holds each event's batched aggregate writes to a budget instead of a ratio to the now cheaper transactional writes. It adds `countEventSeries`, a bundle filter's event counts per interval read from the hourly counts it already keeps. The Insights schema returns to the 1.0.0 baseline, version 1.2.0, without the 1.0.0-rc.30 migrations. Upgrade the Console and the plugin together: a 1.0.0-rc.30 Console cannot read Release health from this plugin. A database already migrated to 1.0.0-rc.30 records Insights 1.3.0, which this server refuses: set its `schema.insights` setting back to `1.2.0`, and on SQL databases drop the `bundle_daily_heads` and `insights_distribution_history` tables.

- Updated dependencies [d846556]
  - @hot-updater/plugin-insights@1.0.0-rc.31
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.30

### Patch Changes

- Updated dependencies [0c884b7]
- Updated dependencies [541f0ec]
  - @hot-updater/plugin-insights@1.0.0-rc.30
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.29

### Patch Changes

- Updated dependencies [80bb792]
  - @hot-updater/protocol@1.0.0-rc.28
  - @hot-updater/plugin-insights@1.0.0-rc.29
  - @hot-updater/plugin-core@1.0.0-rc.28
  - @hot-updater/plugin-api-keys@1.0.0-rc.27

## 1.0.0-rc.28

### Patch Changes

- Updated dependencies [b412f41]
  - @hot-updater/plugin-insights@1.0.0-rc.28

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.
- Updated dependencies
  - @hot-updater/plugin-api-keys@1.0.0-rc.27
  - @hot-updater/plugin-core@1.0.0-rc.27
  - @hot-updater/plugin-insights@1.0.0-rc.27
  - @hot-updater/protocol@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-api-keys@1.0.0-rc.26
  - @hot-updater/plugin-core@1.0.0-rc.26
  - @hot-updater/plugin-insights@1.0.0-rc.26
  - @hot-updater/protocol@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-api-keys@1.0.0-rc.25
  - @hot-updater/plugin-core@1.0.0-rc.25
  - @hot-updater/plugin-insights@1.0.0-rc.25
  - @hot-updater/protocol@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- c9cfed7: Release the project-scoped Expo, fingerprint, React Native, and Hermes resolution fixes at 1.0.0-rc.24 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-api-keys@1.0.0-rc.24
  - @hot-updater/plugin-core@1.0.0-rc.24
  - @hot-updater/plugin-insights@1.0.0-rc.24
  - @hot-updater/protocol@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- c9cfed7: Release with the Expo SDK 58 config fix at 1.0.0-rc.23 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-api-keys@1.0.0-rc.23
  - @hot-updater/plugin-core@1.0.0-rc.23
  - @hot-updater/plugin-insights@1.0.0-rc.23
  - @hot-updater/protocol@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-api-keys@1.0.0-rc.22
  - @hot-updater/plugin-core@1.0.0-rc.22
  - @hot-updater/plugin-insights@1.0.0-rc.22
  - @hot-updater/protocol@1.0.0-rc.22

## 1.0.0-rc.21

### Minor Changes

- 5ec6796: CLI commands exist only for user workflows. Checks move into `hot-updater doctor`, which can now repair what it finds with `--fix`, and plumbing commands are removed, with no aliases:
  - `hot-updater app-version` is removed. `doctor` shows each platform's app version in its native status, as `appVersion` in `--json`.
  - Bare `hot-updater channel` shows help. `doctor` shows the native default channels, and `channel set` stays.
  - Bare `hot-updater fingerprint` shows help. Under the fingerprint update strategy, `doctor` compares `fingerprint.json` with the project's fingerprint and reports `FINGERPRINT_JSON_STALE` with the sources that changed, or `FINGERPRINT_GENERATION_FAILED`. `fingerprint create` stays.
  - `hot-updater db catalog preflight` and `db catalog rebuild` are removed. When `hot-updater.config.ts` sets `database`, `doctor` opens it once per run and checks every scope that has a catalog row or a release:
    - `RELEASE_CATALOG_STALE` is a catalog that differs from a rebuild from its releases;
    - `RELEASE_CATALOG_IDENTITY_MISSING` is a scope whose releases have no catalog row, which devices get 404 for. The row must be restored from backup;
    - `RELEASE_CATALOG_CHECK_FAILED` is a scope core cannot compile, reported beside the other scopes' results;
    - a database doctor cannot reach is the warning `RELEASE_CATALOGS_UNCHECKED`, never a failure.
  - `hot-updater bundle preflight` is removed. `bundle update --dry-run` takes the same options and validates the update and shows the projected catalog, without saving or asking.
  - `hot-updater bundle artifact delete` is removed. Deleting a release deletes its artifact record when no other release uses it, whether the CLI, the console, or the admin API deletes it.
    - Every patch to or from that artifact goes with it, so a device running the deleted bundle downloads its next update in full.
    - `bundle delete` says so, and its `--json` output names the artifact in `deletedArtifactId`.
    - Stored files stay until `storage prune`.
    - Artifact records that an earlier release candidate's `bundle delete` left behind show up in `doctor` as `UNREFERENCED_ARTIFACTS`. `doctor --fix` deletes them, and `storage prune` then reclaims their files.
  - `hot-updater patch` no longer takes the hidden `--bundle-id` and `--base-bundle-id` aliases. Use `--artifact-id` and `--base-artifact-id`.
  - `hot-updater keys export-public` no longer takes `-i, --input <path>`. It exports the configured signing key.
  - `hot-updater build:android` needs `EXPERIMENTAL`, like `build:ios`, `run:android`, and `run:ios`.

  `hot-updater doctor --fix` runs the repairs doctor can make itself:
  - it rebuilds stale release catalogs from their releases;
  - it deletes the artifact records no release uses;
  - it writes what `fingerprint create` writes, where it differs;
  - it writes what `keys export-public --yes` writes.

  It names every write, in the output and in `details.fixes`, and checks again.

  It skips native files that `expo prebuild` generates. It never removes a public key: an issue with more than one remedy, such as `ORPHAN_PUBLIC_KEY`, stays report-only. When it wrote a native file, it ends by asking for a native rebuild.

  `@hot-updater/protocol` exports `parseReleaseCatalog`, the check a client runs on a fetched release catalog, with `hasExpectedReleaseCatalogScope`, `ExpectedReleaseCatalogScope`, `MAX_RELEASE_CATALOG_WIRE_BYTES`, and `getUtf8ByteLength`. The React Native update client and doctor's server checks both run it.

  `@hot-updater/test-utils` exports `storeBundles`, which stores bundles with no release through the storage engine.

- ab04e15: Plugins no longer add `hot-updater` commands. `PluginCli` keeps `clientCredential` and `clientPlugin`, the metadata that `hot-updater init`, `hot-updater doctor`, and the agent scaffold read, and its `commands` is removed, with no replacement:
  - These names are removed from every package: `PluginCommand`, `PluginCommandArgument`, `PluginCommandOption`, `PluginCommandContext`, `PluginCommandUi`, and `PluginTableColumn`, which rc.20 exported from `@hot-updater/server/plugins`, and `pluginCommandsOf` and `PluginCommandEntry`, which rc.20 exported from `@hot-updater/server/db`.
  - `createHotUpdater` refuses a plugin whose `cli` holds `commands`, or any key other than `clientCredential` and `clientPlugin`, with `HotUpdaterConfigError`.
  - The CLI no longer looks for plugin commands, and `hot-updater --help` no longer lists **Plugin commands**.

  `hot-updater api-key create|list|revoke` is a built-in command again: `create --name <name>`, `list` with `--json`, and `revoke <id>` with `-y`, each with an optional trailing `[serverPath]`. It manages keys through `apiKeys()` over the first of:
  - the server file `serverPath` names, such as `src/hotUpdater.ts` in a server project;
  - `database` and `plugins` in `hot-updater.config.ts`, when the config sets `database`;
  - `src/hotUpdater.*` or `src/db.*`.

  When those plugins lack `apiKeys()`, it says to add it. With `database: standaloneRepository(...)`, it says to run the command in the server project with the server file's path, since the admin API serves no API key routes. The `cli` of `apiKeys()` from `@hot-updater/plugin-api-keys` holds only its `clientCredential`.

- 049fad1: Tooling reads a server through its definition, the value `createHotUpdater` returns. Beside `core`, `api`, and `handlers`, a definition has public, read-only properties:
  - `database`;
  - `storage` and `plugins`, frozen copies of the arrays the definition was created with;
  - `clientPlugins`;
  - `clientEndpoints`;
  - `clientAuth`, which names the plugin that guards client routes and the request headers its decision reads, in lowercase.

  `@hot-updater/server` now exports only its root, `./adapters/*`, `./plugins/insights`, and `./plugins/api-keys`.

  Removed from `@hot-updater/server`. All of these shipped in rc.18:
  - From `@hot-updater/server/db`:
    - `createDatabaseCoreApi` and `CoreApi`. Use a definition's `core`, typed `HotUpdaterCoreApi` from `@hot-updater/plugin-core`.
    - `createDatabasePluginApis`. Use a definition's `api`. In a test that is, for example, `createHotUpdater({ database, plugins, clientAccess: "public" }).api.insights`.
    - `serverPluginsOf`, `clientPluginsOf`, and `ClientPluginSpec`. Use a definition's `plugins` and `clientPlugins`. A client plugin is typed `PluginClientPlugin` from `@hot-updater/plugin-core`.
    - `HotUpdaterDBTarget`, with no replacement: tooling takes the definition.
    - `HOT_UPDATER_SERVER_VERSION`. Import it from the root.
    - `HotUpdaterSchemaMigrationRequiredError`, `generateEngineSql`, `DatabaseTooling`, `Migrator`, `SchemaGenerator`, `ToolingDatabase`, and `ToolingTarget`. Import them from `@hot-updater/plugin-core`.
    - `clientAuthOf`, `generateClientCredential`, `provisionClientCredential`, `createMigrator`, `generateSchema`, `generatesSchema`, `ClientAuthSpec`, `ClientCredentialSpec`, and `ProvisionedClientCredential`. Import them from `@hot-updater/cli-tools`, where each takes a definition.
  - From `@hot-updater/server/diff`: `createBundleDiff`, `CreateBundleDiffDependencies`, `CreateBundleDiffInput`, and `CreateBundleDiffOptions`. There is no public replacement: the `hot-updater` CLI creates bundle diffs itself, and `@hot-updater/server` no longer depends on `@hot-updater/bsdiff`.

  Over a direct database, the CLI and the console run `createHotUpdater` with the database, storage, and plugins in their config. They write through its `core`, the same path the server's own writes take, and call plugins through its `api`:
  - **Missing plugin migrations.** A command stops before it reads or writes if a plugin's migration has not run. `HotUpdaterSchemaMigrationRequiredError` lists every missing or stale settings row in `settings` and names their plugins in `plugins`. Its message gives the fix for the database:
    - `hot-updater db migrate`, or `hot-updater db generate` for a database migrated from files, run in the server's project: the `db` commands load the server file and don't read `hot-updater.config.ts`;
    - on a managed server, rerunning `hot-updater init --provider <provider>`.
  - **Expired rows on SQL databases.** When a retention pass is due, a write first deletes expired rows from plugins' tables:
    - The server and the CLI share one lease.
    - A pass deletes at most 500 rows from each table.
    - A failed pass, for example one whose credentials cannot delete, logs a warning and the write goes ahead. The pass is due again at once, so the next writer that can delete, such as the server, runs it. The process whose pass failed tries again in a minute.
  - **Key-value databases** (DynamoDB, Firestore) expire rows themselves, so their writes delete nothing.
  - **Storage.** Core resolves file URLs through the server's storage. A server over storage that only uploads, as the CLI's is, can still write, and its `core.getArtifactInfo` returns `null`, because it can neither read nor sign a file.

  Other changes:
  - **`@hot-updater/cli-tools`** adds `serverDefinitionOf` and `isServerDefinition`, which read a definition. Tooling refuses a definition from an older `@hot-updater/server` and says to upgrade it.
  - **Insights test suite.** `insightsTestSuite`'s `createModel` receives the database as an `EngineDatabase`.
  - **Managed init** reads the client headers, client plugins, and credential of the provider's plugins from a server it assembles over the database it set up.
  - **Agent infrastructure scaffolds.** `provision-client-credential.mjs` reads the properties of the scaffold's `app/hotUpdater.ts`, and refuses a clientAuth plugin whose `cli.clientCredential` lacks a label, header, env, `generate`, or `provision`. Firebase's `migrate.ts` imports `toolingTargetOf` from `@hot-updater/plugin-core`, which its app now lists.

- 0d8d03b: A server checks that its storage serves downloads (`get` and `getDownloadUrl`) where it first reads `hotUpdater.handlers`, so the CLI and the console can run `createHotUpdater` over the storage in their config, which only uploads.
- 61fcd51: `@hot-updater/server` is the runtime host: its root holds `createHotUpdater`, its types, the handlers and `toNodeHandler`, and its other entries are the built-in adapters (`./adapters/*`) and plugins (`./plugins/insights`, `./plugins/api-keys`). The storage engine, the database adapter kit, and core's schema move to `@hot-updater/plugin-core`, the kit adapters and plugins build on, and test code moves to `@hot-updater/test-utils`.
  - `@hot-updater/server/database`, `@hot-updater/server/node`, `@hot-updater/server/plugins`, and `@hot-updater/server/plugins/insights/testing` are removed:
    - Import from `@hot-updater/plugin-core` what you imported from `@hot-updater/server/database` or `@hot-updater/server/plugins`.
    - Import `toNodeHandler` from `@hot-updater/server`.
    - Import the Insights suites from `@hot-updater/test-utils`.
  - From `@hot-updater/server/db`:
    - `createMeasuredDatabase`, `MeasuredDatabase`, and `MeasuredDatabaseOptions` move to `@hot-updater/test-utils`.
    - `targetBaseCandidateKey` and `EngineSqlOptions` move to `@hot-updater/plugin-core`, beside `parseBaseCandidateKey`.
    - `settingsStatements` is private.
  - `createEngine` now has the signature `createEngine(database, { plugins, now })`. It takes a database as `createEngineDatabase` returns it, and returns `{ core, database(plugin), flush, dispose }`. rc.18's `createEngine({ adapter, schema, maxPageSize, verify, retry })` from `@hot-updater/server/database` is gone. A transaction's retries are the database's `retry` (`createEngineDatabase({ retry })`), and verify mode is `verifyAdapter(adapter)`.
  - These rc.18 names now exist in no package, because they are the storage engine's internals:
    - `aggregateBatchingModule`, `CheckIndex`, `checkSchemaFence`, `classifySqlError`, `CliFor`, `compareTuples`, `createDatabaseEngine`;
    - `DATABASE_MAX_MULTI_VALUES`, `DATABASE_MAX_QUERY_LIMIT`, `DatabaseEngine`, `DatabaseEngineOptions`, `DatabaseTestState`, `DatabaseValueError`;
    - `ENGINE_SCHEMA_KEY`, `ENGINE_SCHEMA_VERSION`, `InstanceFor`, `isMissingSchemaError`, `MAX_SHARDS`, `migrateSchema`, `normalizeStoredValue`;
    - `ReadRange`, `ResolvedReference`, `resolveSchema`, `SchemaModule`, `settingsStatements`, `SHARD_COLUMN`, `validateSchema`, `withSchemaFence`.
  - No package has an internal entry: `@hot-updater/plugin-core/internal`, `@hot-updater/plugin-insights/internal`, and `@hot-updater/plugin-api-keys/internal` are removed, and `@hot-updater/plugin-insights/testing` too. A package uses another only through its public API. `InsightsBadRequestError`, which Insights' API throws for an input it refuses, is exported from `@hot-updater/plugin-insights/server`.
  - `@hot-updater/plugin-core` exports `createEngine(database, { plugins, now })`, the storage engine as `createHotUpdater` runs it: core's tables and the plugins', the plugins' settings rows behind the schema fence, expired rows pruned during writes, and batched aggregates. `meterReads(database)` meters any database on the engine, a provider's included, for adapter cost analysis. `database.measureReads(read)` reports what a call read at the adapter and at the engine. Aggregate batching's compaction and flush reads during the call count.
  - An `EngineDatabase` takes an optional `retry`, which `createEngineDatabase` also takes: how a transaction that conflicts with another write runs again, with `onRetry` to observe each rerun. A store many writers contend on can take more attempts.
  - `MemoryAdapterOptions` keeps only `tablePrefix`.
  - `@hot-updater/plugin-core` also exports what an adapter, a provider's tooling, or a plugin outside it needs: `SETTINGS_TABLE`, `aggregateBatchingTables`, and `encodeKvKey` for setups and access policies; `createEngineSqlMigrator`, `createSettingsMigrator`, `sqlTableShapes`, and `quoteSql` for ORM adapters; `DATABASE_VERSION_COLUMN`, `rowKey`, `findPhysicalIndex`, and `findPhysicalColumn` for an adapter that is neither SQL nor key-value; `compareUtf8` and `isDatabaseJsonObject` for plugins; the types `verifyAdapter` returns and throws; and the option and tooling types of its public functions. `createEngineDatabase` takes `readSettings` for an adapter that reads stored settings itself.
  - `CoreSchema`, core's tables as `createEngine`'s `core` handle types them, is part of `@hot-updater/plugin-core`'s API: a change to core's schema releases `@hot-updater/plugin-core` and ships with the migration `schema.core` versions.
  - `@hot-updater/test-utils` uses the other packages only through their public API. `createMeasuredDatabase(adapter, plugins, { now, storage })` returns a promise of core, the plugins' APIs, their `clientAuth`, and `measureReads`, from `createHotUpdater` over `meterReads({ name, adapter: verifyAdapter(adapter) })`; `now` is the plugins' clock. `setupReadBudgetTestSuite` takes no `server`, and its `createAdapter` gets `SETTINGS_TABLE` among its `tables`. `createPluginTestHarness` and `setupAggregateBatchingTestSuite` run on `createEngine` and take no `engine`; the harness runs no retention passes. It also exports `createMemoryKeyValueStore`, the database fixtures, and the Insights suites, and `@hot-updater/test-utils/node` the SQL test executors and `createD1TestDatabase(db, statements)`, a D1 database over `node:sqlite`. `@hot-updater/server` and `@hot-updater/plugin-insights` are optional peer dependencies.
  - Published packages leave out specs and test helpers:
    - `@hot-updater/server` publishes `dist` only.
    - `@hot-updater/cloudflare`, `@hot-updater/supabase`, and `@hot-updater/react-native` leave their specs out of the source they ship.
    - `@hot-updater/react-native` also leaves out its Android unit tests.
    - `@hot-updater/cloudflare`'s D1 test database moves to `@hot-updater/test-utils/node`.
  - `@hot-updater/postgres` and `@hot-updater/console` import the storage engine kit and the plugin types from `@hot-updater/plugin-core`.

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.
- 73f809e: `@hot-updater/server` and `@hot-updater/console` are now licensed under the MIT License with a hosted service attribution condition. A service that offers either of them, or a service built on them, to other people for updating their own apps must show "Powered by hot-updater" with a link where its users can see it. Running them for your own apps, or for apps you build for clients, needs no notice. The Console's sidebar now shows "Powered by hot-updater", and keeping it satisfies the condition. Every other package stays under the MIT License, and versions released before this one keep their MIT License.
- f185d6d: Insights and API keys ship as their own packages: `@hot-updater/plugin-insights`, with `./server` and `./client`, and `@hot-updater/plugin-api-keys`, with `./server`. `@hot-updater/server` and `@hot-updater/react-native` depend on them: the server re-exports them from `@hot-updater/server/plugins/insights` and `@hot-updater/server/plugins/api-keys`, and the app SDK exports the Insights client from its root, so servers and apps install nothing more.
- f185d6d: The plugin authoring APIs move below the packages that run plugins, so a plugin package needs neither `@hot-updater/server` nor `@hot-updater/react-native` to build:
  - `@hot-updater/plugin-core` exports `definePlugin` and its types, the schema DSL, the typed database handle, the database errors, `isDatabaseBusyError`, `HotUpdaterConfigError`, and `CoreReads`, now an explicit interface of core's reads.
  - `@hot-updater/protocol` exports the client plugin contract: `defineClientPlugin` and its hook and context types. `@hot-updater/react-native` exports the same names as before.

- 4d15862: `@hot-updater/core` is renamed `@hot-updater/protocol`: the device-safe, zero-dependency package for what crosses a boundary, the formats and pure computations the app and the server share and the contracts between a host and its extensions on the device, such as the client plugin contract. `@hot-updater/plugin-core` is the kit that extends the server, with the adapter and server plugin contracts and their helpers: it runs wherever the server runs, and the app never imports it.
  - Import from `@hot-updater/protocol` where you imported `@hot-updater/core`. Every Hot Updater package that depended on `@hot-updater/core` depends on `@hot-updater/protocol` instead. `@hot-updater/core` stays on npm for 0.x.
  - `canonicalizeAppVersion` moves to `@hot-updater/protocol`, which bundles the version parsing it uses and has no dependencies. `@hot-updater/plugin-core` exports it as before.
  - `@hot-updater/react-native` no longer depends on `@hot-updater/plugin-core`: the app imports `@hot-updater/protocol` and the built-in Insights client, never `@hot-updater/plugin-core` or `@hot-updater/server`.
  - `@hot-updater/plugin-insights` takes `@hot-updater/plugin-core` as an optional peer dependency, which only its `./server` entry needs, and `@hot-updater/plugin-api-keys` as a peer dependency, so an app that installs `@hot-updater/react-native` no longer installs `@hot-updater/plugin-core`. A server gets it through `@hot-updater/server`.
  - Third-party server plugins and storage, build, and signing adapters import `@hot-updater/plugin-core` and list it in `peerDependencies`; client plugins do the same with `@hot-updater/protocol`. `@hot-updater/plugin-core` now also exports `addDistinct`, `countDistinct`, and `mergeDistinct`, so a plugin imports everything it needs from its root.
  - Client plugins import `defineClientPlugin` and its types from `@hot-updater/protocol`. `@hot-updater/react-native` still exports them for app code.
  - The `@hot-updater/react-native/plugins/insights` subpath is removed: import `insights` and its types from `@hot-updater/react-native`, as in `import { HotUpdater, insights } from "@hot-updater/react-native"`. Metro bundles the Insights client into every app, about 4 KB gzipped; it reports nothing until the app adds it to `plugins`. `hot-updater init` and the agent scaffold print that import, and `hot-updater doctor` looks for it.
  - `@hot-updater/protocol` exports the plugin host the SDK runs client plugins on, for any device SDK to reuse: `createPluginHost`, `pluginStorageKey`, `resolveBaseURL`, `HotUpdaterBaseURL`, and the `PluginHost*` types. `@hot-updater/react-native` has no subpaths, and `@hot-updater/test-utils/react-native` runs client plugins on protocol's host, without `@hot-updater/react-native` as a peer dependency.
  - `@hot-updater/cli-tools` adds `renderAppImports`, which groups the app's imports by module.
  - The `@hot-updater/plugin-core` root exports `definePlugin`, the schema DSL, the typed database handle, and the database errors.

- 9dc4baf: The plugin ids `insights` and `apiKeys` belong to Hot Updater's `insights()` and `apiKeys()`, even when a server doesn't run them. `createHotUpdater` refuses any other plugin that takes one of these ids with `HotUpdaterConfigError`, including a copy such as `{ ...insights() }`, so the tooling that reads a server's plugins (the client credential, client plugins, and `hot-updater api-key`) reads Hot Updater's own. The console serves a feature only through Hot Updater's own plugin.
- bb57f25: What fills one slot of a config is now an adapter: storage, build, database, and signing. What you list in `plugins` stays a plugin: server plugins, client plugins, and the Sentry, Datadog, and BugSnag integration plugins that wrap a build adapter.
  - `@hot-updater/plugin-core`: `StoragePlugin` is `StorageAdapter`, `createStoragePlugin` is `createStorageAdapter`, `StoragePluginWith` is `StorageAdapterWith`, `CreateStoragePluginOptions` is `CreateStorageAdapterOptions`, `BuildPlugin` is `BuildAdapter`, `BuildPluginConfig` is `BuildAdapterConfig`, `BasePluginArgs` is `BuildAdapterArgs`, `BundleSigningPlugin` is `BundleSigningAdapter`, and `DatabasePluginInputError` is `DatabaseAdapterInputError`. There are no aliases.
  - `@hot-updater/bare`, `@hot-updater/expo`, and `@hot-updater/rock`: their options types are `BareAdapterConfig`, `ExpoAdapterConfig`, and `RockAdapterConfig`.
  - The CLI, the server, and the console say "storage adapter", "build adapter", "database adapter", and "signing adapter" in their messages, such as `Storage adapter "<name>" does not implement <operation>.` and `No storage adapter for protocol: <protocol>`. `hot-updater init --build <adapter>` names its option accordingly.

  Package names and factory names do not change: `s3Storage()`, `r2Storage()`, `bare()`, `expo()`, `rock()`, `postgres()`, and the rest are configured as before.

- Updated dependencies [c9cfed7]
- Updated dependencies [5ec6796]
- Updated dependencies [ab04e15]
- Updated dependencies [f185d6d]
- Updated dependencies [f185d6d]
- Updated dependencies [ab04e15]
- Updated dependencies [4d15862]
- Updated dependencies [48cdd14]
- Updated dependencies [049fad1]
- Updated dependencies [61fcd51]
- Updated dependencies [bb57f25]
  - @hot-updater/protocol@1.0.0-rc.21
  - @hot-updater/plugin-core@1.0.0-rc.21
  - @hot-updater/plugin-insights@1.0.0-rc.21
  - @hot-updater/plugin-api-keys@1.0.0-rc.21

## 1.0.0-rc.18

### Minor Changes

- 9cd555b: The plugin that provides `clientAuth` describes the credential an app sends in `cli.clientCredential`: its label, header, environment variable, and how to generate and provision it. `@hot-updater/server/db` exports `clientAuthOf`, `generateClientCredential`, and `provisionClientCredential`, which read it from a plugin list.

  Managed init provisions the app's credential through the provider's plugins and prints `HotUpdater.init` with that credential's header, or with no `requestHeaders` when client routes are public; `@hot-updater/cli-tools` exports `renderAppSetup` and `printAppSetup` for it. AWS CloudFront cache and origin-request policies key on the client-route policy's `varyHeaders` instead of a fixed `x-api-key`.

  Agent and infrastructure scaffolds record the server's `clientAuth` in `manifest.json` and render their instructions from it. The helper is `app/provision-client-credential.mjs` with `app/database.config.ts`, and it saves `app/client-credential.local`. `hot-updater doctor` reads the credential's header and variable from the scaffold, and skips the 401 check when client routes are public.

- 9cd555b: A server plugin names the client plugin an app adds to `HotUpdater.init`'s `plugins` in `cli.clientPlugin`, as `{ module, name }`; `insights()` names `insights` from `@hot-updater/react-native/plugins/insights`. `createHotUpdater` checks them at startup: each names an export the app can import, not a reserved word, `App`, or `HotUpdater`, and no two plugins name one export from different modules. `@hot-updater/server/db` exports `clientPluginsOf`, which reads them from a plugin list. Managed init passes them to `printAppSetup`, which imports them and adds them to `plugins`, and agent scaffolds record them in `manifest.json` and render the app code in their instructions from them.
- 9cd555b: `setupDatabaseTestSuite` runs core's suites only; server plugins' suites run when a provider lists them in `plugins`. The Insights suites moved to the Insights plugin: pass `insightsTestSuite({ createModel })` from `@hot-updater/server/plugins/insights/testing`, which also exports `setupInsightsModelTestSuite` and `createBundleEventRowFixture`, and serve `insights()` from `createHttpClient`. `createInsightsModel` is no longer an option of `setupDatabaseTestSuite`, and `@hot-updater/test-utils` no longer exports the Insights suites.
- 9cd555b: Server plugins add their own `hot-updater` commands through a `cli` field on `definePlugin`. A command runs `run` with the plugin's API over a database the CLI opens itself; with a `standaloneRepository` config, it asks for the server config that exports `hotUpdater`. The CLI looks for plugin commands only when it has no core command of that name: in a server config the command line names, then `hotUpdater.plugins.ts` over the database in `hot-updater.config.ts`, then `hot-updater.config.ts`, `src/hotUpdater.ts`, or `src/db.ts`. `hot-updater --help` and the unknown-command error list them under **Plugin commands**, marked with their plugin's id.

  `hot-updater api-key create|list|revoke` now comes from `apiKeys()`, with the same arguments and options, and also runs in managed projects through `hotUpdater.plugins.ts`. `@hot-updater/server/db` exports `serverPluginsOf` and `pluginCommandsOf` for tooling.

### Patch Changes

- e696e69: Aggregates declared with `batched: true` in `defineAggregate` apply after the transaction that changed them commits, merged with other transactions' changes into one write per aggregate row, on a database that batches aggregates. Insights' counters, gauges, and sketches are batched; core's bundle counters are not.
  - In `aggregateBatching: { mode: "log" }`, the default, a transaction that changes a batched aggregate also writes one compressed log row in the same atomic write. A compaction applies a group of pending log rows in one write, together with a lease row that lists them as applied, then deletes them. Only one compaction runs at a time, under the lease. No crash loses a change or applies one twice. A commit starts a compaction once `windowMs`, 60 seconds by default, has passed since the last one. A read of a batched aggregate compacts first; when it cannot write, it serves the stored aggregates and logs one warning.
  - In `aggregateBatching: { mode: "memory" }`, meant for a long-lived server, changes stay in the process and are flushed every `windowMs`, 15 seconds by default. No log rows are written, but a crash loses up to one window. `hotUpdater.flush()` applies what is pending before the process exits.

  A batched gauge can be negative on one shard row, because each write puts a row's net change on a single shard; reads sum the shards. `createEngineDatabase` takes `aggregateBatching`. `@hot-updater/server/database` exports `aggregateBatchingModule`, the log and lease tables that an engine which batches needs in its schema. The key-value helper implements the adapter's optional `deleteConsumed` when its store does.

- 9574287: Cache a scope's missing Release Catalog like a catalog. The `404` for a scope with no catalog yet, such as a store version before its first OTA release, now uses the catalog's `public, max-age=0, s-maxage=5` and is marked `x-hot-updater-catalog: none`, so a shared cache absorbs those update checks instead of passing each one to the origin. Other `404`s stay `private, no-store` and unmarked. `hot-updater doctor` and the agent server check accept the marked `404` as an empty catalog and still reject an unmarked one.
- 1ddd5fc: Insights writes less for each report. An installation's `UNCHANGED` report that repeats its latest report on the same UTC day, with the same channel, platform, app version, bundle, Release, and user, records nothing, so launch counts count daily active installations. An `UNCHANGED` report still updates the installation's latest report and the launch metrics, but is not stored as an event: no event list holds it, `GET /events` answers `400` for `outcome=unchanged`, `GET /overview` no longer returns `bundle.unchangedReports`, and `InsightsBundleEventFilter` no longer takes `UNCHANGED`. The latest-installation gauges count each installation in the UTC day of its latest report: `countLatestEvents` takes the start of a UTC day as `sinceMs`, `GET /overview` counts from the start of the UTC day its window reaches into, and the App usage distribution covers every UTC day its window touches. Usage sketches are kept per platform and merged for every platform on read, and a channel's unique users come from its usage sketches. On DynamoDB a new installation's first launch writes 15 items (40 write units) instead of 27 (76), and a relaunch the same UTC day writes nothing instead of 12 or 26 items.
- 530cca5: Insights keeps its data for set periods: by default, downloads, applies, recoveries, and hourly totals for 90 days; daily totals, unique-installation sketches, and latest-report distributions for 400 days; and each installation's latest report for 400 days after it last reports. Lifetime counters per Release ID are kept. `insights({ retention: { rawDays, dailyDays } })` sets the periods, in whole days of at least 1 with `dailyDays` at least `rawDays`, and throws `HotUpdaterConfigError` otherwise. A changed period applies at the next pruning pass on SQL databases; on DynamoDB, Firestore, and MongoDB, rows already written keep the expiry they were stamped with. `api.insights.retention` and the admin route `GET /retention` report the periods. Daily and lifetime totals have their own tables, `insights_overview_daily`, `insights_sketches_daily`, and `insights_overview_lifetime`, under the plugin's schema `1.1.0`. `getAppUsage` and a channel's `getReleaseActivity` read daily totals for a window of whole UTC days that reaches past the raw period, and a read that reaches past what is kept reports partial coverage.
- b317d49: Insights records update failures. `POST /events` takes `UPDATE_FAILED`, whose `metadata.failure` says where (`stage`: `check`, `download`, or `install`) and why (`reason`) an update failed, with optional `resource`, `httpStatus`, `originCode`, `transport`, and `previousProcessExit`. `UPDATE_DOWNLOADED` takes `metadata.delivery` and `metadata.patchFallback`, and `RECOVERED` takes `metadata.previousProcessExit`; each is stored in snake_case. An unknown value of a set reads as `unknown`, a missing or malformed failure counts as an unknown stage and reason, and a malformed optional field is left out: only a report without its identity, bundles, or a valid event ID is refused. A failure is stored as an event, which event lists, installation history, and `outcome=failed` bundle lists show, but it moves no latest report and counts as no launch or activity. A failed check names no target, so it counts for its channel and appears in no bundle list.

  A breakdown counts failures by stage, reason, and what else the client knew, and recoveries by exit reason, by hour, kept for the raw period; a period's failure counts are summed from it. HyperLogLog sketches count failed installations per release, by hour and since the release's first failure, and per channel by hour and day, and installations with a failed check per channel; a release's lifetime counters count its failed updates. Download reports also count patch deliveries and patch fallbacks. `api.insights.getUpdateFailures({ platform, channel, releaseId?, timeRange? })` and the admin route `GET /failures` read them, over at most 30 days or since a release's first report, and `GET /overview` returns `bundle.failedReports`. Event rows carry `failure`, `delivery`, `patchFallback`, and `previousProcessExit`.

  `username` is no longer part of a report: the server ignores it like any field it does not know, and neither event rows nor installations return it. Latest reports always count in the UTC day of their report, and `bundle_event_heads` no longer has `current_release_id`. The plugin's schema is `1.2.0`, with `insights_sketches_lifetime` and `insights_failures`: a deployment from a 1.0.0 release candidate recreates its database and updates the server, app, and console together. On DynamoDB a failed download or install writes 14 items (36 write units) and a failed check 9 (22); a recovery with an exit reason writes one item more.

- 9a6715f: The root entry exports only core. `createInsightsProvider`, the Insights provider, domain, and model types, `BundleEventRow`, `API_KEY_HEADER_NAME`, and the API key management and row types come from `@hot-updater/server/plugins/insights` and `@hot-updater/server/plugins/api-keys`. `@hot-updater/server/plugins` exports `isDatabaseBusyError`, which tells a busy database (a transaction out of retries, or a throttled request) from a failure so a plugin's route can answer `503`, and `addDistinct`, `mergeDistinct`, and `countDistinct` for an aggregate's `distinct` metrics. A `clientAccess` object is rejected with a message that names no plugin: set `clientAccess: "public"`, or add a plugin that provides `clientAuth`.
- a084eda: Core's database holds only core's tables. The plugins a server runs bring theirs, `insights()` and `apiKeys()` included, and core serves no Insights route.
  - **Schema:** `@hot-updater/server/database` exports `coreSchema`, `coreSettings`, and `coreTarget`, core's tables, settings rows, and tooling target; `toolingTargetOf(plugins)`, the target of core with those plugins; and `migrateCoreSchema(adapter, name, plugins?)`, which creates core's tables and those of `plugins`, then writes their settings rows. `createEngineDatabase` checks core's settings rows, and a server also checks those of the plugins it runs.
  - **Tooling:** `hot-updater db migrate` and `db generate` create core's tables and those of the server's `plugins`. A server without `insights()` or `apiKeys()` has no Insights or API key tables.
  - **Plugin tables:** `definePlugin` takes `namespace: false`, which keeps the declared table names instead of prefixing them with the plugin's id. Such a plugin owns collisions, which startup checks against core's tables and those of the other plugins the server runs, and only such a plugin may take a camelCase id. `insights()` and `apiKeys()` set it, so their tables and settings rows keep their names. A plugin's id and tables need to be free only of core's and of the other plugins the server runs.
  - **Insights routes:** without `insights()`, `POST /events` and the admin Insights reads are not mounted and answer `404`. The React Native Insights plugin then pauses reporting.

- 530cca5: Tables and aggregates can expire their rows, with no scheduler. `defineTable` and `defineAggregate` take `retention: { field, days }`, where `field` is an integer field of epoch milliseconds and a row expires `days` after it; a model with retention takes part in no reference or rooted index. The days are a runtime value, so a plugin may take them as an option: the tables and indexes are the same for any period. DynamoDB and Firestore delete expired rows with their native TTL: the key-value helper stamps each row's items and index copies with their expiry, kept as `_ttl` and `expireAt`. MongoDB stamps `_expireAt`, a Date, under a TTL index. On PostgreSQL, MySQL, SQLite, D1, and Supabase, the adapter implements the optional `DatabaseAdapter.prune(table, before, limit)` over an index that leads with the field, which `hot-updater db generate` and `db migrate` create when the table has none, and the server prunes during writes: the write that takes the lease row in the settings table first deletes up to 500 expired rows a table, and other servers skip. The next pass is due in an hour, or in a minute while a pass still found a full batch. The adapter conformance suite takes `retention: "prune"` or `"ttl"` and checks either, and the read-budget suite expects recording an Insights event to read its 7 rows in 4 batch gets.
- b317d49: The Insights suites in `@hot-updater/server/plugins/insights/testing` check update failures. The model suite checks that an update failure is listed in event lists and installation history without moving the latest report, and that a failed check is in no bundle list. The HTTP routes suite records a failure and reads it through `GET /failures`, and `createBundleEventRowFixture` no longer carries `username`. The read-budget suite in `@hot-updater/test-utils` reads a release's and a channel's update failures, over a period and since the release's first report, and its local Insights types follow the new event row.
- Updated dependencies [e696e69]
- Updated dependencies [1ddd5fc]
- Updated dependencies [9a6715f]
- Updated dependencies [530cca5]
  - @hot-updater/plugin-core@1.0.0-rc.17

## 1.0.0-rc.17

### Minor Changes

- 038c804: Move `createBundleDiff` from `@hot-updater/server/db` to its own entry, `@hot-updater/server/diff`. The `db` entry no longer loads bsdiff's WebAssembly, so a console that uses it builds for Cloudflare Workers.

## 1.0.0-rc.16

### Minor Changes

- 152db48: `createEngineDatabase` takes `onCachedRoutesChange`, a CDN purge for the cacheable client routes that core calls after a committed write that changes a Release Catalog. Core decides which writes those are, so neither a provider adapter nor the storage engine names a table: `dynamoDB` passes its CloudFront invalidation there.
- 802374f: Add the built-in API keys plugin at `@hot-updater/server/plugins/api-keys`. `apiKeys({ headerName })` declares v1's `api_keys` columns, including `prefix` and `role`, with a unique `hash` and a `byCreated` index.
  - **clientAuth:** it provides `clientAuth` through the unchanged `authenticateApiKey`, so only active keys whose SHA-256 digest is stored pass. Client routes vary by the configured header, and a storage failure answers 503.
  - **Managing keys:** `hotUpdater.api.apiKeys` creates keys (plaintext returned once), lists and revokes them without hashes, and registers or provisions a saved key idempotently for managed init.

- fe03f59: Move the CLI onto core's API, add admin API protocol 2 for self-hosted servers, and generate `hotUpdater.plugins.ts` on init.
  - **CLI on core:** `deploy`, `patch`, `promote`, `catalog`, `storage prune`, artifact deletion, and the bundle commands read and write through core's API. Reads are keyset pages through declared indexes, and writes are typed operations. The CLI opens core in process on the database's storage engine, or through `standaloneRepository` for a self-hosted server.
  - **Deploy:** before anything is built or uploaded, `deploy` checks the database: the schema fence, or a self-hosted server's admin protocol. Each bundle, its patches, its release, and the next catalog of each scope are written in one core call.
  - **Auto-patch bases:** bases come from one point read of the new bundle's Release Catalog scope. A base is an older bundle whose enabled release, in the same channel and platform, has the same fingerprint or an app version range intersecting the target's, newest release first, up to `maxBaseBundles`.
  - **Release lists:** they read the narrowest index the filters allow (bundle, channel and platform, or all) and filter the other fields in the CLI.
  - **`hotUpdater.core`:** it now has core's typed operations next to its reads: deploy, release policy changes and their preflight, promotion, release deletion, catalog rebuilds, channels, and bundle updates and deletes. On the storage engine, the admin handler writes through them.
  - **Admin API protocol 2:** `/version` reports `adminProtocol: 2` and is also served by the admin handler. The list routes page by key (`cursor`, `limit`, `order`) and take the indexed filter sets; `v=2` is accepted and changes nothing. New routes: `POST /releases`, `POST /releases/:id/promote`, `POST /release-catalogs/:scopeKey/preflight`, `POST /bundles/delete`, `GET /bundles/:id/children`, and `GET /base-candidates/:candidateKey`.
  - **`standaloneRepository`:** its `core` is core's API over protocol 2. The first call checks `/version`, so an older server fails with a message to upgrade `@hot-updater/server`. A 503 from the server's schema fence names `hot-updater db migrate`.
  - **`hot-updater init`:** for AWS, Cloudflare, Firebase, and Supabase, init writes `hotUpdater.plugins.ts` next to `hot-updater.config.ts`. It re-exports the provider's `plugins`, the list the managed server runs. An edited file is kept. The agent scaffolds include the file.
  - **`hot-updater api-key`:** it manages keys through the config's `apiKeys()` plugin, and refuses a config without it.

- 8d60f68: Move the console onto core's API: key cursors, indexed filter sets, counters, and a banner when Insights is off.
  - **Bundles:** the list pages by key, with Previous, Next, and Newest in place of page numbers. Each page reads only its own releases.
  - **Filters:** the filters are the sets the release indexes serve: a channel with its platform (and status), an artifact, or a target, which is one catalog scope. The platform filter works with a channel, and the target app version filter is replaced by "Show bundles for this target" in a bundle's diagnostics.
  - **Counters:** patch counts and a bundle's children come from its reference counter and the patches index, not from paging every bundle. Bundle totals come from one counter row.
  - **Core:** bundles, releases, catalogs, and channels go through core's API: in process on the database's storage engine, or over a self-hosted server's admin API protocol 2. Creating a channel takes its name. A database that is not on the storage engine is refused with a message to upgrade its provider.
  - **Insights off:** when the server runs without `insights()`, the Insights pages and bundle panels show that Insights is off instead of an error. A self-hosted server is asked through its admin API, which answers 204 with `x-hot-updater-insights: disabled`. The console reads a self-hosted server's events and installations there. Usage and bundle activity need the database config.
  - **Plugins in the console:** `defineConsoleConfig({ plugins })` and a project's `hotUpdater.plugins.ts`, which `hot-updater console` loads, give the console the plugins the server runs. It assembles them over the database with `createDatabasePluginApis` from `@hot-updater/server/db`, on the server's tables. Without them, Insights and API keys are off.
  - **API keys:** the console manages keys through the `apiKeys()` plugin's API. It does not manage a self-hosted server's keys.
  - **`standaloneRepository`:** it has `fetchAdmin(path)`, a GET on the server's admin handler with the repository's headers.
  - **`@hot-updater/cli-tools`:** it adds `loadHotUpdaterPlugins`.

- 294c53f: Move core's writes onto the storage engine: the CLI, the console, and the admin API change bundles, releases, catalogs, and channels only through them.
  - **Release changes rooted at the catalog:** `changeReleases` deploys, updates, or deletes a release and writes its scope's next catalog generation in one transaction. It reads only the catalog row, the scope's enabled releases, and the latest release id (`byScope` descending, limit 1). A concurrent change in the same scope bumps the catalog row, so the transaction reruns instead of publishing a stale catalog. New ids are assigned after the latest release.
  - **Catalog rebuilds:** `rebuildCatalog` recompiles a catalog from the enabled releases and rewrites it only when it changed.
  - **Channels:** channel insert returns the existing row on a name conflict, including under a race. Channel delete reports `not_found` or `not_empty`.
  - **Aggregates:** bundle totals are kept in the same transactions as the rows.
  - **Engine:** rows found through a rooted range can be updated or deleted in that transaction, guarded by their root.

- 94470aa: Add core's schema and reads on the storage engine; `hotUpdater.core` exposes the reads.
  - **Schema:** `bundles`, `bundle_patches`, `releases`, `release_catalogs`, and `channels`, with the PRD's indexes and references, plus the `bundle_totals` counter.
  - **Update check and artifacts:** the update check is one point read of its scope's catalog. Artifact resolution is one batch read of both bundles plus one unique read of their patch.
  - **Bundles:** a bundle's patches are read exactly as its reference counter says, and its child count is the counter on its row.
  - **Auto-patch bases:** a new bundle's bases come from one point read of its scope's catalog, which holds every enabled bundle release of the scope.
  - **Engine:** `findByKeys` reads rows by key in one batch.

- 7758a1e: Run Cloudflare D1 on the new storage engine. `d1Database(config)` over the REST API and `d1Database(env.DB)` inside a Worker keep their signatures.
  - **Batch writes:** D1 has no interactive transactions, so the shared SQL core gains a batch mode. An executor that provides `batch` writes each change as one atomic batch.
    - The batch first records each op's guard in the `_hu_write` guard row, against the rows before any change. Unique fields are checked there too, ignoring rows the same write deletes or patches.
    - Every change then applies only when no guard failed.
    - The last statements read the first failed op and remove the row.
  - **Parameter limit:** `createSqlAdapter` accepts `maxParams`, and splits a batch read to stay within it. D1 allows 100 parameters per statement.
  - **Op limit:** a D1 write sends at most 450 ops, within a Worker invocation's 1,000 queries on the paid plan.
  - **Schema:** `sql/bundles.sql` and the Worker's `0001_hot-updater_1.0.0.sql` migration are now the generated shared SQL schema, with the guard table and the settings rows. A test fails when either file differs from the generator.
  - **Schema fence:** the adapter fences its schema, so handlers answer 503 until the migration has run.
  - **REST:** values are still sent as JSON text and read back with `json_extract`.
  - **Exports:** `@hot-updater/server/database` exports `WRITE_GUARD_TABLE` and `isMultiIndex`.

- 7ba867c: Run the Drizzle adapter on the new storage engine. `drizzleAdapter({ db, provider })` keeps its signature.
  - **Engine:** reads and writes go through the shared SQL core over the Drizzle database's own driver. `db` may also be a function that returns the database on first use.
  - **Drivers:** the first use checks that the driver can run an interactive transaction. The supported drivers are node-postgres, postgres-js, PGlite, and Neon over WebSockets for PostgreSQL; mysql2 for MySQL; and libSQL, better-sqlite3, or bun:sqlite for SQLite. Other drivers are refused with `DrizzleTransactionUnsupportedError`. Sync SQLite drivers run one statement at a time and begin transactions with `BEGIN IMMEDIATE`.
  - **Schema:** `hot-updater db generate` writes the engine's tables as a Drizzle schema for `drizzle-kit push`. Every column is typed exactly as the SQL schema declares it.
  - **Migrations:** after `drizzle-kit push`, `hot-updater db migrate` now runs for Drizzle and writes only the settings rows. It asks for the tables when they are missing and refuses a pre-engine database.
  - **Schema fence:** the adapter fences its schema, so handlers answer 503 until `db migrate` has run.
  - **Unused options:** the `schema` option is accepted and ignored; it is for drizzle-kit. The `transaction` option is gone: every write runs in a transaction.

- b3576f2: Add aggregates to the storage engine's transactions. `tx.aggregate(model, identity, changes, { shardBy })` records counter and gauge deltas and HLL sketches for one shard row. `shardBy` picks the shard with a stable FNV-1a hash, and gauges of a sharded aggregate require it, so each −1/+1 pair lands on one shard.

  At commit, counter-only rows become blind increments that create the row and bump `_v`. Rows with gauges or sketches are read in one batch per table, merged, and written back under a guard, and a row whose counters and gauges reach zero is deleted. When only aggregate rows fail their guard, or the adapter reports a transient failure, the engine re-reads those rows and resends the write instead of rerunning `fn`. `retry.onRetry` reports each rerun and resend.

  The engine assembly moves to `createEngine`, which addresses tables by physical name; `createDatabaseEngine` adds the typed `database(module)` handle on top of it.

  `@hot-updater/test-utils` adds `runContentionHarness`, which starts transactions at a steady rate through a fixed pool and counts how they ended, and `withAdapterLatency`, which delays every adapter call.

- af15ef3: Add the storage engine's reads, from `@hot-updater/server/database`. A module's typed `HotUpdaterDatabase` handle has `findOne` (by key or a unique field), `findMany` (one page of a declared index: every eq field bound, an optional range on the first order field, order, a limit up to `maxPageSize`), and `findAggregates` (logical rows with shards merged). There is no count, offset, or free-form filter. A page returns `next` only when it is full, and the cursor is bound to the model, index, eq values, order, and range, so it cannot resume another read. An aggregate row cut off by the limit is completed by reading only its remaining shards.

  `createDatabaseEngine({ verify: true })` checks every adapter call and `measureReads` reports what one call read from the adapter and returned to the caller. Misused reads fail to type-check with messages that name the right read.

- 0f670c5: Add the storage engine's transactions, from `@hot-updater/server/database`. `db.transaction(fn)` hands `fn` a handle whose `findOne` records every row it reads, null reads by key included, and whose `findMany` reads only rooted indexes, guarding the range through its parent row. `create`, `update` (a patch of a row read in the same transaction), and `delete` coalesce into one op per key, guarded by the version each read saw.

  A failed guard on a row the transaction read reruns `fn` with jittered backoff until the retry budget runs out (`DatabaseConflictError`). `DatabaseConstraintError` reports `exists`, `unique`, `not_found`, `referenced`, and `too_large` only when the current state confirms them, and a write whose outcome is unknown is reported as `DatabaseAmbiguousCommitError` and never rerun. References keep per-relation counters on the parent: `restrict` refuses the delete, and `cascade` deletes the children too. A write sends its inserts first and its deletes last, children before parents. Calling `db.*` inside `fn`, or using the handle after it returns, throws `DatabaseTransactionError`.

- ad00722: Provision API keys through the `apiKeys()` plugin, and let core republish a stored bundle.
  - **`core.deploy`:** a deployment may name a bundle the database already holds, as `{ bundleId, release }`. It publishes a new release for that bundle in the release's scope and writes no bundle. A missing bundle refuses with `DatabaseBundleNotFoundError`. `Deployment` is now `BundleDeployment | StoredBundleDeployment`, and admin API protocol 2's `POST /releases` accepts both.
  - **`createDatabasePluginApis`:** it is typed by its plugin list, so `createDatabasePluginApis(database, plugins).apiKeys.provision(...)` needs no cast.
  - **API key provisioning:** `hot-updater init` for AWS, Cloudflare, Firebase, and Supabase registers the app's client key through the provider's `plugins` (the `apiKeys()` plugin its managed server runs) instead of the database plugin's `models.apiKeys`. The agent scaffold's `provision-api-key.mjs` uses the scaffold's `hotUpdater.plugins.ts` the same way.

- d3a5570: Keep the Insights rollout gate robust under load.
  - **Shards:** the plugin's gauges and sketches, which are read, merged, and written back, get 16 shards. Its blind counters keep 8.
  - **Unchanged merges:** the engine skips an aggregate write that leaves the stored row unchanged, such as a sketch that already counts the installation.

  In the rollout gate, on PostgreSQL in Docker at 100 moves per second over 16 pooled connections with 5 ms added per call, 1.3% of transactions are now retried, against 2.4% before; a loaded run at 8 shards went past 5%. These are test figures, not production limits.

- d3a5570: Add the read side of the built-in Insights plugin: `listEvents`, `findLatestEvents`, `countLatestEvents`, `countEvents`, `getReleaseActivity`, and `getAppUsage`. `createInsightsModel(api)` serves them through the `InsightsModel` contract the console and CLI read.

  How each read is served:
  - Event lists read one index range per day, going back at most 90 days.
  - A latest event is one point read.
  - Counts and activity read hour counters, gauges, and sketches, and windows over 48 hours read channel and usage day rollups.
  - Only the partial hours at the edge of a millisecond window fall back to raw rows.

  Engine changes:
  - Range bounds accept a prefix of the order tuple.
  - Aggregate rows are read in parallel at commit.
  - `retry.onRetry` receives the failed attempt's number.

  `@hot-updater/test-utils` adds `setupInsightsModelTestSuite`, which runs the Insights report contract against an `InsightsModel`.

- f6ffb68: Add the write side of the built-in Insights plugin at `@hot-updater/server/plugins/insights`. `insights()` declares these models:
  - `bundle_events`, with a derived `day` and `movement_install_id` and a multi-valued `bundle_ref`
  - `bundle_event_heads`
  - five aggregates, all sharded by install id: overview counters, user sketches, the latest-installation distribution, latest events by bundle, and outcome counters

  `api.recordEvent(event)` records one validated event in one transaction. It reads the event and its installation's head in one batch, reads the gauge and sketch rows it changes in a second, then writes once.
  - A repeated id changes nothing.
  - A newer event moves the head and its gauges.
  - An older event still counts in its own hour.
  - Channel and usage rows also roll up by day.

  Also in this change:
  - The SQL core no longer creates an index whose columns repeat the primary key.
  - `@hot-updater/plugin-core/internal` exports `assertBundleEventRow` and `createValidatedInsightsModel`.
  - The plugin test harness returns the plugin's database handle.

- c68e9f3: Add the key-value helper, from `@hot-updater/server/database`, which the DynamoDB and Firestore databases run on. `createKvAdapter({ store, tablePrefix })` implements the storage adapter over a `KeyValueStore`, which provides strongly consistent point reads, one partition's sort-key range per page, and atomic writes whose conditions see the state before the write.
  - **Layout:** a row is one item at `pk = <table>`, `sk = enc(key)`, where `encodeKvKey` keeps tuple order as UTF-8 order. An index in key order reads the row items. Every other index adds an item per entry at `pk = <table>#<index>#enc(eq)`, `sk = enc(order)`. A unique entry is one item, written only where no row holds it.
  - **Index copies:** an index item holds a copy of the row without `_v` or counters (the columns with a default). An increment changes only those, so it never makes a copy stale. An increment on a table with index items may change only counters of an existing row. Reads fill counters from the rows, and a unique read outside a transaction takes one read.
  - **Pages and limits:** `query` reads native pages until the limit or the range's end. `fits()` counts items and bytes against the store's limits.

  The engine reads a row whole with `get` where a transaction guards it and the adapter returned an index copy, and reruns if the row changed since. Reads outside a transaction no longer return `_v` on any backend; their rows are typed `ReadRow`. The Release Catalog suite in `@hot-updater/test-utils` now commits at most three Releases, with their bundles, at a time. That fits DynamoDB's 100 items per transaction.

- e542054: Run the Kysely adapter and the `postgres` plugin on the new storage engine. Their factory signatures are unchanged.
  - **Kysely:** `kyselyAdapter` runs PostgreSQL, MySQL, and SQLite through the shared SQL core with `kyselyExecutor`.
    - Its migrator applies the generated SQL schema: tables, indexes, and the settings rows, written last.
    - The migrator refuses a v0 or pre-engine database instead of converting it.
  - **Schema fence:** both adapters fence their schema. A database without the `schema.engine` row is refused before its first read, and handlers answer 503.
  - **`postgres` plugin:** `sql/bundles.sql` is now the generated SQL schema, and a test fails when the two differ.
  - **Removed:** the plugin-specific Insights helpers `getKyselyAppUsage`, `getKyselyReleaseActivity`, `readKyselyInsightsHead`, and `recordKyselyInsightsOverview` are no longer exported from `@hot-updater/server`.
  - **Upgrade note:** the 1.0.0 infrastructure upgrade note now says that RC databases created before the adapter redesign must be recreated.

- 73b8920: Run the MongoDB adapter on the new storage engine. `mongoAdapter({ client })` keeps its client option; the `transactions` option is gone, since every write runs in a transaction.
  - **Storage:** each table is a collection with its key as `_id`, and each index is created as declared. Multi-valued fields use multikey indexes, and unique indexes skip missing values, as SQL's skip nulls.
  - **Writes:** every write runs in one transaction, so MongoDB must run as a replica set or a sharded cluster; a standalone server's first write fails with `MongoTransactionUnsupportedError`.
    - Guarded patches and deletes are conditional on the row's version.
    - A `check` is a conditional `$inc`: a real write, so a concurrent transaction on the same document conflicts.
    - Increments create a missing row from its initial values in one upsert.
    - Write conflicts and racing upserts are retried by the engine.
  - **Migrations:** `hot-updater db migrate` creates the collections and indexes, then writes the settings rows. It refuses a v0 database and a database from before the engine.
  - **Schema fence:** the adapter fences its schema, so handlers answer 503 until `db migrate` has run.

- 065c457: Fit the storage engine's schema to MySQL's index limit.
  - **ASCII strings:** a string field can be declared `ascii`, and MySQL stores it in a single-byte `ascii_bin` column. Catalog scope keys, channel keys, and auto-patch candidate keys use it. Candidate keys escape any non-ASCII character in a channel id.
  - **Key size check:** DDL refuses a MySQL key or index over 3,072 bytes before any statement runs.

- 8a03eb2: Narrow the database provider query contract to the operators Hot Updater uses. `DatabaseWhere` accepts only `eq`, `gt`, `gte`, `lt`, `lte`, and `in`, and conditions are always joined with AND. The `ne`, `not_in`, `contains`, `starts_with`, and `ends_with` operators, the `connector` (`OR`) and `mode` (`insensitive`) fields, and `findMany`'s `distinctOn` are removed from the types, the input validation, and every official provider.

  Custom providers built on `@hot-updater/plugin-core/internal` can delete their implementations of the removed operators. Validation rejects a where condition with any key other than `field`, `operator`, and `value`, and rejects `distinctOn`, instead of ignoring them.

- ff1e565: Add plugins to `createHotUpdater`. The new `@hot-updater/server/plugins` subpath exports `definePlugin`, `defineTable`, and `defineAggregate`. A plugin declares its tables and aggregates. Its `init` receives a typed database handle on the storage engine and a clock, and returns its API, its endpoints, and optionally `clientAuth`.

  `createHotUpdater({ database, plugins, storage, clientAccess })` runs each plugin's `init` once at startup and exposes each API as `hotUpdater.api.<id>`. Endpoints mount on `handlers.client`, behind the client-route policy, or on `handlers.admin`.

  Client routes have one policy source: exactly one plugin that provides `clientAuth`, or `clientAccess: "public"`. The types count clientAuth plugins in a tuple and name the fix. Startup throws `HotUpdaterConfigError` for any of these:
  - duplicate plugin ids
  - a `kind` key or other unknown keys
  - an async `init`
  - a `provides.clientAuth` that disagrees with the instance
  - colliding routes
  - a database that is not on the storage engine

  Cacheable client responses vary by the policy's headers, so public servers now send `Vary: Accept-Encoding` alone.

  `@hot-updater/test-utils` adds `createPluginTestHarness`, which runs one plugin on a memory adapter in verify mode, with `measureReads`.

- d482b13: Create third-party plugins' tables with `hot-updater db`.
  - **Tooling:** `hot-updater db migrate` and `db generate` read the server's `plugins`. Besides the built-in tables, they create each third-party plugin's tables under its id and write its `schema.<id>` settings row last. Kysely's SQL, Drizzle's schema, Prisma's models, MongoDB's collections, and the Supabase and D1 migrations include them; DynamoDB and Firestore need only the settings row.
  - **Fence:** a server on a fenced database also checks each third-party plugin's `schema.<id>` row before its first read, and answers 503 until `db migrate` writes it.
  - **Any engine database:** `createEngineDatabase` gives an adapter with `migrations` the migrator `hot-updater db migrate` runs. The command now works for the `postgres` provider, DynamoDB, Firestore, D1's REST database, and custom adapters, besides the Kysely, Drizzle, Prisma, and MongoDB adapters.
  - **Supabase:** `supabaseDatabase` from `@hot-updater/supabase` generates a migration in `supabase/migrations` with the plugin tables, their row-level security, and an apply RPC that may reach them. Its adapter no longer offers to create tables, since the RPC runs no DDL, so `db migrate` points to `db generate`.
  - **D1:** the REST `d1Database` generates a Wrangler migration in `migrations`, and `db migrate` applies the same schema through the Cloudflare API.
  - **Names:** a third-party plugin may not take a built-in plugin's id, or a table name that resolves to a built-in table, such as an `api` plugin's `keys` table.
  - **SQL core:** `migrations.apply` also creates the write guard table for an executor with `batch`.
  - **Types:** `SchemaGenerator` and `DatabaseTooling.createMigrator` take a `ToolingTarget` (`{ schema, settings }`, exported from `@hot-updater/server/db`); `builtInTarget` from `@hot-updater/server/database` is the target without third-party plugins.
  - **CLI:** `db generate` skips a migration identical to one already in its directory.

- aee193e: Run the Prisma adapter on the new storage engine. `prismaAdapter({ prisma, provider })` keeps its signature; SQL Server is refused.
  - **Engine:** reads and writes go through the shared SQL core, with Prisma's raw queries and interactive transactions. Prisma's P2010 and P2034 errors carry the database's code, so constraints and write conflicts are classified as with other drivers. A SQLite transaction takes the write lock with its first statement, as `BEGIN IMMEDIATE` would.
  - **Schema:** `hot-updater db generate` merges the engine's tables into `prisma/schema.prisma` as models with keys and named indexes, and no relations; the engine keeps references itself. Fields that start with an underscore are mapped, such as `hu_v` to `_v`. On MySQL, ASCII keys are `VarBinary`, which keeps them within InnoDB's key limit.
  - **Migrations:** after `prisma db push` or `prisma migrate`, `hot-updater db migrate` now runs for Prisma. It sets the collations Prisma cannot declare (`COLLATE "C"` on PostgreSQL and binary UTF-8 on MySQL), then writes the settings rows.
  - **Schema fence:** the adapter fences its schema, so handlers answer 503 until `db migrate` has run.
  - **JSON parameters:** PostgreSQL JSON parameters are cast to `jsonb`, since Prisma binds strings as text.
  - **Booleans:** a stored `0n` or `1n` reads as a boolean, as Prisma returns SQLite `BIGINT` values.

- 152db48: Add the read-budget suite. `@hot-updater/server/db` exports `createMeasuredDatabase(adapter, plugins, options?)`: core and the plugins' APIs assembled as `createHotUpdater` assembles them, on an engine in verify mode over a storage adapter without the schema fence, with `measureReads`.

  `@hot-updater/test-utils` adds `setupReadBudgetTestSuite`, which seeds core and Insights on a backend with native pages capped at two rows and checks every API in the read-budget list at the adapter and at the engine, and `postgresRowsExamined` and `mysqlRowsExamined`, which explain each read a SQL core executor runs to count the rows the database examined.

- 228b6c7: Remove the legacy database contract. Every database runs on the storage engine, and core, its plugins, and the admin API are the only way to its data. Release candidate databases are recreated, not converted.
  - **Databases:** a provider returns an `EngineDatabase`, `{ name, adapter, dispose? }`, with `provider`, `createMigrator`, and `generateSchema` for `hot-updater db` where it has them. `createEngineDatabase({ name, adapter })` from `@hot-updater/server/database` puts the adapter behind the schema fence with the built-in settings; `builtInSchema`, `builtInSettings`, and `migrateBuiltInSchema` are the built-in tables, their settings rows, and their migration. `DatabasePlugin`, `createDatabasePlugin`, `createDatabaseClient`, the model and commit types, `commitReleaseCatalogMutation(s)`, and `BundleRepository` are gone.
  - **`createHotUpdater`:** takes `{ database, storage?, plugins?, clientAccess? }`; `plugins` defaults to none. `clientAccess` is `"public"`, or absent when a plugin provides clientAuth. A `clientAccess` object is a type error whose message names `apiKeys()`, and at startup a `HotUpdaterConfigError` that names it too. The instance is `{ handlers, core, api, adapterName }`: bundle, channel, release, Insights, and API key methods on it are gone; use `core` and the plugins' `api`. `registerApiKey`, `createApiKey`, `provisionApiKey`, and `createHandlers` are no longer exported; the `apiKeys()` plugin's API does the same work.
  - **Handlers:** client routes read catalogs and artifacts through core. The admin API speaks protocol 2 only: `v=2` is accepted and changes nothing, and `POST /database/commit`, `POST /bundles`, and `DELETE /bundles/:id` are gone (deploy with `POST /releases`, delete with `POST /bundles/delete`). `PATCH /bundles/:id` answers 204. The Insights routes come from `insights()`; without it they answer 204 with `x-hot-updater-insights: disabled`.
  - **Schema:** generated SQL, Drizzle, and Prisma schemas have no database foreign keys; the engine keeps references. CockroachDB and SQL Server are no longer supported, and `relationMode` is gone. The checked-in Postgres and Supabase SQL is regenerated.
  - **Providers:** `postgres`, `d1Database`, `supabaseDatabase`, `firebaseDatabase`, and `dynamoDB` return engine databases. `dynamoDB` invalidates the cached update-check routes after a write that changes a Release Catalog.
  - **`standaloneRepository`:** is `{ name, core, fetchAdmin }` over admin API protocol 2; its protocol 1 reads and custom bundle `routes` are gone.
  - **`@hot-updater/test-utils`:** `setupDatabaseTestSuite` runs core, bundles, the Release Catalog contract, and Insights through admin API protocol 2 over HTTP, and with `createInsightsModel` the Insights report contract. It replaces `setupDatabasePluginTestSuite` and `setupDatabaseClientTestSuite`. `setupBundleMethodsTestSuite` and `setupReleaseCatalogTestSuite` take `{ getClient }` on protocol 2.
  - **CLI and console:** they read and write through core only. `hot-updater api-key` manages keys through the config's `apiKeys()` plugin, and the console runs the config's `plugins`: without them, Insights and API keys are off.

- eef9466: Add the schema DSL that core and plugins declare their tables with, exported from `@hot-updater/server/plugins` and `@hot-updater/server/database`. `defineTable` declares fields (with `required`, `unique`, `maxLength`, and `references` that `restrict`, `cascade`, or do nothing on delete), derived fields computed on write (single or up to 16 values), and indexes by `eq` and `sort` fields, optionally unique or rooted at a parent table. `defineAggregate` declares identity fields with counters, gauges, or distinct sketches and a fixed shard count. Index declarations that name an undeclared field fail to type-check with a message naming the field.

  `resolveSchema` turns module schemas into physical tables with engine columns (`_v`, per-relation `_refs_<table>_<column>` counters, `_shard`), unique-field indexes, reference metadata, and roots, namespacing third-party modules. `validateSchema` rejects every invalid declaration at once, including nullable or json key fields, a misordered aggregate key, sketches mixed with counters, unknown roots or reference targets, cascades without an index, and multi-valued sort fields.

- 065c457: Add the schema fence for the new storage engine. Migrations write settings rows last, after every table exists: `schema.engine` (`"1"`) and one row per module, such as `schema.core`, `schema.insights`, and `schema.apiKeys`.
  - **Fence:** every provider's database checks those rows with one batch read before its process's first read. A missing or different row throws `HotUpdaterSchemaMigrationRequiredError`, and handlers answer 503. The error now names the setting, the expected value, and the value it found. A missing settings table counts as a missing row; any other read failure, such as a refused connection, is thrown as is.
  - **Old databases:** migrations refuse a database that has `schema.core` but no `schema.engine`, because it predates the engine and must be recreated.
  - **Helpers:** `migrateSchema`, `writeSchemaSettings`, `checkSchemaFence`, `withSchemaFence`, and `isMissingSchemaError` are exported from `@hot-updater/server/database`, and `HotUpdaterSchemaMigrationRequiredError` from `@hot-updater/server/db`.

- 3f30a23: Serve Insights and API keys through plugins.
  - **Insights routes:** `POST /events` and the admin Insights reads come from the `insights()` plugin. Without it, each answers 204 with `x-hot-updater-insights: disabled`.
  - **API keys:** the `apiKeys()` plugin protects client routes with the same header the `clientAccess: { type: "api-key" }` option used, so a server that moves to plugins never falls back to public.
  - **Core reads:** `hotUpdater.core` reads bundles, Releases, Catalogs, and channels. Plugins get the same reads as `ctx.core`, on the same engine. A plugin cannot take the id `core`.
  - **Plugin APIs:** `hotUpdater.api.insights` and `hotUpdater.api.apiKeys` replace `hotUpdater.insights` and `hotUpdater.apiKeys`.
  - **Providers:** `@hot-updater/aws`, `cloudflare`, `firebase`, and `supabase` export `plugins`, their managed server's plugin list (`insights()` and `apiKeys()`). The Lambda, Worker, Cloud Function, and Edge Function templates use it, with the same `x-api-key` header.
  - **CLI:** `generate-standalone-sql` and the missing-export help text use the new options.

- 065c457: Generate the shared SQL schema from the resolved schema. `generateEngineSql(dialect, schema, settings)`, from `@hot-updater/server/db`, emits two things in order:
  - **Tables and indexes:** the engine's version and reference-counter columns default to 0. There are no database foreign keys; the engine keeps references with those counters.
  - **Settings rows:** written last, so the fence passes only once everything exists.

  Providers generate their migrations from it. ORM providers that apply the tables with their own tooling get two more pieces:
  - **Table shapes:** `sqlTableShapes` describes each table as the DDL creates it, so their schema generators match the DDL.
  - **Settings-only migrations:** a migrator writes only the settings rows. It asks for the tables first when they are missing. Table DDL moves out of the SQL adapter's runtime into its own module, and migrations refuse a pre-engine database before changing any table.

- 754a73e: Add the shared SQL core, from `@hot-updater/server/database`. `createSqlAdapter({ executor })` compiles adapter reads and writes to SQL for PostgreSQL, MySQL, and SQLite and runs them through a `SqlExecutor` (one per driver or ORM), with one transaction per write.

  Guards are `UPDATE … WHERE _v = ?`, checks are locking reads (`FOR UPDATE`, or SQLite's `BEGIN IMMEDIATE`), counters are upserts, and index reads compare order tuples with row values (expanded ORs on MySQL). Unique violations name the failed op. Serialization failures, deadlocks, lock timeouts, and `SQLITE_BUSY` ask the engine to retry.

  `createTableStatements` emits DDL with binary collation (`COLLATE "C"`, `utf8mb4_0900_bin`, SQLite's `BINARY`), `bigint` whole numbers, and an index table `<table>__<index>` for each index over a multi-valued field.

  The adapter conformance suite in `@hot-updater/test-utils` now also orders a key with a trailing space after the same key without it.

- df31037: Add the storage adapter contract that every Hot Updater database runs on. An adapter implements batched `get`, index-range `query`, and atomic `write` of guarded ops with its backend's native features, and knows nothing about Hot Updater's domain. `@hot-updater/plugin-core/internal` ships the contract types, value conversion for backend types (int8 text, BigInt, Decimal, SQLite 0/1, JSON text), a `verifyAdapter` wrapper that checks every read and write at the adapter boundary and counts reads, and the reference memory adapter. `@hot-updater/server/database` re-exports them for adapter authors.

  `@hot-updater/test-utils` adds `setupDatabaseAdapterConformanceSuite`: value round-trips, point and range reads, UTF-8 byte ordering, cursor paging without gaps or repeats, multi-valued and unique indexes, full pages under capped native pages, atomic batches with a failure injected at every op, one winner among 32 concurrent writers, no lost increments, write-skew rejection, and over-limit writes rejected before sending.

### Patch Changes

- 23a972d: The admin `GET /version` also lists the plugins the server runs, as `plugins`: their ids, sorted, such as `["apiKeys", "insights"]`. A console reads it to show only the features those plugins serve. The client `/version` is unchanged, so apps never learn which plugins a server runs, and a server without `insights()` still answers the Insights routes with 204 and `x-hot-updater-insights: disabled`.
- d482b13: Auto-patch bases match what `deploy` chose before the storage engine. `core.findBaseBundleIds` reads the new bundle's Release Catalog scope in one point read and keeps every enabled bundle release whose target app version range intersects the new target (the same fingerprint, in a fingerprint scope), newest release first, each bundle once and older than the new bundle, up to `patch.maxBaseBundles`. Targets such as `1.x`, `*`, or `>=1.2.0 <2` get bases again, a `*` or `1.x` release serves every version it covers, a release on another patch version of the same minor line no longer takes a slot, and a promoted or republished bundle counts from its newest release.

  `targetBaseCandidateKey` takes the channel name instead of its id, and its key names the catalog scope and the normalized range. The `base_candidates` aggregate and its gauge writes are gone, so each release change writes up to 16 fewer rows; the checked-in D1, Postgres, and Supabase schemas drop the table.

- d482b13: Bundle child counts come from each base bundle's reference counter alone. `HotUpdaterCoreApi` gains `countBundleChildren(ids)`, which reads the bundle rows in one batch and no patches, and admin API protocol 2 gains `GET /bundles/child-counts?ids=...` (1 to 100 IDs) for a standalone server. The console's patch counts use it instead of reading each bundle with its own patches.
- d482b13: Core purges a CDN's copies of the update-check routes itself. After a committed transaction that writes a Release Catalog, it calls the database's `onCachedRoutesChange`, which `EngineDatabase` now carries. The storage engine's database wrapper no longer inspects table names, and `createEngineDatabase({ onCachedRoutesChange })` only hands the purge to core, so the CLI, the console, and the server purge after the same writes. A preview, a rerun attempt, or a write that changes no catalog purges nothing.

  The built-in database (`createEngineDatabase`, `builtInSchema`, `builtInSettings`, `migrateBuiltInSchema`) moves from the storage engine's directory to the `db` tooling next to it, since it binds core's and the built-in plugins' schemas; `@hot-updater/server/database` exports the same names.

- 94b56f3: Run DynamoDB on the new storage engine. `dynamoDB(config)` keeps its signature, and still invalidates the update-check routes' CloudFront copies after a write that changes what they answer.
  - **One table, no secondary index:** the plugin is the key-value helper over one table keyed by string `pk` and `sk`. Each row is an item. Each index a row belongs to adds an item holding a copy of it, written in the same transaction. Reads are strongly consistent, and a write is one `TransactWriteItems` with a client request token. Commits over 100 items, 4 MB, or 400 KB in one item are refused before anything is written.
  - **Schema settings:** the plugin checks the schema settings before its first read and answers 503 until they exist. `migrateDynamoDB(config)` writes them, and creates the table when it is missing. `hot-updater init` runs it after creating the table, the agent scaffold ships the same items as `dynamodb/schema-settings.json`, and the DynamoDB example runs it before registering its API key.
  - **Infrastructure:** `hot-updater init` creates the table without `hot-updater-update-index` and refuses a table that still has it, which a 1.0 release candidate created. The IAM policy allows the key-value store's reads and writes on each table's partitions, `<table>` and `<table>#*`.
  - **Insights shards:** gauge aggregates (`insights_distribution`, `insights_latest_by_bundle`) now spread over 32 shards, on every backend. DynamoDB's contention gate, on DynamoDB Local with 16 writers at 100 moves per second, retried 2–24% of rollout moves at 16 and 1–5% at 32; these are test figures, not production limits. Sketches stay at 16, since every read merges their 2 KB registers, and counters stay at 8. Rows already written on shards 0–15 keep counting.
  - **Removed:** the DynamoDB implementation (about 4,200 lines) and `DYNAMODB_UPDATE_INDEX_NAME`.

- d482b13: DynamoDB no longer reads the item at a range's exclusive upper bound. The key-value helper now gives each range an inclusive form of its upper bound that admits exactly the keys below it, and the DynamoDB store uses it for `BETWEEN`, so a two-sided range reads only rows it returns.
- aee193e: Rerun a transaction whose gauge would go below zero instead of failing it. Another writer can move a gauge after a transaction reads the row that decides its deltas. That transaction's guard on the row fails anyway, so the engine now reads both again. The error is thrown only when a gauge stays negative through every attempt.
- d7df92c: Run Firestore on the new storage engine. `firebaseDatabase(config)` keeps its signature and gains an optional `collection`.
  - **One collection:** every item is a `{ pk, sk, row }` document in `hot_updater_v1`, with a hashed document id. Each index a row belongs to adds a document holding a copy of it, written in the same transaction. Reads use two composite indexes, `pk` with `sk` ascending and descending, and `row` is exempt from single-field indexing. `firestore.indexes.json` is generated from the schema and holds just those.
  - **Transactions:** a write is one `runTransaction` that reads only the documents its ops guard. Counters increment without a read, so they hold no read lock: `update` needs the document, so a write whose counter row is missing reruns, reads it, and creates it from `init`. Maps and arrays are stored as JSON text, since Firestore has no nested arrays and does not keep map key order.
  - **Schema settings:** the plugin checks the schema settings before its first read and answers 503 until they exist. `migrateFirebaseDatabase(config)` writes them. `hot-updater init` runs it after deploying the indexes, and the agent scaffold's key script runs it through `api-key.config.ts`'s new `migrate` export. Init refuses a project whose `hot_updater_v1_*` collections hold data from a 1.0 release candidate.
  - **Init:** merging the project's index overrides with ours now replaces an override for the same field instead of merging the lists by position.
  - **Key lengths:** the key-value helper refuses a write whose partition or sort key is longer than the store indexes whole (DynamoDB 2,048 and 1,024 bytes, Firestore 1,500), as `too_large`, instead of failing in the store or truncating the index.
  - **Removed:** the Firestore implementation (about 2,100 lines), the adapter version marker, and the channel-id registry documents.

- d482b13: `POST /events` follows analytics ingestion practice.
  - **Unknown fields:** a report's fields the server does not know are ignored instead of refused with `400`, so a newer SDK's report still records on an older server. Known fields are checked as before, and a body over 16 KB still answers `413`.
  - **Idempotency key:** a report may carry `eventId`, a lowercase UUIDv7 the client creates once and repeats on every retry. The server stores the report under it, so a retry counts once, and a report under an ID already stored changes nothing, as analytics ingestion drops duplicates; any other `eventId` answers `400`, and a report without one gets a server-created ID as before.
  - **Back-pressure:** when a transaction runs out of retries (`DatabaseConflictError`) or the database throttles a read, the Insights routes answer `503` with `Retry-After: 5` instead of `500`. Other failures still answer `500`.

- d482b13: Insights event lists cover one time range, as other analytics products list raw events. The global and bundle lists take `[sinceMs, beforeReceivedAtMs)` of at most 90 × 24 hours; without `sinceMs` they list the 90 days before the cutoff, and a longer range answers 400. Pages run newest first and stop at the range start: only a full page returns a cursor, which carries the range and the page's last row. Each event also counts itself in a per-day row of `insights_outcomes` (platform `*`), so a list skips days without matching events: after an empty day, one outcome read (that row for the global list, the filter's own hourly rows for a bundle list) names the next day that holds one, and a gap of any length costs two reads. The Insights plugin's `listEvents` rejects a global or bundle range longer than 90 × 24 hours. The read-budget suite measures a dense day, a gap, and an empty range.
- d482b13: `countLatestEvents` counts an installation once when its latest event matches a `from` and a `to` bundle predicate of the same type, over whole hours as it already did over a partial hour. The Insights plugin sums one gauge per predicate, so a download from A to B counted by "from A" and "to B" was counted twice. Each installation's latest event now also keeps a gauge of its (from, to) pair, and the count subtracts the pairs its predicates share: one more gauge per latest event, read and written in the same batch as the others, and a count reads the pairs only when both fields are filtered. The published Insights model suite checks the case.
- d482b13: Say when a server drops Insights events.
  - **First dropped event:** a server without `insights()` still answers `POST /events` with 204 and `x-hot-updater-insights: disabled`, so apps need no change. It now logs one warning, on the first event it drops, naming `insights()` for the server and `insights: false` for apps that should stop reporting.
  - **Upgrade error:** the `HotUpdaterConfigError` for a release candidate's `clientAccess` object also names `insights()`, which the release candidates ran by default.

- d482b13: The Insights HTTP reads no longer read more than they return. Event and installation pages read `limit` rows and return a cursor only for a full page, so the last call may return an empty page. The overview counts whole hours that end with the current one, so it reads only the maintained hour and day rows and never raw events.
- d482b13: An Insights event writes one fewer index entry on every backend. `bundle_events.bundle_ref` now holds only the ref a bundle filter reads: `from:<bundle>` for `RECOVERED`, and `to:<bundle>` for the other types, so a movement event writes one `byBundle` entry instead of two. Events recorded before keep both refs, and no filter reads the extra one.
- d482b13: A standalone server's bundle count reads only the counter row. Admin API protocol 2 gains `GET /bundles/count` (`platform` optional), and `standaloneRepository` counts through it instead of listing one bundle, with its patches, to read `total`.
- a6c00ec: Run Supabase on the new storage engine. `supabaseDatabase({ supabaseUrl, supabaseServiceRoleKey })` keeps its signature.
  - **One RPC:** every read and write goes through `hot_updater_v1_apply(p_statements jsonb)`. It runs the SQL core's statements in the caller's transaction, so a write, sent as one batch, commits atomically. The engine's batch writes lock the rows their guards read on PostgreSQL, so no writer moves them before the batch commits.
  - **Security:** the function runs `SECURITY INVOKER` with a fixed `search_path`. `EXECUTE` is revoked from `PUBLIC`, `anon`, and `authenticated`, and granted to `service_role` only. It allows only the SQL core's statement shapes on Hot Updater's tables: one `SELECT`, `INSERT`, `UPDATE`, or `DELETE` each, with no literal, comment, semicolon, function call, or other word. Values never enter the SQL: each is read from one jsonb parameter, typed, as `($1->>k)::bigint`.
  - **Schema:** the single `20260818000000_hot-updater_1.0.0.sql` migration is now the generated shared SQL schema under the `hot_updater_v1_` prefix. It adds the write guard, row-level security on every table, the RPC, and the settings rows, last. The old commit, channel-deletion, and event RPCs and their follow-up migration are removed.
  - **Schema fence:** the adapter fences its schema. A project without the migration answers 503, including when PostgREST cannot find the RPC. `hot-updater init` reports an RC database from before the engine as incompatible.

- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [fe03f59]
- Updated dependencies [d482b13]
- Updated dependencies [2431c0a]
- Updated dependencies [ad00722]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [f6ffb68]
- Updated dependencies [c68e9f3]
- Updated dependencies [065c457]
- Updated dependencies [8a03eb2]
- Updated dependencies [aee193e]
- Updated dependencies [228b6c7]
- Updated dependencies [065c457]
- Updated dependencies [df31037]
  - @hot-updater/plugin-core@1.0.0-rc.16

## 1.0.0-rc.15

### Minor Changes

- f5fffea: Add atomic Release Insights aggregates, direct release-health and app-usage
  queries, and the redesigned Insights console without reconstructing metrics from
  raw event history.

### Patch Changes

- 79c3eea: Use the versioned manifest artifact protocol for every OTA install. Deploys
  publish a manifest, content-addressed files and one tar.br bulk transport. The
  native installer reuses byte-identical built-in assets and compares tar.br with
  the remaining transfer cost. Complete downloads without patches may additionally
  allow the signed TAR framing overhead to avoid request fanout. Failed archives
  fall back once to verified original files; failed patches recover per file.

  Remove `compressStrategy`, ZIP/gzip OTA extraction, format detection and archive
  strategy branches. Archive identity and bounds belong to the signed manifest;
  Bundle and provider rows stay manifest-based. The unreleased 1.0.0 schema and
  initial migrations now require manifest metadata directly.

  Validate complete descriptor sets before reuse, recheck cached target files,
  and retain hash-verified staging files across retries. Download remaining files
  with a fixed concurrency limit and report only network files in download progress.

  Allow concurrent Supabase deploys to upload the same shared content-addressed
  asset without failing on an already-existing object.

  Authenticate the versioned artifact endpoint. Preserve installed bundles across
  promotion failures and interrupted renames, and require durable metadata before
  activating an OTA. Remove manifestless launch and BUNDLE_ID compatibility paths,
  unused native progress fields, observers, and unused iOS task-state persistence.

- 39f60f9: Serialize Kysely database commits and retry native serialization conflicts so concurrent Release revision and Catalog generation expectations cannot both succeed with the same version.

  Replace Firebase row fields atomically instead of recursively merging JSON metadata, while preserving unrelated document extension fields.

  Apply Supabase migration `20260922000000_idempotent_channel_commit.sql` to existing generation 1 projects. It makes generic deletion of a missing Channel an atomic no-op, preserving table layouts, schema version, existing data, and RPC permissions.

- Updated dependencies [f5fffea]
- Updated dependencies [79c3eea]
  - @hot-updater/plugin-core@1.0.0-rc.15
  - @hot-updater/core@1.0.0-rc.15

## 1.0.0-rc.14

### Minor Changes

- 479c1e5: Report completed bundle downloads separately from applied updates. Persist the running bundle and pending selection, show Downloaded as waiting to apply, and keep Active, Downloaded, and Recovered totals visible above the activity chart tabs. Defer automatic No change reports until the update check finishes. Keep the unreleased 1.0.0 schema in its existing single initialization migration.
- b23db5e: Replace shared Insights installation storage with canonical events and provider-private indexes for current installation queries. SQL and MongoDB keep nine access fields and fetch full event payloads only for selected results; DynamoDB counts compact scope entries. Custom providers implement `recordEvent({ event })`, `findLatestEvents`, and explicit `countLatestEvents` predicates without lifecycle helpers. Move ancillary event fields into typed `metadata`, reusing Bundle JSON conventions, while preserving SDK requests and Console responses.

  This changes the unreleased 1.0.0 initialization and custom database contract from the previous installation-row design. The read-cost fix preserves the canonical-event contract and keeps current-state queries independent of retained event history. Append and index updates are atomic; measured read/write costs are documented.

### Patch Changes

- Align all Hot Updater packages on 1.0.0-rc.14 for a coordinated release candidate. Future releases continue to use independent package versions.
- Updated dependencies [479c1e5]
- Updated dependencies
- Updated dependencies [b23db5e]
  - @hot-updater/plugin-core@1.0.0-rc.14
  - @hot-updater/bsdiff@1.0.0-rc.14
  - @hot-updater/core@1.0.0-rc.14

## 1.0.0-rc.3

### Patch Changes

- 663d8e9: Finalize the unreleased v1 Insights contract with three event types: UPDATE_APPLIED, UNCHANGED, and RECOVERED. Same-file release selection reports UNCHANGED with null source bundle and update strategy while retaining release IDs. Remove RELEASE_ADOPTED from SDK payloads, server ingestion, database validators, and initial v1 schemas. No compatibility alias is accepted.

  Replace adopted outcomes and counters with unchanged in the Insights query API. Refresh all v1 SDK and infrastructure packages together; existing prerelease development databases require their obsolete event rows and constraints to be updated before using this contract.

- Updated dependencies [663d8e9]
  - @hot-updater/plugin-core@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- e6d9ae7: Add Overview / Events navigation in Insights to browse event history without
  an installation search or bundle filter. Include all event types in newest-first
  order with cursor pagination, refresh, and links to installation history that
  preserve the source page and scroll position. Use readable local timestamps,
  copyable short identifiers, semantic event labels, and responsive mobile cards.
- 51300d4: Define the required Insights persistence contract as `record`, `listEvents`,
  object-based `findInstallations`, `countInstallations`, and `countEvents`. Core
  owns report preparation, filters, windows, cursors, and summaries; providers
  implement atomic report/latest-state storage, fixed indexed queries, and scalar
  counts. Duplicate event IDs are first-write-wins and never update installation
  state again.

  Add scoped recent-reporting counts and selected-bundle applied, recovered-from,
  and adopted report counts with matching event drill-down in Console. Recovery
  from B to A belongs to B's recovery count while latest state names A. Counts
  remain independent live measurements and do not claim an exact share or success
  rate.

  Include all Insights indexes and native writers in the initial `1.0.0` schema.
  MongoDB Insights requires native transactions on a replica set or sharded
  cluster. Regenerate standalone ORM schemas and apply emitted Prisma collation
  SQL where required.

  Prisma SQL Server Insights explicitly rejects before database I/O because its
  string identity/order semantics do not meet this contract; other models remain
  available. MongoDB counts require version 5+ snapshot reads.

### Patch Changes

- a837c71: Upgrade verkit to 0.4.0 while preserving canonical app-version strings and
  Doctor's package-version compatibility checks with the new parsed SemVer
  return values. Upgrade the workspace build tool tsdown to 0.22.14.
- Updated dependencies [51300d4]
- Updated dependencies [590ca70]
- Updated dependencies [a837c71]
  - @hot-updater/plugin-core@1.0.0-rc.2

## 1.0.0-rc.1

### Minor Changes

- 6d0cdc7: Rename the built-in Analytics domain to Insights across the database model,
  server provider and HTTP query route, React Native option and transport,
  Console route and UI, and provider contracts. This is a breaking pre-release
  rename with no compatibility aliases; use `database.models.insights`,
  `createInsightsProvider`, `/bundles/:id/events/insights`, and `insights`.

  Enable React Native Insights reporting by default for both `HotUpdater.init`
  and `HotUpdater.wrap`. Set `insights: false` to opt out.

### Patch Changes

- Updated dependencies [6d0cdc7]
- Updated dependencies [8145d48]
  - @hot-updater/plugin-core@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- adb0e40: Release HotUpdater 1.0 with the Release Catalog architecture.

### Minor Changes

- 3b367e7: Add built-in API key authentication backed by the official
  `database.models.apiKeys` domain. Every `createHotUpdater` call must set
  `clientAccess` explicitly. `{ type: "api-key" }` protects OTA reads and
  Analytics ingestion with `x-api-key` by default; it does not grant Analytics
  query, Bundle management, or API key management access.

  Add `hot-updater api-key create`, `list`, and `revoke` for self-hosted
  deployments. Creation returns the plaintext API key exactly once, while the
  database stores only its SHA-256 hash and non-secret metadata. Managed AWS,
  Cloudflare, Firebase, and Supabase init use the same API key domain and persist
  the plaintext only in the local `HOT_UPDATER_API_KEY` environment entry.
  Console API key management uses the same domain directly.
  `createHotUpdater(...).apiKeys` exposes the common local create, list, and
  revoke management API without adding an HTTP management route.
  Self-hosted setup now recommends the `api-key` client policy: migrate the direct
  database, create a key from the same config, then pass the one-time plaintext to
  React Native through `x-api-key`. The `public` policy remains an explicit
  unauthenticated alternative.

  Rename the pre-release public API and storage terminology from Client Access
  Key to API Key, including `database.models.apiKeys`, `ApiKeyModel`,
  `ApiKeyRow`, `createApiKey`, and `registerApiKey`. Fresh v1 provider schemas use
  the canonical API key naming and do not migrate or reuse v0 databases.

  Remove the separate Better Auth package, generic authentication provider,
  managed route policy, universal component schema, and provisioning preset.

- 467e5f6: Show when a Release cannot currently be selected first by any catalog segment
  or cohort, and surface batched 30-day Bundle movement in the Release list.
- b424d47: Replace the legacy database plugin API with the fixed official-domain contract:

  ```ts
  createDatabasePlugin({
    name,
    models: {
      bundles,
      bundlePatches,
      releases,
      releaseCatalogs,
      channels,
      analytics,
      apiKeys,
    },
    commit,
    dispose,
  });
  ```

  Provider callback transactions, generic CRUD, factories, runtime contexts,
  capability registries, `commitBatch`, and the former top-level model and query
  members are no longer public. `commit({ changes })` is now a declarative,
  ordered, atomic write boundary across every official model. Expected missing-row
  and live-reference conflicts identify the original change index; failed commits
  roll back all earlier changes. Providers without a suitable atomic primitive
  reject a multi-change commit before its first write.

  Add Channels as a normalized, persistent model with opaque `id` and exact,
  case-sensitive `name`. Channel IDs and names are non-empty and limited to 255
  Unicode code points. Releases reference `channel_id`; immutable Bundle rows do
  not carry Channel or delivery-policy fields. Channel listing reads the Channel
  model directly instead of scanning Bundles. Channels remain after their last
  Release is removed and can be deleted explicitly only when no Release references
  them.

  Schema `1.0.0` creates Channel, Bundle, Bundle patch, Release, Release Catalog,
  Analytics, and API key storage on an empty database. It rejects v0
  schema markers and does not backfill Bundle policy. Kysely, Drizzle, Prisma,
  MongoDB, Cloudflare D1, PostgreSQL, Supabase, Firebase, DynamoDB, and Mock
  implement the same logical contract.

  Add mount-relative Channel admin routes: `GET /channels`, `POST /channels`, and
  empty-only `DELETE /channels/:id`. With the recommended mount these are exposed
  under `/hot-updater/admin/channels`. Remove the legacy
  `/api/bundles/channels` route. Standalone remains a narrower remote
  `BundleRepository`, while self-hosted `createHotUpdater` owns the full database
  contract. The Console can create Channels and request safe deletion; a concurrent
  Release reference is reported as `not_empty` without losing data.

  Official providers implement the fixed access patterns used by the shared
  client: exact domain filters, id ordering, bounded pagination, row counts,
  patch lookup by owner IDs, exact Catalog reads, strongly consistent Release
  scope reads, and atomic ordered changes across official models. Provider-owned
  update selection and arbitrary distinct, projection, connector, and
  string-comparison query DSL operations are no longer part of the public
  database plugin contract. Cloudflare D1 rejects malformed count results instead
  of returning zero.

  The shared database client resolves the canonical Channel row before Release
  writes and compiles affected Catalogs in the same atomic commit. The v0
  `queries.getUpdateInfo` optimization and combined Bundle-policy writes are
  removed. `@hot-updater/test-utils` publishes conformance coverage for all-model
  commits, rollback, Channel persistence, canonical concurrent inserts, safe
  deletion, and the absence of bundle-scan Channel reads.

  Runtime-specific composition entrypoints keep the same provider names behind
  explicit package subpaths. `@hot-updater/cloudflare/worker` accepts a native D1
  binding through `d1Database(database)`, while `@hot-updater/supabase/edge`
  exports the Edge-compatible `supabaseDatabase` and `supabaseStorage`. Root
  entrypoints remain the configuration-time providers.

  Self-hosted runtimes always expose Analytics ingestion and query capabilities
  backed by `database.models.analytics`. Every `createHotUpdater` call explicitly
  sets the required `clientAccess` policy, which can protect update checks and
  Analytics ingestion through
  `database.models.apiKeys`. Client update routes are always available
  on `handlers.client`, while admin routes are exposed only by explicitly
  mounting `handlers.admin`. The CLI-only
  `standaloneRepository` stays a bundle repository; the physical database passed
  to the self-hosted `createHotUpdater` instance owns the full official contract.

- 5a2e1cd: Separate immutable Bundle artifacts from mutable Release policy and compile
  policy changes ahead of time into deterministic Release catalogs.
  Database plugins now expose Release and catalog models plus atomic Release
  revision/catalog generation expectations, and no longer expose provider update
  decision queries.

  Add canonical v2 Release-catalog and Bundle-artifact routes, short-lived
  authenticated shared caching, a v1-only device protocol boundary, Release
  management commands, catalog preflight/rebuild tooling, and a familiar Bundle
  management view backed by Releases. The Console keeps Bundle content, delivery settings,
  promote, and download actions in one workflow while Release identity stays
  secondary. Deploy and promote create Releases; rollback disables the current
  Release so clients select the previous compatible enabled Release or the
  built-in app. Rollout, targeting, enablement, and messages mutate Releases
  while patch, manifest, signing, and storage behavior remain Bundle-keyed.
  Release IDs are canonical UUIDv7 values. Console shadcn primitives now use Base
  UI instead of Radix while preserving the existing management flow and visual
  density.

  React Native clients select desired Releases locally, persist authority/scope
  generation high-water and full Release/Bundle receipts, support same-Bundle
  adoption and authenticated BUILTIN fallback, and use generation/context CAS so
  stale artifact work cannot commit. New catalogs retain an 11-artifact update
  frontier plus the complete compatible enabled rollback spine, so rollback keeps
  v0 predecessor semantics even for old active clients. The 256 KiB catalog cap
  remains atomic: an oversized history rejects the Release mutation instead of
  silently truncating rollback candidates. Analytics events now carry directional
  Release identity alongside Bundle identity.

  Migrate SQL, DynamoDB, D1, Firestore, Supabase, MongoDB, Drizzle, Kysely,
  Prisma, Standalone, mock, and in-memory implementations to schema `1.0.0`.
  Managed AWS and Cloudflare deployments place Release catalogs behind their
  supported pre-origin cache. Firebase and Supabase use their direct Function
  URLs as supported origin-only modes and report Function invocations separately
  from database catalog reads.

- e2455c5: Remove user-managed Catalog authority from configuration, generated provider
  environments, deployment output, and public React Native update state. Catalogs
  receive an opaque identity on their first atomic commit and preserve it across
  updates, rebuilds, and tombstones. CLI and server share the persisted identity
  without configuration. Native stale-generation and unexpected-Catalog guards
  remain in place.

  This changes the unreleased v1 database schema and internal JS/native protocol
  together. Catalog rows are part of persistent history and must be included in
  backups; a missing row with retained Releases cannot be regenerated safely.

- ebe1f64: Add Analytics as a built-in `createHotUpdater` domain backed directly by the
  official `database.models.analytics` port. Event ingestion, bounded aggregation,
  installation search, HTTP routes, and Console views now live with the server;
  there is no Analytics plugin, provider override, universal component schema, or
  separate `@hot-updater/analytics` package.

  Runtime Analytics ingestion and query routes are always available. The former
  server-side `analytics` and `routes` options are removed.

  Database providers own the physical `bundle_events` table through the shared
  database contract and schema version.
  Event ingestion lives on `handlers.client`; queries live on
  `handlers.admin` and rely on the framework middleware protecting that mount.

  React Native clients can enable automatic OTA transition and Release adoption
  reporting by setting `analytics: true` in either `HotUpdater.init` or
  `HotUpdater.wrap`. Omitting the option or setting it to `false` sends no events.
  App-ready transitions retain stable installation and optional user identity
  across launches, and analytics delivery failures remain warning-only so they
  never block application startup.

- c8e24cd: Make Hot Updater v1 infrastructure a clean generation boundary. Managed init
  now rejects selected v0 compute resources before mutation. Supabase tables and
  RPCs plus Firebase collections and Functions use fixed v1 namespaces, allowing
  v0 and v1 to coexist in one project while doctor identifies missing generation
  markers and gives the parallel-cutover remediation.

  AWS fresh installs use v1 Lambda and DynamoDB names plus a Lambda-scoped v1
  signing-key path. S3 buckets can be shared across generations: init no longer
  treats a matching bucket origin as CloudFront ownership, creates a new
  distribution by default, and only updates the exact saved distribution after
  its generation check passes.

  Remove the v0 app-version and fingerprint HTTP routes, the legacy SDK-version
  header contract, CDN forwarding and cache paths for those routes, and managed
  provider Release Catalog backfills. Existing v0 native binaries must remain on
  their unchanged v0 endpoint; new v1 native builds use the unversioned catalog
  and artifact routes on fresh v1 infrastructure.

  Normalize managed provider base URLs to their public deployment roots. AWS,
  Cloudflare, and Firebase now serve `/version`, `/release-catalogs/*`,
  `/artifacts/*`, and `/events` directly; Supabase retains only its
  provider-owned Edge Function prefix. Client routes do not carry a library or
  protocol version prefix because incompatible generations use a fresh base URL.

- 25af6ef: Replace runtime-profiled storage plugins with the flat, runtime-independent
  `createStoragePlugin({ name, protocol, put, get, getDownloadUrl, exists, delete
})` contract. Every operation uses an object input and object result. `put`
  accepts a complete object key and a one-shot Web stream, `get` returns a Web
  `Response`,
  `getDownloadUrl` returns the URL sent to update clients, and `delete` always
  targets exactly one object and resolves to the idempotent `{ deleted: true }`
  postcondition. Remove file paths, factory thunks, runtime contexts, prefix
  deletion, and lifecycle hooks from the core storage boundary.

  Standardize persisted locations as hierarchical
  `protocol://bucket/encoded/slash/key` URIs. `createStorageUri` encodes each key
  segment without flattening slash hierarchy, while `parseStorageUri` performs
  the matching validation and decoding. Empty and dot segments, query strings,
  and fragments are rejected.

  Pass server storage implementations directly through
  `createHotUpdater({ storage: [...] })`. URL policy belongs to each storage
  implementation: AWS S3 can use its CloudFront resolver or a server-signed URL,
  Firebase and Supabase generate provider URLs, and private Cloudflare R2 returns
  a signed handler-relative URL. Remove `storageDelivery`, public base-URL and
  top-level signing-key configuration, and the separate provider delivery
  helpers. Cloudflare Worker storage uses the same `r2Storage` export name from
  the `/worker` subpath and captures its native R2 binding at construction.

  Resolve persisted URIs by registered scheme ownership first, including `http`
  and `https`. Only an HTTP(S) URI without an owner uses direct fetch or redirect;
  other unowned schemes are unsupported. Runtime composition accepts at most one
  storage plugin for each scheme.

  Update every built-in storage provider, CLI and Console consumer, managed
  runtime, package entrypoint, and custom-hosting guide to the new contract.
  Remove the storage-only JWT URL helpers and obsolete runtime-specific storage
  creators. Route-group flags are removed; Analytics is always available and the
  required `clientAccess` policy controls client authentication.

- 3b367e7: Make `baseURL` the only React Native network source. Remove the `resolver` and
  client-side `authorityId` options, `HotUpdaterResolver`, its public
  parameter/result helper types, and `createDefaultResolver`. Custom GraphQL,
  RPC, and other backends must expose the v1 HTTP protocol through an adapter or
  proxy and pass that endpoint as `baseURL`.

  Report a one-time `console.error` when an app configures both `HotUpdater.init`
  and `HotUpdater.wrap`. Use `init + checkForUpdate` for custom or manual update
  flows, or use `wrap` for the automatic HOC flow; do not combine them.

  Remove authority from the public Release Catalog client paths. Catalog
  identity is managed automatically in persistence, while the
  client fetches `/release-catalogs/app-version/:platform/:channelKey/:appVersion`
  or `/release-catalogs/fingerprint/:platform/:channelKey/:fingerprintHash`.

- 7ec1a46: Persist required immutable archive and patch byte sizes across the initial v1
  Bundle contract and official database providers. This pre-release change has no
  general cross-provider backfill for earlier unreleased `1.0.0` schemas. DynamoDB
  readers default a missing archive byte size on existing Bundle rows to zero,
  while Cloudflare applies an incremental D1 migration that backfills missing
  Bundle and patch byte sizes with zero.

  Record optional exact served-object sizes and hashes in Bundle manifests,
  content-address new Brotli payloads by their compressed hash, and let the
  server select the archive when known normal diff bytes are equal to or larger
  than it. Unknown optional manifest metadata preserves the existing
  manifest-first path, with no native protocol change or request-time storage
  metadata probe.

- 3b367e7: Split the self-hosted HTTP runtime into mount-relative
  `handlers.client` and `handlers.admin` surfaces. Admin authentication now
  belongs entirely to framework middleware, mounting the admin handler is the
  explicit opt-in, and admin responses are marked private and non-cacheable.

  Move the canonical admin root from `/hot-updater/api` to
  `/hot-updater/admin`. `standaloneRepository.baseUrl` now points directly to
  that root and sends mount-relative Bundle, Release, Release Catalog, Channel,
  and database-commit requests. Managed runtimes mount only the client handler.

  Remove `features`, including `features.bundles`, `features.updateCheck`, and
  `features.clientAccessKeys`, plus Analytics `queryAccess`. The required
  top-level `clientAccess` policy now selects public or API-key authenticated
  client routes. The client handler always owns update routes and Analytics
  ingestion, while Analytics queries move to the admin surface. React Native
  clients independently opt into automatic transition reporting.
  `toNodeHandler` now accepts one handler function. React Native keeps the same
  client `baseURL` and resolves handler-relative storage paths against it,
  removing the server's `basePath` option. Client authentication uses `x-api-key`,
  not an admin bearer token.

  Resolve Expo fingerprint mode from the target app's dependencies so bare React
  Native fingerprints stay stable across monorepo and isolated installs.

- a9ffb2a: Remove leftover v0 aliases that are not field compatibility. `HotUpdater.wrap({ updateMode: "manual" })` throws, findMany accepts only `orderBy`, and Supabase plugins require `supabaseServiceRoleKey`. Managed init still detects leftover `supabaseAnonKey` so skipped v0 configs fail closed.
- a9ffb2a: Create schema 1.0.0 from empty databases only. `db migrate` and `db generate` no longer accept or upgrade v0 schema markers, and managed SQL templates are a single 1.0.0 CREATE.

### Patch Changes

- Updated dependencies [3b367e7]
- Updated dependencies [b424d47]
- Updated dependencies [9650748]
- Updated dependencies [88c163a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [5a2e1cd]
- Updated dependencies [adb0e40]
- Updated dependencies [e2455c5]
- Updated dependencies [25af6ef]
- Updated dependencies [c355c26]
- Updated dependencies [7ec1a46]
- Updated dependencies [a9ffb2a]
  - @hot-updater/plugin-core@1.0.0-rc.0
  - @hot-updater/core@1.0.0-rc.0
  - @hot-updater/bsdiff@1.0.0-rc.0

## 0.36.0

### Patch Changes

- 9759e8a: Reduce S3 management query work by skipping legacy UUIDv7 artifact traversal, deriving channels from canonical manifest keys, and batching multi-bundle deletion scans and commits. Store new bundle artifacts below `bundles/<bundle-id>` while preserving legacy reads, and add exact target app version filters to the CLI and Console. Add an exclusive-maintenance `hot-updater storage prune` command for orphaned bundle objects and unreferenced shared assets, with an explicit `--dry-run` candidate table, a recent-object protection window, and fail-closed reference validation safeguards.
- Updated dependencies [9759e8a]
  - @hot-updater/plugin-core@0.36.0
  - @hot-updater/bsdiff@0.36.0
  - @hot-updater/core@0.36.0
  - @hot-updater/js@0.36.0

## 0.35.12

### Patch Changes

- 6e8b32e: Replace the semver dependency with verkit.
- Updated dependencies [6e8b32e]
  - @hot-updater/js@0.35.12
  - @hot-updater/plugin-core@0.35.12
  - @hot-updater/bsdiff@0.35.12
  - @hot-updater/core@0.35.12

## 0.35.11

### Patch Changes

- Updated dependencies [1a3a621]
  - @hot-updater/plugin-core@0.35.11
  - @hot-updater/bsdiff@0.35.11
  - @hot-updater/core@0.35.11
  - @hot-updater/js@0.35.11

## 0.35.10

### Patch Changes

- Updated dependencies [ce8d254]
  - @hot-updater/plugin-core@0.35.10
  - @hot-updater/bsdiff@0.35.10
  - @hot-updater/core@0.35.10
  - @hot-updater/js@0.35.10

## 0.35.9

### Patch Changes

- @hot-updater/bsdiff@0.35.9
- @hot-updater/core@0.35.9
- @hot-updater/js@0.35.9
- @hot-updater/plugin-core@0.35.9

## 0.35.8

### Patch Changes

- @hot-updater/bsdiff@0.35.8
- @hot-updater/core@0.35.8
- @hot-updater/js@0.35.8
- @hot-updater/plugin-core@0.35.8

## 0.35.7

### Patch Changes

- @hot-updater/bsdiff@0.35.7
- @hot-updater/core@0.35.7
- @hot-updater/js@0.35.7
- @hot-updater/plugin-core@0.35.7

## 0.35.6

### Patch Changes

- @hot-updater/bsdiff@0.35.6
- @hot-updater/core@0.35.6
- @hot-updater/js@0.35.6
- @hot-updater/plugin-core@0.35.6

## 0.35.5

### Patch Changes

- @hot-updater/bsdiff@0.35.5
- @hot-updater/core@0.35.5
- @hot-updater/js@0.35.5
- @hot-updater/plugin-core@0.35.5

## 0.35.4

### Patch Changes

- @hot-updater/bsdiff@0.35.4
- @hot-updater/core@0.35.4
- @hot-updater/js@0.35.4
- @hot-updater/plugin-core@0.35.4

## 0.35.3

### Patch Changes

- @hot-updater/bsdiff@0.35.3
- @hot-updater/core@0.35.3
- @hot-updater/js@0.35.3
- @hot-updater/plugin-core@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/bsdiff@0.35.2
- @hot-updater/core@0.35.2
- @hot-updater/js@0.35.2
- @hot-updater/plugin-core@0.35.2

## 0.35.1

### Patch Changes

- @hot-updater/bsdiff@0.35.1
- @hot-updater/core@0.35.1
- @hot-updater/js@0.35.1
- @hot-updater/plugin-core@0.35.1

## 0.35.0

### Minor Changes

- 4e1b86d: Make the `@hot-updater/server` root export runtime-safe, remove the ambiguous `@hot-updater/server/runtime` subpath, keep `@hot-updater/server/node` focused on `toNodeHandler`, and move database generation, migration, and bundle diff APIs to `@hot-updater/server/db`.

### Patch Changes

- @hot-updater/bsdiff@0.35.0
- @hot-updater/core@0.35.0
- @hot-updater/js@0.35.0
- @hot-updater/plugin-core@0.35.0

## 0.34.0

### Patch Changes

- 088f6c1: refactor(server): remove fumadb adapter split
- 7244b65: Fix standalone database generation for provider SQL output and generated schema regeneration, and centralize the generated DB schema artifact contract.
- Updated dependencies [088f6c1]
- Updated dependencies [7244b65]
  - @hot-updater/plugin-core@0.34.0
  - @hot-updater/core@0.34.0
  - @hot-updater/js@0.34.0
  - @hot-updater/bsdiff@0.34.0

## 0.33.2

### Patch Changes

- @hot-updater/bsdiff@0.33.2
- @hot-updater/core@0.33.2
- @hot-updater/js@0.33.2
- @hot-updater/plugin-core@0.33.2

## 0.33.1

### Patch Changes

- a5c4467: Remove blob database management index artifacts. Console reads now use canonical
  update manifests, and AWS deployments no longer write `_index` metadata.
  Target app version manifests are updated from commit changes without listing S3.
  AWS database metadata now uses single PutObject writes instead of multipart upload.
  AWS canonical manifest scans now use S3 delimiters to avoid reading asset object
  lists during console-style bundle lookups.
  AWS recursive manifest listing now uses bounded concurrency to avoid S3 SlowDown
  when E2E shards query bundle metadata in parallel.
  Blob database instances now remember locally committed deletions so immediate
  delete verification does not reload canonical manifests.
  Plugin-core now owns a request-scoped bundle unit-of-work / identity map. Within
  one request, repeated bundle reads reuse the same value, pending updates and
  deletes are reflected in `getBundleById` and query-aware `getBundles` results,
  and commit clears the pending state.
  Provider implementations continue to implement only reads and writes; they do
  not need to manage identity-map caching themselves. No-context reads no longer
  persist stale identity entries across logical requests, while no-context mutation
  staging remains available until commit for existing CLI-style flows.
  Server update-info artifact resolution reuses the request identity map instead
  of adding duplicate bundle reads for manifest artifact lookup.
  Canonical blob reloads now clear provider-local pending state so another plugin
  instance's committed manifest update is visible through the canonical path.
  Console bundle deletion now closes the detail panel immediately after cached
  state is updated, while broader bundle, child, and channel invalidations continue
  in the background.
- Updated dependencies [a5c4467]
  - @hot-updater/plugin-core@0.33.1
  - @hot-updater/bsdiff@0.33.1
  - @hot-updater/core@0.33.1
  - @hot-updater/js@0.33.1

## 0.33.0

### Patch Changes

- e914f56: Avoid redundant provider bundle reads during update checks and teach doctor to flag server runtime redeploy requirements.
- Updated dependencies [e914f56]
  - @hot-updater/plugin-core@0.33.0
  - @hot-updater/bsdiff@0.33.0
  - @hot-updater/core@0.33.0
  - @hot-updater/js@0.33.0

## 0.32.0

### Minor Changes

- 499e139: Harden self-hosted bundle management and native bundle extraction.

  Bundle management routes are now disabled by default and require an
  explicit `routes.bundles: true` opt-in when enabled. Protect those routes with
  framework middleware or an equivalent reverse-proxy/auth layer. Bundle list
  requests also validate `limit` against a bounded range.

  Android and iOS bundle extraction now reject unsafe archive entries and
  manifest asset paths before writing or reusing files.

### Patch Changes

- 4e6d2ec: Use deterministic content-addressed storage keys for manifest assets, require storage plugins to implement object existence checks, skip uploads when the object already exists, limit deploy upload concurrency, stream hashing/compression work to reduce memory pressure, and report upload progress through 100%.
- Updated dependencies [4e6d2ec]
  - @hot-updater/plugin-core@0.32.0
  - @hot-updater/bsdiff@0.32.0
  - @hot-updater/core@0.32.0
  - @hot-updater/js@0.32.0

## 0.31.4

### Patch Changes

- @hot-updater/bsdiff@0.31.4
- @hot-updater/core@0.31.4
- @hot-updater/js@0.31.4
- @hot-updater/plugin-core@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/bsdiff@0.31.3
- @hot-updater/core@0.31.3
- @hot-updater/js@0.31.3
- @hot-updater/plugin-core@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/bsdiff@0.31.2
- @hot-updater/core@0.31.2
- @hot-updater/js@0.31.2
- @hot-updater/plugin-core@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/bsdiff@0.31.1
- @hot-updater/core@0.31.1
- @hot-updater/js@0.31.1
- @hot-updater/plugin-core@0.31.1

## 0.31.0

### Minor Changes

- 5b0a0f5: Add signed manifest-based diff update support across deploy, server, provider storage, console tooling, and React Native runtime.
- 5b0a0f5: Add Hermes bundle patch metadata and runtime BSDIFF patch application support.

### Patch Changes

- Updated dependencies [5b0a0f5]
- Updated dependencies [5b0a0f5]
  - @hot-updater/core@0.31.0
  - @hot-updater/js@0.31.0
  - @hot-updater/plugin-core@0.31.0
  - @hot-updater/bsdiff@0.31.0

## 0.30.12

### Patch Changes

- @hot-updater/core@0.30.12
- @hot-updater/js@0.30.12
- @hot-updater/plugin-core@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/core@0.30.11
- @hot-updater/js@0.30.11
- @hot-updater/plugin-core@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/core@0.30.10
- @hot-updater/js@0.30.10
- @hot-updater/plugin-core@0.30.10

## 0.30.9

### Patch Changes

- @hot-updater/core@0.30.9
- @hot-updater/js@0.30.9
- @hot-updater/plugin-core@0.30.9

## 0.30.8

### Patch Changes

- Updated dependencies [6019156]
  - @hot-updater/plugin-core@0.30.8
  - @hot-updater/core@0.30.8
  - @hot-updater/js@0.30.8

## 0.30.7

### Patch Changes

- @hot-updater/core@0.30.7
- @hot-updater/js@0.30.7
- @hot-updater/plugin-core@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/core@0.30.6
- @hot-updater/js@0.30.6
- @hot-updater/plugin-core@0.30.6

## 0.30.5

### Patch Changes

- @hot-updater/core@0.30.5
- @hot-updater/js@0.30.5
- @hot-updater/plugin-core@0.30.5

## 0.30.4

### Patch Changes

- @hot-updater/core@0.30.4
- @hot-updater/js@0.30.4
- @hot-updater/plugin-core@0.30.4

## 0.30.3

### Patch Changes

- @hot-updater/core@0.30.3
- @hot-updater/js@0.30.3
- @hot-updater/plugin-core@0.30.3

## 0.30.2

### Patch Changes

- @hot-updater/core@0.30.2
- @hot-updater/js@0.30.2
- @hot-updater/plugin-core@0.30.2

## 0.30.1

### Patch Changes

- @hot-updater/core@0.30.1
- @hot-updater/js@0.30.1
- @hot-updater/plugin-core@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/core@0.30.0
  - @hot-updater/js@0.30.0
  - @hot-updater/plugin-core@0.30.0

## 0.29.8

### Patch Changes

- @hot-updater/core@0.29.8
- @hot-updater/js@0.29.8
- @hot-updater/plugin-core@0.29.8

## 0.29.7

### Patch Changes

- @hot-updater/core@0.29.7
- @hot-updater/js@0.29.7
- @hot-updater/plugin-core@0.29.7

## 0.29.6

### Patch Changes

- @hot-updater/core@0.29.6
- @hot-updater/js@0.29.6
- @hot-updater/plugin-core@0.29.6

## 0.29.5

### Patch Changes

- 52208f4: perf: Fast-path lambda update checks through plugin-core
- Updated dependencies [52208f4]
  - @hot-updater/plugin-core@0.29.5
  - @hot-updater/core@0.29.5
  - @hot-updater/js@0.29.5

## 0.29.4

### Patch Changes

- @hot-updater/core@0.29.4
- @hot-updater/js@0.29.4
- @hot-updater/plugin-core@0.29.4

## 0.29.3

### Patch Changes

- d1ffb83: Stale data due to module-level singleton configPromise and shared changedMap across requests
- Updated dependencies [d1ffb83]
  - @hot-updater/plugin-core@0.29.3
  - @hot-updater/core@0.29.3
  - @hot-updater/js@0.29.3

## 0.29.2

### Patch Changes

- Updated dependencies [2a1bc80]
  - @hot-updater/core@0.29.2
  - @hot-updater/js@0.29.2
  - @hot-updater/plugin-core@0.29.2

## 0.29.1

### Patch Changes

- @hot-updater/core@0.29.1
- @hot-updater/js@0.29.1
- @hot-updater/plugin-core@0.29.1

## 0.29.0

### Minor Changes

- a935992: feat: Rollout feature with control from 1% to 100%
- a935992: Add provider-specific serverless plugins for `createHotUpdater()` and refactor
  the managed runtimes to use `hotUpdater.handler` directly with a legacy exact-path
  rewrite route.

### Patch Changes

- d0fe908: fix(console): rebuild copied bundles with fresh uuidv7 ids
- Updated dependencies [a935992]
- Updated dependencies [d0fe908]
  - @hot-updater/plugin-core@0.29.0
  - @hot-updater/core@0.29.0
  - @hot-updater/js@0.29.0

## 0.28.0

### Patch Changes

- @hot-updater/core@0.28.0
- @hot-updater/js@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/core@0.27.1
- @hot-updater/js@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/core@0.27.0
  - @hot-updater/js@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/core@0.26.2
- @hot-updater/js@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- @hot-updater/core@0.26.1
- @hot-updater/js@0.26.1
- @hot-updater/plugin-core@0.26.1

## 0.26.0

### Patch Changes

- @hot-updater/core@0.26.0
- @hot-updater/js@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/core@0.25.14
- @hot-updater/js@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/core@0.25.13
- @hot-updater/js@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/core@0.25.12
- @hot-updater/js@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- @hot-updater/core@0.25.11
- @hot-updater/js@0.25.11
- @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- Updated dependencies [03c5adc]
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/core@0.25.10
  - @hot-updater/js@0.25.10

## 0.25.9

### Patch Changes

- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9
  - @hot-updater/core@0.25.9
  - @hot-updater/js@0.25.9

## 0.25.8

### Patch Changes

- @hot-updater/core@0.25.8
- @hot-updater/js@0.25.8
- @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- @hot-updater/core@0.25.7
- @hot-updater/js@0.25.7
- @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/core@0.25.6
- @hot-updater/js@0.25.6
- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/core@0.25.5
- @hot-updater/js@0.25.5
- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- @hot-updater/core@0.25.4
- @hot-updater/js@0.25.4
- @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/core@0.25.3
- @hot-updater/js@0.25.3
- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- @hot-updater/core@0.25.2
- @hot-updater/js@0.25.2
- @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- @hot-updater/core@0.25.1
- @hot-updater/js@0.25.1
- @hot-updater/plugin-core@0.25.1

## 0.25.0

### Patch Changes

- @hot-updater/core@0.25.0
- @hot-updater/js@0.25.0
- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/core@0.24.7
  - @hot-updater/js@0.24.7
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- @hot-updater/core@0.24.6
- @hot-updater/js@0.24.6
- @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- @hot-updater/core@0.24.5
- @hot-updater/js@0.24.5
- @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4
  - @hot-updater/core@0.24.4
  - @hot-updater/js@0.24.4

## 0.24.3

### Patch Changes

- @hot-updater/core@0.24.3
- @hot-updater/js@0.24.3
- @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- @hot-updater/core@0.24.2
- @hot-updater/js@0.24.2
- @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- @hot-updater/core@0.24.1
- @hot-updater/js@0.24.1
- @hot-updater/plugin-core@0.24.1

## 0.24.0

### Patch Changes

- @hot-updater/core@0.24.0
- @hot-updater/js@0.24.0
- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- @hot-updater/core@0.23.1
- @hot-updater/js@0.23.1
- @hot-updater/plugin-core@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies [e41fb6b]
  - @hot-updater/core@0.23.0
  - @hot-updater/js@0.23.0
  - @hot-updater/plugin-core@0.23.0

## 0.22.2

### Patch Changes

- @hot-updater/core@0.22.2
- @hot-updater/js@0.22.2
- @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- @hot-updater/core@0.22.1
- @hot-updater/js@0.22.1
- @hot-updater/plugin-core@0.22.1

## 0.22.0

### Minor Changes

- 32ad614: feat(server): integrate endpoint `/bundles/*` => `/api/bundles/*`

### Patch Changes

- @hot-updater/core@0.22.0
- @hot-updater/js@0.22.0
- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- a169f06: unique constraint violations
  - @hot-updater/js@0.21.15
  - @hot-updater/plugin-core@0.21.15
  - @hot-updater/core@0.21.15

## 0.21.14

### Patch Changes

- @hot-updater/core@0.21.14
- @hot-updater/js@0.21.14
- @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- @hot-updater/core@0.21.13
- @hot-updater/js@0.21.13
- @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- 56e849b: chore(server): storagePlugins to storages
- Updated dependencies [5c4b98e]
  - @hot-updater/plugin-core@0.21.12
  - @hot-updater/core@0.21.12
  - @hot-updater/js@0.21.12

## 0.21.11

### Patch Changes

- 7ee2830: fix(prisma): remove redundant isNotNull checks causing Prisma validat…
- e2b67d7: fix(cli-tools): esm only package bundle
- 2905e47: feat(server): supports hot-updater database plugin style
- Updated dependencies [e2b67d7]
  - @hot-updater/core@0.21.11
  - @hot-updater/js@0.21.11
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- 5289b17: only include valid where clauses during building /bundles orm command
  - @hot-updater/plugin-core@0.21.10
  - @hot-updater/core@0.21.10

## 0.21.9

### Patch Changes

- Updated dependencies [aa399a6]
  - @hot-updater/plugin-core@0.21.9
  - @hot-updater/core@0.21.9

## 0.21.8

### Patch Changes

- Updated dependencies [3fe8c81]
  - @hot-updater/plugin-core@0.21.8
  - @hot-updater/core@0.21.8

## 0.21.7

### Patch Changes

- 2b408f2: docs: revamp hot-updater.dev
- Updated dependencies [2b408f2]
  - @hot-updater/plugin-core@0.21.7
  - @hot-updater/core@0.21.7

## 0.21.6

### Patch Changes

- b12394d: feat(cli): create migration sql hot-updater generate-db
- d4c23bc: fix(server): id column uuid
  - @hot-updater/core@0.21.6
  - @hot-updater/plugin-core@0.21.6

## 0.21.5

### Patch Changes

- @hot-updater/core@0.21.5
- @hot-updater/plugin-core@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [5d3070a]
  - @hot-updater/plugin-core@0.21.4
  - @hot-updater/core@0.21.4

## 0.21.3

### Patch Changes

- @hot-updater/core@0.21.3
- @hot-updater/plugin-core@0.21.3

## 0.21.2

### Patch Changes

- @hot-updater/core@0.21.2
- @hot-updater/plugin-core@0.21.2

## 0.21.1

### Patch Changes

- Updated dependencies [7b7bc48]
  - @hot-updater/plugin-core@0.21.1
  - @hot-updater/core@0.21.1

## 0.22.0

### Minor Changes

- 036f8f0: feat: support `@hot-updater/server` for self-hosted (WIP)

### Patch Changes

- Updated dependencies [610b2dd]
- Updated dependencies [afb084b]
- Updated dependencies [036f8f0]
  - @hot-updater/plugin-core@0.22.0
  - @hot-updater/core@0.22.0
