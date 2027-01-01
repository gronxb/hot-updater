# @hot-updater/console

## 1.3.0

### Patch Changes

- Updated dependencies [fd519a4]
  - @hot-updater/bsdiff@1.3.0
  - @hot-updater/protocol@1.3.0
  - @hot-updater/server@1.3.0
  - @hot-updater/plugin-core@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/bsdiff@1.2.15
  - @hot-updater/protocol@1.2.15
  - @hot-updater/server@1.2.15
  - @hot-updater/plugin-core@1.2.15

## 1.2.14

### Patch Changes

- 4cb984e: The Console has an Overview page: native builds and store submissions per day over the last 7, 14, or 30 days, the builds behind those counts, and a side-by-side comparison of two builds' fingerprints and build keys.
- @hot-updater/bsdiff@1.2.14
  - @hot-updater/protocol@1.2.14
  - @hot-updater/server@1.2.14
  - @hot-updater/plugin-core@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/bsdiff@1.2.13
  - @hot-updater/protocol@1.2.13
  - @hot-updater/server@1.2.13
  - @hot-updater/plugin-core@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/server@1.2.12
  - @hot-updater/plugin-core@1.2.12
  - @hot-updater/bsdiff@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/bsdiff@1.2.11
  - @hot-updater/protocol@1.2.11
  - @hot-updater/server@1.2.11
  - @hot-updater/plugin-core@1.2.11

## 1.2.10

### Patch Changes

- Updated dependencies [ab31395]
  - @hot-updater/plugin-core@1.2.10
  - @hot-updater/server@1.2.10
  - @hot-updater/bsdiff@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-core@1.2.9
  - @hot-updater/server@1.2.9
  - @hot-updater/bsdiff@1.2.9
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
  - @hot-updater/server@1.2.8
  - @hot-updater/bsdiff@1.2.8
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- eef8a40: Show artifact filenames alongside their kind in the native builds table and mobile cards so builds on the same channel are easier to distinguish.
- @hot-updater/bsdiff@1.2.7
  - @hot-updater/protocol@1.2.7
  - @hot-updater/server@1.2.7
  - @hot-updater/plugin-core@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/server@1.2.6
  - @hot-updater/plugin-core@1.2.6
  - @hot-updater/bsdiff@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/server@1.2.5
  - @hot-updater/plugin-core@1.2.5
  - @hot-updater/bsdiff@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/bsdiff@1.2.4
  - @hot-updater/protocol@1.2.4
  - @hot-updater/server@1.2.4
  - @hot-updater/plugin-core@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/bsdiff@1.2.3
  - @hot-updater/protocol@1.2.3
  - @hot-updater/server@1.2.3
  - @hot-updater/plugin-core@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/server@1.2.2
  - @hot-updater/plugin-core@1.2.2
  - @hot-updater/bsdiff@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- @hot-updater/server@1.2.1
  - @hot-updater/bsdiff@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-core@1.2.1

## 1.2.0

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

- 89cd5ce: `hot-updater doctor` reports a database whose schema is behind, and names the command that migrates it.
  - `hot-updater doctor` reads the database `hot-updater.config.ts` names through the schema fence, as the server does, and reports `SCHEMA_MIGRATION_PENDING` with each settings row a migration writes: after upgrading to a release whose schema changed, or after adding a plugin to `plugins`. It checks the release catalogs once the schema passes. A row newer than the CLI expects is `SCHEMA_NEWER_THAN_CLI`; a v0 database is `SCHEMA_NOT_MIGRATABLE`; and a plugin of your own whose stored version differs is `PLUGIN_SCHEMA_CHANGED`, left to its own migration. Doctor names no migration while any of these stands.
  - The managed D1 and Supabase schemas ship as one migration per release that changes them, starting with `0002_hot-updater_1.2.0.sql`, after the unchanged `0001_hot-updater_1.0.0.sql`. Each holds what the earlier ones do not create, with Supabase's apply RPC, its grants, and row-level security for new tables, then every settings row. `hot-updater init`, run again with its saved inputs, applies them.
  - The schema fence's errors send you to `npx hot-updater doctor`, which names the command for the database.
  - The Console shows a migration notice, with the settings and the command, instead of failing on every page while its database needs a migration.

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

- 740048a: The preview comment works in two steps: install the app, then, on a sandbox build, scan the QR code that opens the pull request.
  - Each platform's native build gets one line of install links: Download APK, Install on iPhone, or its own store's link and state, then Details. Native builds have no QR code. Build IDs, fingerprints, and bundles move into a collapsed Builds table.
  - The sandbox link's QR code is the only QR code. The action draws it and commits it to the repository's `hot-updater-preview` branch, so a Console on a VPN or Tailscale gets one too. The workflow needs `permissions: contents: write`; without it, the action writes the comment with the link and no QR code, then fails with the permission to add. With `comment: false`, it writes none.
  - "Scan" appears only above a QR code.
  - The project's CLI and its builds no longer get the action's GitHub token.

- 818c27d: The preview action works with a sandbox scheme. It finds the sandbox build by fingerprint on `sandbox-<scheme>`, builds only when there's none, deploys the pull request's bundle to its own channel, and comments the install link and a QR code of the sandbox link.
  - `android-fallback-scheme` and `ios-fallback-scheme` name a normal scheme to build on the pull request's channel when its native code differs from every sandbox build. Without one, the action builds a new sandbox build.
  - `android-sandbox-link` and `ios-sandbox-link` are new outputs. A user with no sandbox scheme gets the same comment and outputs.
  - `native-build find --json` adds `sandbox`, for a sandbox scheme only: `appId` and `otherBuilds`.

- a1ae453: Preview a pull request through TestFlight internal testing or Google Play's internal track, with the preview action's `ios-submit: testflight` and `android-submit: play-internal` on a sandbox scheme. Nothing changes for a preview that sets neither.
  - The store build lives on the sandbox scheme's channel, so pull requests with the same fingerprint share it, with no new upload. The bundle deploys to the pull request's channel.
  - The comment shows the store's link and state in place of **Download**. New outputs: `android-store-url`, `ios-store-url`, `android-store-state`, `ios-store-state`, and `store` in `previews`.
  - `native-build find --store-status` asks the store for a submitted build's state. A TestFlight build near its expiry, or a Google Play build a newer release replaced, gets a new build.
  - `native-build ios --testflight-group <name> --what-to-test <text>` adds a sandbox build to an internal TestFlight group and sets its What to Test. An external group stops the build before it starts. `native-build testflight-group <id> <group> --scheme <scheme>` adds a sandbox build already on TestFlight to an internal group, as a reused preview does.
  - A sandbox `.aab`'s version code follows Google Play, as a sandbox `.ipa`'s build number follows App Store Connect, and a cached sandbox build the store may already hold gets a new number.
  - The Console's Install card leads with the store for a build a store took, in place of its QR code.

- bcc6f20: Pull requests get previews from a GitHub Action, `gronxb/hot-updater/actions/preview`, which reads its credentials through the config's `secrets` adapter, the job's environment by default. Each pull request gets its own channel (`pr-<number>`), and native builds that embed it, so an installed build opens the pull request's bundle on its first launch. For each platform the action builds a native build, which Hot Updater tracks, only when the registry has none on the pull request's channel for the project's fingerprint, or app version, then deploys the pull request's bundle there. It keeps one comment on the pull request, edited on every push: each platform's download and page links in the Console's Native builds tab, whether the run built or reused the native build, the bundle, and the install commands for an emulator or simulator, with a "Preview by hot-updater" line that `credit: false` turns off. When the pull request closes, it deletes the channel with its bundles and its native builds. iOS previews a Simulator app on a macOS runner. When a native build fails, the action uploads the CLI's build log as the `hot-updater-preview-build-log-<platform>` artifact. An Expo project sets the pull request's channel in its own `app.config.ts`, such as `channel: process.env.PREVIEW_CHANNEL ?? "production"` in the `@hot-updater/expo` plugin's options, with the job setting `PREVIEW_CHANNEL`.
  - `hot-updater native-build find -p <platform> [-c <channel>] [-s <scheme>] [--json]` prints the newest tracked native build that a build of the project would match: the fingerprint from the config's fingerprint inputs, or with the `appVersion` strategy, the version of the app the scheme builds, on the native project's default channel or `--channel`. With `--scheme`, the build must be the kind of artifact the scheme builds. No build prints `nativeBuild: null` and succeeds.
  - `hot-updater native-build ios|android --json` prints `{ dryRun, build, nativeBuild, registration, submission }` as the last line of its output: the build, with the channel and the fingerprint or app version its artifact embeds, its record (null for a Debug build or a dry run, with `registration.skipped` saying why), and the store it went to.
  - `hot-updater channel delete <channel> --native-builds` also deletes every native build that embeds the channel, each with its built-in bundle and its artifact in storage, then the channel. `--json` adds `deletedNativeBuildIds`.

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

- cf8b1fa: Install an APK on a phone from a build's signed link.
  - A build's page creates its signed link when it opens. The QR code, the download button and the link to copy all use it, so a phone without a Console session goes straight to the download. "Create a link without sign-in" is gone.
  - The page no longer reads the download URL every 30 seconds. A Console that can't sign, such as a local `hot-updater console`, shows the storage's URL in the QR code, read when the page opens and when someone comes back to it.
  - A streamed `.apk` always answers `content-type: application/vnd.android.package-archive`, and a streamed build's `content-disposition` also has a plain `filename` for clients that don't read `filename*`.
  - The Install card says what Android needs: the browser's "Install unknown apps" permission, and that an install over the same package signed with another key fails.
  - An APK on an emulator or over USB shows `native-build install` in place of the `adb install` command.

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

- dbf78b0: Bundle tar 7.5.22 and workspace-tools 0.42.3 (js-yaml 4.3.2), leave out workspace-tools' lockfile parsers and their minimatch 3.0.4 copy, and regenerate the `inlinedDependencies` field on every build so it lists what dist bundles.
- ad99046: Install an ad hoc IPA on an iPhone from the Console, and register iPhones from the CLI.
  - A build's page on an iPhone checks whether the IPA includes that phone, reading its `Info.plist` and provisioning profiles from storage with HTTP Range requests. It offers "Check this iPhone", then "Install" or "Not in this build", with "Install anyway" second. A storage that answers Range with the whole file shows "Installation details unavailable", and nothing downloads.
  - "Check this iPhone" installs a UDID-only profile. The phone lands on a page, which takes no session and reads nothing, with its UDID, one command to send a maintainer, and a copy button. The UDID stays in the phone's `localStorage`.
  - Install opens `itms-services` on `/_hot-updater/native-builds/{id}/manifest.plist?t=`, which verifies its download token before any read and mints nothing. An Install link lasts about an hour.
  - `native-build devices add --udid <UDID> --name <name>` (`--udid` repeats) registers iPhones in App Store Connect, each at most once, and `native-build devices list` reads them back. The Console never holds an Apple key.
  - `native-build ios` prints how many devices the `.ipa` lists, and with `--udid` whether each is included. A sandbox scheme can export with `release-testing`.
  - `@hot-updater/protocol/native-artifact` adds `readIpaInstallInfo`, `readProfileServiceUdid` and `normalizeIosUdid`. Its plist parser now reads crafted XML in linear time.
  - An ad hoc export in CI signs in the build's own keychain, and only its development certificates are revoked.
  - An iOS build's output and cache hold only the `.ipa` of its export. Xcode's `Packaging.log`, which holds the API key's bearer token for 20 minutes, no longer reaches `.hot-updater/output`. Build logs mask any JSON Web Token.

- a0f2997: Name a built-in bundle "Built-in bundle" with its app version, such as `Built-in bundle · 1.6.1 (63)`, instead of a piece of its ID, which tells none apart: on a native build's page, a release's native build link and patch base, Insights distribution, events, and installations. Its popover still shows the full built-in bundle ID, and a click copies it.
- fbf9bd9: Show a built-in bundle ID by its first 12 characters, its build time, since its last 12 are zeros in every native build, and keep the Unreachable badge's touch area off the ID copy button when it wraps under the ID on a phone.
- 5d7d5cf: Outline links draw their border again. Links styled as buttons, such as a native build's Download, the empty Native builds table's "Show all native builds", and the pagers' Previous and Next, took the button classes without merging them, so the base's transparent border won over the outline's and an outline link looked like a ghost one. The button classes are now merged wherever they're used, so a link looks like a button of the same variant, and a link's own classes, such as its height or width, override the button's.
- fa428de: Bundles and Native builds now pick a channel with the same searchable channel list as Insights. Type a channel name such as `pr-134` to narrow the list, and press Enter to open it. Both pages still open on production and keep "All channels" as a choice. The list opens at its first item, shows long channel names in full, and on phones has 44 px rows and a 16 px search field.
- 3ed0a52: fix(console,cli): show release IDs as bundle IDs and name artifacts as artifacts

  A bundle ID is a release's ID, the one `getBundleId()` returns and `bundle show` takes. A few Console and CLI surfaces showed an artifact's ID as a bundle instead.
  - Console: a native build's **Patches from this build** names and dates each target by the release serving it, its label and release ID, and shows a target its scope no longer serves as "Artifact" with its ID. **Served now**'s Created column dates a release by the release, so a promoted release shows when it was promoted.
  - Console: the Bundles list's artifact filter is `?artifactId=`; `?bundleId=` is no longer read. The manifest download moved to `/api/artifacts/:artifactId/download`.
  - CLI: `native-build mark` names the OTA missing a patch by its label and release ID. Its `--json` `missingPatch` holds `releaseId`, `label`, `artifactId`, and `command`, in place of `bundleId`.
  - CLI: `patch`, `deploy`, and `storage prune` call an artifact an artifact in their messages.

- 37ddafa: Bundles and Native builds now open on the `production` channel, as Insights does, instead of mixing every channel. Bundles opens on production's iOS bundles, because the bundle list filters by a channel and a platform together. A project without a `production` channel still opens on all channels. "All channels" stays in the channel filter, and choosing it adds `channels=all` to the URL, so a link or a refresh keeps it. Links that name a channel, bundle, scope, or release land where they did, and a link to one release still shows every channel's list. The page reads the channel list it already loaded before it reads bundles or builds, so it never reads every channel on the way to production.
- 919ebd4: The iOS devices page keeps this iPhone's actions in one place. The Register card shows the iPhone's state only. Its row in the list carries Approve and the other actions, with a quiet "This iPhone" tag.

  Console dialogs no longer show a CLI command that does the same thing as the button.

  An iPhone that proved its UDID with the profile once keeps a 30-day HttpOnly, SameSite=Strict cookie, scoped to the device routes. With it, the same signed-in person can request that iPhone again, for example after it was removed, without installing the profile. The cookie is cleared on sign-out.

  Every Console route now works better on a phone:
  - Inputs use 16 px text, so iOS doesn't zoom in on focus.
  - Dialog, sheet, sidebar, and page actions are 44 px tall.
  - Dialogs stay within the dynamic viewport.

- 49c27c7: A native build's page shows how it installs before its file. The Native builds table drops its Download button from every row; a row still opens the build's page. A build a store took leads its Install card with the store's badge, the same one the table shows, then one sentence on who gets it, and no longer links to the App Store Connect or Play Console home page; the Built-in bundle card drops its Store row, which said the same. An IPA's download is a ghost button, since a computer's browser installs nothing from it, while an APK, an AAB, and a simulator app keep their outline Download button.
- 5e00b33: The Console's Channels dialog lists each channel by its name only. It no longer prints the channel's internal id (such as `channel:cHJvZHVjdGlvbg`) under the name.
- 08292a0: Every release, artifact, and install ID in the Console now shows as its last 12 characters, the way the Bundles table's ID column does: `v14 <ID tail>` on phone cards, Insights, Served now, pickers, and chart tooltips, and the tail alone for a release without a label, which no longer shows its full ID. Artifact IDs (the "Patch artifacts from this base" panel, the Built-in bundle card, a native build's patches, the release sheet's diagnostics) and the bundles in Insights' event and installation history use the same tail: hovering or focusing it shows the full ID, and a click copies it; an artifact's popover says it is an artifact ID. Install IDs in event rows, installation history, matching installations, failure reports, and an HTTP response's context use the same tail, with a popover that says Install ID, instead of a shortened pill or the full ID. The Bundles table gives the expand chevron a column of its own, so the Label and ID headers sit over their values and an unreachable-bundles fold lines up with the rows.
- 58ac8ef: fix(console): fit the Insights compared-bundles table on phones

  On a phone, Release health's compared-bundles table left its Bundle column about 50 px wide: a release's label and ID tail ran past the cell, and "Deployed" broke mid-word. When the card is narrower than the table needs, each compared bundle now shows as a row of its own, with its label, badges, and deployment on top and its counts underneath, each named as in the table. Wider cards keep the table as it was.

- 7a57108: On the iOS devices page, Apple's refusal reason now wraps to at most two lines in a narrow column, with the full text on hover. A long reason no longer widens the table past its frame at 1280 px or pushes every row's actions out of view.
- 360045c: On an iPhone, the iOS devices page now shows this iPhone's registry state (requested, approved, registered, or Apple's refusal) once its profile has answered, in place of the Install profile form. This holds after a reload, in a new tab, and when Safari returns to the tab already open. An approver can approve it from the card. The page also scrolls on a phone again: the device list no longer shrinks to the height left under the Register card and gets cut off.
- f6bf745: The build's page on an iPhone keeps the ID the profile passed back when React runs its effects twice, and the Console renders in a browser that keeps nothing in `localStorage`. "Install the profile again" uses the secondary button, which reads as a button in light mode.
- 73f0eaa: The build's page on an iPhone offers **Install profile** until the iPhone has sent its UDID, then **Install**. The profile is named "Hot Updater Device Profile", and after it installs, Safari goes straight back to the build's page. "Install anyway" is gone: an iPhone the IPA doesn't list gets the command for a maintainer.
- bd0d2bf: An iPhone whose script storage Safari wiped, which ITP does after a week away, now takes its identity from its 30-day device cookie. It no longer asks for the profile again. The remaining touch targets under 44 px at phone width are fixed: period and chart tabs, API key Revoke, channel filters, the bundle picker, and the error report sheet's actions.
- db95c49: Console: a labeled release reads `vN` and the last 6 characters of its ID in one size, without a dot. Hovering or focusing the ID shows the full ID, and a click, Enter or tap copies it. Advanced artifact diagnostics label the base and target artifacts by the releases that serve them.
- bb3ebf7: The Bundles table shows a release's label and its ID in their own columns, Label then ID, so `v14` no longer reads as part of the ID. The ID column shows the ID's last 12 characters, a UUID's last group, for every release, labeled or not, followed by the row's badges: hovering or focusing it shows the full ID, and a click copies it. A release without a label yet shows a dash in the Label column that still opens it. The Bundle detail sheet gives the label and the ID their own rows the same way. Phone cards, Insights, and the other screens keep `v14 <ID tail>`.
- b931240: The Console's Native builds page lists builds in a column table like the Bundles page's, one kind of value per column: Artifact, Channel, Platform, Build, Target, Build key, Store, Size, and Created, with the built-in bundle and commit on the build's page. Target shows what OTAs target as the Bundles Target column shows it (the fingerprint, or the app version), and Build key shows the native build key of the build's inputs. The store badge's tooltip says when the build was submitted. Both tables share one shell and their cells, and a narrow screen shows each build as a card. A build's page shows the same Target, Build key, and Build.

  Channel badges take their colors from the theme's `channel-*` tokens, with AA contrast in light and dark, and table headers read at AA contrast.

  Native builds and Bundles page with the same Newest, Previous, and Next links, open a row from the keyboard the same way, show when an item was created as relative time with the exact time on hover (and under it on a card), and say what fills an empty list with an icon, a title, and the action that fills it. A Bundles card shows its target as the table's pill, and a native build's built-in bundle shows as a bundle ID does.

  The Native builds list fits a 1440 px window with the sidebar open: the artifact column names the kind (`IPA`, `APK`, `AAB`, `Simulator app`) beside Platform, the store build mark sits under the store badge, and the build key shows past its `nbk1:` prefix, shortened as a fingerprint is.

  On a phone, both lists show compact cards, a few to a screen, and every control, page button, filter, and copyable value takes a 44 px tap.

