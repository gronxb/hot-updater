# @hot-updater/react-native

## 1.3.0

### Minor Changes

- fd519a4: Compress bsdiff patches with Brotli (`bsdiff-brotli`, 4 MB sliding window `lgwin=22`, `quality=11`) instead of bzip2, cutting patch decompression time 5–7x on a single thread while shrinking incremental OTA patch transfer sizes by ~20% and keeping mobile decoder memory low.
  - `@hot-updater/bsdiff`: Drop `bzip2` from `hdiff.wasm` (shrinking the WASM binary from ~122 KB to ~23 KB), tune bsdiff diff-extension and suffix-search tie-breaking for Hermes bytecode incremental OTAs while staying 100% standard `ENDSLEY/BSDIFF43`, and compress patches with Brotli (`lgwin=22`, `quality=11`).
  - `hot-updater` & `@hot-updater/server`: Publish single-format `.bsdiff.br` patches and serve `"bsdiff-brotli"` for `.bsdiff.br` rows while continuing to serve `"bsdiff"` for existing `.bsdiff` patches with no database schema migration.
  - `@hot-updater/native-core` & `@hot-updater/react-native`: Decompress `"bsdiff-brotli"` patches using the existing Android (`BrotliInputStream`) and Apple (`COMPRESSION_BROTLI`) decoders while keeping legacy `"bsdiff"` (bzip2) support and full-file fallback intact. Older v1.2 native binaries ignore `"bsdiff-brotli"` and fall back cleanly to downloading the full JS bundle.

  Based on the native decompression prototype and benchmarks by @HealGaren (#2173).

### Patch Changes

- Updated dependencies [fd519a4]
  - @hot-updater/protocol@1.3.0
  - @hot-updater/plugin-insights@1.3.0
  - @hot-updater/plugin-remote-config@1.3.0

## 1.2.15

### Patch Changes

- 7dd51e4: An install that downloads more than 100 files asks for their URLs in up to four requests at a time instead of one after another, on Android and iOS.
- af0cc9d: Preparing the files an install already has does less work for each, on Android and iOS. With 40 files or more, progress in that step is reported 20 to 30 times instead of once per file. The index of built-in files is written at most once per install, and Android opens each APK at most once for all the files it copies.
- 6692959: Keep install reports in the downloading phase during deferred file URL fallback requests, check cancellation after acquiring an Android files-request permit, and ensure unbatched Android APK streams always close their `ZipFile`.
- 7dd51e4: An install that downloads nothing but the patch of the JS bundle asks for the whole bundle's URL only when the patch cannot be used, on Android and iOS.
- d2c6eaa: An install hashes each file it keeps once, on Android and iOS. A file it copies from an installed bundle, takes from the app, or patches is checked once, when it is staged. Android no longer hashes the whole bundle again after moving it into place.
- @hot-updater/protocol@1.2.15
  - @hot-updater/plugin-insights@1.2.15
  - @hot-updater/plugin-remote-config@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/protocol@1.2.14
  - @hot-updater/plugin-insights@1.2.14
  - @hot-updater/plugin-remote-config@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/protocol@1.2.13
  - @hot-updater/plugin-insights@1.2.13
  - @hot-updater/plugin-remote-config@1.2.13

## 1.2.12

### Patch Changes

- e06e10f: `native-build import` no longer fails with `AMBIGUOUS_FINGERPRINT` when a library in the app, such as BouncyCastle, contains SHA-256 strings of its own. The native SDK now marks the fingerprint it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.
- aa0f330: `native-build import` no longer fails with `AMBIGUOUS_MIN_BUNDLE_ID`, or on iOS takes the wrong ID, when a library in the app contains UUIDv7 strings of its own. The native SDK now marks the MIN_BUNDLE_ID it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.
- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12
  - @hot-updater/plugin-insights@1.2.12
  - @hot-updater/plugin-remote-config@1.2.12

## 1.2.11

### Patch Changes

- dd2d1a5: iOS no longer waits for the system's download daemon (`nsurlsessiond`) on the main thread while the app launches. Hot Updater created its background `URLSession` there, so the app stayed on its launch screen until the daemon answered. It now creates that session on another thread.
- @hot-updater/protocol@1.2.11
  - @hot-updater/plugin-insights@1.2.11
  - @hot-updater/plugin-remote-config@1.2.11

## 1.2.10

### Patch Changes

- ab31395: Support React Native 0.89 apps, which build iOS with Swift Package Manager by default. `hot-updater native-build ios` runs `react-native spm update` for them instead of `pod install`, and `@hot-updater/react-native` declares its Swift package name in `swiftpmConfig`.
- @hot-updater/plugin-insights@1.2.10
  - @hot-updater/plugin-remote-config@1.2.10
  - @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- 65353a2: Fix concurrency and state-machine edge cases verified with TLA-ts model checking:
  - **`@hot-updater/plugin-core`:**
    - Preserve commit-time root version checks for read-only transactions that perform rooted `findMany` range scans so concurrent writes trigger a rerun instead of returning torn snapshots.
    - Ensure `flush()` and `beforeRead()` follow up with a full compaction when overlapping a weaker non-forced, single-group, or earlier-snapshot compaction.
  - **`@hot-updater/plugin-remote-config`:**
    - Partition in-flight fetches by device context so switching channel or cohort mid-fetch starts a fresh request instead of joining a stale context's request, and guard `fetched` / `lastFetchStatus` against out-of-order responses.
  - **`@hot-updater/react-native`:**
    - Key `stageBundle` in-flight deduplication and session-installed guards by `(bundleId, channel, releaseId)`, guard `clearInflightUpdate` by promise identity, and prevent pre-reset installs from overwriting `resetChannel()` state.
    - Serialize per-partition Release Catalog cache updates with monotonic `(sequence, generation)` guards so late older responses never regress the persistent cache, and clear cached entries when the server returns `404` with `x-hot-updater-catalog: none`.
    - Prevent `startForegroundTimeout` from firing `onTimeout` more than once across background/foreground transitions.

- Updated dependencies [65353a2]
  - @hot-updater/plugin-remote-config@1.2.9
  - @hot-updater/plugin-insights@1.2.9
  - @hot-updater/protocol@1.2.9

## 1.2.8

### Patch Changes

- Updated dependencies [426eee3]
  - @hot-updater/plugin-insights@1.2.8
  - @hot-updater/plugin-remote-config@1.2.8
  - @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/protocol@1.2.7
  - @hot-updater/plugin-insights@1.2.7
  - @hot-updater/plugin-remote-config@1.2.7

## 1.2.6

### Patch Changes

- 86117c0: Fix 1-hop selection idempotency when migrating a bare bundle (`activeReleaseId === null`) while a newer Release promotes or reuses an older `bundleId`, across TypeScript, Android, and iOS.
- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6
  - @hot-updater/plugin-insights@1.2.6
  - @hot-updater/plugin-remote-config@1.2.6

## 1.2.5

### Patch Changes

- 3d1a0e9: When the active Release is disabled, a device now rolls back only to an older Release its cohort is eligible for. Before, a device could roll back onto a Release that targets another cohort (for example a canary-only Release), then roll back a second time on the next check because that Release was not eligible as its current one. If no older Release is eligible, the device falls back to the built-in bundle as before.
- 9f32ff0: Harden release selection, update check, and crash rollback idempotency across TypeScript, Android, and iOS:
  - Avoid forced rollback-then-update ping-pong when a bare bundle's `bundleId` is shared with a newer cohort-ineligible Release.
  - Clear a disabled or cohort-ineligible staged Release when the app is still running the built-in bundle instead of leaving it staged for the next launch.
  - Reject explicit switches to an empty target scope with `EMPTY_TARGET_SCOPE` even when the active receipt is unauthenticated.
  - Ignore pre-transition `selectionContextHash` in receipt equality checks so repeated update checks after `INSTALL`, `ADOPT_RELEASE`, or `USE_BUILTIN` settle in one hop.
  - Clear `stagingSelection` on crash rollback to the built-in bundle and ignore empty channel strings in Standalone clients.

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5
  - @hot-updater/plugin-insights@1.2.5
  - @hot-updater/plugin-remote-config@1.2.5

## 1.2.4

### Patch Changes

- acbe56b: Defer Android's OkHttp download client initialization until the first download so bundle lookup skips that work on the main thread.
- 9ac88d7: Fix native concurrency, lock-ordering, and data-race bugs across Android, iOS, and the shared C crash marker (`HotUpdaterCrashMarker.c`), with deterministic regression tests and Thread Sanitizer verification.
- @hot-updater/protocol@1.2.4
  - @hot-updater/plugin-insights@1.2.4
  - @hot-updater/plugin-remote-config@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/protocol@1.2.3
  - @hot-updater/plugin-insights@1.2.3
  - @hot-updater/plugin-remote-config@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/plugin-remote-config@1.2.2
  - @hot-updater/plugin-insights@1.2.2
  - @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- 9d22ee5: Enable recovery from bundle-loading errors in named Android brownfield React hosts. Call `HotUpdater.installReactHostExceptionHandler(host, bundleFile)` before starting the host, passing the bundle selected by the named instance's `getJSBundleFile()`. A failure before the Hot Updater module is created can then roll back that instance's bundle.
- 9d22ee5: Fix iOS crash recovery for a named instance whose bundle throws as it loads, before its HotUpdater module exists. A fatal whose JavaScript stack points at a bundle built elsewhere was blamed on the main instance, so the named instance's bad bundle was never rolled back. Such a fatal is now treated as unattributed and counts against every launch that has not been verified yet.
- Updated dependencies [ae77014]
  - @hot-updater/plugin-insights@1.2.1
  - @hot-updater/protocol@1.2.1
  - @hot-updater/plugin-remote-config@1.2.1

## 1.2.0

### Minor Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- 657a6a0: Expose live OTA installation progress and a persistent report of the last finished artifact installation through both mobile SDKs. Apps can inspect the installation phase, actual payload transfers, patch fallback, and the failure stage and code. Checks that find no update preserve the previous report.
- ba720fd: A release can require an opaque native compatibility key. A device selects it only when its own key matches exactly. A build adapter's `build` returns it as `nativeCompatibilityKey`, an opaque ID of 1 to 128 ASCII letters, digits, `.`, `_`, `:` or `-`. Deploy records it in `manifest.json`, which bundle signing covers, and in the new nullable column `releases.native_compatibility_key`, which the 1.2.0 migration adds. The release catalog carries it as each descriptor's optional `nativeCompatibilityKey`, and a descriptor whose `nativeCompatibilityKey` is present but malformed makes the catalog invalid. A device without a compatibility key, or with another one, selects updates, rollbacks and forced updates as if the release weren't there. A promoted release keeps its source's key. A republished bundle uses the key of its releases.

  `nitroUI()` now compiles every update as the app bytecode a Release build of the same sources runs on its static framework, with `nitro-ui bundle --static-framework-output`, and prefixes the ID from the bundler's `staticFrameworkId` with `nitro-ui.static-framework.v1:`. The app SDK derives the same key from the installed framework, so the first update after a store build patches from the embedded bundle. App edits keep the framework. A build whose framework differs, after a React or Nitro UI update, keeps its bundle until a new binary ships. The adapter passes the app’s bundler plugin configuration to the framework ID helper so the store build and deploy use the same inputs. With Nitro UI 0.3.0, use the SDK’s backports. Nitro UI releases that ship those Release APIs work directly. The earlier `nativeBuild.builtInTargetFile` and `build({ builtInTarget })` contract, and the `built_in_target` bundle metadata it recorded, are removed.

- 3462a9a: A store install's first OTA downloads a Hermes patch from the built-in bundle of its registered native build.
  - `hot-updater deploy` adds the built-in bundle of the newest native build `native-build ios|android` tracked for the deploy's channel, platform, and fingerprint or exact app version to its patch bases, beside the `patch.maxBaseBundles` released ones, in one indexed read. A built-in bundle newer than the deployed bundle, or a self-hosted server without the native build routes, adds none.
  - With no OTA installed, the iOS and Android runtimes apply a patch whose base is the app's MIN_BUNDLE_ID to a copy of the packaged Hermes file, after checking it against the patch's base file hash. When store processing changed the file, they download the complete file instead, and report `patchFallback`.
  - The runtimes choose between per-file downloads and `bundle.tar.br` counting only the patches they can apply: a built-in patch counts once the packaged file has been checked against its base.

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

- 20006f2: Add sandbox builds: `sandbox: true` on a `nativeBuild` scheme builds the app with a native layer for testing, which no other build compiles. `@hot-updater/react-native` gets no new API and no new bridge method. See the Sandbox builds guide.
  - iOS: the layer's sources stay excluded unless the CLI's build xcconfig brings them back, and the CLI patches the archive's Info.plist before the export: a dedicated URL scheme and the default channel `sandbox-<scheme>`. The bundle ID stays what Xcode builds: the store app's by default, or a separate configuration's, which `bundleIdentifier` must name. The `.ipa` is for TestFlight internal testing only: the CLI checks it before the upload and reads `buildAudienceType` after it. A closed version train raises the sandbox build's version under the fingerprint strategy, and stops with a next step under `appVersion`.
  - A normal build excludes the layer again over a scheme's own `xcconfig`, which would otherwise replace the podspec's exclusion.
  - Android: `-PhotUpdaterSandbox=<scheme>` attaches `src/sandbox`, and a CLI-written init script adds `.sandbox` to the application ID and a manifest overlay for the channel. No project file changes. AGP 9's default DSL and a project's own build type manifest are refused.
  - Registry: the channel `sandbox-<scheme>` is reserved, with no new column. Before a build is tracked or uploaded, and in `native-build import`, the CLI reads the artifact: a sandbox build must hold the layer and embed a normal build's fingerprint, and a normal build must hold none of it.
  - `hot-updater doctor` reports what a sandbox scheme can't build with, a `google-services.json` with no client for the real application ID, and what no sandbox build has been tested with.
  - Fix a repeat `assembleRelease` failing with `it is internal in file` on Kotlin 2: every build's `MIN_BUNDLE_ID` changes a generated Java class, so the SDK's module no longer compiles Kotlin incrementally.

- 11ee65d: A sandbox build can run JavaScript from a dev server. Enter its address on the first screen; `reload()` stays on it, a crash ends it, and only **Exit dev server** returns to your app's bundle. Dev JavaScript's update checks, `updateBundle`, `resetChannel` and launch reports leave the selected bundle's state as it was, and its crash is never held against a bundle. See the Sandbox builds guide.
  - Android: a sandbox build compiles a generated `HotUpdaterImpl` from the source it packages, in place of the original, and refuses a source it doesn't recognize. A normal build's compile inputs don't change. It refuses an app that takes the SDK as a prebuilt AAR, and the Rock adapter on Android.
  - iOS: the sandbox template overrides `HotUpdaterImpl`'s bridge-facing methods, with no change to a normal build's sources. A sandbox archive allows local networking.
  - `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles.

- 3d95e55: Sandbox builds now show a native screen before the app's JavaScript starts, and open preview links natively. `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles. See the Sandbox builds guide.
  - iOS: a gate at the deepest `RCTRootViewFactory` method holds React Native behind a stable container until the screen's Open. Notifications, background entry points, shortcuts and the app's own links start the app at once; a host it can't gate starts as usual, with a log.
  - Android: the build reads the variant's merged manifest and moves the launcher entry to the sandbox's activity, which forwards anything addressed to the app with its intent. It refuses more than one launcher and task settings its activity can't share a task with.
  - A link is checked against the build's fingerprint, confirmed by name, checked on the server, and only then deletes downloaded bundles. A failure afterwards shows what's selected now and offers a retry. A link waits across restarts for the app's first answered update check.
  - `createPreviewLink` and `parsePreviewLink` join `@hot-updater/protocol/native-artifact`, and an artifact check refuses a sandbox build whose launcher or URL scheme isn't the sandbox's.

- ea52563: A sandbox build's first screen is now a real screen: Home and Info tabs, dark mode, and the same screen over the running app with a shake. It sends the update server nothing when it opens, and `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles.
  - Home: the bundle the next launch runs, by bundle rather than by channel; a Dev server section; the previews this device opened; Scan QR; Enter a channel. iOS scans in the app. Android opens the system camera, and a pasted link gets the same checks.
  - Over the app: Running, Reload, and what the next launch runs when it differs.
  - A crash banner from what the launch left: a rollback only when one happened, and a verified bundle that crashed stays selected, with a reset.
  - A sandbox app's `Info.plist` gets the camera and local network usage texts and `NSAllowsLocalNetworking`, keeping any value the app set.

### Patch Changes

- 9c01eab: Read build-adapter declarations from each package's root `metadata.json` instead of a custom `package.json` field. The CLI uses the packaged JSON without requiring a new package export. Existing adapter names and fingerprint fallbacks still work, and native build and runtime dependency wiring is unchanged.
- f5001b3: Fix the iOS sandbox Release build by passing native-core check options directly when opening a channel from the sandbox. The public Objective-C and Swift check APIs are unchanged.
- a84c921: Fail an iOS update install with a storage error, instead of crashing the app, when the disk fills up while the update is extracted.
- ba6d1fe: Launch selects an installed update with a fixed number of file reads. The install records its verified entry file beside the bundle, so startup no longer parses the manifest and checks every asset. Bundles installed by an earlier release are checked once on their next launch.
- 1645772: fix(android): the first OTA after a store install downloads XML drawables instead of reusing them from the APK. AAPT2 compiles XML under `res/` to binary XML, so the packaged file was copied into the bundle in place of its source, and anything reading that file (such as an XML vector icon loaded by its `file://` URI) got binary XML (#1984). Takes effect with the next native build.
- 8eaa63c: Resolve React Native's directory with `providers.exec` on Android, so apps can build with Gradle's configuration cache.
- 7333c27: The Android fingerprint Gradle task locates the hot-updater CLI by running `resolve-hot-updater-cli.js`, a file the package ships, instead of an inline `node -e` script, so no code passes through the command line, whose quoting differs on Windows.
- 10281e9: Keep what Android crash recovery reads by reflection from R8: `BridgelessReactContext`'s host, and `ReactRootViewTagGenerator` with its root view tag counter. In a minified release build of an app with named instances, R8 renamed them, so a named instance's fatal JavaScript error on the New Architecture skipped crash recovery, and a crash couldn't be attributed to the instance on screen. Apps need no ProGuard rules of their own: the library's consumer rules cover everything it reads by reflection.
- eaaffed: fix(react-native): on Android, a download that another update check made stale keeps its files for the next install of the same bundle.
  - When a newer check replaces the selection while a bundle downloads, as the sandbox's **Open latest** does while the app's own launch check downloads the same bundle, Android now refuses the install before it moves the files into place. The verified files stay staged, and the next install of that bundle reuses them instead of downloading everything again. Before, Android moved them into place, then deleted them, so the second install downloaded every file again and failed if a file request failed. iOS already worked this way.

- a47b582: A device switched to a channel that holds nothing for its build any more, as after `hot-updater channel delete`, leaves the switch. The server answers the deleted channel's scope with an empty catalog; a check without `channel` then returns a forced rollback to the built-in bundle whose `updateBundle()` also clears the runtime channel, as `resetChannel()` does, so the next check reads the build's default channel. Native builds of this version reset through a new `resetChannelIfSelectionCurrent` method, which checks the catalog and resets in one step, so a newer catalog accepted meanwhile, such as by a native `HotUpdaterInstance` check, keeps the channel. JavaScript checks for the method and, on native builds of earlier 1.x versions, checks the catalog and then calls `resetChannel`, so the fix also ships over the air. The native `HotUpdaterInstance` checks on iOS and Android follow the same rule.
- e2e026b: A native build never launches a stored OTA bundle older than the bundle it embeds (#2053). With the `appVersion` strategy, a build installed over another of the same app version, such as a TestFlight or Play update that only raises the build number, kept running the previous build's downloaded bundle even when the new build's own JavaScript was newer, and disabling that bundle's release could not roll the device back. On its first start, a build now discards stored bundles older than its embedded one and starts from the embedded bundle; a stored bundle newer than the embedded one is kept. The fix is native, so it reaches devices with the next native build.
- 7709b2b: Name artifact IDs `bundleId` and release IDs `releaseId` in code. `ReleaseSelectionInput` and `ReleaseSelectionContextInput` in `@hot-updater/protocol` take the built-in bundle's ID as `minBundleId` instead of `minimumReleaseId`, as the React Native SDK and its iOS and Android code now name it, and the rollout functions name their first parameter `releaseId`, the ID they hash. A selection context hash is unchanged: its canonical JSON keeps the key `minimumReleaseId`, so receipts written by any patch still match. In `@hot-updater/plugin-insights`, the reads take and return a bundle's release ID as `releaseId` (`InsightsBundleSelection`, `getReportingOverview`'s input, and `ReportingOverview`'s `bundle`), while the HTTP API and `hot-updater insights overview --json` still call it `bundleId`; `toWireOverview` maps an overview to that shape. The docs call the release ID the bundle ID everywhere, and an artifact's ID the artifact ID.
- 188ec1a: fix: download an update right after the server signs its links, even when the user leaves the app

  Storage download links are signed for an hour. Some updates failed with HTTP 403 `ExpiredRequest` because their requests went out long after signing:
  - iOS: a download that started while the app was in the background went to the system's background URLSession. iOS always runs such a transfer at its own discretion, ignoring `isDiscretionary = false`; Apple documents that a discretionary transfer waits for conditions such as Wi-Fi and power, so it could go out hours later with the link fixed when it started. It now starts at once in the app's own session.
  - iOS: an update now holds background time until it finishes, so the rest of its downloads go out right away when the user leaves the app mid-update. If iOS ends that time first, the update fails then as a cancelled network transfer, and the next check gets new links, instead of sending a request with an old link once the app runs again.
  - iOS: a download that starts while the app is inactive, as when the user is leaving it, still uses the background session and keeps going after the app is suspended. The system's retries of such a transfer now stop after 30 minutes instead of seven days.
  - Android: React Native's `fetch` resolves in a JavaScript timer, and Android runs none while the app is in the background, so an update response that arrived after the user left reached the app, and its links native, only once the user came back. The SDK's update requests on Android now use XMLHttpRequest, which answers from the network event. This part is JavaScript, so it also reaches apps on earlier native code through an OTA update.

  No API change.

- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
- 951e3f0: fix(ios, android): the launch status no longer rarely reports `UNCHANGED` for a launch that applied an update. When JavaScript read the status at the moment first content verified the new bundle, it could see the bundle verified but no launch report yet, and answer a final `UNCHANGED` instead of `UPDATE_APPLIED` (Insights then recorded the launch as unchanged). The read now waits for the verification to finish writing. Takes effect with the next native build.
- a411f96: **Less SDK work at launch and during installs.** The SDK does less work before your JavaScript runs and during each update check, and Android applies a bsdiff patch about three times as fast. Nothing changes in how you use it.
  - iOS, with an update applied: the launch checks the update's files with one `lstat` each, instead of building a full attribute dictionary and two standardized URLs per file.
  - The native module's constants are read once per runtime instead of 12–13 times per launch, each time reading the bundle metadata.
  - A check that sees the catalog it already stored no longer rewrites the metadata. A key-value store write that changes nothing no longer rewrites and syncs `storage.json`.
  - Android applies a bsdiff patch with buffered input and output; before, the bzip2 decoder read the patch file one byte per system call.
  - Copying files from the built-in bundle looks up the package and the asset index once, not once per file.

- 7cc4b67: Keep an OTA from getting stuck after an app goes back to an earlier build.

  When a build of another fingerprint, channel, or version is installed, the SDK deletes the downloaded bundles. It left `metadata.json` naming them. If that build wrote no metadata of its own, because it had no network or its channel was empty, reinstalling the original build brought the old selection back: the app ran its built-in JavaScript, `getBundleId()` reported the deleted OTA, and `checkForUpdate` stopped offering it until a newer release was published.
  - The cleanup now replaces the metadata before it deletes the bundles, so a crash between the two leaves only files nothing names. A pending OTA caught by the cleanup is no longer recorded as crashed.
  - A launch now forgets a verified bundle whose files are gone, so a device already left in this state reports what it runs and installs the OTA again.

- Add a `fetch` option to `HotUpdater.init` so an instance's JavaScript requests (release catalogs, artifact lookups, and client plugins such as `insights()`) can use a fetch other than the global one, such as `react-native-nitro-fetch`. It defaults to the global `fetch`; native downloads and the native recovery check don't use it. On Android, update requests use it instead of the XMLHttpRequest the SDK otherwise sends them with.
- c01ee70: feat(react-native): the app can show the label of the release it runs.
  - `hotUpdater.getReleaseLabel()` returns the label of the release the app runs, such as `12` for `v12`, or `null` for the built-in bundle and a release without one. Native keeps it with the installed bundle, so it reads the same after a restart and offline. The native `HotUpdaterInstance` has `getReleaseLabel()` too, and its update has `label`.
  - `checkForUpdate()`'s result has `label`, the label of the release it offers.
  - Older servers send no labels, and the getters return `null`. An app on native code from an earlier SDK also gets `null`; nothing else changes for it.

- c4311db: **React Native.** A release whose download fails verification is no longer downloaded again on every launch. When a file or the manifest fails its hash or signature, or can't be decoded, update checks skip that bundle for 24 hours, so a bad release costs each device at most one download a day instead of one per launch. After a day the bundle may be selected again, because a proxy, a block page, or a body cut short can make good bytes fail. `getCrashHistory()` lists these bundles next to crashed ones while they're skipped (up to 10, never as crashes), `clearCrashHistory()` clears them, and installing another native build forgets them. Network, HTTP and local storage errors keep retrying as before. Released JavaScript benefits without an update, because it already skips what `getCrashHistory()` returns. Crash history is now written atomically, so an app killed mid-write keeps the previous history.
- f1cfcd6: Word the sandbox screen for any channel: the section is "Channels", the field's placeholder is "Channel" instead of a `pr-123` example, and its button reads "Open latest", as does a downloaded bundle's press-and-hold action, since a channel opens its latest bundle. The notes, the scanner hint and the refusals no longer call a channel a preview. Normal builds are unchanged.
- 36ffe93: The sandbox screen lists the last 10 bundles a QR code, a link, or a channel downloaded. Tapping one runs that exact bundle again, offline, until the app restarts. On iOS, only a sandbox whose bundle ID ends in `.sandbox` keeps copies; with the store app's ID, a row checks its channel.
- 7df93d4: A fresh sandbox build opens a preview link without a manual step. When a link waits for your update server, the sandbox starts your app under its screen, once, so the app's own update check can answer. The screen says "Checking pr-134…" and then asks to open the latest bundle. If no answer comes within a minute, such as from an app that checks only after sign-in, the screen asks you to open the app, as before.
- 1fe0f8f: fix(react-native): a sandbox link whose first check didn't answer now recovers the way the screen says.

  When a fresh sandbox build gets a link, it starts the app under the screen so the app's own update check can find the server. If that one check fails, for example because the first request took longer than its timeout on a slow device, the screen says after a minute to open the app. Until now, opening it showed the app that had already checked, so nothing checked again until the process was stopped by hand.
  - **Open** after that minute, with still no answer, now starts the app anew (a reload on iOS, a restart on Android), whether or not it was already shown. Its launch check runs again, and the link asks over the app once the server answers. While the first check still has time, or once a server answered, Open only shows the app, as before.
  - **Reload** over the app now works while a link waits for a server. It used to do nothing.
  - Android asks the waiting link in the restarted process. The restart carries a one-time token for that link, and only the app's activity it starts takes it. A notification, another activity or another link takes nothing, and a restart that never arrived leaves the link for the next screen, as before.
  - The screen says "Checking <channel>…" from its first frame for a link it will start the app for. It no longer shows the open-the-app message for a moment first.

  Only sandbox builds change. No JavaScript or JS↔native change.

- c7f6344: The sandbox Home leads with what the build is for. Under the current bundle come **Channels**, with **Scan a channel QR code** and **Enter a channel**, then **Downloaded**. The dev server is one compact card at the end. Closed, it's a **Dev server** row that shows a saved host that answered; open, it lists the hosts used before, takes a new address with **Open**, and links to **Help**. While a dev server runs, the card is a single row with its address, which reloads, and **Exit**. iOS and Android match.

  Text reads at WCAG AA at rest and pressed. Orange text, the focus ring, the progress bar and the selected tab use a darker orange in light mode, and destructive actions use a darker red. Text and icon actions press to an opaque light fill. Labels on orange buttons are near-black. Placeholders and the unselected tab use the secondary text color. While a dev server runs, its card keeps **Help** beside **Exit**, and the running row says it reloads. With Reduce Motion on iOS, or animations off on Android, cards open and close without the spring, also when the setting changes while the screen is up. Dialogs that only show a message close with **Done** instead of **OK**. While Home is busy, the dev server form's saved hosts, field and **Open** don't respond on Android, as on iOS.

- 134d970: Keep the iOS sandbox layer out of a build that overrides the pod's excluded files.
  - An app's own `EXCLUDED_SOURCE_FILE_NAMES` replaced the only thing keeping the layer out, so a plain `xcodebuild` could show the sandbox screen. Its sources now compile to nothing without a condition only Hot Updater's build of a sandbox scheme sets, and it starts only with the `Info.plist` key that build writes
  - On Android, a project that gave every library a build type or flavor named `sandbox` compiled the layer in, unused. Those source sets now stay empty
  - A scheme's `xcconfig` that sets `SWIFT_ACTIVE_COMPILATION_CONDITIONS` or `GCC_PREPROCESSOR_DEFINITIONS` with a condition such as `[config=Release]` is now refused for a sandbox scheme, since it would outrank the build's own

- c83defd: Sandbox screen fixes. Opening **Enter a channel** or **Enter URL manually** now scrolls the field and its button above the on-screen keyboard, on iOS and Android, also in a window shorter than the form, such as a phone on its side. With camera access off, the iOS QR scanner no longer shows the viewfinder and the aiming hint: it shows one line and an **Open Settings** button, or, when the camera is restricted on the device, only a line saying so. It reads the camera access again when the app comes back to the foreground. A link opened before any bundle runs no longer says it replaces the running bundle. The Geist license reads as paragraphs, without the file's hard line breaks, on both platforms.
- c0e1572: fix(react-native): an Android sandbox build works on stock React Native 0.88 and One templates, without changing `ext.kotlinVersion`.
  - A sandbox build used to require the root `ext.kotlinVersion` to equal the Kotlin Gradle plugin the build loads. React Native 0.88's template sets `kotlinVersion = "2.2.0"`, while its Gradle plugin loads 2.2.10, so every default 0.88 app had to edit `android/build.gradle` first. A One app couldn't build at all, because `one prebuild` rewrites that file. The SDK now reads the version from the Kotlin Gradle plugin the build loaded, and puts the Compose compiler plugin on the classpath at that version. Kotlin 1.9 is unchanged, and builds that aren't sandbox builds get nothing new.
  - One 2.15 is now a tested Android host for sandbox builds. `hot-updater doctor` warns about a One iOS sandbox scheme, which hasn't been tested yet.
  - When `bundle install` or React Native codegen fails in `native-build ios`, the output now shows the error line, such as Ruby's `NoMethodError`, along with the command to run it again. It used to show only the backtrace's last lines and the CLI's own stack.
  - `native-build android` now refuses a Rock sandbox scheme before it prepares anything, so `fingerprint.json` stays unchanged.

- f424a4e: A preview link names the platform it's for: `createPreviewLink({ platform })` adds `&platform=ios` or `&platform=android`, `parsePreviewLink` returns it, and reads any other value as none. The preview action's links and QR codes name theirs. Both platforms' sandbox builds of an app often register the same URL scheme, so an iPhone's camera opened the Android QR code in the iOS sandbox build, which said only that the channel "needs another build". Now a sandbox build refuses the other platform's link, scanned, pasted, or opened with its own URL scheme, before checking the scheme or fingerprint, with "This QR is for Android" and "Scan the iPhone QR code for pr-12." on iOS, and "This QR is for iOS" and "Scan the Android QR code for pr-12." on Android. A link without `platform` reads as before, and a sandbox build from before this version ignores the parameter.
- 0b3e640: Name each bundle in the sandbox's Downloaded list by the ID that `HotUpdater.getBundleId()`, the PR preview comment, and the Console show: the release's ID. The list showed the ID of the stored files instead, so a row didn't match the app or the PR comment. The "Running stored" row and Info's Current row use the same ID. Bundles listed before this change keep their old ID until they're downloaded again. Only `sandbox: true` builds change.
- 18ecacd: The Android sandbox dev server loads an Expo app's assets, in a monorepo too.
  - Metro lists every asset outside the project root, such as a hoisted dependency's, with `../` in `unstable_path`. The sandbox refused those assets with "The dev server listed an asset this build won't write". It now writes them.
  - Expo URL-encodes `unstable_path` in the bundle, and React Native names each Android resource from that encoded path, while the asset list has the raw one. The sandbox wrote every Expo asset, fonts and images of the app itself included, under a name the app never asked for, so an app that waits for its fonts stayed blank. Each asset now goes under the name React Native reads.
  - An asset name or type that could leave the session folder is still refused.

- 8a045f4: The sandbox screen is native and shares one design on both platforms: SwiftUI on iOS 16 and later, and Jetpack Compose on Android, set in Geist. Expanding and collapsing rows animate smoothly, and the screen keeps its state across folds and rotations. A wide window, such as an open foldable, shows Home and Info side by side, away from the fold. Android gets edge-to-edge drawing and predictive Back. All of it ships only in sandbox builds.
- e2078e4: Sandbox: before the app's first answered update check, Enter a channel stays disabled, and the Home hint and the error both say to open the app so it can check for updates. The row turns on as soon as a check is answered, even with the screen open.
- 190c0b7: The sandbox's **Reset to built-in bundle**, on the Info tab and on a crash banner, no longer runs the built-in bundle right away. The sandbox screen stays up and shows Home, whose row reads **Open built-in bundle** and runs it when tapped, also over a running app that still runs another bundle.

  `resetChannel()`, and an update check that selects the built-in bundle, keep the files of the bundle the app runs, so its images still load until the app reloads; the next launch removes them. Until then `HotUpdater.getBaseURL()` and `getManifest()` keep describing the running bundle, so Expo DOM components keep loading its content, and an update installed before the reload no longer removes its files. `getBundleId()` reports the selected update, the built-in one after a reset, as before.

- 7d6a7c9: Show a sandbox build's first screen on React Native 0.83, and so on Expo SDK 55. iOS started the app straight away there, because the gate didn't hold the root view method that version calls.
- 10290e3: fix(react-native): on Android, opening the same sandbox link again asks for it again.

  A pull request's QR code stays the same across pushes, so after a JavaScript-only push a tester scans it again to get the new bundle. On Android that did nothing while the app's task was alive: Android remembers the intent that started a task, and when the identical link came again it only brought the task forward, so the sandbox never saw it.
  - When a link starts the app's task, the sandbox moves to a new task that the launcher's intent starts, and carries the link along. Opening the same link again then reaches the sandbox, which asks "Open latest on <channel>?", whether the app runs a channel's bundle or the built-in one, or the sandbox screen is in front.
  - Tapping the app's icon while a link-started app runs now shows the app, as it does for an app the icon started. It used to show the sandbox screen over the app.
  - Opening the app from the screen after Android ended its process now brings back the app's activity, when that activity is all the task holds under the screen. With the `standard` and `singleTop` launch modes, it used to start a second one on top. In any other task, such as one where the camera opened, the app starts as before.

  Only sandbox builds change. There is no JavaScript change and no JS↔native change.

- 3bf979e: fix(react-native): a shared sandbox build opens a channel's latest bundle even when the bundle is older than the build.

  Sandbox builds are shared across channels, so the installed build can be newer than a channel's last deploy. Opening that channel from the sandbox (a link, a QR code, or Enter a channel) used to run the build's own built-in bundle. On another channel it said "has no bundle for this build", even though the channel had a bundle for that native code.

  The sandbox's channel open now picks the channel's latest bundle that matches this build's fingerprint, or its app version under the appVersion strategy, whatever its age. A channel with no such bundle, the build's own channel included, now says "<channel> has no bundle for this build." before anything is reset or downloaded. Reset still opens the built-in bundle.

  Apps outside the sandbox, and the app's own update checks inside it, keep today's behavior: they never select a bundle older than the built-in one. If the app's own check replaces the selection while the sandbox downloads, the sandbox checks again once before it reports the failure.

- bf29fc3: In a sandbox build, a Downloaded bundle running from its row now reports its release ID, the bundle ID its row, the Console, and pull request comments show, to `HotUpdater.getBundleId()`, instead of its files' ID. The session's update checks are unaffected, and a row listed before releases were kept still reports its files' ID. The running row also shows the bundle's deploy message, and a sandbox link now asks **Open latest on `<channel>`?** with **Open latest**. Normal builds are unchanged.
- 211e584: Set a sandbox build's URL scheme on its scheme: `sandbox: { urlScheme: "acme-preview" }` in `hot-updater.config.ts` turns the sandbox on with that scheme, and `sandbox: true` keeps `hu-sandbox-<app ID>`. The config refuses a scheme that isn't lower case URI syntax of up to 64 characters, or is `http`, `https`, `file`, `data`, `javascript`, `true` or `false` (which Android's manifest compiles as booleans), and the build refuses one the app registers itself.

  The build registers the scheme in its sandbox URL type on iOS, which also records it in the Info.plist key `HOT_UPDATER_SANDBOX_URL_SCHEME`, and on the sandbox activity on Android, which also names it in `com.hotupdater.sandbox.URL_SCHEME`, and the scheme is part of the native build key. Import and registration read it from the artifact (on Android, the sandbox activity's link scheme that its meta-data names; on iOS, the one scheme of the sandbox URL type) into the registry's new `native_builds.sandbox_url_scheme`, `native-build find --json` returns it as `sandbox.urlScheme`, and the preview action's link and QR code use it, so a reused build keeps the scheme it was built with. A sandbox build accepts only its own scheme's links: another scheme's link "isn't a link for this app". A preview link's scheme is ASCII alone. The iOS build refuses an app whose own URL type is named `hot-updater-sandbox`, and, when it patches an app it patched before, anything but exactly one `hot-updater-sandbox` URL type holding the one recorded scheme. The patch, the artifact reader and the build itself read the recorded scheme by one rule: absent, it's a prerelease's build, read as before; present, it must be a lower-case ASCII scheme that the one `hot-updater-sandbox` URL type holds alone, or the build has no scheme of its own and refuses every link. Builds registered before the column read as the derived scheme.

  The column is part of the 1.2.0 migration. A SQL database a 1.2 prerelease already migrated needs it added by hand, before this version is deployed over it: until then, reads still work, but registering any native build, a normal one too, fails. Upgrade in this order: add the column, deploy the server, then upgrade the CLI. A new CLI that registers through `standaloneRepository` with an older server loses the scheme, since that server's admin route drops `sandboxUrlScheme`: the row stores null, and its links fall back to the derived scheme.
  - D1 or SQLite: `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme TEXT;`
  - Supabase: `ALTER TABLE hot_updater_v1_native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - PostgreSQL (Vercel, Neon, or your own): `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - MySQL: ``ALTER TABLE native_builds ADD COLUMN `sandbox_url_scheme` varchar(255) CHARACTER SET ascii COLLATE ascii_bin;``
  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  Key-value and document stores (DynamoDB, Firestore, Cosmos DB, MongoDB) need nothing: a row stored before the column has no such field, which reads as null. Nor does `standaloneRepository`, which stores nothing itself: its server's database takes the ALTER.

- eafdc72: Respect more of the app's own code in a sandbox build, and report sandbox hosts correctly.
  - iOS: a `backgroundColor` the app sets on its root view before **Open** now reaches the real root.
  - iOS: a sandbox link no longer shows in the `urlContexts` of a scene delegate's connection options.
  - `hot-updater doctor` no longer warns about `use_frameworks` on an Expo project that doesn't enable it, and treats Expo SDK 55, 57 and 58 as tested.

- e07cfe7: The sandbox screen's orange tile and primary buttons carry white again, on a slightly deeper orange (#EA580C, pressed #C2410C) that keeps them accessible: the play and reload glyph reads at 3.56:1, and button labels are now Geist Bold at 19 so they count as large text. Sandbox builds bundle Geist Bold for it.
- 8e77373: Every "bundle ID" the SDK shows is now the release ID, the ID the Console shows and `hotUpdater.getBundleId()` returns:
  - The native instance's `getBundleId()` (iOS `HotUpdaterInstance`, Android `HotUpdaterInstance`) returns the ID of the release the launch runs. For the built-in bundle it returns `MIN_BUNDLE_ID`. It returns the artifact ID only for a bundle installed without a release, and `nil`/`null` before the launch's bundle is read. Before, it returned the artifact ID, and `nil` for the built-in bundle.
  - A client plugin's `context.getBundleId()` returns the same value as `hotUpdater.getBundleId()`. Before, it returned the artifact ID. A plugin that needs the artifact reads the hooks' `bundleId`, `fromBundleId`, `toBundleId`, and `targetBundleId`.
  - The sandbox screen names every bundle by its release ID, as its Downloaded rows already did: the big row, Running and Next launch, the crash banner, and Info's Current and Pending. A crashed bundle whose release the device no longer knows is named by its artifact ID.

  The TurboModule's methods and parameters are unchanged.

- 844b66d: Update requests no longer fail with "Request timed out" when the app comes back from the background. The request timeout counts only the time the app runs in the foreground, so a timer that came due while iOS had suspended the app no longer aborts a response that arrived meanwhile. On iOS, the update check and `updateBundle()` also hold background time until the server answers and the download finishes, so a request sent as the user leaves the app still starts its download before the links expire. JavaScript checks for the new native methods and falls back to the timeout fix alone on native code from an earlier release.
- a402c84: Fix two Windows failures: the Android fingerprint Gradle task no longer passes node an inline script with double quotes, which `ProcessBuilder` broke (#1853), and the CLI finds `AndroidManifest.xml` with a `/` glob pattern, so `keys export-public`, `channel set`, and `doctor` see Android manifests again (#1854).
- f46aaf6: fix(android-helper): Windows Expo builds keep CMake object paths within MAX_PATH, and the sandbox names the bundle as its Downloaded list does.
  - Expo's root project plugin gives every Android module `-DCMAKE_OBJECT_PATH_MAX` from the `expo.android.cmakeObjectPathMax` Gradle property, 1024 by default, so the Windows init script's own value never applied to an Expo app. On Windows the init script now sets that property to 259, unless gradle.properties, `-P` or the environment set it; a value set there stands, and `0`, which turns Expo's limit off, leaves every module without one. Other apps still get `-DCMAKE_OBJECT_PATH_MAX=259` on each module whose own CMake arguments don't set it.
  - The limit is 259 instead of 250: at 250, a 179-character object directory left no room for CMake's hash and a 40-character file name.
  - A Gradle build's log names the command as it ran, with the Windows init script.
  - The sandbox's "Couldn't open" dialog names the selected bundle by the ID its Downloaded list shows, the release ID `HotUpdater.getBundleId()` returns, on iOS and Android.

- Updated dependencies [819ef19]
- Updated dependencies [657a6a0]
- Updated dependencies [ba720fd]
- Updated dependencies [13cb1ee]
- Updated dependencies [ad99046]
- Updated dependencies [7709b2b]
- Updated dependencies [ef2db86]
- Updated dependencies [f7884ec]
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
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
  - @hot-updater/plugin-insights@1.2.0
  - @hot-updater/plugin-remote-config@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
  - @hot-updater/protocol@1.2.0-rc.65
  - @hot-updater/plugin-insights@1.2.0-rc.65
  - @hot-updater/plugin-remote-config@1.2.0-rc.65

## 1.2.0-rc.64

### Minor Changes

- b70e4ef: Ship a runtime-independent native OTA client and a Nitro UI JavaScript SDK. Import `HotUpdater` from `@hot-updater/nitro-ui` in the app and `nitroUI()` from `@hot-updater/nitro-ui/adapter` in the deployment config. React Native CLI projects can configure `reactNativeCli()` from `@hot-updater/react-native/adapter`.

  Nitro UI projects can build, import, and track native preview and release artifacts using app version or native fingerprint targeting.

  New OTA deployments record the build adapter name in bundle metadata. The Console shows which adapter produced a bundle, including after promotion to another channel.

  Nitro UI apps can configure Insights, Remote Config and custom client plugins with `HotUpdater.init({ plugins })`. The SDK reports native checks, downloads, verification failures and launch transitions, and persists each plugin’s storage across app launches.

### Patch Changes

- e2e026b: A native build never launches a stored OTA bundle older than the bundle it embeds (#2053). With the `appVersion` strategy, a build installed over another of the same app version, such as a TestFlight or Play update that only raises the build number, kept running the previous build's downloaded bundle even when the new build's own JavaScript was newer, and disabling that bundle's release could not roll the device back. On its first start, a build now discards stored bundles older than its embedded one and starts from the embedded bundle; a stored bundle newer than the embedded one is kept. The fix is native, so it reaches devices with the next native build.
- 83fc8c1: Give each iOS update install its own temporary directory so consecutive installs cannot delete each other's downloads.
- Updated dependencies [b70e4ef]
  - @hot-updater/protocol@1.2.0-rc.64
  - @hot-updater/plugin-insights@1.2.0-rc.64
  - @hot-updater/plugin-remote-config@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.63
  - @hot-updater/plugin-insights@1.2.0-rc.63
  - @hot-updater/plugin-remote-config@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.62
  - @hot-updater/plugin-insights@1.2.0-rc.62
  - @hot-updater/plugin-remote-config@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.61
  - @hot-updater/plugin-insights@1.2.0-rc.61
  - @hot-updater/plugin-remote-config@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- 844b66d: Update requests no longer fail with "Request timed out" when the app comes back from the background. The request timeout counts only the time the app runs in the foreground, so a timer that came due while iOS had suspended the app no longer aborts a response that arrived meanwhile. On iOS, the update check and `updateBundle()` also hold background time until the server answers and the download finishes, so a request sent as the user leaves the app still starts its download before the links expire. JavaScript checks for the new native methods and falls back to the timeout fix alone on native code from an earlier release.
- @hot-updater/protocol@1.2.0-rc.60
  - @hot-updater/plugin-insights@1.2.0-rc.60
  - @hot-updater/plugin-remote-config@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- Updated dependencies [ef2db86]
  - @hot-updater/plugin-insights@1.2.0-rc.59
  - @hot-updater/plugin-remote-config@1.2.0-rc.59
  - @hot-updater/protocol@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- 7709b2b: Name artifact IDs `bundleId` and release IDs `releaseId` in code. `ReleaseSelectionInput` and `ReleaseSelectionContextInput` in `@hot-updater/protocol` take the built-in bundle's ID as `minBundleId` instead of `minimumReleaseId`, as the React Native SDK and its iOS and Android code now name it, and the rollout functions name their first parameter `releaseId`, the ID they hash. A selection context hash is unchanged: its canonical JSON keeps the key `minimumReleaseId`, so receipts written by any patch still match. In `@hot-updater/plugin-insights`, the reads take and return a bundle's release ID as `releaseId` (`InsightsBundleSelection`, `getReportingOverview`'s input, and `ReportingOverview`'s `bundle`), while the HTTP API and `hot-updater insights overview --json` still call it `bundleId`; `toWireOverview` maps an overview to that shape. The docs call the release ID the bundle ID everywhere, and an artifact's ID the artifact ID.
- 8e77373: Every "bundle ID" the SDK shows is now the release ID, the ID the Console shows and `hotUpdater.getBundleId()` returns:
  - The native instance's `getBundleId()` (iOS `HotUpdaterInstance`, Android `HotUpdaterInstance`) returns the ID of the release the launch runs. For the built-in bundle it returns `MIN_BUNDLE_ID`. It returns the artifact ID only for a bundle installed without a release, and `nil`/`null` before the launch's bundle is read. Before, it returned the artifact ID, and `nil` for the built-in bundle.
  - A client plugin's `context.getBundleId()` returns the same value as `hotUpdater.getBundleId()`. Before, it returned the artifact ID. A plugin that needs the artifact reads the hooks' `bundleId`, `fromBundleId`, `toBundleId`, and `targetBundleId`.
  - The sandbox screen names every bundle by its release ID, as its Downloaded rows already did: the big row, Running and Next launch, the crash banner, and Info's Current and Pending. A crashed bundle whose release the device no longer knows is named by its artifact ID.

  The TurboModule's methods and parameters are unchanged.

- Updated dependencies [7709b2b]
- Updated dependencies [e7ae1dc]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0-rc.58
  - @hot-updater/plugin-insights@1.2.0-rc.58
  - @hot-updater/plugin-remote-config@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.57
  - @hot-updater/plugin-insights@1.2.0-rc.57
  - @hot-updater/plugin-remote-config@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- Add a `fetch` option to `HotUpdater.init` so an instance's JavaScript requests (release catalogs, artifact lookups, and client plugins such as `insights()`) can use a fetch other than the global one, such as `react-native-nitro-fetch`. It defaults to the global `fetch`; native downloads and the native recovery check don't use it. On Android, update requests use it instead of the XMLHttpRequest the SDK otherwise sends them with.
- @hot-updater/protocol@1.2.0-rc.56
  - @hot-updater/plugin-insights@1.2.0-rc.56
  - @hot-updater/plugin-remote-config@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.55
  - @hot-updater/plugin-insights@1.2.0-rc.55
  - @hot-updater/plugin-remote-config@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.54
  - @hot-updater/plugin-insights@1.2.0-rc.54
  - @hot-updater/plugin-remote-config@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- 188ec1a: fix: download an update right after the server signs its links, even when the user leaves the app

  Storage download links are signed for an hour. Some updates failed with HTTP 403 `ExpiredRequest` because their requests went out long after signing:
  - iOS: a download that started while the app was in the background went to the system's background URLSession. iOS always runs such a transfer at its own discretion, ignoring `isDiscretionary = false`; Apple documents that a discretionary transfer waits for conditions such as Wi-Fi and power, so it could go out hours later with the link fixed when it started. It now starts at once in the app's own session.
  - iOS: an update now holds background time until it finishes, so the rest of its downloads go out right away when the user leaves the app mid-update. If iOS ends that time first, the update fails then as a cancelled network transfer, and the next check gets new links, instead of sending a request with an old link once the app runs again.
  - iOS: a download that starts while the app is inactive, as when the user is leaving it, still uses the background session and keeps going after the app is suspended. The system's retries of such a transfer now stop after 30 minutes instead of seven days.
  - Android: React Native's `fetch` resolves in a JavaScript timer, and Android runs none while the app is in the background, so an update response that arrived after the user left reached the app, and its links native, only once the user came back. The SDK's update requests on Android now use XMLHttpRequest, which answers from the network event. This part is JavaScript, so it also reaches apps on earlier native code through an OTA update.

  No API change.

- @hot-updater/protocol@1.2.0-rc.53
  - @hot-updater/plugin-insights@1.2.0-rc.53
  - @hot-updater/plugin-remote-config@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.52
  - @hot-updater/plugin-remote-config@1.2.0-rc.52
  - @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- eaaffed: fix(react-native): on Android, a download that another update check made stale keeps its files for the next install of the same bundle.
  - When a newer check replaces the selection while a bundle downloads, as the sandbox's **Open latest** does while the app's own launch check downloads the same bundle, Android now refuses the install before it moves the files into place. The verified files stay staged, and the next install of that bundle reuses them instead of downloading everything again. Before, Android moved them into place, then deleted them, so the second install downloaded every file again and failed if a file request failed. iOS already worked this way.

- c01ee70: feat(react-native): the app can show the label of the release it runs.
  - `hotUpdater.getReleaseLabel()` returns the label of the release the app runs, such as `12` for `v12`, or `null` for the built-in bundle and a release without one. Native keeps it with the installed bundle, so it reads the same after a restart and offline. The native `HotUpdaterInstance` has `getReleaseLabel()` too, and its update has `label`.
  - `checkForUpdate()`'s result has `label`, the label of the release it offers.
  - Older servers send no labels, and the getters return `null`. An app on native code from an earlier SDK also gets `null`; nothing else changes for it.

- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
  - @hot-updater/protocol@1.2.0-rc.51
  - @hot-updater/plugin-insights@1.2.0-rc.51
  - @hot-updater/plugin-remote-config@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

- 1645772: fix(android): the first OTA after a store install downloads XML drawables instead of reusing them from the APK. AAPT2 compiles XML under `res/` to binary XML, so the packaged file was copied into the bundle in place of its source, and anything reading that file (such as an XML vector icon loaded by its `file://` URI) got binary XML (#1984). Takes effect with the next native build.
- 951e3f0: fix(ios, android): the launch status no longer rarely reports `UNCHANGED` for a launch that applied an update. When JavaScript read the status at the moment first content verified the new bundle, it could see the bundle verified but no launch report yet, and answer a final `UNCHANGED` instead of `UPDATE_APPLIED` (Insights then recorded the launch as unchanged). The read now waits for the verification to finish writing. Takes effect with the next native build.
- a411f96: **Less SDK work at launch and during installs.** The SDK does less work before your JavaScript runs and during each update check, and Android applies a bsdiff patch about three times as fast. Nothing changes in how you use it.
  - iOS, with an update applied: the launch checks the update's files with one `lstat` each, instead of building a full attribute dictionary and two standardized URLs per file.
  - The native module's constants are read once per runtime instead of 12–13 times per launch, each time reading the bundle metadata.
  - A check that sees the catalog it already stored no longer rewrites the metadata. A key-value store write that changes nothing no longer rewrites and syncs `storage.json`.
  - Android applies a bsdiff patch with buffered input and output; before, the bzip2 decoder read the patch file one byte per system call.
  - Copying files from the built-in bundle looks up the package and the asset index once, not once per file.

- c4311db: **React Native.** A release whose download fails verification is no longer downloaded again on every launch. When a file or the manifest fails its hash or signature, or can't be decoded, update checks skip that bundle for 24 hours, so a bad release costs each device at most one download a day instead of one per launch. After a day the bundle may be selected again, because a proxy, a block page, or a body cut short can make good bytes fail. `getCrashHistory()` lists these bundles next to crashed ones while they're skipped (up to 10, never as crashes), `clearCrashHistory()` clears them, and installing another native build forgets them. Network, HTTP and local storage errors keep retrying as before. Released JavaScript benefits without an update, because it already skips what `getCrashHistory()` returns. Crash history is now written atomically, so an app killed mid-write keeps the previous history.
- Updated dependencies [f7884ec]
  - @hot-updater/plugin-insights@1.2.0-rc.50
  - @hot-updater/plugin-remote-config@1.2.0-rc.50
  - @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- c0e1572: fix(react-native): an Android sandbox build works on stock React Native 0.88 and One templates, without changing `ext.kotlinVersion`.
  - A sandbox build used to require the root `ext.kotlinVersion` to equal the Kotlin Gradle plugin the build loads. React Native 0.88's template sets `kotlinVersion = "2.2.0"`, while its Gradle plugin loads 2.2.10, so every default 0.88 app had to edit `android/build.gradle` first. A One app couldn't build at all, because `one prebuild` rewrites that file. The SDK now reads the version from the Kotlin Gradle plugin the build loaded, and puts the Compose compiler plugin on the classpath at that version. Kotlin 1.9 is unchanged, and builds that aren't sandbox builds get nothing new.
  - One 2.15 is now a tested Android host for sandbox builds. `hot-updater doctor` warns about a One iOS sandbox scheme, which hasn't been tested yet.
  - When `bundle install` or React Native codegen fails in `native-build ios`, the output now shows the error line, such as Ruby's `NoMethodError`, along with the command to run it again. It used to show only the backtrace's last lines and the CLI's own stack.
  - `native-build android` now refuses a Rock sandbox scheme before it prepares anything, so `fingerprint.json` stays unchanged.

- @hot-updater/protocol@1.2.0-rc.49
  - @hot-updater/plugin-insights@1.2.0-rc.49
  - @hot-updater/plugin-remote-config@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- f46aaf6: fix(android-helper): Windows Expo builds keep CMake object paths within MAX_PATH, and the sandbox names the bundle as its Downloaded list does.
  - Expo's root project plugin gives every Android module `-DCMAKE_OBJECT_PATH_MAX` from the `expo.android.cmakeObjectPathMax` Gradle property, 1024 by default, so the Windows init script's own value never applied to an Expo app. On Windows the init script now sets that property to 259, unless gradle.properties, `-P` or the environment set it; a value set there stands, and `0`, which turns Expo's limit off, leaves every module without one. Other apps still get `-DCMAKE_OBJECT_PATH_MAX=259` on each module whose own CMake arguments don't set it.
  - The limit is 259 instead of 250: at 250, a 179-character object directory left no room for CMake's hash and a 40-character file name.
  - A Gradle build's log names the command as it ran, with the Windows init script.
  - The sandbox's "Couldn't open" dialog names the selected bundle by the ID its Downloaded list shows, the release ID `HotUpdater.getBundleId()` returns, on iOS and Android.

- @hot-updater/protocol@1.2.0-rc.48
  - @hot-updater/plugin-insights@1.2.0-rc.48
  - @hot-updater/plugin-remote-config@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- 3bf979e: fix(react-native): a shared sandbox build opens a channel's latest bundle even when the bundle is older than the build.

  Sandbox builds are shared across channels, so the installed build can be newer than a channel's last deploy. Opening that channel from the sandbox (a link, a QR code, or Enter a channel) used to run the build's own built-in bundle. On another channel it said "has no bundle for this build", even though the channel had a bundle for that native code.

  The sandbox's channel open now picks the channel's latest bundle that matches this build's fingerprint, or its app version under the appVersion strategy, whatever its age. A channel with no such bundle, the build's own channel included, now says "<channel> has no bundle for this build." before anything is reset or downloaded. Reset still opens the built-in bundle.

  Apps outside the sandbox, and the app's own update checks inside it, keep today's behavior: they never select a bundle older than the built-in one. If the app's own check replaces the selection while the sandbox downloads, the sandbox checks again once before it reports the failure.

- @hot-updater/protocol@1.2.0-rc.47
  - @hot-updater/plugin-insights@1.2.0-rc.47
  - @hot-updater/plugin-remote-config@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- 10290e3: fix(react-native): on Android, opening the same sandbox link again asks for it again.

  A pull request's QR code stays the same across pushes, so after a JavaScript-only push a tester scans it again to get the new bundle. On Android that did nothing while the app's task was alive: Android remembers the intent that started a task, and when the identical link came again it only brought the task forward, so the sandbox never saw it.
  - When a link starts the app's task, the sandbox moves to a new task that the launcher's intent starts, and carries the link along. Opening the same link again then reaches the sandbox, which asks "Open latest on <channel>?", whether the app runs a channel's bundle or the built-in one, or the sandbox screen is in front.
  - Tapping the app's icon while a link-started app runs now shows the app, as it does for an app the icon started. It used to show the sandbox screen over the app.
  - Opening the app from the screen after Android ended its process now brings back the app's activity, when that activity is all the task holds under the screen. With the `standard` and `singleTop` launch modes, it used to start a second one on top. In any other task, such as one where the camera opened, the app starts as before.

  Only sandbox builds change. There is no JavaScript change and no JS↔native change.

- @hot-updater/protocol@1.2.0-rc.46
  - @hot-updater/plugin-insights@1.2.0-rc.46
  - @hot-updater/plugin-remote-config@1.2.0-rc.46

## 1.2.0-rc.45

### Patch Changes

- 1fe0f8f: fix(react-native): a sandbox link whose first check didn't answer now recovers the way the screen says.

  When a fresh sandbox build gets a link, it starts the app under the screen so the app's own update check can find the server. If that one check fails, for example because the first request took longer than its timeout on a slow device, the screen says after a minute to open the app. Until now, opening it showed the app that had already checked, so nothing checked again until the process was stopped by hand.
  - **Open** after that minute, with still no answer, now starts the app anew (a reload on iOS, a restart on Android), whether or not it was already shown. Its launch check runs again, and the link asks over the app once the server answers. While the first check still has time, or once a server answered, Open only shows the app, as before.
  - **Reload** over the app now works while a link waits for a server. It used to do nothing.
  - Android asks the waiting link in the restarted process. The restart carries a one-time token for that link, and only the app's activity it starts takes it. A notification, another activity or another link takes nothing, and a restart that never arrived leaves the link for the next screen, as before.
  - The screen says "Checking <channel>…" from its first frame for a link it will start the app for. It no longer shows the open-the-app message for a moment first.

  Only sandbox builds change. No JavaScript or JS↔native change.

- @hot-updater/plugin-insights@1.2.0-rc.45
  - @hot-updater/plugin-remote-config@1.2.0-rc.45
  - @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- 7df93d4: A fresh sandbox build opens a preview link without a manual step. When a link waits for your update server, the sandbox starts your app under its screen, once, so the app's own update check can answer. The screen says "Checking pr-134…" and then asks to open the latest bundle. If no answer comes within a minute, such as from an app that checks only after sign-in, the screen asks you to open the app, as before.
- c7f6344: The sandbox Home leads with what the build is for. Under the current bundle come **Channels**, with **Scan a channel QR code** and **Enter a channel**, then **Downloaded**. The dev server is one compact card at the end. Closed, it's a **Dev server** row that shows a saved host that answered; open, it lists the hosts used before, takes a new address with **Open**, and links to **Help**. While a dev server runs, the card is a single row with its address, which reloads, and **Exit**. iOS and Android match.

  Text reads at WCAG AA at rest and pressed. Orange text, the focus ring, the progress bar and the selected tab use a darker orange in light mode, and destructive actions use a darker red. Text and icon actions press to an opaque light fill. Labels on orange buttons are near-black. Placeholders and the unselected tab use the secondary text color. While a dev server runs, its card keeps **Help** beside **Exit**, and the running row says it reloads. With Reduce Motion on iOS, or animations off on Android, cards open and close without the spring, also when the setting changes while the screen is up. Dialogs that only show a message close with **Done** instead of **OK**. While Home is busy, the dev server form's saved hosts, field and **Open** don't respond on Android, as on iOS.

- e07cfe7: The sandbox screen's orange tile and primary buttons carry white again, on a slightly deeper orange (#EA580C, pressed #C2410C) that keeps them accessible: the play and reload glyph reads at 3.56:1, and button labels are now Geist Bold at 19 so they count as large text. Sandbox builds bundle Geist Bold for it.
- @hot-updater/plugin-insights@1.2.0-rc.44
  - @hot-updater/plugin-remote-config@1.2.0-rc.44
  - @hot-updater/protocol@1.2.0-rc.44

## 1.2.0-rc.43

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.43
  - @hot-updater/plugin-remote-config@1.2.0-rc.43
  - @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.42
  - @hot-updater/plugin-insights@1.2.0-rc.42
  - @hot-updater/plugin-remote-config@1.2.0-rc.42

## 1.2.0-rc.41

### Patch Changes

- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41
  - @hot-updater/plugin-insights@1.2.0-rc.41
  - @hot-updater/plugin-remote-config@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.40
  - @hot-updater/plugin-insights@1.2.0-rc.40
  - @hot-updater/plugin-remote-config@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.39
  - @hot-updater/plugin-insights@1.2.0-rc.39
  - @hot-updater/plugin-remote-config@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.38
  - @hot-updater/plugin-insights@1.2.0-rc.38
  - @hot-updater/plugin-remote-config@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.37
  - @hot-updater/plugin-insights@1.2.0-rc.37
  - @hot-updater/plugin-remote-config@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.36
  - @hot-updater/plugin-insights@1.2.0-rc.36
  - @hot-updater/plugin-remote-config@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.35
  - @hot-updater/plugin-remote-config@1.2.0-rc.35
  - @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.34
  - @hot-updater/plugin-insights@1.2.0-rc.34
  - @hot-updater/plugin-remote-config@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.33
  - @hot-updater/plugin-insights@1.2.0-rc.33
  - @hot-updater/plugin-remote-config@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.32
  - @hot-updater/plugin-insights@1.2.0-rc.32
  - @hot-updater/plugin-remote-config@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- Updated dependencies [d4341b4]
  - @hot-updater/protocol@1.2.0-rc.31
  - @hot-updater/plugin-insights@1.2.0-rc.31
  - @hot-updater/plugin-remote-config@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.30
  - @hot-updater/plugin-insights@1.2.0-rc.30
  - @hot-updater/plugin-remote-config@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- e2078e4: Sandbox: before the app's first answered update check, Enter a channel stays disabled, and the Home hint and the error both say to open the app so it can check for updates. The row turns on as soon as a check is answered, even with the screen open.
- @hot-updater/protocol@1.2.0-rc.29
  - @hot-updater/plugin-insights@1.2.0-rc.29
  - @hot-updater/plugin-remote-config@1.2.0-rc.29

## 1.2.0-rc.28

### Patch Changes

- Updated dependencies [b03f1be]
  - @hot-updater/protocol@1.2.0-rc.28
  - @hot-updater/plugin-insights@1.2.0-rc.28
  - @hot-updater/plugin-remote-config@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- 8eaa63c: Resolve React Native's directory with `providers.exec` on Android, so apps can build with Gradle's configuration cache.
- @hot-updater/protocol@1.2.0-rc.27
  - @hot-updater/plugin-insights@1.2.0-rc.27
  - @hot-updater/plugin-remote-config@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- 7333c27: The Android fingerprint Gradle task locates the hot-updater CLI by running `resolve-hot-updater-cli.js`, a file the package ships, instead of an inline `node -e` script, so no code passes through the command line, whose quoting differs on Windows.
- f424a4e: A preview link names the platform it's for: `createPreviewLink({ platform })` adds `&platform=ios` or `&platform=android`, `parsePreviewLink` returns it, and reads any other value as none. The preview action's links and QR codes name theirs. Both platforms' sandbox builds of an app often register the same URL scheme, so an iPhone's camera opened the Android QR code in the iOS sandbox build, which said only that the channel "needs another build". Now a sandbox build refuses the other platform's link, scanned, pasted, or opened with its own URL scheme, before checking the scheme or fingerprint, with "This QR is for Android" and "Scan the iPhone QR code for pr-12." on iOS, and "This QR is for iOS" and "Scan the Android QR code for pr-12." on Android. A link without `platform` reads as before, and a sandbox build from before this version ignores the parameter.
- 190c0b7: The sandbox's **Reset to built-in bundle**, on the Info tab and on a crash banner, no longer runs the built-in bundle right away. The sandbox screen stays up and shows Home, whose row reads **Open built-in bundle** and runs it when tapped, also over a running app that still runs another bundle.

  `resetChannel()`, and an update check that selects the built-in bundle, keep the files of the bundle the app runs, so its images still load until the app reloads; the next launch removes them. Until then `HotUpdater.getBaseURL()` and `getManifest()` keep describing the running bundle, so Expo DOM components keep loading its content, and an update installed before the reload no longer removes its files. `getBundleId()` reports the selected update, the built-in one after a reset, as before.

- a402c84: Fix two Windows failures: the Android fingerprint Gradle task no longer passes node an inline script with double quotes, which `ProcessBuilder` broke (#1853), and the CLI finds `AndroidManifest.xml` with a `/` glob pattern, so `keys export-public`, `channel set`, and `doctor` see Android manifests again (#1854).
- Updated dependencies [f424a4e]
  - @hot-updater/protocol@1.2.0-rc.26
  - @hot-updater/plugin-insights@1.2.0-rc.26
  - @hot-updater/plugin-remote-config@1.2.0-rc.26

## 1.2.0-rc.25

### Patch Changes

- 10281e9: Keep what Android crash recovery reads by reflection from R8: `BridgelessReactContext`'s host, and `ReactRootViewTagGenerator` with its root view tag counter. In a minified release build of an app with named instances, R8 renamed them, so a named instance's fatal JavaScript error on the New Architecture skipped crash recovery, and a crash couldn't be attributed to the instance on screen. Apps need no ProGuard rules of their own: the library's consumer rules cover everything it reads by reflection.
- f1cfcd6: Word the sandbox screen for any channel: the section is "Channels", the field's placeholder is "Channel" instead of a `pr-123` example, and its button reads "Open latest", as does a downloaded bundle's press-and-hold action, since a channel opens its latest bundle. The notes, the scanner hint and the refusals no longer call a channel a preview. Normal builds are unchanged.
- 36ffe93: The sandbox screen lists the last 10 bundles a QR code, a link, or a channel downloaded. Tapping one runs that exact bundle again, offline, until the app restarts. On iOS, only a sandbox whose bundle ID ends in `.sandbox` keeps copies; with the store app's ID, a row checks its channel.
- c83defd: Sandbox screen fixes. Opening **Enter a channel** or **Enter URL manually** now scrolls the field and its button above the on-screen keyboard, on iOS and Android, also in a window shorter than the form, such as a phone on its side. With camera access off, the iOS QR scanner no longer shows the viewfinder and the aiming hint: it shows one line and an **Open Settings** button, or, when the camera is restricted on the device, only a line saying so. It reads the camera access again when the app comes back to the foreground. A link opened before any bundle runs no longer says it replaces the running bundle. The Geist license reads as paragraphs, without the file's hard line breaks, on both platforms.
- 0b3e640: Name each bundle in the sandbox's Downloaded list by the ID that `HotUpdater.getBundleId()`, the PR preview comment, and the Console show: the release's ID. The list showed the ID of the stored files instead, so a row didn't match the app or the PR comment. The "Running stored" row and Info's Current row use the same ID. Bundles listed before this change keep their old ID until they're downloaded again. Only `sandbox: true` builds change.
- 8a045f4: The sandbox screen is native and shares one design on both platforms: SwiftUI on iOS 16 and later, and Jetpack Compose on Android, set in Geist. Expanding and collapsing rows animate smoothly, and the screen keeps its state across folds and rotations. A wide window, such as an open foldable, shows Home and Info side by side, away from the fold. Android gets edge-to-edge drawing and predictive Back. All of it ships only in sandbox builds.
- bf29fc3: In a sandbox build, a Downloaded bundle running from its row now reports its release ID, the bundle ID its row, the Console, and pull request comments show, to `HotUpdater.getBundleId()`, instead of its files' ID. The session's update checks are unaffected, and a row listed before releases were kept still reports its files' ID. The running row also shows the bundle's deploy message, and a sandbox link now asks **Open latest on `<channel>`?** with **Open latest**. Normal builds are unchanged.
- 211e584: Set a sandbox build's URL scheme on its scheme: `sandbox: { urlScheme: "acme-preview" }` in `hot-updater.config.ts` turns the sandbox on with that scheme, and `sandbox: true` keeps `hu-sandbox-<app ID>`. The config refuses a scheme that isn't lower case URI syntax of up to 64 characters, or is `http`, `https`, `file`, `data`, `javascript`, `true` or `false` (which Android's manifest compiles as booleans), and the build refuses one the app registers itself.

  The build registers the scheme in its sandbox URL type on iOS, which also records it in the Info.plist key `HOT_UPDATER_SANDBOX_URL_SCHEME`, and on the sandbox activity on Android, which also names it in `com.hotupdater.sandbox.URL_SCHEME`, and the scheme is part of the native build key. Import and registration read it from the artifact (on Android, the sandbox activity's link scheme that its meta-data names; on iOS, the one scheme of the sandbox URL type) into the registry's new `native_builds.sandbox_url_scheme`, `native-build find --json` returns it as `sandbox.urlScheme`, and the preview action's link and QR code use it, so a reused build keeps the scheme it was built with. A sandbox build accepts only its own scheme's links: another scheme's link "isn't a link for this app". A preview link's scheme is ASCII alone. The iOS build refuses an app whose own URL type is named `hot-updater-sandbox`, and, when it patches an app it patched before, anything but exactly one `hot-updater-sandbox` URL type holding the one recorded scheme. The patch, the artifact reader and the build itself read the recorded scheme by one rule: absent, it's a prerelease's build, read as before; present, it must be a lower-case ASCII scheme that the one `hot-updater-sandbox` URL type holds alone, or the build has no scheme of its own and refuses every link. Builds registered before the column read as the derived scheme.

  The column is part of the 1.2.0 migration. A SQL database a 1.2 prerelease already migrated needs it added by hand, before this version is deployed over it: until then, reads still work, but registering any native build, a normal one too, fails. Upgrade in this order: add the column, deploy the server, then upgrade the CLI. A new CLI that registers through `standaloneRepository` with an older server loses the scheme, since that server's admin route drops `sandboxUrlScheme`: the row stores null, and its links fall back to the derived scheme.
  - D1 or SQLite: `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme TEXT;`
  - Supabase: `ALTER TABLE hot_updater_v1_native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - PostgreSQL (Vercel, Neon, or your own): `ALTER TABLE native_builds ADD COLUMN sandbox_url_scheme varchar(255) COLLATE "C";`
  - MySQL: ``ALTER TABLE native_builds ADD COLUMN `sandbox_url_scheme` varchar(255) CHARACTER SET ascii COLLATE ascii_bin;``
  - Prisma or Drizzle: run `npx hot-updater db generate <server file>`, then the migration the ORM writes from it.

  Key-value and document stores (DynamoDB, Firestore, Cosmos DB, MongoDB) need nothing: a row stored before the column has no such field, which reads as null. Nor does `standaloneRepository`, which stores nothing itself: its server's database takes the ALTER.

- Updated dependencies [211e584]
  - @hot-updater/protocol@1.2.0-rc.25
  - @hot-updater/plugin-insights@1.2.0-rc.25
  - @hot-updater/plugin-remote-config@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.24
  - @hot-updater/plugin-insights@1.2.0-rc.24
  - @hot-updater/plugin-remote-config@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.23
  - @hot-updater/plugin-insights@1.2.0-rc.23
  - @hot-updater/plugin-remote-config@1.2.0-rc.23

## 1.2.0-rc.22

### Patch Changes

- 18ecacd: The Android sandbox dev server loads an Expo app's assets, in a monorepo too.
  - Metro lists every asset outside the project root, such as a hoisted dependency's, with `../` in `unstable_path`. The sandbox refused those assets with "The dev server listed an asset this build won't write". It now writes them.
  - Expo URL-encodes `unstable_path` in the bundle, and React Native names each Android resource from that encoded path, while the asset list has the raw one. The sandbox wrote every Expo asset, fonts and images of the app itself included, under a name the app never asked for, so an app that waits for its fonts stayed blank. Each asset now goes under the name React Native reads.
  - An asset name or type that could leave the session folder is still refused.

- Updated dependencies [a823198]
  - @hot-updater/protocol@1.2.0-rc.22
  - @hot-updater/plugin-insights@1.2.0-rc.22
  - @hot-updater/plugin-remote-config@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.21
  - @hot-updater/plugin-insights@1.2.0-rc.21
  - @hot-updater/plugin-remote-config@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.20
  - @hot-updater/plugin-remote-config@1.2.0-rc.20
  - @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.19
  - @hot-updater/plugin-insights@1.2.0-rc.19
  - @hot-updater/plugin-remote-config@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.18
  - @hot-updater/plugin-remote-config@1.2.0-rc.18
  - @hot-updater/protocol@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.17
  - @hot-updater/plugin-insights@1.2.0-rc.17
  - @hot-updater/plugin-remote-config@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.16
  - @hot-updater/plugin-insights@1.2.0-rc.16
  - @hot-updater/plugin-remote-config@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.15
  - @hot-updater/plugin-insights@1.2.0-rc.15
  - @hot-updater/plugin-remote-config@1.2.0-rc.15

## 1.2.0-rc.14

### Minor Changes

- 11ee65d: A sandbox build can run JavaScript from a dev server. Enter its address on the first screen; `reload()` stays on it, a crash ends it, and only **Exit dev server** returns to your app's bundle. Dev JavaScript's update checks, `updateBundle`, `resetChannel` and launch reports leave the selected bundle's state as it was, and its crash is never held against a bundle. See the Sandbox builds guide.
  - Android: a sandbox build compiles a generated `HotUpdaterImpl` from the source it packages, in place of the original, and refuses a source it doesn't recognize. A normal build's compile inputs don't change. It refuses an app that takes the SDK as a prebuilt AAR, and the Rock adapter on Android.
  - iOS: the sandbox template overrides `HotUpdaterImpl`'s bridge-facing methods, with no change to a normal build's sources. A sandbox archive allows local networking.
  - `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles.

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.14
  - @hot-updater/plugin-insights@1.2.0-rc.14
  - @hot-updater/plugin-remote-config@1.2.0-rc.14

## 1.2.0-rc.13

### Minor Changes

- 20006f2: Add sandbox builds: `sandbox: true` on a `nativeBuild` scheme builds the app with a native layer for testing, which no other build compiles. `@hot-updater/react-native` gets no new API and no new bridge method. See the Sandbox builds guide.
  - iOS: the layer's sources stay excluded unless the CLI's build xcconfig brings them back, and the CLI patches the archive's Info.plist before the export: a dedicated URL scheme and the default channel `sandbox-<scheme>`. The bundle ID stays what Xcode builds: the store app's by default, or a separate configuration's, which `bundleIdentifier` must name. The `.ipa` is for TestFlight internal testing only: the CLI checks it before the upload and reads `buildAudienceType` after it. A closed version train raises the sandbox build's version under the fingerprint strategy, and stops with a next step under `appVersion`.
  - A normal build excludes the layer again over a scheme's own `xcconfig`, which would otherwise replace the podspec's exclusion.
  - Android: `-PhotUpdaterSandbox=<scheme>` attaches `src/sandbox`, and a CLI-written init script adds `.sandbox` to the application ID and a manifest overlay for the channel. No project file changes. AGP 9's default DSL and a project's own build type manifest are refused.
  - Registry: the channel `sandbox-<scheme>` is reserved, with no new column. Before a build is tracked or uploaded, and in `native-build import`, the CLI reads the artifact: a sandbox build must hold the layer and embed a normal build's fingerprint, and a normal build must hold none of it.
  - `hot-updater doctor` reports what a sandbox scheme can't build with, a `google-services.json` with no client for the real application ID, and what no sandbox build has been tested with.
  - Fix a repeat `assembleRelease` failing with `it is internal in file` on Kotlin 2: every build's `MIN_BUNDLE_ID` changes a generated Java class, so the SDK's module no longer compiles Kotlin incrementally.

- 3d95e55: Sandbox builds now show a native screen before the app's JavaScript starts, and open preview links natively. `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles. See the Sandbox builds guide.
  - iOS: a gate at the deepest `RCTRootViewFactory` method holds React Native behind a stable container until the screen's Open. Notifications, background entry points, shortcuts and the app's own links start the app at once; a host it can't gate starts as usual, with a log.
  - Android: the build reads the variant's merged manifest and moves the launcher entry to the sandbox's activity, which forwards anything addressed to the app with its intent. It refuses more than one launcher and task settings its activity can't share a task with.
  - A link is checked against the build's fingerprint, confirmed by name, checked on the server, and only then deletes downloaded bundles. A failure afterwards shows what's selected now and offers a retry. A link waits across restarts for the app's first answered update check.
  - `createPreviewLink` and `parsePreviewLink` join `@hot-updater/protocol/native-artifact`, and an artifact check refuses a sandbox build whose launcher or URL scheme isn't the sandbox's.

- ea52563: A sandbox build's first screen is now a real screen: Home and Info tabs, dark mode, and the same screen over the running app with a shake. It sends the update server nothing when it opens, and `@hot-updater/react-native` gets no new API, no new bridge method, and no change to any source a normal build compiles.
  - Home: the bundle the next launch runs, by bundle rather than by channel; a Dev server section; the previews this device opened; Scan QR; Enter a channel. iOS scans in the app. Android opens the system camera, and a pasted link gets the same checks.
  - Over the app: Running, Reload, and what the next launch runs when it differs.
  - A crash banner from what the launch left: a rollback only when one happened, and a verified bundle that crashed stays selected, with a reset.
  - A sandbox app's `Info.plist` gets the camera and local network usage texts and `NSAllowsLocalNetworking`, keeping any value the app set.

### Patch Changes

- 7cc4b67: Keep an OTA from getting stuck after an app goes back to an earlier build.

  When a build of another fingerprint, channel, or version is installed, the SDK deletes the downloaded bundles. It left `metadata.json` naming them. If that build wrote no metadata of its own, because it had no network or its channel was empty, reinstalling the original build brought the old selection back: the app ran its built-in JavaScript, `getBundleId()` reported the deleted OTA, and `checkForUpdate` stopped offering it until a newer release was published.
  - The cleanup now replaces the metadata before it deletes the bundles, so a crash between the two leaves only files nothing names. A pending OTA caught by the cleanup is no longer recorded as crashed.
  - A launch now forgets a verified bundle whose files are gone, so a device already left in this state reports what it runs and installs the OTA again.

- 134d970: Keep the iOS sandbox layer out of a build that overrides the pod's excluded files.
  - An app's own `EXCLUDED_SOURCE_FILE_NAMES` replaced the only thing keeping the layer out, so a plain `xcodebuild` could show the sandbox screen. Its sources now compile to nothing without a condition only Hot Updater's build of a sandbox scheme sets, and it starts only with the `Info.plist` key that build writes
  - On Android, a project that gave every library a build type or flavor named `sandbox` compiled the layer in, unused. Those source sets now stay empty
  - A scheme's `xcconfig` that sets `SWIFT_ACTIVE_COMPILATION_CONDITIONS` or `GCC_PREPROCESSOR_DEFINITIONS` with a condition such as `[config=Release]` is now refused for a sandbox scheme, since it would outrank the build's own

- 7d6a7c9: Show a sandbox build's first screen on React Native 0.83, and so on Expo SDK 55. iOS started the app straight away there, because the gate didn't hold the root view method that version calls.
- eafdc72: Respect more of the app's own code in a sandbox build, and report sandbox hosts correctly.
  - iOS: a `backgroundColor` the app sets on its root view before **Open** now reaches the real root.
  - iOS: a sandbox link no longer shows in the `urlContexts` of a scene delegate's connection options.
  - `hot-updater doctor` no longer warns about `use_frameworks` on an Expo project that doesn't enable it, and treats Expo SDK 55, 57 and 58 as tested.

- Updated dependencies [ad99046]
- Updated dependencies [20006f2]
- Updated dependencies [3d95e55]
  - @hot-updater/protocol@1.2.0-rc.13
  - @hot-updater/plugin-insights@1.2.0-rc.13
  - @hot-updater/plugin-remote-config@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.12
  - @hot-updater/plugin-insights@1.2.0-rc.12
  - @hot-updater/plugin-remote-config@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.11
  - @hot-updater/plugin-insights@1.2.0-rc.11
  - @hot-updater/plugin-remote-config@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.10
  - @hot-updater/plugin-insights@1.2.0-rc.10
  - @hot-updater/plugin-remote-config@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.9
  - @hot-updater/plugin-insights@1.2.0-rc.9
  - @hot-updater/plugin-remote-config@1.2.0-rc.9

## 1.2.0-rc.8

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.8
  - @hot-updater/plugin-remote-config@1.2.0-rc.8
  - @hot-updater/protocol@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.7
  - @hot-updater/plugin-insights@1.2.0-rc.7
  - @hot-updater/plugin-remote-config@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.6
  - @hot-updater/plugin-insights@1.2.0-rc.6
  - @hot-updater/plugin-remote-config@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- @hot-updater/plugin-insights@1.2.0-rc.5
  - @hot-updater/plugin-remote-config@1.2.0-rc.5
  - @hot-updater/protocol@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.4
  - @hot-updater/plugin-insights@1.2.0-rc.4
  - @hot-updater/plugin-remote-config@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.3
  - @hot-updater/plugin-insights@1.2.0-rc.3
  - @hot-updater/plugin-remote-config@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.2
  - @hot-updater/plugin-insights@1.2.0-rc.2
  - @hot-updater/plugin-remote-config@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.1
  - @hot-updater/plugin-insights@1.2.0-rc.1
  - @hot-updater/plugin-remote-config@1.2.0-rc.1

## 1.2.0-rc.0

### Minor Changes

- 3462a9a: A store install's first OTA downloads a Hermes patch from the built-in bundle of its registered native build.
  - `hot-updater deploy` adds the built-in bundle of the newest native build `native-build ios|android` tracked for the deploy's channel, platform, and fingerprint or exact app version to its patch bases, beside the `patch.maxBaseBundles` released ones, in one indexed read. A built-in bundle newer than the deployed bundle, or a self-hosted server without the native build routes, adds none.
  - With no OTA installed, the iOS and Android runtimes apply a patch whose base is the app's MIN_BUNDLE_ID to a copy of the packaged Hermes file, after checking it against the patch's base file hash. When store processing changed the file, they download the complete file instead, and report `patchFallback`.
  - The runtimes choose between per-file downloads and `bundle.tar.br` counting only the patches they can apply: a built-in patch counts once the packaged file has been checked against its base.

### Patch Changes

- a47b582: A device switched to a channel that holds nothing for its build any more, as after `hot-updater channel delete`, leaves the switch. The server answers the deleted channel's scope with an empty catalog; a check without `channel` then returns a forced rollback to the built-in bundle whose `updateBundle()` also clears the runtime channel, as `resetChannel()` does, so the next check reads the build's default channel. Native builds of this version reset through a new `resetChannelIfSelectionCurrent` method, which checks the catalog and resets in one step, so a newer catalog accepted meanwhile, such as by a native `HotUpdaterInstance` check, keeps the channel. JavaScript checks for the method and, on native builds of earlier 1.x versions, checks the catalog and then calls `resetChannel`, so the fix also ships over the air. The native `HotUpdaterInstance` checks on iOS and Android follow the same rule.
- Updated dependencies [ed37acf]
  - @hot-updater/protocol@1.2.0-rc.0
  - @hot-updater/plugin-insights@1.2.0-rc.0
  - @hot-updater/plugin-remote-config@1.2.0-rc.0

## 1.1.22

### Patch Changes

- @hot-updater/protocol@1.1.22
  - @hot-updater/plugin-insights@1.1.22
  - @hot-updater/plugin-remote-config@1.1.22

## 1.1.21

### Patch Changes

- @hot-updater/protocol@1.1.21
  - @hot-updater/plugin-insights@1.1.21
  - @hot-updater/plugin-remote-config@1.1.21

## 1.1.20

### Patch Changes

- 3dca98a: **React Native.** A release whose download fails verification is no longer downloaded again on every launch. When a file or the manifest fails its hash or signature, or can't be decoded, update checks skip that bundle for 24 hours, so a bad release costs each device at most one download a day instead of one per launch. After a day the bundle may be selected again, because a proxy, a block page, or a body cut short can make good bytes fail. `getCrashHistory()` lists these bundles next to crashed ones while they're skipped (up to 10, never as crashes), `clearCrashHistory()` clears them, and installing another native build forgets them. Network, HTTP and local storage errors keep retrying as before. Released JavaScript benefits without an update, because it already skips what `getCrashHistory()` returns. Crash history is now written atomically, so an app killed mid-write keeps the previous history.
- @hot-updater/protocol@1.1.20
  - @hot-updater/plugin-insights@1.1.20
  - @hot-updater/plugin-remote-config@1.1.20

## 1.1.19

### Patch Changes

- 50db394: fix: download an update right after the server signs its links, even when the user leaves the app

  Storage download links are signed for an hour. Some updates failed with HTTP 403 `ExpiredRequest` because their requests went out long after signing:
  - iOS: a download that started while the app was in the background went to the system's background URLSession. iOS always runs such a transfer at its own discretion, ignoring `isDiscretionary = false`; Apple documents that a discretionary transfer waits for conditions such as Wi-Fi and power, so it could go out hours later with the link fixed when it started. It now starts at once in the app's own session.
  - iOS: an update now holds background time until it finishes, so the rest of its downloads go out right away when the user leaves the app mid-update. If iOS ends that time first, the update fails then as a cancelled network transfer, and the next check gets new links, instead of sending a request with an old link once the app runs again.
  - iOS: a download that starts while the app is inactive, as when the user is leaving it, still uses the background session and keeps going after the app is suspended. The system's retries of such a transfer now stop after 30 minutes instead of seven days.
  - Android: React Native's `fetch` resolves in a JavaScript timer, and Android runs none while the app is in the background, so an update response that arrived after the user left reached the app, and its links native, only once the user came back. The SDK's update requests on Android now use XMLHttpRequest, which answers from the network event. This part is JavaScript, so it also reaches apps on earlier native code through an OTA update. A `fetch` passed to `HotUpdater.init` is still used as given.

  No API change.

- @hot-updater/protocol@1.1.19
  - @hot-updater/plugin-insights@1.1.19
  - @hot-updater/plugin-remote-config@1.1.19

## 1.1.18

### Patch Changes

- 7e95e1c: fix(ios, android): the launch status no longer rarely reports `UNCHANGED` for a launch that applied an update. When JavaScript read the status at the moment first content verified the new bundle, it could see the bundle verified but no launch report yet, and answer a final `UNCHANGED` instead of `UPDATE_APPLIED` (Insights then recorded the launch as unchanged). The read now waits for the verification to finish writing. Takes effect with the next native build.
- @hot-updater/plugin-insights@1.1.18
  - @hot-updater/plugin-remote-config@1.1.18
  - @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- f4bcae0: fix(android): the first OTA after a store install downloads XML drawables instead of reusing them from the APK. AAPT2 compiles XML under `res/` to binary XML, so the packaged file was copied into the bundle in place of its source, and anything reading that file (such as an XML vector icon loaded by its `file://` URI) got binary XML (#1984). Takes effect with the next native build.
- @hot-updater/protocol@1.1.17
  - @hot-updater/plugin-insights@1.1.17
  - @hot-updater/plugin-remote-config@1.1.17

## 1.1.16

### Patch Changes

- @hot-updater/plugin-insights@1.1.16
  - @hot-updater/plugin-remote-config@1.1.16
  - @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/protocol@1.1.15
  - @hot-updater/plugin-insights@1.1.15
  - @hot-updater/plugin-remote-config@1.1.15

## 1.1.14

### Patch Changes

- @hot-updater/plugin-insights@1.1.14
  - @hot-updater/plugin-remote-config@1.1.14
  - @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- 412883b: Add a `fetch` option to `HotUpdater.init` so an instance's JavaScript requests (release catalogs, artifact lookups, and client plugins such as `insights()`) can use a fetch other than the global one, such as `react-native-nitro-fetch`. It defaults to the global `fetch`; native downloads and the native recovery check don't use it.
- @hot-updater/protocol@1.1.13
  - @hot-updater/plugin-insights@1.1.13
  - @hot-updater/plugin-remote-config@1.1.13

## 1.1.12

### Patch Changes

- @hot-updater/protocol@1.1.12
  - @hot-updater/plugin-insights@1.1.12
  - @hot-updater/plugin-remote-config@1.1.12

## 1.1.11

### Patch Changes

- 395a17a: Resolve React Native's directory with `providers.exec` on Android, so apps can build with Gradle's configuration cache.
- @hot-updater/protocol@1.1.11
  - @hot-updater/plugin-insights@1.1.11
  - @hot-updater/plugin-remote-config@1.1.11

## 1.1.10

### Patch Changes

- 1f1087e: The Android fingerprint Gradle task locates the hot-updater CLI by running `resolve-hot-updater-cli.js`, a file the package ships, instead of an inline `node -e` script, so no code passes through the command line, whose quoting differs on Windows.
- @hot-updater/protocol@1.1.10
  - @hot-updater/plugin-insights@1.1.10
  - @hot-updater/plugin-remote-config@1.1.10

## 1.1.9

### Patch Changes

- ca32215: Keep what Android crash recovery reads by reflection from R8: `BridgelessReactContext`'s host, and `ReactRootViewTagGenerator` with its root view tag counter. In a minified release build of an app with named instances, R8 renamed them, so a named instance's fatal JavaScript error on the New Architecture skipped crash recovery, and a crash couldn't be attributed to the instance on screen. Apps need no ProGuard rules of their own: the library's consumer rules cover everything it reads by reflection.
- 949c024: Fix two Windows failures: the Android fingerprint Gradle task no longer passes node an inline script with double quotes, which `ProcessBuilder` broke (#1853), and the CLI finds `AndroidManifest.xml` with a `/` glob pattern, so `keys export-public`, `channel set`, and `doctor` see Android manifests again (#1854).
- @hot-updater/protocol@1.1.9
  - @hot-updater/plugin-insights@1.1.9
  - @hot-updater/plugin-remote-config@1.1.9

## 1.1.8

### Patch Changes

- @hot-updater/protocol@1.1.8
  - @hot-updater/plugin-insights@1.1.8
  - @hot-updater/plugin-remote-config@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/protocol@1.1.7
  - @hot-updater/plugin-insights@1.1.7
  - @hot-updater/plugin-remote-config@1.1.7

## 1.1.6

### Patch Changes

- c7a05c6: fix(ios): the `HotUpdater` pod links with `use_frameworks! :linkage => :dynamic` again: it looks up `RCTExceptionsManager` at runtime instead of linking against `React-CoreModules` (#1729). `HotUpdater.podspec` now follows the `create-react-native-library` template: it always calls `install_modules_dependencies` (React Native 0.71 and later) and takes React Native's minimum iOS version from `min_ios_version_supported`.
- 7cc4b67: Keep an OTA from getting stuck after an app goes back to an earlier build.

  When a build of another fingerprint, channel, or version is installed, the SDK deletes the downloaded bundles. It left `metadata.json` naming them. If that build wrote no metadata of its own, because it had no network or its channel was empty, reinstalling the original build brought the old selection back: the app ran its built-in JavaScript, `getBundleId()` reported the deleted OTA, and `checkForUpdate` stopped offering it until a newer release was published.
  - The cleanup now replaces the metadata before it deletes the bundles, so a crash between the two leaves only files nothing names. A pending OTA caught by the cleanup is no longer recorded as crashed.
  - A launch now forgets a verified bundle whose files are gone, so a device already left in this state reports what it runs and installs the OTA again.

- @hot-updater/protocol@1.1.6
  - @hot-updater/plugin-insights@1.1.6
  - @hot-updater/plugin-remote-config@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/protocol@1.1.5
  - @hot-updater/plugin-insights@1.1.5
  - @hot-updater/plugin-remote-config@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/protocol@1.1.4
  - @hot-updater/plugin-insights@1.1.4
  - @hot-updater/plugin-remote-config@1.1.4

## 1.1.3

### Patch Changes

- 4f55b5c: Fix a race where first content and a Release selection committed at the same time, such as by the native check after a crash, could save over each other's metadata. A bundle verified by its first content stayed unverified, so the next launch could roll it back and reported its update as applied a second time. Every write of the update metadata on Android and iOS now runs under the lock Release selection uses.
- @hot-updater/protocol@1.1.3
  - @hot-updater/plugin-insights@1.1.3
  - @hot-updater/plugin-remote-config@1.1.3

## 1.1.2

### Patch Changes

- 4fd189d: On Android, a restart (`reload()` or crash recovery) waits for the old process to exit before it starts the app again, for up to 2 seconds. An app started while the system still had the old process registered could be handed to that process and lost with it, which left the app closed instead of restarted.
- 4fd189d: On iOS, content shown while the app is in the background no longer verifies a launch until the app comes to the foreground. The old architecture reports content for a root view even when the App renders nothing, so a launch without UI, such as a silent push, verified a staged bundle nobody saw.
- 4fd189d: After a crash that doesn't roll back, check for a fix natively, so a bundle that crashes in its own update flow can be replaced (#1619).
  - A crash after the first render still doesn't roll back. The bundle may have changed stored data by then, and Expo Updates keeps the same rule. Until now, though, such a bundle could trap a device: when it crashed inside the app's update flow, its JavaScript never got far enough to download a fix.
  - Main now records a crash at any point of the process, not only up to 10 seconds after the first render. After a crash that didn't roll back, the next launch that shows UI checks for an update natively in the background, and whatever it finds applies at the launch after that. A new bundle's crash before its first render still rolls back locally, with no check. Deploy a fixed bundle, or disable the bad Release so the server rolls devices back, and a crashing device recovers within two restarts.
  - Every update check the server answers saves its server, headers, timeout, and update strategy on the device, and the native check repeats that request. JavaScript checks save through the existing `setStorageItem` bridge, and a brownfield app's native `checkForUpdate` of main saves the same record. A check that fails keeps the one saved before. A device that never checked, for example one deferring `init` and its checks until the user accepts the privacy terms, sends no request. A launch that didn't crash sends none either, and neither does a debug build, whose crashes are development errors.
  - No bridge method changes. JavaScript from an earlier release saves nothing, so native from this release never checks for it. Native from an earlier release ignores what this JavaScript saves.

- @hot-updater/protocol@1.1.2
  - @hot-updater/plugin-insights@1.1.2
  - @hot-updater/plugin-remote-config@1.1.2

## 1.1.1

### Patch Changes

- f6da9a9: Android builds again with Kotlin 2.2, which React Native 0.87 and later use: Kotlin 2.2 no longer lets the library read a root view's tag as a property.
- @hot-updater/protocol@1.1.1
  - @hot-updater/plugin-insights@1.1.1
  - @hot-updater/plugin-remote-config@1.1.1

## 1.1.0

### Minor Changes

- ffc0e23: Native builds embed their own fingerprint. A build step in the HotUpdater pod (or its Swift Package Manager plugin) and in the Android library writes the fingerprint into the binary before compiling, so a binary always carries the fingerprint of the native interface it was built from. `fingerprint create` no longer writes `HOT_UPDATER_FINGERPRINT_HASH` into `Info.plist` or `com.hotupdater.FINGERPRINT_HASH` into `AndroidManifest.xml`, and the native SDK no longer reads them.
  - `fingerprint.json` records the inputs each fingerprint came from: the build adapter and its fingerprint settings.
  - A Release build runs the new `npx hot-updater fingerprint hash -p <platform>`. It computes the fingerprint from those inputs without loading `hot-updater.config.ts`, so build machines need no deploy secrets.
  - A Debug build uses the hash `fingerprint.json` holds.
  - A `fingerprint.json` without `inputs`, written by an earlier `hot-updater`, is embedded as recorded with a warning, as is one whose build adapter is installed in a version without the new fingerprint export, so upgrading the React Native package alone doesn't break release builds.
  - The reverse, a `@hot-updater/react-native` that still reads the fingerprint from `Info.plist` and `AndroidManifest.xml`, makes `fingerprint create`, `deploy`, `doctor`, and the Expo config plugin stop and ask you to update it, instead of building an app with a stale fingerprint.
  - When the project changed after `fingerprint create`, the build still embeds the fingerprint it was built from and warns that `fingerprint.json` is stale.
  - An app without `fingerprint.json` builds with no fingerprint, as the appVersion strategy expects. Under appVersion, `doctor` reports a leftover `fingerprint.json` as `FINGERPRINT_JSON_UNUSED` (`doctor --fix` deletes it), `deploy` warns about it, the native build commands refuse to build, and the Expo config plugin removes it at prebuild.
  - Swift Package Manager builds always compute the fingerprint, since a package build plugin can't tell Debug from Release.
  - Set `HOT_UPDATER_APP_ROOT` (an Xcode build setting or environment variable, or a Gradle property) when the native projects are not in `<app>/ios` and `<app>/android`.
  - `HotUpdaterConfig`'s `fingerprintHash` and an instance's `HotUpdaterOptions.fingerprintHash` still take precedence over the embedded fingerprint. Named instances use the embedded fingerprint too, since every bundle comes from the project the build fingerprinted.

  doctor drops `MISSING_FINGERPRINT_HASH` and `FINGERPRINT_HASH_MISMATCH`, and the Expo config plugin writes `fingerprint.json` without injecting the hash.

- 41e65a1: Set a native instance's values in one place: its `HotUpdaterOptions`.
  - `main` now honors the `channel`, `fingerprintHash`, and `publicKey` of its `HotUpdaterOptions` on iOS and Android. On iOS, `HotUpdaterOptions(baseURL:requestHeaders:requestTimeout:bundle:name:channel:fingerprintHash:publicKey:)` gains the three fields. A value left out comes from the embedded values (the framework's `Info.plist` or the AAR's manifest), then the app's. A named instance reads only its options and its own embedded values.
  - Create `main`'s `HotUpdaterInstance` (iOS) or call `HotUpdater.init` (Android) before React Native starts and before `bundleURL()` or `getJSBundleFile()` is read. Creating it with a channel, fingerprint hash, or public key other than the one an earlier instance or `HotUpdater.configure` set, or, once React Native read the bundle, other than the one in use, throws `HotUpdater instance "main" was already created with another <field>`.
  - `HotUpdater.configure(...)` and the public `HotUpdaterConfig` setters are deprecated on iOS and Android, and will be removed in a future major release. They still work for `main`, and log a warning when they replace a value its `HotUpdaterOptions` set. Move `channel`, `fingerprintHash`, and `publicKey` to `HotUpdaterOptions`, and drop `isolationKey`.
  - Under the fingerprint strategy, downloaded updates are now kept per fingerprint, the build's embedded bundle ID (`MIN_BUNDLE_ID`), and channel, instead of per fingerprint, native app version, and channel. A native release that ships the same artifact keeps its downloads, and a repackaged artifact or a new native build starts from its newer embedded bundle, so no `isolationKey` is needed. The appVersion strategy is unchanged, and an `isolationKey` set through the deprecated `configure` still replaces the key.
  - Because the key changed, updating to this release discards the downloaded updates of fingerprint apps once: each device starts from its embedded bundle, and its next update check downloads the latest update again.

- db25269: Remove `setReloadBehavior` and the `ReloadBehavior`, `ReloadBehaviorSetting` and `CustomReloadHandler` types. `hotUpdater.reload()` always restarts the process on Android, the previous default, and reloads React Native in place on iOS. The in-place React Native reload is gone on Android too: JavaScript from an earlier release that set `setReloadBehavior("reload")` restarts the process once it runs on this native code. A brownfield app downloads the update without calling `reload()` and lets the next launch load it.

  Android hosts that called the Kotlin `HotUpdater.reload(context)` must remove the call, since the Kotlin API no longer has one; the update applies at the next launch. Rebuild the native app to pick up these changes.

### Patch Changes

- 8276eca: Fix OTA updates in brownfield apps that ship React Native as an XCFramework or AAR.
  - iOS: the bundle passed to `HotUpdater.bundleURL(bundle:)` now also serves reloads and crash recovery, so a rollback finds the XCFramework's embedded `main.jsbundle` and assets. Hot Updater reads `HOT_UPDATER_CHANNEL`, `HOT_UPDATER_FINGERPRINT_HASH` and `HOT_UPDATER_PUBLIC_KEY` from that bundle's `Info.plist` before the app's, and a runtime channel switch now outranks `HotUpdater.configure(channel:)`, as on Android.
  - Android: the Brotli decoder compiles into the SDK instead of a bundled jar, which AAR packaging dropped, so downloading an update no longer crashes a brownfield app with `NoClassDefFoundError`.
  - Android: a launch counts as able to show UI once a started activity shows a React Native view, not when any activity starts. A brownfield app that loads React Native with a native screen, and that the user closes without opening a React Native screen, keeps its update on the next start.
  - CLI: `channel set`, `fingerprint create` and `keys export-public` write into an empty `<application />` element, such as a brownfield library module's manifest.

- c0ae17f: Roll back a bundle whose JavaScript fails during startup in a brownfield app on Android, as in an app with a `ReactApplication`. Crash recovery reached the React instance only through `ReactApplication`, so in a native app that passes its host to `HotUpdater.setReactHost`, a startup JavaScript error was not routed to recovery and the app did not restart into the previous bundle. Recovery now uses the host from `HotUpdater.setReactHost` first. Requires rebuilding the native app.
- c0ae17f: Keep Hot Updater's restart process on Android from taking over the next launch. Android runs `Application.onCreate` in that process too, so a brownfield app that starts React Native there prepared a launch in it: it consumed the crash marker and launch state before the relaunched app could. `HotUpdater.getJSBundleFile` now returns the embedded bundle there without touching that state, and a native `HotUpdaterInstance.checkForUpdate` throws there. The brownfield guide starts React Native only in the main process. Requires rebuilding the native app.
- b1c239f: Native `HotUpdaterOptions` take an optional `name`, so one native app can update several React Native bundles independently, like named Firebase apps.
  - The default, `main`, is the state React Native's own `HotUpdater` uses, on the same paths as before.
  - Each other name (1 to 32 of `a-z`, `0-9`, and `-`) keeps its downloaded bundles, channel, stored values, Release catalog cache, and queued native events apart. A channel reset or an app upgrade of one name leaves every other name's bundles alone.
  - A named instance embeds a bundle of its own (its framework bundle on iOS, its `bundleAssetName` on Android), since React Native's runtime is told apart by the bundle it runs.
  - Instances with the same name share that state. Creating one with another channel, fingerprint hash, or public key throws, as does another bundle (iOS, `main` included, also after `HotUpdater.bundleURL(bundle:)` launched it with one) or another bundle asset (Android).
  - A named instance reads `channel`, `fingerprintHash`, and `publicKey` from its `HotUpdaterOptions`, then from its own embedded values: its framework bundle's `HOT_UPDATER_*` keys on iOS, the manifest on Android. It never reads `main`'s values.
  - On Android, `HotUpdaterOptions` also take `bundleAssetName`, the embedded bundle in the app's assets, for a named instance.
  - Bundle signatures are verified with each instance's own public key.
- b1c239f: Each native instance recovers from its own crashes. A named instance's launch is no longer verified as soon as it is selected.
  - A named launch starts when one of its own React Native views is shown in the foreground, and is verified only by its own first content. A runtime warmed up without UI is never charged.
  - A JavaScript fatal error or a failed bundle load is charged to the instance whose runtime threw it. Its bundle rolls back at that instance's next start and enters that instance's crash history. Instances whose launch was in progress at that moment are not charged; their pending bundle is selected again.
  - A native crash is charged to every instance whose launch is in progress and not yet verified. Instances that already showed content are unaffected.
  - Each instance keeps its own crash marker beside its bundles. `main` keeps its paths and behaves as before, including its in-process recovery reload on iOS and its recovery restart on Android.
  - A named instance's JavaScript fatal error is not recovered in-process: that runtime stops, React Native's default handling decides whether the app ends (on iOS, the app keeps running), and the instance rolls back at its next start.
- b1c239f: `HotUpdater` in JavaScript works with the native instance whose bundle its React Native runtime runs, with no change to the JavaScript API.
  - A runtime that runs a bundle a named instance handed out, or a bundle inside that name's storage, uses that name's bundle ID, channel, fingerprint, stored values, Release catalog state, queued native events, update checks, downloads, and `notifyAppReady`. Every other runtime, including one served by Metro, uses `main` as before.
  - Download progress reaches only the runtime of the instance that downloads.
  - `HotUpdater.reload()` and `HotUpdater.reloadProcess()` reject with `RELOAD_UNSUPPORTED` in the runtime of a named instance, instead of reloading main's React Native host or the whole app. Reload that runtime's React Native host from native code.
- 99d0356: Add a native Hot Updater API for brownfield apps, which start React Native from an existing native app and check for updates before it starts. It mirrors the JavaScript API: `HotUpdaterInstance(HotUpdaterOptions(...))` on iOS and `HotUpdater.init(context, HotUpdaterOptions(...))` on Android are the counterparts of `HotUpdater.init`, with `checkForUpdate(HotUpdaterCheckOptions(...))`, the update's `updateBundle(onProgress:)`, `resetChannel()`, and `getChannel()`, `getBundleId()`, and the other getters. A check's headers merge over the instance's and its timeout falls back to the instance's, as in JavaScript. Native `checkForUpdate` throws when the check fails, where JavaScript returns `null`; a failed request or response still reaches plugins as `onUpdateError`, and a check that cannot start, such as one with no app version or for another channel while the runtime channel is switched, only throws, as JavaScript only passes it to `onError`. `bundleURL()` (iOS) and `getJSBundleFile()` (Android) give the bundle React Native starts with: an update that `updateBundle` stages before it is read applies at this launch, and a later one at the next launch. A native download asks for the URLs of only the files it downloads (artifact protocol 2), with the check's headers and timeout, and falls back to protocol 1 on a server that predates it, as JavaScript does. On iOS, `HotUpdaterOptions(bundle:)` names the framework bundle that holds the embedded bundle and the `HOT_UPDATER_*` keys. On both platforms, `HotUpdaterOptions` take `channel`, `fingerprintHash`, and `publicKey`, which replace the embedded values. A channel reset, from JavaScript or native code, waits for a native check or download in progress, which would otherwise save its channel again. A native check settles what the previous launch left before it reads the selection, rolling back a bundle that crashed or never finished launching as the launch would, and keeps the launch's `RECOVERED` report. The brownfield guide now checks for updates before React Native starts. A native app updates one React Native bundle, whose instance uses the same server as its `HotUpdater.init`. The next `HotUpdater.init` reports the native checks' `onUpdateCheck`, `onBundleDownloaded`, `onUpdateError`, and `onHttpResponse` events to its plugins, before the launch's `onAppReady`, including an `UNCHANGED` check when nothing was found or the running bundle adopted a newer Release, as JavaScript's check reports it, with the time each happened as `occurredAt`; events of an earlier native build, such as before an app upgrade, are dropped, and Insights dates a replayed download or failure by that time.
- 99d0356: Bind each bundle download to the Release it selected. Two downloads of the same bundle no longer swap the Release they record, and a failed download no longer leaves its Release for the next one. After `resetChannel`, an update found before the reset no longer downloads; check again. Requires rebuilding the native app.
- Updated dependencies [99d0356]
  - @hot-updater/protocol@1.1.0
  - @hot-updater/plugin-insights@1.1.0
  - @hot-updater/plugin-remote-config@1.1.0

## 1.0.8

### Patch Changes

- 7db47be: Keep an update applied by an in-process reload on Android's New Architecture (Bridgeless). React Native's `ReactHost.reload()` restarts the surfaces it already has, which never log first content again, so a bundle applied with `setReloadBehavior("reload")`, or by the in-process fallback when a process restart cannot start, stayed unverified and the next cold start rolled it back. Hot Updater now lets those surfaces log first content again once the new React instance exists, so the reloaded bundle is verified in the same session.
- @hot-updater/protocol@1.0.8
  - @hot-updater/plugin-insights@1.0.8
  - @hot-updater/plugin-remote-config@1.0.8

## 1.0.7

### Patch Changes

- 73ca893: Keep OTA updates installing on native code built before artifact protocol v2. The update check asks for v2 only when the app's native code has the new `installArtifact` method and installs over v1 otherwise, so this JavaScript delivered by OTA to an older native build no longer fails to install later updates. Native `updateBundle` still accepts what the first v2 JavaScript sends, so OTA Bundles built with it keep installing on new native builds.
- @hot-updater/protocol@1.0.7
  - @hot-updater/plugin-insights@1.0.7
  - @hot-updater/plugin-remote-config@1.0.7

## 1.0.6

### Patch Changes

- 5702bf5: Make the first OTA of an asset-heavy app fast (#1549).
  - Artifact protocol v2: `GET /artifacts/v2/:target/from/:current` signs only the manifest, archive, and Hermes patch URLs. The app then asks `POST /artifacts/v2/:target/files` for just the files it downloads one by one, after reusing local and built-in files and choosing the archive. Signing and the response no longer grow with a Bundle's file count, on every storage. Redeploy the server to serve v2; until then the SDK falls back to `/artifacts/v1`, which apps on older SDKs keep using.
  - `cloudFrontDownloadUrl` signs one CloudFront policy for a Bundle's files and one for the shared assets, instead of one RSA signature per file.
  - `firebaseStorage` reuses each object's signed URL until half its lifetime has passed, instead of a `signBlob` request per file on every update check.
  - The app downloads up to 16 files at once, and takes the Bundle's archive when the files left would cost more in requests than the archive's extra bytes.
  - On Android, the native build records each asset's source hash, so the first OTA reuses built-in PNGs that the release build re-encoded (AAPT2 crunch) instead of downloading them.

- 57a990d: Every native build now ships its own build time as `MIN_BUNDLE_ID`, on the same epoch millisecond clock as the bundle IDs `hot-updater deploy` issues, whether it is built in Xcode, with `xcodebuild`, with Gradle, or through the CLI. A bundle deployed before the native build is no longer applied to it on iOS (#1543).
  - iOS: a script phase in `HotUpdater.podspec` writes the value into a header before every compile of the pod. It replaces the compile time of `HotUpdater.mm` minus 26 hours, which stayed at the last compile of that file while DerivedData was reused, and the `HOT_UPDATER_MIN_BUNDLE_ID` Info.plist key. The `HOT_UPDATER_MIN_BUNDLE_ID` build setting still wins, and `hot-updater build:ios` no longer adds the Info.plist slot.
  - Android: a build task writes the value into a generated source on every build, replacing `BuildConfig.BUILD_TIMESTAMP` and `BuildConfig.MIN_BUNDLE_ID`. `-PMIN_BUNDLE_ID` still wins.
  - A `HOT_UPDATER_MIN_BUNDLE_ID` or `MIN_BUNDLE_ID` that is not a UUIDv7 fails the build.

  Run `pod install` and rebuild the native app.

- 3135b1c: `@hot-updater/react-native` ships a `Package.swift`, so React Native 0.87's experimental Swift Package Manager mode (`npx react-native spm`) autolinks it without `npx react-native spm scaffold`, which can't translate its mixed Swift and Objective-C++ sources. CocoaPods builds keep using `HotUpdater.podspec` and are unchanged.
  - A build tool plugin runs the same script as the podspec's script phase before every build, so SwiftPM builds also ship their own build time as `MIN_BUNDLE_ID`, and a `HOT_UPDATER_MIN_BUNDLE_ID` that is not a UUIDv7 fails the build. The plugin can read only the environment, not build settings, so `hot-updater build:ios` now passes its `HOT_UPDATER_MIN_BUNDLE_ID` both ways.
  - `react-native.config.js` sets `spm.name` to `HotUpdater`, which keeps `import HotUpdater` in `AppDelegate.swift` working.

- Updated dependencies [5702bf5]
  - @hot-updater/protocol@1.0.6
  - @hot-updater/plugin-insights@1.0.6
  - @hot-updater/plugin-remote-config@1.0.6

## 1.0.5

### Patch Changes

- @hot-updater/protocol@1.0.5
  - @hot-updater/plugin-insights@1.0.5
  - @hot-updater/plugin-remote-config@1.0.5

## 1.0.4

### Patch Changes

- @hot-updater/protocol@1.0.4
  - @hot-updater/plugin-insights@1.0.4
  - @hot-updater/plugin-remote-config@1.0.4

## 1.0.3

### Patch Changes

- @hot-updater/protocol@1.0.3
  - @hot-updater/plugin-insights@1.0.3
  - @hot-updater/plugin-remote-config@1.0.3

## 1.0.2

### Patch Changes

- e4fe27a: iOS keeps a download that the background URLSession resumed after a network change. The system finishes such a download with `206 Partial Content`, and the size check compared the complete file with the resumed range only, so it discarded a valid archive and downloaded every file again. The check now uses the total from `Content-Range`, and skips the size when the total is unknown; the file hash is still verified.
- @hot-updater/protocol@1.0.2
  - @hot-updater/plugin-insights@1.0.2
  - @hot-updater/plugin-remote-config@1.0.2

## 1.0.1

### Patch Changes

- 4e7c9c9: A forced bundle stays required for devices that skip it. When a device updates past a forced bundle its cohort was eligible for, straight to a newer bundle that is not forced, the update check now returns `shouldForceUpdate: true`, so `wrap` reloads into the newer bundle right away. Devices that already run the forced bundle get later updates as they were deployed. A device that staged a newer bundle before an older one was marked forced reloads into the staged bundle on its next check. A device on the built-in bundle, or one switching channels explicitly, counts every forced bundle in the channel published after its binary.
- Updated dependencies [4e7c9c9]
  - @hot-updater/protocol@1.0.1
  - @hot-updater/plugin-insights@1.0.1
  - @hot-updater/plugin-remote-config@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/plugin-insights@1.0.0
  - @hot-updater/plugin-remote-config@1.0.0
  - @hot-updater/protocol@1.0.0

## 1.0.0-rc.47

### Patch Changes

- 5891d9b: Two messages now name the actual problem.
  - The schema fence tells a database that hasn't been migrated, such as a new one or one whose tables `drizzle-kit push` or `prisma db push` just created, to run `hot-updater db migrate`.
  - `@hot-updater/react-native` reports a 404 from the artifact endpoint as the server's HTTP 404, the same as a catalog request, instead of "Server does not support artifact protocol 1". Responses that aren't artifact protocol 1 still fail with that message.

- ccf3e2f: Remove the `EMBEDDED` Release kind. Every Release points at a Bundle, and a device goes back to its built-in bundle through the `BUILTIN` selection.
  - `getActiveUpdateState().kind` is `"BUNDLE"` or `"BUILTIN"`, and `transitionKind` no longer includes `"USE_EMBEDDED"`; no server creates bundle-less Releases.
  - `ReleaseKind` and `ReleaseRow.kind` are `"BUNDLE"`. The `kind` column and the `kind` field of catalog descriptors stay, so no migration is needed and catalogs are unchanged.
  - `parseReleaseCatalog` accepts only `BUNDLE` descriptors that carry a `bundleId`.
  - `compileReleaseCatalog` rejects an enabled Release without a Bundle with `INVALID_RELEASE`.

- ccf3e2f: The React Native SDK calls its native module directly and requires `rollbackReleases` in every Release catalog.
  - `@hot-updater/react-native` calls `getInstallId()`, `getStorageItem()`, `setStorageItem()`, and the Release catalog methods of its native module without checking that they exist. Every native build of the SDK implements them.
  - The `insights()` client treats a `400` to an `UPDATE_FAILED` report like any other `400`: it doesn't retry, it logs a warning, and it reports the failure again when it happens again.
  - `ReleaseCatalog.rollbackReleases` is required. `parseReleaseCatalog` rejects a catalog without it, and `selectDesiredRelease` looks for rollback candidates only there. Hot Updater servers always send it.
  - `projectCompiledRollbackCatalog` reads only the compiled catalog's `rollbackReleaseIndexes`, which `compileReleaseCatalog` always writes.

- Updated dependencies [ccf3e2f]
- Updated dependencies [7132080]
- Updated dependencies [ccf3e2f]
  - @hot-updater/protocol@1.0.0-rc.47
  - @hot-updater/plugin-insights@1.0.0-rc.47
  - @hot-updater/plugin-remote-config@1.0.0-rc.47

## 1.0.0-rc.46

### Patch Changes

- 47638d6: Remove code that only served v0. No v1 code called it.
  - `@hot-updater/cli-tools` no longer exports the copy-promote helpers `createCopiedBundleArtifacts` and `LEGACY_BUNDLE_ERROR`, or `writeStorageFile` and `writeStorageResponseFile`. Promotion runs through core.
  - `hot-updater` no longer exports `getPublicKeyFromPrivate` or `loadPrivateKey`. `hot-updater channel set` help names AndroidManifest.xml, where the channel is written.
  - `@hot-updater/protocol` no longer exports `stripBundleArtifactMetadata`, which returned its input.
  - `@hot-updater/plugin-core` no longer exports `filterCompatibleAppVersions`.
  - `@hot-updater/server` no longer re-exports protocol's `Bundle` type from its root; import it from `@hot-updater/protocol`. `@hot-updater/server/adapters/kysely` no longer exports the `SQLProvider` alias; use `SqlDialect` from `@hot-updater/plugin-core`.
  - `@hot-updater/cloudflare` no longer exports `./worker/config` or `./worker/wrangler.json`.
  - `@hot-updater/react-native` calls `getBundleId()`, `getManifest()`, and Android's `reloadProcess()` directly, which every v1 native module implements. It no longer reads a `PROMOTED` launch report or manifest assets given as plain strings.
  - The Expo config plugin no longer rewrites the `getJSBundleFile` code that its v0 releases injected without a debug check.
  - `@hot-updater/supabase/edge` exports `supabaseStorage` directly. The name and config are unchanged.
  - The Console drops the unused `getBundles` and `getConfigLoaded` server functions and their query hooks.

- 22b41a6: The native SDK reads only bundle metadata written in its own schema. A device whose metadata is in another schema launches the build's built-in bundle, and its next update replaces that metadata.
  - On iOS, a changed isolation key now removes the old bundles, as it already did on Android.

- Updated dependencies [47638d6]
  - @hot-updater/protocol@1.0.0-rc.46
  - @hot-updater/plugin-insights@1.0.0-rc.46
  - @hot-updater/plugin-remote-config@1.0.0-rc.46

## 1.0.0-rc.45

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.45
  - @hot-updater/plugin-insights@1.0.0-rc.45
  - @hot-updater/plugin-remote-config@1.0.0-rc.45

## 1.0.0-rc.44

### Minor Changes

- 13d2119: Storage adapters return the URL devices download from, and the server no longer serves downloads itself.
  - `s3Storage` and `r2Storage` presign their download URLs again, as in v0: a URL signed with the adapter's credentials that expires in an hour, so devices download from the private bucket. `downloadUrlSigningKey` is removed from both. `s3Storage`'s `getDownloadUrl`, such as `cloudFrontDownloadUrl(...)`, still replaces the presigned URL.
  - `r2Storage` from `@hot-updater/cloudflare/worker` takes `accountId` and `credentials`, R2's S3-compatible credentials, in place of `downloadUrlSigningKey`, and presigns the same URLs; without them it has no `getDownloadUrl`, as a Console needs. The managed Worker reads them from the `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` secrets and the `ACCOUNT_ID` variable, which `hot-updater init` sets in place of `STORAGE_DOWNLOAD_URL_SIGNING_KEY`.
  - The client handler's `GET /storage/:token/:signature` route is removed, with `createStorageDownloadUrl`, `createStorageDownloadPath`, and `parseStorageDownloadPath` from `@hot-updater/plugin-core`. `getDownloadUrl` returns an absolute `http(s)` URL, which the storage adapter test suite requires, and the React Native SDK takes only absolute artifact URLs.

### Patch Changes

- @hot-updater/plugin-insights@1.0.0-rc.44
  - @hot-updater/plugin-remote-config@1.0.0-rc.44
  - @hot-updater/protocol@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.43
  - @hot-updater/plugin-insights@1.0.0-rc.43
  - @hot-updater/plugin-remote-config@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- Updated dependencies [72fd2de]
  - @hot-updater/plugin-insights@1.0.0-rc.42
  - @hot-updater/plugin-remote-config@1.0.0-rc.42
  - @hot-updater/protocol@1.0.0-rc.42

## 1.0.0-rc.41

### Minor Changes

- 545f059: `HotUpdater.init` returns the app's HotUpdater instance: every HotUpdater method, including `wrap`, and each client plugin's API under the plugin's id, typed from `plugins`.
  - **Client plugin contract:** `setup(context)` returns `{ hooks, api }`, either of them, or nothing. `api` is what the app calls, as `hotUpdater.<id>`; a plugin id cannot be the name of an instance member, such as `reload` or `wrap`. A `setup` that returns hooks at the top level, as before, is reported through `onError` and gets no hooks. `ClientPluginApi`, `ClientPluginApis`, and `HotUpdaterClientSetup` type it; `HotUpdaterInstance` and `HotUpdaterCore` type the instance.
  - **Insights:** `setUser` moves from the plugin object to `hotUpdater.insights.setUser`. `insights()` keeps its context, device state, and delivery queue per `setup`, so one plugin object set up by two instances reports through each instance's own server. The launch report waits for native launch verification, so a user set right after `init` is on the first report.
  - **Remote Config:** the reads, `fetch`, `activate`, and `subscribe` are on `hotUpdater.remoteConfig`; the plugin object has only `id` and `setup`.
  - **Tests:** `setupClientPlugin` returns the plugin's `api`, and `setupClientPlugins` the plugins' `apis` by id.

- 545f059: `HotUpdater` keeps only `init`; every other method is on the instance it returns. Call `HotUpdater.init` once at the top level of a module, export the instance, and call `hotUpdater.checkForUpdate()`, `hotUpdater.reload()`, `hotUpdater.getBundleId()`, and the rest on it. Each `init` call returns an independent instance with its own configuration, plugins, and launch report, and nothing is configured globally; create one per app.

  `HotUpdater.wrap` becomes `hotUpdater.wrap`, which takes only the update flow: `updateStrategy`, `fallbackComponent`, `onProgress`, `reloadOnForceUpdate`, and `onUpdateProcessCompleted`. Move `baseURL`, `requestHeaders`, `requestTimeout`, `plugins`, `onError`, and `onNotifyAppReady` to `HotUpdater.init`. `HotUpdaterOptions` becomes `HotUpdaterWrapOptions`. `wrap` reads the launch through `init` instead of reading it again, and reloads for a forced update only after that read.

- 545f059: Add Remote Config: change values the app reads without a new build or bundle.
  - **Server:** `remoteConfig()` from `@hot-updater/server/plugins/remote-config` stores templates of parameters (String, Number, Boolean, or JSON, each with a default value or the app's in-app default) and conditions on platform, channel, app version range, cohort, a percentage of installs over the numeric cohorts, fingerprint, and a date and time range on the server's clock. Conditions are ordered: the first one that matches and that a parameter has a value for decides it. Every publish is a version; `hotUpdater.api.remoteConfig` publishes against the version an edit started from (`conflict` otherwise), rolls back by publishing a copy, lists versions, and resolves what a device gets. Devices fetch `GET /remote-config` on the client handler, which answers only their values, cacheable for five seconds with an `ETag`, from one keyed read of the active template that each server reuses for five seconds. Admin routes manage templates for the Console. Templates are at most 60,000 characters of JSON. `hot-updater db migrate` creates its `remote_config_active` and `remote_config_versions` tables.
  - **App:** `remoteConfig({ defaults, minimumFetchIntervalMs })` from `@hot-updater/react-native` goes in `HotUpdater.init`'s `plugins`, fetches on its `baseURL`, headers, and timeout, and is `hotUpdater.remoteConfig` on the instance `init` returns, typed by its `defaults`. `getValue`, `getString`, `getNumber`, `getBoolean`, and `getAll` read synchronously: the active remote value, else the in-app default, else `null`, with `remote` and `default` sources. `false`, `0`, and `""` are values; a key `defaults` declares is typed non-null and any other key `T | null`; `fetch`, `activate`, and `fetchAndActivate` move new values in, with a 12-hour minimum fetch interval, which a failed fetch does not start, and which `fetch({ force: true })` and a change of channel, app version, cohort, or fingerprint skip; `lastFetchStatus` and `fetchedAtMs` report the last fetch. Activated values persist on the device and load before `init` returns, and `subscribe` reports activations.
  - **Console:** a Remote Config page edits a draft's parameters and conditions, previews what a device gets, publishes it with a summary of changes, and lists versions to view and roll back, over the database or a self-hosted server's admin API.
  - **Managed servers:** the AWS, Cloudflare, Firebase, and Supabase servers run `remoteConfig()` beside `insights()` and `apiKeys()`, and their initialization schema creates its tables.
  - **`standaloneRepository`:** `fetchAdmin(path, init?)` sends any method, body, and headers to the server's admin handler, after the repository's headers.

### Patch Changes

- Updated dependencies [545f059]
- Updated dependencies [545f059]
- Updated dependencies [545f059]
  - @hot-updater/protocol@1.0.0-rc.41
  - @hot-updater/plugin-insights@1.0.0-rc.41
  - @hot-updater/plugin-remote-config@1.0.0-rc.41

## 1.0.0-rc.40

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.40
  - @hot-updater/plugin-insights@1.0.0-rc.40

## 1.0.0-rc.39

### Patch Changes

- Updated dependencies [2071bc6]
  - @hot-updater/plugin-insights@1.0.0-rc.39
  - @hot-updater/protocol@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- Updated dependencies [bbbdd8c]
  - @hot-updater/plugin-insights@1.0.0-rc.38
  - @hot-updater/protocol@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- Updated dependencies [5a5dd3e]
  - @hot-updater/plugin-insights@1.0.0-rc.37
  - @hot-updater/protocol@1.0.0-rc.37

## 1.0.0-rc.36

### Patch Changes

- c527bb2: Report installations on the built-in bundle. A client plugin's context has `minBundleId`, the ID of the bundle the native build ships, and the Insights client sends it with each report. Insights counts an installation that runs its build's built-in bundle again in the new `insights_builtin_distribution` gauge, by the release it runs and the bundle's ID, and `getAppUsage` returns `builtinBundleId` with each `bundleDistribution` row. The Console's **Distribution** shows **Built-in app** with the bundle ID under its app version, where it showed **Unknown bundle**, and event and installation details mark the built-in bundle. Reports from SDKs that do not send `minBundleId` count as before.

  The Insights schema version stays 1.0.0 while the 1.0.0 baseline gains the `insights_builtin_distribution` table; existing tables don't change. On SQL databases, create it as the baseline does (Supabase prefixes it with `hot_updater_v1_` and enables row level security); Drizzle and Prisma projects regenerate their schema with `hot-updater db generate` and migrate it. On AWS the DynamoDB policy allows the new partition: rerun `hot-updater init`. Firestore and MongoDB need no change. Installations count in it from their first report after the upgrade.

- c527bb2: Read the iOS built-in bundle ID from the `HOT_UPDATER_MIN_BUNDLE_ID` build setting. The CLI passes that setting to `xcodebuild` and adds the `$(HOT_UPDATER_MIN_BUNDLE_ID)` slot to `Info.plist`, as Android takes `-PMIN_BUNDLE_ID`, but the native module read `HOT_UPDATER_BUILD_TIMESTAMP`, so iOS always fell back to the time `HotUpdater.mm` was compiled. A value that is not a UUID is ignored with a warning, and an unset build setting still falls back to the compile time. Requires rebuilding the native app.
- Updated dependencies [c527bb2]
  - @hot-updater/protocol@1.0.0-rc.36
  - @hot-updater/plugin-insights@1.0.0-rc.36

## 1.0.0-rc.35

### Patch Changes

- 52ac89a: Build the Android library for the New Architecture unless the app sets `newArchEnabled=false`, and read that setting from the library project. React Native 0.82 and later run only the New Architecture and set it to `true` there, so an app that still has `newArchEnabled=false` in `gradle.properties`, or has no such line, no longer gets the old architecture build, whose crash recovery asked the app for a `ReactNativeHost` that throws when the app has none. `ReactNativeHost` code now builds only for the React Native versions that use it: the old architecture, and the bridge that React Native 0.81 and older can run the New Architecture on. Builds for React Native 0.82 and later no longer compile against `ReactNativeHost`, which React Native deprecates for removal. An app on React Native 0.81 or older that runs the old architecture keeps `newArchEnabled=false` in `gradle.properties`, as its template has. Requires rebuilding the native app.
- 52ac89a: Record a launch on Android when React Native loads inside an activity that was already started, as in a brownfield app that adds React Native to a screen on display. Android does not replay that activity start, so such a launch was never recorded, and a staged bundle that hung there was not rolled back on the next start. Requires rebuilding the native app.
- ff87aed: Keep a pending bundle when a launch never shows UI. An Android headless JS task, such as a background push message, and an iOS background launch no longer record an unfinished launch, so the next launch no longer rolls a healthy bundle back, adds it to crash history, and reports `RECOVERED`. A launch is recorded when an activity starts on Android, and when the app is in the foreground on iOS. Requires rebuilding the native app.
- 52ac89a: Give a bundle one retry after a launch that ends before the first render without a crash, such as a user leaving during the splash screen. The next start still rolls back and reports `RECOVERED`, but the bundle no longer goes into crash history at once: the session that recovered does not install it again, and a later session retries it. A second unfinished launch, or a crash, adds it to crash history as before. Requires rebuilding the native app.
- 52ac89a: Keep a session's launch result final when an update downloads during that session. A root wrapped with `HotUpdater.wrap` that mounts again in the same process, for example after Android recreates its activity, no longer stays on its `fallbackComponent` waiting for the downloaded bundle, and `onNotifyAppReady` is called again with `UNCHANGED`. The next launch still applies the downloaded bundle. Requires rebuilding the native app.
- @hot-updater/protocol@1.0.0-rc.35
  - @hot-updater/plugin-insights@1.0.0-rc.35

## 1.0.0-rc.34

### Patch Changes

- 48241d4: Remove crash exit reasons. Android 11 and later reported only why the previous process exited, such as `CRASH` or `ANR`, with no stack trace or message, and iOS reported nothing, so they could not show what crashed. The SDK no longer reads `ApplicationExitInfo` or sends `previousProcessExit`. `AppReadyResult` and `UpdateError` drop the field, Insights keeps no exit-reason rows, `getUpdateFailures` drops `recoveries`, and the Console drops **Crashes by exit reason**. A bundle's crash count in Release health is no longer a link. The server still accepts reports from SDKs that send the field and ignores it. Update failure reads count only the stages a failure records, so exit-reason rows already stored are ignored until they expire.

  The Insights schema version is 1.0.0, as core's is, while the 1.0.0 baseline changes in place: set the `schema.insights` setting to `1.0.0`. The Console's tooltips are shorter.

- Updated dependencies [48241d4]
  - @hot-updater/protocol@1.0.0-rc.30
  - @hot-updater/plugin-insights@1.0.0-rc.34

## 1.0.0-rc.33

### Patch Changes

- Updated dependencies [9fe6dfd]
  - @hot-updater/plugin-insights@1.0.0-rc.33

## 1.0.0-rc.32

### Patch Changes

- 384a5b6: Report a request that the SDK's timeout cuts off as `Request timed out` under Expo's fetch too, which rejects it with `fetch failed: FetchRequestCanceledException` instead of an `AbortError`: update failures now classify it as a network timeout, so an update check that times out is no longer reported as an unknown failure, and the same holds for client plugin requests. Expo's other fetch failures without a response classify as network errors.
- Updated dependencies [384a5b6]
  - @hot-updater/protocol@1.0.0-rc.29
  - @hot-updater/plugin-insights@1.0.0-rc.32

## 1.0.0-rc.31

### Patch Changes

- Updated dependencies [d846556]
  - @hot-updater/plugin-insights@1.0.0-rc.31

## 1.0.0-rc.30

### Patch Changes

- Updated dependencies [0c884b7]
- Updated dependencies [541f0ec]
  - @hot-updater/plugin-insights@1.0.0-rc.30

## 1.0.0-rc.29

### Patch Changes

- 80bb792: Attach the latest catalog or artifact HTTP response to existing Insights reports without adding requests or changing launch/failure deduplication. Preserve successful, cached, and failed response text with a bounded body and its original observation timestamp. Console exposes the response from event and installation details and alongside error investigation. No database migration is required.
- Updated dependencies [80bb792]
  - @hot-updater/protocol@1.0.0-rc.28
  - @hot-updater/plugin-insights@1.0.0-rc.29

## 1.0.0-rc.28

### Patch Changes

- Updated dependencies [b412f41]
  - @hot-updater/plugin-insights@1.0.0-rc.28

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.
- Updated dependencies
  - @hot-updater/plugin-insights@1.0.0-rc.27
  - @hot-updater/protocol@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-insights@1.0.0-rc.26
  - @hot-updater/protocol@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-insights@1.0.0-rc.25
  - @hot-updater/protocol@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- c9cfed7: Release the project-scoped Expo, fingerprint, React Native, and Hermes resolution fixes at 1.0.0-rc.24 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-insights@1.0.0-rc.24
  - @hot-updater/protocol@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- c9cfed7: Release with the Expo SDK 58 config fix at 1.0.0-rc.23 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-insights@1.0.0-rc.23
  - @hot-updater/protocol@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.
- Updated dependencies [c9cfed7]
  - @hot-updater/plugin-insights@1.0.0-rc.22
  - @hot-updater/protocol@1.0.0-rc.22

## 1.0.0-rc.21

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.
- 5ec6796: CLI commands exist only for user workflows. Checks move into `hot-updater doctor`, which can now repair what it finds with `--fix`, and plumbing commands are removed, with no aliases:
  - `hot-updater app-version` is removed. `doctor` shows each platform's app version in its native status, as `appVersion` in `--json`.
  - Bare `hot-updater channel` shows help. `doctor` shows the native default channels, and `channel set` stays.
  - Bare `hot-updater fingerprint` shows help. Under the fingerprint update strategy, `doctor` compares `fingerprint.json` with the project's fingerprint and reports `FINGERPRINT_JSON_STALE` with the sources that changed, or `FINGERPRINT_GENERATION_FAILED`. `fingerprint create` stays.
  - `hot-updater db catalog preflight` and `db catalog rebuild` are removed. When `hot-updater.config.ts` sets `database`, `doctor` opens it once per run and checks every scope that has a catalog row or a release:
    - `RELEASE_CATALOG_STALE` is a catalog that differs from a rebuild from its releases;
    - `RELEASE_CATALOG_IDENTITY_MISSING` is a scope whose releases have no catalog row, which devices get 404 for. The row must be restored from backup;
    - `RELEASE_CATALOG_CHECK_FAILED` is a scope core cannot compile, reported beside the other scopes' results;
    - a database doctor cannot reach is the warning `RELEASE_CATALOGS_UNCHECKED`, never a failure.
  - `hot-updater bundle preflight` is removed. `bundle update --dry-run` takes the same options and validates the update and shows the projected catalog, without saving or asking.
  - `hot-updater bundle artifact delete` is removed. Deleting a release deletes its artifact record when no other release uses it, whether the CLI, the console, or the admin API deletes it.
    - Every patch to or from that artifact goes with it, so a device running the deleted bundle downloads its next update in full.
    - `bundle delete` says so, and its `--json` output names the artifact in `deletedArtifactId`.
    - Stored files stay until `storage prune`.
    - Artifact records that an earlier release candidate's `bundle delete` left behind show up in `doctor` as `UNREFERENCED_ARTIFACTS`. `doctor --fix` deletes them, and `storage prune` then reclaims their files.
  - `hot-updater patch` no longer takes the hidden `--bundle-id` and `--base-bundle-id` aliases. Use `--artifact-id` and `--base-artifact-id`.
  - `hot-updater keys export-public` no longer takes `-i, --input <path>`. It exports the configured signing key.
  - `hot-updater build:android` needs `EXPERIMENTAL`, like `build:ios`, `run:android`, and `run:ios`.

  `hot-updater doctor --fix` runs the repairs doctor can make itself:
  - it rebuilds stale release catalogs from their releases;
  - it deletes the artifact records no release uses;
  - it writes what `fingerprint create` writes, where it differs;
  - it writes what `keys export-public --yes` writes.

  It names every write, in the output and in `details.fixes`, and checks again.

  It skips native files that `expo prebuild` generates. It never removes a public key: an issue with more than one remedy, such as `ORPHAN_PUBLIC_KEY`, stays report-only. When it wrote a native file, it ends by asking for a native rebuild.

  `@hot-updater/protocol` exports `parseReleaseCatalog`, the check a client runs on a fetched release catalog, with `hasExpectedReleaseCatalogScope`, `ExpectedReleaseCatalogScope`, `MAX_RELEASE_CATALOG_WIRE_BYTES`, and `getUtf8ByteLength`. The React Native update client and doctor's server checks both run it.

  `@hot-updater/test-utils` exports `storeBundles`, which stores bundles with no release through the storage engine.

- f185d6d: Insights and API keys ship as their own packages: `@hot-updater/plugin-insights`, with `./server` and `./client`, and `@hot-updater/plugin-api-keys`, with `./server`. `@hot-updater/server` and `@hot-updater/react-native` depend on them: the server re-exports them from `@hot-updater/server/plugins/insights` and `@hot-updater/server/plugins/api-keys`, and the app SDK exports the Insights client from its root, so servers and apps install nothing more.
- f185d6d: The plugin authoring APIs move below the packages that run plugins, so a plugin package needs neither `@hot-updater/server` nor `@hot-updater/react-native` to build:
  - `@hot-updater/plugin-core` exports `definePlugin` and its types, the schema DSL, the typed database handle, the database errors, `isDatabaseBusyError`, `HotUpdaterConfigError`, and `CoreReads`, now an explicit interface of core's reads.
  - `@hot-updater/protocol` exports the client plugin contract: `defineClientPlugin` and its hook and context types. `@hot-updater/react-native` exports the same names as before.

- 4d15862: `@hot-updater/core` is renamed `@hot-updater/protocol`: the device-safe, zero-dependency package for what crosses a boundary, the formats and pure computations the app and the server share and the contracts between a host and its extensions on the device, such as the client plugin contract. `@hot-updater/plugin-core` is the kit that extends the server, with the adapter and server plugin contracts and their helpers: it runs wherever the server runs, and the app never imports it.
  - Import from `@hot-updater/protocol` where you imported `@hot-updater/core`. Every Hot Updater package that depended on `@hot-updater/core` depends on `@hot-updater/protocol` instead. `@hot-updater/core` stays on npm for 0.x.
  - `canonicalizeAppVersion` moves to `@hot-updater/protocol`, which bundles the version parsing it uses and has no dependencies. `@hot-updater/plugin-core` exports it as before.
  - `@hot-updater/react-native` no longer depends on `@hot-updater/plugin-core`: the app imports `@hot-updater/protocol` and the built-in Insights client, never `@hot-updater/plugin-core` or `@hot-updater/server`.
  - `@hot-updater/plugin-insights` takes `@hot-updater/plugin-core` as an optional peer dependency, which only its `./server` entry needs, and `@hot-updater/plugin-api-keys` as a peer dependency, so an app that installs `@hot-updater/react-native` no longer installs `@hot-updater/plugin-core`. A server gets it through `@hot-updater/server`.
  - Third-party server plugins and storage, build, and signing adapters import `@hot-updater/plugin-core` and list it in `peerDependencies`; client plugins do the same with `@hot-updater/protocol`. `@hot-updater/plugin-core` now also exports `addDistinct`, `countDistinct`, and `mergeDistinct`, so a plugin imports everything it needs from its root.
  - Client plugins import `defineClientPlugin` and its types from `@hot-updater/protocol`. `@hot-updater/react-native` still exports them for app code.
  - The `@hot-updater/react-native/plugins/insights` subpath is removed: import `insights` and its types from `@hot-updater/react-native`, as in `import { HotUpdater, insights } from "@hot-updater/react-native"`. Metro bundles the Insights client into every app, about 4 KB gzipped; it reports nothing until the app adds it to `plugins`. `hot-updater init` and the agent scaffold print that import, and `hot-updater doctor` looks for it.
  - `@hot-updater/protocol` exports the plugin host the SDK runs client plugins on, for any device SDK to reuse: `createPluginHost`, `pluginStorageKey`, `resolveBaseURL`, `HotUpdaterBaseURL`, and the `PluginHost*` types. `@hot-updater/react-native` has no subpaths, and `@hot-updater/test-utils/react-native` runs client plugins on protocol's host, without `@hot-updater/react-native` as a peer dependency.
  - `@hot-updater/cli-tools` adds `renderAppImports`, which groups the app's imports by module.
  - The `@hot-updater/plugin-core` root exports `definePlugin`, the schema DSL, the typed database handle, and the database errors.

- 61fcd51: `@hot-updater/server` is the runtime host: its root holds `createHotUpdater`, its types, the handlers and `toNodeHandler`, and its other entries are the built-in adapters (`./adapters/*`) and plugins (`./plugins/insights`, `./plugins/api-keys`). The storage engine, the database adapter kit, and core's schema move to `@hot-updater/plugin-core`, the kit adapters and plugins build on, and test code moves to `@hot-updater/test-utils`.
  - `@hot-updater/server/database`, `@hot-updater/server/node`, `@hot-updater/server/plugins`, and `@hot-updater/server/plugins/insights/testing` are removed:
    - Import from `@hot-updater/plugin-core` what you imported from `@hot-updater/server/database` or `@hot-updater/server/plugins`.
    - Import `toNodeHandler` from `@hot-updater/server`.
    - Import the Insights suites from `@hot-updater/test-utils`.
  - From `@hot-updater/server/db`:
    - `createMeasuredDatabase`, `MeasuredDatabase`, and `MeasuredDatabaseOptions` move to `@hot-updater/test-utils`.
    - `targetBaseCandidateKey` and `EngineSqlOptions` move to `@hot-updater/plugin-core`, beside `parseBaseCandidateKey`.
    - `settingsStatements` is private.
  - `createEngine` now has the signature `createEngine(database, { plugins, now })`. It takes a database as `createEngineDatabase` returns it, and returns `{ core, database(plugin), flush, dispose }`. rc.18's `createEngine({ adapter, schema, maxPageSize, verify, retry })` from `@hot-updater/server/database` is gone. A transaction's retries are the database's `retry` (`createEngineDatabase({ retry })`), and verify mode is `verifyAdapter(adapter)`.
  - These rc.18 names now exist in no package, because they are the storage engine's internals:
    - `aggregateBatchingModule`, `CheckIndex`, `checkSchemaFence`, `classifySqlError`, `CliFor`, `compareTuples`, `createDatabaseEngine`;
    - `DATABASE_MAX_MULTI_VALUES`, `DATABASE_MAX_QUERY_LIMIT`, `DatabaseEngine`, `DatabaseEngineOptions`, `DatabaseTestState`, `DatabaseValueError`;
    - `ENGINE_SCHEMA_KEY`, `ENGINE_SCHEMA_VERSION`, `InstanceFor`, `isMissingSchemaError`, `MAX_SHARDS`, `migrateSchema`, `normalizeStoredValue`;
    - `ReadRange`, `ResolvedReference`, `resolveSchema`, `SchemaModule`, `settingsStatements`, `SHARD_COLUMN`, `validateSchema`, `withSchemaFence`.
  - No package has an internal entry: `@hot-updater/plugin-core/internal`, `@hot-updater/plugin-insights/internal`, and `@hot-updater/plugin-api-keys/internal` are removed, and `@hot-updater/plugin-insights/testing` too. A package uses another only through its public API. `InsightsBadRequestError`, which Insights' API throws for an input it refuses, is exported from `@hot-updater/plugin-insights/server`.
  - `@hot-updater/plugin-core` exports `createEngine(database, { plugins, now })`, the storage engine as `createHotUpdater` runs it: core's tables and the plugins', the plugins' settings rows behind the schema fence, expired rows pruned during writes, and batched aggregates. `meterReads(database)` meters any database on the engine, a provider's included, for adapter cost analysis. `database.measureReads(read)` reports what a call read at the adapter and at the engine. Aggregate batching's compaction and flush reads during the call count.
  - An `EngineDatabase` takes an optional `retry`, which `createEngineDatabase` also takes: how a transaction that conflicts with another write runs again, with `onRetry` to observe each rerun. A store many writers contend on can take more attempts.
  - `MemoryAdapterOptions` keeps only `tablePrefix`.
  - `@hot-updater/plugin-core` also exports what an adapter, a provider's tooling, or a plugin outside it needs: `SETTINGS_TABLE`, `aggregateBatchingTables`, and `encodeKvKey` for setups and access policies; `createEngineSqlMigrator`, `createSettingsMigrator`, `sqlTableShapes`, and `quoteSql` for ORM adapters; `DATABASE_VERSION_COLUMN`, `rowKey`, `findPhysicalIndex`, and `findPhysicalColumn` for an adapter that is neither SQL nor key-value; `compareUtf8` and `isDatabaseJsonObject` for plugins; the types `verifyAdapter` returns and throws; and the option and tooling types of its public functions. `createEngineDatabase` takes `readSettings` for an adapter that reads stored settings itself.
  - `CoreSchema`, core's tables as `createEngine`'s `core` handle types them, is part of `@hot-updater/plugin-core`'s API: a change to core's schema releases `@hot-updater/plugin-core` and ships with the migration `schema.core` versions.
  - `@hot-updater/test-utils` uses the other packages only through their public API. `createMeasuredDatabase(adapter, plugins, { now, storage })` returns a promise of core, the plugins' APIs, their `clientAuth`, and `measureReads`, from `createHotUpdater` over `meterReads({ name, adapter: verifyAdapter(adapter) })`; `now` is the plugins' clock. `setupReadBudgetTestSuite` takes no `server`, and its `createAdapter` gets `SETTINGS_TABLE` among its `tables`. `createPluginTestHarness` and `setupAggregateBatchingTestSuite` run on `createEngine` and take no `engine`; the harness runs no retention passes. It also exports `createMemoryKeyValueStore`, the database fixtures, and the Insights suites, and `@hot-updater/test-utils/node` the SQL test executors and `createD1TestDatabase(db, statements)`, a D1 database over `node:sqlite`. `@hot-updater/server` and `@hot-updater/plugin-insights` are optional peer dependencies.
  - Published packages leave out specs and test helpers:
    - `@hot-updater/server` publishes `dist` only.
    - `@hot-updater/cloudflare`, `@hot-updater/supabase`, and `@hot-updater/react-native` leave their specs out of the source they ship.
    - `@hot-updater/react-native` also leaves out its Android unit tests.
    - `@hot-updater/cloudflare`'s D1 test database moves to `@hot-updater/test-utils/node`.
  - `@hot-updater/postgres` and `@hot-updater/console` import the storage engine kit and the plugin types from `@hot-updater/plugin-core`.

- Updated dependencies [c9cfed7]
- Updated dependencies [5ec6796]
- Updated dependencies [f185d6d]
- Updated dependencies [f185d6d]
- Updated dependencies [4d15862]
- Updated dependencies [61fcd51]
  - @hot-updater/protocol@1.0.0-rc.21
  - @hot-updater/plugin-insights@1.0.0-rc.21

## 1.0.0-rc.17

### Minor Changes

- d7f1688: Insights reporting moves out of the SDK core into a client plugin, and the core gains a plugin API. This is a breaking change in the release candidate with no compatibility layer, and it needs a new native app build: update the app and the server together.
  - **Client plugins:** `HotUpdater.init` and `HotUpdater.wrap` take `plugins`. A plugin, declared with `defineClientPlugin`, has a unique `id` and a `setup(context)` that runs once and returns hooks: `onAppReady` (the launch: `UNCHANGED` with the running bundle and Release, or `UPDATE_APPLIED`/`RECOVERED` with the transition, and on Android 11+ `previousProcessExit`, why the previous process exited), `onUpdateCheck` (a check that found nothing, a same-bundle Release adoption, or an available update), `onBundleDownloaded` (with `delivery`: `patch`, `manifest`, or `archive`, and `patchFallback`), and `onUpdateError`. Hooks only observe: the SDK never waits for one, a hook that throws or rejects is reported through `onError` or a console warning, and events after a launch reach plugins after that launch's `onAppReady`. The context has `fetch(path, init)` under `baseURL` with `requestHeaders` and `requestTimeout`, the install id, platform, app and SDK versions, `isDebugBuild`, bundle, channel, cohort, and fingerprint getters, `now()`, and `storage`, a persistent key-value store scoped to the plugin (values up to 64 KB).
  - **Update failures:** `onUpdateError` receives `{ stage, reason, resource?, httpStatus?, originCode?, transport?, previousProcessExit?, targetBundleId?, targetReleaseId?, channel, bundleId, releaseId, updateStrategy, cause }`. `stage` is `check`, `download` (transfer and verification), or `install` (patch, extract, move into place); `reason` is `network`, `http`, `invalid_response`, `hash_mismatch`, `signature`, `patch`, `extract`, `storage`, or `unknown`; `resource` is what was being fetched or applied (`catalog`, `artifact`, `manifest`, `file`, `patch`, or `archive`); `originCode` is a storage origin's error code such as `ExpiredToken`; and `transport` says why no response arrived. iOS and Android attach the classification to `updateBundle` rejections in `userInfo`, and `updateBundle` in native resolves with how the bundle arrived. A stale selection or a bundle in crash history is not a failure, and a catalog request answered `404` with `x-hot-updater-catalog: none` means the scope has no update yet, not a failure. On iOS, a download answered with an HTTP error status now rejects with `DOWNLOAD_FAILED` instead of failing verification as `SIGNATURE_VERIFICATION_FAILED`.
  - **Insights plugin:** import `insights` from `@hot-updater/react-native/plugins/insights` and pass it in `plugins`; apps without it send no Insights requests. `insights({ debug })` reports from debug builds only with `debug: true`. `setUser({ userId })` or `setUser(null)` on the plugin replaces `HotUpdater.setUser`; it works before `init`, and `username` is gone. The plugin sends `UNCHANGED` at most once per UTC day while the channel, app version, bundle, Release, and user stay the same; downloads, applies, and recoveries always send. After the server answers `POST /events` with `404`, as a server without `insights()` does, it sends nothing for the rest of that runtime and for 24 hours, then tries again. It reports `UPDATE_FAILED` at most once per UTC day for each stage, reason, and target bundle, under an event id derived from them, with the failure's details in `metadata.failure`; it skips checks that failed offline, drops a failure once a download or apply of the same target is reported, and drops the event quietly when a server answers `400`. `UPDATE_DOWNLOADED` carries `metadata.delivery` and `metadata.patchFallback`, and `RECOVERED` carries `metadata.previousProcessExit` on Android 11+. Retries are unchanged: up to three attempts for a network error, timeout, `429`, or `5xx`, under one event id.
  - **Removed from the core:** the `insights` option of `init` and `wrap`, `HotUpdater.setUser`, and the `SetUserParams` type. The native module drops `getUserId`, `getUsername`, and `setUser` and adds `getStorageItem` and `setStorageItem`.
  - **Install id:** `HotUpdater.getInstallId()` now reads an id stored outside device backups (Application Support with `isExcludedFromBackup` on iOS, `noBackupFilesDir` on Android), as is the plugin storage. The id is not carried over from earlier release candidates, so an updated app reports under a new install id.

### Patch Changes

- 2493974: Bundle downloads retry a transient failure on both platforms. Android's retry loop never ran, because each attempt returned its error instead of throwing it, and iOS had no retry. A manifest, file, or patch download that fails with a network error, a timeout, a body that ended early, or a `408`, `429`, or `5xx` answer is now tried up to three times in all, 1 and then 2 seconds apart. Another `4xx`, a TLS failure, a cancelled download, and a local storage failure are not retried, and the archive, which falls back to per-file downloads, is tried once. A failure that remains keeps its update-failure classification.
- b4124e7: Stop re-rendering the wrapped app on download progress updates. `HotUpdater.wrap` now subscribes to progress only inside the fallback component and the `onProgress` reporter.
- Updated dependencies [e696e69]
- Updated dependencies [1ddd5fc]
- Updated dependencies [9a6715f]
- Updated dependencies [530cca5]
  - @hot-updater/plugin-core@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- d482b13: Retry Insights reports, give each one an `eventId`, and keep debug builds out of production Insights.
  - **Retries:** a report that fails with a network error, a timeout, `429`, or a `5xx` is retried in the background, up to three attempts in all: about 1 s and then 2 s apart with jitter, or after the server's `Retry-After`, capped at 30 s. Each attempt keeps its own `requestTimeout`; any other status, such as `400`, is not retried. Startup, `onNotifyAppReady`, and `updateBundle()` still wait at most for a first attempt, never for a backoff. Reports leave one at a time in order, so a retried `UPDATE_APPLIED` cannot land after a later `UPDATE_DOWNLOADED`, and a warning is logged when a report is dropped.
  - **`eventId`:** every report carries a client-generated UUIDv7 `eventId`, the same on every attempt, so a server that deduplicates on it counts a retried report once. A server that rejects unknown payload keys answers `400` and the report is dropped, so upgrade `@hot-updater/server` with the SDK; an adapter that implements `POST /events` itself must accept or ignore the key.
  - **Debug builds:** when `__DEV__` is `true`, `HotUpdater.init` and `HotUpdater.wrap` send no Insights reports unless `insights: { debug: true }` is set. `insights: false` still turns reporting off everywhere, and `{ debug: true }` behaves like `true` in a release build.

- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [fe03f59]
- Updated dependencies [d482b13]
- Updated dependencies [2431c0a]
- Updated dependencies [ad00722]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [f6ffb68]
- Updated dependencies [c68e9f3]
- Updated dependencies [065c457]
- Updated dependencies [8a03eb2]
- Updated dependencies [aee193e]
- Updated dependencies [228b6c7]
- Updated dependencies [065c457]
- Updated dependencies [df31037]
  - @hot-updater/plugin-core@1.0.0-rc.16

## 1.0.0-rc.15

### Minor Changes

- f5fffea: Add atomic Release Insights aggregates, direct release-health and app-usage
  queries, and the redesigned Insights console without reconstructing metrics from
  raw event history.

### Patch Changes

- 333188a: Recover from an unverified OTA bundle that never reaches its first render after the app is killed. Persist native launch progress on iOS and Android and roll back on the next cold start even without a crash marker. Requires rebuilding the native app; terminating before first render counts as a failed launch.
- 79c3eea: Use the versioned manifest artifact protocol for every OTA install. Deploys
  publish a manifest, content-addressed files and one tar.br bulk transport. The
  native installer reuses byte-identical built-in assets and compares tar.br with
  the remaining transfer cost. Complete downloads without patches may additionally
  allow the signed TAR framing overhead to avoid request fanout. Failed archives
  fall back once to verified original files; failed patches recover per file.

  Remove `compressStrategy`, ZIP/gzip OTA extraction, format detection and archive
  strategy branches. Archive identity and bounds belong to the signed manifest;
  Bundle and provider rows stay manifest-based. The unreleased 1.0.0 schema and
  initial migrations now require manifest metadata directly.

  Validate complete descriptor sets before reuse, recheck cached target files,
  and retain hash-verified staging files across retries. Download remaining files
  with a fixed concurrency limit and report only network files in download progress.

  Allow concurrent Supabase deploys to upload the same shared content-addressed
  asset without failing on an already-existing object.

  Authenticate the versioned artifact endpoint. Preserve installed bundles across
  promotion failures and interrupted renames, and require durable metadata before
  activating an OTA. Remove manifestless launch and BUNDLE_ID compatibility paths,
  unused native progress fields, observers, and unused iOS task-state persistence.

- Updated dependencies [f5fffea]
- Updated dependencies [79c3eea]
  - @hot-updater/plugin-core@1.0.0-rc.15
  - @hot-updater/core@1.0.0-rc.15

## 1.0.0-rc.14

### Minor Changes

- 479c1e5: Report completed bundle downloads separately from applied updates. Persist the running bundle and pending selection, show Downloaded as waiting to apply, and keep Active, Downloaded, and Recovered totals visible above the activity chart tabs. Defer automatic No change reports until the update check finishes. Keep the unreleased 1.0.0 schema in its existing single initialization migration.

### Patch Changes

- Align all Hot Updater packages on 1.0.0-rc.14 for a coordinated release candidate. Future releases continue to use independent package versions.
- b23db5e: Drain queued iOS surface starts before recovery and prevent failed runtimes from
  starting surfaces or reporting readiness. Preserve fatal error handling when
  recovery cannot proceed and prevent delayed content events from verifying a
  crashing bundle. Serialize Android recovery decisions, publish complete crash
  markers before restarting, and preserve exception hooks in minified builds.
- Updated dependencies [479c1e5]
- Updated dependencies
- Updated dependencies [b23db5e]
  - @hot-updater/plugin-core@1.0.0-rc.14
  - @hot-updater/core@1.0.0-rc.14

## 1.0.0-rc.4

### Patch Changes

- 663d8e9: Finalize the unreleased v1 Insights contract with three event types: UPDATE_APPLIED, UNCHANGED, and RECOVERED. Same-file release selection reports UNCHANGED with null source bundle and update strategy while retaining release IDs. Remove RELEASE_ADOPTED from SDK payloads, server ingestion, database validators, and initial v1 schemas. No compatibility alias is accepted.

  Replace adopted outcomes and counters with unchanged in the Insights query API. Refresh all v1 SDK and infrastructure packages together; existing prerelease development databases require their obsolete event rows and constraints to be updated before using this contract.

- Updated dependencies [663d8e9]
  - @hot-updater/plugin-core@1.0.0-rc.3

## 1.0.0-rc.3

### Patch Changes

- f48521a: Align the console ID, `HotUpdater.getBundleId()`, update-check results, completion callbacks, and `bundle list/show` with the selected update identity so promotions sharing an artifact remain distinguishable. The getter can reflect a staged update before reload. Remove the prerelease `getReleaseId()` getter, keep artifact and crash identities unchanged, and move Artifact IDs into Advanced diagnostics. `bundle list --json` returns the internal rows, and `bundle show` accepts the console ID. Use `HotUpdater.getManifest().bundleId` for BugSnag sourcemap matching.
- Updated dependencies [51300d4]
- Updated dependencies [590ca70]
- Updated dependencies [a837c71]
  - @hot-updater/plugin-core@1.0.0-rc.2

## 1.0.0-rc.2

### Minor Changes

- 6d0cdc7: Rename the built-in Analytics domain to Insights across the database model,
  server provider and HTTP query route, React Native option and transport,
  Console route and UI, and provider contracts. This is a breaking pre-release
  rename with no compatibility aliases; use `database.models.insights`,
  `createInsightsProvider`, `/bundles/:id/events/insights`, and `insights`.

  Enable React Native Insights reporting by default for both `HotUpdater.init`
  and `HotUpdater.wrap`. Set `insights: false` to opt out.

### Patch Changes

- daacef2: Normalize an omitted native fingerprint constant to `null` so app-version analytics events keep the required payload field.
- Updated dependencies [6d0cdc7]
- Updated dependencies [8145d48]
  - @hot-updater/plugin-core@1.0.0-rc.1

## 1.0.0-rc.1

### Patch Changes

- eafb30c: Keep `HotUpdater.getMinBundleId()` as the public build-time bundle floor API.

## 1.0.0-rc.0

### Major Changes

- adb0e40: Release HotUpdater 1.0 with the Release Catalog architecture.

### Minor Changes

- a9ffb2a: Require R2 S3 credentials, drop Wrangler `r2Storage` and Android `stringResourcePaths`. Doctor only targets infrastructure generation 1.0.0. Channel, fingerprint, and signing keys live in AndroidManifest.xml.
- 5a2e1cd: Separate immutable Bundle artifacts from mutable Release policy and compile
  policy changes ahead of time into deterministic Release catalogs.
  Database plugins now expose Release and catalog models plus atomic Release
  revision/catalog generation expectations, and no longer expose provider update
  decision queries.

  Add canonical v2 Release-catalog and Bundle-artifact routes, short-lived
  authenticated shared caching, a v1-only device protocol boundary, Release
  management commands, catalog preflight/rebuild tooling, and a familiar Bundle
  management view backed by Releases. The Console keeps Bundle content, delivery settings,
  promote, and download actions in one workflow while Release identity stays
  secondary. Deploy and promote create Releases; rollback disables the current
  Release so clients select the previous compatible enabled Release or the
  built-in app. Rollout, targeting, enablement, and messages mutate Releases
  while patch, manifest, signing, and storage behavior remain Bundle-keyed.
  Release IDs are canonical UUIDv7 values. Console shadcn primitives now use Base
  UI instead of Radix while preserving the existing management flow and visual
  density.

  React Native clients select desired Releases locally, persist authority/scope
  generation high-water and full Release/Bundle receipts, support same-Bundle
  adoption and authenticated BUILTIN fallback, and use generation/context CAS so
  stale artifact work cannot commit. New catalogs retain an 11-artifact update
  frontier plus the complete compatible enabled rollback spine, so rollback keeps
  v0 predecessor semantics even for old active clients. The 256 KiB catalog cap
  remains atomic: an oversized history rejects the Release mutation instead of
  silently truncating rollback candidates. Analytics events now carry directional
  Release identity alongside Bundle identity.

  Migrate SQL, DynamoDB, D1, Firestore, Supabase, MongoDB, Drizzle, Kysely,
  Prisma, Standalone, mock, and in-memory implementations to schema `1.0.0`.
  Managed AWS and Cloudflare deployments place Release catalogs behind their
  supported pre-origin cache. Firebase and Supabase use their direct Function
  URLs as supported origin-only modes and report Function invocations separately
  from database catalog reads.

- e2455c5: Remove user-managed Catalog authority from configuration, generated provider
  environments, deployment output, and public React Native update state. Catalogs
  receive an opaque identity on their first atomic commit and preserve it across
  updates, rebuilds, and tombstones. CLI and server share the persisted identity
  without configuration. Native stale-generation and unexpected-Catalog guards
  remain in place.

  This changes the unreleased v1 database schema and internal JS/native protocol
  together. Catalog rows are part of persistent history and must be included in
  backups; a missing row with retained Releases cannot be regenerated safely.

- ebe1f64: Add Analytics as a built-in `createHotUpdater` domain backed directly by the
  official `database.models.analytics` port. Event ingestion, bounded aggregation,
  installation search, HTTP routes, and Console views now live with the server;
  there is no Analytics plugin, provider override, universal component schema, or
  separate `@hot-updater/analytics` package.

  Runtime Analytics ingestion and query routes are always available. The former
  server-side `analytics` and `routes` options are removed.

  Database providers own the physical `bundle_events` table through the shared
  database contract and schema version.
  Event ingestion lives on `handlers.client`; queries live on
  `handlers.admin` and rely on the framework middleware protecting that mount.

  React Native clients can enable automatic OTA transition and Release adoption
  reporting by setting `analytics: true` in either `HotUpdater.init` or
  `HotUpdater.wrap`. Omitting the option or setting it to `false` sends no events.
  App-ready transitions retain stable installation and optional user identity
  across launches, and analytics delivery failures remain warning-only so they
  never block application startup.

- c8e24cd: Make Hot Updater v1 infrastructure a clean generation boundary. Managed init
  now rejects selected v0 compute resources before mutation. Supabase tables and
  RPCs plus Firebase collections and Functions use fixed v1 namespaces, allowing
  v0 and v1 to coexist in one project while doctor identifies missing generation
  markers and gives the parallel-cutover remediation.

  AWS fresh installs use v1 Lambda and DynamoDB names plus a Lambda-scoped v1
  signing-key path. S3 buckets can be shared across generations: init no longer
  treats a matching bucket origin as CloudFront ownership, creates a new
  distribution by default, and only updates the exact saved distribution after
  its generation check passes.

  Remove the v0 app-version and fingerprint HTTP routes, the legacy SDK-version
  header contract, CDN forwarding and cache paths for those routes, and managed
  provider Release Catalog backfills. Existing v0 native binaries must remain on
  their unchanged v0 endpoint; new v1 native builds use the unversioned catalog
  and artifact routes on fresh v1 infrastructure.

  Normalize managed provider base URLs to their public deployment roots. AWS,
  Cloudflare, and Firebase now serve `/version`, `/release-catalogs/*`,
  `/artifacts/*`, and `/events` directly; Supabase retains only its
  provider-owned Edge Function prefix. Client routes do not carry a library or
  protocol version prefix because incompatible generations use a fresh base URL.

- 3b367e7: Make `baseURL` the only React Native network source. Remove the `resolver` and
  client-side `authorityId` options, `HotUpdaterResolver`, its public
  parameter/result helper types, and `createDefaultResolver`. Custom GraphQL,
  RPC, and other backends must expose the v1 HTTP protocol through an adapter or
  proxy and pass that endpoint as `baseURL`.

  Report a one-time `console.error` when an app configures both `HotUpdater.init`
  and `HotUpdater.wrap`. Use `init + checkForUpdate` for custom or manual update
  flows, or use `wrap` for the automatic HOC flow; do not combine them.

  Remove authority from the public Release Catalog client paths. Catalog
  identity is managed automatically in persistence, while the
  client fetches `/release-catalogs/app-version/:platform/:channelKey/:appVersion`
  or `/release-catalogs/fingerprint/:platform/:channelKey/:fingerprintHash`.

- a9ffb2a: Remove leftover v0 aliases that are not field compatibility. `HotUpdater.wrap({ updateMode: "manual" })` throws, findMany accepts only `orderBy`, and Supabase plugins require `supabaseServiceRoleKey`. Managed init still detects leftover `supabaseAnonKey` so skipped v0 configs fail closed.
- f5f7de7: Move the Expo config plugin from `@hot-updater/react-native` to
  `@hot-updater/expo`. Configure Expo apps with `@hot-updater/expo` in the
  `plugins` array of `app.json` or `app.config.js`.

### Patch Changes

- 19b7e67: Reject incomplete manifest-driven bundles before installing or launching them.
- dd659b5: Handle standard trailing slashes on Android archive directory entries without treating them as malicious paths.
- e69c128: Preserve nested iOS bundle paths when installing and resolving cached updates.
- 3b367e7: Split the self-hosted HTTP runtime into mount-relative
  `handlers.client` and `handlers.admin` surfaces. Admin authentication now
  belongs entirely to framework middleware, mounting the admin handler is the
  explicit opt-in, and admin responses are marked private and non-cacheable.

  Move the canonical admin root from `/hot-updater/api` to
  `/hot-updater/admin`. `standaloneRepository.baseUrl` now points directly to
  that root and sends mount-relative Bundle, Release, Release Catalog, Channel,
  and database-commit requests. Managed runtimes mount only the client handler.

  Remove `features`, including `features.bundles`, `features.updateCheck`, and
  `features.clientAccessKeys`, plus Analytics `queryAccess`. The required
  top-level `clientAccess` policy now selects public or API-key authenticated
  client routes. The client handler always owns update routes and Analytics
  ingestion, while Analytics queries move to the admin surface. React Native
  clients independently opt into automatic transition reporting.
  `toNodeHandler` now accepts one handler function. React Native keeps the same
  client `baseURL` and resolves handler-relative storage paths against it,
  removing the server's `basePath` option. Client authentication uses `x-api-key`,
  not an admin bearer token.

  Resolve Expo fingerprint mode from the target app's dependencies so bare React
  Native fingerprints stay stable across monorepo and isolated installs.

- b56a75a: Fix Android TAR extraction for long paths stored in POSIX PAX headers.
- Updated dependencies [3b367e7]
- Updated dependencies [b424d47]
- Updated dependencies [9650748]
- Updated dependencies [88c163a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [5a2e1cd]
- Updated dependencies [adb0e40]
- Updated dependencies [e2455c5]
- Updated dependencies [25af6ef]
- Updated dependencies [c355c26]
- Updated dependencies [7ec1a46]
- Updated dependencies [a9ffb2a]
  - @hot-updater/plugin-core@1.0.0-rc.0
  - @hot-updater/core@1.0.0-rc.0

## 0.36.0

### Patch Changes

- Updated dependencies [9759e8a]
  - @hot-updater/cli-tools@0.36.0
  - @hot-updater/plugin-core@0.36.0
  - @hot-updater/core@0.36.0
  - @hot-updater/js@0.36.0

## 0.35.12

### Patch Changes

- Updated dependencies [fd30452]
- Updated dependencies [6e8b32e]
  - @hot-updater/cli-tools@0.35.12
  - @hot-updater/js@0.35.12
  - @hot-updater/plugin-core@0.35.12
  - @hot-updater/core@0.35.12

## 0.35.11

### Patch Changes

- Updated dependencies [1a3a621]
  - @hot-updater/plugin-core@0.35.11
  - @hot-updater/cli-tools@0.35.11
  - @hot-updater/core@0.35.11
  - @hot-updater/js@0.35.11

## 0.35.10

### Patch Changes

- Updated dependencies [ce8d254]
  - @hot-updater/plugin-core@0.35.10
  - @hot-updater/cli-tools@0.35.10
  - @hot-updater/core@0.35.10
  - @hot-updater/js@0.35.10

## 0.35.9

### Patch Changes

- Updated dependencies [8688b1a]
- Updated dependencies [f9bb26d]
  - @hot-updater/cli-tools@0.35.9
  - @hot-updater/core@0.35.9
  - @hot-updater/js@0.35.9
  - @hot-updater/plugin-core@0.35.9

## 0.35.8

### Patch Changes

- 5eccd71: Serialize iOS old-architecture bridge teardown before reloading.
- Updated dependencies [4f9fab2]
  - @hot-updater/cli-tools@0.35.8
  - @hot-updater/core@0.35.8
  - @hot-updater/js@0.35.8
  - @hot-updater/plugin-core@0.35.8

## 0.35.7

### Patch Changes

- f166881: Preserve brotli decoder when Android minification is actived
  - @hot-updater/cli-tools@0.35.7
  - @hot-updater/core@0.35.7
  - @hot-updater/js@0.35.7
  - @hot-updater/plugin-core@0.35.7

## 0.35.6

### Patch Changes

- ae255f8: fix(android): run manifest-driven bundle installation on the I/O dispatcher
  - @hot-updater/cli-tools@0.35.6
  - @hot-updater/core@0.35.6
  - @hot-updater/js@0.35.6
  - @hot-updater/plugin-core@0.35.6

## 0.35.5

### Patch Changes

- 7c12f39: fix(android): ensure BsdiffPatch.apply runs on Dispatchers.IO to prevent ANR
  - @hot-updater/cli-tools@0.35.5
  - @hot-updater/core@0.35.5
  - @hot-updater/js@0.35.5
  - @hot-updater/plugin-core@0.35.5

## 0.35.4

### Patch Changes

- 7cacd77: fix(react-native): coalesce progress store notifications
  - @hot-updater/cli-tools@0.35.4
  - @hot-updater/core@0.35.4
  - @hot-updater/js@0.35.4
  - @hot-updater/plugin-core@0.35.4

## 0.35.3

### Patch Changes

- @hot-updater/cli-tools@0.35.3
- @hot-updater/core@0.35.3
- @hot-updater/js@0.35.3
- @hot-updater/plugin-core@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/cli-tools@0.35.2
- @hot-updater/core@0.35.2
- @hot-updater/js@0.35.2
- @hot-updater/plugin-core@0.35.2

## 0.35.1

### Patch Changes

- 8b91835: Fix the Expo config plugin to read EAS private key secret files from the `HOT_UPDATER_PRIVATE_KEY` environment variable.
  - @hot-updater/cli-tools@0.35.1
  - @hot-updater/core@0.35.1
  - @hot-updater/js@0.35.1
  - @hot-updater/plugin-core@0.35.1

## 0.35.0

### Patch Changes

- @hot-updater/cli-tools@0.35.0
- @hot-updater/core@0.35.0
- @hot-updater/js@0.35.0
- @hot-updater/plugin-core@0.35.0

## 0.34.0

### Minor Changes

- 95e0119: feat(react-native): add native programmatic configuration for brownfield apps

  Add `HotUpdater.configure(...)` on Android (`newarch`/`oldarch`) and iOS so brownfield / prebuilt-framework hosts can supply `fingerprintHash`, `publicKey`, and `channel` at runtime instead of relying on the host app's `AndroidManifest`/`strings.xml` or `Info.plist`, which the RN module cannot control when shipped as an AAR/XCFramework.

  It also adds an optional `isolationKey` override. The default OTA storage isolation key embeds the host app version, so every native release invalidates the OTA cache and falls back to the binary-embedded bundle. A stable, version-independent key (e.g. keyed by fingerprint + channel) keeps downloaded updates across host app version bumps.

  All overrides are opt-in and default to `null`/unset, so existing manifest/`Info.plist`-driven setups are unaffected.

### Patch Changes

- Updated dependencies [088f6c1]
- Updated dependencies [7244b65]
  - @hot-updater/plugin-core@0.34.0
  - @hot-updater/core@0.34.0
  - @hot-updater/cli-tools@0.34.0
  - @hot-updater/js@0.34.0

## 0.33.2

### Patch Changes

- @hot-updater/cli-tools@0.33.2
- @hot-updater/core@0.33.2
- @hot-updater/js@0.33.2
- @hot-updater/plugin-core@0.33.2

## 0.33.1

### Patch Changes

- Updated dependencies [a5c4467]
  - @hot-updater/plugin-core@0.33.1
  - @hot-updater/cli-tools@0.33.1
  - @hot-updater/core@0.33.1
  - @hot-updater/js@0.33.1

## 0.33.0

### Patch Changes

- 4f7c0c4: Relocate the bundled Android Brotli decoder to avoid duplicate classes with apps that depend on `org.brotli:dec`.
- Updated dependencies [070a86f]
- Updated dependencies [e914f56]
  - @hot-updater/cli-tools@0.33.0
  - @hot-updater/plugin-core@0.33.0
  - @hot-updater/core@0.33.0
  - @hot-updater/js@0.33.0

## 0.32.0

### Patch Changes

- 499e139: Harden self-hosted bundle management and native bundle extraction.

  Bundle management routes are now disabled by default and require an
  explicit `routes.bundles: true` opt-in when enabled. Protect those routes with
  framework middleware or an equivalent reverse-proxy/auth layer. Bundle list
  requests also validate `limit` against a bounded range.

  Android and iOS bundle extraction now reject unsafe archive entries and
  manifest asset paths before writing or reusing files.

- Updated dependencies [4e6d2ec]
  - @hot-updater/cli-tools@0.32.0
  - @hot-updater/plugin-core@0.32.0
  - @hot-updater/core@0.32.0
  - @hot-updater/js@0.32.0

## 0.31.4

### Patch Changes

- f74c6f4: fix(android): mark channel string non-translatable
  - @hot-updater/cli-tools@0.31.4
  - @hot-updater/core@0.31.4
  - @hot-updater/js@0.31.4
  - @hot-updater/plugin-core@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/cli-tools@0.31.3
- @hot-updater/core@0.31.3
- @hot-updater/js@0.31.3
- @hot-updater/plugin-core@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/cli-tools@0.31.2
- @hot-updater/core@0.31.2
- @hot-updater/js@0.31.2
- @hot-updater/plugin-core@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/cli-tools@0.31.1
- @hot-updater/core@0.31.1
- @hot-updater/js@0.31.1
- @hot-updater/plugin-core@0.31.1

## 0.31.0

### Minor Changes

- 5b0a0f5: Add signed manifest-based diff update support across deploy, server, provider storage, console tooling, and React Native runtime.
- 5b0a0f5: Add Hermes bundle patch metadata and runtime BSDIFF patch application support.

### Patch Changes

- e975b3f: chore(react-native): deprecated wrap updateMode
- 5b0a0f5: feat: add internal files directory retrieval in FileManagerService
- Updated dependencies [5b0a0f5]
- Updated dependencies [5b0a0f5]
  - @hot-updater/core@0.31.0
  - @hot-updater/cli-tools@0.31.0
  - @hot-updater/js@0.31.0
  - @hot-updater/plugin-core@0.31.0

## 0.30.12

### Patch Changes

- 1498fe3: feat(react-native): support dynamic `baseURL` resolvers for `HotUpdater.init`
  and `HotUpdater.wrap`

  `baseURL` can now be a string or a function returning a string or promise. The
  default resolver calls the function before each update check so apps can resolve
  the update server URL at runtime.
  - @hot-updater/cli-tools@0.30.12
  - @hot-updater/core@0.30.12
  - @hot-updater/js@0.30.12
  - @hot-updater/plugin-core@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/cli-tools@0.30.11
- @hot-updater/core@0.30.11
- @hot-updater/js@0.30.11
- @hot-updater/plugin-core@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/cli-tools@0.30.10
- @hot-updater/core@0.30.10
- @hot-updater/js@0.30.10
- @hot-updater/plugin-core@0.30.10

## 0.30.9

### Patch Changes

- e10d15f: fix(react-native): HotUpdater.init type
  - @hot-updater/cli-tools@0.30.9
  - @hot-updater/core@0.30.9
  - @hot-updater/js@0.30.9
  - @hot-updater/plugin-core@0.30.9

## 0.30.8

### Patch Changes

- Updated dependencies [6019156]
  - @hot-updater/cli-tools@0.30.8
  - @hot-updater/plugin-core@0.30.8
  - @hot-updater/core@0.30.8
  - @hot-updater/js@0.30.8

## 0.30.7

### Patch Changes

- f22ab70: Prevent duplicate progress events from notifying the React Native store when
  the computed update state has not changed.
- 03fd179: Run the `hot-updater` CLI from native ESM on Node 20 so TypeScript config
  files load through ESM import conditions.

  Require Node.js 20.19.0 or newer for the CLI package surface.

  Run the `hot-updater` CLI bin from the native ESM entrypoint and stop emitting
  a CommonJS build for the CLI entry.

  Bump the `hot-updater` CLI package's vulnerable `kysely` and
  `fast-xml-parser` dependency entries to patched versions without pnpm
  overrides.

- Updated dependencies [03fd179]
  - @hot-updater/cli-tools@0.30.7
  - @hot-updater/core@0.30.7
  - @hot-updater/js@0.30.7
  - @hot-updater/plugin-core@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/cli-tools@0.30.6
- @hot-updater/core@0.30.6
- @hot-updater/js@0.30.6
- @hot-updater/plugin-core@0.30.6

## 0.30.5

### Patch Changes

- 6e2892f: fix(android): export resetChannel in old arch
  - @hot-updater/cli-tools@0.30.5
  - @hot-updater/core@0.30.5
  - @hot-updater/js@0.30.5
  - @hot-updater/plugin-core@0.30.5

## 0.30.4

### Patch Changes

- b2db3ca: fix(react-native): always delegate resetChannel to native
  - @hot-updater/cli-tools@0.30.4
  - @hot-updater/core@0.30.4
  - @hot-updater/js@0.30.4
  - @hot-updater/plugin-core@0.30.4

## 0.30.3

### Patch Changes

- 2f32e43: feat: add internal files directory retrieval in FileManagerService
  - @hot-updater/cli-tools@0.30.3
  - @hot-updater/core@0.30.3
  - @hot-updater/js@0.30.3
  - @hot-updater/plugin-core@0.30.3

## 0.30.2

### Patch Changes

- 763d2b2: fix(native): launched bundle identity reporting
  - @hot-updater/cli-tools@0.30.2
  - @hot-updater/core@0.30.2
  - @hot-updater/js@0.30.2
  - @hot-updater/plugin-core@0.30.2

## 0.30.1

### Patch Changes

- @hot-updater/cli-tools@0.30.1
- @hot-updater/core@0.30.1
- @hot-updater/js@0.30.1
- @hot-updater/plugin-core@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/core@0.30.0
  - @hot-updater/cli-tools@0.30.0
  - @hot-updater/js@0.30.0
  - @hot-updater/plugin-core@0.30.0

## 0.29.8

### Patch Changes

- @hot-updater/cli-tools@0.29.8
- @hot-updater/core@0.29.8
- @hot-updater/js@0.29.8
- @hot-updater/plugin-core@0.29.8

## 0.29.7

### Patch Changes

- 8301941: fix(android): handle downloads without content length
  - @hot-updater/cli-tools@0.29.7
  - @hot-updater/core@0.29.7
  - @hot-updater/js@0.29.7
  - @hot-updater/plugin-core@0.29.7

## 0.29.6

### Patch Changes

- Updated dependencies [80cce61]
  - @hot-updater/cli-tools@0.29.6
  - @hot-updater/core@0.29.6
  - @hot-updater/js@0.29.6
  - @hot-updater/plugin-core@0.29.6

## 0.29.5

### Patch Changes

- b653286: fix(ios): avoid false invalid zip errors during bundle extraction
- Updated dependencies [52208f4]
  - @hot-updater/plugin-core@0.29.5
  - @hot-updater/cli-tools@0.29.5
  - @hot-updater/core@0.29.5
  - @hot-updater/js@0.29.5

## 0.29.4

### Patch Changes

- aa96e1a: fix(android): oldarch sync methods crash with WritableNativeMap/Array return types
  - @hot-updater/cli-tools@0.29.4
  - @hot-updater/core@0.29.4
  - @hot-updater/js@0.29.4
  - @hot-updater/plugin-core@0.29.4

## 0.29.3

### Patch Changes

- b4b2078: fix(ios): improve archive validation and download persistence
- b4b2078: fix(react-native): stream ios bundle extraction work after download
- Updated dependencies [d1ffb83]
  - @hot-updater/plugin-core@0.29.3
  - @hot-updater/cli-tools@0.29.3
  - @hot-updater/core@0.29.3
  - @hot-updater/js@0.29.3

## 0.29.2

### Patch Changes

- Updated dependencies [2a1bc80]
  - @hot-updater/cli-tools@0.29.2
  - @hot-updater/core@0.29.2
  - @hot-updater/js@0.29.2
  - @hot-updater/plugin-core@0.29.2

## 0.29.1

### Patch Changes

- @hot-updater/cli-tools@0.29.1
- @hot-updater/core@0.29.1
- @hot-updater/js@0.29.1
- @hot-updater/plugin-core@0.29.1

## 0.29.0

### Minor Changes

- a935992: feat: Rollout feature with control from 1% to 100%

### Patch Changes

- d0fe908: fix(console): rebuild copied bundles with fresh uuidv7 ids
- Updated dependencies [a935992]
- Updated dependencies [d0fe908]
  - @hot-updater/plugin-core@0.29.0
  - @hot-updater/cli-tools@0.29.0
  - @hot-updater/core@0.29.0
  - @hot-updater/js@0.29.0

## 0.28.0

### Minor Changes

- 09e3217: fix(react-native): improve rollback recovery

### Patch Changes

- @hot-updater/cli-tools@0.28.0
- @hot-updater/core@0.28.0
- @hot-updater/js@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/cli-tools@0.27.1
- @hot-updater/core@0.27.1
- @hot-updater/js@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/cli-tools@0.27.0
  - @hot-updater/core@0.27.0
  - @hot-updater/js@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/cli-tools@0.26.2
- @hot-updater/core@0.26.2
- @hot-updater/js@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- 041236c: fix(android): use \_jsBundleLoader backing field for Expo SDK 55+ compatibility
  - @hot-updater/cli-tools@0.26.1
  - @hot-updater/core@0.26.1
  - @hot-updater/js@0.26.1
  - @hot-updater/plugin-core@0.26.1

## 0.26.0

### Minor Changes

- c43a01d: feat(react-native): runtime channel switch

### Patch Changes

- @hot-updater/cli-tools@0.26.0
- @hot-updater/core@0.26.0
- @hot-updater/js@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/cli-tools@0.25.14
- @hot-updater/core@0.25.14
- @hot-updater/js@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/cli-tools@0.25.13
- @hot-updater/core@0.25.13
- @hot-updater/js@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/cli-tools@0.25.12
- @hot-updater/core@0.25.12
- @hot-updater/js@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- 70f3057: Add namespace fallback for string resource lookup
  - @hot-updater/cli-tools@0.25.11
  - @hot-updater/core@0.25.11
  - @hot-updater/js@0.25.11
  - @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- Updated dependencies [90f9610]
- Updated dependencies [03c5adc]
  - @hot-updater/cli-tools@0.25.10
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/core@0.25.10
  - @hot-updater/js@0.25.10

## 0.25.9

### Patch Changes

- bd288a8: fix(android): brotil embed android for vulnerability
- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9
  - @hot-updater/cli-tools@0.25.9
  - @hot-updater/core@0.25.9
  - @hot-updater/js@0.25.9

## 0.25.8

### Patch Changes

- e7d3ffc: Add `bundle` parameter for XCFramework brownfield support on iOS
  - @hot-updater/cli-tools@0.25.8
  - @hot-updater/core@0.25.8
  - @hot-updater/js@0.25.8
  - @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- 2922917: fix(iOS): Download progress percentage not displayed on iOS during OTA updates
- 17bc46a: feat(react-native): add brownfield support via HotUpdater.setReactHost()
  - @hot-updater/cli-tools@0.25.7
  - @hot-updater/core@0.25.7
  - @hot-updater/js@0.25.7
  - @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/cli-tools@0.25.6
- @hot-updater/core@0.25.6
- @hot-updater/js@0.25.6
- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/cli-tools@0.25.5
- @hot-updater/core@0.25.5
- @hot-updater/js@0.25.5
- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- Updated dependencies [8c83ff2]
  - @hot-updater/cli-tools@0.25.4
  - @hot-updater/core@0.25.4
  - @hot-updater/js@0.25.4
  - @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/cli-tools@0.25.3
- @hot-updater/core@0.25.3
- @hot-updater/js@0.25.3
- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- 2c22c41: feat(expo): support bundle signing for eas build
  - @hot-updater/cli-tools@0.25.2
  - @hot-updater/core@0.25.2
  - @hot-updater/js@0.25.2
  - @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- 820c276: fix(native): without request HEAD
  - @hot-updater/cli-tools@0.25.1
  - @hot-updater/core@0.25.1
  - @hot-updater/js@0.25.1
  - @hot-updater/plugin-core@0.25.1

## 0.25.0

### Minor Changes

- d22b48a: feat(expo): expo 'use dom' correct ota update

### Patch Changes

- @hot-updater/cli-tools@0.25.0
- @hot-updater/core@0.25.0
- @hot-updater/js@0.25.0
- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/cli-tools@0.24.7
  - @hot-updater/core@0.24.7
  - @hot-updater/js@0.24.7
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- Updated dependencies [9d7b6af]
  - @hot-updater/cli-tools@0.24.6
  - @hot-updater/core@0.24.6
  - @hot-updater/js@0.24.6
  - @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- 93d3372: Use cachesDirectory on tvOS
  - @hot-updater/cli-tools@0.24.5
  - @hot-updater/core@0.24.5
  - @hot-updater/js@0.24.5
  - @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4
  - @hot-updater/cli-tools@0.24.4
  - @hot-updater/core@0.24.4
  - @hot-updater/js@0.24.4

## 0.24.3

### Patch Changes

- bbe71f7: Add tvOS support to HotUpdater
  - @hot-updater/cli-tools@0.24.3
  - @hot-updater/core@0.24.3
  - @hot-updater/js@0.24.3
  - @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- 5a46549: fix(native): background update
  - @hot-updater/cli-tools@0.24.2
  - @hot-updater/core@0.24.2
  - @hot-updater/js@0.24.2
  - @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- fe78d4f: feat(react-native): wrap with resolver
  - @hot-updater/cli-tools@0.24.1
  - @hot-updater/core@0.24.1
  - @hot-updater/js@0.24.1
  - @hot-updater/plugin-core@0.24.1

## 0.24.0

### Minor Changes

- 753208b: feat(native): notifyAppReady for auto rollback (invalid bundle)
- c51239c: fix(ios): getMinBundleId timezone issue

### Patch Changes

- @hot-updater/cli-tools@0.24.0
- @hot-updater/core@0.24.0
- @hot-updater/js@0.24.0
- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- 7fa9a20: feat(expo): bundle-signing supports cng plugin
  - @hot-updater/cli-tools@0.23.1
  - @hot-updater/core@0.23.1
  - @hot-updater/js@0.23.1
  - @hot-updater/plugin-core@0.23.1

## 0.23.0

### Minor Changes

- e41fb6b: feat: add bundle signing for cryptographic OTA verification

### Patch Changes

- Updated dependencies [e41fb6b]
  - @hot-updater/core@0.23.0
  - @hot-updater/js@0.23.0
  - @hot-updater/plugin-core@0.23.0
  - @hot-updater/cli-tools@0.23.0

## 0.22.2

### Patch Changes

- 82636ea: fix(expo): expo plugin transformer not found
  - hot-updater@0.22.2
  - @hot-updater/cli-tools@0.22.2
  - @hot-updater/core@0.22.2
  - @hot-updater/js@0.22.2
  - @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- hot-updater@0.22.1
- @hot-updater/cli-tools@0.22.1
- @hot-updater/core@0.22.1
- @hot-updater/js@0.22.1
- @hot-updater/plugin-core@0.22.1

## 0.22.0

### Patch Changes

- hot-updater@0.22.0
- @hot-updater/cli-tools@0.22.0
- @hot-updater/core@0.22.0
- @hot-updater/js@0.22.0
- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- @hot-updater/cli-tools@0.21.15
- hot-updater@0.21.15
- @hot-updater/js@0.21.15
- @hot-updater/plugin-core@0.21.15
- @hot-updater/core@0.21.15

## 0.21.14

### Patch Changes

- 0b0152a: fix(ios): implement CustomNSError protocol for better error reporting…
  - hot-updater@0.21.14
  - @hot-updater/cli-tools@0.21.14
  - @hot-updater/core@0.21.14
  - @hot-updater/js@0.21.14
  - @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- a6bda2b: refactor(expo): supports testcase RN82
- Updated dependencies [44f4e95]
  - hot-updater@0.21.13
  - @hot-updater/cli-tools@0.21.13
  - @hot-updater/core@0.21.13
  - @hot-updater/js@0.21.13
  - @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- Updated dependencies [56e849b]
- Updated dependencies [5c4b98e]
  - hot-updater@0.21.12
  - @hot-updater/plugin-core@0.21.12
  - @hot-updater/cli-tools@0.21.12
  - @hot-updater/core@0.21.12
  - @hot-updater/js@0.21.12

## 0.21.11

### Patch Changes

- e2b67d7: fix(cli-tools): esm only package bundle
- Updated dependencies [d6c3a65]
- Updated dependencies [e2b67d7]
- Updated dependencies [2905e47]
  - @hot-updater/cli-tools@0.21.11
  - @hot-updater/core@0.21.11
  - hot-updater@0.21.11
  - @hot-updater/js@0.21.11
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- @hot-updater/cli-tools@0.21.10
- hot-updater@0.21.10
- @hot-updater/js@0.21.10
- @hot-updater/plugin-core@0.21.10
- @hot-updater/core@0.21.10

## 0.21.9

### Patch Changes

- Updated dependencies [396ae54]
- Updated dependencies [aa399a6]
  - hot-updater@0.21.9
  - @hot-updater/plugin-core@0.21.9
  - @hot-updater/cli-tools@0.21.9
  - @hot-updater/core@0.21.9
  - @hot-updater/js@0.21.9

## 0.21.8

### Patch Changes

- Updated dependencies [3fe8c81]
  - hot-updater@0.21.8
  - @hot-updater/plugin-core@0.21.8
  - @hot-updater/cli-tools@0.21.8
  - @hot-updater/core@0.21.8
  - @hot-updater/js@0.21.8

## 0.21.7

### Patch Changes

- 2b408f2: docs: revamp hot-updater.dev
- Updated dependencies [2b408f2]
  - @hot-updater/plugin-core@0.21.7
  - hot-updater@0.21.7
  - @hot-updater/core@0.21.7
  - @hot-updater/js@0.21.7

## 0.21.6

### Patch Changes

- 3e9681c: fix(android): Android API 25 compatibility with TarStream
- Updated dependencies [b12394d]
  - hot-updater@0.21.6
  - @hot-updater/core@0.21.6
  - @hot-updater/js@0.21.6
  - @hot-updater/plugin-core@0.21.6

## 0.21.5

### Patch Changes

- Updated dependencies [fc2bd56]
- Updated dependencies [a253498]
  - hot-updater@0.21.5
  - @hot-updater/core@0.21.5
  - @hot-updater/js@0.21.5
  - @hot-updater/plugin-core@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [5d3070a]
  - @hot-updater/plugin-core@0.21.4
  - hot-updater@0.21.4
  - @hot-updater/js@0.21.4
  - @hot-updater/core@0.21.4

## 0.21.3

### Patch Changes

- c1125b4: chore(android): bump org.apache.commons:commons-compress:1.28.0
  - hot-updater@0.21.3
  - @hot-updater/core@0.21.3
  - @hot-updater/js@0.21.3
  - @hot-updater/plugin-core@0.21.3

## 0.21.2

### Patch Changes

- hot-updater@0.21.2
- @hot-updater/core@0.21.2
- @hot-updater/js@0.21.2
- @hot-updater/plugin-core@0.21.2

## 0.21.1

### Patch Changes

- Updated dependencies [7b7bc48]
  - @hot-updater/plugin-core@0.21.1
  - hot-updater@0.21.1
  - @hot-updater/core@0.21.1
  - @hot-updater/js@0.21.1

## 0.22.0

### Minor Changes

- 610b2dd: feat: supports `compressStrategy` => `tar.br` (brotli) / `tar.gz` (gzip)
- afb084b: feat: validate bundle file with fileHash

### Patch Changes

- Updated dependencies [610b2dd]
- Updated dependencies [afb084b]
- Updated dependencies [036f8f0]
  - hot-updater@0.22.0
  - @hot-updater/plugin-core@0.22.0
  - @hot-updater/core@0.22.0
  - @hot-updater/js@0.22.0

## 0.20.15

### Patch Changes

- Updated dependencies [526a5ba]
- Updated dependencies [ddf6f2c]
  - @hot-updater/plugin-core@0.20.15
  - hot-updater@0.20.15
  - @hot-updater/core@0.20.15
  - @hot-updater/js@0.20.15

## 0.20.14

### Patch Changes

- Updated dependencies [a61fa0e]
  - @hot-updater/plugin-core@0.20.14
  - hot-updater@0.20.14
  - @hot-updater/core@0.20.14
  - @hot-updater/js@0.20.14

## 0.20.13

### Patch Changes

- 05eeb89: feat(react-native): HotUpdater.isUpdateDownloaded()
  - hot-updater@0.20.13
  - @hot-updater/core@0.20.13
  - @hot-updater/js@0.20.13
  - @hot-updater/plugin-core@0.20.13

## 0.20.12

### Patch Changes

- 26be35b: fix: prevent re-download in js side
- f09a7ce: fix(android): await reload on ReactContextInitialized
  - hot-updater@0.20.12
  - @hot-updater/core@0.20.12
  - @hot-updater/js@0.20.12
  - @hot-updater/plugin-core@0.20.12

## 0.20.11

### Patch Changes

- afb3a6e: fix(fingerprint): separate fingerprint generation for cng
- Updated dependencies [afb3a6e]
- Updated dependencies [cb9c05b]
  - hot-updater@0.20.11
  - @hot-updater/plugin-core@0.20.11
  - @hot-updater/core@0.20.11
  - @hot-updater/js@0.20.11

## 0.20.10

### Patch Changes

- Updated dependencies [6b5435c]
  - hot-updater@0.20.10
  - @hot-updater/core@0.20.10
  - @hot-updater/js@0.20.10
  - @hot-updater/plugin-core@0.20.10

## 0.20.9

### Patch Changes

- a174bc5: Fix native code generation for Android when using Expo 54
  - hot-updater@0.20.9
  - @hot-updater/core@0.20.9
  - @hot-updater/js@0.20.9
  - @hot-updater/plugin-core@0.20.9

## 0.20.8

### Patch Changes

- Updated dependencies [ad7c999]
  - hot-updater@0.20.8
  - @hot-updater/plugin-core@0.20.8
  - @hot-updater/core@0.20.8
  - @hot-updater/js@0.20.8

## 0.20.7

### Patch Changes

- Updated dependencies [a92992c]
  - hot-updater@0.20.7
  - @hot-updater/plugin-core@0.20.7
  - @hot-updater/core@0.20.7
  - @hot-updater/js@0.20.7

## 0.20.6

### Patch Changes

- Updated dependencies [6a905d8]
  - @hot-updater/plugin-core@0.20.6
  - hot-updater@0.20.6
  - @hot-updater/core@0.20.6
  - @hot-updater/js@0.20.6

## 0.20.5

### Patch Changes

- 3383d38: fix(android): fix proguard syntax
  - hot-updater@0.20.5
  - @hot-updater/core@0.20.5
  - @hot-updater/js@0.20.5
  - @hot-updater/plugin-core@0.20.5

## 0.20.4

### Patch Changes

- Updated dependencies [5314b31]
- Updated dependencies [711392b]
  - hot-updater@0.20.4
  - @hot-updater/plugin-core@0.20.4
  - @hot-updater/core@0.20.4
  - @hot-updater/js@0.20.4

## 0.20.3

### Patch Changes

- e63056a: fix(cli): platform parser from hot-updater.config
- Updated dependencies [e63056a]
  - hot-updater@0.20.3
  - @hot-updater/plugin-core@0.20.3
  - @hot-updater/core@0.20.3
  - @hot-updater/js@0.20.3

## 0.20.2

### Patch Changes

- Updated dependencies [0e78fb0]
  - @hot-updater/plugin-core@0.20.2
  - hot-updater@0.20.2
  - @hot-updater/core@0.20.2
  - @hot-updater/js@0.20.2

## 0.20.1

### Patch Changes

- a3a4a28: feat(cli): set stringResourcePaths and infoPlistPaths in hot-updater.config.ts
- Updated dependencies [a3a4a28]
- Updated dependencies [42ff0e1]
  - hot-updater@0.20.1
  - @hot-updater/plugin-core@0.20.1
  - @hot-updater/core@0.20.1
  - @hot-updater/js@0.20.1

## 0.20.0

### Minor Changes

- a0e538c: feat(android): Support 0.81.0

### Patch Changes

- Updated dependencies [bc8e23d]
  - @hot-updater/plugin-core@0.20.0
  - hot-updater@0.20.0
  - @hot-updater/core@0.20.0
  - @hot-updater/js@0.20.0

## 0.19.10

### Patch Changes

- 4be92bd: link
- 8d2d55a: Injectable minimum bundle id for Android
- Updated dependencies [85b236d]
- Updated dependencies [8d2d55a]
- Updated dependencies [2bc52e8]
  - hot-updater@0.19.10
  - @hot-updater/plugin-core@0.19.10
  - @hot-updater/core@0.19.10
  - @hot-updater/js@0.19.10

## 0.19.9

### Patch Changes

- 7ce0af2: Skip fingerprint generation when using appVersion strategy
  - hot-updater@0.19.9
  - @hot-updater/core@0.19.9
  - @hot-updater/js@0.19.9
  - @hot-updater/plugin-core@0.19.9

## 0.19.8

### Patch Changes

- Updated dependencies [4a6a769]
  - hot-updater@0.19.8
  - @hot-updater/core@0.19.8
  - @hot-updater/js@0.19.8

## 0.19.7

### Patch Changes

- Updated dependencies [e28313d]
- Updated dependencies [bcc641e]
  - hot-updater@0.19.7
  - @hot-updater/core@0.19.7
  - @hot-updater/js@0.19.7

## 0.19.6

### Patch Changes

- 657a10e: Android Native Build - Gradle Build
- Updated dependencies [657a10e]
  - hot-updater@0.19.6
  - @hot-updater/core@0.19.6
  - @hot-updater/js@0.19.6

## 0.19.5

### Patch Changes

- 40d28c2: bump rnef
- d3ac760: fix: delete previous bundle when previous bundle access is needed
- Updated dependencies [40d28c2]
  - @hot-updater/core@0.19.5
  - hot-updater@0.19.5
  - @hot-updater/js@0.19.5

## 0.19.4

### Patch Changes

- hot-updater@0.19.4
- @hot-updater/core@0.19.4
- @hot-updater/js@0.19.4

## 0.19.3

### Patch Changes

- Updated dependencies [0c0ab1d]
  - hot-updater@0.19.3
  - @hot-updater/core@0.19.3
  - @hot-updater/js@0.19.3

## 0.19.2

### Patch Changes

- Updated dependencies [6aa6cd7]
  - hot-updater@0.19.2
  - @hot-updater/core@0.19.2
  - @hot-updater/js@0.19.2

## 0.19.1

### Patch Changes

- Updated dependencies [755b9fe]
  - hot-updater@0.19.1
  - @hot-updater/core@0.19.1
  - @hot-updater/js@0.19.1

## 0.19.0

### Minor Changes

- c408819: feat(expo): channel supports expo cng
- 886809d: fix(babel): make sure the backend can handle channel changes for a bundle and still receive updates correctly

### Patch Changes

- Updated dependencies [c408819]
- Updated dependencies [886809d]
  - hot-updater@0.19.0
  - @hot-updater/core@0.19.0
  - @hot-updater/js@0.19.0

## 0.18.5

### Patch Changes

- @hot-updater/core@0.18.5
- @hot-updater/js@0.18.5

## 0.18.4

### Patch Changes

- @hot-updater/core@0.18.4
- @hot-updater/js@0.18.4

## 0.18.3

### Patch Changes

- 34b96c1: fix(native): extracted bundle.zip directly into folder
  - @hot-updater/core@0.18.3
  - @hot-updater/js@0.18.3

## 0.18.2

### Patch Changes

- d8117b9: Stored bundle path should be separated by channel
- e6487bf: Attempt to move file to the same location
  - @hot-updater/core@0.18.2
  - @hot-updater/js@0.18.2

## 0.18.1

### Patch Changes

- 8bf8f8f: rspress 2.0.0 and llms.txt
  - @hot-updater/core@0.18.1
  - @hot-updater/js@0.18.1

## 0.18.0

### Minor Changes

- 73ec434: fingerprint-based update stratgy

### Patch Changes

- Updated dependencies [73ec434]
  - @hot-updater/core@0.18.0
  - @hot-updater/js@0.18.0
