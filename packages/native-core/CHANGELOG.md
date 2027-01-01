# @hot-updater/native-core

## 1.3.0

### Minor Changes

- fd519a4: Compress bsdiff patches with Brotli (`bsdiff-brotli`, 4 MB sliding window `lgwin=22`, `quality=11`) instead of bzip2, cutting patch decompression time 5–7x on a single thread while shrinking incremental OTA patch transfer sizes by ~20% and keeping mobile decoder memory low.
  - `@hot-updater/bsdiff`: Drop `bzip2` from `hdiff.wasm` (shrinking the WASM binary from ~122 KB to ~23 KB), tune bsdiff diff-extension and suffix-search tie-breaking for Hermes bytecode incremental OTAs while staying 100% standard `ENDSLEY/BSDIFF43`, and compress patches with Brotli (`lgwin=22`, `quality=11`).
  - `hot-updater` & `@hot-updater/server`: Publish single-format `.bsdiff.br` patches and serve `"bsdiff-brotli"` for `.bsdiff.br` rows while continuing to serve `"bsdiff"` for existing `.bsdiff` patches with no database schema migration.
  - `@hot-updater/native-core` & `@hot-updater/react-native`: Decompress `"bsdiff-brotli"` patches using the existing Android (`BrotliInputStream`) and Apple (`COMPRESSION_BROTLI`) decoders while keeping legacy `"bsdiff"` (bzip2) support and full-file fallback intact. Older v1.2 native binaries ignore `"bsdiff-brotli"` and fall back cleanly to downloading the full JS bundle.

  Based on the native decompression prototype and benchmarks by @HealGaren (#2173).

- ead3f20: Support Nitro UI 0.8.0+ official OTA hooks (`OTABundleProvider`, `OTAAssetRegistry`, `UncaughtErrorReporter`, `appInitializer`, `activityInitializer`, and full-surface static framework bundling with `"ota": { "enabled": true }`) and publish `@hot-updater/nitro-ui` publicly.

## 1.2.15

### Patch Changes

- 7dd51e4: An install that downloads more than 100 files asks for their URLs in up to four requests at a time instead of one after another, on Android and iOS.
- af0cc9d: Preparing the files an install already has does less work for each, on Android and iOS. With 40 files or more, progress in that step is reported 20 to 30 times instead of once per file. The index of built-in files is written at most once per install, and Android opens each APK at most once for all the files it copies.
- 6692959: Keep install reports in the downloading phase during deferred file URL fallback requests, check cancellation after acquiring an Android files-request permit, and ensure unbatched Android APK streams always close their `ZipFile`.
- 7dd51e4: An install that downloads nothing but the patch of the JS bundle asks for the whole bundle's URL only when the patch cannot be used, on Android and iOS.
- d2c6eaa: An install hashes each file it keeps once, on Android and iOS. A file it copies from an installed bundle, takes from the app, or patches is checked once, when it is staged. Android no longer hashes the whole bundle again after moving it into place.

## 1.2.14

## 1.2.13

## 1.2.12

### Patch Changes

- e06e10f: `native-build import` no longer fails with `AMBIGUOUS_FINGERPRINT` when a library in the app, such as BouncyCastle, contains SHA-256 strings of its own. The native SDK now marks the fingerprint it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.
- aa0f330: `native-build import` no longer fails with `AMBIGUOUS_MIN_BUNDLE_ID`, or on iOS takes the wrong ID, when a library in the app contains UUIDv7 strings of its own. The native SDK now marks the MIN_BUNDLE_ID it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.

## 1.2.11

### Patch Changes

- dd2d1a5: iOS no longer waits for the system's download daemon (`nsurlsessiond`) on the main thread while the app launches. Hot Updater created its background `URLSession` there, so the app stayed on its launch screen until the daemon answered. It now creates that session on another thread.

## 1.2.10

## 1.2.9

## 1.2.8

## 1.2.7

## 1.2.6

### Patch Changes

- 86117c0: Fix 1-hop selection idempotency when migrating a bare bundle (`activeReleaseId === null`) while a newer Release promotes or reuses an older `bundleId`, across TypeScript, Android, and iOS.

## 1.2.5

### Patch Changes

- 3d1a0e9: When the active Release is disabled, a device now rolls back only to an older Release its cohort is eligible for. Before, a device could roll back onto a Release that targets another cohort (for example a canary-only Release), then roll back a second time on the next check because that Release was not eligible as its current one. If no older Release is eligible, the device falls back to the built-in bundle as before.
- 9f32ff0: Harden release selection, update check, and crash rollback idempotency across TypeScript, Android, and iOS:
  - Avoid forced rollback-then-update ping-pong when a bare bundle's `bundleId` is shared with a newer cohort-ineligible Release.
  - Clear a disabled or cohort-ineligible staged Release when the app is still running the built-in bundle instead of leaving it staged for the next launch.
  - Reject explicit switches to an empty target scope with `EMPTY_TARGET_SCOPE` even when the active receipt is unauthenticated.
  - Ignore pre-transition `selectionContextHash` in receipt equality checks so repeated update checks after `INSTALL`, `ADOPT_RELEASE`, or `USE_BUILTIN` settle in one hop.
  - Clear `stagingSelection` on crash rollback to the built-in bundle and ignore empty channel strings in Standalone clients.

## 1.2.4

### Patch Changes

- acbe56b: Defer Android's OkHttp download client initialization until the first download so bundle lookup skips that work on the main thread.
- 9ac88d7: Fix native concurrency, lock-ordering, and data-race bugs across Android, iOS, and the shared C crash marker (`HotUpdaterCrashMarker.c`), with deterministic regression tests and Thread Sanitizer verification.

## 1.2.3

## 1.2.2

## 1.2.1

## 1.2.0

### Minor Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- 657a6a0: Expose live OTA installation progress and a persistent report of the last finished artifact installation through both mobile SDKs. Apps can inspect the installation phase, actual payload transfers, patch fallback, and the failure stage and code. Checks that find no update preserve the previous report.
- ba720fd: A release can require an opaque native compatibility key. A device selects it only when its own key matches exactly. A build adapter's `build` returns it as `nativeCompatibilityKey`, an opaque ID of 1 to 128 ASCII letters, digits, `.`, `_`, `:` or `-`. Deploy records it in `manifest.json`, which bundle signing covers, and in the new nullable column `releases.native_compatibility_key`, which the 1.2.0 migration adds. The release catalog carries it as each descriptor's optional `nativeCompatibilityKey`, and a descriptor whose `nativeCompatibilityKey` is present but malformed makes the catalog invalid. A device without a compatibility key, or with another one, selects updates, rollbacks and forced updates as if the release weren't there. A promoted release keeps its source's key. A republished bundle uses the key of its releases.

  `nitroUI()` now compiles every update as the app bytecode a Release build of the same sources runs on its static framework, with `nitro-ui bundle --static-framework-output`, and prefixes the ID from the bundler's `staticFrameworkId` with `nitro-ui.static-framework.v1:`. The app SDK derives the same key from the installed framework, so the first update after a store build patches from the embedded bundle. App edits keep the framework. A build whose framework differs, after a React or Nitro UI update, keeps its bundle until a new binary ships. The adapter passes the app’s bundler plugin configuration to the framework ID helper so the store build and deploy use the same inputs. With Nitro UI 0.3.0, use the SDK’s backports. Nitro UI releases that ship those Release APIs work directly. The earlier `nativeBuild.builtInTargetFile` and `build({ builtInTarget })` contract, and the `built_in_target` bundle metadata it recorded, are removed.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- a84c921: Fail an iOS update install with a storage error, instead of crashing the app, when the disk fills up while the update is extracted.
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
- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.

## 1.2.0-rc.65

## 1.2.0-rc.64

### Minor Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
