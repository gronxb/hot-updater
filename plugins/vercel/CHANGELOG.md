# @hot-updater/vercel

## 1.1.34

### Patch Changes

- @hot-updater/cli-tools@1.1.34
  - @hot-updater/protocol@1.1.34
  - @hot-updater/server@1.1.34
  - @hot-updater/plugin-core@1.1.34
  - @hot-updater/postgres@1.1.34

## 1.1.33

### Patch Changes

- Updated dependencies [2c20527]
  - @hot-updater/plugin-core@1.1.33
  - @hot-updater/cli-tools@1.1.33
  - @hot-updater/server@1.1.33
  - @hot-updater/postgres@1.1.33
  - @hot-updater/protocol@1.1.33

## 1.1.32

### Patch Changes

- 9d40069: Backport Insights storage exhaustion protection (#2138) and definite database write rejection & deploy cleanup (#2139) to v1.1:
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

- Updated dependencies [9d40069]
  - @hot-updater/plugin-core@1.1.32
  - @hot-updater/server@1.1.32
  - @hot-updater/cli-tools@1.1.32
  - @hot-updater/postgres@1.1.32
  - @hot-updater/protocol@1.1.32

## 1.1.31

### Patch Changes

- Updated dependencies
  - @hot-updater/protocol@1.1.31
  - @hot-updater/cli-tools@1.1.31
  - @hot-updater/server@1.1.31
  - @hot-updater/plugin-core@1.1.31
  - @hot-updater/postgres@1.1.31

## 1.1.30

### Patch Changes

- @hot-updater/cli-tools@1.1.30
  - @hot-updater/protocol@1.1.30
  - @hot-updater/server@1.1.30
  - @hot-updater/plugin-core@1.1.30
  - @hot-updater/postgres@1.1.30

## 1.1.29

### Patch Changes

- @hot-updater/cli-tools@1.1.29
  - @hot-updater/protocol@1.1.29
  - @hot-updater/server@1.1.29
  - @hot-updater/plugin-core@1.1.29
  - @hot-updater/postgres@1.1.29

## 1.1.28

### Patch Changes

- Updated dependencies [8a458b2]
  - @hot-updater/server@1.1.28
  - @hot-updater/plugin-core@1.1.28
  - @hot-updater/cli-tools@1.1.28
  - @hot-updater/postgres@1.1.28
  - @hot-updater/protocol@1.1.28

## 1.1.27

### Patch Changes

- @hot-updater/cli-tools@1.1.27
  - @hot-updater/protocol@1.1.27
  - @hot-updater/server@1.1.27
  - @hot-updater/plugin-core@1.1.27
  - @hot-updater/postgres@1.1.27

## 1.1.26

### Patch Changes

- @hot-updater/cli-tools@1.1.26
  - @hot-updater/protocol@1.1.26
  - @hot-updater/server@1.1.26
  - @hot-updater/plugin-core@1.1.26
  - @hot-updater/postgres@1.1.26

## 1.1.25

### Patch Changes

- @hot-updater/cli-tools@1.1.25
  - @hot-updater/protocol@1.1.25
  - @hot-updater/server@1.1.25
  - @hot-updater/plugin-core@1.1.25
  - @hot-updater/postgres@1.1.25

## 1.1.24

### Patch Changes

- @hot-updater/cli-tools@1.1.24
  - @hot-updater/protocol@1.1.24
  - @hot-updater/server@1.1.24
  - @hot-updater/plugin-core@1.1.24
  - @hot-updater/postgres@1.1.24

## 1.1.23

### Patch Changes

- @hot-updater/cli-tools@1.1.23
  - @hot-updater/protocol@1.1.23
  - @hot-updater/server@1.1.23
  - @hot-updater/plugin-core@1.1.23
  - @hot-updater/postgres@1.1.23

## 1.1.22

### Patch Changes

- @hot-updater/cli-tools@1.1.22
  - @hot-updater/protocol@1.1.22
  - @hot-updater/server@1.1.22
  - @hot-updater/plugin-core@1.1.22
  - @hot-updater/postgres@1.1.22

## 1.1.21

### Patch Changes

- Updated dependencies [ccd81c9]
  - @hot-updater/server@1.1.21
  - @hot-updater/cli-tools@1.1.21
  - @hot-updater/postgres@1.1.21
  - @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-core@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/cli-tools@1.1.20
  - @hot-updater/protocol@1.1.20
  - @hot-updater/server@1.1.20
  - @hot-updater/plugin-core@1.1.20
  - @hot-updater/postgres@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/cli-tools@1.1.19
  - @hot-updater/protocol@1.1.19
  - @hot-updater/server@1.1.19
  - @hot-updater/plugin-core@1.1.19
  - @hot-updater/postgres@1.1.19

## 1.1.18

### Patch Changes

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/server@1.1.18
  - @hot-updater/cli-tools@1.1.18
  - @hot-updater/postgres@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/cli-tools@1.1.17
  - @hot-updater/protocol@1.1.17
  - @hot-updater/server@1.1.17
  - @hot-updater/plugin-core@1.1.17
  - @hot-updater/postgres@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/cli-tools@1.1.16
  - @hot-updater/server@1.1.16
  - @hot-updater/postgres@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/cli-tools@1.1.15
  - @hot-updater/protocol@1.1.15
  - @hot-updater/server@1.1.15
  - @hot-updater/plugin-core@1.1.15
  - @hot-updater/postgres@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/cli-tools@1.1.14
  - @hot-updater/server@1.1.14
  - @hot-updater/postgres@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/cli-tools@1.1.13
  - @hot-updater/protocol@1.1.13
  - @hot-updater/server@1.1.13
  - @hot-updater/plugin-core@1.1.13
  - @hot-updater/postgres@1.1.13

## 1.1.12

### Patch Changes

- Updated dependencies [ab5d8b7]
  - @hot-updater/cli-tools@1.1.12
  - @hot-updater/protocol@1.1.12
  - @hot-updater/server@1.1.12
  - @hot-updater/plugin-core@1.1.12
  - @hot-updater/postgres@1.1.12

## 1.1.11

### Patch Changes

- Updated dependencies [06b6564]
  - @hot-updater/cli-tools@1.1.11
  - @hot-updater/postgres@1.1.11
  - @hot-updater/protocol@1.1.11
  - @hot-updater/server@1.1.11
  - @hot-updater/plugin-core@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/cli-tools@1.1.10
  - @hot-updater/protocol@1.1.10
  - @hot-updater/server@1.1.10
  - @hot-updater/plugin-core@1.1.10
  - @hot-updater/postgres@1.1.10

## 1.1.9

### Patch Changes

- Updated dependencies [949c024]
  - @hot-updater/cli-tools@1.1.9
  - @hot-updater/protocol@1.1.9
  - @hot-updater/server@1.1.9
  - @hot-updater/plugin-core@1.1.9
  - @hot-updater/postgres@1.1.9

## 1.1.8

### Patch Changes

- Updated dependencies [c6abcd6]
  - @hot-updater/cli-tools@1.1.8
  - @hot-updater/protocol@1.1.8
  - @hot-updater/server@1.1.8
  - @hot-updater/plugin-core@1.1.8
  - @hot-updater/postgres@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/cli-tools@1.1.7
  - @hot-updater/protocol@1.1.7
  - @hot-updater/server@1.1.7
  - @hot-updater/plugin-core@1.1.7
  - @hot-updater/postgres@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/cli-tools@1.1.6
  - @hot-updater/protocol@1.1.6
  - @hot-updater/server@1.1.6
  - @hot-updater/plugin-core@1.1.6
  - @hot-updater/postgres@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/cli-tools@1.1.5
  - @hot-updater/protocol@1.1.5
  - @hot-updater/server@1.1.5
  - @hot-updater/plugin-core@1.1.5
  - @hot-updater/postgres@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/cli-tools@1.1.4
  - @hot-updater/protocol@1.1.4
  - @hot-updater/server@1.1.4
  - @hot-updater/plugin-core@1.1.4
  - @hot-updater/postgres@1.1.4

## 1.1.3

### Patch Changes

- @hot-updater/cli-tools@1.1.3
  - @hot-updater/protocol@1.1.3
  - @hot-updater/server@1.1.3
  - @hot-updater/plugin-core@1.1.3
  - @hot-updater/postgres@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [007e0c5]
  - @hot-updater/cli-tools@1.1.2
  - @hot-updater/protocol@1.1.2
  - @hot-updater/server@1.1.2
  - @hot-updater/plugin-core@1.1.2
  - @hot-updater/postgres@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/cli-tools@1.1.1
  - @hot-updater/protocol@1.1.1
  - @hot-updater/server@1.1.1
  - @hot-updater/plugin-core@1.1.1
  - @hot-updater/postgres@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [7eaad78]
- Updated dependencies [60db3ea]
- Updated dependencies [99d0356]
  - @hot-updater/cli-tools@1.1.0
  - @hot-updater/plugin-core@1.1.0
  - @hot-updater/protocol@1.1.0
  - @hot-updater/server@1.1.0
  - @hot-updater/postgres@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/cli-tools@1.0.8
  - @hot-updater/protocol@1.0.8
  - @hot-updater/server@1.0.8
  - @hot-updater/plugin-core@1.0.8
  - @hot-updater/postgres@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/cli-tools@1.0.7
  - @hot-updater/protocol@1.0.7
  - @hot-updater/server@1.0.7
  - @hot-updater/plugin-core@1.0.7
  - @hot-updater/postgres@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [5702bf5]
  - @hot-updater/plugin-core@1.0.6
  - @hot-updater/protocol@1.0.6
  - @hot-updater/server@1.0.6
  - @hot-updater/cli-tools@1.0.6
  - @hot-updater/postgres@1.0.6

## 1.0.5

### Patch Changes

- 73f2f64: `hot-updater init` for Vercel reuses and offers private Blob stores only.
- @hot-updater/cli-tools@1.0.5
  - @hot-updater/protocol@1.0.5
  - @hot-updater/server@1.0.5
  - @hot-updater/plugin-core@1.0.5
  - @hot-updater/postgres@1.0.5

## 1.0.4

### Patch Changes

- 33bdc32: Keep Vercel bundles in a private Blob store only. `vercelBlobStorage` no longer takes `access`: it works with a private store, and devices download through signed URLs that expire, issued only to requests with a valid API key. `hot-updater init` lists and creates private stores only. A project that init set up with a public store needs a private one: rerun `hot-updater init`, which warns about the saved public store and asks before replacing it, and select or create a private store (a non-interactive run uses `HOT_UPDATER_VERCEL_BLOB_STORE_NAME` once it names a private or new store). Bundles deployed to the public store stop downloading until you deploy them again. Remove `access` from `vercelBlobStorage` in `hot-updater.config.ts`; `HOT_UPDATER_VERCEL_BLOB_ACCESS` is no longer read.
- 33bdc32: `@hot-updater/vercel` re-exports `postgres`, so a managed Vercel project installs only `@hot-updater/vercel`. `hot-updater init` writes `import { postgres, vercelBlobStorage } from "@hot-updater/vercel"` and, on a rerun, moves an existing `postgres` import from `@hot-updater/postgres` there. You can then remove `@hot-updater/postgres` from the app's devDependencies.
- Updated dependencies [33bdc32]
  - @hot-updater/cli-tools@1.0.4
  - @hot-updater/protocol@1.0.4
  - @hot-updater/server@1.0.4
  - @hot-updater/plugin-core@1.0.4
  - @hot-updater/postgres@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [407ec2c]
  - @hot-updater/cli-tools@1.0.3
  - @hot-updater/protocol@1.0.3
  - @hot-updater/server@1.0.3
  - @hot-updater/plugin-core@1.0.3
  - @hot-updater/postgres@1.0.3

## 1.0.2

### Patch Changes

- d4d1d07: Add Vercel as a managed provider. `hot-updater init` can now set up Hot Updater on Vercel: it selects the team, creates or reuses the project, selects or creates a Blob store (private by default) and connects it to the project, and takes a Postgres database connected to the project, a new Neon database from the Vercel Marketplace, or a connection URL. It then migrates the database, deploys the prebuilt Hot Updater Function to production, and issues the first API key. The new `@hot-updater/vercel` package exports `vercelBlobStorage`, and the generated config uses `postgres` from `@hot-updater/postgres`. `hot-updater agent infra` and `infra scaffold` take `--provider vercel`.
- Updated dependencies [ddfb139]
- Updated dependencies [d4d1d07]
  - @hot-updater/cli-tools@1.0.2
  - @hot-updater/protocol@1.0.2
  - @hot-updater/server@1.0.2
  - @hot-updater/plugin-core@1.0.2
  - @hot-updater/postgres@1.0.2
