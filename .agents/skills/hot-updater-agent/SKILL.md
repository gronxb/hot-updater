---
name: hot-updater-agent
description: Use when an AI agent needs to run or inspect full HotUpdater E2E jobs, or prepare and lease a profile-scoped manual QA environment through the local `hot-updater-agent` CLI.
---

# HotUpdater Agent

E2E runs directly in `gronxb/hot-updater` via GitHub-hosted runners (`.github/workflows/e2e.yml`), with no separate bot repository or self-hosted runner required:

- **Default PR flow**: PRs pause on the `e2e-approval` GitHub Environment until a maintainer approves, then run `standalone-kysely` on `macos-15` (iOS) and `ubuntu-latest` KVM (Android).
- **PR comment trigger (no CLI required)**: Maintainers can comment `/e2e` (default `standalone-kysely`), `/e2e aws`, `/e2e ios cloudflare`, or `/e2e --profile supabase --target nitro-ui --scenario release-ota-recovery` (legacy `@hot-updater-e2e e2e ...` is also supported).
- **CLI trigger**: `./scripts/hot-updater-agent verify -dry-run` checks the selection; `./scripts/hot-updater-agent verify -local -platform android` runs locally; omitting `-local` dispatches `.github/workflows/e2e.yml` on `gronxb/hot-updater`.
- **Profile secrets**: `standalone-kysely` needs no secrets (uses PGlite + local S3). Optional cloud profiles read `E2E_PROFILE_<NAME>` (plus optional `E2E_AWS_ROLE_ARN` OIDC) from the `e2e-profiles` GitHub Environment. See [GitHub Actions E2E](../../../e2e/README.md#github-actions-e2e-without-bot).

The prepared runner hands each app, profile, and platform combination to e2e.
For local reproduction, use `pnpm -w e2e -- --devices` to see the inventory and
`pnpm exec e2e run --target v0.85.0-standalone-kysely-ios` to run one
combination. See [`e2e/README.md`](../../../e2e/README.md#first-local-run).

The CLI infers the current PR with `gh pr view`. Use `-pr <number>` to select a PR explicitly.

## Profiles

The infrastructure profiles on the MacBook Air are:

- `standalone-kysely`, `standalone-drizzle`, `standalone-prisma`, `standalone-mongodb`, `standalone-dynamodb`
- `aws`, `azure`, `cloudflare`, `firebase`, `supabase`, `vercel`

Choose the infrastructure with `-profile` and the app with `-target`. The default app is `v0.85.0`. Use `-target nitro-ui` to exercise the greenfield suite, then the native target scenarios, on the Nitro UI example. With no requested provider, use `standalone-kysely`.

## Commands

Queue and wait for the normal AI verification loop:

```bash
hot-updater-agent verify -platform <full|ios|android> -profile <profile> -env-target examples/v0.85.0/.env.hotupdater
```

To verify both Nitro UI Release apps:

```bash
hot-updater-agent verify -platform full -profile standalone-kysely -target nitro-ui
```

Queue without waiting:

```bash
hot-updater-agent e2e -platform <full|ios|android> -profile <profile> -env-target examples/v0.85.0/.env.hotupdater
```

Inspect current PR jobs:

```bash
hot-updater-agent status -limit 5
```

Inspect recent successful baselines by profile:

```bash
hot-updater-agent status -latest-success-by-profile -limit 20
hot-updater-agent -json status -latest-success-by-profile -limit 20
```

Inspect an exact job:

```bash
hot-updater-agent wait <task-id> -tail 240
hot-updater-agent reason <task-id> -tail 240
hot-updater-agent log <task-id> -tail 240
```

Inspect provider and stage bottlenecks. Prefer profile lookup for provider
diagnosis because it resolves to the latest successful job for that profile:

```bash
hot-updater-agent timeline <profile|task-id> -limit 10
hot-updater-agent -json timeline <profile|task-id> -limit 10
```

Prepare one platform for agent-device-led manual QA:

```bash
hot-updater-agent manual start <profile> \
  -platform <ios|android> \
  -ref "$(git rev-parse HEAD)" \
  -env-target examples/v0.85.0/.env.hotupdater \
  -ttl 2h
```

`manual start` waits until the profile service, native release artifact, and
control server are ready. Human output returns all handoff fields and exact
agent-device commands. Prefer structured output when another agent consumes
the handoff:

```bash
hot-updater-agent -json manual start <profile> -platform ios -ref "$(git rev-parse HEAD)"
```

The JSON session contains `id`, status/expiry/ref/log metadata, and
`handoff.worktreePath`, `scenarioRoot`, `envTargetPath`, `controlBaseUrl`,
`runtimeConfigUrl`, `appBaseUrl`, `cleanupCommand`, plus
`handoff.agentDevice` with session, platform, device ID, app ID, binary path,
and exact boot/install/open/snapshot/close commands.

Inspect or release the lease:

```bash
hot-updater-agent manual status [session-id] [-limit 20]
hot-updater-agent manual stop <session-id>
hot-updater-agent manual --help
```

Only one manual session may be active. It blocks dashboard E2E execution until
`manual stop` or TTL expiry. Always stop it in a finally-style cleanup path;
iOS and Android manual sessions must run sequentially.

## Workflow

1. Choose full E2E (`verify`) or prepared manual QA (`manual start`).
2. Check existing work: `hot-updater-agent status -limit 5` and, for manual
   work, `hot-updater-agent manual status -limit 5`.
3. For provider diagnosis, read
   `hot-updater-agent -json timeline <profile> -limit 10`.
4. For a failed exact E2E job, read
   `hot-updater-agent reason <task-id> -tail 240`.
5. For manual QA, consume only the returned handoff and always stop the lease.
6. Re-run the same path until it succeeds or the blocker is clearly outside
   repository code.

Use `timeline` data to distinguish setup, deploy, service boot, app reload, and
E2E command execution bottlenecks. Compare `providerBottlenecks[*].totalMs`,
`providerBottlenecks[*].slowestStage`, and global `bottlenecks`.

## Default suite contract

Full-platform `verify` reads the selected target's scenario manifest from the
checked-out PR commit. React Native's default suite uses `e2e/scenario-names.json`.
A Nitro UI target with an actual provider profile uses the same greenfield manifest, then `e2e/native-target-scenario-names.json`. The explicit local cold-launch smoke scenario has its own manifest, `e2e/nitro-ui/scenario-names.json`. A missing, empty, malformed, or duplicate
manifest is a verification failure; do not replace it with an agent-side
fallback list.