- 6c6f07c: Console design fixes from the rc.28 review.
  - **Install card on an iPhone.** Apple's refusal and a check that couldn't start show as the card's error, each with one next step. The computer's install options sit under "Other ways to install".
  - **iOS devices page.**
    - Apple's refusal shows an "Apple refused" badge.
    - CLI-added devices are named "Added from a terminal".
    - The Approve dialog shows the full UDID.
    - The Remove dialog is shorter.
  - **Native builds.** "Older" sits beside the kind, as Bundles shows "Unreachable".
  - **Folded rows.** Folded rows on both tables are shaded more visibly, and light channel badges are slightly darker, so the rows keep AA contrast.
  - **Page footer.** It counts what the page folds, such as "20 builds, newest first · 6 older folded".
  - **IPA device list.** An unnamed device shows as "Unknown device" over its masked UDID, with the full UDID copyable.
  - **Elsewhere.** A fold that fails names its rows, every spinner respects reduced motion, and empty values use one glyph.

- 305e598: The Console's channel filters now read "All channels" on Bundles and Native builds alike. A build page's "Native builds" link goes back to the list of the build's own channel, where its row is, instead of the production list; while the build loads, can't be read, or isn't found, it goes to every channel's list. On a phone, every dropdown option is a 44 px row. A dropdown is as wide as its longest option, within the screen, so a long channel name shows whole instead of being cut off at the popup's edge.
- af7fd2e: fix(console): keep a release's label and ID tail clear of the badges beside it on a phone

  On a narrow screen, a labeled release's `v12 · <ID tail>` ran under the badge next to it: "Promoted" and "Unreachable" on a Bundles card, and "Disabled" in the Insights bundle table. Those badges now move under the label when the row has no room for both, so the label, all 12 characters of the tail, and each badge stay readable and tappable.

- a45d8b7: fix(console): name a labeled release `v12 · <ID tail>` instead of its label beside the full ID

  A labeled release now shows its label, then the last 12 characters of its ID, in the Bundles table, the bundle detail sheet, the Insights release picker, release lists, crash alert, rollback dialog, and chart tooltip, and the native build's Served now card. The whole ID stays in the text, clipped to its tail: hovering shows it, screen readers read it, and selecting the whole ID copies all of it. A release without a label still shows its full ID.

- cdac8d7: Show the Native builds "Sandbox" tag beside the artifact kind, as a muted tinted tag in the same style as the channel badge, so a sandbox build's row is as tall as any other and the tag reads quieter than the kind it qualifies. The "Store build" mark and the store submission badge use the same muted style, on the table, the mobile cards, and the build page.
- d367d76: On a phone, a dropdown's scroll arrows no longer sit over an option. Since rc.37's 44 px rows, a dropdown that scrolls, such as Native builds' Channel or Promote's Target Channel, opened with an arrow over an option's center, so tapping "All channels" scrolled the list instead of choosing it. Below md, a dropdown now opens below its trigger, showing the list from its first option and scrolled to the chosen one, and has no scroll arrows; a swipe, the wheel, or the keyboard scrolls it. Promote's Target Channel list also takes the height a phone has. Desktop dropdowns are unchanged.
- 69a9364: On a phone, a switch's tap area is now a full 44 × 44 px. It measured 40 × 40, because the enlarged area sits inside the switch's 2 px border.
- 0050ff3: `hot-updater doctor --fix` is removed. Doctor only reports and writes nothing, and each issue names the command or edit that resolves it in `resolution` and `commands`. The flag is gone like any unknown option, and `--json` output has no `fixes` and no `fixability`. Run instead:

  | Issue                                                                                 | Run                                                                                                                                                                                 |
  | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `SCHEMA_MIGRATION_PENDING` on a deployment `hot-updater init` created                 | `npx hot-updater init --provider <provider> --from-env-file .env.hotupdater`, which migrates the database and redeploys the server back to back                                     |
  | `SCHEMA_MIGRATION_PENDING` on a server of your own                                    | `npx hot-updater db migrate <server file>` in the server's project, or `npx hot-updater db generate <server file>` and the database's tooling for Drizzle, Prisma, D1, and Supabase |
  | `MISSING_FINGERPRINT_JSON`, `FINGERPRINT_JSON_STALE`, `FINGERPRINT_ENGINE_UNRECORDED` | `npx hot-updater fingerprint create`                                                                                                                                                |
  | `FINGERPRINT_JSON_UNUSED`                                                             | Delete `fingerprint.json`, then rebuild the apps                                                                                                                                    |
  | `MISSING_PUBLIC_KEY`, `PUBLIC_KEY_MISMATCH`                                           | `npx hot-updater keys export-public`, then rebuild and release the app; installed apps keep the previous key                                                                        |
  | `RELEASE_CATALOG_STALE`                                                               | Any release change in the scope, such as `npx hot-updater deploy` or `npx hot-updater bundle update <id>`, which recompiles its catalog                                             |
  - Doctor detects a deployment `hot-updater init` created from the provider `.env.hotupdater` records, when the config's database is the one init saved: each provider's database factory now marks the resource it reaches, without credentials, and doctor compares it with the saved inputs. A database that reaches another resource gets your own server's commands; when doctor cannot tell, it names both, each with its condition. For it, a pending schema and an outdated server (`--server-base-url`) both name init with its saved inputs: it applies the release's migrations and then redeploys the Worker, Edge Function, Lambda@Edge function with its IAM role policy, Cloud Function, Vercel Function, or Function App, so the 503 window is the deploy. An outdated server of your own names `db migrate` and `db generate`, and doctor prints the reason beside the commands.
  - While the config lists a plugin of your own, doctor does not name init: init deploys only the official plugins and writes that list back into `hot-updater.config.ts`, so it would drop the plugin. Doctor says to remove it, or to migrate as a server of your own. While the schema is `SCHEMA_NEWER_THAN_CLI`, `SCHEMA_NOT_MIGRATABLE` or `PLUGIN_SCHEMA_CHANGED`, an outdated server's remediation names no command, since an upgrade would migrate over those settings.
  - `UNREFERENCED_ARTIFACTS` and `ARTIFACTS_UNCHECKED` are no longer reported: core deletes an artifact record with the last release that uses it, so it never leaves one behind.
  - A stale release catalog only follows an edit made outside Hot Updater or a partial restore, since every release change writes its scope's catalog; doctor still reports it, as devices read the catalog.
  - `@hot-updater/cloudflare/init` and `@hot-updater/supabase/init` no longer export `migrateDatabase`, and `@hot-updater/cli-tools` no longer exports `MigrateManagedDatabase`. `d1Database` and `supabaseDatabase` mark their target under the shared `Symbol.for("@hot-updater/database-target")` instead of their own symbols.
  - The schema fence's errors, the standalone repository's 503 error, and the Console's migration notice send you to `npx hot-updater doctor`, which names the command for the database.

- 76090c3: The Native builds tab's "Import a build" dialog is a title, one line ("Track an .ipa, .aab, .apk or .app built elsewhere as a patch base."), the command `npx hot-updater native-build import <file>` with its copy button, and the Import guide link. The empty state shows the same shorter command. The rest, such as `--channel`, is in the guide.
- f7884ec: fix(insights): the Console's update failures view reads at most 20 breakdown rows from each hour of its period, however many failures a client reports.
  - The view read every breakdown row of its period. Each row is one release, stage, reason and detail of an hour, and a detail carries the storage error code a client reports. So anyone with the app's API key could add rows that every view of the channel then read.
  - The view now reads newest first. An hour that holds more than 20 rows is read no further, and the read goes on from the hour before it. A real channel holds a handful of rows an hour, and an incident across several releases and error codes still fits. A day reads at most 480 rows, and 30 days 14,400.
  - Such an hour is listed in the new `cappedHours`, and the view's coverage is partial. Its failures count only in part, so the Console marks the failure counts and the attempt failure rate "≥", and the card Partial. Every other hour counts every failure, and downloads and installations count in full. "All platforms" keeps either platform's capped hours.
  - `setupReadBudgetTestSuite` pins the bound on every adapter with a flooded channel of its own, its rows on all 8 shards.

- af33b56: Insights filters now sit in one bar above every report and apply as you change them: Channel (production by default), one Platform filter for every report (all platforms by default), App version, and Release. A filter narrower than its default is highlighted and can be cleared on its own, Reset filters clears them all, and each report names the channel and platform it reads. Release health opens on the bundles devices get now (the newest live bundle of each platform, or the two newest of one platform) instead of the newest deployments, which could be rolled back. Add a bundle is a searchable combobox with Live and Not live groups, and each bundle shows its platform, target app version, and whether it is disabled or unreachable. Update failures cover both platforms when no platform is chosen.
- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- fbe5798: `hot-updater console` prints a link with a session made for that run, and the local Console answers only the browser that opened it, only at `localhost`, `127.0.0.1`, or `[::1]` on its port, and only changes sent from its own pages. Every Console, hosted or local, now lists TanStack Start's same-origin check for server functions explicitly, and every server function that changes something validates its input.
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

- 64fe8d8: Download and install a tracked native build from the CLI.
  - `hot-updater native-build download <id> [-o path]` writes the artifact through the config's storage (`storage.get`), with no Console and no download URL.
  - `hot-updater native-build install <id> [--simulator <udid>] [--device <serial>]` downloads a simulator `.app` or `.apk`, installs it on a booted simulator or a connected Android device, and opens the app the artifact names, so a sandbox build's `.sandbox` application ID works the same way.
  - `native-build find --json` adds `downloadUrl`, the storage's `getDownloadUrl` result or `null`. Only a Console signs a signed link: the CLI doesn't hold its secret.
  - The Console's Install card shows `native-build install` for a simulator build, in place of the `xcrun simctl` commands.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- 0d8a448: Select Google Play closed, open, or production tracks, optionally use staged rollout, and promote builds with a recorded Play submission without uploading them again. Keep sandbox submissions on internal testing.

  Keep release-action OTA updates working after promotion and allow reruns with an explicit `--rollout` to update or complete public-track rollouts. Skip implicit reruns and downward promotions, and preserve release metadata when updating a rollout.

  Upgrade a self-hosted server and Console before the CLI: older RC servers reject the new destinations with HTTP 400 after Play has released the build, and older RC Consoles crash on the new `submitted_to` labels.

- a2f8017: Show the `console.gitUrl` setup hint in the git commit hash's tooltip instead of a separate info icon, and keep it readable and open on click.
- bcc239a: The Console's Install card says each thing about installing a native build once: the QR code's caption says what scanning gets, and the steps beside it add only another way, such as `adb`, `xcrun simctl`, Xcode or Apple Configurator, or the `testflight` and `google-play upload` commands. An AAB's card no longer says twice that it installs through Google Play or bundletool.

  A native build's Console download link, as a pull request preview's comment shows it, opened in a browser without a Console session, goes to the build's page to sign in, and sign-in returns to the download. The build's page names the download in `returnTo`, relative to the page, and sign-in takes it only on the Console's own origin; anything else returns to the page. A request that isn't a browser navigation still gets the 401.

  `hot-updater channel set <channel>` says per platform when it found no `AndroidManifest.xml` or `Info.plist` and wrote nothing, instead of a success line, and asks for a rebuild only when it wrote a file. In an Expo CNG project it says that builds take the channel from the `@hot-updater/expo` plugin's `channel` option in the project's `app.json` or `app.config.*`, which `expo prebuild` writes into the native files, and shows that option set to the channel given, not `production`.

- 56fb167: Fix findings from the 1.2.0-rc.13 QA.
  - `native-build mark --json` prints `{ "id", "marked": false, "reason" }` (`"cleared"` with `--clear`) when it refuses the build, with `reason` `not_found` for an ID no build has or `sandbox_channel`, and still exits with code 1. It printed nothing on stdout.
  - `bundle update`, `enable`, `disable`, `delete` and `promote` end a refusal, such as an ID no bundle has or deleting an enabled bundle, with its message and no stack trace, and under `--json` print `{ "id", "updated" | "deleted": false, "reason" }` (`promote` has no `--json`). Given an Artifact ID, such as the one `native-build mark` and `patch -b` print, they name the bundle ID to use.
  - `deploy` no longer warns "Partial update skipped" for a patch base whose Hermes bundle is unchanged: no patch is needed, and the step reports `Skipped (Hermes bundle unchanged)`.
  - `doctor` keeps Google Play check details in one column, and puts the detail of a long application ID on the line under it.
  - The Console's native build page names the build new deploys patch from by app version and build number, such as `iOS 1.7.0 (66)`, as the CLI does.

- 9cd69e9: feat(console): the Console names each bundle by its label, and each native build by its version and build number.
  - A bundle's label, such as `v12`, goes before its ID in the Bundles list and detail sheet, Insights, and a native build's **Served now**. Release health's **Add a bundle** finds a bundle by its label too, and a promotion's toast names the label the bundle took in its target channel.
  - A native build shows as the stores show it, such as `1.7.0 (66)`: the store's version and build number once a store took it, else the artifact's. The Native builds list, its cards, and a build's page show it, `native-build find`, `download`, `install`, and `delete` print it as a `Build` row, and a pull request preview's comment names it on each install line and in **Builds**.

- 6d1b0c6: Stop telling a sandbox APK's installer to build with `sandbox: true`, and give `native-build mark`'s sandbox refusal a next step.
  - The Console's Install card for a sandbox `.apk` says its `.sandbox` ID installs it beside a Play copy, instead of the signing-key advice that ends in "build with sandbox: true". A normal APK's card is unchanged.
  - `native-build mark` on a sandbox build now says to mark a build of a scheme without `sandbox: true`, and prints `npx hot-updater native-build find -p <platform> -s <scheme>` on its own line to find one. `--json` still reports `reason: "sandbox_build"`.

- f1f0d01: A sandbox build's built-in bundle is no longer a patch base. `findNativeBuild(scope, { builtInOlderThan })` answers null for a sandbox scope without a read, so a deploy to a `sandbox-*` channel makes no patch from a sandbox build, and the CLI also passes over a sandbox build that an older server answers. Core refuses a new patch from a sandbox build's built-in bundle, in `updateBundle` and in a deploy's new bundles, with a 400 (one read of each new patch's base; a deploy without patches reads nothing more). Patches already stored stay.

  `hot-updater patch --base-artifact-id` refuses a sandbox build's built-in bundle in one line before it makes the patch, on any server: it pages the builds of the `sandbox-*` channels, where only sandbox builds register. When core refuses a patch, the CLI deletes the patch file it uploaded; any other failure, such as a lost answer after the server stored the patch, keeps the file.

  The Console names no patch base on a sandbox build's page and reads none: its Built-in bundle card says deploys make no patches from it, the Patches card's empty state says the same, and a release on a sandbox channel shows no native build. The Console no longer shows the `npx hot-updater testflight` command on any IPA. A sandbox IPA also gets no TestFlight clause under its QR code, and its App Store export says only that it doesn't install from the page. A build already on TestFlight keeps its store state.

- a2f8017: Show a hint in bundle metadata when a git commit is present but `console.gitUrl` is not configured, with a link to the Git URL setup docs.
- b444c62: Download a native build without a Console session through a signed link.
  - A build's page creates a link, `/api/native-builds/<build id>/download?t=<token>`, that works for 30 days for that build only, and a script can `curl`. The Console signs it with a key derived from `BETTER_AUTH_SECRET` and stores nothing. An expired or changed link answers `403`; requests without a token still ask for the session, and a local console still asks for its own.
  - A valid link redirects to the storage's download URL. When the storage gives no URL a browser can fetch, including when it can't sign one, the Console streams the file through `storage.get`, which costs more: the docs say so.

- Updated dependencies [819ef19]
- Updated dependencies [657a6a0]
- Updated dependencies [ba720fd]
- Updated dependencies [39021d1]
- Updated dependencies [b54eddc]
- Updated dependencies [51c4afb]
- Updated dependencies [24fc70c]
- Updated dependencies [610f038]
- Updated dependencies [f7884ec]
- Updated dependencies [9851868]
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
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
- Updated dependencies [6d1b8f8]
- Updated dependencies [4c7a992]
- Updated dependencies [1ad0ebe]
- Updated dependencies [4f7650b]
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
- Updated dependencies [ee805d9]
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
  - @hot-updater/server@1.2.0
  - @hot-updater/bsdiff@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
- Updated dependencies [c7c9ec0]
  - @hot-updater/cli-tools@1.2.0-rc.65
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-core@1.2.0-rc.65
  - @hot-updater/server@1.2.0-rc.65
  - @hot-updater/bsdiff@1.2.0-rc.65

## 1.2.0-rc.64

### Patch Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- Updated dependencies [b70e4ef]
  - @hot-updater/cli-tools@1.2.0-rc.64
  - @hot-updater/plugin-core@1.2.0-rc.64
  - @hot-updater/protocol@1.2.0-rc.64
  - @hot-updater/server@1.2.0-rc.64
  - @hot-updater/bsdiff@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- a0f2997: Name a built-in bundle "Built-in bundle" with its app version, such as `Built-in bundle · 1.6.1 (63)`, instead of a piece of its ID, which tells none apart: on a native build's page, a release's native build link and patch base, Insights distribution, events, and installations. Its popover still shows the full built-in bundle ID, and a click copies it.
- fbf9bd9: Show a built-in bundle ID by its first 12 characters, its build time, since its last 12 are zeros in every native build, and keep the Unreachable badge's touch area off the ID copy button when it wraps under the ID on a phone.
- @hot-updater/bsdiff@1.2.0-rc.63
  - @hot-updater/cli-tools@1.2.0-rc.63
  - @hot-updater/protocol@1.2.0-rc.63
  - @hot-updater/server@1.2.0-rc.63
  - @hot-updater/plugin-core@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- 08292a0: Every release, artifact, and install ID in the Console now shows as its last 12 characters, the way the Bundles table's ID column does: `v14 <ID tail>` on phone cards, Insights, Served now, pickers, and chart tooltips, and the tail alone for a release without a label, which no longer shows its full ID. Artifact IDs (the "Patch artifacts from this base" panel, the Built-in bundle card, a native build's patches, the release sheet's diagnostics) and the bundles in Insights' event and installation history use the same tail: hovering or focusing it shows the full ID, and a click copies it; an artifact's popover says it is an artifact ID. Install IDs in event rows, installation history, matching installations, failure reports, and an HTTP response's context use the same tail, with a popover that says Install ID, instead of a shortened pill or the full ID. The Bundles table gives the expand chevron a column of its own, so the Label and ID headers sit over their values and an unreachable-bundles fold lines up with the rows.
- @hot-updater/bsdiff@1.2.0-rc.62
  - @hot-updater/cli-tools@1.2.0-rc.62
  - @hot-updater/protocol@1.2.0-rc.62
  - @hot-updater/server@1.2.0-rc.62
  - @hot-updater/plugin-core@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- bb3ebf7: The Bundles table shows a release's label and its ID in their own columns, Label then ID, so `v14` no longer reads as part of the ID. The ID column shows the ID's last 12 characters, a UUID's last group, for every release, labeled or not, followed by the row's badges: hovering or focusing it shows the full ID, and a click copies it. A release without a label yet shows a dash in the Label column that still opens it. The Bundle detail sheet gives the label and the ID their own rows the same way. Phone cards, Insights, and the other screens keep `v14 <ID tail>`.
- @hot-updater/bsdiff@1.2.0-rc.61
  - @hot-updater/cli-tools@1.2.0-rc.61
  - @hot-updater/protocol@1.2.0-rc.61
  - @hot-updater/server@1.2.0-rc.61
  - @hot-updater/plugin-core@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.60
  - @hot-updater/cli-tools@1.2.0-rc.60
  - @hot-updater/protocol@1.2.0-rc.60
  - @hot-updater/server@1.2.0-rc.60
  - @hot-updater/plugin-core@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- Updated dependencies [ef2db86]
  - @hot-updater/plugin-core@1.2.0-rc.59
  - @hot-updater/server@1.2.0-rc.59
  - @hot-updater/cli-tools@1.2.0-rc.59
  - @hot-updater/bsdiff@1.2.0-rc.59
  - @hot-updater/protocol@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- 3ed0a52: fix(console,cli): show release IDs as bundle IDs and name artifacts as artifacts

  A bundle ID is a release's ID, the one `getBundleId()` returns and `bundle show` takes. A few Console and CLI surfaces showed an artifact's ID as a bundle instead.
  - Console: a native build's **Patches from this build** names and dates each target by the release serving it, its label and release ID, and shows a target its scope no longer serves as "Artifact" with its ID. **Served now**'s Created column dates a release by the release, so a promoted release shows when it was promoted.
  - Console: the Bundles list's artifact filter is `?artifactId=`; `?bundleId=` is no longer read. The manifest download moved to `/api/artifacts/:artifactId/download`.
  - CLI: `native-build mark` names the OTA missing a patch by its label and release ID. Its `--json` `missingPatch` holds `releaseId`, `label`, `artifactId`, and `command`, in place of `bundleId`.
  - CLI: `patch`, `deploy`, and `storage prune` call an artifact an artifact in their messages.

