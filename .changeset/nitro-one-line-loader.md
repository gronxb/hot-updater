---
"@hot-updater/nitro-ui": minor
"@hot-updater/native-core": patch
---

Connect a Nitro UI app with one line per platform, as in React Native: return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS and `HotUpdater.bundle(this)` from `releaseBundleFile()` on Android, then pass the server to `HotUpdater.init({ baseURL, requestHeaders })` in JavaScript. The SDK creates the process's client from the native build settings, confirms each launch when a scene shows its main window, and runs the previous bundle in the same process when a new one throws while it starts. A release that throws while React renders, after its bundle started, isn't rolled back.

The bundled Nitro UI runtime patch now matches the change proposed to Nitro UI, so a host written for 1.2.0-rc.65 needs edits when it updates:

- Move to Nitro UI 0.3.0 (`nitro-ui-cli`, `nitro-ui-core` and `nitro-ui-renderer`). Replace the 0.2.1 runtime patch in your `patches/` directory with the SDK's runtime, bundler, CLI and renderer patches for 0.3.0 using the copy step in the Nitro UI setup guide, run `bun install`, and commit the patches and lockfile. The Android host doesn't compile with the old patch.
- Return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS. On Android, return `HotUpdater.bundle(this)` from `releaseBundleFile()`; it returns null for the embedded bundle.
- Remove overrides of `shouldRetryReleaseBundle`, `didMountRootWindow` (iOS) and `onReleaseWindowShown` (Android); the SDK handles them.
- Remove `startsRuntimeAtLaunch` and `startRuntime()`. A launch in the background counts once the app comes to the foreground, so an app no longer defers its first runtime.
- Restore Nitro UI's **Bundle JavaScript** script in the Xcode target, `"$NITRO_BUN_BINARY" "$NITRO_CLI_PATH" bundle --root "$NITRO_PROJECT_ROOT" --xcode`. The SDK's `scripts/bundle-ios.sh` is removed, and its Gradle integration no longer recompiles the embedded bundle: the store build is Nitro UI's default Release output. Until Nitro UI lets an update compile against the store build's static framework, the first update after a store build downloads close to its full size.
- `HotUpdaterBridge` and `HotUpdater.client` are no longer public, and a host that runs its own `JSRuntime` isn't supported. Return `HotUpdater.bundle()` instead.

The JavaScript API matches React Native's: `getBundleId()`, `getChannel()`, `getCohort()` and the other getters return synchronously, and `wrap()`, `reload()`, `notifyAppReady()`, `isUpdateDownloaded()`, `clearCrashHistory()`, `getManifest()` and `getActiveUpdateState()` are added. `wrap()` makes `react` a peer dependency. `getRuntimeState()` and `setCohort()` are now synchronous, `getRunningBundleId()` is replaced by `getRuntimeState().bundleId`, and `supportsClientPlugins()` is removed.

Images an app imports now ship with the update, as Metro's `--assets-dest` does for React Native: `nitroUI()` writes them to `assets/` beside the bundle, and a running bundle loads each image from the app build when it has it, otherwise from its own `assets/`, so an update can change an image without a new binary. Fonts and SVGs still come from the app build, and the fingerprint counts only them. The `nitroUI({ assets })` option, `prepareNitroUIAssets`, the `NitroUIAssets` type and `HotUpdater.readAsset()` are removed: import images instead, and delete the native build steps that ran `prepareNitroUIAssets` or copied `.nitro/hot-updater`.
