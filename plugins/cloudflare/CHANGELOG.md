# @hot-updater/cloudflare

## 1.3.0

### Patch Changes

- Updated dependencies [fd519a4]
- Updated dependencies [ead3f20]
  - @hot-updater/protocol@1.3.0
  - @hot-updater/server@1.3.0
  - @hot-updater/cli-tools@1.3.0
  - @hot-updater/plugin-core@1.3.0
  - @hot-updater/storage-s3@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/cli-tools@1.2.15
  - @hot-updater/protocol@1.2.15
  - @hot-updater/server@1.2.15
  - @hot-updater/plugin-core@1.2.15
  - @hot-updater/storage-s3@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/cli-tools@1.2.14
  - @hot-updater/protocol@1.2.14
  - @hot-updater/server@1.2.14
  - @hot-updater/plugin-core@1.2.14
  - @hot-updater/storage-s3@1.2.14

## 1.2.13

### Patch Changes

- bbfc0d7: Migrate Hono runtime templates and dependencies to Hono v5 (`hono` 5.0.6, `@hono/lambda-edge` 1.0.3), replacing removed `app.mount()` calls with `mount()` from `hono/mount` and resolving subpath npm specifiers in Supabase Edge Function import maps.
- @hot-updater/cli-tools@1.2.13
  - @hot-updater/protocol@1.2.13
  - @hot-updater/server@1.2.13
  - @hot-updater/plugin-core@1.2.13
  - @hot-updater/storage-s3@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/cli-tools@1.2.12
  - @hot-updater/server@1.2.12
  - @hot-updater/plugin-core@1.2.12
  - @hot-updater/storage-s3@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/cli-tools@1.2.11
  - @hot-updater/protocol@1.2.11
  - @hot-updater/server@1.2.11
  - @hot-updater/plugin-core@1.2.11
  - @hot-updater/storage-s3@1.2.11

## 1.2.10

### Patch Changes

- Updated dependencies [ab31395]
  - @hot-updater/plugin-core@1.2.10
  - @hot-updater/cli-tools@1.2.10
  - @hot-updater/server@1.2.10
  - @hot-updater/storage-s3@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-core@1.2.9
  - @hot-updater/cli-tools@1.2.9
  - @hot-updater/server@1.2.9
  - @hot-updater/storage-s3@1.2.9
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
  - @hot-updater/cli-tools@1.2.8
  - @hot-updater/storage-s3@1.2.8
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/cli-tools@1.2.7
  - @hot-updater/protocol@1.2.7
  - @hot-updater/server@1.2.7
  - @hot-updater/plugin-core@1.2.7
  - @hot-updater/storage-s3@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/cli-tools@1.2.6
  - @hot-updater/server@1.2.6
  - @hot-updater/plugin-core@1.2.6
  - @hot-updater/storage-s3@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/cli-tools@1.2.5
  - @hot-updater/server@1.2.5
  - @hot-updater/plugin-core@1.2.5
  - @hot-updater/storage-s3@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/cli-tools@1.2.4
  - @hot-updater/protocol@1.2.4
  - @hot-updater/server@1.2.4
  - @hot-updater/plugin-core@1.2.4
  - @hot-updater/storage-s3@1.2.4

## 1.2.3

### Patch Changes

- 2055432: Upgrade the bundled `toml` parser in `@hot-updater/cloudflare`'s `./init` entry from `3.0.0` to `5.0.1` to address CVE-2026-63376 (prototype pollution via `__proto__` key-path desynchronization) and CVE-2026-77465 (uncontrolled recursion on deeply nested TOML input).
- @hot-updater/cli-tools@1.2.3
  - @hot-updater/protocol@1.2.3
  - @hot-updater/server@1.2.3
  - @hot-updater/plugin-core@1.2.3
  - @hot-updater/storage-s3@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/server@1.2.2
  - @hot-updater/plugin-core@1.2.2
  - @hot-updater/cli-tools@1.2.2
  - @hot-updater/storage-s3@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- @hot-updater/server@1.2.1
  - @hot-updater/cli-tools@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-core@1.2.1
  - @hot-updater/storage-s3@1.2.1

## 1.2.0

### Minor Changes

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

