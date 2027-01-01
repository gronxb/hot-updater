# @hot-updater/azure

## 1.3.0

### Patch Changes

- Updated dependencies [fd519a4]
- Updated dependencies [ead3f20]
  - @hot-updater/protocol@1.3.0
  - @hot-updater/server@1.3.0
  - @hot-updater/cli-tools@1.3.0
  - @hot-updater/plugin-core@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/cli-tools@1.2.15
  - @hot-updater/protocol@1.2.15
  - @hot-updater/server@1.2.15
  - @hot-updater/plugin-core@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/cli-tools@1.2.14
  - @hot-updater/protocol@1.2.14
  - @hot-updater/server@1.2.14
  - @hot-updater/plugin-core@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/cli-tools@1.2.13
  - @hot-updater/protocol@1.2.13
  - @hot-updater/server@1.2.13
  - @hot-updater/plugin-core@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/cli-tools@1.2.12
  - @hot-updater/server@1.2.12
  - @hot-updater/plugin-core@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/cli-tools@1.2.11
  - @hot-updater/protocol@1.2.11
  - @hot-updater/server@1.2.11
  - @hot-updater/plugin-core@1.2.11

## 1.2.10

### Patch Changes

- Updated dependencies [ab31395]
  - @hot-updater/plugin-core@1.2.10
  - @hot-updater/cli-tools@1.2.10
  - @hot-updater/server@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-core@1.2.9
  - @hot-updater/cli-tools@1.2.9
  - @hot-updater/server@1.2.9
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
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/cli-tools@1.2.7
  - @hot-updater/protocol@1.2.7
  - @hot-updater/server@1.2.7
  - @hot-updater/plugin-core@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/cli-tools@1.2.6
  - @hot-updater/server@1.2.6
  - @hot-updater/plugin-core@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/cli-tools@1.2.5
  - @hot-updater/server@1.2.5
  - @hot-updater/plugin-core@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/cli-tools@1.2.4
  - @hot-updater/protocol@1.2.4
  - @hot-updater/server@1.2.4
  - @hot-updater/plugin-core@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/cli-tools@1.2.3
  - @hot-updater/protocol@1.2.3
  - @hot-updater/server@1.2.3
  - @hot-updater/plugin-core@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/server@1.2.2
  - @hot-updater/plugin-core@1.2.2
  - @hot-updater/cli-tools@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- @hot-updater/server@1.2.1
  - @hot-updater/cli-tools@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-core@1.2.1

## 1.2.0

### Minor Changes

- 832d27c: `keyVault({ vaultName | vaultUrl, prefix?, credential? })` from `@hot-updater/azure` is a secrets adapter for Azure Key Vault, so an Azure team shares its build and deploy credentials the way `secretsManager()` and `secretManager()` do on AWS and Google Cloud. Each name is the secret `<prefix><name>` (`hot-updater-` by default); a name outside Key Vault's lower-case letters, digits, and single hyphens, such as `CLOUDFLARE_API_TOKEN`, becomes its lower-cased words and `--` with 10 hex digits of the name's SHA-256, since Key Vault matches names without regard to case. It signs in with `DefaultAzureCredential`, `azure/login` in CI and `az login` on your machine, or a `TokenCredential` you pass. `set` adds a version tagged `hot-updater-name`, refuses a value over Key Vault's 25,600 characters, and on a deleted secret still recoverable fails with the `az keyvault secret recover` and `purge` commands. A deleted secret reads as missing, and a missing role, a refused sign-in, or a disabled secret fail with what to do. `@azure/keyvault-secrets` and `@azure/identity` load on the first read or write, and every value and access token is masked in the CLI's output.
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

- 5e7a045: The adapters a config creates check their credentials and create their clients on first use, so a config loads without them: `supabaseStorage`, `supabaseDatabase`, `azureBlobStorage`, `cosmosDatabase`, `vercelBlobStorage`, `firebaseStorage`, `standaloneRepository`, `awsKmsSigning`, `googleCloudKmsSigning`, and `remoteSigning`. A server runtime missing a credential now reports it at its first request instead of at startup. `makeEnv` takes `expectedContent` and rewrites only a file that still holds it. In `@hot-updater/cli-tools`, `parseLoadedEnv` and `readLoadedHotUpdaterEnv(cwd)` read an env file as `process.loadEnvFile` does, and `readHotUpdaterEnv` is removed: read `.env.hotupdater` with `readLoadedHotUpdaterEnv(cwd)`, as the config loads it, or `readHotUpdaterInitEnv(cwd).managedEnv`, as init reads it.

### Patch Changes

