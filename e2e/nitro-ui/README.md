# Nitro UI mobile tests

The [Nitro UI example](../../examples/nitro-ui) runs the `native-target` suite on iOS simulators and Android emulators: the same [greenfield scenarios](../scenario-names.json) as the React Native example, then the [native target scenarios](../native-target-scenario-names.json). A Release build of Nitro UI compiles React and the Nitro UI packages its app depends on into native code, so each update names the static framework it runs on, and a device skips one its build doesn't have. The target selects the app. The profile selects its infrastructure.

## Run the shared suite locally

Install the repository's Node.js, pnpm and Bun versions. iOS also needs Xcode and a booted simulator. Android needs the example's Android SDK, NDK, CMake and compatible JDK plus a booted emulator. Docker supplies S3-compatible object storage for the local `standalone-kysely` profile.

```sh
pnpm install --frozen-lockfile
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-udid>
pnpm -w e2e -- --target nitro-ui --platform android --device <emulator-serial>
```

Local runs prepare the signed Release app, PGlite database and S3 storage. Use `--list` to see the scenario names or `--scenario <name>` to select one.

## Verify a Nitro UI release without patches

Use `HOT_UPDATER_E2E_NITRO_UI_RELEASE` to test an exact Nitro UI version from npm
or an absolute directory of archives produced by Nitro UI's release script.
The disposable app resolves that toolchain and installs it without the Nitro
UI patches. It keeps the Hot Updater packages from this checkout. An unset
variable uses the pinned fixture and its frozen lockfile.

Run the full suite on iOS and Android with the same release value. For a
focused check of the upstream API changes, select these scenarios on both
platforms.

| Scenario | What it verifies |
| --- | --- |
| `release-ota-recovery` | A failing OTA selects the previous bundle and relaunches it in the same process. |
| `multi-asset-replacement` | The app loads a replaced bitmap from the OTA. |
| `store-install-patches-from-built-in` | Bytecode targets the installed framework and BSDiff uses its embedded bundle. |
| `other-native-target-release-skipped` | The app ignores bytecode built for a different framework. |

After a published version passes, pin it in the example, remove the Nitro UI
patch entries and refresh its lockfile. The default installation then uses
the official packages without setting the environment variable.

## Use a prepared provider

The bot writes the selected provider's configuration, dotenv file and signing keys in the example before building. Each test shard deploys from an isolated copy with the provider's database, storage, signing and client endpoint. A prepared iOS job runs this command with the leased simulator and its native build.

```sh
pnpm -w e2e -- --prepared --target nitro-ui --profile standalone-kysely --platform ios --device <simulator-udid>
```

Use `--results-dir <directory>` for the normalized `hot-updater-result.json`, SDK report and per-scenario evidence.

## Cold-launch smoke

`nitro-ui-next-launch` installs the Release app, checks its default channel from JavaScript, stages a preview release by ID, cold-launches the OTA and resets to the embedded app. Selecting it on a prepared provider deploys to a unique preview channel and deletes that channel on teardown.

For a local smoke run, select this scenario without a profile. It registers the Release binary as the patch base on a loopback server, then deploys a changed JavaScript bundle and image. The server holds the payload until the app displays live download progress. The device's install report must show an applied BSDiff patch and a full file, with byte counts matching the server's responses. The test also checks that the release ID and received bytes survive a cold launch and an up-to-date check. Credentials and storage are ephemeral.

```sh
pnpm -w build
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-udid> --scenario nitro-ui-next-launch
```

To run the build and smoke separately, use `pnpm -w e2e:build -- --target nitro-ui --platform ios --device <simulator-udid>` and add `--prepared` to the smoke command. Use `android` with the emulator serial for Android.
