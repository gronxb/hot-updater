# @hot-updater/nitro-ui

## 1.3.0

### Minor Changes

- 5239975: Add OTA source map generation (`sourcemap: true`) with `.map` archive exclusion, automatic and explicit SVG embedded manifest validation (`embeddedManifest` / `HOT_UPDATER_NITRO_EMBEDDED_MANIFEST`), and opt-in manual launch confirmation (`manualLaunchConfirmation` + `confirmLaunch()`).
- ead3f20: Support Nitro UI 0.8.0+ official OTA hooks (`OTABundleProvider`, `OTAAssetRegistry`, `UncaughtErrorReporter`, `appInitializer`, `activityInitializer`, and full-surface static framework bundling with `"ota": { "enabled": true }`) and publish `@hot-updater/nitro-ui` publicly.

### Patch Changes

- Updated dependencies [fd519a4]
- Updated dependencies [ead3f20]
  - @hot-updater/native-core@1.3.0
  - @hot-updater/protocol@1.3.0
  - @hot-updater/plugin-insights@1.3.0
  - @hot-updater/plugin-remote-config@1.3.0

## 1.2.15

### Patch Changes

- Updated dependencies [7dd51e4]
- Updated dependencies [af0cc9d]
- Updated dependencies [6692959]
- Updated dependencies [7dd51e4]
- Updated dependencies [d2c6eaa]
  - @hot-updater/native-core@1.2.15
  - @hot-updater/protocol@1.2.15
  - @hot-updater/plugin-insights@1.2.15
  - @hot-updater/plugin-remote-config@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/native-core@1.2.14
  - @hot-updater/protocol@1.2.14
  - @hot-updater/plugin-insights@1.2.14
  - @hot-updater/plugin-remote-config@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/native-core@1.2.13
  - @hot-updater/protocol@1.2.13
  - @hot-updater/plugin-insights@1.2.13
  - @hot-updater/plugin-remote-config@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/native-core@1.2.12
  - @hot-updater/plugin-insights@1.2.12
  - @hot-updater/plugin-remote-config@1.2.12

## 1.2.11

### Patch Changes

- Updated dependencies [dd2d1a5]
  - @hot-updater/native-core@1.2.11
  - @hot-updater/protocol@1.2.11
  - @hot-updater/plugin-insights@1.2.11
  - @hot-updater/plugin-remote-config@1.2.11

## 1.2.10

### Patch Changes

- @hot-updater/plugin-insights@1.2.10
  - @hot-updater/plugin-remote-config@1.2.10
  - @hot-updater/native-core@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-remote-config@1.2.9
  - @hot-updater/plugin-insights@1.2.9
  - @hot-updater/native-core@1.2.9
  - @hot-updater/protocol@1.2.9

## 1.2.8

### Patch Changes

- Updated dependencies [426eee3]
  - @hot-updater/plugin-insights@1.2.8
  - @hot-updater/plugin-remote-config@1.2.8
  - @hot-updater/native-core@1.2.8
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/native-core@1.2.7
  - @hot-updater/protocol@1.2.7
  - @hot-updater/plugin-insights@1.2.7
  - @hot-updater/plugin-remote-config@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/native-core@1.2.6
  - @hot-updater/plugin-insights@1.2.6
  - @hot-updater/plugin-remote-config@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/native-core@1.2.5
  - @hot-updater/plugin-insights@1.2.5
  - @hot-updater/plugin-remote-config@1.2.5

## 1.2.4

### Patch Changes

- Updated dependencies [acbe56b]
- Updated dependencies [9ac88d7]
  - @hot-updater/native-core@1.2.4
  - @hot-updater/protocol@1.2.4
  - @hot-updater/plugin-insights@1.2.4
  - @hot-updater/plugin-remote-config@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/native-core@1.2.3
  - @hot-updater/protocol@1.2.3
  - @hot-updater/plugin-insights@1.2.3
  - @hot-updater/plugin-remote-config@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/plugin-remote-config@1.2.2
  - @hot-updater/plugin-insights@1.2.2
  - @hot-updater/native-core@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- Updated dependencies [ae77014]
  - @hot-updater/plugin-insights@1.2.1
  - @hot-updater/native-core@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-remote-config@1.2.1

## 1.2.0

### Minor Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- 657a6a0: Expose live OTA installation progress and a persistent report of the last finished artifact installation through both mobile SDKs. Apps can inspect the installation phase, actual payload transfers, patch fallback, and the failure stage and code. Checks that find no update preserve the previous report.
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

- ba720fd: A release can require an opaque native compatibility key. A device selects it only when its own key matches exactly. A build adapter's `build` returns it as `nativeCompatibilityKey`, an opaque ID of 1 to 128 ASCII letters, digits, `.`, `_`, `:` or `-`. Deploy records it in `manifest.json`, which bundle signing covers, and in the new nullable column `releases.native_compatibility_key`, which the 1.2.0 migration adds. The release catalog carries it as each descriptor's optional `nativeCompatibilityKey`, and a descriptor whose `nativeCompatibilityKey` is present but malformed makes the catalog invalid. A device without a compatibility key, or with another one, selects updates, rollbacks and forced updates as if the release weren't there. A promoted release keeps its source's key. A republished bundle uses the key of its releases.

  `nitroUI()` now compiles every update as the app bytecode a Release build of the same sources runs on its static framework, with `nitro-ui bundle --static-framework-output`, and prefixes the ID from the bundler's `staticFrameworkId` with `nitro-ui.static-framework.v1:`. The app SDK derives the same key from the installed framework, so the first update after a store build patches from the embedded bundle. App edits keep the framework. A build whose framework differs, after a React or Nitro UI update, keeps its bundle until a new binary ships. The adapter passes the app’s bundler plugin configuration to the framework ID helper so the store build and deploy use the same inputs. With Nitro UI 0.3.0, use the SDK’s backports. Nitro UI releases that ship those Release APIs work directly. The earlier `nativeBuild.builtInTargetFile` and `build({ builtInTarget })` contract, and the `built_in_target` bundle metadata it recorded, are removed.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
- Updated dependencies [819ef19]
- Updated dependencies [a84c921]
- Updated dependencies [657a6a0]
- Updated dependencies [9c3b4e0]
- Updated dependencies [ba720fd]
- Updated dependencies [ba6d1fe]
- Updated dependencies [13cb1ee]
- Updated dependencies [ad99046]
- Updated dependencies [7709b2b]
- Updated dependencies [ef2db86]
- Updated dependencies [f7884ec]
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
- Updated dependencies [83fc8c1]
- Updated dependencies [d4341b4]
- Updated dependencies [a823198]
- Updated dependencies [ed37acf]
- Updated dependencies [b70e4ef]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
- Updated dependencies [97f063d]
- Updated dependencies [20006f2]
- Updated dependencies [f424a4e]
- Updated dependencies [3d95e55]
- Updated dependencies [211e584]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0
  - @hot-updater/native-core@1.2.0
  - @hot-updater/plugin-insights@1.2.0
  - @hot-updater/plugin-remote-config@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-insights@1.2.0-rc.65
  - @hot-updater/plugin-remote-config@1.2.0-rc.65
  - @hot-updater/native-core@1.2.0-rc.65

## 1.2.0-rc.64

### Minor Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
- Updated dependencies [83fc8c1]
- Updated dependencies [b70e4ef]
  - @hot-updater/native-core@1.2.0-rc.64
  - @hot-updater/protocol@1.2.0-rc.64
  - @hot-updater/plugin-insights@1.2.0-rc.64
  - @hot-updater/plugin-remote-config@1.2.0-rc.64