- b54eddc: Remove `aggregateBatching: { mode: "memory" }`, which kept a process's aggregate changes in a buffer until a timer wrote them, so a crash lost them. Batched aggregates now always go through log rows, in the same write as the transaction that made them. `aggregateBatching: { windowMs }` and `aggregateBatching: false` stay, and `mode` is gone from the type, so `{ mode: "log" }` and `{ mode: "memory" }` are TypeScript errors: delete the key.
  - A JavaScript config that still passes `mode` runs the same way: the key is ignored. Its `windowMs`, or 60 seconds without one, is how often a commit compacts.
  - `dynamoDB`, `firebaseDatabase`, and `cosmosDatabase` need no migration: log rows live in the same table, collection, or container, under the same indexes. A hand-written DynamoDB policy with a `dynamodb:LeadingKeys` condition must list `aggregate_log_0` to `aggregate_log_7` and `aggregate_lease`, as the managed policy does.
  - A report on these stores costs about 3 more write units than it did in memory mode, for its log row and the row's delete. Totals on other shards keep counting: reads sum every shard.
  - `hot-updater db migrate` creates no log tables. A store with a table per model that you passed `aggregateBatching` yourself, such as a custom SQL adapter, used to run memory mode without them; its batched writes now fail until you run `adapter.migrations.apply(aggregateBatchingTables)` or drop the option.
  - `hotUpdater.flush()` stays and merges pending log rows. A server no longer needs it before exiting. `createEngine(...).dispose()`, which only stopped the removed timer, is gone: delete the call.

- ad10214: perf(azure): read one or two Cosmos DB items by point reads instead of a query, such as the release catalog on every update check. On Strong consistency a point read costs 2 RU and a one-id query 5.9 RU.
- c7c9ec0: Offer React Native CLI, Expo (React Native), Nitro UI, and Rock (React Native) during setup. Use `--build react-native-cli` for React Native CLI projects. The existing `bare` alias still works. Defer the One adapter package and its setup option. Setup prints the selected SDK, supported client plugin imports, and its native integration guide.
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

