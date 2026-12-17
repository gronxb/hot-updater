---
name: e2e-qa
description: Interactively explore HotUpdater apps via the `e2e` MCP server (`pnpm exec e2e mcp`), discover UI/OTA flows, fill and verify natural-language QA scenarios on live simulators/emulators, and optionally turn verified flows into deterministic E2E tests.
---

# HotUpdater Exploratory QA via `e2e mcp` (`$e2e-qa`)

Use `$e2e-qa` when you need to **explore the app interactively, construct or
fill scenarios from a natural-language QA goal, reproduce a bug, or verify
behavior live** through the official `e2e mcp` server (run
`pnpm exec e2e guide mcp` or read the `e2e://guide/mcp` MCP resource for the
full reference).

For running the fixed predefined regression suite by profile, use
[`$e2e`](../e2e/SKILL.md) instead.

Read [references/runtime-targets.md](references/runtime-targets.md) for app
identifiers, focused evidence deep links, and native `bundle-store` paths.

## 1. MCP Server Setup

The repository registers the project-local `e2e` MCP server in
[`.mcp.json`](../../../.mcp.json):

```json
{
  "mcpServers": {
    "e2e": {
      "command": "pnpm",
      "args": ["exec", "e2e", "mcp"]
    }
  }
}
```

- **Claude Code / clients reading `.mcp.json`**: picks up `e2e` automatically in
  the repository root.
- **Codex (`.codex/config.toml`)**:
  `[mcp_servers.e2e]` → `command = "pnpm"`, `args = ["exec", "e2e", "mcp"]`.
- **Cursor (`.cursor/mcp.json`)**: same `mcpServers.e2e` block.
- **Node version requirement**: `e2e` requires Node `24.8+` (`.node-version` is
  `24.22.1`, or `22.22.3+` on Node 22). Ensure your MCP client's `PATH` resolves
  that Node version (otherwise `pnpm exec e2e mcp` exits with `Connection closed`).
- **No model key required**: `e2e mcp` drives the app with deterministic tools
  (`open_session`, `tools`, `call`, `close_session`) — your coding agent is the
  brain.

Check available local simulators/emulators before opening a session:

```bash
pnpm -w e2e -- --devices
```

## 2. Defaults & Profile Rule

- **Default profile**: `standalone-kysely` (zero secrets, works for every
  contributor via local PGlite + local Node S3).
- **Default target**: `v0.85.0-standalone-kysely-ios`, then
  `v0.85.0-standalone-kysely-android` (strictly sequential when both platforms
  are requested).
- **Other targets**: `nitro-ui-standalone-kysely-ios|android`,
  `brownfield-host-standalone-kysely-ios|android`.
- Managed hosting profiles require a pre-configured local environment with
  `HOT_UPDATER_E2E_PROFILE=<profile>` in the MCP server's environment; otherwise
  always default to `standalone-kysely`.

## 3. Open a Live `e2e mcp` Session

`e2e.config.ts` declares `services.ota` (`defineService`), which `e2e mcp`
starts when the first session opens and tears down automatically when the last
session closes.

Choose one of two session startup modes:

### Mode A — Zero-prep full OTA bootstrap (recommended)
Open a session with a fast baseline test so `otaWorker` automatically builds
the workspace + Release app (skipping the extra `same-version-native-upgrade`
dual build automatically in `e2e mcp`), boots local PGlite + S3 + the OTA
control server + Android `adb reverse`, installs the Release binary, and hands
over the live session without tearing down:

```text
open_session { target: "v0.85.0-standalone-kysely-ios", test: "catalog-only-no-update" }
```

(Use `"v0.85.0-standalone-kysely-android"` for Android, or any failing test
name/line to stop right at the failure screen.)

### Mode B — Pre-built & already-installed Release build only
Only use `open_session` without `test` when the Release build is **already
installed** on the booted simulator/emulator and you do not need a cold native
build (`open_session` launches `app.bundleId` immediately, and `run_code` has a
5-minute execution limit):

```text
open_session { target: "v0.85.0-standalone-kysely-ios" }
```

Then attach the OTA control server via `run_code` (passing
`HOT_UPDATER_E2E_PROFILE=<profile>` in the MCP server env when reusing an
already-prepared profile and build):

```js
const { deviceId } = device.unstable_raw;
const ctx = await services.ota.ensureContext(deviceId);
return ctx;
```

## 4. Explore, Fill Scenarios, and Verify

Before touching the app, translate the user's natural-language goal into a
focused QA plan:
- preconditions and OTA/provider state;
- user-visible steps in order;
- observable expectations and exact evidence sources;
- any intentional crash/recovery steps.

