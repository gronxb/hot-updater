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