- a8da20c: New projects use the fingerprint update strategy by default.
  - `hot-updater init` writes `updateStrategy: "fingerprint", // or "appVersion"` into a new `hot-updater.config.ts`, and the app code it prints checks with the same strategy: `hotUpdater.wrap({ updateStrategy: "fingerprint" })(App)`. It then writes `fingerprint.json`, which native builds embed and `deploy` targets; commit it. When it can't compute the fingerprint, it names `npx hot-updater fingerprint create` as the next step. Every provider's `init` and the agent scaffold's config use the same default.
  - Init's output reads in order and ends with "Done! 🎉": the provider's steps, then the `fingerprint.json` step, then every next step (the provider's docs link, and any step the fingerprint left), then Done. Each provider's init returns its next steps instead of printing them and Done itself. Mixing package versions still works: with a provider package from before this change, which prints its own next step and Done, init still writes `fingerprint.json` and prints only the step it leaves, if any.
  - Existing projects keep their strategy. Init never adds `updateStrategy` to a config that already exists, and a config that sets none still loads as `appVersion`, so upgrading doesn't retarget apps you already shipped. The app code init prints follows the config it merged into.
  - To switch an existing project to fingerprint, set `updateStrategy: "fingerprint"`, run `npx hot-updater fingerprint create`, commit `fingerprint.json`, and release new native builds. To switch a new project to App Version, set `updateStrategy: "appVersion"` in the config and the app code, delete `fingerprint.json`, and build again. Either switch needs a new native build: builds made before it keep checking by their old strategy and receive no update deployed by the new one.

- e7ae1dc: Insights keys Release health by release instead of by artifact, so two releases of one artifact in one channel and platform, as a promote back into the channel makes them, count their downloads, launches and crashes apart, and Roll back names the release that crashed. A release's installation count comes from the distribution rows, which already name the release, and `insights_latest_by_bundle` is no longer written. `hot-updater init` and `hot-updater db migrate` move the events a 1.1 server keyed by artifact in the raw period, with their hourly counts, to the release each names (`api.insights.backfillReleaseRefs()`), once a database: they then record the settings row `insights.releaseRefs`, so a later run reads no event. Events a 1.1 server still running records after that stay keyed by artifact until the raw period drops them. The overview of one bundle reads the distribution rows once for both its installation counts (`countReleaseInstallations`).

  The Insights model's bundle filters take `toReleaseId` and `fromReleaseId`, and `countLatestEvents` drops its `bundle` predicates for `countReleaseInstallations`. Event rows add `fromReleaseId`, and installation rows `lastKnownReleaseId`. The Console's event and installation views, the CLI's `insights events`, `installations` and `overview` (and their `--json`), and the distribution show the release ID, the bundle ID apps report; the distribution and the filter chips show its label too. The Insights release picker no longer matches artifact IDs.

- 5d4d977: The config managed `init` writes names the provider's resources and reads its credentials with `secretEnv`, so a team store in `secrets` shares them: `init` stores them there with `HOT_UPDATER_API_KEY` and reads a missing one back, and `secrets import` moves an existing project's from `.env.hotupdater`. Doctor lists where each `secretEnv` name comes from. The storage and database adapters take a credential as a string or a function.
- d840def: fix: managed upgrades from 1.0.x and 1.1.x to 1.2.0.
  - **Inputs from the environment.** Vercel's and Azure's init read an input the environment sets, as init's preflight and every other provider do, so a database URL set for the run, as the 1.2.0 upgrade guide says, is used instead of failing with `must be a postgres:// or postgresql:// URL`. Every provider's init also reuses a `HOT_UPDATER_API_KEY` the environment sets.
  - **Vercel config.** Init's rewrite of a 1.0.2 or 1.0.3 config drops `vercelBlobStorage`'s removed `access` option, so the config type-checks.
  - **Google credentials.** Firebase init stops before any change with what is wrong when Google credentials don't load, such as the 1.0.0 placeholder `GOOGLE_APPLICATION_CREDENTIALS=your-credentials.json`. `firebaseDatabase` with a `credential` loads it before its first Firestore call, so doctor reports the failed read instead of ending with a stack trace.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- 12ff126: Catch a wrong upload-key password before it is stored, and keep secrets errors short.
  - `secrets put android-keystore` checks that the key password unlocks the key by signing an empty file with the JDK's `jarsigner`, as Gradle signs, before anything is stored. keytool's certificate request reads a PKCS12 key with the store password whatever the key password is, so a PKCS12 keystore stored with another key password, as EAS records it, used to fail the build only at its final signing step ("Given final block not properly padded"). The refusal reads `The key password doesn't unlock "<alias>".`, then `For PKCS12 keystores, the key password is the store password.` when the store password unlocks the key. At a terminal the CLI then offers to store the store password as the key password; in CI it stops, storing nothing.
  - `--key-alias`, which stored a keystore without checking it, now runs the same check, so it needs a JDK on the machine, as Android builds do.
  - `secrets issue android-keystore` names a stored keystore whose passwords don't open its key, and `--pem` still exports its certificate, and `hot-updater doctor` marks such a keystore in its Secrets block (`in the adapter, doesn't open`), with the reason and the command that stores it again. Without a JDK, doctor leaves it unchecked.
  - A `signing` secret the store doesn't hold points at importing the existing key, `npx hot-updater secrets put bundle-signing-key <key.pem>`, and at checking the name and access, never at `secrets issue`, whose new key every shipped app rejects. `secrets put android-keystore` without a file offers `secrets issue android-keystore` only for an app with no `.aab` on Play yet.
  - `infisical()`, `localSecrets()`, `secret()`, `secretsManager()`, `keyVault()`, and `secretManager()` errors print a line per idea, the reason first and the fix last, at most 76 columns: a provider's own message is wrapped or shortened on its own lines, a secret's full name gets a `Secret:` line, and long commands break with `\`.
  - `infisical()` names its instance's URL, as an `Instance:` line, only when `siteUrl`, `INFISICAL_DOMAIN`, or `INFISICAL_API_URL` sets it; with none set, messages say `Infisical`. A `siteUrl` that holds credentials is not quoted.

- e833260: feat(release): each bundle gets a label, `v1`, `v2`, …, numbered per channel and platform.
  - A deploy prints the bundle's label beside its ID, and `bundle list` shows it first. `--json` rows gain `label`, a number, or `null` until the database labels the bundle.
  - A label never changes, and no other bundle of that channel and platform takes it while the channel exists: deleting a bundle leaves a gap, disabling or enabling one keeps its label, and a rollback takes none. A promotion takes the target channel's next label, and prints `Label  production v5 (from staging v12)`.
  - `bundle show`, `update`, `enable`, `disable`, `delete` and `promote` take a label in place of the ID, with its channel and platform: `bundle show v12 -c production -p ios`.
  - Release catalogs carry each bundle's label, so apps can read it.
  - `hot-updater init` and `db migrate` label the bundles a database already holds, in the order they were deployed, and rebuild the catalogs that lack their labels. The first deploy to a channel and platform does it too. `hot-updater doctor` reports bundles without a label as `RELEASE_LABELS_MISSING`, and catalogs without them as `RELEASE_CATALOGS_WITHOUT_LABELS`, naming the command that migrates the database.
  - `db migrate` adds the `label` column to an existing `releases` table on PostgreSQL, MySQL and SQLite, including a database a 1.2 release candidate migrated. Drizzle and Prisma add it through their own tooling after `db generate`, and `db migrate` names it while it is missing.
  - A self-hosted server serves `GET /release-labels` and `POST /release-labels/fill` on its admin API. Against a server older than this release, the CLI says it can't look up labels: pass the bundle's ID.
  - Database adapters may implement the optional `migrations.addColumns`, which the SQL kit implements; `lateColumnStatements` gives migration-file generators the `ALTER TABLE` statements for columns added to existing tables.

- 68d6347: Fix what real-account runs of the secrets adapters found.
  - A rejected or missing credential names what's in use: `AWS_ACCESS_KEY_ID`, `CLOUDSDK_AUTH_ACCESS_TOKEN`, `AZURE_CLIENT_SECRET`, a `credentials` option, or the set `AWS_PROFILE`, instead of a sign-in that can't replace it.
  - `secretManager()` no longer prints the Google auth library's `MetadataLookupWarning`.
  - `keyVault()` says to check `vaultName` or `vaultUrl` when the vault's host doesn't resolve.
  - `doctor` prints one block for a secrets adapter it can't read, listing the names, and closes with `2 secrets not checked, 1 warning.` instead of a pass. It still exits 0.
  - `doctor` says when `hot-updater` isn't in `package.json`, instead of `hot-updater CLI not found`.
  - The `Source` row shows an adapter's description whole, instead of a shortened fragment, and `secretManager()` describes a secret as the other adapters do.

- 8861fb6: fix(storage): fail a transient upload failure fast with one line that names it, instead of a parse error, a hang, or a TypeError

  A failed upload stops `deploy` before it writes the database, so run the command again.
  - `supabaseStorage`: a gateway's HTML error page no longer surfaces as `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`. An upload fails with `Supabase Storage answered HTTP 502 while uploading <key>`, and a 4xx adds Storage's message. Other Storage calls that fail with such a page report `Supabase Storage answered HTTP <status>`.
  - `firebaseStorage`: an upload goes in one request instead of a resumable session's two, and fails with `Firebase Storage answered HTTP 503 while uploading <key>` instead of `Retry limit exceeded - "<!DOCTYPE html>..."`. Storage's message is added unless it is an HTML error page, as for a timed-out upload's 408.
  - `azureBlobStorage`: an upload of known length no longer hangs when Azure answers 500 or 503. The SDK retried it by sending the stream it had already read; it now gets one try and fails with `Azure Blob Storage answered HTTP 503 while uploading <key>`, and a 4xx adds Azure's error code.
  - `vercelBlobStorage`: a single-request upload that Vercel Blob fails with an error or a dropped connection reads `Vercel Blob failed while uploading <key>: it answered an error or the connection dropped` instead of `TypeError: Response body object should not be disturbed or locked`. @vercel/blob doesn't expose the HTTP status.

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

## 1.2.0-rc.65

### Patch Changes

- c7c9ec0: Offer React Native CLI, Expo (React Native), Nitro UI, and Rock (React Native) during setup. Use `--build react-native-cli` for React Native CLI projects. The existing `bare` alias still works. Defer the One adapter package and its setup option. Setup prints the selected SDK, supported client plugin imports, and its native integration guide.
- Updated dependencies [13cb1ee]
- Updated dependencies [c7c9ec0]
  - @hot-updater/cli-tools@1.2.0-rc.65
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-core@1.2.0-rc.65
  - @hot-updater/server@1.2.0-rc.65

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

## 1.2.0-rc.63

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.63
  - @hot-updater/protocol@1.2.0-rc.63
  - @hot-updater/server@1.2.0-rc.63
  - @hot-updater/plugin-core@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.62
  - @hot-updater/protocol@1.2.0-rc.62
  - @hot-updater/server@1.2.0-rc.62
  - @hot-updater/plugin-core@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.61
  - @hot-updater/protocol@1.2.0-rc.61
  - @hot-updater/server@1.2.0-rc.61
  - @hot-updater/plugin-core@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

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

## 1.2.0-rc.57

### Patch Changes

- Updated dependencies [4f7650b]
  - @hot-updater/server@1.2.0-rc.57
  - @hot-updater/cli-tools@1.2.0-rc.57
  - @hot-updater/protocol@1.2.0-rc.57
  - @hot-updater/plugin-core@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.56
  - @hot-updater/protocol@1.2.0-rc.56
  - @hot-updater/server@1.2.0-rc.56
  - @hot-updater/plugin-core@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.55
  - @hot-updater/protocol@1.2.0-rc.55
  - @hot-updater/server@1.2.0-rc.55
  - @hot-updater/plugin-core@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.54
  - @hot-updater/protocol@1.2.0-rc.54
  - @hot-updater/server@1.2.0-rc.54
  - @hot-updater/plugin-core@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.53
  - @hot-updater/protocol@1.2.0-rc.53
  - @hot-updater/server@1.2.0-rc.53
  - @hot-updater/plugin-core@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- 8861fb6: fix(storage): fail a transient upload failure fast with one line that names it, instead of a parse error, a hang, or a TypeError

  A failed upload stops `deploy` before it writes the database, so run the command again.
  - `supabaseStorage`: a gateway's HTML error page no longer surfaces as `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`. An upload fails with `Supabase Storage answered HTTP 502 while uploading <key>`, and a 4xx adds Storage's message. Other Storage calls that fail with such a page report `Supabase Storage answered HTTP <status>`.
  - `firebaseStorage`: an upload goes in one request instead of a resumable session's two, and fails with `Firebase Storage answered HTTP 503 while uploading <key>` instead of `Retry limit exceeded - "<!DOCTYPE html>..."`. Storage's message is added unless it is an HTML error page, as for a timed-out upload's 408.
  - `azureBlobStorage`: an upload of known length no longer hangs when Azure answers 500 or 503. The SDK retried it by sending the stream it had already read; it now gets one try and fails with `Azure Blob Storage answered HTTP 503 while uploading <key>`, and a 4xx adds Azure's error code.
  - `vercelBlobStorage`: a single-request upload that Vercel Blob fails with an error or a dropped connection reads `Vercel Blob failed while uploading <key>: it answered an error or the connection dropped` instead of `TypeError: Response body object should not be disturbed or locked`. @vercel/blob doesn't expose the HTTP status.

- Updated dependencies [610f038]
- Updated dependencies [f35618e]
  - @hot-updater/plugin-core@1.2.0-rc.52
  - @hot-updater/server@1.2.0-rc.52
  - @hot-updater/cli-tools@1.2.0-rc.52
  - @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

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

## 1.2.0-rc.50

### Patch Changes

- d840def: fix: managed upgrades from 1.0.x and 1.1.x to 1.2.0.
  - **Inputs from the environment.** Vercel's and Azure's init read an input the environment sets, as init's preflight and every other provider do, so a database URL set for the run, as the 1.2.0 upgrade guide says, is used instead of failing with `must be a postgres:// or postgresql:// URL`. Every provider's init also reuses a `HOT_UPDATER_API_KEY` the environment sets.
  - **Vercel config.** Init's rewrite of a 1.0.2 or 1.0.3 config drops `vercelBlobStorage`'s removed `access` option, so the config type-checks.
  - **Google credentials.** Firebase init stops before any change with what is wrong when Google credentials don't load, such as the 1.0.0 placeholder `GOOGLE_APPLICATION_CREDENTIALS=your-credentials.json`. `firebaseDatabase` with a `credential` loads it before its first Firestore call, so doctor reports the failed read instead of ending with a stack trace.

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
  - @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- Updated dependencies [c0e1572]
  - @hot-updater/cli-tools@1.2.0-rc.49
  - @hot-updater/protocol@1.2.0-rc.49
  - @hot-updater/server@1.2.0-rc.49
  - @hot-updater/plugin-core@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.48
  - @hot-updater/protocol@1.2.0-rc.48
  - @hot-updater/server@1.2.0-rc.48
  - @hot-updater/plugin-core@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- Updated dependencies [a699856]
  - @hot-updater/cli-tools@1.2.0-rc.47
  - @hot-updater/protocol@1.2.0-rc.47
  - @hot-updater/server@1.2.0-rc.47
  - @hot-updater/plugin-core@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.46
  - @hot-updater/protocol@1.2.0-rc.46
  - @hot-updater/server@1.2.0-rc.46
  - @hot-updater/plugin-core@1.2.0-rc.46

## 1.2.0-rc.45

### Patch Changes

- ad10214: perf(azure): read one or two Cosmos DB items by point reads instead of a query, such as the release catalog on every update check. On Strong consistency a point read costs 2 RU and a one-id query 5.9 RU.
- Updated dependencies [39021d1]
- Updated dependencies [51c4afb]
- Updated dependencies [08aee10]
  - @hot-updater/plugin-core@1.2.0-rc.45
  - @hot-updater/server@1.2.0-rc.45
  - @hot-updater/cli-tools@1.2.0-rc.45
  - @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
  - @hot-updater/plugin-core@1.2.0-rc.44
  - @hot-updater/cli-tools@1.2.0-rc.44
  - @hot-updater/server@1.2.0-rc.44
  - @hot-updater/protocol@1.2.0-rc.44

## 1.2.0-rc.43

### Patch Changes

- Updated dependencies [6d1b8f8]
  - @hot-updater/plugin-core@1.2.0-rc.43
  - @hot-updater/server@1.2.0-rc.43
  - @hot-updater/cli-tools@1.2.0-rc.43
  - @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.42
  - @hot-updater/protocol@1.2.0-rc.42
  - @hot-updater/server@1.2.0-rc.42
  - @hot-updater/plugin-core@1.2.0-rc.42

## 1.2.0-rc.41

### Patch Changes

- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41
  - @hot-updater/plugin-core@1.2.0-rc.41
  - @hot-updater/server@1.2.0-rc.41
  - @hot-updater/cli-tools@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.40
  - @hot-updater/protocol@1.2.0-rc.40
  - @hot-updater/server@1.2.0-rc.40
  - @hot-updater/plugin-core@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.39
  - @hot-updater/protocol@1.2.0-rc.39
  - @hot-updater/server@1.2.0-rc.39
  - @hot-updater/plugin-core@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.38
  - @hot-updater/protocol@1.2.0-rc.38
  - @hot-updater/server@1.2.0-rc.38
  - @hot-updater/plugin-core@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.37
  - @hot-updater/protocol@1.2.0-rc.37
  - @hot-updater/server@1.2.0-rc.37
  - @hot-updater/plugin-core@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.36
  - @hot-updater/protocol@1.2.0-rc.36
  - @hot-updater/server@1.2.0-rc.36
  - @hot-updater/plugin-core@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- Updated dependencies [f1f0d01]
  - @hot-updater/server@1.2.0-rc.35
  - @hot-updater/plugin-core@1.2.0-rc.35
  - @hot-updater/cli-tools@1.2.0-rc.35
  - @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.34
  - @hot-updater/protocol@1.2.0-rc.34
  - @hot-updater/server@1.2.0-rc.34
  - @hot-updater/plugin-core@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.33
  - @hot-updater/protocol@1.2.0-rc.33
  - @hot-updater/server@1.2.0-rc.33
  - @hot-updater/plugin-core@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.32
  - @hot-updater/protocol@1.2.0-rc.32
  - @hot-updater/server@1.2.0-rc.32
  - @hot-updater/plugin-core@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- Updated dependencies [d4341b4]
  - @hot-updater/plugin-core@1.2.0-rc.31
  - @hot-updater/server@1.2.0-rc.31
  - @hot-updater/protocol@1.2.0-rc.31
  - @hot-updater/cli-tools@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.30
  - @hot-updater/protocol@1.2.0-rc.30
  - @hot-updater/server@1.2.0-rc.30
  - @hot-updater/plugin-core@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.29
  - @hot-updater/protocol@1.2.0-rc.29
  - @hot-updater/server@1.2.0-rc.29
  - @hot-updater/plugin-core@1.2.0-rc.29

## 1.2.0-rc.28

### Patch Changes

- Updated dependencies [43605fd]
- Updated dependencies [b03f1be]
  - @hot-updater/plugin-core@1.2.0-rc.28
  - @hot-updater/server@1.2.0-rc.28
  - @hot-updater/protocol@1.2.0-rc.28
  - @hot-updater/cli-tools@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
  - @hot-updater/cli-tools@1.2.0-rc.27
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

## 1.2.0-rc.24

### Patch Changes

- Updated dependencies [69225c7]
  - @hot-updater/cli-tools@1.2.0-rc.24
  - @hot-updater/protocol@1.2.0-rc.24
  - @hot-updater/server@1.2.0-rc.24
  - @hot-updater/plugin-core@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.23
  - @hot-updater/protocol@1.2.0-rc.23
  - @hot-updater/server@1.2.0-rc.23
  - @hot-updater/plugin-core@1.2.0-rc.23

## 1.2.0-rc.22

### Patch Changes

- Updated dependencies [a823198]
  - @hot-updater/plugin-core@1.2.0-rc.22
  - @hot-updater/protocol@1.2.0-rc.22
  - @hot-updater/server@1.2.0-rc.22
  - @hot-updater/cli-tools@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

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
  - @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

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

## 1.2.0-rc.16

### Patch Changes

- Updated dependencies [29bc1e6]
  - @hot-updater/cli-tools@1.2.0-rc.16
  - @hot-updater/protocol@1.2.0-rc.16
  - @hot-updater/server@1.2.0-rc.16
  - @hot-updater/plugin-core@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- Updated dependencies [effac38]
  - @hot-updater/cli-tools@1.2.0-rc.15
  - @hot-updater/protocol@1.2.0-rc.15
  - @hot-updater/server@1.2.0-rc.15
  - @hot-updater/plugin-core@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- Updated dependencies [cc31804]
  - @hot-updater/cli-tools@1.2.0-rc.14
  - @hot-updater/protocol@1.2.0-rc.14
  - @hot-updater/server@1.2.0-rc.14
  - @hot-updater/plugin-core@1.2.0-rc.14

## 1.2.0-rc.13

### Patch Changes

- b54eddc: Remove `aggregateBatching: { mode: "memory" }`, which kept a process's aggregate changes in a buffer until a timer wrote them, so a crash lost them. Batched aggregates now always go through log rows, in the same write as the transaction that made them. `aggregateBatching: { windowMs }` and `aggregateBatching: false` stay, and `mode` is gone from the type, so `{ mode: "log" }` and `{ mode: "memory" }` are TypeScript errors: delete the key.
  - A JavaScript config that still passes `mode` runs the same way: the key is ignored. Its `windowMs`, or 60 seconds without one, is how often a commit compacts.
  - `dynamoDB`, `firebaseDatabase`, and `cosmosDatabase` need no migration: log rows live in the same table, collection, or container, under the same indexes. A hand-written DynamoDB policy with a `dynamodb:LeadingKeys` condition must list `aggregate_log_0` to `aggregate_log_7` and `aggregate_lease`, as the managed policy does.
  - A report on these stores costs about 3 more write units than it did in memory mode, for its log row and the row's delete. Totals on other shards keep counting: reads sum every shard.
  - `hot-updater db migrate` creates no log tables. A store with a table per model that you passed `aggregateBatching` yourself, such as a custom SQL adapter, used to run memory mode without them; its batched writes now fail until you run `adapter.migrations.apply(aggregateBatchingTables)` or drop the option.
  - `hotUpdater.flush()` stays and merges pending log rows. A server no longer needs it before exiting. `createEngine(...).dispose()`, which only stopped the removed timer, is gone: delete the call.

- 68d6347: Fix what real-account runs of the secrets adapters found.
  - A rejected or missing credential names what's in use: `AWS_ACCESS_KEY_ID`, `CLOUDSDK_AUTH_ACCESS_TOKEN`, `AZURE_CLIENT_SECRET`, a `credentials` option, or the set `AWS_PROFILE`, instead of a sign-in that can't replace it.
  - `secretManager()` no longer prints the Google auth library's `MetadataLookupWarning`.
  - `keyVault()` says to check `vaultName` or `vaultUrl` when the vault's host doesn't resolve.
  - `doctor` prints one block for a secrets adapter it can't read, listing the names, and closes with `2 secrets not checked, 1 warning.` instead of a pass. It still exits 0.
  - `doctor` says when `hot-updater` isn't in `package.json`, instead of `hot-updater CLI not found`.
  - The `Source` row shows an adapter's description whole, instead of a shortened fragment, and `secretManager()` describes a secret as the other adapters do.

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

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.12
  - @hot-updater/protocol@1.2.0-rc.12
  - @hot-updater/server@1.2.0-rc.12
  - @hot-updater/plugin-core@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- Updated dependencies [4c10736]
  - @hot-updater/cli-tools@1.2.0-rc.11
  - @hot-updater/protocol@1.2.0-rc.11
  - @hot-updater/server@1.2.0-rc.11
  - @hot-updater/plugin-core@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- Updated dependencies [41444fa]
- Updated dependencies [fd2aa7e]
  - @hot-updater/cli-tools@1.2.0-rc.10
  - @hot-updater/protocol@1.2.0-rc.10
  - @hot-updater/server@1.2.0-rc.10
  - @hot-updater/plugin-core@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- 12ff126: Catch a wrong upload-key password before it is stored, and keep secrets errors short.
  - `secrets put android-keystore` checks that the key password unlocks the key by signing an empty file with the JDK's `jarsigner`, as Gradle signs, before anything is stored. keytool's certificate request reads a PKCS12 key with the store password whatever the key password is, so a PKCS12 keystore stored with another key password, as EAS records it, used to fail the build only at its final signing step ("Given final block not properly padded"). The refusal reads `The key password doesn't unlock "<alias>".`, then `For PKCS12 keystores, the key password is the store password.` when the store password unlocks the key. At a terminal the CLI then offers to store the store password as the key password; in CI it stops, storing nothing.
  - `--key-alias`, which stored a keystore without checking it, now runs the same check, so it needs a JDK on the machine, as Android builds do.
  - `secrets issue android-keystore` names a stored keystore whose passwords don't open its key, and `--pem` still exports its certificate, and `hot-updater doctor` marks such a keystore in its Secrets block (`in the adapter, doesn't open`), with the reason and the command that stores it again. Without a JDK, doctor leaves it unchecked.
  - A `signing` secret the store doesn't hold points at importing the existing key, `npx hot-updater secrets put bundle-signing-key <key.pem>`, and at checking the name and access, never at `secrets issue`, whose new key every shipped app rejects. `secrets put android-keystore` without a file offers `secrets issue android-keystore` only for an app with no `.aab` on Play yet.
  - `infisical()`, `localSecrets()`, `secret()`, `secretsManager()`, `keyVault()`, and `secretManager()` errors print a line per idea, the reason first and the fix last, at most 76 columns: a provider's own message is wrapped or shortened on its own lines, a secret's full name gets a `Secret:` line, and long commands break with `\`.
  - `infisical()` names its instance's URL, as an `Instance:` line, only when `siteUrl`, `INFISICAL_DOMAIN`, or `INFISICAL_API_URL` sets it; with none set, messages say `Infisical`. A `siteUrl` that holds credentials is not quoted.

- Updated dependencies [12ff126]
  - @hot-updater/cli-tools@1.2.0-rc.9
  - @hot-updater/protocol@1.2.0-rc.9
  - @hot-updater/server@1.2.0-rc.9
  - @hot-updater/plugin-core@1.2.0-rc.9

## 1.2.0-rc.8

### Minor Changes

- 832d27c: `keyVault({ vaultName | vaultUrl, prefix?, credential? })` from `@hot-updater/azure` is a secrets adapter for Azure Key Vault, so an Azure team shares its build and deploy credentials the way `secretsManager()` and `secretManager()` do on AWS and Google Cloud. Each name is the secret `<prefix><name>` (`hot-updater-` by default); a name outside Key Vault's lower-case letters, digits, and single hyphens, such as `CLOUDFLARE_API_TOKEN`, becomes its lower-cased words and `--` with 10 hex digits of the name's SHA-256, since Key Vault matches names without regard to case. It signs in with `DefaultAzureCredential`, `azure/login` in CI and `az login` on your machine, or a `TokenCredential` you pass. `set` adds a version tagged `hot-updater-name`, refuses a value over Key Vault's 25,600 characters, and on a deleted secret still recoverable fails with the `az keyvault secret recover` and `purge` commands. A deleted secret reads as missing, and a missing role, a refused sign-in, or a disabled secret fail with what to do. `@azure/keyvault-secrets` and `@azure/identity` load on the first read or write, and every value and access token is masked in the CLI's output.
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

- 5e7a045: The adapters a config creates check their credentials and create their clients on first use, so a config loads without them: `supabaseStorage`, `supabaseDatabase`, `azureBlobStorage`, `cosmosDatabase`, `vercelBlobStorage`, `firebaseStorage`, `standaloneRepository`, `awsKmsSigning`, `googleCloudKmsSigning`, and `remoteSigning`. A server runtime missing a credential now reports it at its first request instead of at startup. `makeEnv` takes `expectedContent` and rewrites only a file that still holds it. In `@hot-updater/cli-tools`, `parseLoadedEnv` and `readLoadedHotUpdaterEnv(cwd)` read an env file as `process.loadEnvFile` does, and `readHotUpdaterEnv` is removed: read `.env.hotupdater` with `readLoadedHotUpdaterEnv(cwd)`, as the config loads it, or `readHotUpdaterInitEnv(cwd).managedEnv`, as init reads it.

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

- @hot-updater/cli-tools@1.1.22
  - @hot-updater/protocol@1.1.22
  - @hot-updater/server@1.1.22
  - @hot-updater/plugin-core@1.1.22

## 1.1.21

### Patch Changes

- Updated dependencies [ccd81c9]
  - @hot-updater/server@1.1.21
  - @hot-updater/cli-tools@1.1.21
  - @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-core@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/cli-tools@1.1.20
  - @hot-updater/protocol@1.1.20
  - @hot-updater/server@1.1.20
  - @hot-updater/plugin-core@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/cli-tools@1.1.19
  - @hot-updater/protocol@1.1.19
  - @hot-updater/server@1.1.19
  - @hot-updater/plugin-core@1.1.19

## 1.1.18

### Patch Changes

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/server@1.1.18
  - @hot-updater/cli-tools@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/cli-tools@1.1.17
  - @hot-updater/protocol@1.1.17
  - @hot-updater/server@1.1.17
  - @hot-updater/plugin-core@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/cli-tools@1.1.16
  - @hot-updater/server@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- 0b7ebc4: perf(azure): read one or two Cosmos DB items by point reads instead of a query, such as the release catalog on every update check. On Strong consistency a point read costs 2 RU and a one-id query 5.9 RU.
- @hot-updater/cli-tools@1.1.15
  - @hot-updater/protocol@1.1.15
  - @hot-updater/server@1.1.15
  - @hot-updater/plugin-core@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/cli-tools@1.1.14
  - @hot-updater/server@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/cli-tools@1.1.13
  - @hot-updater/protocol@1.1.13
  - @hot-updater/server@1.1.13
  - @hot-updater/plugin-core@1.1.13

## 1.1.12

### Patch Changes

- Updated dependencies [ab5d8b7]
  - @hot-updater/cli-tools@1.1.12
  - @hot-updater/protocol@1.1.12
  - @hot-updater/server@1.1.12
  - @hot-updater/plugin-core@1.1.12

## 1.1.11

### Patch Changes

- Updated dependencies [06b6564]
  - @hot-updater/cli-tools@1.1.11
  - @hot-updater/protocol@1.1.11
  - @hot-updater/server@1.1.11
  - @hot-updater/plugin-core@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/cli-tools@1.1.10
  - @hot-updater/protocol@1.1.10
  - @hot-updater/server@1.1.10
  - @hot-updater/plugin-core@1.1.10

## 1.1.9

### Patch Changes

- Updated dependencies [949c024]
  - @hot-updater/cli-tools@1.1.9
  - @hot-updater/protocol@1.1.9
  - @hot-updater/server@1.1.9
  - @hot-updater/plugin-core@1.1.9

## 1.1.8

### Patch Changes

- Updated dependencies [c6abcd6]
  - @hot-updater/cli-tools@1.1.8
  - @hot-updater/protocol@1.1.8
  - @hot-updater/server@1.1.8
  - @hot-updater/plugin-core@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/cli-tools@1.1.7
  - @hot-updater/protocol@1.1.7
  - @hot-updater/server@1.1.7
  - @hot-updater/plugin-core@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/cli-tools@1.1.6
  - @hot-updater/protocol@1.1.6
  - @hot-updater/server@1.1.6
  - @hot-updater/plugin-core@1.1.6

## 1.1.5

### Patch Changes

- 25114fe: `azureBlobStorage` imports `node:stream` statically instead of on each read.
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

- 007e0c5: Require Node.js 22.23.4+, 24.22.1+, or 26.12.1+, the releases that fix CVE-2026-111497 in Node's Brotli decoder. Node.js 20 is end of life and gets no fix.

  Patch creation (`hot-updater patch` and the patches `deploy` creates) first checks each manifest against the bundle's recorded `manifestFileHash`, verifying a signed one with the configured signing public key, then checks every Hermes bundle it downloads against the manifest's SHA-256 hashes, a Brotli-compressed one before decoding it. Storage bytes that deploy did not upload no longer reach the Brotli decoder or a patch.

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

- ddfb139: Add the Azure provider, `@hot-updater/azure`: `azureBlobStorage` keeps bundles in Azure Blob Storage and serves them through SAS URLs, and `cosmosDatabase` runs Hot Updater's database in one Azure Cosmos DB for NoSQL container, with `migrateCosmosDatabase` to create it and write the schema settings. `hot-updater init` sets up Azure with the Azure CLI: it creates a storage account, a serverless Cosmos DB account with strong consistency, and a Flex Consumption Function App, migrates the database, deploys the Hot Updater Function, and creates the client API key. `hot-updater agent infra setup` and `hot-updater infra scaffold` take `--provider azure`.
- Updated dependencies [ddfb139]
- Updated dependencies [d4d1d07]
  - @hot-updater/cli-tools@1.0.2
  - @hot-updater/protocol@1.0.2
  - @hot-updater/server@1.0.2
  - @hot-updater/plugin-core@1.0.2