Drive the live app through `e2e mcp` catalog tools (`call`):

1. **Inspect the screen & discover controls**:
   - `call { tool: "observe" }` — reads the live accessibility tree (`#id role "name"`).
   - `call { tool: "locate", args: { testId: "runtime-bundle-id" } }` (or `role`/`text`/`label`) — verifies exact `screen.*` locators before relying on them.
   - `call { tool: "screenshot" }` — captures a masked viewport image when visual inspection is helpful (and enables point tools if needed).
2. **Drive UI & OTA control-plane operations**:
   - Use semantic actions (`tap`, `type`, `scroll`, `back`, `dismiss_keyboard`) for UI mutations.
   - Use `call { tool: "run_code", args: { code: "..." } }` (which has `screen`, `app`, `device`, `expect`, and `services` in scope!) to:
     - retrieve the active context: `const ctx = await services.ota.ensureContext(device.unstable_raw.deviceId);`
     - call Hot Updater's control server at `${ctx.controlBaseUrl}` (`/e2e/jobs/bootstrap`, `/e2e/jobs/reset-remote-bundles`, `/e2e/jobs/deploy-bundle`, `/e2e/prepare-app-launch`, `/e2e/reset-local-app-state`, `/e2e/screen-state`, etc. — see `e2e/shared/control-server/routes.ts`);
     - poll async jobs at `GET ${ctx.controlBaseUrl}/e2e/jobs/<jobId>` until `succeeded` (fail on `failed` or `cancelled`);
     - relaunch with runtime launch arguments: `await device.openApp(ctx.appId, { relaunch: true, launchArguments: ctx.launchArguments });`
     - open focused evidence routes: `await device.openLink("hotupdaterexample://e2e/runtime-bundle");`
     - assert expectations directly with `await expect(screen.getByTestId("...")).toHaveText(...)`!
   - When inspecting on-device native `bundle-store` files (`metadata.json`, `launch-report.json`, `crashed-history.json`), use [scripts/inspect_ios_state.sh](scripts/inspect_ios_state.sh) or [scripts/inspect_android_state.sh](scripts/inspect_android_state.sh).
3. **Collect verified test lines & fill/persist scenarios**:
   - Call `call { tool: "test_lines" }` to get the exact verified `screen.*` / `expect(...)` lines recorded during the session.
   - If the user asked to add or fill a regression scenario (or turn a reproduced bug into a permanent test):
     1. Read the `writing-tests` MCP resource (`e2e://guide/writing-tests`) and existing scenarios under `e2e/shared/scenarios/`.
     2. Author the deterministic scenario in `e2e/shared/scenarios/` and register it in `e2e/shared/scenarios.ts` and the target's manifest (`e2e/scenario-names.json`, etc.) — **never** add `agent.*` steps or model calls.
     3. Close the MCP session first (so the device is free), then verify the new scenario end-to-end with `pnpm -w e2e -- --platform <ios|android> --scenario <name>`.

## 5. OTA Verification Invariants

- **Release IDs vs Bundle IDs**: Release IDs prove selection/policy; Bundle IDs
  prove bytes, patches, manifests, storage, and crash history. Record every
  deployed ID and assert exact values — never guess.
- **Launch statuses**: Public launch statuses are strictly
  `UNCHANGED | UPDATE_APPLIED | RECOVERED` with directional identity
  (`fromReleaseId`, `fromBundleId`, `toReleaseId`, `toBundleId`).
- **`notifyAppReady` is read-only**: It must never affect crash detection or
  receipt promotion.
- **Crash bundles**: Must throw at module scope; never substitute a UI crash.
- **Real deploys & Release builds only**: Deploy through the control server /
  `hot-updater deploy` (never seed DB rows directly), and never start Metro or
  use Debug builds.

## 6. Always Clean Up

In a `finally`-style path (even after assertion failure or interruption):

1. Call `close_session` (passing `session` when multiple sessions are open).
   This automatically triggers `services.ota` teardown (control server
   `/e2e/cleanup`, Android `adb reverse` removal, PGlite + local S3 shutdown,
   and restoration of preserved files in `examples/<target>`) and releases the
   device lease.
2. Wait for the iOS session to close before starting an Android session on the
   same checkout (local `standalone-kysely` holds a checkout lock while active).

## 7. Reporting

Report:
- the natural-language goal and resolved QA plan;
- target, profile, platform, and commit SHA;
- deployed Release/Bundle IDs and runtime values observed;
- every assertion checked and its evidence (`observe`, `run_code` `expect`,
  control API response, or `bundle-store` state);
- any scenario files added/updated and their `pnpm -w e2e` rerun result;
- final status and confirmation that `close_session` completed cleanly.
