---
name: e2e
description: Run predefined HotUpdater E2E profiles deterministically — `standalone-kysely` locally or on PRs (zero secrets, contributor-ready), and managed hosting profiles on `.github/workflows/e2e.yml` only when the caller has maintainer permissions.
---

# HotUpdater E2E (`$e2e`)

Use `$e2e` strictly to **run and inspect predefined E2E profiles** against the
fixed deterministic scenario suite. For interactive/exploratory QA, scenario
authoring, or ad-hoc verification via `e2e mcp`, use [`$e2e-qa`](../e2e-qa/SKILL.md).

## Profile Selection Rule (Permissions & Fallback)

Always pick the execution path based on permissions:

| Profile class | Profiles | Who can run it | Default path |
| --- | --- | --- | --- |
| **Self-contained (default)** | `standalone-kysely` | **Anyone** (contributors, maintainers, CI without secrets) | Local `pnpm -w e2e` / `pnpm exec e2e run`, or PR `e2e-approval` (`e2e-local`) |
| **Managed hosting / DB** | `aws` (OIDC), `azure`, `cloudflare`, `firebase`, `supabase`, `vercel`, `standalone-drizzle`, `standalone-prisma`, `standalone-mongodb`, `standalone-dynamodb` | **Authorized maintainers only** (`write` / `maintain` / `admin` on `gronxb/hot-updater` with `e2e-profiles` environment access) | `.github/workflows/e2e.yml` via `/e2e <profile>` PR comment or `gh workflow run e2e.yml` |

- **Fallback rule**: If a managed hosting profile is requested but the caller
  does not have maintainer permission or `e2e-profiles` access (or no profile is
  specified), **run `standalone-kysely`**.
- Never add `agent.*` steps, models, or replay cache entries to the predefined
  mobile suite.

## 1. Run Locally (`standalone-kysely`, Zero Secrets)

Anyone with a checkout can run the exact same deterministic suite locally with
PGlite and local S3 (Docker MinIO if running, otherwise built-in Node S3):

```bash
# Check available local simulators / emulators
pnpm -w e2e -- --devices

# List scenarios or dry-run without touching a device
pnpm -w e2e -- --list
pnpm -w e2e -- --platform ios --dry-run

# Run a single scenario or full suite locally
pnpm -w e2e -- --platform ios --scenario release-ota-recovery
pnpm -w e2e -- --platform android --scenario release-ota-recovery

# Or invoke the e2e SDK CLI directly (target = <example>-<profile>-<platform>)
pnpm exec e2e list --target v0.85.0-standalone-kysely-ios
pnpm exec e2e run --target v0.85.0-standalone-kysely-ios --grep "^release-ota-recovery$"
```

- Select another app with `--target nitro-ui` or brownfield with `--track brownfield`.
- Pin a specific simulator/emulator with `--device <UDID|serial>` (or
  `E2E_IOS_DEVICE` / `E2E_ANDROID_DEVICE` for `pnpm exec e2e run`).

## 2. Run on GitHub Actions (`.github/workflows/e2e.yml`)

### Contributor PR flow (`standalone-kysely`)
1. Open a non-draft PR on `gronxb/hot-updater`.
2. A maintainer clicks **Approve and deploy** on `e2e-approval`.
3. GitHub-hosted `macos-15` (iOS) and `ubuntu-latest` KVM (Android) run
   `standalone-kysely` in the secret-free `e2e-local` environment. The final
   `report` job always publishes a full GitHub Job Summary (`$GITHUB_STEP_SUMMARY`,
   visible on fork PRs too) and updates one traffic-light PR comment per commit
   SHA when the workflow token has write access (`⚪` Queued, `🟡` Running,
   `🟢` Passed, `🔴` Failed).

### Maintainer trigger (including managed hosting profiles)

Comment directly on the PR (or use `gh pr comment`):

```bash
# Default standalone-kysely on iOS + Android
gh pr comment <pr> --body "/e2e"

# Managed hosting profile (requires maintainer permission + e2e-profiles secrets)
gh pr comment <pr> --body "/e2e aws"
gh pr comment <pr> --body "/e2e ios cloudflare --target nitro-ui --scenario release-ota-recovery"
```

Or dispatch `.github/workflows/e2e.yml` directly:

```bash
gh workflow run e2e.yml --repo gronxb/hot-updater \
  -f pr=<pr> \
  -f platform=full \
  -f profile=standalone-kysely \
  -f scenario=release-ota-recovery
```

### Inspecting runs and artifacts (`gh`)

```bash
gh run list --repo gronxb/hot-updater --workflow e2e.yml --limit 10
gh run watch <run-id> --repo gronxb/hot-updater --exit-status
gh run view <run-id> --repo gronxb/hot-updater --log-failed
gh run download <run-id> --repo gronxb/hot-updater
```

Uploaded artifacts contain `report.json`, `summary.md`, `junit.xml`, and failure
`results/` (`trace.md`, `screen-at-failure.txt`, screenshots).

## 3. Suite Manifest Contract

Every target reads its authoritative scenario manifest directly from the checked-out JSON manifests (mirrored in `e2e/shared/catalog.json` for static PR planning):

- React Native greenfield: `e2e/scenario-names.json`
- Brownfield: `e2e/brownfield-scenario-names.json`
- Nitro UI with a provider profile: `e2e/scenario-names.json` + `e2e/native-target-scenario-names.json`
- Nitro UI cold-launch smoke: `e2e/nitro-ui/scenario-names.json`

Never replace a missing or malformed manifest with an ad-hoc list. See
[e2e/README.md](../../../e2e/README.md) for full prerequisites and options.
