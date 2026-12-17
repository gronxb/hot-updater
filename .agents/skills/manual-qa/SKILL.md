---
name: manual-qa
description: Execute a caller's natural-language HotUpdater QA scenario locally on `examples/v0.85.0` with local `standalone-kysely` infrastructure (PGlite + local S3 + Release build) and app interactions driven through `agent-device`. Use for AI-led manual OTA QA rather than the full E2E workflow.
---

# Hot Updater Manual QA

The only required caller input is a natural-language scenario. Accept the
user's intent directly; never require or reinterpret it as a file name from
`e2e/shared/scenarios`.

For automated regression verification on GitHub Actions (`.github/workflows/e2e.yml`),
use [$hot-updater-agent](../hot-updater-agent/SKILL.md) instead of manual QA.
For interactive manual QA on a local simulator/emulator, load
[$agent-device](../agent-device/SKILL.md) and read
[references/runtime-targets.md](references/runtime-targets.md).

## Defaults

- Profile: `standalone-kysely` (local PGlite + local S3, no secrets or external bot needed).
- Platforms: iOS, then Android, strictly sequential.
- Target app: `examples/v0.85.0`.
- Git target: the exact current working tree (`HEAD`).

Honor explicit profile, platform, or target overrides. Never ask for them when
the defaults are sufficient.

## Prepare The Local Environment

The legacy `hot-updater-agent manual start` bot lease no longer exists. Prepare
the local simulator/emulator and Release build directly from the repository root:

1. Check available devices:

```bash
pnpm -w e2e -- --devices
```

2. Build workspace packages, export the signing public key, generate the
   fingerprint, and build the Release artifact for the chosen platform (or let
   `pnpm -w e2e -- --platform <ios|android> --scenario <name>` prepare a clean
   local `standalone-kysely` environment automatically):

```bash
pnpm -w build
pnpm -w e2e:build -- --platform <ios|android>
```

3. For a focused one-scenario baseline or quick control-server bootstrap, you
   can also run a single deterministic scenario locally via:

```bash
./scripts/hot-updater-agent verify -local -platform <ios|android> -scenario release-ota-recovery
```

When driving an ad-hoc manual session directly with `agent-device`, start the
local provider (`examples-server/hono-kysely`) and control server
(`e2e/shared/scripts/control-server.ts`) on free loopback ports, preserve
mutable files in `examples/v0.85.0`, and configure Android `adb reverse` when
testing on Android (see [references/runtime-targets.md](references/runtime-targets.md)).

## Turn Natural Language Into A Manual Plan

Before touching the device, translate the request into a small observable test
plan containing:

- required preconditions and OTA/provider state;
- user-visible actions in order;
- expected results and the evidence that will prove each result;
- any destructive or intentionally crashing step that needs special handling.

Keep the user's scope. Do not silently expand a focused request into the fixed
regression suite. If a required expectation is genuinely ambiguous after
inspecting the app and control contracts, stop and name the ambiguity instead
of inventing a pass condition.

Read only the relevant parts of:

- `examples/v0.85.0/src/e2eApp` for routes, actions, testIDs, and visible
  evidence;
- `e2e/shared/control-server/routes.ts` for supported control operations;
- `e2e/mobile/driver.ts` when launch, reload, screen-state wait, crash,
  or Android reattachment semantics matter;
- `e2e/shared/scenarios` only as optional implementation examples for a similar
  step, never as the accepted input vocabulary or an exact script to run.

Do not create an automated scenario file or run the full E2E suite unless asked.

## Execute With Control APIs And Agent Device

- Install the Release artifact and open the app with runtime launch arguments
  (`HOT_UPDATER_E2E_RUNTIME_CONFIG_URL` / `HOT_UPDATER_E2E_APP_BASE_URL`).
- Use an explicit `agent-device` session/device binding for every app command.
  Open the focused route for the intended action or evidence, take an
  interactive snapshot, then use refs/selectors with `--settle` for mutations.
- Verify named expectations with `agent-device` `wait`, `get`, `is`, `find`, or
  settled diffs. A screenshot or bare snapshot alone is not a pass condition.
- POST infrastructure/deploy/state operations to `<controlBaseUrl><path>`. For
  responses containing `jobId`, poll `GET /e2e/jobs/<jobId>` until `succeeded`;
  fail on `failed` or `cancelled`.
- Record every returned Bundle ID, Release ID, authority, scope, generation,
  cohort, marker, and other value needed by a later assertion. Never continue
  with an empty or guessed value.
- Before a fresh launch, POST `/e2e/prepare-app-launch`; for reload, close the
  app, prepare the launch, then reopen it. Use `/e2e/reset-local-app-state` only
  when the user's precondition requires a clean local state.
- For mapped action results, mirror `driver.ts`: reset the relevant
  `/e2e/screen-state` field to `idle`, perform the UI action, and wait through
  `runtimeConfigUrl` until the field reaches the expected value. Reattach
  Android after external restart or crash-recovery operations when required.
- Preserve intentional crash/disconnect semantics and gather recovery evidence
  after relaunch; do not convert a module-scope crash case into an unrelated UI
  crash.

Use `curl -fsS` with `content-type: application/json` for control calls. Keep a
small evidence ledger that links each expected result to the observed UI,
control response, or native state.

## OTA Assertion Rules

- Release IDs prove selection and policy; Bundle IDs prove bytes, patches,
  manifests, storage, and crash history.
- Public launch statuses are exactly `UNCHANGED | UPDATE_APPLIED | RECOVERED`.
  Directional identity is `fromReleaseId`, `fromBundleId`, `toReleaseId`, and
  `toBundleId`.
- `notifyAppReady` is read-only and must not affect crash detection or receipt
  promotion.
- Crash bundles must throw at module scope. Never convert crash steps into UI
  crashes.
- Deploy only through the control server/`pnpm hot-updater deploy`; never seed
  Bundle or Release database rows directly.
- Use release artifacts only. Never start Metro or install a debug build.
- Use interactive snapshots for structural evidence; take screenshots only
  when asked.

## Cleanup

Always clean up in a `finally`-style path, including assertion failure or user
interruption:

1. Close the `agent-device` session and terminate the app.
2. Call `POST <controlBaseUrl>/e2e/cleanup` and stop any locally started
   control server, provider server, local S3 server, and Android `adb reverse`
   mappings.
3. Restore any modified files in `examples/v0.85.0` (`.env.hotupdater`,
   `hot-updater.config.ts`, `keys/`, `fingerprint.json`).

## Reporting

Report the user's scenario, resolved manual plan, profile, platform, commit SHA,
deployed Release/Bundle pairs, saved runtime variables, each assertion and
evidence source, final status, and cleanup result. On failure include the
failing stage and control response or snapshot evidence.
