# Nitro UI cold-launch test

Use a dedicated emulator or simulator. The test reinstalls only `com.example.nitrohotupdateqa`. It requires a built workspace and a local or test Hot Updater server reachable from the app.

1. Generate the stock app with `bunx create-nitro-ui@0.2.1 NitroHotUpdateQA`. Follow the [Nitro UI integration guide](../../docs/content/docs/(latest)/build-adapters/nitro-ui.mdx), including the runtime patch. For a loopback server on Android, run `adb -s "$NITRO_DEVICE" reverse tcp:PORT tcp:PORT` with the server's port and allow cleartext HTTP in this QA app.
2. On Android, log `Log.i("NitroQA", "staged " + update.id)` after `update.updateBundle()` returns true. On iOS the test reads the committed release ID from the app's data container.
3. Build a **Release** simulator app or APK with the template's original text. Set `NITRO_APP_PATH` to its absolute path.
4. Replace `Edit src/App.tsx to get started.` in the app's source with `Installed from Hot Updater OTA.` and run `bunx hot-updater deploy -p "$NITRO_PLATFORM" -t 1.0.0`. Set `NITRO_RELEASE_ID` to the printed release ID. Keep the native binary from step 3.
5. From the repository root, set `NITRO_PLATFORM` to `ios` or `android` and `NITRO_DEVICE` to the simulator UDID or emulator serial. Run `pnpm exec e2e run --config e2e/nitro-ui/e2e.config.ts`.

The test checks the original text both before and after installation, cold-starts the same binary once, and asserts the new text.