- c463534: `secret("<name>")` from `hot-updater` names every credential in `hot-updater.config.ts`. It replaces the `"secret:<name>"` strings and `secretEnv([...])` of earlier 1.2 RCs, so configs written for those RCs break: rerun `init` for a managed config, or edit it as below.

  ```ts
  import { defineConfig, secret } from "hot-updater";

  export default defineConfig({
    storage: r2Storage({
      bucketName: "bundles",
      accountId: "…",
      credentials: {
        accessKeyId: secret("HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID"),
        secretAccessKey: secret("HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY"),
      },
    }),
    database: d1Database({
      databaseId: "…",
      accountId: "…",
      cloudflareApiToken: secret("HOT_UPDATER_CLOUDFLARE_API_TOKEN"),
    }),
    signing: { enabled: true, privateKey: secret("bundle-signing-key") },
    nativeBuild: {
      android: {
        release: { signing: { keystore: secret("release-keystore") } },
      },
      ios: { release: { signing: { ascApiKey: secret("asc-api-key") } } },
    },
  });
  ```

  - `secret()` returns a function an adapter calls on first use, so loading the config reads no secret. Called, it reads the environment or `.env.hotupdater` first, then the config's `secrets` adapter: one call reads every name of the config the environment doesn't set. With `localSecrets()`, an adapter credential must be set in the environment. Values are masked, and reserved names, such as `NODE_OPTIONS`, are refused.
  - `signing.privateKey`, `signing.keystore`, and `signing.ascApiKey` take only `secret()`: a string is a type error, and the CLI refuses it in one line.
  - Storage and database adapters take each credential as a string or a function (plugin-core's `Lazy<T>`), so servers keep passing their own environment's values. `s3Storage`, `dynamoDB`, and `r2Storage` also take access keys whose fields are lazy, and the header values of `standaloneRepository` and `standaloneStorage` may be lazy.
  - `init` writes `secret()` inline and moves an earlier RC config's `secretEnv` helpers to it. `doctor` and `secrets import` find the names in the adapters' `secret()`s.
  - `secrets put bundle-signing-key <key.pem>` moves an existing RSA key (PKCS#1 or PKCS#8, 2048 bits or more) into the secrets store as PKCS#8, reads it back, and prints its public key's SHA-256 fingerprint. A `privateKeyPath` key moves this way without a new trust anchor.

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

- 2ac3af3: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- 565a765: fix(cloudflare): a read that D1 fails with a transient error runs again, so one dropped connection no longer answers an update request with 500.
  - A `SELECT` that D1 fails with an error its guide says to retry (`Network connection lost`, a storage reset, a code-update reset, a transient issue on the remote node, a replica disconnected from its primary) runs up to three times in all, after a short jittered wait. The last error is thrown as before.
  - Writes, schema changes, and other errors are never retried, since a failed write may have committed.

- c7c9ec0: Offer React Native CLI, Expo (React Native), Nitro UI, and Rock (React Native) during setup. Use `--build react-native-cli` for React Native CLI projects. The existing `bare` alias still works. Defer the One adapter package and its setup option. Setup prints the selected SDK, supported client plugin imports, and its native integration guide.
- a8da20c: New projects use the fingerprint update strategy by default.
  - `hot-updater init` writes `updateStrategy: "fingerprint", // or "appVersion"` into a new `hot-updater.config.ts`, and the app code it prints checks with the same strategy: `hotUpdater.wrap({ updateStrategy: "fingerprint" })(App)`. It then writes `fingerprint.json`, which native builds embed and `deploy` targets; commit it. When it can't compute the fingerprint, it names `npx hot-updater fingerprint create` as the next step. Every provider's `init` and the agent scaffold's config use the same default.
  - Init's output reads in order and ends with "Done! 🎉": the provider's steps, then the `fingerprint.json` step, then every next step (the provider's docs link, and any step the fingerprint left), then Done. Each provider's init returns its next steps instead of printing them and Done itself. Mixing package versions still works: with a provider package from before this change, which prints its own next step and Done, init still writes `fingerprint.json` and prints only the step it leaves, if any.
  - Existing projects keep their strategy. Init never adds `updateStrategy` to a config that already exists, and a config that sets none still loads as `appVersion`, so upgrading doesn't retarget apps you already shipped. The app code init prints follows the config it merged into.
  - To switch an existing project to fingerprint, set `updateStrategy: "fingerprint"`, run `npx hot-updater fingerprint create`, commit `fingerprint.json`, and release new native builds. To switch a new project to App Version, set `updateStrategy: "appVersion"` in the config and the app code, delete `fingerprint.json`, and build again. Either switch needs a new native build: builds made before it keep checking by their old strategy and receive no update deployed by the new one.

- 6b45f64: perf(plugin-core): index each multi-valued index table, such as `bundle_events__byBundle`, by its row's key. Replacing a row's entries on a patch or a delete, and the retention prune on PostgreSQL and Supabase, read the whole index table without it.
- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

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

- 4c7a992: fix(doctor): report a database without release labels' schema as unchecked and name its repair, print each issue's commands, and renew an expired Wrangler login in Cloudflare init
  - A dry run of the release label fill now reads one pair's counter and label index first. A database a 1.2 prerelease migrated, which lacks the `label` column or the `label_sequences` table, fails it with the database's error, instead of counting its releases as unlabeled.
  - Doctor reports that failure as `RELEASE_LABELS_UNCHECKED` and names the repair: the three `wrangler d1 execute` statements on Cloudflare, the release's migration run again with `supabase db query` on Supabase, and the migration elsewhere. `RELEASE_LABELS_MISSING` stays for a migrated database whose releases lack labels.
  - Doctor's plain output prints the commands an issue names under its resolution, unless the resolution already spells them out. A resolution ending in ":" was printed without its command.
  - Cloudflare init renews an expired Wrangler login with `wrangler whoami` before it asks for `wrangler login`, so `init --from-env-file` no longer stops at "Cloudflare Wrangler login is required." on a machine that logged in before.

- 5d4d977: The config managed `init` writes names the provider's resources and reads its credentials with `secretEnv`, so a team store in `secrets` shares them: `init` stores them there with `HOT_UPDATER_API_KEY` and reads a missing one back, and `secrets import` moves an existing project's from `.env.hotupdater`. Doctor lists where each `secretEnv` name comes from. The storage and database adapters take a credential as a string or a function.
- 1.2.0-rc.9 includes 1.1.4 and 1.1.5: `neonStorage` from `@hot-updater/neon` stores bundles in Neon Object Storage, and the package re-exports `postgres`; `s3Storage`, `r2Storage`, and `neonStorage` share `@hot-updater/storage-s3`, and `hot-updater storage prune` works on every official storage adapter; `azureBlobStorage` imports `node:stream` statically. Their credentials accept `secret("<name>")` like the other adapters: the access keys of `neonStorage`, `s3Storage`, and `r2Storage` may be lazy, read once on the first request, and `postgres` takes a lazy `connectionString`.

  ```ts
  import { neonStorage, postgres } from "@hot-updater/neon";
  import { defineConfig, secret } from "hot-updater";

  export default defineConfig({
    storage: neonStorage({
      endpoint: "https://br-xxx.storage.c-5.us-east-2.aws.neon.tech",
      bucketName: "hot-updater-bundles",
      credentials: {
        accessKeyId: secret("AWS_ACCESS_KEY_ID"),
        secretAccessKey: secret("AWS_SECRET_ACCESS_KEY"),
      },
    }),
    database: postgres({ connectionString: secret("DATABASE_URL") }),
  });
  ```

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

- Updated dependencies [9c01eab]
- Updated dependencies [819ef19]
- Updated dependencies [f037f9b]
- Updated dependencies [657a6a0]
- Updated dependencies [ba720fd]
- Updated dependencies [39021d1]
- Updated dependencies [b54eddc]
- Updated dependencies [51c4afb]
- Updated dependencies [24fc70c]
- Updated dependencies [dd7db4b]
- Updated dependencies [6276804]
- Updated dependencies [610f038]
- Updated dependencies [f7884ec]
- Updated dependencies [9851868]
- Updated dependencies [d7f02a6]
- Updated dependencies [21cf534]
- Updated dependencies [13cb1ee]
- Updated dependencies [3c00e7a]
- Updated dependencies [8c675a2]
- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
- Updated dependencies [ad99046]
- Updated dependencies [43605fd]
- Updated dependencies [28dfe97]
- Updated dependencies [e97d063]
- Updated dependencies [36e1f23]
- Updated dependencies [c7c9ec0]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1e72e05]
- Updated dependencies [acd3794]
- Updated dependencies [a8da20c]
- Updated dependencies [42f5b23]
- Updated dependencies [a5daa89]
- Updated dependencies [709997a]
- Updated dependencies [8a440e3]
- Updated dependencies [7709b2b]
- Updated dependencies [6b45f64]
- Updated dependencies [2e3f250]
- Updated dependencies [6b45f64]
- Updated dependencies [ef2db86]
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
- Updated dependencies [6d1b8f8]
- Updated dependencies [4c7a992]
- Updated dependencies [1ad0ebe]
- Updated dependencies [4f7650b]
- Updated dependencies [5d4d977]
- Updated dependencies [69225c7]
- Updated dependencies [89cd5ce]
- Updated dependencies [d840def]
- Updated dependencies
- Updated dependencies [f5cffc0]
- Updated dependencies [08aee10]
- Updated dependencies [d4341b4]
- Updated dependencies [79c81f6]
- Updated dependencies [21cfeec]
- Updated dependencies [4d8e0d2]
- Updated dependencies [a823198]
- Updated dependencies [1e85609]
- Updated dependencies [ed37acf]
- Updated dependencies [b70e4ef]
- Updated dependencies [a2d057c]
- Updated dependencies [0d8a448]
- Updated dependencies [41444fa]
- Updated dependencies [6b45f64]
- Updated dependencies [b78660b]
- Updated dependencies [4c10736]
- Updated dependencies [effac38]
- Updated dependencies [29bc1e6]
- Updated dependencies [e9edd9f]
- Updated dependencies [f3989de]
- Updated dependencies [12ff126]
- Updated dependencies [fd2aa7e]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
- Updated dependencies [4e4ddfb]
- Updated dependencies [ee805d9]
- Updated dependencies [97f063d]
- Updated dependencies [20006f2]
- Updated dependencies [c0e1572]
- Updated dependencies [f424a4e]
- Updated dependencies [3d95e55]
- Updated dependencies [f1f0d01]
- Updated dependencies [211e584]
- Updated dependencies [f35618e]
- Updated dependencies [8e77373]
- Updated dependencies [c463534]
- Updated dependencies [5427f56]
- Updated dependencies [f017e61]
- Updated dependencies [cc31804]
- Updated dependencies [5e7a045]
- Updated dependencies [2fd1c83]
- Updated dependencies [ef790db]
- Updated dependencies [5358377]
- Updated dependencies [a699856]
- Updated dependencies [a402c84]
  - @hot-updater/cli-tools@1.2.0
  - @hot-updater/plugin-core@1.2.0
  - @hot-updater/protocol@1.2.0
  - @hot-updater/server@1.2.0
  - @hot-updater/storage-s3@1.2.0

## 1.2.0-rc.65

### Patch Changes

- c7c9ec0: Offer React Native CLI, Expo (React Native), Nitro UI, and Rock (React Native) during setup. Use `--build react-native-cli` for React Native CLI projects. The existing `bare` alias still works. Defer the One adapter package and its setup option. Setup prints the selected SDK, supported client plugin imports, and its native integration guide.
- Updated dependencies [13cb1ee]
- Updated dependencies [c7c9ec0]
  - @hot-updater/cli-tools@1.2.0-rc.65
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-core@1.2.0-rc.65
  - @hot-updater/server@1.2.0-rc.65
  - @hot-updater/storage-s3@1.2.0-rc.65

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
  - @hot-updater/storage-s3@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.63
  - @hot-updater/protocol@1.2.0-rc.63
  - @hot-updater/server@1.2.0-rc.63
  - @hot-updater/plugin-core@1.2.0-rc.63
  - @hot-updater/storage-s3@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.62
  - @hot-updater/protocol@1.2.0-rc.62
  - @hot-updater/server@1.2.0-rc.62
  - @hot-updater/plugin-core@1.2.0-rc.62
  - @hot-updater/storage-s3@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.61
  - @hot-updater/protocol@1.2.0-rc.61
  - @hot-updater/server@1.2.0-rc.61
  - @hot-updater/plugin-core@1.2.0-rc.61
  - @hot-updater/storage-s3@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- 2ac3af3: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- @hot-updater/cli-tools@1.2.0-rc.60
  - @hot-updater/protocol@1.2.0-rc.60
  - @hot-updater/server@1.2.0-rc.60
  - @hot-updater/plugin-core@1.2.0-rc.60
  - @hot-updater/storage-s3@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- Updated dependencies [ef2db86]
  - @hot-updater/plugin-core@1.2.0-rc.59
  - @hot-updater/server@1.2.0-rc.59
  - @hot-updater/cli-tools@1.2.0-rc.59
  - @hot-updater/storage-s3@1.2.0-rc.59
  - @hot-updater/protocol@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- Updated dependencies [7709b2b]
- Updated dependencies [e7ae1dc]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0-rc.58
  - @hot-updater/server@1.2.0-rc.58
  - @hot-updater/cli-tools@1.2.0-rc.58
  - @hot-updater/plugin-core@1.2.0-rc.58
  - @hot-updater/storage-s3@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- Updated dependencies [4f7650b]
  - @hot-updater/server@1.2.0-rc.57
  - @hot-updater/cli-tools@1.2.0-rc.57
  - @hot-updater/protocol@1.2.0-rc.57
  - @hot-updater/plugin-core@1.2.0-rc.57
  - @hot-updater/storage-s3@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.56
  - @hot-updater/protocol@1.2.0-rc.56
  - @hot-updater/server@1.2.0-rc.56
  - @hot-updater/plugin-core@1.2.0-rc.56
  - @hot-updater/storage-s3@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.55
  - @hot-updater/protocol@1.2.0-rc.55
  - @hot-updater/server@1.2.0-rc.55
  - @hot-updater/plugin-core@1.2.0-rc.55
  - @hot-updater/storage-s3@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.54
  - @hot-updater/protocol@1.2.0-rc.54
  - @hot-updater/server@1.2.0-rc.54
  - @hot-updater/plugin-core@1.2.0-rc.54
  - @hot-updater/storage-s3@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.53
  - @hot-updater/protocol@1.2.0-rc.53
  - @hot-updater/server@1.2.0-rc.53
  - @hot-updater/plugin-core@1.2.0-rc.53
  - @hot-updater/storage-s3@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- Updated dependencies [610f038]
- Updated dependencies [f35618e]
  - @hot-updater/plugin-core@1.2.0-rc.52
  - @hot-updater/server@1.2.0-rc.52
  - @hot-updater/cli-tools@1.2.0-rc.52
  - @hot-updater/storage-s3@1.2.0-rc.52
  - @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- 565a765: fix(cloudflare): a read that D1 fails with a transient error runs again, so one dropped connection no longer answers an update request with 500.
  - A `SELECT` that D1 fails with an error its guide says to retry (`Network connection lost`, a storage reset, a code-update reset, a transient issue on the remote node, a replica disconnected from its primary) runs up to three times in all, after a short jittered wait. The last error is thrown as before.
  - Writes, schema changes, and other errors are never retried, since a failed write may have committed.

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

- Updated dependencies [4c7a992]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
  - @hot-updater/server@1.2.0-rc.51
  - @hot-updater/protocol@1.2.0-rc.51
  - @hot-updater/plugin-core@1.2.0-rc.51
  - @hot-updater/cli-tools@1.2.0-rc.51
  - @hot-updater/storage-s3@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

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
  - @hot-updater/storage-s3@1.2.0-rc.50
  - @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- Updated dependencies [c0e1572]
  - @hot-updater/cli-tools@1.2.0-rc.49
  - @hot-updater/protocol@1.2.0-rc.49
  - @hot-updater/server@1.2.0-rc.49
  - @hot-updater/plugin-core@1.2.0-rc.49
  - @hot-updater/storage-s3@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.48
  - @hot-updater/protocol@1.2.0-rc.48
  - @hot-updater/server@1.2.0-rc.48
  - @hot-updater/plugin-core@1.2.0-rc.48
  - @hot-updater/storage-s3@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- Updated dependencies [a699856]
  - @hot-updater/cli-tools@1.2.0-rc.47
  - @hot-updater/protocol@1.2.0-rc.47
  - @hot-updater/server@1.2.0-rc.47
  - @hot-updater/plugin-core@1.2.0-rc.47
  - @hot-updater/storage-s3@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.46
  - @hot-updater/protocol@1.2.0-rc.46
  - @hot-updater/server@1.2.0-rc.46
  - @hot-updater/plugin-core@1.2.0-rc.46
  - @hot-updater/storage-s3@1.2.0-rc.46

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
  - @hot-updater/storage-s3@1.2.0-rc.45
  - @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- 6b45f64: perf(plugin-core): index each multi-valued index table, such as `bundle_events__byBundle`, by its row's key. Replacing a row's entries on a patch or a delete, and the retention prune on PostgreSQL and Supabase, read the whole index table without it.
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
  - @hot-updater/plugin-core@1.2.0-rc.44
  - @hot-updater/cli-tools@1.2.0-rc.44
  - @hot-updater/server@1.2.0-rc.44
  - @hot-updater/storage-s3@1.2.0-rc.44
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
  - @hot-updater/storage-s3@1.2.0-rc.43
  - @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.42
  - @hot-updater/protocol@1.2.0-rc.42
  - @hot-updater/server@1.2.0-rc.42
  - @hot-updater/plugin-core@1.2.0-rc.42
  - @hot-updater/storage-s3@1.2.0-rc.42

## 1.2.0-rc.41

### Patch Changes

- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41
  - @hot-updater/plugin-core@1.2.0-rc.41
  - @hot-updater/server@1.2.0-rc.41
  - @hot-updater/cli-tools@1.2.0-rc.41
  - @hot-updater/storage-s3@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.40
  - @hot-updater/protocol@1.2.0-rc.40
  - @hot-updater/server@1.2.0-rc.40
  - @hot-updater/plugin-core@1.2.0-rc.40
  - @hot-updater/storage-s3@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.39
  - @hot-updater/protocol@1.2.0-rc.39
  - @hot-updater/server@1.2.0-rc.39
  - @hot-updater/plugin-core@1.2.0-rc.39
  - @hot-updater/storage-s3@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.38
  - @hot-updater/protocol@1.2.0-rc.38
  - @hot-updater/server@1.2.0-rc.38
  - @hot-updater/plugin-core@1.2.0-rc.38
  - @hot-updater/storage-s3@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.37
  - @hot-updater/protocol@1.2.0-rc.37
  - @hot-updater/server@1.2.0-rc.37
  - @hot-updater/plugin-core@1.2.0-rc.37
  - @hot-updater/storage-s3@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.36
  - @hot-updater/protocol@1.2.0-rc.36
  - @hot-updater/server@1.2.0-rc.36
  - @hot-updater/plugin-core@1.2.0-rc.36
  - @hot-updater/storage-s3@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- Updated dependencies [f1f0d01]
  - @hot-updater/server@1.2.0-rc.35
  - @hot-updater/plugin-core@1.2.0-rc.35
  - @hot-updater/cli-tools@1.2.0-rc.35
  - @hot-updater/storage-s3@1.2.0-rc.35
  - @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.34
  - @hot-updater/protocol@1.2.0-rc.34
  - @hot-updater/server@1.2.0-rc.34
  - @hot-updater/plugin-core@1.2.0-rc.34
  - @hot-updater/storage-s3@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.33
  - @hot-updater/protocol@1.2.0-rc.33
  - @hot-updater/server@1.2.0-rc.33
  - @hot-updater/plugin-core@1.2.0-rc.33
  - @hot-updater/storage-s3@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.32
  - @hot-updater/protocol@1.2.0-rc.32
  - @hot-updater/server@1.2.0-rc.32
  - @hot-updater/plugin-core@1.2.0-rc.32
  - @hot-updater/storage-s3@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- Updated dependencies [d4341b4]
  - @hot-updater/plugin-core@1.2.0-rc.31
  - @hot-updater/server@1.2.0-rc.31
  - @hot-updater/protocol@1.2.0-rc.31
  - @hot-updater/cli-tools@1.2.0-rc.31
  - @hot-updater/storage-s3@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.30
  - @hot-updater/protocol@1.2.0-rc.30
  - @hot-updater/server@1.2.0-rc.30
  - @hot-updater/plugin-core@1.2.0-rc.30
  - @hot-updater/storage-s3@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.29
  - @hot-updater/protocol@1.2.0-rc.29
  - @hot-updater/server@1.2.0-rc.29
  - @hot-updater/plugin-core@1.2.0-rc.29
  - @hot-updater/storage-s3@1.2.0-rc.29

## 1.2.0-rc.28

### Patch Changes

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

- Updated dependencies [43605fd]
- Updated dependencies [b03f1be]
  - @hot-updater/plugin-core@1.2.0-rc.28
  - @hot-updater/server@1.2.0-rc.28
  - @hot-updater/protocol@1.2.0-rc.28
  - @hot-updater/cli-tools@1.2.0-rc.28
  - @hot-updater/storage-s3@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
  - @hot-updater/cli-tools@1.2.0-rc.27
  - @hot-updater/storage-s3@1.2.0-rc.27
  - @hot-updater/protocol@1.2.0-rc.27
  - @hot-updater/server@1.2.0-rc.27
  - @hot-updater/plugin-core@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- Updated dependencies [acd3794]
- Updated dependencies [f424a4e]
- Updated dependencies [a402c84]
  - @hot-updater/cli-tools@1.2.0-rc.26
  - @hot-updater/protocol@1.2.0-rc.26
  - @hot-updater/server@1.2.0-rc.26
  - @hot-updater/plugin-core@1.2.0-rc.26
  - @hot-updater/storage-s3@1.2.0-rc.26

## 1.2.0-rc.25

### Patch Changes

- Updated dependencies [a2d057c]
- Updated dependencies [0d8a448]
- Updated dependencies [211e584]
- Updated dependencies [5427f56]
  - @hot-updater/cli-tools@1.2.0-rc.25
  - @hot-updater/server@1.2.0-rc.25
  - @hot-updater/plugin-core@1.2.0-rc.25
  - @hot-updater/protocol@1.2.0-rc.25
  - @hot-updater/storage-s3@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- Updated dependencies [69225c7]
  - @hot-updater/cli-tools@1.2.0-rc.24
  - @hot-updater/protocol@1.2.0-rc.24
  - @hot-updater/server@1.2.0-rc.24
  - @hot-updater/plugin-core@1.2.0-rc.24
  - @hot-updater/storage-s3@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.23
  - @hot-updater/protocol@1.2.0-rc.23
  - @hot-updater/server@1.2.0-rc.23
  - @hot-updater/plugin-core@1.2.0-rc.23
  - @hot-updater/storage-s3@1.2.0-rc.23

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
  - @hot-updater/storage-s3@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.21
  - @hot-updater/protocol@1.2.0-rc.21
  - @hot-updater/server@1.2.0-rc.21
  - @hot-updater/plugin-core@1.2.0-rc.21
  - @hot-updater/storage-s3@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- Updated dependencies [1e72e05]
  - @hot-updater/plugin-core@1.2.0-rc.20
  - @hot-updater/cli-tools@1.2.0-rc.20
  - @hot-updater/server@1.2.0-rc.20
  - @hot-updater/storage-s3@1.2.0-rc.20
  - @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.19
  - @hot-updater/protocol@1.2.0-rc.19
  - @hot-updater/server@1.2.0-rc.19
  - @hot-updater/plugin-core@1.2.0-rc.19
  - @hot-updater/storage-s3@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- Updated dependencies [42f5b23]
  - @hot-updater/plugin-core@1.2.0-rc.18
  - @hot-updater/cli-tools@1.2.0-rc.18
  - @hot-updater/server@1.2.0-rc.18
  - @hot-updater/storage-s3@1.2.0-rc.18
  - @hot-updater/protocol@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- a8da20c: New projects use the fingerprint update strategy by default.
  - `hot-updater init` writes `updateStrategy: "fingerprint", // or "appVersion"` into a new `hot-updater.config.ts`, and the app code it prints checks with the same strategy: `hotUpdater.wrap({ updateStrategy: "fingerprint" })(App)`. It then writes `fingerprint.json`, which native builds embed and `deploy` targets; commit it. When it can't compute the fingerprint, it names `npx hot-updater fingerprint create` as the next step. Every provider's `init` and the agent scaffold's config use the same default.
  - Init's output reads in order and ends with "Done! 🎉": the provider's steps, then the `fingerprint.json` step, then every next step (the provider's docs link, and any step the fingerprint left), then Done. Each provider's init returns its next steps instead of printing them and Done itself. Mixing package versions still works: with a provider package from before this change, which prints its own next step and Done, init still writes `fingerprint.json` and prints only the step it leaves, if any.
  - Existing projects keep their strategy. Init never adds `updateStrategy` to a config that already exists, and a config that sets none still loads as `appVersion`, so upgrading doesn't retarget apps you already shipped. The app code init prints follows the config it merged into.
  - To switch an existing project to fingerprint, set `updateStrategy: "fingerprint"`, run `npx hot-updater fingerprint create`, commit `fingerprint.json`, and release new native builds. To switch a new project to App Version, set `updateStrategy: "appVersion"` in the config and the app code, delete `fingerprint.json`, and build again. Either switch needs a new native build: builds made before it keep checking by their old strategy and receive no update deployed by the new one.

- Updated dependencies [a8da20c]
- Updated dependencies [e9edd9f]
  - @hot-updater/cli-tools@1.2.0-rc.17
  - @hot-updater/protocol@1.2.0-rc.17
  - @hot-updater/server@1.2.0-rc.17
  - @hot-updater/plugin-core@1.2.0-rc.17
  - @hot-updater/storage-s3@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- Updated dependencies [29bc1e6]
  - @hot-updater/cli-tools@1.2.0-rc.16
  - @hot-updater/protocol@1.2.0-rc.16
  - @hot-updater/server@1.2.0-rc.16
  - @hot-updater/plugin-core@1.2.0-rc.16
  - @hot-updater/storage-s3@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- Updated dependencies [effac38]
  - @hot-updater/cli-tools@1.2.0-rc.15
  - @hot-updater/protocol@1.2.0-rc.15
  - @hot-updater/server@1.2.0-rc.15
  - @hot-updater/plugin-core@1.2.0-rc.15
  - @hot-updater/storage-s3@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- Updated dependencies [cc31804]
  - @hot-updater/cli-tools@1.2.0-rc.14
  - @hot-updater/protocol@1.2.0-rc.14
  - @hot-updater/server@1.2.0-rc.14
  - @hot-updater/plugin-core@1.2.0-rc.14
  - @hot-updater/storage-s3@1.2.0-rc.14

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
  - @hot-updater/storage-s3@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.12
  - @hot-updater/protocol@1.2.0-rc.12
  - @hot-updater/server@1.2.0-rc.12
  - @hot-updater/plugin-core@1.2.0-rc.12
  - @hot-updater/storage-s3@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- Updated dependencies [4c10736]
  - @hot-updater/cli-tools@1.2.0-rc.11
  - @hot-updater/protocol@1.2.0-rc.11
  - @hot-updater/server@1.2.0-rc.11
  - @hot-updater/plugin-core@1.2.0-rc.11
  - @hot-updater/storage-s3@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- Updated dependencies [41444fa]
- Updated dependencies [fd2aa7e]
  - @hot-updater/cli-tools@1.2.0-rc.10
  - @hot-updater/protocol@1.2.0-rc.10
  - @hot-updater/server@1.2.0-rc.10
  - @hot-updater/plugin-core@1.2.0-rc.10
  - @hot-updater/storage-s3@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- 1.2.0-rc.9 includes 1.1.4 and 1.1.5: `neonStorage` from `@hot-updater/neon` stores bundles in Neon Object Storage, and the package re-exports `postgres`; `s3Storage`, `r2Storage`, and `neonStorage` share `@hot-updater/storage-s3`, and `hot-updater storage prune` works on every official storage adapter; `azureBlobStorage` imports `node:stream` statically. Their credentials accept `secret("<name>")` like the other adapters: the access keys of `neonStorage`, `s3Storage`, and `r2Storage` may be lazy, read once on the first request, and `postgres` takes a lazy `connectionString`.

  ```ts
  import { neonStorage, postgres } from "@hot-updater/neon";
  import { defineConfig, secret } from "hot-updater";

  export default defineConfig({
    storage: neonStorage({
      endpoint: "https://br-xxx.storage.c-5.us-east-2.aws.neon.tech",
      bucketName: "hot-updater-bundles",
      credentials: {
        accessKeyId: secret("AWS_ACCESS_KEY_ID"),
        secretAccessKey: secret("AWS_SECRET_ACCESS_KEY"),
      },
    }),
    database: postgres({ connectionString: secret("DATABASE_URL") }),
  });
  ```

- Updated dependencies
- Updated dependencies [12ff126]
  - @hot-updater/storage-s3@1.2.0-rc.9
  - @hot-updater/cli-tools@1.2.0-rc.9
  - @hot-updater/protocol@1.2.0-rc.9
  - @hot-updater/server@1.2.0-rc.9
  - @hot-updater/plugin-core@1.2.0-rc.9

## 1.2.0-rc.8

### Minor Changes

- c463534: `secret("<name>")` from `hot-updater` names every credential in `hot-updater.config.ts`. It replaces the `"secret:<name>"` strings and `secretEnv([...])` of earlier 1.2 RCs, so configs written for those RCs break: rerun `init` for a managed config, or edit it as below.

  ```ts
  import { defineConfig, secret } from "hot-updater";

  export default defineConfig({
    storage: r2Storage({
      bucketName: "bundles",
      accountId: "…",
      credentials: {
        accessKeyId: secret("HOT_UPDATER_CLOUDFLARE_R2_ACCESS_KEY_ID"),
        secretAccessKey: secret("HOT_UPDATER_CLOUDFLARE_R2_SECRET_ACCESS_KEY"),
      },
    }),
    database: d1Database({
      databaseId: "…",
      accountId: "…",
      cloudflareApiToken: secret("HOT_UPDATER_CLOUDFLARE_API_TOKEN"),
    }),
    signing: { enabled: true, privateKey: secret("bundle-signing-key") },
    nativeBuild: {
      android: {
        release: { signing: { keystore: secret("release-keystore") } },
      },
      ios: { release: { signing: { ascApiKey: secret("asc-api-key") } } },
    },
  });
  ```

  - `secret()` returns a function an adapter calls on first use, so loading the config reads no secret. Called, it reads the environment or `.env.hotupdater` first, then the config's `secrets` adapter: one call reads every name of the config the environment doesn't set. With `localSecrets()`, an adapter credential must be set in the environment. Values are masked, and reserved names, such as `NODE_OPTIONS`, are refused.
  - `signing.privateKey`, `signing.keystore`, and `signing.ascApiKey` take only `secret()`: a string is a type error, and the CLI refuses it in one line.
  - Storage and database adapters take each credential as a string or a function (plugin-core's `Lazy<T>`), so servers keep passing their own environment's values. `s3Storage`, `dynamoDB`, and `r2Storage` also take access keys whose fields are lazy, and the header values of `standaloneRepository` and `standaloneStorage` may be lazy.
  - `init` writes `secret()` inline and moves an earlier RC config's `secretEnv` helpers to it. `doctor` and `secrets import` find the names in the adapters' `secret()`s.
  - `secrets put bundle-signing-key <key.pem>` moves an existing RSA key (PKCS#1 or PKCS#8, 2048 bits or more) into the secrets store as PKCS#8, reads it back, and prints its public key's SHA-256 fingerprint. A `privateKeyPath` key moves this way without a new trust anchor.

### Patch Changes

- Updated dependencies [8a440e3]
- Updated dependencies [2e3f250]
- Updated dependencies [21cfeec]
- Updated dependencies [c463534]
- Updated dependencies [5358377]
  - @hot-updater/cli-tools@1.2.0-rc.8
  - @hot-updater/plugin-core@1.2.0-rc.8
  - @hot-updater/server@1.2.0-rc.8
  - @hot-updater/protocol@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- Updated dependencies [f3989de]
  - @hot-updater/cli-tools@1.2.0-rc.7
  - @hot-updater/protocol@1.2.0-rc.7
  - @hot-updater/server@1.2.0-rc.7
  - @hot-updater/plugin-core@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.6
  - @hot-updater/protocol@1.2.0-rc.6
  - @hot-updater/server@1.2.0-rc.6
  - @hot-updater/plugin-core@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- 5d4d977: The config managed `init` writes names the provider's resources and reads its credentials with `secretEnv`, so a team store in `secrets` shares them: `init` stores them there with `HOT_UPDATER_API_KEY` and reads a missing one back, and `secrets import` moves an existing project's from `.env.hotupdater`. Doctor lists where each `secretEnv` name comes from. The storage and database adapters take a credential as a string or a function.
- Updated dependencies [dd7db4b]
- Updated dependencies [709997a]
- Updated dependencies [5d4d977]
- Updated dependencies [2fd1c83]
  - @hot-updater/cli-tools@1.2.0-rc.5
  - @hot-updater/plugin-core@1.2.0-rc.5
  - @hot-updater/server@1.2.0-rc.5
  - @hot-updater/protocol@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.4
  - @hot-updater/protocol@1.2.0-rc.4
  - @hot-updater/server@1.2.0-rc.4
  - @hot-updater/plugin-core@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- Updated dependencies [3c00e7a]
  - @hot-updater/cli-tools@1.2.0-rc.3
  - @hot-updater/protocol@1.2.0-rc.3
  - @hot-updater/server@1.2.0-rc.3
  - @hot-updater/plugin-core@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.2
  - @hot-updater/protocol@1.2.0-rc.2
  - @hot-updater/server@1.2.0-rc.2
  - @hot-updater/plugin-core@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.1
  - @hot-updater/protocol@1.2.0-rc.1
  - @hot-updater/server@1.2.0-rc.1
  - @hot-updater/plugin-core@1.2.0-rc.1

## 1.2.0-rc.0

### Minor Changes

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

- 89cd5ce: `hot-updater doctor` reports a database whose schema is behind, and names the command that migrates it.
  - `hot-updater doctor` reads the database `hot-updater.config.ts` names through the schema fence, as the server does, and reports `SCHEMA_MIGRATION_PENDING` with each settings row a migration writes: after upgrading to a release whose schema changed, or after adding a plugin to `plugins`. It checks the release catalogs once the schema passes. A row newer than the CLI expects is `SCHEMA_NEWER_THAN_CLI`; a v0 database is `SCHEMA_NOT_MIGRATABLE`; and a plugin of your own whose stored version differs is `PLUGIN_SCHEMA_CHANGED`, left to its own migration. Doctor names no migration while any of these stands.
  - The managed D1 and Supabase schemas ship as one migration per release that changes them, starting with `0002_hot-updater_1.2.0.sql`, after the unchanged `0001_hot-updater_1.0.0.sql`. Each holds what the earlier ones do not create, with Supabase's apply RPC, its grants, and row-level security for new tables, then every settings row. `hot-updater init`, run again with its saved inputs, applies them.
  - The schema fence's errors send you to `npx hot-updater doctor`, which names the command for the database.
  - The Console shows a migration notice, with the settings and the command, instead of failing on every page while its database needs a migration.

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

## 1.1.22

### Patch Changes

- 2735af4: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- @hot-updater/cli-tools@1.1.22
  - @hot-updater/protocol@1.1.22
  - @hot-updater/server@1.1.22
  - @hot-updater/plugin-core@1.1.22
  - @hot-updater/storage-s3@1.1.22

## 1.1.21

### Patch Changes

- Updated dependencies [ccd81c9]
  - @hot-updater/server@1.1.21
  - @hot-updater/cli-tools@1.1.21
  - @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-core@1.1.21
  - @hot-updater/storage-s3@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/cli-tools@1.1.20
  - @hot-updater/protocol@1.1.20
  - @hot-updater/server@1.1.20
  - @hot-updater/plugin-core@1.1.20
  - @hot-updater/storage-s3@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/cli-tools@1.1.19
  - @hot-updater/protocol@1.1.19
  - @hot-updater/server@1.1.19
  - @hot-updater/plugin-core@1.1.19
  - @hot-updater/storage-s3@1.1.19

## 1.1.18

### Patch Changes

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/server@1.1.18
  - @hot-updater/cli-tools@1.1.18
  - @hot-updater/storage-s3@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/cli-tools@1.1.17
  - @hot-updater/protocol@1.1.17
  - @hot-updater/server@1.1.17
  - @hot-updater/plugin-core@1.1.17
  - @hot-updater/storage-s3@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/cli-tools@1.1.16
  - @hot-updater/server@1.1.16
  - @hot-updater/storage-s3@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/cli-tools@1.1.15
  - @hot-updater/protocol@1.1.15
  - @hot-updater/server@1.1.15
  - @hot-updater/plugin-core@1.1.15
  - @hot-updater/storage-s3@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/cli-tools@1.1.14
  - @hot-updater/server@1.1.14
  - @hot-updater/storage-s3@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/cli-tools@1.1.13
  - @hot-updater/protocol@1.1.13
  - @hot-updater/server@1.1.13
  - @hot-updater/plugin-core@1.1.13
  - @hot-updater/storage-s3@1.1.13

## 1.1.12

### Patch Changes

- Updated dependencies [ab5d8b7]
  - @hot-updater/cli-tools@1.1.12
  - @hot-updater/protocol@1.1.12
  - @hot-updater/server@1.1.12
  - @hot-updater/plugin-core@1.1.12
  - @hot-updater/storage-s3@1.1.12

## 1.1.11

### Patch Changes

- Updated dependencies [06b6564]
  - @hot-updater/cli-tools@1.1.11
  - @hot-updater/storage-s3@1.1.11
  - @hot-updater/protocol@1.1.11
  - @hot-updater/server@1.1.11
  - @hot-updater/plugin-core@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/cli-tools@1.1.10
  - @hot-updater/protocol@1.1.10
  - @hot-updater/server@1.1.10
  - @hot-updater/plugin-core@1.1.10
  - @hot-updater/storage-s3@1.1.10

## 1.1.9

### Patch Changes

- Updated dependencies [949c024]
  - @hot-updater/cli-tools@1.1.9
  - @hot-updater/protocol@1.1.9
  - @hot-updater/server@1.1.9
  - @hot-updater/plugin-core@1.1.9
  - @hot-updater/storage-s3@1.1.9

## 1.1.8

### Patch Changes

- Updated dependencies [c6abcd6]
  - @hot-updater/cli-tools@1.1.8
  - @hot-updater/protocol@1.1.8
  - @hot-updater/server@1.1.8
  - @hot-updater/plugin-core@1.1.8
  - @hot-updater/storage-s3@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/cli-tools@1.1.7
  - @hot-updater/protocol@1.1.7
  - @hot-updater/server@1.1.7
  - @hot-updater/plugin-core@1.1.7
  - @hot-updater/storage-s3@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/cli-tools@1.1.6
  - @hot-updater/protocol@1.1.6
  - @hot-updater/server@1.1.6
  - @hot-updater/plugin-core@1.1.6
  - @hot-updater/storage-s3@1.1.6

## 1.1.5

### Patch Changes

- ef2dc4f: Add `@hot-updater/storage-s3`, the S3 API storage adapter that `s3Storage`, `r2Storage`, and `neonStorage` now share. `hot-updater storage prune` now works on every official storage adapter: `r2Storage` (Node.js and Worker), `supabaseStorage`, and `firebaseStorage` gain `listObjects` and `deleteObjects`, and `standaloneStorage` sends them to the storage service's new `/list` and `/delete-objects` routes.
- Updated dependencies [ef2dc4f]
  - @hot-updater/storage-s3@1.1.5
  - @hot-updater/cli-tools@1.1.5
  - @hot-updater/protocol@1.1.5
  - @hot-updater/server@1.1.5
  - @hot-updater/plugin-core@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/cli-tools@1.1.4
  - @hot-updater/protocol@1.1.4
  - @hot-updater/server@1.1.4
  - @hot-updater/plugin-core@1.1.4

## 1.1.3

### Patch Changes

- @hot-updater/cli-tools@1.1.3
  - @hot-updater/protocol@1.1.3
  - @hot-updater/server@1.1.3
  - @hot-updater/plugin-core@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [007e0c5]
  - @hot-updater/cli-tools@1.1.2
  - @hot-updater/protocol@1.1.2
  - @hot-updater/server@1.1.2
  - @hot-updater/plugin-core@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/cli-tools@1.1.1
  - @hot-updater/protocol@1.1.1
  - @hot-updater/server@1.1.1
  - @hot-updater/plugin-core@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [7eaad78]
- Updated dependencies [60db3ea]
- Updated dependencies [99d0356]
  - @hot-updater/cli-tools@1.1.0
  - @hot-updater/plugin-core@1.1.0
  - @hot-updater/protocol@1.1.0
  - @hot-updater/server@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/cli-tools@1.0.8
  - @hot-updater/protocol@1.0.8
  - @hot-updater/server@1.0.8
  - @hot-updater/plugin-core@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/cli-tools@1.0.7
  - @hot-updater/protocol@1.0.7
  - @hot-updater/server@1.0.7
  - @hot-updater/plugin-core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [5702bf5]
  - @hot-updater/plugin-core@1.0.6
  - @hot-updater/protocol@1.0.6
  - @hot-updater/server@1.0.6
  - @hot-updater/cli-tools@1.0.6

## 1.0.5

### Patch Changes

- @hot-updater/cli-tools@1.0.5
  - @hot-updater/protocol@1.0.5
  - @hot-updater/server@1.0.5
  - @hot-updater/plugin-core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [33bdc32]
  - @hot-updater/cli-tools@1.0.4
  - @hot-updater/protocol@1.0.4
  - @hot-updater/server@1.0.4
  - @hot-updater/plugin-core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [407ec2c]
  - @hot-updater/cli-tools@1.0.3
  - @hot-updater/protocol@1.0.3
  - @hot-updater/server@1.0.3
  - @hot-updater/plugin-core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [ddfb139]
- Updated dependencies [d4d1d07]
  - @hot-updater/cli-tools@1.0.2
  - @hot-updater/protocol@1.0.2
  - @hot-updater/server@1.0.2
  - @hot-updater/plugin-core@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [4e7c9c9]
  - @hot-updater/protocol@1.0.1
  - @hot-updater/cli-tools@1.0.1
  - @hot-updater/server@1.0.1
  - @hot-updater/plugin-core@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/cli-tools@1.0.0
  - @hot-updater/plugin-core@1.0.0
  - @hot-updater/protocol@1.0.0
  - @hot-updater/server@1.0.0

## 1.0.0-rc.47

### Patch Changes

- Updated dependencies [5891d9b]
- Updated dependencies [ccf3e2f]
- Updated dependencies [7132080]
- Updated dependencies [ccf3e2f]
  - @hot-updater/plugin-core@1.0.0-rc.47
  - @hot-updater/protocol@1.0.0-rc.47
  - @hot-updater/server@1.0.0-rc.47
  - @hot-updater/cli-tools@1.0.0-rc.47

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

### Patch Changes

- Updated dependencies [47638d6]
- Updated dependencies [19be90f]
  - @hot-updater/cli-tools@1.0.0-rc.46
  - @hot-updater/protocol@1.0.0-rc.46
  - @hot-updater/plugin-core@1.0.0-rc.46
  - @hot-updater/server@1.0.0-rc.46

## 1.0.0-rc.45

### Minor Changes

- 73c9d9d: The provider packages no longer export `plugins`, the plugins their managed servers run. A config lists its plugins itself, as `hot-updater init` writes them:

  ```ts
  import { apiKeys, insights, remoteConfig } from "hot-updater/plugins";

  export default defineConfig({
    // build, storage, database, ...
    plugins: [apiKeys(), insights(), remoteConfig()],
  });
  ```

  - `@hot-updater/aws`, `@hot-updater/cloudflare`, `@hot-updater/cloudflare/worker`, `@hot-updater/firebase`, `@hot-updater/supabase`, and `@hot-updater/supabase/edge` drop the export. A server or Console config imports the same factories from `@hot-updater/server/plugins`.
  - `hot-updater init --provider <provider>` rewrites a config that still imports `plugins` from a provider package into the list above.
  - Each managed server, the Lambda@Edge function, Worker, Cloud Function, and Edge Function, lists its plugins in its own `createHotUpdater` call. `hot-updater init` vendors `@hot-updater/server/plugins` into the Supabase Edge Function with the other entries it imports.

### Patch Changes

- @hot-updater/cli-tools@1.0.0-rc.45
  - @hot-updater/protocol@1.0.0-rc.45
  - @hot-updater/server@1.0.0-rc.45
  - @hot-updater/plugin-core@1.0.0-rc.45

## 1.0.0-rc.44

### Minor Changes

- 13d2119: Storage adapters return the URL devices download from, and the server no longer serves downloads itself.
  - `s3Storage` and `r2Storage` presign their download URLs again, as in v0: a URL signed with the adapter's credentials that expires in an hour, so devices download from the private bucket. `downloadUrlSigningKey` is removed from both. `s3Storage`'s `getDownloadUrl`, such as `cloudFrontDownloadUrl(...)`, still replaces the presigned URL.
  - `r2Storage` from `@hot-updater/cloudflare/worker` takes `accountId` and `credentials`, R2's S3-compatible credentials, in place of `downloadUrlSigningKey`, and presigns the same URLs; without them it has no `getDownloadUrl`, as a Console needs. The managed Worker reads them from the `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` secrets and the `ACCOUNT_ID` variable, which `hot-updater init` sets in place of `STORAGE_DOWNLOAD_URL_SIGNING_KEY`.
  - The client handler's `GET /storage/:token/:signature` route is removed, with `createStorageDownloadUrl`, `createStorageDownloadPath`, and `parseStorageDownloadPath` from `@hot-updater/plugin-core`. `getDownloadUrl` returns an absolute `http(s)` URL, which the storage adapter test suite requires, and the React Native SDK takes only absolute artifact URLs.

### Patch Changes

- 92971a0: Export official plugin factories from `hot-updater/plugins` and generate explicit plugin arrays in managed configs, matching the server and client configuration pattern.

  Reuse official server factories through the CLI entry when rerunning init, preserve plugin files still needed by existing configs, and propagate Firebase config write failures. Report config shapes that could override the generated plugin list instead of claiming a successful merge.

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
  - @hot-updater/protocol@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- Updated dependencies [23c14fa]
  - @hot-updater/server@1.0.0-rc.43
  - @hot-updater/cli-tools@1.0.0-rc.43
  - @hot-updater/protocol@1.0.0-rc.43
  - @hot-updater/plugin-core@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- @hot-updater/server@1.0.0-rc.42
  - @hot-updater/cli-tools@1.0.0-rc.42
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

## 1.0.0-rc.40

### Patch Changes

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
  - @hot-updater/protocol@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- bbbdd8c: Insights no longer miscounts two report orders. A launch report made, by its event ID, before the installation's latest report is late even after a later report, such as a user switch or the next day's launch, replaced the apply it preceded: it no longer counts a launch and a download of the bundle the installation left, or moves the installation back to it. A download that repeats the installation's pending one, from the same bundle to the same bundle, counts nothing, so a download reported twice before its launch counts once and the launch implies no second one. Both are kept in history as late reports, as before; the Console notes that the installation had already downloaded or run the bundle. Event IDs are made on the device, so a device whose clock jumps back has its launch reports judged late until its clock passes its latest report.
- Updated dependencies [bbbdd8c]
  - @hot-updater/server@1.0.0-rc.38
  - @hot-updater/cli-tools@1.0.0-rc.38
  - @hot-updater/plugin-core@1.0.0-rc.38
  - @hot-updater/protocol@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- 5a5dd3e: Keep an `UNCHANGED` report as an event when it changes what its installation runs, and count each release's downloads, launches, and crashes once per installation. The server compares a report with the installation's latest report and keeps it when it is the installation's first report (**First seen**), a new app version or native build (**App updated**), another bundle with no apply report for it (**Launched**), another Release of the bundle it already runs (**Release adopted**), or another channel. A user switch, and a launch that changes nothing, keep no event, so daily launches cost what they did. All Events and installation history show each change once, with what came before.

  A release's launches count its apply reports and the kept reports that moved an installation onto it when no apply report came. A launch or crash whose download report never arrived counts that download too. A download or apply that arrives after its installation already ran the bundle, as a reload can deliver it, counts nothing and moves no latest report. Once every installation restarts, a release's downloads equal its launches plus crashes. The Console's Bundles list shows **Downloaded**, **Launched**, and **Crashed**, and the bundle detail shows downloads not launched yet; a release of the built-in bundle shows no downloads. Release health's **Adoption** counts launches per interval or as a running total, and the crash rate is crashes ÷ (launches + crashes). `InsightsBundleEventFilter` accepts `UNCHANGED`, under a new `on:` key that `UNCHANGED` rows kept by older servers never used, so those count as no launch. No table changes: no migration is needed.

- Updated dependencies [5a5dd3e]
  - @hot-updater/server@1.0.0-rc.37
  - @hot-updater/cli-tools@1.0.0-rc.37
  - @hot-updater/plugin-core@1.0.0-rc.37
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

## 1.0.0-rc.35

### Patch Changes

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

- @hot-updater/server@1.0.0-rc.30
  - @hot-updater/cli-tools@1.0.0-rc.30
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.29

### Patch Changes

- Updated dependencies [80bb792]
  - @hot-updater/protocol@1.0.0-rc.28
  - @hot-updater/cli-tools@1.0.0-rc.29
  - @hot-updater/server@1.0.0-rc.29
  - @hot-updater/plugin-core@1.0.0-rc.28

## 1.0.0-rc.28

### Patch Changes

- @hot-updater/server@1.0.0-rc.28
  - @hot-updater/cli-tools@1.0.0-rc.28

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.
- Updated dependencies
  - @hot-updater/cli-tools@1.0.0-rc.27
  - @hot-updater/plugin-core@1.0.0-rc.27
  - @hot-updater/protocol@1.0.0-rc.27
  - @hot-updater/server@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.
- Updated dependencies [c9cfed7]
  - @hot-updater/cli-tools@1.0.0-rc.26
  - @hot-updater/plugin-core@1.0.0-rc.26
  - @hot-updater/protocol@1.0.0-rc.26
  - @hot-updater/server@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.
- Updated dependencies [c9cfed7]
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
  - @hot-updater/plugin-core@1.0.0-rc.24
  - @hot-updater/protocol@1.0.0-rc.24
  - @hot-updater/server@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- c9cfed7: Release with the Expo SDK 58 config fix at 1.0.0-rc.23 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/cli-tools@1.0.0-rc.23
  - @hot-updater/plugin-core@1.0.0-rc.23
  - @hot-updater/protocol@1.0.0-rc.23
  - @hot-updater/server@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.
- Updated dependencies [c9cfed7]
  - @hot-updater/cli-tools@1.0.0-rc.22
  - @hot-updater/plugin-core@1.0.0-rc.22
  - @hot-updater/protocol@1.0.0-rc.22
  - @hot-updater/server@1.0.0-rc.22

## 1.0.0-rc.21

### Minor Changes

- b92970f: Each managed provider package has one `./init` entry, which is the provider's whole init:
  - `initProvider`: the inputs init asks for and checks;
  - `runInit`.

  `./iac` is removed. `./init` no longer exports these input helpers:
  - `@hot-updater/aws`: `AWS_AUTH_MODES`, `AwsAuthMode`, `isAwsAuthMode`, `AWS_REGION_VALUES`, `AwsRegionValue`, `isAwsRegionValue`;
  - `@hot-updater/firebase`: `isFirebaseRegion`, `isFirebaseProjectId`;
  - `@hot-updater/supabase`: `SUPABASE_DATABASE_PASSWORD_PROJECT_ID_ENV_KEY`, `SUPABASE_REGION_VALUES`, `SupabaseRegion`, `isSupabaseRegion`, `isSupabaseFunctionName`.

  Update `hot-updater` together with the provider packages:
  - A `hot-updater` CLI at rc.20 or older imports `./iac`, which these provider packages no longer export, so it fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
  - `hot-updater`'s optional peer dependencies on the provider packages now follow its own version, so package managers warn about a mismatch.
  - `hot-updater init` names the version to install and stops:
    - before it edits any file, when the provider package the project has is one whose `./init` has no `runInit` (provider packages up to rc.20);
    - before it creates or changes any resource, when the provider package still fails to load once init has installed its packages.

  `hot-updater init` bundles no provider code. It installs the chosen provider package, imports that package's `./init`, checks the provider's inputs, and then runs `runInit`:
  - **`--from-env-file`** reports problems in two stages:
    - a missing build adapter or provider, before init installs packages;
    - every missing provider input, once init has installed the provider package and before it creates or changes any resource.
  - **`hot-updater init --help` and `hot-updater infra scaffold`** don't need any provider package installed. They read each provider's inputs from the infrastructure templates, which the CLI's build records.

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.
- eebe617: The "Next step" link that `hot-updater init` prints after it sets up AWS, Cloudflare, Firebase, or Supabase opens the provider guide at "Step 3: Add HotUpdater to your project". The old links named headings that the guides do not have, so they opened at the top of the page.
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
  - @hot-updater/cli-tools@1.0.0-rc.21
  - @hot-updater/protocol@1.0.0-rc.21
  - @hot-updater/plugin-core@1.0.0-rc.21
  - @hot-updater/server@1.0.0-rc.21

## 1.0.0-rc.18

### Minor Changes

- 9cd555b: The plugin that provides `clientAuth` describes the credential an app sends in `cli.clientCredential`: its label, header, environment variable, and how to generate and provision it. `@hot-updater/server/db` exports `clientAuthOf`, `generateClientCredential`, and `provisionClientCredential`, which read it from a plugin list.

  Managed init provisions the app's credential through the provider's plugins and prints `HotUpdater.init` with that credential's header, or with no `requestHeaders` when client routes are public; `@hot-updater/cli-tools` exports `renderAppSetup` and `printAppSetup` for it. AWS CloudFront cache and origin-request policies key on the client-route policy's `varyHeaders` instead of a fixed `x-api-key`.

  Agent and infrastructure scaffolds record the server's `clientAuth` in `manifest.json` and render their instructions from it. The helper is `app/provision-client-credential.mjs` with `app/database.config.ts`, and it saves `app/client-credential.local`. `hot-updater doctor` reads the credential's header and variable from the scaffold, and skips the 401 check when client routes are public.

- 9cd555b: A server plugin names the client plugin an app adds to `HotUpdater.init`'s `plugins` in `cli.clientPlugin`, as `{ module, name }`; `insights()` names `insights` from `@hot-updater/react-native/plugins/insights`. `createHotUpdater` checks them at startup: each names an export the app can import, not a reserved word, `App`, or `HotUpdater`, and no two plugins name one export from different modules. `@hot-updater/server/db` exports `clientPluginsOf`, which reads them from a plugin list. Managed init passes them to `printAppSetup`, which imports them and adds them to `plugins`, and agent scaffolds record them in `manifest.json` and render the app code in their instructions from them.

### Patch Changes

- d7f1688: The `HotUpdater.init` snippet that managed `init` prints now adds the Insights client plugin, `plugins: [insights()]` from `@hot-updater/react-native/plugins/insights`, since an app reports to Insights only with it. The CLI's agent setup instructions add the same plugin.
- a084eda: Each provider's schema follows the plugins its server runs.
  - **PostgreSQL:** `sql/bundles.sql` holds core's tables and settings rows. Add the tables and settings rows of the server's plugins, such as `insights()`, with `hot-updater db migrate`.
  - **DynamoDB:** `migrateDynamoDB(config, plugins)` creates the table when it is missing and writes the settings items of core and `plugins`. `hot-updater init` and `dynamodb/schema-settings.json` from `hot-updater infra scaffold` use the managed server's `plugins`, as its IAM policy does.
  - **Firestore:** `migrateFirebaseDatabase(config, plugins)` writes the settings rows of core and `plugins`. `hot-updater init` passes the managed server's `plugins`.
  - **D1 and Supabase:** the checked-in migrations hold the tables of core and of the managed server's plugins, Insights and API keys. `hot-updater db generate` for a server on the REST `d1Database` or on `supabaseDatabase` writes core's tables and those of the plugins it runs.

- 530cca5: Each provider deletes rows past their table's retention with no scheduler. DynamoDB deletes items by Time to Live on `_ttl`: `migrateDynamoDB`, `hot-updater db migrate`, and the managed AWS setup turn it on, and `hot-updater infra scaffold` writes `dynamodb/enable-ttl.json`. Firestore deletes documents by a TTL policy on `expireAt`, declared in `firestore.indexes.json`. Cloudflare D1 and Supabase delete them during writes, in bounded batches, within D1's query limit for one Worker invocation and through Supabase's apply RPC. The D1 and Supabase schemas add the Insights daily and lifetime tables and the indexes pruning walks. A deployment from a 1.0.0 release candidate recreates its database and updates the server, app, and console together.
- b317d49: The PostgreSQL, D1, and Supabase schemas add the Insights update failure counters and sketches, and the `insights_sketches_lifetime` and `insights_failures` tables, under the plugin's schema `1.2.0`, and drop `bundle_event_heads.current_release_id`. The DynamoDB IAM policy covers the two new partitions: rerun `hot-updater init`. A deployment from a 1.0.0 release candidate recreates its database.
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

## 1.0.0-rc.17

### Patch Changes

- Updated dependencies [038c804]
  - @hot-updater/server@1.0.0-rc.17

## 1.0.0-rc.16

### Minor Changes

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

- 8a03eb2: Narrow the database provider query contract to the operators Hot Updater uses. `DatabaseWhere` accepts only `eq`, `gt`, `gte`, `lt`, `lte`, and `in`, and conditions are always joined with AND. The `ne`, `not_in`, `contains`, `starts_with`, and `ends_with` operators, the `connector` (`OR`) and `mode` (`insensitive`) fields, and `findMany`'s `distinctOn` are removed from the types, the input validation, and every official provider.

  Custom providers built on `@hot-updater/plugin-core/internal` can delete their implementations of the removed operators. Validation rejects a where condition with any key other than `field`, `operator`, and `value`, and rejects `distinctOn`, instead of ignoring them.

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

- 228b6c7: Remove the legacy database contract. Every database runs on the storage engine, and core, its plugins, and the admin API are the only way to its data. Release candidate databases are recreated, not converted.
  - **Databases:** a provider returns an `EngineDatabase`, `{ name, adapter, dispose? }`, with `provider`, `createMigrator`, and `generateSchema` for `hot-updater db` where it has them. `createEngineDatabase({ name, adapter })` from `@hot-updater/server/database` puts the adapter behind the schema fence with the built-in settings; `builtInSchema`, `builtInSettings`, and `migrateBuiltInSchema` are the built-in tables, their settings rows, and their migration. `DatabasePlugin`, `createDatabasePlugin`, `createDatabaseClient`, the model and commit types, `commitReleaseCatalogMutation(s)`, and `BundleRepository` are gone.
  - **`createHotUpdater`:** takes `{ database, storage?, plugins?, clientAccess? }`; `plugins` defaults to none. `clientAccess` is `"public"`, or absent when a plugin provides clientAuth. A `clientAccess` object is a type error whose message names `apiKeys()`, and at startup a `HotUpdaterConfigError` that names it too. The instance is `{ handlers, core, api, adapterName }`: bundle, channel, release, Insights, and API key methods on it are gone; use `core` and the plugins' `api`. `registerApiKey`, `createApiKey`, `provisionApiKey`, and `createHandlers` are no longer exported; the `apiKeys()` plugin's API does the same work.
  - **Handlers:** client routes read catalogs and artifacts through core. The admin API speaks protocol 2 only: `v=2` is accepted and changes nothing, and `POST /database/commit`, `POST /bundles`, and `DELETE /bundles/:id` are gone (deploy with `POST /releases`, delete with `POST /bundles/delete`). `PATCH /bundles/:id` answers 204. The Insights routes come from `insights()`; without it they answer 204 with `x-hot-updater-insights: disabled`.
  - **Schema:** generated SQL, Drizzle, and Prisma schemas have no database foreign keys; the engine keeps references. CockroachDB and SQL Server are no longer supported, and `relationMode` is gone. The checked-in Postgres and Supabase SQL is regenerated.
  - **Providers:** `postgres`, `d1Database`, `supabaseDatabase`, `firebaseDatabase`, and `dynamoDB` return engine databases. `dynamoDB` invalidates the cached update-check routes after a write that changes a Release Catalog.
  - **`standaloneRepository`:** is `{ name, core, fetchAdmin }` over admin API protocol 2; its protocol 1 reads and custom bundle `routes` are gone.
  - **`@hot-updater/test-utils`:** `setupDatabaseTestSuite` runs core, bundles, the Release Catalog contract, and Insights through admin API protocol 2 over HTTP, and with `createInsightsModel` the Insights report contract. It replaces `setupDatabasePluginTestSuite` and `setupDatabaseClientTestSuite`. `setupBundleMethodsTestSuite` and `setupReleaseCatalogTestSuite` take `{ getClient }` on protocol 2.
  - **CLI and console:** they read and write through core only. `hot-updater api-key` manages keys through the config's `apiKeys()` plugin, and the console runs the config's `plugins`: without them, Insights and API keys are off.

- 3f30a23: Serve Insights and API keys through plugins.
  - **Insights routes:** `POST /events` and the admin Insights reads come from the `insights()` plugin. Without it, each answers 204 with `x-hot-updater-insights: disabled`.
  - **API keys:** the `apiKeys()` plugin protects client routes with the same header the `clientAccess: { type: "api-key" }` option used, so a server that moves to plugins never falls back to public.
  - **Core reads:** `hotUpdater.core` reads bundles, Releases, Catalogs, and channels. Plugins get the same reads as `ctx.core`, on the same engine. A plugin cannot take the id `core`.
  - **Plugin APIs:** `hotUpdater.api.insights` and `hotUpdater.api.apiKeys` replace `hotUpdater.insights` and `hotUpdater.apiKeys`.
  - **Providers:** `@hot-updater/aws`, `cloudflare`, `firebase`, and `supabase` export `plugins`, their managed server's plugin list (`insights()` and `apiKeys()`). The Lambda, Worker, Cloud Function, and Edge Function templates use it, with the same `x-api-key` header.
  - **CLI:** `generate-standalone-sql` and the missing-export help text use the new options.

### Patch Changes

- d482b13: The agent setup checklists that `hot-updater agent infra` writes describe a 1.0 release candidate's resources the way the upgrade notes do. The Supabase checklist no longer points to a removed commit RPC migration: release candidate tables and functions are dropped and their migrations marked reverted before the push. The Cloudflare checklist treats a D1 database that recorded `0001_hot-updater_1.0.0.sql` without `schema.engine` as incompatible, and the AWS checklist's DynamoDB leading keys match the policy the scaffold writes.
- d482b13: Auto-patch bases match what `deploy` chose before the storage engine. `core.findBaseBundleIds` reads the new bundle's Release Catalog scope in one point read and keeps every enabled bundle release whose target app version range intersects the new target (the same fingerprint, in a fingerprint scope), newest release first, each bundle once and older than the new bundle, up to `patch.maxBaseBundles`. Targets such as `1.x`, `*`, or `>=1.2.0 <2` get bases again, a `*` or `1.x` release serves every version it covers, a release on another patch version of the same minor line no longer takes a slot, and a promoted or republished bundle counts from its newest release.

  `targetBaseCandidateKey` takes the channel name instead of its id, and its key names the catalog scope and the normalized range. The `base_candidates` aggregate and its gauge writes are gone, so each release change writes up to 16 fewer rows; the checked-in D1, Postgres, and Supabase schemas drop the table.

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

- d482b13: `plugins` from `@hot-updater/firebase`, `@hot-updater/supabase/edge`, and `@hot-updater/cloudflare/worker` type-check with `createHotUpdater` in ESM projects. Their exports no longer pin the CommonJS declarations, which referenced the CommonJS types of `@hot-updater/server/plugins` while `createHotUpdater` used the ESM ones.
- ad00722: Provision API keys through the `apiKeys()` plugin, and let core republish a stored bundle.
  - **`core.deploy`:** a deployment may name a bundle the database already holds, as `{ bundleId, release }`. It publishes a new release for that bundle in the release's scope and writes no bundle. A missing bundle refuses with `DatabaseBundleNotFoundError`. `Deployment` is now `BundleDeployment | StoredBundleDeployment`, and admin API protocol 2's `POST /releases` accepts both.
  - **`createDatabasePluginApis`:** it is typed by its plugin list, so `createDatabasePluginApis(database, plugins).apiKeys.provision(...)` needs no cast.
  - **API key provisioning:** `hot-updater init` for AWS, Cloudflare, Firebase, and Supabase registers the app's client key through the provider's `plugins` (the `apiKeys()` plugin its managed server runs) instead of the database plugin's `models.apiKeys`. The agent scaffold's `provision-api-key.mjs` uses the scaffold's `hotUpdater.plugins.ts` the same way.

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

- Updated dependencies [f5fffea]
- Updated dependencies [79c3eea]
- Updated dependencies [d99530b]
- Updated dependencies [39f60f9]
  - @hot-updater/plugin-core@1.0.0-rc.15
  - @hot-updater/server@1.0.0-rc.15
  - @hot-updater/cli-tools@1.0.0-rc.15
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
  - @hot-updater/server@1.0.0-rc.14
  - @hot-updater/plugin-core@1.0.0-rc.14
  - @hot-updater/cli-tools@1.0.0-rc.14
  - @hot-updater/core@1.0.0-rc.14

## 1.0.0-rc.5

### Patch Changes

- 663d8e9: Finalize the unreleased v1 Insights contract with three event types: UPDATE_APPLIED, UNCHANGED, and RECOVERED. Same-file release selection reports UNCHANGED with null source bundle and update strategy while retaining release IDs. Remove RELEASE_ADOPTED from SDK payloads, server ingestion, database validators, and initial v1 schemas. No compatibility alias is accepted.

  Replace adopted outcomes and counters with unchanged in the Insights query API. Refresh all v1 SDK and infrastructure packages together; existing prerelease development databases require their obsolete event rows and constraints to be updated before using this contract.

- Updated dependencies [663d8e9]
  - @hot-updater/server@1.0.0-rc.3
  - @hot-updater/plugin-core@1.0.0-rc.3
  - @hot-updater/cli-tools@1.0.0-rc.3

## 1.0.0-rc.4

### Patch Changes

- ed17bef: Add `hot-updater infra scaffold --provider <provider>` for standalone server
  template extraction without an agent or app build selection. Reuse its extractor
  in `hot-updater agent infra setup` and `hot-updater agent infra upgrade` to
  generate versioned deployment templates and agent instructions for Cloudflare,
  Supabase, AWS, and Firebase. Scaffolds preserve existing edits and provide
  provider-specific verification, resume guidance, and private reusable API-key
  provisioning. Agents apply the files through their available provider tools.

  Connect doctor remediation to the agent commands and require a complete
  version-named Markdown release file for every infrastructure requirement.
  Retain historical files and provide an ordered index so agents can read the
  complete upgrade path, including intermediate releases. Include the
  v0-to-v1 coexistence and native-build transition as the initial upgrade record.
  Share existing provider config builders with the packaged scaffolds.

  Include provider environment guides explaining each variable's purpose,
  conditions and secure source. Guide agents to discover the app and existing
  resources, create missing infrastructure, and ask only for unresolved choices
  or access, without requesting secrets in chat.

  Accept the bundled server prerelease in doctor when running the matching
  prerelease CLI, while retaining generation checks and stable release requirements.
  Check helper runtime prerequisites before provisioning, apply Cloudflare config
  before migrations, and include Firebase download-signing permissions and reusable
  application-default credentials in the onboarding instructions.

## 1.0.0-rc.3

### Minor Changes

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
- Updated dependencies [e6d9ae7]
- Updated dependencies [51300d4]
- Updated dependencies [590ca70]
- Updated dependencies [a837c71]
  - @hot-updater/server@1.0.0-rc.2
  - @hot-updater/plugin-core@1.0.0-rc.2
  - @hot-updater/cli-tools@1.0.0-rc.2

## 1.0.0-rc.2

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
  - @hot-updater/server@1.0.0-rc.1
  - @hot-updater/cli-tools@1.0.0-rc.1

## 1.0.0-rc.1

### Patch Changes

- 469bbe6: Keep the unreleased D1 1.0.0 schema in a single initial migration, including
  required archive and patch byte sizes and their bounds. Remove the incremental
  byte-size migration and its zero backfill defaults. Existing prerelease databases
  are not upgraded in place; use a fresh database for the consolidated schema.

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

- a9ffb2a: Require R2 S3 credentials, drop Wrangler `r2Storage` and Android `stringResourcePaths`. Doctor only targets infrastructure generation 1.0.0. Channel, fingerprint, and signing keys live in AndroidManifest.xml.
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

- a9ffb2a: Create schema 1.0.0 from empty databases only. `db migrate` and `db generate` no longer accept or upgrade v0 schema markers, and managed SQL templates are a single 1.0.0 CREATE.

### Patch Changes

- 3b367e7: Prevent managed init from overwriting existing v0 Workers and Functions when
  the selected compute resource name is already in use. Retry initial AWS Lambda
  creation while a newly created execution role propagates. Show the issued API
  key separately after the React Native setup example so it can be stored safely.
  Enable the Cloud Functions API before checking an existing Firebase function
  and report function discovery failures without an unhandled command stack.
  Bundle Firebase Functions' internal plugin dependency and deploy only the
  managed v1 Function target so an existing v0 Function is preserved.
  Wait for a newly provisioned Supabase Storage tenant before creating the
  selected bucket, and preserve the access level of a reused operator-owned
  bucket. Wait for PostgREST to expose newly migrated Supabase tables before
  registering the init API key, and keep Supabase CLI metadata inside the
  temporary scaffold workdir.
- c06c7df: Rename the CLI's `init --env-file` option to `init --from-env-file` to avoid Node.js interpreting replay files as its own startup configuration. This keeps the portable shebang required by Yarn Classic on Windows without allowing `NODE_OPTIONS` in a replay file to run preloads before the CLI starts.

  Breaking change: update replay commands to `hot-updater init --from-env-file .env.hotupdater`. The old `--env-file` CLI option is no longer supported. The programmatic `envFile` option is unchanged.

- e494531: Use patched Hono versions and pin the Supabase Edge Function runtime import.
- a9ffb2a: Remove leftover v0 aliases that are not field compatibility. `HotUpdater.wrap({ updateMode: "manual" })` throws, findMany accepts only `orderBy`, and Supabase plugins require `supabaseServiceRoleKey`. Managed init still detects leftover `supabaseAnonKey` so skipped v0 configs fail closed.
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

## Unreleased

### Minor Changes

- Replace the aggregate D1 database plugin with the fixed `bundles` and
  `bundle_patches` row contract. D1 implements exact distinct counts, ordered
  `distinctOn`, and every requested order clause, including an explicit `id`
  tie-break.

## 0.36.0

### Patch Changes

- Updated dependencies [9759e8a]
  - @hot-updater/cli-tools@0.36.0
  - @hot-updater/plugin-core@0.36.0
  - @hot-updater/server@0.36.0
  - @hot-updater/core@0.36.0
  - @hot-updater/js@0.36.0

## 0.35.12

### Patch Changes

- 6e8b32e: Replace the semver dependency with verkit.
- Updated dependencies [fd30452]
- Updated dependencies [6e8b32e]
  - @hot-updater/cli-tools@0.35.12
  - @hot-updater/js@0.35.12
  - @hot-updater/plugin-core@0.35.12
  - @hot-updater/server@0.35.12
  - @hot-updater/core@0.35.12

## 0.35.11

### Patch Changes

- Updated dependencies [1a3a621]
  - @hot-updater/plugin-core@0.35.11
  - @hot-updater/cli-tools@0.35.11
  - @hot-updater/server@0.35.11
  - @hot-updater/core@0.35.11
  - @hot-updater/js@0.35.11

## 0.35.10

### Patch Changes

- Updated dependencies [ce8d254]
  - @hot-updater/plugin-core@0.35.10
  - @hot-updater/cli-tools@0.35.10
  - @hot-updater/server@0.35.10
  - @hot-updater/core@0.35.10
  - @hot-updater/js@0.35.10

## 0.35.9

### Patch Changes

- f9bb26d: Declare init inputs in each provider package through a shared contract, ask
  once before saving credential inputs, and support prompt-free infrastructure
  reconciliation with `init --env-file .env.hotupdater`.
- Updated dependencies [8688b1a]
- Updated dependencies [f9bb26d]
  - @hot-updater/cli-tools@0.35.9
  - @hot-updater/core@0.35.9
  - @hot-updater/server@0.35.9
  - @hot-updater/js@0.35.9
  - @hot-updater/plugin-core@0.35.9

## 0.35.8

### Patch Changes

- Updated dependencies [4f9fab2]
  - @hot-updater/cli-tools@0.35.8
  - @hot-updater/core@0.35.8
  - @hot-updater/server@0.35.8
  - @hot-updater/js@0.35.8
  - @hot-updater/plugin-core@0.35.8

## 0.35.7

### Patch Changes

- @hot-updater/cli-tools@0.35.7
- @hot-updater/core@0.35.7
- @hot-updater/server@0.35.7
- @hot-updater/js@0.35.7
- @hot-updater/plugin-core@0.35.7

## 0.35.6

### Patch Changes

- @hot-updater/cli-tools@0.35.6
- @hot-updater/core@0.35.6
- @hot-updater/server@0.35.6
- @hot-updater/js@0.35.6
- @hot-updater/plugin-core@0.35.6

## 0.35.5

### Patch Changes

- @hot-updater/cli-tools@0.35.5
- @hot-updater/core@0.35.5
- @hot-updater/server@0.35.5
- @hot-updater/js@0.35.5
- @hot-updater/plugin-core@0.35.5

## 0.35.4

### Patch Changes

- @hot-updater/cli-tools@0.35.4
- @hot-updater/core@0.35.4
- @hot-updater/server@0.35.4
- @hot-updater/js@0.35.4
- @hot-updater/plugin-core@0.35.4

## 0.35.3

### Patch Changes

- @hot-updater/cli-tools@0.35.3
- @hot-updater/core@0.35.3
- @hot-updater/server@0.35.3
- @hot-updater/js@0.35.3
- @hot-updater/plugin-core@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/cli-tools@0.35.2
- @hot-updater/core@0.35.2
- @hot-updater/server@0.35.2
- @hot-updater/js@0.35.2
- @hot-updater/plugin-core@0.35.2

## 0.35.1

### Patch Changes

- @hot-updater/cli-tools@0.35.1
- @hot-updater/core@0.35.1
- @hot-updater/server@0.35.1
- @hot-updater/js@0.35.1
- @hot-updater/plugin-core@0.35.1

## 0.35.0

### Patch Changes

- Updated dependencies [4e1b86d]
  - @hot-updater/server@0.35.0
  - @hot-updater/cli-tools@0.35.0
  - @hot-updater/core@0.35.0
  - @hot-updater/js@0.35.0
  - @hot-updater/plugin-core@0.35.0

## 0.34.0

### Patch Changes

- Updated dependencies [088f6c1]
- Updated dependencies [7244b65]
  - @hot-updater/server@0.34.0
  - @hot-updater/plugin-core@0.34.0
  - @hot-updater/core@0.34.0
  - @hot-updater/cli-tools@0.34.0
  - @hot-updater/js@0.34.0

## 0.33.2

### Patch Changes

- @hot-updater/cli-tools@0.33.2
- @hot-updater/core@0.33.2
- @hot-updater/server@0.33.2
- @hot-updater/js@0.33.2
- @hot-updater/plugin-core@0.33.2

## 0.33.1

### Patch Changes

- Updated dependencies [a5c4467]
  - @hot-updater/plugin-core@0.33.1
  - @hot-updater/server@0.33.1
  - @hot-updater/cli-tools@0.33.1
  - @hot-updater/core@0.33.1
  - @hot-updater/js@0.33.1

## 0.33.0

### Patch Changes

- 48f3ba7: Avoid Cloudflare D1's 100-parameter limit for large IN-list queries.
- Updated dependencies [070a86f]
- Updated dependencies [e914f56]
  - @hot-updater/cli-tools@0.33.0
  - @hot-updater/server@0.33.0
  - @hot-updater/plugin-core@0.33.0
  - @hot-updater/core@0.33.0
  - @hot-updater/js@0.33.0

## 0.32.0

### Patch Changes

- 4e6d2ec: Use deterministic content-addressed storage keys for manifest assets, require storage plugins to implement object existence checks, skip uploads when the object already exists, limit deploy upload concurrency, stream hashing/compression work to reduce memory pressure, and report upload progress through 100%.
- Updated dependencies [4e6d2ec]
- Updated dependencies [499e139]
  - @hot-updater/cli-tools@0.32.0
  - @hot-updater/plugin-core@0.32.0
  - @hot-updater/server@0.32.0
  - @hot-updater/core@0.32.0
  - @hot-updater/js@0.32.0

## 0.31.4

### Patch Changes

- @hot-updater/cli-tools@0.31.4
- @hot-updater/core@0.31.4
- @hot-updater/server@0.31.4
- @hot-updater/js@0.31.4
- @hot-updater/plugin-core@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/cli-tools@0.31.3
- @hot-updater/core@0.31.3
- @hot-updater/server@0.31.3
- @hot-updater/js@0.31.3
- @hot-updater/plugin-core@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/cli-tools@0.31.2
- @hot-updater/core@0.31.2
- @hot-updater/server@0.31.2
- @hot-updater/js@0.31.2
- @hot-updater/plugin-core@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/cli-tools@0.31.1
- @hot-updater/core@0.31.1
- @hot-updater/server@0.31.1
- @hot-updater/js@0.31.1
- @hot-updater/plugin-core@0.31.1

## 0.31.0

### Minor Changes

- 5b0a0f5: Add signed manifest-based diff update support across deploy, server, provider storage, console tooling, and React Native runtime.

### Patch Changes

- Updated dependencies [5b0a0f5]
- Updated dependencies [5b0a0f5]
  - @hot-updater/core@0.31.0
  - @hot-updater/server@0.31.0
  - @hot-updater/cli-tools@0.31.0
  - @hot-updater/js@0.31.0
  - @hot-updater/plugin-core@0.31.0

## 0.30.12

### Patch Changes

- @hot-updater/cli-tools@0.30.12
- @hot-updater/core@0.30.12
- @hot-updater/server@0.30.12
- @hot-updater/js@0.30.12
- @hot-updater/plugin-core@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/cli-tools@0.30.11
- @hot-updater/core@0.30.11
- @hot-updater/server@0.30.11
- @hot-updater/js@0.30.11
- @hot-updater/plugin-core@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/cli-tools@0.30.10
- @hot-updater/core@0.30.10
- @hot-updater/server@0.30.10
- @hot-updater/js@0.30.10
- @hot-updater/plugin-core@0.30.10

## 0.30.9

### Patch Changes

- @hot-updater/cli-tools@0.30.9
- @hot-updater/core@0.30.9
- @hot-updater/server@0.30.9
- @hot-updater/js@0.30.9
- @hot-updater/plugin-core@0.30.9

## 0.30.8

### Patch Changes

- Updated dependencies [6019156]
  - @hot-updater/cli-tools@0.30.8
  - @hot-updater/plugin-core@0.30.8
  - @hot-updater/server@0.30.8
  - @hot-updater/core@0.30.8
  - @hot-updater/js@0.30.8

## 0.30.7

### Patch Changes

- Updated dependencies [03fd179]
  - @hot-updater/cli-tools@0.30.7
  - @hot-updater/core@0.30.7
  - @hot-updater/server@0.30.7
  - @hot-updater/js@0.30.7
  - @hot-updater/plugin-core@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/cli-tools@0.30.6
- @hot-updater/core@0.30.6
- @hot-updater/server@0.30.6
- @hot-updater/js@0.30.6
- @hot-updater/plugin-core@0.30.6

## 0.30.5

### Patch Changes

- @hot-updater/cli-tools@0.30.5
- @hot-updater/core@0.30.5
- @hot-updater/server@0.30.5
- @hot-updater/js@0.30.5
- @hot-updater/plugin-core@0.30.5

## 0.30.4

### Patch Changes

- @hot-updater/cli-tools@0.30.4
- @hot-updater/core@0.30.4
- @hot-updater/server@0.30.4
- @hot-updater/js@0.30.4
- @hot-updater/plugin-core@0.30.4

## 0.30.3

### Patch Changes

- @hot-updater/cli-tools@0.30.3
- @hot-updater/core@0.30.3
- @hot-updater/server@0.30.3
- @hot-updater/js@0.30.3
- @hot-updater/plugin-core@0.30.3

## 0.30.2

### Patch Changes

- @hot-updater/cli-tools@0.30.2
- @hot-updater/core@0.30.2
- @hot-updater/server@0.30.2
- @hot-updater/js@0.30.2
- @hot-updater/plugin-core@0.30.2

## 0.30.1

### Patch Changes

- @hot-updater/cli-tools@0.30.1
- @hot-updater/core@0.30.1
- @hot-updater/server@0.30.1
- @hot-updater/js@0.30.1
- @hot-updater/plugin-core@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/server@0.30.0
  - @hot-updater/core@0.30.0
  - @hot-updater/cli-tools@0.30.0
  - @hot-updater/js@0.30.0
  - @hot-updater/plugin-core@0.30.0

## 0.29.8

### Patch Changes

- @hot-updater/cli-tools@0.29.8
- @hot-updater/core@0.29.8
- @hot-updater/server@0.29.8
- @hot-updater/js@0.29.8
- @hot-updater/plugin-core@0.29.8

## 0.29.7

### Patch Changes

- @hot-updater/cli-tools@0.29.7
- @hot-updater/core@0.29.7
- @hot-updater/server@0.29.7
- @hot-updater/js@0.29.7
- @hot-updater/plugin-core@0.29.7

## 0.29.6

### Patch Changes

- 80cce61: feat(cli): merge init config on re-run
- Updated dependencies [80cce61]
  - @hot-updater/cli-tools@0.29.6
  - @hot-updater/core@0.29.6
  - @hot-updater/server@0.29.6
  - @hot-updater/js@0.29.6
  - @hot-updater/plugin-core@0.29.6

## 0.29.5

### Patch Changes

- Updated dependencies [52208f4]
  - @hot-updater/server@0.29.5
  - @hot-updater/plugin-core@0.29.5
  - @hot-updater/cli-tools@0.29.5
  - @hot-updater/core@0.29.5
  - @hot-updater/js@0.29.5

## 0.29.4

### Patch Changes

- @hot-updater/cli-tools@0.29.4
- @hot-updater/core@0.29.4
- @hot-updater/server@0.29.4
- @hot-updater/js@0.29.4
- @hot-updater/plugin-core@0.29.4

## 0.29.3

### Patch Changes

- Updated dependencies [d1ffb83]
  - @hot-updater/plugin-core@0.29.3
  - @hot-updater/server@0.29.3
  - @hot-updater/cli-tools@0.29.3
  - @hot-updater/core@0.29.3
  - @hot-updater/js@0.29.3

## 0.29.2

### Patch Changes

- Updated dependencies [2a1bc80]
  - @hot-updater/cli-tools@0.29.2
  - @hot-updater/core@0.29.2
  - @hot-updater/server@0.29.2
  - @hot-updater/js@0.29.2
  - @hot-updater/plugin-core@0.29.2

## 0.29.1

### Patch Changes

- @hot-updater/cli-tools@0.29.1
- @hot-updater/core@0.29.1
- @hot-updater/server@0.29.1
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
- Updated dependencies [a935992]
  - @hot-updater/plugin-core@0.29.0
  - @hot-updater/cli-tools@0.29.0
  - @hot-updater/server@0.29.0
  - @hot-updater/core@0.29.0
  - @hot-updater/js@0.29.0

## 0.28.0

### Patch Changes

- @hot-updater/cli-tools@0.28.0
- @hot-updater/core@0.28.0
- @hot-updater/js@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/cli-tools@0.27.1
- @hot-updater/core@0.27.1
- @hot-updater/js@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/cli-tools@0.27.0
  - @hot-updater/core@0.27.0
  - @hot-updater/js@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/cli-tools@0.26.2
- @hot-updater/core@0.26.2
- @hot-updater/js@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- @hot-updater/cli-tools@0.26.1
- @hot-updater/core@0.26.1
- @hot-updater/js@0.26.1
- @hot-updater/plugin-core@0.26.1

## 0.26.0

### Patch Changes

- @hot-updater/cli-tools@0.26.0
- @hot-updater/core@0.26.0
- @hot-updater/js@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/cli-tools@0.25.14
- @hot-updater/core@0.25.14
- @hot-updater/js@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/cli-tools@0.25.13
- @hot-updater/core@0.25.13
- @hot-updater/js@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/cli-tools@0.25.12
- @hot-updater/core@0.25.12
- @hot-updater/js@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- @hot-updater/cli-tools@0.25.11
- @hot-updater/core@0.25.11
- @hot-updater/js@0.25.11
- @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- Updated dependencies [90f9610]
- Updated dependencies [03c5adc]
  - @hot-updater/cli-tools@0.25.10
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/core@0.25.10
  - @hot-updater/js@0.25.10

## 0.25.9

### Patch Changes

- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9
  - @hot-updater/cli-tools@0.25.9
  - @hot-updater/core@0.25.9
  - @hot-updater/js@0.25.9

## 0.25.8

### Patch Changes

- @hot-updater/cli-tools@0.25.8
- @hot-updater/core@0.25.8
- @hot-updater/js@0.25.8
- @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- @hot-updater/cli-tools@0.25.7
- @hot-updater/core@0.25.7
- @hot-updater/js@0.25.7
- @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/cli-tools@0.25.6
- @hot-updater/core@0.25.6
- @hot-updater/js@0.25.6
- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/cli-tools@0.25.5
- @hot-updater/core@0.25.5
- @hot-updater/js@0.25.5
- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- Updated dependencies [8c83ff2]
  - @hot-updater/cli-tools@0.25.4
  - @hot-updater/core@0.25.4
  - @hot-updater/js@0.25.4
  - @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/cli-tools@0.25.3
- @hot-updater/core@0.25.3
- @hot-updater/js@0.25.3
- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- @hot-updater/cli-tools@0.25.2
- @hot-updater/core@0.25.2
- @hot-updater/js@0.25.2
- @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- @hot-updater/cli-tools@0.25.1
- @hot-updater/core@0.25.1
- @hot-updater/js@0.25.1
- @hot-updater/plugin-core@0.25.1

## 0.25.0

### Patch Changes

- @hot-updater/cli-tools@0.25.0
- @hot-updater/core@0.25.0
- @hot-updater/js@0.25.0
- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/cli-tools@0.24.7
  - @hot-updater/core@0.24.7
  - @hot-updater/js@0.24.7
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- Updated dependencies [9d7b6af]
  - @hot-updater/cli-tools@0.24.6
  - @hot-updater/core@0.24.6
  - @hot-updater/js@0.24.6
  - @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- @hot-updater/cli-tools@0.24.5
- @hot-updater/core@0.24.5
- @hot-updater/js@0.24.5
- @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4
  - @hot-updater/cli-tools@0.24.4
  - @hot-updater/core@0.24.4
  - @hot-updater/js@0.24.4

## 0.24.3

### Patch Changes

- @hot-updater/cli-tools@0.24.3
- @hot-updater/core@0.24.3
- @hot-updater/js@0.24.3
- @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- @hot-updater/cli-tools@0.24.2
- @hot-updater/core@0.24.2
- @hot-updater/js@0.24.2
- @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- @hot-updater/cli-tools@0.24.1
- @hot-updater/core@0.24.1
- @hot-updater/js@0.24.1
- @hot-updater/plugin-core@0.24.1

## 0.24.0

### Patch Changes

- @hot-updater/cli-tools@0.24.0
- @hot-updater/core@0.24.0
- @hot-updater/js@0.24.0
- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- @hot-updater/cli-tools@0.23.1
- @hot-updater/core@0.23.1
- @hot-updater/js@0.23.1
- @hot-updater/plugin-core@0.23.1

## 0.23.0

### Patch Changes

- Updated dependencies [e41fb6b]
  - @hot-updater/core@0.23.0
  - @hot-updater/js@0.23.0
  - @hot-updater/plugin-core@0.23.0
  - @hot-updater/cli-tools@0.23.0

## 0.22.2

### Patch Changes

- @hot-updater/cli-tools@0.22.2
- @hot-updater/core@0.22.2
- @hot-updater/js@0.22.2
- @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- @hot-updater/cli-tools@0.22.1
- @hot-updater/core@0.22.1
- @hot-updater/js@0.22.1
- @hot-updater/plugin-core@0.22.1

## 0.22.0

### Patch Changes

- @hot-updater/cli-tools@0.22.0
- @hot-updater/core@0.22.0
- @hot-updater/js@0.22.0
- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- @hot-updater/cli-tools@0.21.15
- @hot-updater/js@0.21.15
- @hot-updater/plugin-core@0.21.15
- @hot-updater/core@0.21.15

## 0.21.14

### Patch Changes

- @hot-updater/cli-tools@0.21.14
- @hot-updater/core@0.21.14
- @hot-updater/js@0.21.14
- @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- @hot-updater/cli-tools@0.21.13
- @hot-updater/core@0.21.13
- @hot-updater/js@0.21.13
- @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- 5c4b98e: feat(storage): createStoragePlugin
- Updated dependencies [5c4b98e]
  - @hot-updater/plugin-core@0.21.12
  - @hot-updater/cli-tools@0.21.12
  - @hot-updater/core@0.21.12
  - @hot-updater/js@0.21.12

## 0.21.11

### Patch Changes

- e2b67d7: fix(cli-tools): esm only package bundle
- 2905e47: feat(server): supports hot-updater database plugin style
- Updated dependencies [d6c3a65]
- Updated dependencies [e2b67d7]
  - @hot-updater/cli-tools@0.21.11
  - @hot-updater/core@0.21.11
  - @hot-updater/js@0.21.11
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- @hot-updater/cli-tools@0.21.10
- @hot-updater/js@0.21.10
- @hot-updater/plugin-core@0.21.10
- @hot-updater/core@0.21.10

## 0.21.9

### Patch Changes

- Updated dependencies [aa399a6]
  - @hot-updater/plugin-core@0.21.9
  - @hot-updater/cli-tools@0.21.9
  - @hot-updater/core@0.21.9
  - @hot-updater/js@0.21.9

## 0.21.8

### Patch Changes

- 3fe8c81: feat(plugin-core): reduced deps for edge-runtime
- Updated dependencies [3fe8c81]
  - @hot-updater/plugin-core@0.21.8
  - @hot-updater/cli-tools@0.21.8
  - @hot-updater/core@0.21.8
  - @hot-updater/js@0.21.8

## 0.21.7

### Patch Changes

- 2b408f2: docs: revamp hot-updater.dev
- Updated dependencies [2b408f2]
  - @hot-updater/plugin-core@0.21.7
  - @hot-updater/core@0.21.7
  - @hot-updater/js@0.21.7

## 0.21.6

### Patch Changes

- @hot-updater/core@0.21.6
- @hot-updater/js@0.21.6
- @hot-updater/plugin-core@0.21.6

## 0.21.5

### Patch Changes

- @hot-updater/core@0.21.5
- @hot-updater/js@0.21.5
- @hot-updater/plugin-core@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [5d3070a]
  - @hot-updater/plugin-core@0.21.4
  - @hot-updater/js@0.21.4
  - @hot-updater/core@0.21.4

## 0.21.3

### Patch Changes

- @hot-updater/core@0.21.3
- @hot-updater/js@0.21.3
- @hot-updater/plugin-core@0.21.3

## 0.21.2

### Patch Changes

- @hot-updater/core@0.21.2
- @hot-updater/js@0.21.2
- @hot-updater/plugin-core@0.21.2

## 0.21.1

### Patch Changes

- Updated dependencies [7b7bc48]
  - @hot-updater/plugin-core@0.21.1
  - @hot-updater/core@0.21.1
  - @hot-updater/js@0.21.1

## 0.22.0

### Minor Changes

- 610b2dd: feat: supports `compressStrategy` => `tar.br` (brotli) / `tar.gz` (gzip)
- afb084b: feat: validate bundle file with fileHash
- 036f8f0: feat: support `@hot-updater/server` for self-hosted (WIP)

### Patch Changes

- Updated dependencies [610b2dd]
- Updated dependencies [afb084b]
- Updated dependencies [036f8f0]
  - @hot-updater/plugin-core@0.22.0
  - @hot-updater/core@0.22.0
  - @hot-updater/js@0.22.0

## 0.20.15

### Patch Changes

- Updated dependencies [526a5ba]
- Updated dependencies [ddf6f2c]
  - @hot-updater/plugin-core@0.20.15
  - @hot-updater/core@0.20.15
  - @hot-updater/js@0.20.15

## 0.20.14

### Patch Changes

- Updated dependencies [a61fa0e]
  - @hot-updater/plugin-core@0.20.14
  - @hot-updater/core@0.20.14
  - @hot-updater/js@0.20.14

## 0.20.13

### Patch Changes

- @hot-updater/core@0.20.13
- @hot-updater/js@0.20.13
- @hot-updater/plugin-core@0.20.13

## 0.20.12

### Patch Changes

- @hot-updater/core@0.20.12
- @hot-updater/js@0.20.12
- @hot-updater/plugin-core@0.20.12

## 0.20.11

### Patch Changes

- Updated dependencies [cb9c05b]
  - @hot-updater/plugin-core@0.20.11
  - @hot-updater/core@0.20.11
  - @hot-updater/js@0.20.11

## 0.20.10

### Patch Changes

- @hot-updater/core@0.20.10
- @hot-updater/js@0.20.10
- @hot-updater/plugin-core@0.20.10

## 0.20.9

### Patch Changes

- 5cbea75: chore: overrides bump devalue 5.3.2
  - @hot-updater/core@0.20.9
  - @hot-updater/js@0.20.9
  - @hot-updater/plugin-core@0.20.9

## 0.20.8

### Patch Changes

- Updated dependencies [ad7c999]
  - @hot-updater/plugin-core@0.20.8
  - @hot-updater/core@0.20.8
  - @hot-updater/js@0.20.8

## 0.20.7

### Patch Changes

- a92992c: chore(tsdown): failOnWarn true
- Updated dependencies [a92992c]
  - @hot-updater/plugin-core@0.20.7
  - @hot-updater/core@0.20.7
  - @hot-updater/js@0.20.7

## 0.20.6

### Patch Changes

- Updated dependencies [6a905d8]
  - @hot-updater/plugin-core@0.20.6
  - @hot-updater/core@0.20.6
  - @hot-updater/js@0.20.6

## 0.20.5

### Patch Changes

- @hot-updater/core@0.20.5
- @hot-updater/js@0.20.5
- @hot-updater/plugin-core@0.20.5

## 0.20.4

### Patch Changes

- 711392b: feat: default updateStrategy is 'appVersion'
- Updated dependencies [5314b31]
- Updated dependencies [711392b]
  - @hot-updater/plugin-core@0.20.4
  - @hot-updater/core@0.20.4
  - @hot-updater/js@0.20.4

## 0.20.3

### Patch Changes

- Updated dependencies [e63056a]
  - @hot-updater/plugin-core@0.20.3
  - @hot-updater/core@0.20.3
  - @hot-updater/js@0.20.3

## 0.20.2

### Patch Changes

- Updated dependencies [0e78fb0]
  - @hot-updater/plugin-core@0.20.2
  - @hot-updater/core@0.20.2
  - @hot-updater/js@0.20.2

## 0.20.1

### Patch Changes

- Updated dependencies [a3a4a28]
  - @hot-updater/plugin-core@0.20.1
  - @hot-updater/core@0.20.1
  - @hot-updater/js@0.20.1

## 0.20.0

### Minor Changes

- a0e538c: feat(android): Support 0.81.0

### Patch Changes

- Updated dependencies [bc8e23d]
  - @hot-updater/plugin-core@0.20.0
  - @hot-updater/core@0.20.0
  - @hot-updater/js@0.20.0

## 0.19.10

### Patch Changes

- 4be92bd: link
- 2bc52e8: feat(storage): add support for target storage location and return storageUri (v0.18.0+)
- Updated dependencies [2bc52e8]
  - @hot-updater/plugin-core@0.19.10
  - @hot-updater/core@0.19.10
  - @hot-updater/js@0.19.10

## 0.19.9

### Patch Changes

- @hot-updater/core@0.19.9
- @hot-updater/js@0.19.9
- @hot-updater/plugin-core@0.19.9

## 0.19.8

### Patch Changes

- @hot-updater/core@0.19.8
- @hot-updater/js@0.19.8
- @hot-updater/plugin-core@0.19.8

## 0.19.7

### Patch Changes

- @hot-updater/core@0.19.7
- @hot-updater/js@0.19.7
- @hot-updater/plugin-core@0.19.7

## 0.19.6

### Patch Changes

- 657a10e: Android Native Build - Gradle Build
- Updated dependencies [657a10e]
  - @hot-updater/plugin-core@0.19.6
  - @hot-updater/core@0.19.6
  - @hot-updater/js@0.19.6

## 0.19.5

### Patch Changes

- 40d28c2: bump rnef
- Updated dependencies [40d28c2]
  - @hot-updater/core@0.19.5
  - @hot-updater/js@0.19.5
  - @hot-updater/plugin-core@0.19.5

## 0.19.4

### Patch Changes

- Updated dependencies [0ddc955]
  - @hot-updater/plugin-core@0.19.4
  - @hot-updater/core@0.19.4
  - @hot-updater/js@0.19.4

## 0.19.3

### Patch Changes

- Updated dependencies [0c0ab1d]
  - @hot-updater/plugin-core@0.19.3
  - @hot-updater/core@0.19.3
  - @hot-updater/js@0.19.3

## 0.19.2

### Patch Changes

- @hot-updater/core@0.19.2
- @hot-updater/js@0.19.2
- @hot-updater/plugin-core@0.19.2

## 0.19.1

### Patch Changes

- @hot-updater/core@0.19.1
- @hot-updater/js@0.19.1
- @hot-updater/plugin-core@0.19.1

## 0.19.0

### Patch Changes

- Updated dependencies [886809d]
  - @hot-updater/plugin-core@0.19.0
  - @hot-updater/core@0.19.0
  - @hot-updater/js@0.19.0

## 0.18.5

### Patch Changes

- 494ce31: feat: delete Bundle
- Updated dependencies [494ce31]
  - @hot-updater/plugin-core@0.18.5
  - @hot-updater/core@0.18.5
  - @hot-updater/js@0.18.5

## 0.18.4

### Patch Changes

- @hot-updater/core@0.18.4
- @hot-updater/js@0.18.4
- @hot-updater/plugin-core@0.18.4

## 0.18.3

### Patch Changes

- @hot-updater/core@0.18.3
- @hot-updater/js@0.18.3
- @hot-updater/plugin-core@0.18.3

## 0.18.2

### Patch Changes

- 437c98e: fix: pagination doesn't work (edit database spec)
- 70c7f11: fix: no exit deploy in warning state
- Updated dependencies [437c98e]
  - @hot-updater/plugin-core@0.18.2
  - @hot-updater/core@0.18.2
  - @hot-updater/js@0.18.2

## 0.18.1

### Patch Changes

- @hot-updater/core@0.18.1
- @hot-updater/js@0.18.1
- @hot-updater/plugin-core@0.18.1

## 0.18.0

### Minor Changes

- 73ec434: fingerprint-based update stratgy

### Patch Changes

- Updated dependencies [73ec434]
  - @hot-updater/plugin-core@0.18.0
  - @hot-updater/core@0.18.0
  - @hot-updater/js@0.18.0
