# Nitro UI OTA example

The Nitro UI iOS and Android hosts register a Hot Updater client before starting JavaScript. The app checks an empty default channel, stages a preview release, displays it after a cold launch and can switch back to its embedded bundle. During an install it subscribes to `onInstallProgress`. The last install report shows the release ID and the observed transfer bytes, including after relaunch or an up-to-date check.

On iOS a foreground scene starts the UI runtime and confirms the first mounted window. A background notification can start a separate runtime to evaluate the chosen bundle. The iOS simulator test also supports a background URLSession transfer. It arms a held download in the foreground, terminates the original process, and releases the response so iOS relaunches the app to deliver the bytes. The app checks the run-specific bytes and process IDs before evaluating the staged JavaScript. On Android the inspectable build can run that same entry from a broadcast receiver without creating an Activity. The headless JavaScript reads the running bundle ID without initializing the renderer or verifying visible content.

From a built Hot Updater checkout with Bun, Xcode or the Android toolchain, run the cold-launch scenario on a dedicated simulator or emulator.

```sh
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-UDID> --scenario nitro-ui-next-launch
pnpm -w e2e -- --target nitro-ui --platform android --device <emulator-serial> --scenario nitro-ui-next-launch
```

The runner starts an authenticated loopback server and supplies its port and client key when launching the app. Omit `--scenario` to run the shared greenfield suite, including rollout, rollback, integrity, asset transfer and crash recovery scenarios. The **Diagnostics** screen exercises the public SDK and exposes the running device's state to the test driver. The Android bot builds an optimized R8 Release APK with the local debug signing identity and enables inspection of its bundle store. See the [E2E setup and provider profiles](../../e2e/nitro-ui/README.md).

To inspect or typecheck the example on its own, run these commands from this directory after building the repository:

```sh
node ../../e2e/nitro-ui/install-checkout.mjs
bun run typecheck
```

The installer packs this checkout's SDK and native core, installs the pinned Nitro UI packages and runs Nitro code generation. For patch-free validation of another toolchain, use the [release QA mode](../../e2e/nitro-ui/README.md#verify-a-nitro-ui-release-without-patches) in a disposable app copy. For a manual Xcode build, pass a new UUIDv7 as the `HOT_UPDATER_MIN_BUNDLE_ID` build setting. See the [Nitro UI integration guide](<../../docs/content/docs/(latest)/get-started/nitro-ui.mdx>).

The Xcode and Gradle release builds are Nitro UI's defaults. The images the app imports ship in `assets/` beside each OTA bundle, and the first OTA after a store build downloads them with the bundle. The pinned Swift package revisions under the Xcode project are part of the iOS fingerprint.
