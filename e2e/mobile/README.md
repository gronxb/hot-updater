# Mobile E2E runner

The runner uses `e2e@0.26.0`, `@e2e-dev/mobile@0.13.0`, and
`agent-device@0.21.44` to execute the 44 scenarios in
[`../scenario-names.json`](../scenario-names.json), or the 40 of the
brownfield target in
[`../brownfield-scenario-names.json`](../brownfield-scenario-names.json). The shared control server
prepares OTA fixtures and verifies native recovery and Console Insights.
iOS app-opening confirmation dialogs are recognized in English and Korean;
other locales or unrelated prompts fail without accepting the dialog.

## How the suite uses e2e

The suite is deterministic: it declares no `agents` and no model, the replay
cache is off, and `result.ts` rejects a report that spent model tokens. Never
add `agent.*` steps.

- [`../../e2e.config.ts`](../../e2e.config.ts) is the single unified E2E config
  for local runs, CI, Nitro UI cold-launch smoke, and `e2e mcp`. Each target
  declares its `bundleId`, Release build (`appPath`), and `DeviceProvider`,
  with `services.ota` (`defineService`) managing the local provider, control
  server, and Android `adb reverse`.
- [`fixtures.ts`](fixtures.ts) declares the suite's fixtures in a shared module
  imported by the test file (so worker fixtures are never duplicated if a test
  file reloads after a failure). Its automatic worker fixture (`otaWorker`)
  reads the prepared OTA context yielded by `services.ota`, checks the engine's
  device ID against the controller, and installs the Release build once per
  worker. Each scenario bootstraps and resets OTA state through its own
  `hotUpdater` fixture. Its teardown runs after the scenario body, failed or
  not: it drains control jobs, stops the app, and files the attempt's records,
  cleanup proof always and Console Insights when the body finished.
- [`scenarios.e2e.ts`](scenarios.e2e.ts) registers one test per scenario using
  the extended `test` from [`fixtures.ts`](fixtures.ts).
- When the SDK `timeout` abandons a body, the body's next SDK step fails as
  `CANCELLED`. The driver never takes that for an expected launch disconnect,
  and the fixture's teardown fences the control client.
- [`driver.ts`](driver.ts) runs the shared scenario steps with `screen`
  locators, `device.openApp`, `device.openLink`, and `expect` matchers:
  `toHaveText` for exact results, `toContainText` for alternatives, and
  `toBeVisible` before input. Text compares as the SDK normalizes it, trimmed
  with runs of whitespace collapsed, and alternatives are normalized the same
  way. An iOS route that may ask to open the app waits with `expect.poll` over
  the route's own progress and the system alert, accepts only the expected
  app-open dialog once the poll ends, and fails at once on any other alert or
  read error. A prompt agent-device cannot read yet (`ALERT_UNRESOLVED`)
  counts as no alert, so the poll goes on and fails at its timeout if the
  route never opens. Results the app publishes to the control server are read with
  the control client's screen-state wait.
- The one direct agent-device call is [`ios-alert.ts`](ios-alert.ts). It reads
  the iOS system alert's title and buttons, which `device.alert()` cannot
  report.

`HOT_UPDATER_E2E_TEST_TIMEOUT_MS` sets the SDK `timeout` of one scenario
attempt, the first install, bootstrap, and reset included (default one hour).
Each run writes the SDK's `report.json`, `summary.md`, and one Markdown page
per failed scenario to `e2e/results/mobile/<id>/runner/`, with each failed
scenario's screenshots and screen dump under `results/<test>/attempt-<n>/`.

The pinned e2e release prints its guide with `pnpm exec e2e guide <topic>`.

### Background launches

On iOS the headless scenario starts a background URLSession download while the example is active. The controller sends the first bytes, waits for the original process to stop, and completes the response. UIKit wakes the app in another process. The suite checks the transferred nonce and byte count, background state, staged JavaScript bundle ID, pending verification, and the next foreground launch. On Android, a background broadcast runs the staged bundle without an Activity.

### Responsibilities

- **e2e** drives the selected `<example>-<profile>-<platform>` target and
  records steps and failure evidence. The local target's `DeviceProvider`
  selects and boots the device before the worker starts.
- **The OTA service** starts the control server, sets up the Android reverse
  mappings and proves cleanup after the scenarios finish. Direct runs also
  use the service to prepare their local provider and Release build.
