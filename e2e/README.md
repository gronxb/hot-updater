# End-to-end tests

Run the same 44 OTA, Remote Config, Console Insights, and bundle signing scenarios locally and in GitHub Actions (`.github/workflows/e2e.yml`) with `pnpm -w e2e` or `pnpm exec e2e`. Local mode prepares the example app, a PGlite provider, and local S3 storage (using Docker MinIO when available, or a built-in Node S3 server automatically). It requires no cloud account, secrets, Docker daemon, custom CLI, or model credentials: the scenarios are deterministic `e2e` tests, described in [how the suite uses e2e](mobile/README.md#how-the-suite-uses-e2e).

## Quick start (Contributors & Maintainers)

### Local verification (zero secrets)

Run from the repository root with the Node version in `.node-version`:

```sh
# Check local simulators/emulators
pnpm -w e2e -- --devices

# Dry-run selection without touching a device
pnpm -w e2e -- --platform ios --dry-run

# Run a single fast scenario locally (builds Release app + PGlite + local S3)
pnpm -w e2e -- --platform ios --scenario release-ota-recovery
pnpm -w e2e -- --platform android --scenario release-ota-recovery

# Or invoke the e2e SDK CLI directly
pnpm exec e2e list --target v0.85.0-standalone-kysely-ios
pnpm exec e2e run --target v0.85.0-standalone-kysely-ios --grep "^release-ota-recovery$"
```

`standalone-kysely` is completely self-contained and requires no cloud credentials. For other profiles, prepare the provider, configuration, and Release build before running with `HOT_UPDATER_E2E_PROFILE` set to the matching profile name.

### Pull Request verification on GitHub Actions

- **Contributors**: Open a non-draft PR. Once a maintainer clicks **Approve and deploy** on `e2e-approval`, `.github/workflows/e2e.yml` runs `standalone-kysely` on `macos-15` (iOS) and `ubuntu-latest` KVM (Android) and posts a live traffic-light comment (`⚪` / `🟡` / `🟢` / `🔴`) with downloadable reports (`report.json`, `summary.md`, `junit.xml`, and failure traces/screenshots).
- **Maintainers**: Trigger any profile, target, platform, or scenario by commenting on the PR (for example `/e2e`, `/e2e aws`, or `/e2e ios cloudflare --target nitro-ui --scenario release-ota-recovery`), or run **Actions → E2E → Run workflow** (`gh workflow run e2e.yml ...`). Inspect runs with standard `gh run list --workflow e2e.yml`, `gh run watch <run-id>`, and `gh run view <run-id> --log-failed`.

### Interactive exploratory QA (`e2e mcp`)

The repository ships `.mcp.json` configured with `pnpm exec e2e mcp`. Coding agents using [`$e2e-qa`](../.agents/skills/e2e-qa/SKILL.md) can open live `e2e mcp` sessions against `standalone-kysely` targets, inspect screens with `observe` / `locate`, drive OTA control APIs in `run_code` via `services.ota.ensureContext(deviceId)`, verify expectations live, and extract deterministic `test_lines`.

## PR discovery

`pnpm -w e2e:catalog` prints the target matrix, ordered suites, scenarios that
must run alone, native artifacts and cache inputs. After changing those inputs,
run `pnpm -w e2e:catalog --write` and include `e2e/shared/catalog.json` in
the same commit. This lets a worker read the selected revision before it installs
dependencies or executes PR code. The catalog test checks for drift.

## Nitro UI

The app in [examples/nitro-ui](../examples/nitro-ui) runs the same greenfield provider suite on iOS and Android, then the scenarios of an app whose updates name the native build they run on (`e2e/native-target-scenario-names.json`). The explicit `--scenario nitro-ui-next-launch` test starts a fresh Release install, checks for an update in JavaScript, stages the preview release, loads it on the next process launch and returns to the embedded app after resetting its channel.

```sh
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-UDID>
pnpm -w e2e -- --target nitro-ui --platform android --device <emulator-serial>
```

See the [Nitro UI E2E instructions](nitro-ui/README.md) for prerequisites and the bot build and test commands.

## First local run

Install the Node version in `.node-version`, enable Corepack, and run
`pnpm install --frozen-lockfile` at the repository root. Start Docker with
Linux containers enabled. The first run downloads the pinned Silo image
from `examples-server/hono-dynamodb/docker-compose.yml`.

On macOS, install Xcode, its command-line tools, an iOS Simulator runtime and
the Ruby and Bundler versions used by the example. With mise, run `mise trust`,
`mise install`, and `eval "$(mise activate zsh)"`. For Android, install the
React Native Android toolchain, JDK 17, Android SDK and an AVD. Set
`ANDROID_HOME`, put its `platform-tools` on `PATH`, and accept the SDK licenses.

Use the same example, provider profile and platform names as the bot. Direct
e2e targets are named `<example>-<profile>-<platform>`.

```sh
pnpm -w e2e -- --devices
pnpm exec e2e list --target v0.85.0-standalone-kysely-ios
pnpm exec e2e run --target v0.85.0-standalone-kysely-ios,v0.85.0-standalone-kysely-android
```

Set `E2E_IOS_DEVICE` or `E2E_ANDROID_DEVICE` to an ID or unique name from
`--devices` when the platform has several candidates. The provider uses the
only free booted device, or boots the only free device if none are booted.
It leases one simulator or emulator per selected target before the tests.
Select different runs for combinations that need to reuse the same device.
The Android build is a debuggable Release APK so recovery checks can inspect
app-private state with `run-as`.

`standalone-kysely` starts local PGlite and S3-compatible storage, generates the
signing key, and builds the selected app. Direct runs for other profiles use
the prepared profile environment and Release artifact from the same checkout.
Set `HOT_UPDATER_E2E_PROFILE` to match their target name. The bot supplies
those inputs when running its managed profiles.

Use `--grep` to focus the e2e run. For a focused smoke run,
`HOT_UPDATER_E2E_SCENARIOS` can also narrow preparation to those scenarios,
such as omitting the two extra native upgrade builds when they are outside the
selected scenarios.

```sh
HOT_UPDATER_E2E_SCENARIOS=release-ota-recovery pnpm exec e2e run \
  --target v0.85.0-standalone-kysely-android --grep release-ota-recovery
```

The existing contributor command also accepts a single platform and
`--scenario`, `--list`, and `--dry-run`.

```sh
pnpm -w e2e -- --platform android --device <AVD-name> --scenario release-ota-recovery
```

Direct runs write the SDK report to `e2e/results/matrix`. Bot runs additionally
produce the normalized `hot-updater-result.json` and proof of cleanup.

## Store installs patched from the built-in bundle

`store-install-patches-from-built-in`, `store-install-built-in-mismatch-downloads`
and `bspatch-builtin-to-diff-ota` register the binary the run installed as a
native build with the real CLI: `/e2e/jobs/register-native-build` runs
`hot-updater native-build import <the installed .app or .apk> --channel
e2e-native-build-<build time> --json` in the example. The channel is the
binary's own, which the scenario switches the app to at runtime, so
`--channel` names it, and the binary keeps its default channel for the other
scenarios. The bot reuses a cached binary across jobs: importing it again
reports `alreadyImported: true` and succeeds. The job reads the MIN_BUNDLE_ID
from the binary's bytes itself and fails unless the CLI registered that one.

## The marked store build

`store-install-patches-from-marked-build` registers the run's binary and then
the second binary described below on the same channel and app version, marks
the first with `hot-updater native-build mark`, deploys, and has a fresh install
of the first binary take the OTA. The server's request log has to show one patch
and no file or archive. Registering the run's binary deletes any other build
left in its scope, so the other built-in scenarios still patch from it.

## Going back to a build

`ota-after-going-back-to-a-build` needs a second binary, so `pnpm -w e2e:build`
builds the app twice. The other build is a real Release build with its own
MIN_BUNDLE_ID, and so its own isolation key, written to
`ios/build/OtherBuild/HotUpdaterExample.app` and
`android/app/build/outputs/apk/other-build/app-release.apk`. The scenario fails
when either binary is missing, so a binary cache has to keep both. The other
build's path follows the run's, so setting `HOT_UPDATER_E2E_IOS_BINARY_PATH` or
`HOT_UPDATER_E2E_ANDROID_BINARY_PATH` moves both. The scenario
installs each build over the other, as an update does, with `simctl install` or
`adb install -r`, and the next scenario's reset puts the run's build back if a
failure left the other one on the device.

## Bundle signing

Every deploy signs its bundle with the example's `keys/private-key.pem`,
which the config reads with `{ enabled: true, privateKeyPath }`, and the app
verifies each signature with the public key it embeds. Local preparation
creates the key pair with node:crypto.
`foreign-signing-key-refused` checks that verification on the device. Its
first deploy signs with an RSA key generated for that deploy: the config
points `signing` at the new key and lists no Info.plist or
AndroidManifest.xml, so the CLI has no native public key to compare it with.
The app must refuse that update with a signature verification error and keep
running its built-in bundle. The same bundle deployed again with the
example's own key then installs, so only the key differs between the refused
update and the installed one. That second deploy sets the shorthand
`signing: secret("bundle-signing-key")` and reads the key from
`HOT_UPDATER_BUNDLE_SIGNING_KEY`, with `keys/private-key.pem` moved away and
`HOT_UPDATER_HOME` at an empty key store: the control server first runs it
without the variable and fails unless the CLI refuses it for the missing
secret, and the installed update proves the key read from the secret is the
one the app embeds. The control server fails either deploy unless its bundle
carries a signature, and restores the config and the key file when the
deploy ends.

## Download links that expire

`download-before-link-expiry` checks that an update requests each storage link
while it is valid, the way a presigned URL expects, when the user leaves the
app as the update starts. `/e2e/proxy-control` with `linkLifetimeMs` makes the
proxy answer 403 `ExpiredRequest`, with an S3 error body, to any storage
request that arrives later than that after the proxy handed the app the link.
On iOS, `manifestDelayMs` holds the manifest response long enough for iOS to
suspend the app first, so the update's next download starts while the app is
in the background. Android runs no JavaScript timer while the app is in the
background, so an update request the SDK made through React Native's `fetch`
would resolve only when the user comes back. `/e2e/jobs/wait-for-link-expiry` keeps the app in the background
until every link handed out since the lifetime was set has expired, including
links minted during the wait. The update installs only if every request went
out in time. A transfer iOS holds until the app returns to the foreground gets
403, and the app reports the failed download.

## Targets

A target is an app the scenarios run against: a directory under `examples/`
with an `e2e.json`. `--target <name>` selects `examples/<name>`; the default is
`v0.85.0`.

```sh
pnpm -w e2e -- --platform android --target v0.85.0 --device emulator-5554
pnpm -w e2e:build -- --platform ios --target v0.85.0
```

Every target app has the same identity, so the scenarios' deep links, the
driver and the bot need no per-target settings: app name `HotUpdaterExample`,
Android package `com.hotupdaterexample`, iOS bundle ID
`org.reactjs.native.example.HotUpdaterExample`, URL scheme `hotupdaterexample`.
[`shared/targets.spec.ts`](shared/targets.spec.ts) checks each target's native
projects for it. `e2e.json` holds what differs, with paths relative to its
directory:

- `suite`: the scenario suite, `default` unless the target is brownfield. `native-target` runs `default`, then the scenarios of an app whose updates name the native build they run on.
- `app`: the React Native app whose JavaScript ships, when it is another
  directory. Its `hot-updater.config.ts`, `keys/`, `.env.hotupdater` and
  `Gemfile` are the run's.
- `ios.workspace`, `ios.scheme`, `ios.podEnv`: the Xcode workspace and scheme
  (`HotUpdaterExample` by default) and the environment of `pod install`.
- `android.pageSize`: the memory page size, in bytes, the Android device must
  use. React Native before 0.77 ships native libraries aligned to 4 KB, which a
  16 KB device opens behind a compatibility dialog, so such a target sets
  `4096` and the run refuses any other device before a scenario starts. On an
  Apple M4 Mac the Android 37 4 KB image boots without Hypervisor.framework
  and hangs; Android 35's `google_apis` arm64 image boots.
- `fingerprintExtraSources`: native sources the local run's fingerprint hashes
  beyond the defaults.
- `brownfield`: the host apps' Xcode project and scheme, the framework scheme,
  and the Gradle task that publishes the library. The installed binary is then
  the host's.
- `runtime`: `react-native` by default, or `nitro-ui`. It selects the target's
  fixture in [`shared/target-fixtures.ts`](shared/target-fixtures.ts): what the
  control server, the driver and the scenario runner ask about the app, such
  as its fixture image format, how it shows a test ID, its log tags and restart
  evidence, which of an update's files its built-in bundle carries, and the
  checks of its own that run after a scenario. Shared code asks the fixture,
  never the target's name.

Every target runs the same app, [`@examples/e2e-app`](../examples/e2e-app):
a target app adds `@examples/e2e-app` as a dependency, registers it in
`index.js`, keeps `App.tsx`, `src/e2eApp/patchSurface.ts` and the `src/test`
assets the control server rewrites, and resolves the package's imports from
itself in its bundler config.

Without `--target`, a run uses `HOT_UPDATER_E2E_TARGET`, then the example the
bot wrote the provider env file into (`HOT_UPDATER_E2E_ENV_TARGET_RELATIVE_DIR`)
when it is a target, then `v0.85.0`. `--track brownfield` selects the
brownfield target.

## Brownfield target

`--track brownfield` (the `brownfield-host` target) runs the same scenarios
against the example packaged as
an XCFramework and an AAR inside the native apps in
[`examples/brownfield-host`](../examples/brownfield-host), as the
[brownfield guide](<../docs/content/docs/(latest)/guides/brownfield.mdx>)
describes. The host apps reuse the example's bundle ID, package, display name,
version, and deep-link scheme, and show React Native on every launch, so the
scenarios, the control server, and the bot's device handling run unchanged.

```sh
pnpm -w e2e -- --platform ios --track brownfield --device <simulator-UDID>
pnpm -w e2e -- --platform android --track brownfield --device emulator-5554
```

The target runs the `brownfield` suite,
[`brownfield-scenario-names.json`](brownfield-scenario-names.json): every
default scenario except a headless launch, the two that reload from
JavaScript, and the two of the native check after a crash past main's launch
monitoring, plus the two brownfield-only
scenarios of the native update check (`HotUpdaterInstance`), a required update
staged before React Native starts and a minor one that applies at the next
start, and four that run a second instance. `/e2e/jobs/enable-widget` turns
on `widget`, a second React Native runtime under the example with its own
embedded bundle (`examples/v0.85.0/index.widget.js`) on its own channel,
`widget`. As the guide's start does, the host checks for the widget's update
natively before its runtime starts (`/e2e/jobs/wait-for-native-check` with
`instance: "widget"` waits on the reported status); the widget's JavaScript
only calls `HotUpdater.init`. The instances update independently, the
widget's rollback leaves main on its OTA, and the widget's crash, whether it
throws at first render or as its entry loads (`crash-at-load`), rolls back
only the widget. A deploy,
store wait, or store assertion with `instance: "widget"` works on the
widget's bundle and its store under `hot-updater-instances/widget`.
`e2e:build --track brownfield`
packages the frameworks with `brownfield package:ios` and the AAR into
`examples/v0.85.0/android/brownfieldlib/build/maven`, then builds the host
apps.

## Local preparation and cleanup

Each invocation allocates loopback ports for the provider, control server and
storage. Android maps device port 3107 to the allocated control port and maps
the provider port with device-specific `adb reverse`; conflicting mappings
fail rather than being replaced. Signed artifact downloads pass through the
provider, so the device does not need a storage-port mapping.

Local preparation creates a new admin token, signing key pair and storage
credentials. It exports the public key before the native build, installs native
dependencies, generates the fingerprint, and then compiles the app. The local
profile uses the published CLI, standalone repository and S3 storage adapters.

The command temporarily replaces the example's config, environment file,
signing keys and native metadata. It restores their original contents and
permissions after success, failure or cancellation. A checkout lock prevents
two local preparers from editing those files at the same time. It stops only
its own provider process group and labeled storage container; it does not kill
services occupying other ports. Native build outputs are retained with run
data; dependency caches can be reused by subsequent runs.

Run data is kept under `e2e/results/local/<run-id>` (ignored by Git): provider
logs, PGlite data, results, and a protected `originals/manifest.json` backup.
These directories can contain private pre-existing config backups and locally
generated credentials; share the results subdirectory only. If the process is
forcibly killed or cleanup fails, inspect the retained checkout lock and use
the manifest to restore the original files before removing that lock.

## Choosing regression coverage

For a change shared by the mobile clients, run the full greenfield suite on
one provider for each supported framework’s app target, on iOS and Android (via
PR comment `/e2e --target v0.85.0,nitro-ui` or locally with `pnpm -w e2e`):

```sh
# On a PR (maintainer comment)
/e2e --platform full --profile standalone-kysely --target v0.85.0,nitro-ui

# Locally
pnpm -w e2e -- --platform ios --target v0.85.0
pnpm -w e2e -- --platform android --target v0.85.0
pnpm -w e2e -- --platform ios --target nitro-ui
pnpm -w e2e -- --platform android --target nitro-ui
```

When a change affects the native host, also select the brownfield cases for required and optional native updates, independent instances, rollback and crash recovery. For provider-specific risk, select the scenario that reaches the relevant infrastructure. For example, `multi-asset-replacement` exercises individual object downloads and manifest reuse, and `runtime-channel-switch-reset` exercises catalog selection across channels. A passing provider connectivity probe and a passing device scenario are separate results.

## Prepared bot runs

The bot keeps ownership of its provider provisioning, native build cache and
device lease. After preparation it invokes the same entry point:

```sh
pnpm -w e2e -- --prepared --platform ios --device <simulator-UDID> \
  --profile <profile> --run-id <job-id> --head-sha <commit-sha> \
  --session <unique-session> --results-dir <output-directory>
```

`--prepared` forwards the remaining arguments and environment to the shared
mobile runner. It does not generate local credentials or start the local
provider. All profiles execute the same scenario definitions and result
contract. Prepared runs supply the provider environment, signing key and built
native app; native builds are available through `pnpm -w e2e:build -- --platform
ios|android`. See [mobile runner details](mobile/README.md) for lifecycle,
cancellation, evidence and binary-path settings.

Checkouts that advertise `profileServiceVersion: 1` accept the bot's private
`--profile-service` descriptor. e2e starts the selected provider service before
the OTA controller and stops it after controller cleanup. The bot can still
run its profile cleanup command when the runner exits with uncertain cleanup.

## GitHub Actions E2E (without Bot)

`.github/workflows/e2e.yml` runs OTA verification directly on GitHub-hosted
runners (`macos-15` for iOS, `ubuntu-latest` with KVM for Android) without any
external bot service or self-hosted runner:

1. **Maintainer approval gate (`e2e-approval` environment)**: Opening or
   updating a non-draft PR waits for a maintainer to click **Approve and
   deploy**, then runs `standalone-kysely` on the exact approved commit SHA
   inside the secret-free `e2e-local` environment.
2. **PR comment trigger (no CLI required)**: Maintainers with write/maintain/admin
   permission can comment directly on a PR:
   - `/e2e` — runs `standalone-kysely` on iOS and Android
   - `/e2e aws` — runs `aws` on iOS and Android
   - `/e2e ios cloudflare --target nitro-ui --scenario release-ota-recovery`
   - Legacy `@hot-updater-e2e e2e ...` comments are also accepted.
3. **Optional profile secrets (`e2e-profiles` environment)**: Configure
   `e2e-profiles` with deployment branch restricted to `main`, and store each
   optional profile as `E2E_PROFILE_<NAME>` (for example `E2E_PROFILE_AWS`,
   `E2E_PROFILE_CLOUDFLARE`, `E2E_PROFILE_SUPABASE`, `E2E_PROFILE_FIREBASE`,
   `E2E_PROFILE_AZURE`, `E2E_PROFILE_VERCEL`) as either a `.env` block or a JSON
   object (`{ env, hotUpdaterConfig, files, serviceCommand, ... }`). For AWS
   OIDC, set `E2E_AWS_ROLE_ARN`.
4. **Live PR comment**: Updates a single traffic-light status comment per commit
   SHA (`⚪` queued, `🟡` running, `🟢` passed, `🔴` failed) while preserving
   results from earlier partial reruns at the same SHA.

Checks that do not access devices:

```sh
pnpm -w e2e:test:type
pnpm exec vitest run --project=unit:e2e
```
