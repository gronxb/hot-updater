# Runtime Targets

These paths, identifiers, and control endpoints describe the repository's
runtime contract during live `e2e mcp` QA sessions (`$e2e-qa`) on
`examples/v0.85.0`. Always read the active session's actual ports and URLs from
`await services.ota.ensureContext(device.unstable_raw.deviceId)` inside
`run_code`.

## Workspace And Server

- Example: `examples/v0.85.0`
- Control API: `ctx.controlBaseUrl` (`http://127.0.0.1:<controlPort>`)
- Runtime config: `${ctx.controlBaseUrl}/e2e/runtime-config` (Android maps device port `3107` via `adb reverse`)
- Update server: `http://127.0.0.1:<providerPort>/hot-updater`

The control server owns deploy jobs, proxy controls, runtime screen state,
metadata waits/assertions, crash recovery assertions, and cleanup. A control
response containing `jobId` is asynchronous and must be polled at
`GET /e2e/jobs/<jobId>`.

## iOS

- Default installed identifier: `org.reactjs.native.example.HotUpdaterExample`
- Release artifact shape: `HotUpdaterExample.app`
- Native state is under the installed app data container's
  `Documents/bundle-store`.

## Android

- Default package: `com.hotupdaterexample`
- Release artifact shape: `app-release.apk`
- Native state is in app-private internal storage (`/data/data/<package>/files/bundle-store`), inspected via `adb shell run-as <package> ...` (see `scripts/inspect_android_state.sh`).
- The prepared session configures the required service and control-port
  `adb reverse` mappings and removes them on stop.

## Focused Evidence Routes

The route-based app exposes focused evidence instead of one long page:

| testID | Deep link |
| --- | --- |
| `runtime-bundle-id` | `hotupdaterexample://e2e/runtime-bundle` |
| `runtime-reported-bundle-id` | `hotupdaterexample://e2e/runtime-reported-bundle` |
| `runtime-release-state` | `hotupdaterexample://e2e/runtime-release-state` |
| `runtime-large-e2e-asset` | `hotupdaterexample://e2e/runtime-large-asset` |
| `runtime-scenario-marker` | `hotupdaterexample://e2e/runtime-marker` |
| `launch-status-result` | `hotupdaterexample://e2e/launch-status` |
| `launch-transition-result` | `hotupdaterexample://e2e/launch-transition` |
| `crash-history-count` | `hotupdaterexample://e2e/crash-history-count` |
| `action-install-current-channel-update` | `hotupdaterexample://e2e/action/install-current-channel-update` |
| `action-install-runtime-channel-update` | `hotupdaterexample://e2e/action/install-runtime-channel-update` |
| `update-action-result` | `hotupdaterexample://e2e/update-action-result` |

Open the route that owns the assertion and take a fresh interactive snapshot.

## Native State

Relevant files are:

- `bundle-store/metadata.json`
- `bundle-store/launch-report.json`
- `bundle-store/crashed-history.json`
- `bundle-store/<bundle-id>/...`

Metadata-v2 contains stable/staging selection receipts plus authority/scope
catalog high-water. Launch reports contain directional Release and Bundle IDs.