- 58ac8ef: fix(console): fit the Insights compared-bundles table on phones

  On a phone, Release health's compared-bundles table left its Bundle column about 50 px wide: a release's label and ID tail ran past the cell, and "Deployed" broke mid-word. When the card is narrower than the table needs, each compared bundle now shows as a row of its own, with its label, badges, and deployment on top and its counts underneath, each named as in the table. Wider cards keep the table as it was.

- db95c49: Console: a labeled release reads `vN` and the last 6 characters of its ID in one size, without a dot. Hovering or focusing the ID shows the full ID, and a click, Enter or tap copies it. Advanced artifact diagnostics label the base and target artifacts by the releases that serve them.
- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- Updated dependencies [7709b2b]
- Updated dependencies [e7ae1dc]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0-rc.58
  - @hot-updater/server@1.2.0-rc.58
  - @hot-updater/cli-tools@1.2.0-rc.58
  - @hot-updater/plugin-core@1.2.0-rc.58
  - @hot-updater/bsdiff@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- af7fd2e: fix(console): keep a release's label and ID tail clear of the badges beside it on a phone

  On a narrow screen, a labeled release's `v12 · <ID tail>` ran under the badge next to it: "Promoted" and "Unreachable" on a Bundles card, and "Disabled" in the Insights bundle table. Those badges now move under the label when the row has no room for both, so the label, all 12 characters of the tail, and each badge stay readable and tappable.

- Updated dependencies [4f7650b]
  - @hot-updater/server@1.2.0-rc.57
  - @hot-updater/cli-tools@1.2.0-rc.57
  - @hot-updater/bsdiff@1.2.0-rc.57
  - @hot-updater/protocol@1.2.0-rc.57
  - @hot-updater/plugin-core@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.56
  - @hot-updater/cli-tools@1.2.0-rc.56
  - @hot-updater/protocol@1.2.0-rc.56
  - @hot-updater/server@1.2.0-rc.56
  - @hot-updater/plugin-core@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- a45d8b7: fix(console): name a labeled release `v12 · <ID tail>` instead of its label beside the full ID

  A labeled release now shows its label, then the last 12 characters of its ID, in the Bundles table, the bundle detail sheet, the Insights release picker, release lists, crash alert, rollback dialog, and chart tooltip, and the native build's Served now card. The whole ID stays in the text, clipped to its tail: hovering shows it, screen readers read it, and selecting the whole ID copies all of it. A release without a label still shows its full ID.

- @hot-updater/bsdiff@1.2.0-rc.55
  - @hot-updater/cli-tools@1.2.0-rc.55
  - @hot-updater/protocol@1.2.0-rc.55
  - @hot-updater/server@1.2.0-rc.55
  - @hot-updater/plugin-core@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.54
  - @hot-updater/cli-tools@1.2.0-rc.54
  - @hot-updater/protocol@1.2.0-rc.54
  - @hot-updater/server@1.2.0-rc.54
  - @hot-updater/plugin-core@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.53
  - @hot-updater/cli-tools@1.2.0-rc.53
  - @hot-updater/protocol@1.2.0-rc.53
  - @hot-updater/server@1.2.0-rc.53
  - @hot-updater/plugin-core@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- Updated dependencies [610f038]
- Updated dependencies [f35618e]
  - @hot-updater/plugin-core@1.2.0-rc.52
  - @hot-updater/server@1.2.0-rc.52
  - @hot-updater/cli-tools@1.2.0-rc.52
  - @hot-updater/bsdiff@1.2.0-rc.52
  - @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- 9cd69e9: feat(console): the Console names each bundle by its label, and each native build by its version and build number.
  - A bundle's label, such as `v12`, goes before its ID in the Bundles list and detail sheet, Insights, and a native build's **Served now**. Release health's **Add a bundle** finds a bundle by its label too, and a promotion's toast names the label the bundle took in its target channel.
  - A native build shows as the stores show it, such as `1.7.0 (66)`: the store's version and build number once a store took it, else the artifact's. The Native builds list, its cards, and a build's page show it, `native-build find`, `download`, `install`, and `delete` print it as a `Build` row, and a pull request preview's comment names it on each install line and in **Builds**.

- Updated dependencies [4c7a992]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
  - @hot-updater/server@1.2.0-rc.51
  - @hot-updater/protocol@1.2.0-rc.51
  - @hot-updater/plugin-core@1.2.0-rc.51
  - @hot-updater/cli-tools@1.2.0-rc.51
  - @hot-updater/bsdiff@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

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

- f7884ec: fix(insights): the Console's update failures view reads at most 20 breakdown rows from each hour of its period, however many failures a client reports.
  - The view read every breakdown row of its period. Each row is one release, stage, reason and detail of an hour, and a detail carries the storage error code a client reports. So anyone with the app's API key could add rows that every view of the channel then read.
  - The view now reads newest first. An hour that holds more than 20 rows is read no further, and the read goes on from the hour before it. A real channel holds a handful of rows an hour, and an incident across several releases and error codes still fits. A day reads at most 480 rows, and 30 days 14,400.
  - Such an hour is listed in the new `cappedHours`, and the view's coverage is partial. Its failures count only in part, so the Console marks the failure counts and the attempt failure rate "≥", and the card Partial. Every other hour counts every failure, and downloads and installations count in full. "All platforms" keeps either platform's capped hours.
  - `setupReadBudgetTestSuite` pins the bound on every adapter with a flooded channel of its own, its rows on all 8 shards.

- a2f8017: Show the `console.gitUrl` setup hint in the git commit hash's tooltip instead of a separate info icon, and keep it readable and open on click.
- a2f8017: Show a hint in bundle metadata when a git commit is present but `console.gitUrl` is not configured, with a link to the Git URL setup docs.
- Updated dependencies [24fc70c]
- Updated dependencies [f7884ec]
- Updated dependencies [9851868]
- Updated dependencies [21cf534]
- Updated dependencies [36e1f23]
- Updated dependencies [d840def]
- Updated dependencies [ee805d9]
  - @hot-updater/plugin-core@1.2.0-rc.50
  - @hot-updater/server@1.2.0-rc.50
  - @hot-updater/cli-tools@1.2.0-rc.50
  - @hot-updater/bsdiff@1.2.0-rc.50
  - @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- Updated dependencies [c0e1572]
  - @hot-updater/cli-tools@1.2.0-rc.49
  - @hot-updater/bsdiff@1.2.0-rc.49
  - @hot-updater/protocol@1.2.0-rc.49
  - @hot-updater/server@1.2.0-rc.49
  - @hot-updater/plugin-core@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.48
  - @hot-updater/cli-tools@1.2.0-rc.48
  - @hot-updater/protocol@1.2.0-rc.48
  - @hot-updater/server@1.2.0-rc.48
  - @hot-updater/plugin-core@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- Updated dependencies [a699856]
  - @hot-updater/cli-tools@1.2.0-rc.47
  - @hot-updater/bsdiff@1.2.0-rc.47
  - @hot-updater/protocol@1.2.0-rc.47
  - @hot-updater/server@1.2.0-rc.47
  - @hot-updater/plugin-core@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.46
  - @hot-updater/cli-tools@1.2.0-rc.46
  - @hot-updater/protocol@1.2.0-rc.46
  - @hot-updater/server@1.2.0-rc.46
  - @hot-updater/plugin-core@1.2.0-rc.46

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
  - @hot-updater/server@1.2.0-rc.45
  - @hot-updater/cli-tools@1.2.0-rc.45
  - @hot-updater/bsdiff@1.2.0-rc.45
  - @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
  - @hot-updater/plugin-core@1.2.0-rc.44
  - @hot-updater/cli-tools@1.2.0-rc.44
  - @hot-updater/server@1.2.0-rc.44
  - @hot-updater/bsdiff@1.2.0-rc.44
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
  - @hot-updater/server@1.2.0-rc.43
  - @hot-updater/cli-tools@1.2.0-rc.43
  - @hot-updater/bsdiff@1.2.0-rc.43
  - @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.42
  - @hot-updater/cli-tools@1.2.0-rc.42
  - @hot-updater/protocol@1.2.0-rc.42
  - @hot-updater/server@1.2.0-rc.42
  - @hot-updater/plugin-core@1.2.0-rc.42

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

- fa428de: Bundles and Native builds now pick a channel with the same searchable channel list as Insights. Type a channel name such as `pr-134` to narrow the list, and press Enter to open it. Both pages still open on production and keep "All channels" as a choice. The list opens at its first item, shows long channel names in full, and on phones has 44 px rows and a 16 px search field.
- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41
  - @hot-updater/plugin-core@1.2.0-rc.41
  - @hot-updater/server@1.2.0-rc.41
  - @hot-updater/cli-tools@1.2.0-rc.41
  - @hot-updater/bsdiff@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- 5d7d5cf: Outline links draw their border again. Links styled as buttons, such as a native build's Download, the empty Native builds table's "Show all native builds", and the pagers' Previous and Next, took the button classes without merging them, so the base's transparent border won over the outline's and an outline link looked like a ghost one. The button classes are now merged wherever they're used, so a link looks like a button of the same variant, and a link's own classes, such as its height or width, override the button's.
- @hot-updater/bsdiff@1.2.0-rc.40
  - @hot-updater/cli-tools@1.2.0-rc.40
  - @hot-updater/protocol@1.2.0-rc.40
  - @hot-updater/server@1.2.0-rc.40
  - @hot-updater/plugin-core@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- 49c27c7: A native build's page shows how it installs before its file. The Native builds table drops its Download button from every row; a row still opens the build's page. A build a store took leads its Install card with the store's badge, the same one the table shows, then one sentence on who gets it, and no longer links to the App Store Connect or Play Console home page; the Built-in bundle card drops its Store row, which said the same. An IPA's download is a ghost button, since a computer's browser installs nothing from it, while an APK, an AAB, and a simulator app keep their outline Download button.
- @hot-updater/bsdiff@1.2.0-rc.39
  - @hot-updater/cli-tools@1.2.0-rc.39
  - @hot-updater/protocol@1.2.0-rc.39
  - @hot-updater/server@1.2.0-rc.39
  - @hot-updater/plugin-core@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- d367d76: On a phone, a dropdown's scroll arrows no longer sit over an option. Since rc.37's 44 px rows, a dropdown that scrolls, such as Native builds' Channel or Promote's Target Channel, opened with an arrow over an option's center, so tapping "All channels" scrolled the list instead of choosing it. Below md, a dropdown now opens below its trigger, showing the list from its first option and scrolled to the chosen one, and has no scroll arrows; a swipe, the wheel, or the keyboard scrolls it. Promote's Target Channel list also takes the height a phone has. Desktop dropdowns are unchanged.
- @hot-updater/bsdiff@1.2.0-rc.38
  - @hot-updater/cli-tools@1.2.0-rc.38
  - @hot-updater/protocol@1.2.0-rc.38
  - @hot-updater/server@1.2.0-rc.38
  - @hot-updater/plugin-core@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- 305e598: The Console's channel filters now read "All channels" on Bundles and Native builds alike. A build page's "Native builds" link goes back to the list of the build's own channel, where its row is, instead of the production list; while the build loads, can't be read, or isn't found, it goes to every channel's list. On a phone, every dropdown option is a 44 px row. A dropdown is as wide as its longest option, within the screen, so a long channel name shows whole instead of being cut off at the popup's edge.
- @hot-updater/bsdiff@1.2.0-rc.37
  - @hot-updater/cli-tools@1.2.0-rc.37
  - @hot-updater/protocol@1.2.0-rc.37
  - @hot-updater/server@1.2.0-rc.37
  - @hot-updater/plugin-core@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- 37ddafa: Bundles and Native builds now open on the `production` channel, as Insights does, instead of mixing every channel. Bundles opens on production's iOS bundles, because the bundle list filters by a channel and a platform together. A project without a `production` channel still opens on all channels. "All channels" stays in the channel filter, and choosing it adds `channels=all` to the URL, so a link or a refresh keeps it. Links that name a channel, bundle, scope, or release land where they did, and a link to one release still shows every channel's list. The page reads the channel list it already loaded before it reads bundles or builds, so it never reads every channel on the way to production.
- @hot-updater/bsdiff@1.2.0-rc.36
  - @hot-updater/cli-tools@1.2.0-rc.36
  - @hot-updater/protocol@1.2.0-rc.36
  - @hot-updater/server@1.2.0-rc.36
  - @hot-updater/plugin-core@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- f1f0d01: A sandbox build's built-in bundle is no longer a patch base. `findNativeBuild(scope, { builtInOlderThan })` answers null for a sandbox scope without a read, so a deploy to a `sandbox-*` channel makes no patch from a sandbox build, and the CLI also passes over a sandbox build that an older server answers. Core refuses a new patch from a sandbox build's built-in bundle, in `updateBundle` and in a deploy's new bundles, with a 400 (one read of each new patch's base; a deploy without patches reads nothing more). Patches already stored stay.

  `hot-updater patch --base-artifact-id` refuses a sandbox build's built-in bundle in one line before it makes the patch, on any server: it pages the builds of the `sandbox-*` channels, where only sandbox builds register. When core refuses a patch, the CLI deletes the patch file it uploaded; any other failure, such as a lost answer after the server stored the patch, keeps the file.

  The Console names no patch base on a sandbox build's page and reads none: its Built-in bundle card says deploys make no patches from it, the Patches card's empty state says the same, and a release on a sandbox channel shows no native build. The Console no longer shows the `npx hot-updater testflight` command on any IPA. A sandbox IPA also gets no TestFlight clause under its QR code, and its App Store export says only that it doesn't install from the page. A build already on TestFlight keeps its store state.

- Updated dependencies [f1f0d01]
  - @hot-updater/server@1.2.0-rc.35
  - @hot-updater/plugin-core@1.2.0-rc.35
  - @hot-updater/cli-tools@1.2.0-rc.35
  - @hot-updater/bsdiff@1.2.0-rc.35
  - @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- 69a9364: On a phone, a switch's tap area is now a full 44 × 44 px. It measured 40 × 40, because the enlarged area sits inside the switch's 2 px border.
- @hot-updater/bsdiff@1.2.0-rc.34
  - @hot-updater/cli-tools@1.2.0-rc.34
  - @hot-updater/protocol@1.2.0-rc.34
  - @hot-updater/server@1.2.0-rc.34
  - @hot-updater/plugin-core@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- bd0d2bf: An iPhone whose script storage Safari wiped, which ITP does after a week away, now takes its identity from its 30-day device cookie. It no longer asks for the profile again. The remaining touch targets under 44 px at phone width are fixed: period and chart tabs, API key Revoke, channel filters, the bundle picker, and the error report sheet's actions.
- @hot-updater/bsdiff@1.2.0-rc.33
  - @hot-updater/cli-tools@1.2.0-rc.33
  - @hot-updater/protocol@1.2.0-rc.33
  - @hot-updater/server@1.2.0-rc.33
  - @hot-updater/plugin-core@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- 919ebd4: The iOS devices page keeps this iPhone's actions in one place. The Register card shows the iPhone's state only. Its row in the list carries Approve and the other actions, with a quiet "This iPhone" tag.

  Console dialogs no longer show a CLI command that does the same thing as the button.

  An iPhone that proved its UDID with the profile once keeps a 30-day HttpOnly, SameSite=Strict cookie, scoped to the device routes. With it, the same signed-in person can request that iPhone again, for example after it was removed, without installing the profile. The cookie is cleared on sign-out.

  Every Console route now works better on a phone:
  - Inputs use 16 px text, so iOS doesn't zoom in on focus.
  - Dialog, sheet, sidebar, and page actions are 44 px tall.
  - Dialogs stay within the dynamic viewport.

- @hot-updater/bsdiff@1.2.0-rc.32
  - @hot-updater/cli-tools@1.2.0-rc.32
  - @hot-updater/protocol@1.2.0-rc.32
  - @hot-updater/server@1.2.0-rc.32
  - @hot-updater/plugin-core@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- 360045c: On an iPhone, the iOS devices page now shows this iPhone's registry state (requested, approved, registered, or Apple's refusal) once its profile has answered, in place of the Install profile form. This holds after a reload, in a new tab, and when Safari returns to the tab already open. An approver can approve it from the card. The page also scrolls on a phone again: the device list no longer shrinks to the height left under the Register card and gets cut off.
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
  - @hot-updater/server@1.2.0-rc.31
  - @hot-updater/protocol@1.2.0-rc.31
  - @hot-updater/cli-tools@1.2.0-rc.31
  - @hot-updater/bsdiff@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- 7a57108: On the iOS devices page, Apple's refusal reason now wraps to at most two lines in a narrow column, with the full text on hover. A long reason no longer widens the table past its frame at 1280 px or pushes every row's actions out of view.
- @hot-updater/bsdiff@1.2.0-rc.30
  - @hot-updater/cli-tools@1.2.0-rc.30
  - @hot-updater/protocol@1.2.0-rc.30
  - @hot-updater/server@1.2.0-rc.30
  - @hot-updater/plugin-core@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- 6c6f07c: Console design fixes from the rc.28 review.
  - **Install card on an iPhone.** Apple's refusal and a check that couldn't start show as the card's error, each with one next step. The computer's install options sit under "Other ways to install".
  - **iOS devices page.**
    - Apple's refusal shows an "Apple refused" badge.
    - CLI-added devices are named "Added from a terminal".
    - The Approve dialog shows the full UDID.
    - The Remove dialog is shorter.
  - **Native builds.** "Older" sits beside the kind, as Bundles shows "Unreachable".
  - **Folded rows.** Folded rows on both tables are shaded more visibly, and light channel badges are slightly darker, so the rows keep AA contrast.
  - **Page footer.** It counts what the page folds, such as "20 builds, newest first · 6 older folded".
  - **IPA device list.** An unnamed device shows as "Unknown device" over its masked UDID, with the full UDID copyable.
  - **Elsewhere.** A fold that fails names its rows, every spinner respects reduced motion, and empty values use one glyph.

- @hot-updater/bsdiff@1.2.0-rc.29
  - @hot-updater/cli-tools@1.2.0-rc.29
  - @hot-updater/protocol@1.2.0-rc.29
  - @hot-updater/server@1.2.0-rc.29
  - @hot-updater/plugin-core@1.2.0-rc.29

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
  - @hot-updater/server@1.2.0-rc.28
  - @hot-updater/protocol@1.2.0-rc.28
  - @hot-updater/cli-tools@1.2.0-rc.28
  - @hot-updater/bsdiff@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- dbf78b0: Bundle tar 7.5.22 and workspace-tools 0.42.3 (js-yaml 4.3.2), leave out workspace-tools' lockfile parsers and their minimatch 3.0.4 copy, and regenerate the `inlinedDependencies` field on every build so it lists what dist bundles.
- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
  - @hot-updater/cli-tools@1.2.0-rc.27
  - @hot-updater/bsdiff@1.2.0-rc.27
  - @hot-updater/protocol@1.2.0-rc.27
  - @hot-updater/server@1.2.0-rc.27
  - @hot-updater/plugin-core@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- f6bf745: The build's page on an iPhone keeps the ID the profile passed back when React runs its effects twice, and the Console renders in a browser that keeps nothing in `localStorage`. "Install the profile again" uses the secondary button, which reads as a button in light mode.
- 73f0eaa: The build's page on an iPhone offers **Install profile** until the iPhone has sent its UDID, then **Install**. The profile is named "Hot Updater Device Profile", and after it installs, Safari goes straight back to the build's page. "Install anyway" is gone: an iPhone the IPA doesn't list gets the command for a maintainer.
- Updated dependencies [acd3794]
- Updated dependencies [f424a4e]
- Updated dependencies [a402c84]
  - @hot-updater/cli-tools@1.2.0-rc.26
  - @hot-updater/protocol@1.2.0-rc.26
  - @hot-updater/server@1.2.0-rc.26
  - @hot-updater/plugin-core@1.2.0-rc.26
  - @hot-updater/bsdiff@1.2.0-rc.26

## 1.2.0-rc.25

### Minor Changes

