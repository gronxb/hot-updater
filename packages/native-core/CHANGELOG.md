# @hot-updater/native-core

## 1.2.0-rc.66

### Minor Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- 657a6a0: Expose live OTA installation progress and a persistent report of the last finished artifact installation through both mobile SDKs. Apps can inspect the installation phase, actual payload transfers, patch fallback, and the failure stage and code. Checks that find no update preserve the previous report.

### Patch Changes

- 9c3b4e0: Connect a Nitro UI app with one line per platform, as in React Native: return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS and `HotUpdater.bundle(this)` from `releaseBundleFile()` on Android, then pass the server to `HotUpdater.init({ baseURL, requestHeaders })` in JavaScript. The SDK creates the process's client from the native build settings, confirms each launch when a scene shows its main window, and runs the previous bundle in the same process when a new one throws while it starts. A release that throws while React renders, after its bundle started, isn't rolled back.

  The bundled Nitro UI runtime patch now matches the change proposed to Nitro UI, so a host written for 1.2.0-rc.65 needs edits when it updates:
  - Move to Nitro UI 0.3.0 (`nitro-ui-cli`, `nitro-ui-core` and `nitro-ui-renderer`). Replace the 0.2.1 runtime patch in your `patches/` directory with the SDK's runtime, bundler, CLI and renderer patches for 0.3.0 using the copy step in the Nitro UI setup guide, run `bun install`, and commit the patches and lockfile. The Android host doesn't compile with the old patch.
  - Return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS. On Android, return `HotUpdater.bundle(this)` from `releaseBundleFile()`; it returns null for the embedded bundle.
  - Remove overrides of `shouldRetryReleaseBundle`, `didMountRootWindow` (iOS) and `onReleaseWindowShown` (Android); the SDK handles them.
  - Remove `startsRuntimeAtLaunch` and `startRuntime()`. A launch in the background counts once the app comes to the foreground, so an app no longer defers its first runtime.
  - Restore Nitro UI's **Bundle JavaScript** script in the Xcode target, `"$NITRO_BUN_BINARY" "$NITRO_CLI_PATH" bundle --root "$NITRO_PROJECT_ROOT" --xcode`. The SDK's `scripts/bundle-ios.sh` is removed, and its Gradle integration no longer recompiles the embedded bundle: the store build is Nitro UI's default Release output. Register the exact store build to use its embedded bundle as the patch base for the first OTA.
  - `HotUpdaterBridge` and `HotUpdater.client` are no longer public, and a host that runs its own `JSRuntime` isn't supported. Return `HotUpdater.bundle()` instead.

  The JavaScript API matches React Native's: `getBundleId()`, `getChannel()`, `getCohort()` and the other getters return synchronously, and `wrap()`, `reload()`, `notifyAppReady()`, `isUpdateDownloaded()`, `clearCrashHistory()`, `getManifest()` and `getActiveUpdateState()` are added. `wrap()` makes `react` a peer dependency. `getRuntimeState()` and `setCohort()` are now synchronous, `getRunningBundleId()` is replaced by `getRuntimeState().bundleId`, and `supportsClientPlugins()` is removed.

  Images an app imports now ship with the update, as Metro's `--assets-dest` does for React Native: `nitroUI()` writes them to `assets/` beside the bundle, and a running bundle loads each image from the app build when it has it, otherwise from its own `assets/`, so an update can change an image without a new binary. Fonts and SVGs still come from the app build, and the fingerprint counts only them. The `nitroUI({ assets })` option, `prepareNitroUIAssets`, the `NitroUIAssets` type and `HotUpdater.readAsset()` are removed: import images instead, and delete the native build steps that ran `prepareNitroUIAssets` or copied `.nitro/hot-updater`.

- ba6d1fe: Launch selects an installed update with a fixed number of file reads. The install records its verified entry file beside the bundle, so startup no longer parses the manifest and checks every asset. Bundles installed by an earlier release are checked once on their next launch.

## 1.2.0-rc.65

## 1.2.0-rc.64

### Minor Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
