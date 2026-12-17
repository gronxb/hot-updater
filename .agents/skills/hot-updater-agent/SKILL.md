---
name: hot-updater-agent
description: Use when an AI agent needs to trigger, monitor, or inspect HotUpdater E2E verification runs on `.github/workflows/e2e.yml` (via PR comments or `./scripts/hot-updater-agent`), or run local deterministic E2E suites.
---

# HotUpdater Agent

All HotUpdater E2E verification runs directly in `gronxb/hot-updater` via GitHub-hosted runners (`.github/workflows/e2e.yml`) with no separate bot repository or self-hosted runner:

- **Default PR flow**: Non-draft PRs pause on the `e2e-approval` GitHub Environment until a maintainer clicks **Approve and deploy**, then run `standalone-kysely` on `macos-15` (iOS) and `ubuntu-latest` KVM (Android) inside the secret-free `e2e-local` environment.
- **PR comment trigger (no CLI required)**: Maintainers with write/maintain/admin permission can comment directly on a PR:
  - `/e2e` — runs `standalone-kysely` on iOS and Android
  - `/e2e aws` — runs `aws` on iOS and Android
  - `/e2e ios cloudflare --target nitro-ui --scenario release-ota-recovery`
  - Legacy `@hot-updater-e2e e2e ...` comments are also supported.
- **CLI trigger**: `./scripts/hot-updater-agent` (or `hot-updater-agent` on `PATH`) dispatches `.github/workflows/e2e.yml` on `gronxb/hot-updater` via `gh`, monitors/inspects runs, or runs locally with `-local` / `-dry-run`.
- **Profile secrets**: `standalone-kysely` needs no secrets (uses local PGlite + local Node S3). Optional cloud and standalone DB profiles read `E2E_PROFILE_<NAME>` (plus `E2E_AWS_ROLE_ARN` OIDC for `aws`) from the `e2e-profiles` GitHub Environment (`main` branch policy). See [GitHub Actions E2E](../../../e2e/README.md#github-actions-e2e-without-bot).
- **Live PR status comment**: `.github/workflows/e2e.yml` maintains one traffic-light comment per commit SHA (`⚪` Queued, `🟡` Running, `🟢` Passed, `🔴` Failed) while preserving prior cell results for the same SHA.

For local reproduction without GitHub Actions, run `pnpm -w e2e -- --devices` to inspect local simulators/emulators and `pnpm exec e2e run --target v0.85.0-standalone-kysely-ios` (or `./scripts/hot-updater-agent verify -local -platform ios -scenario release-ota-recovery`). See [`e2e/README.md`](../../../e2e/README.md#first-local-run).

The CLI infers the current PR with `gh pr view`. Pass `-pr <number>` to target a specific PR explicitly.

## Profiles

Supported infrastructure profiles in `.github/workflows/e2e.yml`:

- Self-contained (no secrets): `standalone-kysely`
- Managed in `e2e-profiles` GitHub Environment:
  - Standalone DBs: `standalone-drizzle`, `standalone-prisma`, `standalone-mongodb`, `standalone-dynamodb`
  - Cloud providers: `aws` (OIDC), `azure`, `cloudflare`, `firebase`, `supabase`, `vercel`

Select the infrastructure with `-profile` and the app target with `-target` (default `v0.85.0`). Use `-target nitro-ui` to run the greenfield suite plus native-target scenarios on `examples/nitro-ui`, or `-track brownfield` for `examples/brownfield-host`. When no provider is specified, default to `standalone-kysely`.

## Commands

Validate matrix selection locally without touching GitHub or a device:

```bash
./scripts/hot-updater-agent verify -dry-run -platform full -profile standalone-kysely
```

Dispatch `.github/workflows/e2e.yml` for the current PR (or `-pr <number>`) and wait until completion:

```bash
./scripts/hot-updater-agent verify -platform <full|ios|android> -profile <profile>
./scripts/hot-updater-agent verify -pr <number> -platform full -profile standalone-kysely -target nitro-ui
./scripts/hot-updater-agent verify -pr <number> -platform ios -profile aws -scenario release-ota-recovery
```

Dispatch without waiting (fire-and-forget):

```bash
./scripts/hot-updater-agent e2e -pr <number> -platform <full|ios|android> -profile <profile>
```

Or trigger via PR comment without the CLI:

```bash
gh pr comment <number> --body "/e2e --profile aws --scenario release-ota-recovery"
```

Inspect recent `.github/workflows/e2e.yml` runs:

```bash
./scripts/hot-updater-agent status -limit 10
./scripts/hot-updater-agent -json status -limit 10 -pr <number>
```

Watch, inspect logs, or cancel an exact workflow run:

```bash
./scripts/hot-updater-agent wait <run-id>
./scripts/hot-updater-agent reason <run-id> -tail 240
./scripts/hot-updater-agent log <run-id> -tail 240
./scripts/hot-updater-agent cancel <run-id>
```

Run locally against a local simulator/emulator (`standalone-kysely`):

```bash
./scripts/hot-updater-agent verify -local -platform ios -scenario release-ota-recovery
./scripts/hot-updater-agent verify -local -platform android -scenario release-ota-recovery
```

## Workflow

1. Check existing runs with `./scripts/hot-updater-agent status -limit 5`.
2. Preview the matrix with `-dry-run` when selecting multiple targets, profiles, or scenarios.
3. Trigger verification on `.github/workflows/e2e.yml` via `./scripts/hot-updater-agent verify` (or `gh pr comment <pr> --body "/e2e ..."`).
4. On failure, inspect failed job logs via `./scripts/hot-updater-agent reason <run-id> -tail 240` and download the uploaded SDK artifacts (`report.json`, `summary.md`, `junit.xml`, and `results/` traces/screenshots) with `gh run download <run-id> --repo gronxb/hot-updater`.
5. Re-run after fixing until green, or report the exact external blocker.

## Default suite contract

Full-platform `verify` reads the selected target's scenario manifest from the checked-out PR commit (`e2e/shared/catalog.json`):

- React Native greenfield targets use `e2e/scenario-names.json`.
- Brownfield targets use `e2e/brownfield-scenario-names.json`.
- Nitro UI with a provider profile uses `e2e/scenario-names.json` plus `e2e/native-target-scenario-names.json`.
- Nitro UI cold-launch smoke uses `e2e/nitro-ui/scenario-names.json`.

A missing, empty, malformed, or duplicate manifest is a verification failure; do not replace it with an agent-side fallback list.