- 740048a: The preview comment works in two steps: install the app, then, on a sandbox build, scan the QR code that opens the pull request.
  - Each platform's native build gets one line of install links: Download APK, Install on iPhone, or its own store's link and state, then Details. Native builds have no QR code. Build IDs, fingerprints, and bundles move into a collapsed Builds table.
  - The sandbox link's QR code is the only QR code. The action draws it and commits it to the repository's `hot-updater-preview` branch, so a Console on a VPN or Tailscale gets one too. The workflow needs `permissions: contents: write`; without it, the action writes the comment with the link and no QR code, then fails with the permission to add. With `comment: false`, it writes none.
  - "Scan" appears only above a QR code.
  - The project's CLI and its builds no longer get the action's GitHub token.

### Patch Changes

- cdac8d7: Show the Native builds "Sandbox" tag beside the artifact kind, as a muted tinted tag in the same style as the channel badge, so a sandbox build's row is as tall as any other and the tag reads quieter than the kind it qualifies. The "Store build" mark and the store submission badge use the same muted style, on the table, the mobile cards, and the build page.
- 0d8a448: Select Google Play closed, open, or production tracks, optionally use staged rollout, and promote builds with a recorded Play submission without uploading them again. Keep sandbox submissions on internal testing.

  Keep release-action OTA updates working after promotion and allow reruns with an explicit `--rollout` to update or complete public-track rollouts. Skip implicit reruns and downward promotions, and preserve release metadata when updating a rollout.

  Upgrade a self-hosted server and Console before the CLI: older RC servers reject the new destinations with HTTP 400 after Play has released the build, and older RC Consoles crash on the new `submitted_to` labels.

- Updated dependencies [a2d057c]
- Updated dependencies [0d8a448]
- Updated dependencies [211e584]
- Updated dependencies [5427f56]
  - @hot-updater/cli-tools@1.2.0-rc.25
  - @hot-updater/server@1.2.0-rc.25
  - @hot-updater/plugin-core@1.2.0-rc.25
  - @hot-updater/protocol@1.2.0-rc.25
  - @hot-updater/bsdiff@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- Updated dependencies [69225c7]
  - @hot-updater/cli-tools@1.2.0-rc.24
  - @hot-updater/bsdiff@1.2.0-rc.24
  - @hot-updater/protocol@1.2.0-rc.24
  - @hot-updater/server@1.2.0-rc.24
  - @hot-updater/plugin-core@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- 6d1b0c6: Stop telling a sandbox APK's installer to build with `sandbox: true`, and give `native-build mark`'s sandbox refusal a next step.
  - The Console's Install card for a sandbox `.apk` says its `.sandbox` ID installs it beside a Play copy, instead of the signing-key advice that ends in "build with sandbox: true". A normal APK's card is unchanged.
  - `native-build mark` on a sandbox build now says to mark a build of a scheme without `sandbox: true`, and prints `npx hot-updater native-build find -p <platform> -s <scheme>` on its own line to find one. `--json` still reports `reason: "sandbox_build"`.

- @hot-updater/bsdiff@1.2.0-rc.23
  - @hot-updater/cli-tools@1.2.0-rc.23
  - @hot-updater/protocol@1.2.0-rc.23
  - @hot-updater/server@1.2.0-rc.23
  - @hot-updater/plugin-core@1.2.0-rc.23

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
  - @hot-updater/server@1.2.0-rc.22
  - @hot-updater/cli-tools@1.2.0-rc.22
  - @hot-updater/bsdiff@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.21
  - @hot-updater/cli-tools@1.2.0-rc.21
  - @hot-updater/protocol@1.2.0-rc.21
  - @hot-updater/server@1.2.0-rc.21
  - @hot-updater/plugin-core@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- Updated dependencies [1e72e05]
  - @hot-updater/plugin-core@1.2.0-rc.20
  - @hot-updater/cli-tools@1.2.0-rc.20
  - @hot-updater/server@1.2.0-rc.20
  - @hot-updater/bsdiff@1.2.0-rc.20
  - @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.19
  - @hot-updater/cli-tools@1.2.0-rc.19
  - @hot-updater/protocol@1.2.0-rc.19
  - @hot-updater/server@1.2.0-rc.19
  - @hot-updater/plugin-core@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- Updated dependencies [42f5b23]
  - @hot-updater/plugin-core@1.2.0-rc.18
  - @hot-updater/cli-tools@1.2.0-rc.18
  - @hot-updater/server@1.2.0-rc.18
  - @hot-updater/bsdiff@1.2.0-rc.18
  - @hot-updater/protocol@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- Updated dependencies [a8da20c]
- Updated dependencies [e9edd9f]
  - @hot-updater/cli-tools@1.2.0-rc.17
  - @hot-updater/bsdiff@1.2.0-rc.17
  - @hot-updater/protocol@1.2.0-rc.17
  - @hot-updater/server@1.2.0-rc.17
  - @hot-updater/plugin-core@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- Updated dependencies [29bc1e6]
  - @hot-updater/cli-tools@1.2.0-rc.16
  - @hot-updater/bsdiff@1.2.0-rc.16
  - @hot-updater/protocol@1.2.0-rc.16
  - @hot-updater/server@1.2.0-rc.16
  - @hot-updater/plugin-core@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- Updated dependencies [effac38]
  - @hot-updater/cli-tools@1.2.0-rc.15
  - @hot-updater/bsdiff@1.2.0-rc.15
  - @hot-updater/protocol@1.2.0-rc.15
  - @hot-updater/server@1.2.0-rc.15
  - @hot-updater/plugin-core@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- 5e00b33: The Console's Channels dialog lists each channel by its name only. It no longer prints the channel's internal id (such as `channel:cHJvZHVjdGlvbg`) under the name.
- b931240: The Console's Native builds page lists builds in a column table like the Bundles page's, one kind of value per column: Artifact, Channel, Platform, Build, Target, Build key, Store, Size, and Created, with the built-in bundle and commit on the build's page. Target shows what OTAs target as the Bundles Target column shows it (the fingerprint, or the app version), and Build key shows the native build key of the build's inputs. The store badge's tooltip says when the build was submitted. Both tables share one shell and their cells, and a narrow screen shows each build as a card. A build's page shows the same Target, Build key, and Build.

  Channel badges take their colors from the theme's `channel-*` tokens, with AA contrast in light and dark, and table headers read at AA contrast.

  Native builds and Bundles page with the same Newest, Previous, and Next links, open a row from the keyboard the same way, show when an item was created as relative time with the exact time on hover (and under it on a card), and say what fills an empty list with an icon, a title, and the action that fills it. A Bundles card shows its target as the table's pill, and a native build's built-in bundle shows as a bundle ID does.

  The Native builds list fits a 1440 px window with the sidebar open: the artifact column names the kind (`IPA`, `APK`, `AAB`, `Simulator app`) beside Platform, the store build mark sits under the store badge, and the build key shows past its `nbk1:` prefix, shortened as a fingerprint is.

  On a phone, both lists show compact cards, a few to a screen, and every control, page button, filter, and copyable value takes a 44 px tap.

- 56fb167: Fix findings from the 1.2.0-rc.13 QA.
  - `native-build mark --json` prints `{ "id", "marked": false, "reason" }` (`"cleared"` with `--clear`) when it refuses the build, with `reason` `not_found` for an ID no build has or `sandbox_channel`, and still exits with code 1. It printed nothing on stdout.
  - `bundle update`, `enable`, `disable`, `delete` and `promote` end a refusal, such as an ID no bundle has or deleting an enabled bundle, with its message and no stack trace, and under `--json` print `{ "id", "updated" | "deleted": false, "reason" }` (`promote` has no `--json`). Given an Artifact ID, such as the one `native-build mark` and `patch -b` print, they name the bundle ID to use.
  - `deploy` no longer warns "Partial update skipped" for a patch base whose Hermes bundle is unchanged: no patch is needed, and the step reports `Skipped (Hermes bundle unchanged)`.
  - `doctor` keeps Google Play check details in one column, and puts the detail of a long application ID on the line under it.
  - The Console's native build page names the build new deploys patch from by app version and build number, such as `iOS 1.7.0 (66)`, as the CLI does.

- Updated dependencies [cc31804]
  - @hot-updater/cli-tools@1.2.0-rc.14
  - @hot-updater/bsdiff@1.2.0-rc.14
  - @hot-updater/protocol@1.2.0-rc.14
  - @hot-updater/server@1.2.0-rc.14
  - @hot-updater/plugin-core@1.2.0-rc.14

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

- 818c27d: The preview action works with a sandbox scheme. It finds the sandbox build by fingerprint on `sandbox-<scheme>`, builds only when there's none, deploys the pull request's bundle to its own channel, and comments the install link and a QR code of the sandbox link.
  - `android-fallback-scheme` and `ios-fallback-scheme` name a normal scheme to build on the pull request's channel when its native code differs from every sandbox build. Without one, the action builds a new sandbox build.
  - `android-sandbox-link` and `ios-sandbox-link` are new outputs. A user with no sandbox scheme gets the same comment and outputs.
  - `native-build find --json` adds `sandbox`, for a sandbox scheme only: `appId` and `otherBuilds`.
  - The Console serves `/_hot-updater/native-builds/preview-qr`, which takes a link's app ID, channel and fingerprint, reads nothing, and only ever holds a sandbox link.

- a1ae453: Preview a pull request through TestFlight internal testing or Google Play's internal track, with the preview action's `ios-submit: testflight` and `android-submit: play-internal` on a sandbox scheme. Nothing changes for a preview that sets neither.
  - The store build lives on the sandbox scheme's channel, so pull requests with the same fingerprint share it, with no new upload. The bundle deploys to the pull request's channel.
  - The comment shows the store's link and state in place of **Download**. New outputs: `android-store-url`, `ios-store-url`, `android-store-state`, `ios-store-state`, and `store` in `previews`.
  - `native-build find --store-status` asks the store for a submitted build's state. A TestFlight build near its expiry, or a Google Play build a newer release replaced, gets a new build.
  - `native-build ios --testflight-group <name> --what-to-test <text>` adds a sandbox build to an internal TestFlight group and sets its What to Test. An external group stops the build before it starts. `native-build testflight-group <id> <group> --scheme <scheme>` adds a sandbox build already on TestFlight to an internal group, as a reused preview does.
  - A sandbox `.aab`'s version code follows Google Play, as a sandbox `.ipa`'s build number follows App Store Connect, and a cached sandbox build the store may already hold gets a new number.
  - The Console's Install card leads with the store for a build a store took, in place of its QR code.

### Patch Changes

- cf8b1fa: Install an APK on a phone from a build's signed link.
  - A build's page creates its signed link when it opens. The QR code, the download button and the link to copy all use it, so a phone without a Console session goes straight to the download. "Create a link without sign-in" is gone.
  - The page no longer reads the download URL every 30 seconds. A Console that can't sign, such as a local `hot-updater console`, shows the storage's URL in the QR code, read when the page opens and when someone comes back to it.
  - A streamed `.apk` always answers `content-type: application/vnd.android.package-archive`, and a streamed build's `content-disposition` also has a plain `filename` for clients that don't read `filename*`.
  - The Install card says what Android needs: the browser's "Install unknown apps" permission, and that an install over the same package signed with another key fails.
  - An APK on an emulator or over USB shows `native-build install` in place of the `adb install` command.

- ad99046: Install an ad hoc IPA on an iPhone from the Console, and register iPhones from the CLI.
  - A build's page on an iPhone checks whether the IPA includes that phone, reading its `Info.plist` and provisioning profiles from storage with HTTP Range requests. It offers "Check this iPhone", then "Install" or "Not in this build", with "Install anyway" second. A storage that answers Range with the whole file shows "Installation details unavailable", and nothing downloads.
  - "Check this iPhone" installs a UDID-only profile. The phone lands on a page, which takes no session and reads nothing, with its UDID, one command to send a maintainer, and a copy button. The UDID stays in the phone's `localStorage`.
  - Install opens `itms-services` on `/_hot-updater/native-builds/{id}/manifest.plist?t=`, which verifies its download token before any read and mints nothing. An Install link lasts about an hour.
  - `native-build devices add --udid <UDID> --name <name>` (`--udid` repeats) registers iPhones in App Store Connect, each at most once, and `native-build devices list` reads them back. The Console never holds an Apple key.
  - `native-build ios` prints how many devices the `.ipa` lists, and with `--udid` whether each is included. A sandbox scheme can export with `release-testing`.
  - A pull request preview's QR code of an IPA holds the build's page, through `/_hot-updater/native-builds/qr?target=page`, which stays anonymous and reads nothing.
  - `@hot-updater/protocol/native-artifact` adds `readIpaInstallInfo`, `readProfileServiceUdid` and `normalizeIosUdid`. Its plist parser now reads crafted XML in linear time.
  - An ad hoc export in CI signs in the build's own keychain, and only its development certificates are revoked.
  - An iOS build's output and cache hold only the `.ipa` of its export. Xcode's `Packaging.log`, which holds the API key's bearer token for 20 minutes, no longer reaches `.hot-updater/output`. Build logs mask any JSON Web Token.

- 64fe8d8: Download and install a tracked native build from the CLI.
  - `hot-updater native-build download <id> [-o path]` writes the artifact through the config's storage (`storage.get`), with no Console and no download URL.
  - `hot-updater native-build install <id> [--simulator <udid>] [--device <serial>]` downloads a simulator `.app` or `.apk`, installs it on a booted simulator or a connected Android device, and opens the app the artifact names, so a sandbox build's `.sandbox` application ID works the same way.
  - `native-build find --json` adds `downloadUrl`, the storage's `getDownloadUrl` result or `null`. Only a Console signs a signed link: the CLI doesn't hold its secret.
  - The Console's Install card shows `native-build install` for a simulator build, in place of the `xcrun simctl` commands.

- b444c62: Download a native build without a Console session through a signed link.
  - A build's page creates a link, `/api/native-builds/<build id>/download?t=<token>`, that works for 30 days for that build only, and a script can `curl`. The Console signs it with a key derived from `BETTER_AUTH_SECRET` and stores nothing. An expired or changed link answers `403`; requests without a token still ask for the session, and a local console still asks for its own.
  - A valid link redirects to the storage's download URL. When the storage gives no URL a browser can fetch, including when it can't sign one, the Console streams the file through `storage.get`, which costs more: the docs say so.

- Updated dependencies [b54eddc]
- Updated dependencies [ad99046]
- Updated dependencies [a5daa89]
- Updated dependencies [1e85609]
- Updated dependencies [20006f2]
- Updated dependencies [3d95e55]
- Updated dependencies [ef790db]
  - @hot-updater/plugin-core@1.2.0-rc.13
  - @hot-updater/server@1.2.0-rc.13
  - @hot-updater/cli-tools@1.2.0-rc.13
  - @hot-updater/protocol@1.2.0-rc.13
  - @hot-updater/bsdiff@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.12
  - @hot-updater/cli-tools@1.2.0-rc.12
  - @hot-updater/protocol@1.2.0-rc.12
  - @hot-updater/server@1.2.0-rc.12
  - @hot-updater/plugin-core@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- Updated dependencies [4c10736]
  - @hot-updater/cli-tools@1.2.0-rc.11
  - @hot-updater/bsdiff@1.2.0-rc.11
  - @hot-updater/protocol@1.2.0-rc.11
  - @hot-updater/server@1.2.0-rc.11
  - @hot-updater/plugin-core@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- Updated dependencies [41444fa]
- Updated dependencies [fd2aa7e]
  - @hot-updater/cli-tools@1.2.0-rc.10
  - @hot-updater/bsdiff@1.2.0-rc.10
  - @hot-updater/protocol@1.2.0-rc.10
  - @hot-updater/server@1.2.0-rc.10
  - @hot-updater/plugin-core@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- Updated dependencies [12ff126]
  - @hot-updater/cli-tools@1.2.0-rc.9
  - @hot-updater/bsdiff@1.2.0-rc.9
  - @hot-updater/protocol@1.2.0-rc.9
  - @hot-updater/server@1.2.0-rc.9
  - @hot-updater/plugin-core@1.2.0-rc.9

## 1.2.0-rc.8

### Patch Changes

- Updated dependencies [8a440e3]
- Updated dependencies [2e3f250]
- Updated dependencies [21cfeec]
- Updated dependencies [c463534]
- Updated dependencies [5358377]
  - @hot-updater/cli-tools@1.2.0-rc.8
  - @hot-updater/plugin-core@1.2.0-rc.8
  - @hot-updater/server@1.2.0-rc.8
  - @hot-updater/bsdiff@1.2.0-rc.8
  - @hot-updater/protocol@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- Updated dependencies [f3989de]
  - @hot-updater/cli-tools@1.2.0-rc.7
  - @hot-updater/bsdiff@1.2.0-rc.7
  - @hot-updater/protocol@1.2.0-rc.7
  - @hot-updater/server@1.2.0-rc.7
  - @hot-updater/plugin-core@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.6
  - @hot-updater/cli-tools@1.2.0-rc.6
  - @hot-updater/protocol@1.2.0-rc.6
  - @hot-updater/server@1.2.0-rc.6
  - @hot-updater/plugin-core@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- Updated dependencies [dd7db4b]
- Updated dependencies [709997a]
- Updated dependencies [5d4d977]
- Updated dependencies [2fd1c83]
  - @hot-updater/cli-tools@1.2.0-rc.5
  - @hot-updater/plugin-core@1.2.0-rc.5
  - @hot-updater/server@1.2.0-rc.5
  - @hot-updater/bsdiff@1.2.0-rc.5
  - @hot-updater/protocol@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- @hot-updater/bsdiff@1.2.0-rc.4
  - @hot-updater/cli-tools@1.2.0-rc.4
  - @hot-updater/protocol@1.2.0-rc.4
  - @hot-updater/server@1.2.0-rc.4
  - @hot-updater/plugin-core@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- Updated dependencies [3c00e7a]
  - @hot-updater/cli-tools@1.2.0-rc.3
  - @hot-updater/bsdiff@1.2.0-rc.3
  - @hot-updater/protocol@1.2.0-rc.3
  - @hot-updater/server@1.2.0-rc.3
  - @hot-updater/plugin-core@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- 76090c3: The Native builds tab's "Import a build" dialog is a title, one line ("Track an .ipa, .aab, .apk or .app built elsewhere as a patch base."), the command `npx hot-updater native-build import <file>` with its copy button, and the Import guide link. The empty state shows the same shorter command. The rest, such as `--channel`, is in the guide.
- @hot-updater/bsdiff@1.2.0-rc.2
  - @hot-updater/cli-tools@1.2.0-rc.2
  - @hot-updater/protocol@1.2.0-rc.2
  - @hot-updater/server@1.2.0-rc.2
  - @hot-updater/plugin-core@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- bcc239a: The Console's Install card says each thing about installing a native build once: the QR code's caption says what scanning gets, and the steps beside it add only another way, such as `adb`, `xcrun simctl`, Xcode or Apple Configurator, or the `testflight` and `google-play upload` commands. An AAB's card no longer says twice that it installs through Google Play or bundletool.

  A native build's Console download link, as a pull request preview's comment shows it, opened in a browser without a Console session, goes to the build's page to sign in, and sign-in returns to the download. The build's page names the download in `returnTo`, relative to the page, and sign-in takes it only on the Console's own origin; anything else returns to the page. A request that isn't a browser navigation still gets the 401.

  `hot-updater channel set <channel>` says per platform when it found no `AndroidManifest.xml` or `Info.plist` and wrote nothing, instead of a success line, and asks for a rebuild only when it wrote a file. In an Expo CNG project it says that builds take the channel from the `@hot-updater/expo` plugin's `channel` option in the project's `app.json` or `app.config.*`, which `expo prebuild` writes into the native files, and shows that option set to the channel given, not `production`.

- @hot-updater/bsdiff@1.2.0-rc.1
  - @hot-updater/cli-tools@1.2.0-rc.1
  - @hot-updater/protocol@1.2.0-rc.1
  - @hot-updater/server@1.2.0-rc.1
  - @hot-updater/plugin-core@1.2.0-rc.1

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