- **GitHub Actions (`.github/workflows/e2e.yml`)** gates PR runs on
  `e2e-approval`, runs `/e2e` PR comment or `workflow_dispatch` requests across
  `macos-15` (iOS) and `ubuntu-latest` KVM (Android), loads optional cloud
  credentials from `e2e-profiles`, posts traffic-light PR status comments, and
  uploads SDK reports and failure traces.

## Running

Use the canonical [`pnpm -w e2e`](../README.md) command for local setup and
execution. Run `pnpm -w e2e -- --devices` to see local devices and their status.
Prepared mode runs against an existing provider profile and an
explicitly leased simulator or emulator:

```sh
pnpm -w e2e:build -- --platform ios
pnpm -w e2e -- --prepared --platform ios --device <simulator-UDID>
pnpm -w e2e:build -- --platform android
pnpm -w e2e -- --prepared --platform android --device <emulator-serial>
```

`--list` lists the shared scenarios. `--scenario <name>` selects one and can
be repeated; `--suite default` selects all 44. `--target <name>` selects the
app (see [targets](../README.md#targets)), and `--track brownfield` the
brownfield host apps (see [the brownfield target](../README.md#brownfield-target))
with the `brownfield` suite; both `e2e:build` and the run take them. `--dry-run` prints the selection
without accessing a device. Existing `HOT_UPDATER_E2E_SCENARIOS` comma-separated
selection and binary-path overrides are supported. `e2e:build --dry-run` prints
native build commands without building or discovering devices.

`same-version-native-upgrade` compiles two Release binaries of the selected
example, with appVersion isolation and different embedded bundle IDs. The
device installs the second over the first in place, after a verified OTA.
Selecting this scenario in prepared mode also needs the native build toolchain
for the selected example.

The bot supplies `--run-id`, `--head-sha`, `--profile`, `--session`, and
`--results-dir` in prepared mode. The wrapper verifies the checkout SHA, runs `e2e doctor`, fixes one worker and
zero retries, and writes `hot-updater-result.json` after service teardown.
An exit code of zero alone is insufficient: canonical SDK results, matching run
identity, UI/scenario and Console Insights evidence, and independent cleanup
proof must all agree. Successful reports are retained alongside failure reports.

The service owns its control server and reverse mappings. The prepared
runner uses the service's cleanup receipt, the SDK report and the per-attempt
records to verify teardown. Each run has its own output directory. External control URLs
are rejected. Android reverse mappings are acquired on the selected serial;
conflicting mappings fail before bootstrap, and only owned mappings are removed.
Cancellation aborts the attempt and drains accepted control jobs before final
fixture cleanup. Uncertain remote completion produces `quarantine.json` and a
failed result; the bot blocks conflicting resources pending operator inspection.

Each run also starts its own pinned agent-device daemon in a private temporary
state directory, verifies its PID/start time, version and HTTP protocol, and
connects the SDK through authenticated loopback HTTP. Inherited agent-device
configuration is replaced with this owned transport; its token is never written
to result artifacts. HTTP transport avoids upstream local-client recovery that
can affect a different daemon. Shared exact-device ownership claims remain in
their normal location, so runs still require exclusive devices and provider
profiles. The local runner leases its prepared profile and refuses overlapping
ownership.

The daemon uses the internal launcher shipped with agent-device 0.21.44
(`dist/src/internal/daemon.js`), the entry that version's own launcher spawns.
Its registration names the process start time as agent-device records it
(`posix:<ms>` from `ps` in UTC, or `linux:<boot id>:<ticks>`), and its health
reports RPC protocol 3. This pinned compatibility contract is
covered by a startup/health/shutdown test and must be revalidated when upgrading.
Startup refuses legacy shared XCTestDevices symlinks/backups that upstream would
otherwise migrate. Apple runner detachment is disabled. Teardown invokes the
pinned public `daemon stop --state-dir <owned> --clean --json` command, verifies
its cleanup report, and only falls back to stopping its own process group.
Unverified or forced cleanup fails the run and preserves private state for
reconciliation. No global daemon stop or global process-name cleanup is used.

Checks without devices:

```sh
pnpm -w e2e:test:type
pnpm exec vitest run --project=unit:e2e
```
