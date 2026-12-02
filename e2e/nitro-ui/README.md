# Nitro UI OTA test

The `nitro-ui` E2E target builds the release app in [examples/nitro-ui](../../examples/nitro-ui) with Nitro UI 0.2.1 and this checkout's packed Hot Updater SDK. It runs the `nitro-ui-next-launch` scenario on a booted iOS simulator or Android emulator.

From the repository root, install the workspace and build it with the repository Node.js and pnpm versions. Both platforms need Bun. iOS needs Xcode and an installed simulator runtime. Android needs the example project's Android SDK, NDK, CMake and a JDK compatible with its Gradle wrapper.

```sh
pnpm install --frozen-lockfile
pnpm -w build
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-udid>
pnpm -w e2e -- --target nitro-ui --platform android --device <emulator-serial>
```

The bot prepares a native Release product, then passes its path, leased device and results directory to the same test. To exercise those two stages separately:

```sh
pnpm -w e2e:build -- --target nitro-ui --platform ios --device <simulator-udid>
pnpm -w e2e -- --prepared --target nitro-ui --platform ios --device <simulator-udid>
```

Use `android` and the emulator serial for the Android build. The runner copies the example into a temporary directory for each native build and each OTA deployment. It publishes the updated screen through the real CLI to an authenticated loopback server with its own port and ephemeral database, storage and credentials. The app receives only the client credential through launch arguments. On Android, the runner forwards this port over the selected emulator's adb connection.

The scenario installs the embedded app, checks its empty default channel, selects the preview release in JavaScript and checks the exact staged release ID. It verifies the embedded screen persists until cold launch, then checks the OTA screen, resets the channel, cold-launches the embedded app and verifies its default channel again. Teardown removes the example app. The runner prints the path to `hot-updater-result.json`; use `--results-dir <directory>` to retain the normalized result, SDK report and scenario evidence at a known path.