- 89cd5ce: `hot-updater doctor` reports a database whose schema is behind, and names the command that migrates it.
  - `hot-updater doctor` reads the database `hot-updater.config.ts` names through the schema fence, as the server does, and reports `SCHEMA_MIGRATION_PENDING` with each settings row a migration writes: after upgrading to a release whose schema changed, or after adding a plugin to `plugins`. It checks the release catalogs once the schema passes. A row newer than the CLI expects is `SCHEMA_NEWER_THAN_CLI`; a v0 database is `SCHEMA_NOT_MIGRATABLE`; and a plugin of your own whose stored version differs is `PLUGIN_SCHEMA_CHANGED`, left to its own migration. Doctor names no migration while any of these stands.
  - The managed D1 and Supabase schemas ship as one migration per release that changes them, starting with `0002_hot-updater_1.2.0.sql`, after the unchanged `0001_hot-updater_1.0.0.sql`. Each holds what the earlier ones do not create, with Supabase's apply RPC, its grants, and row-level security for new tables, then every settings row. `hot-updater init`, run again with its saved inputs, applies them.
  - The schema fence's errors send you to `npx hot-updater doctor`, which names the command for the database.
  - The Console shows a migration notice, with the settings and the command, instead of failing on every page while its database needs a migration.

- bcc6f20: Pull requests get previews from a GitHub Action, `gronxb/hot-updater/actions/preview`, which reads its credentials through the config's `secrets` adapter, the job's environment by default. Each pull request gets its own channel (`pr-<number>`), and native builds that embed it, so an installed build opens the pull request's bundle on its first launch. For each platform the action builds a native build, which Hot Updater tracks, only when the registry has none on the pull request's channel for the project's fingerprint, or app version, then deploys the pull request's bundle there. It keeps one comment on the pull request, edited on every push: each platform's download and page links in the Console's Native builds tab, whether the run built or reused the native build, the bundle, the QR code of an APK's download when the Console serves it under `console-url`, and the install commands for an emulator or simulator, with a "Preview by hot-updater" line that `credit: false` turns off. When the pull request closes, it deletes the channel with its bundles and its native builds. iOS previews a Simulator app on a macOS runner. When a native build fails, the action uploads the CLI's build log as the `hot-updater-preview-build-log-<platform>` artifact. An Expo project sets the pull request's channel in its own `app.config.ts`, such as `channel: process.env.PREVIEW_CHANNEL ?? "production"` in the `@hot-updater/expo` plugin's options, with the job setting `PREVIEW_CHANNEL`.
  - `hot-updater native-build find -p <platform> [-c <channel>] [-s <scheme>] [--json]` prints the newest tracked native build that a build of the project would match: the fingerprint from the config's fingerprint inputs, or with the `appVersion` strategy, the version of the app the scheme builds, on the native project's default channel or `--channel`. With `--scheme`, the build must be the kind of artifact the scheme builds. No build prints `nativeBuild: null` and succeeds.
  - `hot-updater native-build ios|android --json` prints `{ dryRun, build, nativeBuild, registration, submission }` as the last line of its output: the build, with the channel and the fingerprint or app version its artifact embeds, its record (null for a Debug build or a dry run, with `registration.skipped` saying why), and the store it went to.
  - `hot-updater channel delete <channel> --native-builds` also deletes every native build that embeds the channel, each with its built-in bundle and its artifact in storage, then the channel. `--json` adds `deletedNativeBuildIds`.

### Patch Changes

- 0050ff3: `hot-updater doctor --fix` is removed. Doctor only reports and writes nothing, and each issue names the command or edit that resolves it in `resolution` and `commands`. The flag is gone like any unknown option, and `--json` output has no `fixes` and no `fixability`. Run instead:

  | Issue                                                                                 | Run                                                                                                                                                                                 |
  | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `SCHEMA_MIGRATION_PENDING` on a deployment `hot-updater init` created                 | `npx hot-updater init --provider <provider> --from-env-file .env.hotupdater`, which migrates the database and redeploys the server back to back                                     |
  | `SCHEMA_MIGRATION_PENDING` on a server of your own                                    | `npx hot-updater db migrate <server file>` in the server's project, or `npx hot-updater db generate <server file>` and the database's tooling for Drizzle, Prisma, D1, and Supabase |
  | `MISSING_FINGERPRINT_JSON`, `FINGERPRINT_JSON_STALE`, `FINGERPRINT_ENGINE_UNRECORDED` | `npx hot-updater fingerprint create`                                                                                                                                                |
  | `FINGERPRINT_JSON_UNUSED`                                                             | Delete `fingerprint.json`, then rebuild the apps                                                                                                                                    |
  | `MISSING_PUBLIC_KEY`, `PUBLIC_KEY_MISMATCH`                                           | `npx hot-updater keys export-public`, then rebuild and release the app; installed apps keep the previous key                                                                        |
  | `RELEASE_CATALOG_STALE`                                                               | Any release change in the scope, such as `npx hot-updater deploy` or `npx hot-updater bundle update <id>`, which recompiles its catalog                                             |
  - Doctor detects a deployment `hot-updater init` created from the provider `.env.hotupdater` records, when the config's database is the one init saved: each provider's database factory now marks the resource it reaches, without credentials, and doctor compares it with the saved inputs. A database that reaches another resource gets your own server's commands; when doctor cannot tell, it names both, each with its condition. For it, a pending schema and an outdated server (`--server-base-url`) both name init with its saved inputs: it applies the release's migrations and then redeploys the Worker, Edge Function, Lambda@Edge function with its IAM role policy, Cloud Function, Vercel Function, or Function App, so the 503 window is the deploy. An outdated server of your own names `db migrate` and `db generate`, and doctor prints the reason beside the commands.
  - While the config lists a plugin of your own, doctor does not name init: init deploys only the official plugins and writes that list back into `hot-updater.config.ts`, so it would drop the plugin. Doctor says to remove it, or to migrate as a server of your own. While the schema is `SCHEMA_NEWER_THAN_CLI`, `SCHEMA_NOT_MIGRATABLE` or `PLUGIN_SCHEMA_CHANGED`, an outdated server's remediation names no command, since an upgrade would migrate over those settings.
  - `UNREFERENCED_ARTIFACTS` and `ARTIFACTS_UNCHECKED` are no longer reported: core deletes an artifact record with the last release that uses it, so it never leaves one behind.
  - A stale release catalog only follows an edit made outside Hot Updater or a partial restore, since every release change writes its scope's catalog; doctor still reports it, as devices read the catalog.
  - `@hot-updater/cloudflare/init` and `@hot-updater/supabase/init` no longer export `migrateDatabase`, and `@hot-updater/cli-tools` no longer exports `MigrateManagedDatabase`. `d1Database` and `supabaseDatabase` mark their target under the shared `Symbol.for("@hot-updater/database-target")` instead of their own symbols.
  - The schema fence's errors, the standalone repository's 503 error, and the Console's migration notice send you to `npx hot-updater doctor`, which names the command for the database.

- af33b56: Insights filters now sit in one bar above every report and apply as you change them: Channel (production by default), one Platform filter for every report (all platforms by default), App version, and Release. A filter narrower than its default is highlighted and can be cleared on its own, Reset filters clears them all, and each report names the channel and platform it reads. Release health opens on the bundles devices get now (the newest live bundle of each platform, or the two newest of one platform) instead of the newest deployments, which could be rolled back. Add a bundle is a searchable combobox with Live and Not live groups, and each bundle shows its platform, target app version, and whether it is disabled or unreachable. Update failures cover both platforms when no platform is chosen.
- fbe5798: `hot-updater console` prints a link with a session made for that run, and the local Console answers only the browser that opened it, only at `localhost`, `127.0.0.1`, or `[::1]` on its port, and only changes sent from its own pages. Every Console, hosted or local, now lists TanStack Start's same-origin check for server functions explicitly, and every server function that changes something validates its input.
- Updated dependencies [6276804]
- Updated dependencies [d7f02a6]
- Updated dependencies [8c675a2]
- Updated dependencies [28dfe97]
- Updated dependencies [e97d063]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1ad0ebe]
- Updated dependencies [89cd5ce]
- Updated dependencies [f5cffc0]
- Updated dependencies [79c81f6]
- Updated dependencies [4d8e0d2]
- Updated dependencies [ed37acf]
- Updated dependencies [b78660b]
- Updated dependencies [4e4ddfb]
- Updated dependencies [f017e61]
- Updated dependencies [5e7a045]
  - @hot-updater/cli-tools@1.2.0-rc.0
  - @hot-updater/plugin-core@1.2.0-rc.0
  - @hot-updater/server@1.2.0-rc.0
  - @hot-updater/protocol@1.2.0-rc.0
  - @hot-updater/bsdiff@1.2.0-rc.0

## 1.1.22

### Patch Changes

- @hot-updater/bsdiff@1.1.22
  - @hot-updater/protocol@1.1.22
  - @hot-updater/server@1.1.22
  - @hot-updater/plugin-core@1.1.22

## 1.1.21

### Patch Changes

- Updated dependencies [ccd81c9]
  - @hot-updater/server@1.1.21
  - @hot-updater/bsdiff@1.1.21
  - @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-core@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/bsdiff@1.1.20
  - @hot-updater/protocol@1.1.20
  - @hot-updater/server@1.1.20
  - @hot-updater/plugin-core@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/bsdiff@1.1.19
  - @hot-updater/protocol@1.1.19
  - @hot-updater/server@1.1.19
  - @hot-updater/plugin-core@1.1.19

## 1.1.18

### Patch Changes

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/server@1.1.18
  - @hot-updater/bsdiff@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- f6beea5: Show the `console.gitUrl` setup hint in the git commit hash's tooltip instead of a separate info icon, and keep it readable and open on click.
- 745ed5f: Show a hint in bundle metadata when a git commit is present but `console.gitUrl` is not configured, with a link to the Git URL setup docs.
- @hot-updater/bsdiff@1.1.17
  - @hot-updater/protocol@1.1.17
  - @hot-updater/server@1.1.17
  - @hot-updater/plugin-core@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/server@1.1.16
  - @hot-updater/bsdiff@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/bsdiff@1.1.15
  - @hot-updater/protocol@1.1.15
  - @hot-updater/server@1.1.15
  - @hot-updater/plugin-core@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/server@1.1.14
  - @hot-updater/bsdiff@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/bsdiff@1.1.13
  - @hot-updater/protocol@1.1.13
  - @hot-updater/server@1.1.13
  - @hot-updater/plugin-core@1.1.13

## 1.1.12

### Patch Changes

- @hot-updater/bsdiff@1.1.12
  - @hot-updater/protocol@1.1.12
  - @hot-updater/server@1.1.12
  - @hot-updater/plugin-core@1.1.12

## 1.1.11

### Patch Changes

- 06b6564: Bundle tar 7.5.22 and workspace-tools 0.42.3 (js-yaml 4.3.2), leave out workspace-tools' lockfile parsers and their minimatch 3.0.4 copy, and regenerate the `inlinedDependencies` field on every build so it lists what dist bundles.
- @hot-updater/bsdiff@1.1.11
  - @hot-updater/protocol@1.1.11
  - @hot-updater/server@1.1.11
  - @hot-updater/plugin-core@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/bsdiff@1.1.10
  - @hot-updater/protocol@1.1.10
  - @hot-updater/server@1.1.10
  - @hot-updater/plugin-core@1.1.10

## 1.1.9

### Patch Changes

- @hot-updater/bsdiff@1.1.9
  - @hot-updater/protocol@1.1.9
  - @hot-updater/server@1.1.9
  - @hot-updater/plugin-core@1.1.9

## 1.1.8

### Patch Changes

- @hot-updater/bsdiff@1.1.8
  - @hot-updater/protocol@1.1.8
  - @hot-updater/server@1.1.8
  - @hot-updater/plugin-core@1.1.8

## 1.1.7

### Patch Changes

- f7297d5: The Console's Channels dialog lists each channel by its name only. It no longer prints the channel's internal id (such as `channel:cHJvZHVjdGlvbg`) under the name.
- @hot-updater/bsdiff@1.1.7
  - @hot-updater/protocol@1.1.7
  - @hot-updater/server@1.1.7
  - @hot-updater/plugin-core@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/bsdiff@1.1.6
  - @hot-updater/protocol@1.1.6
  - @hot-updater/server@1.1.6
  - @hot-updater/plugin-core@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/bsdiff@1.1.5
  - @hot-updater/protocol@1.1.5
  - @hot-updater/server@1.1.5
  - @hot-updater/plugin-core@1.1.5

## 1.1.4

### Patch Changes

- 7d009f9: Insights filters now sit in one bar above every report and apply as you change them: Channel (production by default), one Platform filter for every report (all platforms by default), App version, and Release. A filter narrower than its default is highlighted and can be cleared on its own, Reset filters clears them all, and each report names the channel and platform it reads. Release health opens on the bundles devices get now (the newest live bundle of each platform, or the two newest of one platform) instead of the newest deployments, which could be rolled back. Add a bundle is a searchable combobox with Live and Not live groups, and each bundle shows its platform, target app version, and whether it is disabled or unreachable. Update failures cover both platforms when no platform is chosen.
- @hot-updater/bsdiff@1.1.4
  - @hot-updater/protocol@1.1.4
  - @hot-updater/server@1.1.4
  - @hot-updater/plugin-core@1.1.4

## 1.1.3

### Patch Changes

- @hot-updater/bsdiff@1.1.3
  - @hot-updater/protocol@1.1.3
  - @hot-updater/server@1.1.3
  - @hot-updater/plugin-core@1.1.3

## 1.1.2

### Patch Changes

- @hot-updater/bsdiff@1.1.2
  - @hot-updater/protocol@1.1.2
  - @hot-updater/server@1.1.2
  - @hot-updater/plugin-core@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/bsdiff@1.1.1
  - @hot-updater/protocol@1.1.1
  - @hot-updater/server@1.1.1
  - @hot-updater/plugin-core@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [7eaad78]
- Updated dependencies [60db3ea]
- Updated dependencies [99d0356]
  - @hot-updater/plugin-core@1.1.0
  - @hot-updater/protocol@1.1.0
  - @hot-updater/server@1.1.0
  - @hot-updater/bsdiff@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/bsdiff@1.0.8
  - @hot-updater/protocol@1.0.8
  - @hot-updater/server@1.0.8
  - @hot-updater/plugin-core@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/bsdiff@1.0.7
  - @hot-updater/protocol@1.0.7
  - @hot-updater/server@1.0.7
  - @hot-updater/plugin-core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [5702bf5]
  - @hot-updater/plugin-core@1.0.6
  - @hot-updater/protocol@1.0.6
  - @hot-updater/server@1.0.6
  - @hot-updater/bsdiff@1.0.6

## 1.0.5

### Patch Changes

- 1d3ac77: Build the console on TanStack Start 1.0, the first stable release. `@tanstack/react-start` now needs 1.169.1 or later and `@tanstack/react-router` 1.170.44 or later.
- @hot-updater/bsdiff@1.0.5
  - @hot-updater/protocol@1.0.5
  - @hot-updater/server@1.0.5
  - @hot-updater/plugin-core@1.0.5

## 1.0.4

### Patch Changes

- @hot-updater/bsdiff@1.0.4
  - @hot-updater/protocol@1.0.4
  - @hot-updater/server@1.0.4
  - @hot-updater/plugin-core@1.0.4

## 1.0.3

### Patch Changes

- @hot-updater/bsdiff@1.0.3
  - @hot-updater/protocol@1.0.3
  - @hot-updater/server@1.0.3
  - @hot-updater/plugin-core@1.0.3

## 1.0.2

### Patch Changes

- @hot-updater/bsdiff@1.0.2
  - @hot-updater/protocol@1.0.2
  - @hot-updater/server@1.0.2
  - @hot-updater/plugin-core@1.0.2

## 1.0.1

### Patch Changes

- 4e7c9c9: A forced bundle stays required for devices that skip it. When a device updates past a forced bundle its cohort was eligible for, straight to a newer bundle that is not forced, the update check now returns `shouldForceUpdate: true`, so `wrap` reloads into the newer bundle right away. Devices that already run the forced bundle get later updates as they were deployed. A device that staged a newer bundle before an older one was marked forced reloads into the staged bundle on its next check. A device on the built-in bundle, or one switching channels explicitly, counts every forced bundle in the channel published after its binary.
- Updated dependencies [4e7c9c9]
  - @hot-updater/protocol@1.0.1
  - @hot-updater/server@1.0.1
  - @hot-updater/plugin-core@1.0.1
  - @hot-updater/bsdiff@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/bsdiff@1.0.0
  - @hot-updater/plugin-core@1.0.0
  - @hot-updater/protocol@1.0.0
  - @hot-updater/server@1.0.0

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
  - @hot-updater/server@1.0.0-rc.47
  - @hot-updater/cli-tools@1.0.0-rc.47
  - @hot-updater/bsdiff@1.0.0-rc.47

## 1.0.0-rc.46

### Patch Changes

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

- Updated dependencies [47638d6]
- Updated dependencies [19be90f]
  - @hot-updater/cli-tools@1.0.0-rc.46
  - @hot-updater/protocol@1.0.0-rc.46
  - @hot-updater/plugin-core@1.0.0-rc.46
  - @hot-updater/server@1.0.0-rc.46
  - @hot-updater/bsdiff@1.0.0-rc.46

## 1.0.0-rc.45

### Patch Changes

- @hot-updater/bsdiff@1.0.0-rc.45
  - @hot-updater/cli-tools@1.0.0-rc.45
  - @hot-updater/protocol@1.0.0-rc.45
  - @hot-updater/server@1.0.0-rc.45
  - @hot-updater/plugin-core@1.0.0-rc.45

## 1.0.0-rc.44

### Patch Changes

- 13d2119: `createHotUpdater` requires one storage adapter, `storage: s3Storage({ ... })`, the same adapter `hot-updater.config.ts` uploads with, and `hotUpdater.storage` is that adapter. Startup throws without it. `setupDatabaseTestSuite`'s `createHttpClient` receives one adapter too.

  `clientAccess` takes only `"public"`. Options that no longer exist, in `createHotUpdater` and `hot-updater.config.ts`, are left to TypeScript instead of runtime checks.

  A Release Catalog path with a channel name in place of its key, or a malformed fingerprint hash, answers `400` instead of `500`. `standaloneRepository` stops with a message when `baseUrl` points at the client mount instead of `handlers.admin`. `hot-updater init` no longer writes a storage call that uses a helper it removed.

- Updated dependencies [92971a0]
- Updated dependencies [13d2119]
- Updated dependencies [13d2119]
- Updated dependencies [92971a0]
  - @hot-updater/cli-tools@1.0.0-rc.44
  - @hot-updater/server@1.0.0-rc.44
  - @hot-updater/plugin-core@1.0.0-rc.44
  - @hot-updater/bsdiff@1.0.0-rc.44
  - @hot-updater/protocol@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- Updated dependencies [23c14fa]
  - @hot-updater/server@1.0.0-rc.43
  - @hot-updater/cli-tools@1.0.0-rc.43
  - @hot-updater/bsdiff@1.0.0-rc.43
  - @hot-updater/protocol@1.0.0-rc.43
  - @hot-updater/plugin-core@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- 72fd2de: The CLI manages Remote Config and reads Insights, as the Console does, on the server `hot-updater api-key` finds: `database` and `plugins` in `hot-updater.config.ts`, the server's admin routes through `standaloneRepository`, or the server file passed last.
  - **`hot-updater remote-config`:** `show` (`--version-number` for a published version), `versions`, `publish <file>`, `rollback <version>`, and `preview`. `publish` takes a template or what `show --json` printed, validates it, lists what it adds, changes, and removes, and asks first (`-y` to skip, `--dry-run` to stop before it). It publishes after the version the file was read at, or `--expected-version`, so a newer publish is never replaced, and the active template publishes nothing. `preview` evaluates the active template, a version, or a `--file` for a device's platform, channel, app version, cohort, fingerprint, and time.
  - **`hot-updater insights`:** `overview`, `failures`, `events`, and `installations`, with the Console's words: a bundle's Downloaded, Launched, and Crashed reports, update failure rates and their stages and reasons, reports by outcome or installation, and installations by install or user ID. `--bundle` takes the ID shown in the Console and reads the bundle's platform and channel; `--window` is `24h`, `7d`, or `30d`.
  - **Plugins:** `createRemoteConfigAdminApi(fetchAdmin)` is Remote Config over a server's admin routes, answering as `RemoteConfigApi` does, and `createInsightsAdminReads(fetchAdmin)` and `createInsightsReads(api)` are the Insights reads over the admin routes or the plugin's API. The Console and the CLI share them.

- 1451d4a: Console fixes from a pass over Remote Config:
  - In the parameter editor, a condition's value now has a **Remove value** button instead of a trash icon, and the help text says the condition stays. A value removed in the same edit comes back when you add its condition again, instead of starting empty.
  - Dialogs keep their content while they close: deleting a condition no longer flashes "Delete ?" and "0 parameters", and the version, rollback, channel, parameter and condition dialogs no longer empty or switch to their "Add" state on the way out.
  - A condition named after its rules keeps following them: editing its rules renames it, and parameters' values follow the new name.
  - Publish changes lists what an added parameter or condition sets, and a rollback's version row no longer repeats "Rollback to version N" beside its badge.
  - The pickers for adding a condition value or a rule open below their button; invalid values outline their field; condition names and values in the parameter list wrap to two lines instead of being cut off on a phone.
  - The sidebar lists Bundles, Insights, Remote Config, then API keys.

- @hot-updater/server@1.0.0-rc.42
  - @hot-updater/cli-tools@1.0.0-rc.42
  - @hot-updater/bsdiff@1.0.0-rc.42
  - @hot-updater/protocol@1.0.0-rc.42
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
  - @hot-updater/server@1.0.0-rc.41
  - @hot-updater/plugin-core@1.0.0-rc.41
  - @hot-updater/cli-tools@1.0.0-rc.41
  - @hot-updater/bsdiff@1.0.0-rc.41

## 1.0.0-rc.40

### Patch Changes

- 53e9fca: Console fixes for reading bundles and their health at a glance:
  - On narrow screens, where the Bundles list shows a card per bundle, tapping anywhere on a card opens its Bundle Detail, as clicking a row does in the wide table. The card's own controls keep their actions.
  - Release health opens on **24h**. A bundle row's Insights summary opens it over the shortest period that covers the release's deployment, as **View adoption** does: 24h within a day of it, 7d within a week, else 30d.
  - The bundle a native build shipped is labeled **Built-in bundle** everywhere (it was "Built-in app"). Event and installation details mark it from an SDK that reports no `minBundleId` too, by its ID: the build time with the random bits zeroed, which no deployed bundle's ID has.
  - **Update failures** shows each kind of failure as one rate, then its failures and the installations behind them, in place of six separate numbers. The change from the previous period appears once a whole previous period was recorded, patch fallbacks appear only when a download tried a patch, and a failure with no reason reads **No reason reported**, with a note when those are most of them. Errors to investigate show the placeholder for a missing error message in muted text.

- @hot-updater/bsdiff@1.0.0-rc.40
  - @hot-updater/cli-tools@1.0.0-rc.40
  - @hot-updater/protocol@1.0.0-rc.40
  - @hot-updater/server@1.0.0-rc.40
  - @hot-updater/plugin-core@1.0.0-rc.40

## 1.0.0-rc.39

### Patch Changes

- 2071bc6: Release health's **Adoption** draws each bundle's downloads as a dashed line beside its launches, solid, in the bundle's color, per interval, and its table shows both counts for the period. After a forced update the two lines nearly meet; otherwise launches follow downloads as apps restart. The **Per interval** and **Cumulative** switch is gone, with its `adoptionTotal` URL value. The Console uses one vocabulary, Downloaded, Launched, and Crashed: event lists name `UPDATE_APPLIED` **Launched** and `RECOVERED` **Crashed**, Release health's crash count is **Crashed**, a download waiting for a restart is **Not launched yet**, and the Release health and bundle tooltips are a sentence or two.

  A download that a launch or crash implied, when its download report never arrived, now counts in the bundle's `UPDATE_DOWNLOADED` outcome counter too, in the hour of that launch or crash. So `countEventSeries` and `countEvents` for a bundle's downloads cover the downloads its release counts, and the reporting overview's `downloadedReports` counts them in whole hours. The launch or crash stays the row, so a download filter's counter can exceed the download rows its hour holds. No table changes: no migration is needed.

- Updated dependencies [2071bc6]
  - @hot-updater/server@1.0.0-rc.39
  - @hot-updater/cli-tools@1.0.0-rc.39
  - @hot-updater/plugin-core@1.0.0-rc.39
  - @hot-updater/bsdiff@1.0.0-rc.39
  - @hot-updater/protocol@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- bbbdd8c: Insights no longer miscounts two report orders. A launch report made, by its event ID, before the installation's latest report is late even after a later report, such as a user switch or the next day's launch, replaced the apply it preceded: it no longer counts a launch and a download of the bundle the installation left, or moves the installation back to it. A download that repeats the installation's pending one, from the same bundle to the same bundle, counts nothing, so a download reported twice before its launch counts once and the launch implies no second one. Both are kept in history as late reports, as before; the Console notes that the installation had already downloaded or run the bundle. Event IDs are made on the device, so a device whose clock jumps back has its launch reports judged late until its clock passes its latest report.
- Updated dependencies [bbbdd8c]
  - @hot-updater/server@1.0.0-rc.38
  - @hot-updater/cli-tools@1.0.0-rc.38
  - @hot-updater/plugin-core@1.0.0-rc.38
  - @hot-updater/bsdiff@1.0.0-rc.38
  - @hot-updater/protocol@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- 5a5dd3e: Keep an `UNCHANGED` report as an event when it changes what its installation runs, and count each release's downloads, launches, and crashes once per installation. The server compares a report with the installation's latest report and keeps it when it is the installation's first report (**First seen**), a new app version or native build (**App updated**), another bundle with no apply report for it (**Launched**), another Release of the bundle it already runs (**Release adopted**), or another channel. A user switch, and a launch that changes nothing, keep no event, so daily launches cost what they did. All Events and installation history show each change once, with what came before.

  A release's launches count its apply reports and the kept reports that moved an installation onto it when no apply report came. A launch or crash whose download report never arrived counts that download too. A download or apply that arrives after its installation already ran the bundle, as a reload can deliver it, counts nothing and moves no latest report. Once every installation restarts, a release's downloads equal its launches plus crashes. The Console's Bundles list shows **Downloaded**, **Launched**, and **Crashed**, and the bundle detail shows downloads not launched yet; a release of the built-in bundle shows no downloads. Release health's **Adoption** counts launches per interval or as a running total, and the crash rate is crashes ÷ (launches + crashes). `InsightsBundleEventFilter` accepts `UNCHANGED`, under a new `on:` key that `UNCHANGED` rows kept by older servers never used, so those count as no launch. No table changes: no migration is needed.

- Updated dependencies [5a5dd3e]
  - @hot-updater/server@1.0.0-rc.37
  - @hot-updater/cli-tools@1.0.0-rc.37
  - @hot-updater/plugin-core@1.0.0-rc.37
  - @hot-updater/bsdiff@1.0.0-rc.37
  - @hot-updater/protocol@1.0.0-rc.37

## 1.0.0-rc.36

### Patch Changes

- c527bb2: Report installations on the built-in bundle. A client plugin's context has `minBundleId`, the ID of the bundle the native build ships, and the Insights client sends it with each report. Insights counts an installation that runs its build's built-in bundle again in the new `insights_builtin_distribution` gauge, by the release it runs and the bundle's ID, and `getAppUsage` returns `builtinBundleId` with each `bundleDistribution` row. The Console's **Distribution** shows **Built-in app** with the bundle ID under its app version, where it showed **Unknown bundle**, and event and installation details mark the built-in bundle. Reports from SDKs that do not send `minBundleId` count as before.

  The Insights schema version stays 1.0.0 while the 1.0.0 baseline gains the `insights_builtin_distribution` table; existing tables don't change. On SQL databases, create it as the baseline does (Supabase prefixes it with `hot_updater_v1_` and enables row level security); Drizzle and Prisma projects regenerate their schema with `hot-updater db generate` and migrate it. On AWS the DynamoDB policy allows the new partition: rerun `hot-updater init`. Firestore and MongoDB need no change. Installations count in it from their first report after the upgrade.

- Updated dependencies [c527bb2]
  - @hot-updater/protocol@1.0.0-rc.36
  - @hot-updater/server@1.0.0-rc.36
  - @hot-updater/cli-tools@1.0.0-rc.36
  - @hot-updater/plugin-core@1.0.0-rc.36
  - @hot-updater/bsdiff@1.0.0-rc.36

## 1.0.0-rc.35

### Patch Changes

- @hot-updater/bsdiff@1.0.0-rc.35
  - @hot-updater/cli-tools@1.0.0-rc.35
  - @hot-updater/protocol@1.0.0-rc.35
  - @hot-updater/server@1.0.0-rc.35
  - @hot-updater/plugin-core@1.0.0-rc.35

## 1.0.0-rc.34

### Patch Changes

- 48241d4: Remove crash exit reasons. Android 11 and later reported only why the previous process exited, such as `CRASH` or `ANR`, with no stack trace or message, and iOS reported nothing, so they could not show what crashed. The SDK no longer reads `ApplicationExitInfo` or sends `previousProcessExit`. `AppReadyResult` and `UpdateError` drop the field, Insights keeps no exit-reason rows, `getUpdateFailures` drops `recoveries`, and the Console drops **Crashes by exit reason**. A bundle's crash count in Release health is no longer a link. The server still accepts reports from SDKs that send the field and ignores it. Update failure reads count only the stages a failure records, so exit-reason rows already stored are ignored until they expire.

  The Insights schema version is 1.0.0, as core's is, while the 1.0.0 baseline changes in place: set the `schema.insights` setting to `1.0.0`. The Console's tooltips are shorter.

- Updated dependencies [48241d4]
  - @hot-updater/protocol@1.0.0-rc.30
  - @hot-updater/server@1.0.0-rc.34
  - @hot-updater/cli-tools@1.0.0-rc.34
  - @hot-updater/plugin-core@1.0.0-rc.30

## 1.0.0-rc.33

### Patch Changes

- 9fe6dfd: Count each release's applies instead of its active days. A release's lifetime counters count its `UPDATE_APPLIED` reports in `applies`, where they counted each installation once for each UTC day it launched the release, and `getReleaseActivity` returns `applies` instead of `launches`. A launch report changes no release or channel counter, and a recovery counts only the crash on the bundle it left, not an apply of the bundle it returned to. The Bundles list and detail show **Applied** instead of **Active days**, and rate known crashes over applied plus known crashes, as Release health does. Hourly and daily counters drop `launches` and `failed_updates`, which no read summed, and a daily launcher costs about 36 DynamoDB write units a day instead of 38.

  The Insights schema moves to 1.4.0 in the 1.0.0 baseline. A server, a Console, and a database on different Insights schemas refuse each other, so migrate the database and upgrade both together. On SQL databases, drop the `launches` and `failed_updates` columns of `insights_overview` and `insights_overview_daily`, and rename `launches` on `insights_overview_lifetime` to `applies`, set to 0 (Supabase prefixes these tables with `hot_updater_v1_`); Drizzle and Prisma projects regenerate their schema with `hot-updater db generate` and migrate it. Then set the `schema.insights` setting to `1.4.0`; DynamoDB, Firestore, and MongoDB need only the setting. Applied counts the apply reports received from then on, since the old counts included days an installation only relaunched.

- Updated dependencies [9fe6dfd]
  - @hot-updater/server@1.0.0-rc.33
  - @hot-updater/cli-tools@1.0.0-rc.33
  - @hot-updater/plugin-core@1.0.0-rc.29

## 1.0.0-rc.32

### Patch Changes

- 005fc2c: Release health names each bundle by its ID, as the Bundles page does, in its table, chart tooltip, bundle picker, and rollback prompt. Adoption shows each bundle's applies alone and no longer reads its update failures; the Update failures card keeps them.
- Updated dependencies [384a5b6]
  - @hot-updater/protocol@1.0.0-rc.29
  - @hot-updater/cli-tools@1.0.0-rc.32
  - @hot-updater/server@1.0.0-rc.32
  - @hot-updater/plugin-core@1.0.0-rc.29

## 1.0.0-rc.31

### Patch Changes

- d846556: Rebuild Release health around one question: is a newly deployed bundle taking over, and is it crashing? It follows the two newest bundle deployments of the channel and platform, or a focused release and the one deployed before it, on the card's timeline (hourly for 24h, every six hours for 7d, daily for 30d), with each deployment marked and one color per bundle. Add a bundle from the ten newest deployments, up to four, or remove one; the choice and the tab are kept in the URL. **Adoption** charts the installations that applied each bundle, with its update failures; **Crashes** charts the launches that crashed on each bundle and recovered, with its crash rate, and recommends rolling a bundle back once it crashes for 5% of at least 20 installations that tried it. **Roll back** disables its release, as the bundle details do. A bundle's update failures or crashes open the Failures details on it, and View adoption on a bundle opens Release health on it.

  Remove what the old Release health used: the Bundle share chart and its daily observation heads, the Downloads and Adoption tabs, the metrics row, and the Launch failures tab. Insights drops `getDistributionHistory`, the `bundle_daily_heads` and `insights_distribution_history` tables, the per-report daily head writes, the per-hour release launch sketches, launches on hourly and daily rows (a release keeps its lifetime count), and the unread recent-events index; a repeated launch on the same UTC day writes nothing again, and a daily launcher costs about 38 DynamoDB write units a day instead of 58. `getReleaseActivity` reads lifetime release counts only, without `coverage`. The DynamoDB batching gate holds each event's batched aggregate writes to a budget instead of a ratio to the now cheaper transactional writes. It adds `countEventSeries`, a bundle filter's event counts per interval read from the hourly counts it already keeps. The Insights schema returns to the 1.0.0 baseline, version 1.2.0, without the 1.0.0-rc.30 migrations. Upgrade the Console and the plugin together: a 1.0.0-rc.30 Console cannot read Release health from this plugin. A database already migrated to 1.0.0-rc.30 records Insights 1.3.0, which this server refuses: set its `schema.insights` setting back to `1.2.0`, and on SQL databases drop the `bundle_daily_heads` and `insights_distribution_history` tables.

- Updated dependencies [d846556]
  - @hot-updater/server@1.0.0-rc.31
  - @hot-updater/cli-tools@1.0.0-rc.31
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.30

### Patch Changes

- 0c884b7: Show daily observed bundle shares in Release health while retaining its scope totals and moving launch failures to a separate chart tab. Count each reporting installation once on its day's last observed running bundle, preserve previous days, and include built-in and unknown bundles in the denominator. Show gaps without observations, the unfinished current day, app-version filtering, and tooltip counts.

  Insights schema 1.3.0 adds daily observation heads and distribution history. Migrate the server and Console together; history begins after upgrade and is not backfilled. The shared model and HTTP conformance suites cover daily replacement and historical preservation, and the versioned infrastructure guide documents each provider's upgrade.

- 541f0ec: Show how quickly a release spreads after deployment in an Adoption tab of Release health. It charts the chosen release's download reports in each interval from the hour it was deployed, read from the Release ID's UUIDv7 timestamp, and their running total: hourly for 24h, six hours for 7d, and one day for 30d. Choose the release in the tab's Chart bundle list of releases observed in the period, newest deployment first, or with Chart newest bundle; or open View adoption from a bundle's Insights card, which picks the shortest period that covers its deployment. The open Release health tab is kept in the URL, the card stays in place while a new bundle or period loads, and an empty chart offers the period that covers the deployment.

  `getReleaseActivity` takes an optional `intervalMs` of whole hours on a release period read and then returns every series point of that span from the period's start; series points also carry `downloads`. It reads the same hourly counters as before, so no schema change, migration, or write is added. The shared model conformance suite covers the hourly series.

- @hot-updater/server@1.0.0-rc.30
  - @hot-updater/cli-tools@1.0.0-rc.30
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.29

### Patch Changes

- 80bb792: Attach the latest catalog or artifact HTTP response to existing Insights reports without adding requests or changing launch/failure deduplication. Preserve successful, cached, and failed response text with a bounded body and its original observation timestamp. Console exposes the response from event and installation details and alongside error investigation. No database migration is required.
- Updated dependencies [80bb792]
  - @hot-updater/protocol@1.0.0-rc.28
  - @hot-updater/cli-tools@1.0.0-rc.29
  - @hot-updater/server@1.0.0-rc.29
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.28

### Patch Changes

- b412f41: Collect the original update error message and stack trace in Insights and display them in Console event history. Preserve distinct error messages when deduplicating daily failures, and identify older reports with no recorded cause. Error text is bounded to fit the event payload. Console now compares failure rates with the previous period and groups loaded error reports by their original message, with occurrence-specific stacks, app and SDK versions, installation history, and copyable reports. Raw history loads in bounded, resumable batches with explicit coverage. Existing database schemas remain compatible.
- @hot-updater/server@1.0.0-rc.28
  - @hot-updater/cli-tools@1.0.0-rc.28

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.
- Updated dependencies
  - @hot-updater/bsdiff@1.0.0-rc.27
  - @hot-updater/cli-tools@1.0.0-rc.27
  - @hot-updater/plugin-core@1.0.0-rc.27
  - @hot-updater/protocol@1.0.0-rc.27
  - @hot-updater/server@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.
- Updated dependencies [c9cfed7]
  - @hot-updater/bsdiff@1.0.0-rc.26
  - @hot-updater/cli-tools@1.0.0-rc.26
  - @hot-updater/plugin-core@1.0.0-rc.26
  - @hot-updater/protocol@1.0.0-rc.26
  - @hot-updater/server@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.
- Updated dependencies [c9cfed7]
  - @hot-updater/bsdiff@1.0.0-rc.25
  - @hot-updater/cli-tools@1.0.0-rc.25
  - @hot-updater/plugin-core@1.0.0-rc.25
  - @hot-updater/protocol@1.0.0-rc.25
  - @hot-updater/server@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- c9cfed7: Release the project-scoped Expo, fingerprint, React Native, and Hermes resolution fixes at 1.0.0-rc.24 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [cc34295]
- Updated dependencies [c9cfed7]
  - @hot-updater/cli-tools@1.0.0-rc.24
  - @hot-updater/bsdiff@1.0.0-rc.24
  - @hot-updater/plugin-core@1.0.0-rc.24
  - @hot-updater/protocol@1.0.0-rc.24
  - @hot-updater/server@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- c9cfed7: Release with the Expo SDK 58 config fix at 1.0.0-rc.23 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/bsdiff@1.0.0-rc.23
  - @hot-updater/cli-tools@1.0.0-rc.23
  - @hot-updater/plugin-core@1.0.0-rc.23
  - @hot-updater/protocol@1.0.0-rc.23
  - @hot-updater/server@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.
- Updated dependencies [c9cfed7]
  - @hot-updater/bsdiff@1.0.0-rc.22
  - @hot-updater/cli-tools@1.0.0-rc.22
  - @hot-updater/plugin-core@1.0.0-rc.22
  - @hot-updater/protocol@1.0.0-rc.22
  - @hot-updater/server@1.0.0-rc.22

## 1.0.0-rc.21

### Minor Changes

- ab04e15: `defineConsoleConfig({ database, storage, plugins, console: { gitUrl } })` keeps rc.20's shape, except that `console` takes only `gitUrl`. `console.port` is gone from `console.config.ts`: the console never read it, and its host sets the port. `hot-updater console` still reads `console.port` in `hot-updater.config.ts`. List the server plugins your server runs in `plugins`, such as the `plugins` a managed provider package exports or `[insights(), apiKeys()]`: the console shows only the built-in features of the plugins listed.
  - The console runs `createHotUpdater` over `database`, `storage`, and `plugins`, as the server does, and writes through its core: a listed plugin whose migration has not run stops a request with an error that names the fix, and writes on SQL databases delete the plugins' expired rows.
  - With `database: standaloneRepository(...)`, the console takes the features it shows from `plugins` instead of the server's admin `/version`, and reads Insights through the admin API.
  - The hosted console's Vite plugin reads `console.config.ts` by default, in place of `hot-updater.config.ts`. `hot-updater console` reads the database, storage, and plugins in `hot-updater.config.ts`.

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

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.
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

- d500c97: The Console builds on TanStack Start 1.168.60, with TanStack Router, Router SSR Query, and TanStack Query updated to match. Vercel refuses to deploy TanStack Start 1.168.25 as vulnerable to XSS. The scroll-restoration helper reads the matched route from the router's tuple result.
- 73f809e: `@hot-updater/server` and `@hot-updater/console` are now licensed under the MIT License with a hosted service attribution condition. A service that offers either of them, or a service built on them, to other people for updating their own apps must show "Powered by hot-updater" with a link where its users can see it. Running them for your own apps, or for apps you build for clients, needs no notice. The Console's sidebar now shows "Powered by hot-updater", and keeping it satisfies the condition. Every other package stays under the MIT License, and versions released before this one keep their MIT License.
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

- bb57f25: What fills one slot of a config is now an adapter: storage, build, database, and signing. What you list in `plugins` stays a plugin: server plugins, client plugins, and the Sentry, Datadog, and BugSnag integration plugins that wrap a build adapter.
  - `@hot-updater/plugin-core`: `StoragePlugin` is `StorageAdapter`, `createStoragePlugin` is `createStorageAdapter`, `StoragePluginWith` is `StorageAdapterWith`, `CreateStoragePluginOptions` is `CreateStorageAdapterOptions`, `BuildPlugin` is `BuildAdapter`, `BuildPluginConfig` is `BuildAdapterConfig`, `BasePluginArgs` is `BuildAdapterArgs`, `BundleSigningPlugin` is `BundleSigningAdapter`, and `DatabasePluginInputError` is `DatabaseAdapterInputError`. There are no aliases.
  - `@hot-updater/bare`, `@hot-updater/expo`, and `@hot-updater/rock`: their options types are `BareAdapterConfig`, `ExpoAdapterConfig`, and `RockAdapterConfig`.
  - The CLI, the server, and the console say "storage adapter", "build adapter", "database adapter", and "signing adapter" in their messages, such as `Storage adapter "<name>" does not implement <operation>.` and `No storage adapter for protocol: <protocol>`. `hot-updater init --build <adapter>` names its option accordingly.

  Package names and factory names do not change: `s3Storage()`, `r2Storage()`, `bare()`, `expo()`, `rock()`, `postgres()`, and the rest are configured as before.

- Updated dependencies [c9cfed7]
- Updated dependencies [5ec6796]
- Updated dependencies [ab04e15]
- Updated dependencies [73f809e]
- Updated dependencies [f185d6d]
- Updated dependencies [f185d6d]
- Updated dependencies [ab04e15]
- Updated dependencies [4d15862]
- Updated dependencies [9dc4baf]
- Updated dependencies [48cdd14]
- Updated dependencies [049fad1]
- Updated dependencies [0d8d03b]
- Updated dependencies [61fcd51]
- Updated dependencies [bb57f25]
  - @hot-updater/bsdiff@1.0.0-rc.21
  - @hot-updater/cli-tools@1.0.0-rc.21
  - @hot-updater/protocol@1.0.0-rc.21
  - @hot-updater/plugin-core@1.0.0-rc.21
  - @hot-updater/server@1.0.0-rc.21

## 1.0.0-rc.20

### Patch Changes

- 1ddd5fc: Insights counts launches as daily active installations. Release health shows **Active installations** and **Active days** and charts daily active installations, and each bundle's summary shows **Active days** instead of known launches. The App usage distribution names the UTC day it starts on, since latest reports are counted by UTC day, and **All events** says that launches without an update are not listed.
- 9a6715f: Each console feature registers what serves it and what it shows: its server API, over the plugin's API or a self-hosted server's admin API, its navigation item, and the columns and sections it adds to the Bundles page and the release editor. Release activity is one of these, shown only where the console reads it, as before. The page for a feature that a self-hosted server's admin API does not serve says so without naming Insights.
- a084eda: When a self-hosted server answers an Insights read with `404`, `/retention` included, the console shows that the server runs without `insights()`. An installation the server has no reports from still shows as not found.
- 530cca5: App usage adds a **12m** period, **YAU**, that counts 52 weeks of whole UTC days from the daily totals. The console reads how long the server keeps Insights data, from a self-hosted server's admin API too, with the defaults for a server that does not report it: event lists offer ranges within the raw period, **12m** shows where daily totals cover it, and event lists, installation history, and App usage say how long data is kept.
- 959ba94: Validate server function input with `validator()` instead of the deprecated `inputValidator()`, so building the console no longer prints a deprecation warning for each function. `@tanstack/react-start` now needs 1.168.25 or later, the first release with `validator()`.
- b317d49: Insights adds **Update failures** under Release health, for its channel, platform, Release ID, and period: failed updates and the failure rate of update attempts, failed installations, the patch fallback rate, a channel's failed checks and their rate against its active installations, failures by stage and reason with their HTTP statuses, origin codes, transports, and resources, and recoveries by exit reason. The bundle detail shows **Download failures** since the release's first report, with their rate, including through `standaloneRepository`. Event lists and installation history show update failures with their stage and reason, how a download arrived, and why a crashed process exited. Installations show their user ID only.
- Updated dependencies [e696e69]
- Updated dependencies [e696e69]
- Updated dependencies [9574287]
- Updated dependencies [9cd555b]
- Updated dependencies [9cd555b]
- Updated dependencies [9cd555b]
- Updated dependencies [1ddd5fc]
- Updated dependencies [9cd555b]
- Updated dependencies [530cca5]
- Updated dependencies [b317d49]
- Updated dependencies [9cd555b]
- Updated dependencies [9a6715f]
- Updated dependencies [9a6715f]
- Updated dependencies [a084eda]
- Updated dependencies [530cca5]
- Updated dependencies [b317d49]
  - @hot-updater/plugin-core@1.0.0-rc.17
  - @hot-updater/server@1.0.0-rc.18
  - @hot-updater/cli-tools@1.0.0-rc.17

## 1.0.0-rc.19

### Patch Changes

- 038c804: Check console access before a server function reads its input, so a signed-out request gets 401 instead of a validation error. One request asks the auth adapter once.
- 038c804: A signed-out visit to Insights, Distribution, Installations, or API keys renders the sign-in page instead of failing the server render. The feature guard no longer keeps its refused read in the query cache, whose 401 Response the render could not serialize.
- Updated dependencies [038c804]
  - @hot-updater/server@1.0.0-rc.17

## 1.0.0-rc.18

### Minor Changes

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

### Patch Changes

- d482b13: Bundle child counts come from each base bundle's reference counter alone. `HotUpdaterCoreApi` gains `countBundleChildren(ids)`, which reads the bundle rows in one batch and no patches, and admin API protocol 2 gains `GET /bundles/child-counts?ids=...` (1 to 100 IDs) for a standalone server. The console's patch counts use it instead of reading each bundle with its own patches.
- d482b13: The All events list reads one time range, newest first: the last 24 hours, 7 days (the default), 30 days, or 90 days, ending when the list loads or the range changes. Changing the range returns to the first page, and the URL keeps it. Pages stop at the range start: a range without events, and its last page, say so and offer the next longer range. An empty page after a full one says there are no older events, in All events and in installation history.
- d482b13: Insights shows unique counts as estimates and reads one period end. DAU, WAU, MAU, the active users per interval, and a release's unique users come from HyperLogLog sketches, so they show as "≈ 1,234" with an Estimated label for hover and screen readers; zero stays exact. App usage and release health now end with the current UTC hour, as the reporting overview does, so a report counts as soon as the server records it instead of after the hour ends.
- d482b13: The console's Insights on/off check for a self-hosted server asks for one event of the last hour, so it reads at most two days instead of walking up to 90 empty ones.
- 23a972d: The console shows only the features whose plugins the server runs.
  - **Navigation:** Insights appears when the server runs `insights()`, and API keys when it runs `apiKeys()`. A feature's page opened without its plugin names the plugin to add and links to the console deployment guide.
  - **Bundles:** the list's Insights column and the bundle detail's Insights card appear only where the console reads release activity, instead of a "—" or a note.
  - **`standaloneRepository`:** the console reads the server's plugins once, from its admin `/version`, instead of asking the Insights events route. When the server runs `insights()`, Insights opens on All events with its events and installations; usage, bundle activity, and API keys need the database config. A server on an older `@hot-updater/server` lists no plugins on `/version`, so its console shows neither Insights nor API keys until the server is upgraded.
  - **Server functions:** every Insights and API key server function checks its feature first, and refuses one the console does not serve with the same not-found error.

- 228b6c7: Remove the legacy database contract. Every database runs on the storage engine, and core, its plugins, and the admin API are the only way to its data. Release candidate databases are recreated, not converted.
  - **Databases:** a provider returns an `EngineDatabase`, `{ name, adapter, dispose? }`, with `provider`, `createMigrator`, and `generateSchema` for `hot-updater db` where it has them. `createEngineDatabase({ name, adapter })` from `@hot-updater/server/database` puts the adapter behind the schema fence with the built-in settings; `builtInSchema`, `builtInSettings`, and `migrateBuiltInSchema` are the built-in tables, their settings rows, and their migration. `DatabasePlugin`, `createDatabasePlugin`, `createDatabaseClient`, the model and commit types, `commitReleaseCatalogMutation(s)`, and `BundleRepository` are gone.
  - **`createHotUpdater`:** takes `{ database, storage?, plugins?, clientAccess? }`; `plugins` defaults to none. `clientAccess` is `"public"`, or absent when a plugin provides clientAuth. A `clientAccess` object is a type error whose message names `apiKeys()`, and at startup a `HotUpdaterConfigError` that names it too. The instance is `{ handlers, core, api, adapterName }`: bundle, channel, release, Insights, and API key methods on it are gone; use `core` and the plugins' `api`. `registerApiKey`, `createApiKey`, `provisionApiKey`, and `createHandlers` are no longer exported; the `apiKeys()` plugin's API does the same work.
  - **Handlers:** client routes read catalogs and artifacts through core. The admin API speaks protocol 2 only: `v=2` is accepted and changes nothing, and `POST /database/commit`, `POST /bundles`, and `DELETE /bundles/:id` are gone (deploy with `POST /releases`, delete with `POST /bundles/delete`). `PATCH /bundles/:id` answers 204. The Insights routes come from `insights()`; without it they answer 204 with `x-hot-updater-insights: disabled`.
  - **Schema:** generated SQL, Drizzle, and Prisma schemas have no database foreign keys; the engine keeps references. CockroachDB and SQL Server are no longer supported, and `relationMode` is gone. The checked-in Postgres and Supabase SQL is regenerated.
  - **Providers:** `postgres`, `d1Database`, `supabaseDatabase`, `firebaseDatabase`, and `dynamoDB` return engine databases. `dynamoDB` invalidates the cached update-check routes after a write that changes a Release Catalog.
  - **`standaloneRepository`:** is `{ name, core, fetchAdmin }` over admin API protocol 2; its protocol 1 reads and custom bundle `routes` are gone.
  - **`@hot-updater/test-utils`:** `setupDatabaseTestSuite` runs core, bundles, the Release Catalog contract, and Insights through admin API protocol 2 over HTTP, and with `createInsightsModel` the Insights report contract. It replaces `setupDatabasePluginTestSuite` and `setupDatabaseClientTestSuite`. `setupBundleMethodsTestSuite` and `setupReleaseCatalogTestSuite` take `{ getClient }` on protocol 2.
  - **CLI and console:** they read and write through core only. `hot-updater api-key` manages keys through the config's `apiKeys()` plugin, and the console runs the config's `plugins`: without them, Insights and API keys are off.

- Updated dependencies [152db48]
- Updated dependencies [23a972d]
- Updated dependencies [802374f]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [fe03f59]
- Updated dependencies [8d60f68]
- Updated dependencies [294c53f]
- Updated dependencies [d482b13]
- Updated dependencies [94470aa]
- Updated dependencies [2431c0a]
- Updated dependencies [7758a1e]
- Updated dependencies [7ba867c]
- Updated dependencies [94b56f3]
- Updated dependencies [d482b13]
- Updated dependencies [b3576f2]
- Updated dependencies [af15ef3]
- Updated dependencies [aee193e]
- Updated dependencies [0f670c5]
- Updated dependencies [ad00722]
- Updated dependencies [d7df92c]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d3a5570]
- Updated dependencies [d482b13]
- Updated dependencies [d3a5570]
- Updated dependencies [f6ffb68]
- Updated dependencies [d482b13]
- Updated dependencies [c68e9f3]
- Updated dependencies [d482b13]
- Updated dependencies [e542054]
- Updated dependencies [73b8920]
- Updated dependencies [065c457]
- Updated dependencies [8a03eb2]
- Updated dependencies [ff1e565]
- Updated dependencies [d482b13]
- Updated dependencies [aee193e]
- Updated dependencies [152db48]
- Updated dependencies [228b6c7]
- Updated dependencies [eef9466]
- Updated dependencies [065c457]
- Updated dependencies [3f30a23]
- Updated dependencies [065c457]
- Updated dependencies [754a73e]
- Updated dependencies [d482b13]
- Updated dependencies [df31037]
- Updated dependencies [a6c00ec]
  - @hot-updater/server@1.0.0-rc.16
  - @hot-updater/plugin-core@1.0.0-rc.16
  - @hot-updater/cli-tools@1.0.0-rc.16

## 1.0.0-rc.17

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

- Updated dependencies [f5fffea]
- Updated dependencies [79c3eea]
- Updated dependencies [d99530b]
- Updated dependencies [39f60f9]
  - @hot-updater/plugin-core@1.0.0-rc.15
  - @hot-updater/server@1.0.0-rc.15
  - @hot-updater/cli-tools@1.0.0-rc.15
  - @hot-updater/core@1.0.0-rc.15

## 1.0.0-rc.16

### Patch Changes

- 3fa24fc: Remove the Bundle Signing page and its inspection API from local and hosted
  Consoles. Console configuration no longer includes signing settings; signing
  and key management remain in the Hot Updater CLI and signing providers.

## 1.0.0-rc.15

### Patch Changes

- 7f3ba17: Distinguish downloaded update events from no-change events with the primary badge style.

## 1.0.0-rc.14

### Minor Changes

- 479c1e5: Report completed bundle downloads separately from applied updates. Persist the running bundle and pending selection, show Downloaded as waiting to apply, and keep Active, Downloaded, and Recovered totals visible above the activity chart tabs. Defer automatic No change reports until the update check finishes. Keep the unreleased 1.0.0 schema in its existing single initialization migration.

### Patch Changes

- Align all Hot Updater packages on 1.0.0-rc.14 for a coordinated release candidate. Future releases continue to use independent package versions.
- b23db5e: Replace shared Insights installation storage with canonical events and provider-private indexes for current installation queries. SQL and MongoDB keep nine access fields and fetch full event payloads only for selected results; DynamoDB counts compact scope entries. Custom providers implement `recordEvent({ event })`, `findLatestEvents`, and explicit `countLatestEvents` predicates without lifecycle helpers. Move ancillary event fields into typed `metadata`, reusing Bundle JSON conventions, while preserving SDK requests and Console responses.

  This changes the unreleased 1.0.0 initialization and custom database contract from the previous installation-row design. The read-cost fix preserves the canonical-event contract and keeps current-state queries independent of retained event history. Append and index updates are atomic; measured read/write costs are documented.

- Updated dependencies [479c1e5]
- Updated dependencies
- Updated dependencies [b23db5e]
  - @hot-updater/server@1.0.0-rc.14
  - @hot-updater/plugin-core@1.0.0-rc.14
  - @hot-updater/bsdiff@1.0.0-rc.14
  - @hot-updater/cli-tools@1.0.0-rc.14
  - @hot-updater/core@1.0.0-rc.14

## 1.0.0-rc.11

### Patch Changes

- 1e42b0b: Preserve Insights pagination history across browser reloads so page numbers and Previous buttons stay correct for events, installation searches, and installation history.

## 1.0.0-rc.10

### Patch Changes

- 21520c7: Fix mobile Safari sidebar rendering by using the shared shadcn Sheet, with accessible dismissal and automatic closing when a navigation link is selected.

## 1.0.0-rc.9

### Patch Changes

- 3385448: Send JSON sign-out requests so hosted authentication handlers accept logout from the sidebar and access-denied screen.

## 1.0.0-rc.8

### Patch Changes

- 6108b6d: Align the App usage and Distribution card heights in the Insights desktop layout and keep the distribution action at the bottom.
- f9686ed: Expose sign out in the sidebar for authenticated hosted consoles.

## 1.0.0-rc.7

### Patch Changes

- 24653fd: Add app usage trends and app-version/platform distributions to Insights. Share platform, channel, and app-version filters across usage and bundle activity, with independent reporting periods and a single DAU, WAU, or MAU metric for the App usage period. Add distribution drill-downs with per-version bundle usage, 20-row pagination, and preserved filter context. Reuse the existing reporting events and database plugin contract.
- 8a331bf: Label the Insights 30-day reporting installation count as MAU, with its installation-based definition available from an info tooltip on hover, keyboard focus, or tap. Replace the channel text field with a searchable shadcn combobox. Keep the existing platform/channel scope and rolling 30-day calculation.

## 1.0.0-rc.6

### Patch Changes

- 663d8e9: Refine Insights with a compact platform and channel toolbar, standard shadcn period tabs, and underlined Active/Rollback tabs. Give the activity chart more space and move All events into its footer. Correct card header alignment and remove the custom high-contrast button styles.

  Show three event outcomes with visible descriptions: Update applied, No change, and Rolled back. Treat release adoption that reuses the same files as No change, and show its current files once instead of an unchanged From/To pair.

  Use a 24-hour, hourly activity chart in Bundle Detail while preserving the 30-day activity summaries in the Bundles list.

- Updated dependencies [663d8e9]
  - @hot-updater/server@1.0.0-rc.3
  - @hot-updater/plugin-core@1.0.0-rc.3
  - @hot-updater/cli-tools@1.0.0-rc.3

## 1.0.0-rc.5

### Patch Changes

- 5c8972c: Display observed Active points in the compact bundle chart even when reports exist in only one time interval.
- c3f7896: Default Insights to hourly activity over 24 hours and make selected platform, reporting period, and activity filters clear in both themes. Make All events navigation visible and show 20 reports per page. Keep Bundles summaries and Bundle Detail on 30 days.

  Show a 30-day reporting device count above the graph using the existing installation count query.

## 1.0.0-rc.4

### Patch Changes

- 8afd7a8: Restore compact bundle activity summaries and compare all observed bundle IDs over 30 days with Active and Rollback trends.

## 1.0.0-rc.3

### Patch Changes

- 1067058: Show deployment adoption crossovers and recovery-rate spikes in Insights, with shared ID and interval selection, rollout markers, and links to delivery settings.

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

- 483483e: Close the bundle editor after saving changes and refreshing the release table,
  while preserving the open editor and draft when saving fails.
- a837c71: Upgrade verkit to 0.4.0 while preserving canonical app-version strings and
  Doctor's package-version compatibility checks with the new parsed SemVer
  return values. Upgrade the workspace build tool tsdown to 0.22.14.
- f48521a: Align the console ID, `HotUpdater.getBundleId()`, update-check results, completion callbacks, and `bundle list/show` with the selected update identity so promotions sharing an artifact remain distinguishable. The getter can reflect a staged update before reload. Remove the prerelease `getReleaseId()` getter, keep artifact and crash identities unchanged, and move Artifact IDs into Advanced diagnostics. `bundle list --json` returns the internal rows, and `bundle show` accepts the console ID. Use `HotUpdater.getManifest().bundleId` for BugSnag sourcemap matching.
- Updated dependencies [e6d9ae7]
- Updated dependencies [51300d4]
- Updated dependencies [590ca70]
- Updated dependencies [a837c71]
  - @hot-updater/server@1.0.0-rc.2
  - @hot-updater/plugin-core@1.0.0-rc.2
  - @hot-updater/cli-tools@1.0.0-rc.2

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

- 8145d48: Separate bundle signer identity from the native trust anchor. Signing providers
  now expose public identity only through `getPublicKey()`, while Expo reads its
  public trust-anchor file exclusively from the app config plugin and includes it
  in native fingerprints. Add public-key materialization for Expo and validate
  Expo CNG trust anchors during deploy and doctor without loading signing
  credentials during prebuild.
- Updated dependencies [6d0cdc7]
- Updated dependencies [8145d48]
  - @hot-updater/plugin-core@1.0.0-rc.1
  - @hot-updater/server@1.0.0-rc.1
  - @hot-updater/cli-tools@1.0.0-rc.1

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

- 353e1ca: Package the full Console application behind root and `/vite` exports so a thin
  Vite and Nitro host can deploy it with injected runtime configuration and
  authentication. Keep the CLI console unauthenticated but force it to bind to
  the loopback interface.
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

### Patch Changes

- 467e5f6: Show when a Release cannot currently be selected first by any catalog segment
  or cohort, and surface batched 30-day Bundle movement in the Release list.
- c355c26: Extend Bundle Signing with plugins for a generic remote signing endpoint, AWS
  KMS, and Google Cloud KMS while preserving v0 local `enabled`/`privateKeyPath`
  configuration. Local `publicKeyPath` is optional; signing plugins require it.
  Support public-key-only native/Expo builds and sanitized read-only Console
  inspection. Local PEM is the standard baseline, while AWS KMS and Google Cloud
  KMS provide hardened, non-exportable key custody through optional SDK peers.

  Require RSA keys of at least 2048 bits, validate explicit public-key pins and
  native key matches before deployment, and verify signatures before upload.
  Prevent key generation from overwriting existing files and default to
  cancelling replacement of a different or invalid embedded public key. Existing
  v0 CLI-generated keys meet the key requirements; signing-key changes still
  require a native-first rollout.

- 86f610b: Restore the compact main Console layout and patch-lineage expansion for the
  Bundles table. Keep the Bundle detail form familiar while preserving Release
  analytics and an always-available cohort preview.
- Updated dependencies [3b367e7]
- Updated dependencies [467e5f6]
- Updated dependencies [b424d47]
- Updated dependencies [3b367e7]
- Updated dependencies [9650748]
- Updated dependencies [88c163a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [5a2e1cd]
- Updated dependencies [adb0e40]
- Updated dependencies [e2455c5]
- Updated dependencies [ebe1f64]
- Updated dependencies [c8e24cd]
- Updated dependencies [25af6ef]
- Updated dependencies [c355c26]
- Updated dependencies [3b367e7]
- Updated dependencies [7ec1a46]
- Updated dependencies [3b367e7]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
  - @hot-updater/plugin-core@1.0.0-rc.0
  - @hot-updater/server@1.0.0-rc.0
  - @hot-updater/cli-tools@1.0.0-rc.0
  - @hot-updater/core@1.0.0-rc.0
  - @hot-updater/bsdiff@1.0.0-rc.0

## Unreleased

### Minor Changes

- Add a bundle analytics summary, runtime-backed installation search/history,
  and a dedicated Console installations route for last-known bundle evidence.

## 0.36.0

### Patch Changes

- 9759e8a: Reduce S3 management query work by skipping legacy UUIDv7 artifact traversal, deriving channels from canonical manifest keys, and batching multi-bundle deletion scans and commits. Store new bundle artifacts below `bundles/<bundle-id>` while preserving legacy reads, and add exact target app version filters to the CLI and Console. Add an exclusive-maintenance `hot-updater storage prune` command for orphaned bundle objects and unreferenced shared assets, with an explicit `--dry-run` candidate table, a recent-object protection window, and fail-closed reference validation safeguards.
- Updated dependencies [9759e8a]
  - @hot-updater/server@0.36.0
  - @hot-updater/bsdiff@0.36.0

## 0.35.12

### Patch Changes

- 6e8b32e: Replace the semver dependency with verkit.
- Updated dependencies [6e8b32e]
  - @hot-updater/server@0.35.12
  - @hot-updater/bsdiff@0.35.12

## 0.35.11

### Patch Changes

- @hot-updater/server@0.35.11
- @hot-updater/bsdiff@0.35.11

## 0.35.10

### Patch Changes

- @hot-updater/server@0.35.10
- @hot-updater/bsdiff@0.35.10

## 0.35.9

### Patch Changes

- @hot-updater/bsdiff@0.35.9
- @hot-updater/server@0.35.9

## 0.35.8

### Patch Changes

- @hot-updater/bsdiff@0.35.8
- @hot-updater/server@0.35.8

## 0.35.7

### Patch Changes

- @hot-updater/bsdiff@0.35.7
- @hot-updater/server@0.35.7

## 0.35.6

### Patch Changes

- @hot-updater/bsdiff@0.35.6
- @hot-updater/server@0.35.6

## 0.35.5

### Patch Changes

- @hot-updater/bsdiff@0.35.5
- @hot-updater/server@0.35.5

## 0.35.4

### Patch Changes

- @hot-updater/bsdiff@0.35.4
- @hot-updater/server@0.35.4

## 0.35.3

### Patch Changes

- @hot-updater/bsdiff@0.35.3
- @hot-updater/server@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/bsdiff@0.35.2
- @hot-updater/server@0.35.2

## 0.35.1

### Patch Changes

- @hot-updater/bsdiff@0.35.1
- @hot-updater/server@0.35.1

## 0.35.0

### Patch Changes

- Updated dependencies [4e1b86d]
  - @hot-updater/server@0.35.0
  - @hot-updater/bsdiff@0.35.0

## 0.34.0

### Patch Changes

- Updated dependencies [088f6c1]
- Updated dependencies [7244b65]
  - @hot-updater/server@0.34.0
  - @hot-updater/bsdiff@0.34.0

## 0.33.2

### Patch Changes

- @hot-updater/bsdiff@0.33.2
- @hot-updater/server@0.33.2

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
  - @hot-updater/server@0.33.1
  - @hot-updater/bsdiff@0.33.1

## 0.33.0

### Patch Changes

- 2b9944a: Add batch bundle deletion to the console bundle table and keep table scrolling within the table area.
- Updated dependencies [e914f56]
  - @hot-updater/server@0.33.0
  - @hot-updater/bsdiff@0.33.0

## 0.32.0

### Patch Changes

- 4e6d2ec: Use deterministic content-addressed storage keys for manifest assets, require storage plugins to implement object existence checks, skip uploads when the object already exists, limit deploy upload concurrency, stream hashing/compression work to reduce memory pressure, and report upload progress through 100%.
- Updated dependencies [4e6d2ec]
- Updated dependencies [499e139]
  - @hot-updater/server@0.32.0
  - @hot-updater/bsdiff@0.32.0

## 0.31.4

### Patch Changes

- @hot-updater/bsdiff@0.31.4
- @hot-updater/server@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/bsdiff@0.31.3
- @hot-updater/server@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/bsdiff@0.31.2
- @hot-updater/server@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/bsdiff@0.31.1
- @hot-updater/server@0.31.1

## 0.31.0

### Minor Changes

- 5b0a0f5: Add signed manifest-based diff update support across deploy, server, provider storage, console tooling, and React Native runtime.

### Patch Changes

- Updated dependencies [5b0a0f5]
- Updated dependencies [5b0a0f5]
  - @hot-updater/server@0.31.0
  - @hot-updater/bsdiff@0.31.0

## 0.30.12

### Patch Changes

- @hot-updater/cli-tools@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/cli-tools@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/cli-tools@0.30.10

## 0.30.9

### Patch Changes

- @hot-updater/cli-tools@0.30.9

## 0.30.8

### Patch Changes

- 6019156: refactor(cli-tools): extract `promoteBundle` from `@hot-updater/console` so it can be reused by the CLI

  `promoteBundle` and `createCopiedBundleArchive` move from `@hot-updater/console`'s server-only `lib/server/promoteBundle.ts` into `@hot-updater/cli-tools`. The console's RPC handler now imports from `@hot-updater/cli-tools`. UUIDv7 helpers (`createUUIDv7`, `extractTimestampFromUUIDv7`, `createUUIDv7WithSameTimestamp`) move to `@hot-updater/plugin-core` since they are generic primitives, not console-specific.

  Pure refactor — no behavior change. Existing test coverage moves with the function. This unblocks an upcoming `hot-updater promote` CLI command that calls the same implementation as the console UI.

- Updated dependencies [6019156]
  - @hot-updater/cli-tools@0.30.8

## 0.30.7

### Patch Changes

- Updated dependencies [03fd179]
  - @hot-updater/cli-tools@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/cli-tools@0.30.6

## 0.30.5

### Patch Changes

- @hot-updater/cli-tools@0.30.5

## 0.30.4

### Patch Changes

- @hot-updater/cli-tools@0.30.4

## 0.30.3

### Patch Changes

- @hot-updater/cli-tools@0.30.3

## 0.30.2

### Patch Changes

- @hot-updater/cli-tools@0.30.2

## 0.30.1

### Patch Changes

- 35b8720: feat(console): slider with keyboard input
  - @hot-updater/cli-tools@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/cli-tools@0.30.0

## 0.29.8

### Patch Changes

- 28e14aa: guard pending bundle dialogs in console
  - @hot-updater/cli-tools@0.29.8

## 0.29.7

### Patch Changes

- @hot-updater/cli-tools@0.29.7

## 0.29.6

### Patch Changes

- Updated dependencies [80cce61]
  - @hot-updater/cli-tools@0.29.6

## 0.29.5

### Patch Changes

- @hot-updater/cli-tools@0.29.5

## 0.29.4

### Patch Changes

- @hot-updater/cli-tools@0.29.4

## 0.29.3

### Patch Changes

- d1ffb83: Stale data due to module-level singleton configPromise and shared changedMap across requests
  - @hot-updater/cli-tools@0.29.3

## 0.29.2

### Patch Changes

- Updated dependencies [2a1bc80]
  - @hot-updater/cli-tools@0.29.2

## 0.29.1

### Patch Changes

- @hot-updater/cli-tools@0.29.1

## 0.29.0

### Minor Changes

- a935992: feat: Rollout feature with control from 1% to 100%

### Patch Changes

- d0fe908: fix(console): rebuild copied bundles with fresh uuidv7 ids
- Updated dependencies [a935992]
- Updated dependencies [d0fe908]
  - @hot-updater/cli-tools@0.29.0

## 0.28.0

### Patch Changes

- @hot-updater/cli-tools@0.28.0
- @hot-updater/core@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/cli-tools@0.27.1
- @hot-updater/core@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/cli-tools@0.27.0
  - @hot-updater/core@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/cli-tools@0.26.2
- @hot-updater/core@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- @hot-updater/cli-tools@0.26.1
- @hot-updater/core@0.26.1
- @hot-updater/plugin-core@0.26.1

## 0.26.0

### Patch Changes

- @hot-updater/cli-tools@0.26.0
- @hot-updater/core@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/cli-tools@0.25.14
- @hot-updater/core@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/cli-tools@0.25.13
- @hot-updater/core@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/cli-tools@0.25.12
- @hot-updater/core@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- @hot-updater/cli-tools@0.25.11
- @hot-updater/core@0.25.11
- @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- Updated dependencies [90f9610]
- Updated dependencies [03c5adc]
  - @hot-updater/cli-tools@0.25.10
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/core@0.25.10

## 0.25.9

### Patch Changes

- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9
  - @hot-updater/cli-tools@0.25.9
  - @hot-updater/core@0.25.9

## 0.25.8

### Patch Changes

- @hot-updater/cli-tools@0.25.8
- @hot-updater/core@0.25.8
- @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- @hot-updater/cli-tools@0.25.7
- @hot-updater/core@0.25.7
- @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/cli-tools@0.25.6
- @hot-updater/core@0.25.6
- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/cli-tools@0.25.5
- @hot-updater/core@0.25.5
- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- Updated dependencies [8c83ff2]
  - @hot-updater/cli-tools@0.25.4
  - @hot-updater/core@0.25.4
  - @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/cli-tools@0.25.3
- @hot-updater/core@0.25.3
- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- @hot-updater/cli-tools@0.25.2
- @hot-updater/core@0.25.2
- @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- @hot-updater/cli-tools@0.25.1
- @hot-updater/core@0.25.1
- @hot-updater/plugin-core@0.25.1

## 0.25.0

### Patch Changes

- @hot-updater/cli-tools@0.25.0
- @hot-updater/core@0.25.0
- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/cli-tools@0.24.7
  - @hot-updater/core@0.24.7
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- Updated dependencies [9d7b6af]
  - @hot-updater/cli-tools@0.24.6
  - @hot-updater/core@0.24.6
  - @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- @hot-updater/cli-tools@0.24.5
- @hot-updater/core@0.24.5
- @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4
  - @hot-updater/cli-tools@0.24.4
  - @hot-updater/core@0.24.4

## 0.24.3

### Patch Changes

- @hot-updater/cli-tools@0.24.3
- @hot-updater/core@0.24.3
- @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- @hot-updater/cli-tools@0.24.2
- @hot-updater/core@0.24.2
- @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- @hot-updater/cli-tools@0.24.1
- @hot-updater/core@0.24.1
- @hot-updater/plugin-core@0.24.1

## 0.24.0

### Patch Changes

- @hot-updater/cli-tools@0.24.0
- @hot-updater/core@0.24.0
- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- @hot-updater/cli-tools@0.23.1
- @hot-updater/core@0.23.1
- @hot-updater/plugin-core@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies [e41fb6b]
  - @hot-updater/core@0.23.0
  - @hot-updater/plugin-core@0.23.0
  - @hot-updater/cli-tools@0.23.0

## 0.22.2

### Patch Changes

- @hot-updater/cli-tools@0.22.2
- @hot-updater/core@0.22.2
- @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- 422bf89: feat: delete bundle softly(not storage only db)
  - @hot-updater/cli-tools@0.22.1
  - @hot-updater/core@0.22.1
  - @hot-updater/plugin-core@0.22.1

## 0.22.0

### Patch Changes

- @hot-updater/cli-tools@0.22.0
- @hot-updater/core@0.22.0
- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- @hot-updater/cli-tools@0.21.15
- @hot-updater/plugin-core@0.21.15
- @hot-updater/core@0.21.15

## 0.21.14

### Patch Changes

- @hot-updater/cli-tools@0.21.14
- @hot-updater/core@0.21.14
- @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- @hot-updater/cli-tools@0.21.13
- @hot-updater/core@0.21.13
- @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- Updated dependencies [5c4b98e]
  - @hot-updater/plugin-core@0.21.12
  - @hot-updater/cli-tools@0.21.12
  - @hot-updater/core@0.21.12

## 0.21.11

### Patch Changes

- e2b67d7: fix(cli-tools): esm only package bundle
- 2905e47: feat(server): supports hot-updater database plugin style
- Updated dependencies [d6c3a65]
- Updated dependencies [e2b67d7]
  - @hot-updater/cli-tools@0.21.11
  - @hot-updater/core@0.21.11
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- @hot-updater/cli-tools@0.21.10
- @hot-updater/plugin-core@0.21.10
- @hot-updater/core@0.21.10

## 0.21.9

### Patch Changes

- Updated dependencies [aa399a6]
  - @hot-updater/plugin-core@0.21.9
  - @hot-updater/cli-tools@0.21.9
  - @hot-updater/core@0.21.9

## 0.21.8

### Patch Changes

- Updated dependencies [3fe8c81]
  - @hot-updater/plugin-core@0.21.8
  - @hot-updater/cli-tools@0.21.8
  - @hot-updater/core@0.21.8

## 0.21.7

### Patch Changes

- Updated dependencies [2b408f2]
  - @hot-updater/plugin-core@0.21.7
  - @hot-updater/core@0.21.7

## 0.21.6

### Patch Changes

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

- afb084b: feat: validate bundle file with fileHash
- 036f8f0: feat: support `@hot-updater/server` for self-hosted (WIP)

### Patch Changes

- Updated dependencies [610b2dd]
- Updated dependencies [afb084b]
- Updated dependencies [036f8f0]
  - @hot-updater/plugin-core@0.22.0
  - @hot-updater/core@0.22.0

## 0.20.15

### Patch Changes

- Updated dependencies [526a5ba]
- Updated dependencies [ddf6f2c]
  - @hot-updater/plugin-core@0.20.15
  - @hot-updater/core@0.20.15

## 0.20.14

### Patch Changes

- Updated dependencies [a61fa0e]
  - @hot-updater/plugin-core@0.20.14
  - @hot-updater/core@0.20.14

## 0.20.13

### Patch Changes

- @hot-updater/core@0.20.13
- @hot-updater/plugin-core@0.20.13

## 0.20.12

### Patch Changes

- @hot-updater/core@0.20.12
- @hot-updater/plugin-core@0.20.12

## 0.20.11

### Patch Changes

- Updated dependencies [cb9c05b]
  - @hot-updater/plugin-core@0.20.11
  - @hot-updater/core@0.20.11

## 0.20.10

### Patch Changes

- @hot-updater/core@0.20.10
- @hot-updater/plugin-core@0.20.10

## 0.20.9

### Patch Changes

- @hot-updater/core@0.20.9
- @hot-updater/plugin-core@0.20.9

## 0.20.8

### Patch Changes

- Updated dependencies [ad7c999]
  - @hot-updater/plugin-core@0.20.8
  - @hot-updater/core@0.20.8

## 0.20.7

### Patch Changes

- a92992c: chore(tsdown): failOnWarn true
- Updated dependencies [a92992c]
  - @hot-updater/plugin-core@0.20.7
  - @hot-updater/core@0.20.7

## 0.20.6

### Patch Changes

- Updated dependencies [6a905d8]
  - @hot-updater/plugin-core@0.20.6
  - @hot-updater/core@0.20.6

## 0.20.5

### Patch Changes

- @hot-updater/core@0.20.5
- @hot-updater/plugin-core@0.20.5

## 0.20.4

### Patch Changes

- Updated dependencies [5314b31]
- Updated dependencies [711392b]
  - @hot-updater/plugin-core@0.20.4
  - @hot-updater/core@0.20.4

## 0.20.3

### Patch Changes

- Updated dependencies [e63056a]
  - @hot-updater/plugin-core@0.20.3
  - @hot-updater/core@0.20.3

## 0.20.2

### Patch Changes

- Updated dependencies [0e78fb0]
  - @hot-updater/plugin-core@0.20.2
  - @hot-updater/core@0.20.2

## 0.20.1

### Patch Changes

- b7b83ae: feat(console): promote channel with copy
- Updated dependencies [a3a4a28]
  - @hot-updater/plugin-core@0.20.1
  - @hot-updater/core@0.20.1

## 0.20.0

### Patch Changes

- Updated dependencies [bc8e23d]
  - @hot-updater/plugin-core@0.20.0
  - @hot-updater/core@0.20.0

## 0.19.10

### Patch Changes

- Updated dependencies [2bc52e8]
  - @hot-updater/plugin-core@0.19.10
  - @hot-updater/core@0.19.10

## 0.19.9

### Patch Changes

- @hot-updater/core@0.19.9
- @hot-updater/plugin-core@0.19.9

## 0.19.8

### Patch Changes

- @hot-updater/core@0.19.8
- @hot-updater/plugin-core@0.19.8

## 0.19.7

### Patch Changes

- @hot-updater/core@0.19.7
- @hot-updater/plugin-core@0.19.7

## 0.19.6

### Patch Changes

- Updated dependencies [657a10e]
  - @hot-updater/plugin-core@0.19.6
  - @hot-updater/core@0.19.6

## 0.19.5

### Patch Changes

- 40d28c2: bump rnef
- Updated dependencies [40d28c2]
  - @hot-updater/core@0.19.5
  - @hot-updater/plugin-core@0.19.5

## 0.19.4

### Patch Changes

- Updated dependencies [0ddc955]
  - @hot-updater/plugin-core@0.19.4
  - @hot-updater/core@0.19.4

## 0.19.3

### Patch Changes

- Updated dependencies [0c0ab1d]
  - @hot-updater/plugin-core@0.19.3
  - @hot-updater/core@0.19.3

## 0.19.2

### Patch Changes

- @hot-updater/core@0.19.2
- @hot-updater/plugin-core@0.19.2

## 0.19.1

### Patch Changes

- @hot-updater/core@0.19.1
- @hot-updater/plugin-core@0.19.1

## 0.19.0

### Minor Changes

- 75e82a8: feat(console): prompt channel

### Patch Changes

- Updated dependencies [886809d]
  - @hot-updater/plugin-core@0.19.0
  - @hot-updater/core@0.19.0

## 0.18.5

### Patch Changes

- 494ce31: feat: delete Bundle
- Updated dependencies [494ce31]
  - @hot-updater/plugin-core@0.18.5
  - @hot-updater/core@0.18.5

## 0.18.4

### Patch Changes

- @hot-updater/core@0.18.4
- @hot-updater/plugin-core@0.18.4

## 0.18.3

### Patch Changes

- @hot-updater/core@0.18.3
- @hot-updater/plugin-core@0.18.3

## 0.18.2

### Patch Changes

- 437c98e: fix: pagination doesn't work (edit database spec)
- Updated dependencies [437c98e]
  - @hot-updater/plugin-core@0.18.2
  - @hot-updater/core@0.18.2

## 0.18.1

### Patch Changes

- 8bf8f8f: rspress 2.0.0 and llms.txt
  - @hot-updater/core@0.18.1
  - @hot-updater/plugin-core@0.18.1

## 0.18.0

### Minor Changes

- 73ec434: fingerprint-based update stratgy

### Patch Changes

- Updated dependencies [73ec434]
  - @hot-updater/plugin-core@0.18.0
  - @hot-updater/core@0.18.0
