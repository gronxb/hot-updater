# @hot-updater/expo

## 1.3.0

### Patch Changes

- Updated dependencies [ead3f20]
  - @hot-updater/cli-tools@1.3.0
  - @hot-updater/plugin-core@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/cli-tools@1.2.15
  - @hot-updater/plugin-core@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/cli-tools@1.2.14
  - @hot-updater/plugin-core@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/cli-tools@1.2.13
  - @hot-updater/plugin-core@1.2.13

## 1.2.12

### Patch Changes

- @hot-updater/cli-tools@1.2.12
  - @hot-updater/plugin-core@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/cli-tools@1.2.11
  - @hot-updater/plugin-core@1.2.11

## 1.2.10

### Patch Changes

- Updated dependencies [ab31395]
  - @hot-updater/plugin-core@1.2.10
  - @hot-updater/cli-tools@1.2.10

## 1.2.9

### Patch Changes

- Updated dependencies [65353a2]
  - @hot-updater/plugin-core@1.2.9
  - @hot-updater/cli-tools@1.2.9

## 1.2.8

### Patch Changes

- Updated dependencies [426eee3]
  - @hot-updater/plugin-core@1.2.8
  - @hot-updater/cli-tools@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/cli-tools@1.2.7
  - @hot-updater/plugin-core@1.2.7

## 1.2.6

### Patch Changes

- @hot-updater/cli-tools@1.2.6
  - @hot-updater/plugin-core@1.2.6

## 1.2.5

### Patch Changes

- @hot-updater/cli-tools@1.2.5
  - @hot-updater/plugin-core@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/cli-tools@1.2.4
  - @hot-updater/plugin-core@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/cli-tools@1.2.3
  - @hot-updater/plugin-core@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [1a83853]
  - @hot-updater/plugin-core@1.2.2
  - @hot-updater/cli-tools@1.2.2

## 1.2.1

### Patch Changes

- @hot-updater/cli-tools@1.2.1
  - @hot-updater/plugin-core@1.2.1

## 1.2.0

### Minor Changes

- e95931e: `@hot-updater/bare` is deprecated. React Native CLI projects build with `reactNativeCli()` from `@hot-updater/react-native/adapter`, which the app's SDK package already installs, and `init` writes it. `bare()` still works; `doctor` warns `BUILD_ADAPTER_BARE_DEPRECATED` while a config uses it and names the replacement. `@hot-updater/expo` no longer depends on `@hot-updater/bare`: it carries its own copy of the Hermes compile step, so an Expo project no longer installs it.
- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- 7d6a7c9: The minimum Expo SDK is now 55, in the `expo` peer range of `@hot-updater/expo` and in the docs.
  - A project on an earlier SDK upgrades Expo first with `npx expo install expo@^55.0.0 --fix`, then runs `npx expo prebuild --clean` and releases a new native build.
  - On an earlier SDK, `expo prebuild` with the config plugin and the Expo build adapter's bundle build stop with that command. Both read the `expo` the project installs.
  - `hot-updater doctor` reports an Expo project below SDK 55 as an error, `EXPO_SDK_UNSUPPORTED`, from the installed `expo`, or from the declared range when Expo isn't installed.

### Patch Changes

- 9c01eab: Read build-adapter declarations from each package's root `metadata.json` instead of a custom `package.json` field. The CLI uses the packaged JSON without requiring a new package export. Existing adapter names and fingerprint fallbacks still work, and native build and runtime dependency wiring is unchanged.
- 2ac3af3: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- 8c675a2: CLI prompts refuse to ask without a terminal instead of waiting: `keys export-public` names `-y` and `-p`, `keys remove`, `db migrate`, `db generate`, and `native-build ios|android` without `--scheme` name the option that skips the prompt, and every other prompt fails with an error. `native-build find` no longer runs the build adapter's prebuild, so a lookup leaves `ios/` and `android/` as they are: the Expo adapter reports the app version and channel `expo prebuild` would write from the Expo config (`nativeBuild.getNativeProjectValues`), and other adapters' native projects are read as they are. `hot-updater native-build delete <id>` deletes a registered native build, its built-in bundle, and its stored artifact, through core's new `deleteNativeBuild` and the admin API's `DELETE /native-builds/:id`.
- 1e72e05: Fix `hot-updater fingerprint create`'s output.
  - When `fingerprint.json` already records the fingerprint, it prints only that the file is up to date. It no longer prints `Created fingerprint.json` first.
  - When `fingerprint.json` isn't valid JSON, as a merge conflict leaves it, it says it rewrote the file. It no longer says the file changed or asks for a rebuild.
  - An Expo project whose `app.json` or `app.config.*` lists `@hot-updater/expo` no longer gets the Expo CNG warning from `fingerprint create`. Without the plugin, the warning shows the `plugins` entry intact.
  - `hot-updater keys export-public` warns an Expo CNG project unless the `@hot-updater/expo` plugin sets `publicKeyPath`: without it, the next prebuild removes the key the command writes into the native files. The warning shows the plugin entry with `publicKeyPath`. Build adapters' `getNativeProjectValues` can report that file as `publicKeyPath`.

- 21cfeec: `native-build ios` and `native-build android` print a few lines with live progress. One `Preparing` line covers the prebuild, the app version or fingerprint, codegen, Ruby gems, and pods, showing the current sub-step, and ends as `Prepared iOS 1.7.0 · prebuild · codegen · pods` with its duration. The cache result is one line with its reason, such as `Cache miss · engine changed`. Archive, export, and Gradle each show one live line with the phase read from the tool's output (`Compiling React-Core · 412 files`, `Linking`, `Signing`, `Bundling JavaScript`, or Gradle's current task) and the elapsed time, and each ends as one line with its duration. Registering the build and uploading it to TestFlight or Google Play are also one line each. The run ends with a summary: the artifact's path and size, the version and build number, the MIN_BUNDLE_ID, the channel, the total time, and the build log. The xcodebuild or Gradle command line, the full native build key, and what changed since the cached build go to the build log, so credential file paths stay off the terminal. iOS writes the archive and its export to one log. In CI and without a terminal, no spinner runs: each finished step prints one line. A failure ends its step's line as failed, then prints up to 20 of the tool's error lines (an export's errors with the lines that explain them), or else its last 15 lines, and the log's path on stderr. A failed `pod install`, `bundle install`, or codegen names the command and the last lines of its output. `xcbeautify` is no longer used. `expo prebuild` now reports done after it finishes, not before it starts. `@hot-updater/cli-tools` exports `startStep`, `createStep`, `withStep`, `failActiveStep`, `formatDuration`, and `withDuration`; while a step runs, `p` spinners and info lines become its detail, and other logs print after its line. `BuildLogger` takes a `createPhaseReader` instead of `importantLogPatterns` and `progressStages`.
- a699856: fix(android-helper): Windows Android native builds record the channel and app version they embed, and build where long paths broke them.
  - aapt2.exe ends its lines with CRLF, so the built artifact's `versionName` and `com.hotupdater.CHANNEL` read as unknown and the build was recorded on `production` with no native app version. The reader now accepts CRLF, and a meta-data name it can't read counts as unknown, never as no channel. A native build now records the channel the artifact embeds, with or without `--channel`, and never the project's: one no reader can read fails the build before anything is cached or recorded.
  - `gradlew.bat` runs by its path, so a Windows machine with `NoDefaultCurrentDirectoryInExePath` set finds it.
  - Windows builds pass `-DCMAKE_OBJECT_PATH_MAX=250` through an init script to every module's CMake whose own arguments don't set it. CMake then hashes the long part of React Native's codegen object paths, which ninja 1.10.2 in the SDK's CMake 3.22.1 can't reach past 260 characters.
  - A bundle command that fails, such as `expo export:embed`, now reports its exit code or signal (an NTSTATUS such as 0xC0000005 in hex), its error lines and the command to run for its full output, instead of only its stderr. deploy prints a failed task's error once.

- Updated dependencies [9c01eab]
- Updated dependencies [819ef19]
- Updated dependencies [f037f9b]
- Updated dependencies [ba720fd]
- Updated dependencies [39021d1]
- Updated dependencies [b54eddc]
- Updated dependencies [51c4afb]
- Updated dependencies [24fc70c]
- Updated dependencies [dd7db4b]
- Updated dependencies [6276804]
- Updated dependencies [610f038]
- Updated dependencies [d7f02a6]
- Updated dependencies [21cf534]
- Updated dependencies [13cb1ee]
- Updated dependencies [3c00e7a]
- Updated dependencies [8c675a2]
- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
- Updated dependencies [ad99046]
- Updated dependencies [43605fd]
- Updated dependencies [28dfe97]
- Updated dependencies [e97d063]
- Updated dependencies [36e1f23]
- Updated dependencies [c7c9ec0]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1e72e05]
- Updated dependencies [acd3794]
- Updated dependencies [a8da20c]
- Updated dependencies [42f5b23]
- Updated dependencies [a5daa89]
- Updated dependencies [709997a]
- Updated dependencies [8a440e3]
- Updated dependencies [6b45f64]
- Updated dependencies [2e3f250]
- Updated dependencies [6b45f64]
- Updated dependencies [ef2db86]
- Updated dependencies [e7ae1dc]
- Updated dependencies [b03f1be]
- Updated dependencies [6d1b8f8]
- Updated dependencies [1ad0ebe]
- Updated dependencies [5d4d977]
- Updated dependencies [69225c7]
- Updated dependencies [89cd5ce]
- Updated dependencies [d840def]
- Updated dependencies [f5cffc0]
- Updated dependencies [08aee10]
- Updated dependencies [d4341b4]
- Updated dependencies [79c81f6]
- Updated dependencies [21cfeec]
- Updated dependencies [4d8e0d2]
- Updated dependencies [a823198]
- Updated dependencies [1e85609]
- Updated dependencies [ed37acf]
- Updated dependencies [b70e4ef]
- Updated dependencies [a2d057c]
- Updated dependencies [0d8a448]
- Updated dependencies [41444fa]
- Updated dependencies [6b45f64]
- Updated dependencies [b78660b]
- Updated dependencies [4c10736]
- Updated dependencies [effac38]
- Updated dependencies [29bc1e6]
- Updated dependencies [e9edd9f]
- Updated dependencies [f3989de]
- Updated dependencies [12ff126]
- Updated dependencies [fd2aa7e]
- Updated dependencies [e833260]
- Updated dependencies [4e4ddfb]
- Updated dependencies [97f063d]
- Updated dependencies [20006f2]
- Updated dependencies [c0e1572]
- Updated dependencies [f1f0d01]
- Updated dependencies [211e584]
- Updated dependencies [f35618e]
- Updated dependencies [c463534]
- Updated dependencies [5427f56]
- Updated dependencies [f017e61]
- Updated dependencies [cc31804]
- Updated dependencies [5e7a045]
- Updated dependencies [2fd1c83]
- Updated dependencies [ef790db]
- Updated dependencies [5358377]
- Updated dependencies [a699856]
- Updated dependencies [a402c84]
  - @hot-updater/cli-tools@1.2.0
  - @hot-updater/plugin-core@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
- Updated dependencies [c7c9ec0]
  - hot-updater@1.2.0-rc.65
  - @hot-updater/cli-tools@1.2.0-rc.65
  - @hot-updater/plugin-core@1.2.0-rc.65
  - @hot-updater/bare@1.2.0-rc.65

## 1.2.0-rc.64

### Patch Changes

- Updated dependencies [b70e4ef]
  - @hot-updater/bare@1.2.0-rc.64
  - @hot-updater/cli-tools@1.2.0-rc.64
  - @hot-updater/plugin-core@1.2.0-rc.64
  - hot-updater@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- hot-updater@1.2.0-rc.63
  - @hot-updater/cli-tools@1.2.0-rc.63
  - @hot-updater/bare@1.2.0-rc.63
  - @hot-updater/plugin-core@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- hot-updater@1.2.0-rc.62
  - @hot-updater/cli-tools@1.2.0-rc.62
  - @hot-updater/bare@1.2.0-rc.62
  - @hot-updater/plugin-core@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- hot-updater@1.2.0-rc.61
  - @hot-updater/cli-tools@1.2.0-rc.61
  - @hot-updater/bare@1.2.0-rc.61
  - @hot-updater/plugin-core@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- 2ac3af3: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- Updated dependencies [2ac3af3]
  - hot-updater@1.2.0-rc.60
  - @hot-updater/cli-tools@1.2.0-rc.60
  - @hot-updater/bare@1.2.0-rc.60
  - @hot-updater/plugin-core@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- Updated dependencies [ef2db86]
  - @hot-updater/plugin-core@1.2.0-rc.59
  - @hot-updater/cli-tools@1.2.0-rc.59
  - hot-updater@1.2.0-rc.59
  - @hot-updater/bare@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- Updated dependencies [3ed0a52]
- Updated dependencies [7709b2b]
- Updated dependencies [e7ae1dc]
  - hot-updater@1.2.0-rc.58
  - @hot-updater/cli-tools@1.2.0-rc.58
  - @hot-updater/plugin-core@1.2.0-rc.58
  - @hot-updater/bare@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- hot-updater@1.2.0-rc.57
  - @hot-updater/cli-tools@1.2.0-rc.57
  - @hot-updater/bare@1.2.0-rc.57
  - @hot-updater/plugin-core@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.56
  - hot-updater@1.2.0-rc.56
  - @hot-updater/bare@1.2.0-rc.56
  - @hot-updater/plugin-core@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- hot-updater@1.2.0-rc.55
  - @hot-updater/cli-tools@1.2.0-rc.55
  - @hot-updater/bare@1.2.0-rc.55
  - @hot-updater/plugin-core@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- Updated dependencies [f7ea63d]
  - hot-updater@1.2.0-rc.54
  - @hot-updater/cli-tools@1.2.0-rc.54
  - @hot-updater/bare@1.2.0-rc.54
  - @hot-updater/plugin-core@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.53
  - hot-updater@1.2.0-rc.53
  - @hot-updater/bare@1.2.0-rc.53
  - @hot-updater/plugin-core@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- Updated dependencies [610f038]
- Updated dependencies [6615af6]
- Updated dependencies [f35618e]
  - hot-updater@1.2.0-rc.52
  - @hot-updater/plugin-core@1.2.0-rc.52
  - @hot-updater/cli-tools@1.2.0-rc.52
  - @hot-updater/bare@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- Updated dependencies [4c7a992]
- Updated dependencies [9cd69e9]
- Updated dependencies [e833260]
  - hot-updater@1.2.0-rc.51
  - @hot-updater/plugin-core@1.2.0-rc.51
  - @hot-updater/cli-tools@1.2.0-rc.51
  - @hot-updater/bare@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

- Updated dependencies [24fc70c]
- Updated dependencies [21cf534]
- Updated dependencies [36e1f23]
- Updated dependencies [d840def]
- Updated dependencies [ee805d9]
  - @hot-updater/plugin-core@1.2.0-rc.50
  - hot-updater@1.2.0-rc.50
  - @hot-updater/cli-tools@1.2.0-rc.50
  - @hot-updater/bare@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- Updated dependencies [c0e1572]
  - @hot-updater/cli-tools@1.2.0-rc.49
  - hot-updater@1.2.0-rc.49
  - @hot-updater/bare@1.2.0-rc.49
  - @hot-updater/plugin-core@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- hot-updater@1.2.0-rc.48
  - @hot-updater/cli-tools@1.2.0-rc.48
  - @hot-updater/bare@1.2.0-rc.48
  - @hot-updater/plugin-core@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- a699856: fix(android-helper): Windows Android native builds record the channel and app version they embed, and build where long paths broke them.
  - aapt2.exe ends its lines with CRLF, so the built artifact's `versionName` and `com.hotupdater.CHANNEL` read as unknown and the build was recorded on `production` with no native app version. The reader now accepts CRLF, and a meta-data name it can't read counts as unknown, never as no channel. A native build now records the channel the artifact embeds, with or without `--channel`, and never the project's: one no reader can read fails the build before anything is cached or recorded.
  - `gradlew.bat` runs by its path, so a Windows machine with `NoDefaultCurrentDirectoryInExePath` set finds it.
  - Windows builds pass `-DCMAKE_OBJECT_PATH_MAX=250` through an init script to every module's CMake whose own arguments don't set it. CMake then hashes the long part of React Native's codegen object paths, which ninja 1.10.2 in the SDK's CMake 3.22.1 can't reach past 260 characters.
  - A bundle command that fails, such as `expo export:embed`, now reports its exit code or signal (an NTSTATUS such as 0xC0000005 in hex), its error lines and the command to run for its full output, instead of only its stderr. deploy prints a failed task's error once.

- Updated dependencies [a699856]
  - @hot-updater/cli-tools@1.2.0-rc.47
  - @hot-updater/bare@1.2.0-rc.47
  - hot-updater@1.2.0-rc.47
  - @hot-updater/plugin-core@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/cli-tools@1.2.0-rc.46
  - hot-updater@1.2.0-rc.46
  - @hot-updater/bare@1.2.0-rc.46
  - @hot-updater/plugin-core@1.2.0-rc.46

## 1.2.0-rc.45

### Patch Changes

- Updated dependencies [39021d1]
- Updated dependencies [51c4afb]
- Updated dependencies [08aee10]
- Updated dependencies [024d963]
  - hot-updater@1.2.0-rc.45
  - @hot-updater/plugin-core@1.2.0-rc.45
  - @hot-updater/cli-tools@1.2.0-rc.45
  - @hot-updater/bare@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
- Updated dependencies [6b45f64]
  - @hot-updater/plugin-core@1.2.0-rc.44
  - @hot-updater/cli-tools@1.2.0-rc.44
  - hot-updater@1.2.0-rc.44
  - @hot-updater/bare@1.2.0-rc.44

## 1.2.0-rc.43

### Patch Changes

- Updated dependencies [6d1b8f8]
  - hot-updater@1.2.0-rc.43
  - @hot-updater/plugin-core@1.2.0-rc.43
  - @hot-updater/cli-tools@1.2.0-rc.43
  - @hot-updater/bare@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- Updated dependencies [3e850e1]
  - hot-updater@1.2.0-rc.42
  - @hot-updater/cli-tools@1.2.0-rc.42
  - @hot-updater/bare@1.2.0-rc.42
  - @hot-updater/plugin-core@1.2.0-rc.42

## 1.2.0-rc.41

### Patch Changes

- Updated dependencies [97f063d]
  - hot-updater@1.2.0-rc.41
  - @hot-updater/plugin-core@1.2.0-rc.41
  - @hot-updater/cli-tools@1.2.0-rc.41
  - @hot-updater/bare@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- hot-updater@1.2.0-rc.40
  - @hot-updater/cli-tools@1.2.0-rc.40
  - @hot-updater/bare@1.2.0-rc.40
  - @hot-updater/plugin-core@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- hot-updater@1.2.0-rc.39
  - @hot-updater/cli-tools@1.2.0-rc.39
  - @hot-updater/bare@1.2.0-rc.39
  - @hot-updater/plugin-core@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- hot-updater@1.2.0-rc.38
  - @hot-updater/cli-tools@1.2.0-rc.38
  - @hot-updater/bare@1.2.0-rc.38
  - @hot-updater/plugin-core@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- hot-updater@1.2.0-rc.37
  - @hot-updater/cli-tools@1.2.0-rc.37
  - @hot-updater/bare@1.2.0-rc.37
  - @hot-updater/plugin-core@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- hot-updater@1.2.0-rc.36
  - @hot-updater/cli-tools@1.2.0-rc.36
  - @hot-updater/bare@1.2.0-rc.36
  - @hot-updater/plugin-core@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- Updated dependencies [f1f0d01]
  - @hot-updater/plugin-core@1.2.0-rc.35
  - hot-updater@1.2.0-rc.35
  - @hot-updater/cli-tools@1.2.0-rc.35
  - @hot-updater/bare@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- hot-updater@1.2.0-rc.34
  - @hot-updater/cli-tools@1.2.0-rc.34
  - @hot-updater/bare@1.2.0-rc.34
  - @hot-updater/plugin-core@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- hot-updater@1.2.0-rc.33
  - @hot-updater/cli-tools@1.2.0-rc.33
  - @hot-updater/bare@1.2.0-rc.33
  - @hot-updater/plugin-core@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- hot-updater@1.2.0-rc.32
  - @hot-updater/cli-tools@1.2.0-rc.32
  - @hot-updater/bare@1.2.0-rc.32
  - @hot-updater/plugin-core@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- Updated dependencies [d4341b4]
  - @hot-updater/plugin-core@1.2.0-rc.31
  - hot-updater@1.2.0-rc.31
  - @hot-updater/cli-tools@1.2.0-rc.31
  - @hot-updater/bare@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- hot-updater@1.2.0-rc.30
  - @hot-updater/cli-tools@1.2.0-rc.30
  - @hot-updater/bare@1.2.0-rc.30
  - @hot-updater/plugin-core@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- hot-updater@1.2.0-rc.29
  - @hot-updater/cli-tools@1.2.0-rc.29
  - @hot-updater/bare@1.2.0-rc.29
  - @hot-updater/plugin-core@1.2.0-rc.29

## 1.2.0-rc.28

### Patch Changes

- Updated dependencies [43605fd]
- Updated dependencies [b03f1be]
  - @hot-updater/plugin-core@1.2.0-rc.28
  - hot-updater@1.2.0-rc.28
  - @hot-updater/cli-tools@1.2.0-rc.28
  - @hot-updater/bare@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- Updated dependencies [dbf78b0]
- Updated dependencies [dbf78b0]
  - @hot-updater/cli-tools@1.2.0-rc.27
  - hot-updater@1.2.0-rc.27
  - @hot-updater/bare@1.2.0-rc.27
  - @hot-updater/plugin-core@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- Updated dependencies [73f0eaa]
- Updated dependencies [acd3794]
- Updated dependencies [a402c84]
  - hot-updater@1.2.0-rc.26
  - @hot-updater/cli-tools@1.2.0-rc.26
  - @hot-updater/bare@1.2.0-rc.26
  - @hot-updater/plugin-core@1.2.0-rc.26

## 1.2.0-rc.25

### Patch Changes

- Updated dependencies [39631b5]
- Updated dependencies [a2d057c]
- Updated dependencies [0d8a448]
- Updated dependencies [ffbda89]
- Updated dependencies [b6e00c4]
- Updated dependencies [740048a]
- Updated dependencies [211e584]
- Updated dependencies [5427f56]
  - hot-updater@1.2.0-rc.25
  - @hot-updater/cli-tools@1.2.0-rc.25
  - @hot-updater/plugin-core@1.2.0-rc.25
  - @hot-updater/bare@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- Updated dependencies [69225c7]
  - @hot-updater/cli-tools@1.2.0-rc.24
  - hot-updater@1.2.0-rc.24
  - @hot-updater/bare@1.2.0-rc.24
  - @hot-updater/plugin-core@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- Updated dependencies [6d1b0c6]
  - hot-updater@1.2.0-rc.23
  - @hot-updater/cli-tools@1.2.0-rc.23
  - @hot-updater/bare@1.2.0-rc.23
  - @hot-updater/plugin-core@1.2.0-rc.23

## 1.2.0-rc.22

### Patch Changes

- Updated dependencies [a823198]
  - hot-updater@1.2.0-rc.22
  - @hot-updater/plugin-core@1.2.0-rc.22
  - @hot-updater/cli-tools@1.2.0-rc.22
  - @hot-updater/bare@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- Updated dependencies [af5bc7a]
  - hot-updater@1.2.0-rc.21
  - @hot-updater/cli-tools@1.2.0-rc.21
  - @hot-updater/bare@1.2.0-rc.21
  - @hot-updater/plugin-core@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- 1e72e05: Fix `hot-updater fingerprint create`'s output.
  - When `fingerprint.json` already records the fingerprint, it prints only that the file is up to date. It no longer prints `Created fingerprint.json` first.
  - When `fingerprint.json` isn't valid JSON, as a merge conflict leaves it, it says it rewrote the file. It no longer says the file changed or asks for a rebuild.
  - An Expo project whose `app.json` or `app.config.*` lists `@hot-updater/expo` no longer gets the Expo CNG warning from `fingerprint create`. Without the plugin, the warning shows the `plugins` entry intact.
  - `hot-updater keys export-public` warns an Expo CNG project unless the `@hot-updater/expo` plugin sets `publicKeyPath`: without it, the next prebuild removes the key the command writes into the native files. The warning shows the plugin entry with `publicKeyPath`. Build adapters' `getNativeProjectValues` can report that file as `publicKeyPath`.

- Updated dependencies [1e72e05]
  - hot-updater@1.2.0-rc.20
  - @hot-updater/plugin-core@1.2.0-rc.20
  - @hot-updater/cli-tools@1.2.0-rc.20
  - @hot-updater/bare@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- Updated dependencies [65efc2e]
  - hot-updater@1.2.0-rc.19
  - @hot-updater/cli-tools@1.2.0-rc.19
  - @hot-updater/bare@1.2.0-rc.19
  - @hot-updater/plugin-core@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- Updated dependencies [42f5b23]
- Updated dependencies [a57d2e8]
  - hot-updater@1.2.0-rc.18
  - @hot-updater/plugin-core@1.2.0-rc.18
  - @hot-updater/cli-tools@1.2.0-rc.18
  - @hot-updater/bare@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- Updated dependencies [a8da20c]
- Updated dependencies [e9edd9f]
  - hot-updater@1.2.0-rc.17
  - @hot-updater/cli-tools@1.2.0-rc.17
  - @hot-updater/bare@1.2.0-rc.17
  - @hot-updater/plugin-core@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- Updated dependencies [29bc1e6]
  - hot-updater@1.2.0-rc.16
  - @hot-updater/cli-tools@1.2.0-rc.16
  - @hot-updater/bare@1.2.0-rc.16
  - @hot-updater/plugin-core@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- Updated dependencies [effac38]
  - hot-updater@1.2.0-rc.15
  - @hot-updater/cli-tools@1.2.0-rc.15
  - @hot-updater/bare@1.2.0-rc.15
  - @hot-updater/plugin-core@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- Updated dependencies [56fb167]
- Updated dependencies [11ee65d]
- Updated dependencies [cc31804]
  - hot-updater@1.2.0-rc.14
  - @hot-updater/cli-tools@1.2.0-rc.14
  - @hot-updater/bare@1.2.0-rc.14
  - @hot-updater/plugin-core@1.2.0-rc.14

## 1.2.0-rc.13

### Minor Changes

- 7d6a7c9: The minimum Expo SDK is now 55, in the `expo` peer range of `@hot-updater/expo` and in the docs.
  - A project on an earlier SDK upgrades Expo first with `npx expo install expo@^55.0.0 --fix`, then runs `npx expo prebuild --clean` and releases a new native build.
  - On an earlier SDK, `expo prebuild` with the config plugin and the Expo build adapter's bundle build stop with that command. Both read the `expo` the project installs.
  - `hot-updater doctor` reports an Expo project below SDK 55 as an error, `EXPO_SDK_UNSUPPORTED`, from the installed `expo`, or from the declared range when Expo isn't installed.

### Patch Changes

- Updated dependencies [b54eddc]
- Updated dependencies [a40da17]
- Updated dependencies [ad99046]
- Updated dependencies [7d6a7c9]
- Updated dependencies [a5daa89]
- Updated dependencies [64fe8d8]
- Updated dependencies [1e85609]
- Updated dependencies [c6e18f9]
- Updated dependencies [818c27d]
- Updated dependencies [a1ae453]
- Updated dependencies [1ed1acd]
- Updated dependencies [20006f2]
- Updated dependencies [3d95e55]
- Updated dependencies [ea52563]
- Updated dependencies [eafdc72]
- Updated dependencies [68d6347]
- Updated dependencies [ef790db]
- Updated dependencies [21fea57]
  - @hot-updater/plugin-core@1.2.0-rc.13
  - hot-updater@1.2.0-rc.13
  - @hot-updater/cli-tools@1.2.0-rc.13
  - @hot-updater/bare@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- Updated dependencies [67a4892]
  - hot-updater@1.2.0-rc.12
  - @hot-updater/cli-tools@1.2.0-rc.12
  - @hot-updater/bare@1.2.0-rc.12
  - @hot-updater/plugin-core@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- Updated dependencies [4c10736]
  - hot-updater@1.2.0-rc.11
  - @hot-updater/cli-tools@1.2.0-rc.11
  - @hot-updater/bare@1.2.0-rc.11
  - @hot-updater/plugin-core@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- Updated dependencies [41444fa]
- Updated dependencies [fd2aa7e]
  - @hot-updater/cli-tools@1.2.0-rc.10
  - hot-updater@1.2.0-rc.10
  - @hot-updater/bare@1.2.0-rc.10
  - @hot-updater/plugin-core@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- Updated dependencies [12ff126]
  - hot-updater@1.2.0-rc.9
  - @hot-updater/cli-tools@1.2.0-rc.9
  - @hot-updater/bare@1.2.0-rc.9
  - @hot-updater/plugin-core@1.2.0-rc.9

## 1.2.0-rc.8

### Patch Changes

- 21cfeec: `native-build ios` and `native-build android` print a few lines with live progress. One `Preparing` line covers the prebuild, the app version or fingerprint, codegen, Ruby gems, and pods, showing the current sub-step, and ends as `Prepared iOS 1.7.0 · prebuild · codegen · pods` with its duration. The cache result is one line with its reason, such as `Cache miss · engine changed`. Archive, export, and Gradle each show one live line with the phase read from the tool's output (`Compiling React-Core · 412 files`, `Linking`, `Signing`, `Bundling JavaScript`, or Gradle's current task) and the elapsed time, and each ends as one line with its duration. Registering the build and uploading it to TestFlight or Google Play are also one line each. The run ends with a summary: the artifact's path and size, the version and build number, the MIN_BUNDLE_ID, the channel, the total time, and the build log. The xcodebuild or Gradle command line, the full native build key, and what changed since the cached build go to the build log, so credential file paths stay off the terminal. iOS writes the archive and its export to one log. In CI and without a terminal, no spinner runs: each finished step prints one line. A failure ends its step's line as failed, then prints up to 20 of the tool's error lines (an export's errors with the lines that explain them), or else its last 15 lines, and the log's path on stderr. A failed `pod install`, `bundle install`, or codegen names the command and the last lines of its output. `xcbeautify` is no longer used. `expo prebuild` now reports done after it finishes, not before it starts. `@hot-updater/cli-tools` exports `startStep`, `createStep`, `withStep`, `failActiveStep`, `formatDuration`, and `withDuration`; while a step runs, `p` spinners and info lines become its detail, and other logs print after its line. `BuildLogger` takes a `createPhaseReader` instead of `importantLogPatterns` and `progressStages`.
- Updated dependencies [8a440e3]
- Updated dependencies [297f916]
- Updated dependencies [2e3f250]
- Updated dependencies [21cfeec]
- Updated dependencies [c463534]
- Updated dependencies [5358377]
  - hot-updater@1.2.0-rc.8
  - @hot-updater/cli-tools@1.2.0-rc.8
  - @hot-updater/plugin-core@1.2.0-rc.8
  - @hot-updater/bare@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- Updated dependencies [5b13b16]
- Updated dependencies [f3989de]
  - hot-updater@1.2.0-rc.7
  - @hot-updater/cli-tools@1.2.0-rc.7
  - @hot-updater/bare@1.2.0-rc.7
  - @hot-updater/plugin-core@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- Updated dependencies [755bde5]
  - hot-updater@1.2.0-rc.6
  - @hot-updater/cli-tools@1.2.0-rc.6
  - @hot-updater/bare@1.2.0-rc.6
  - @hot-updater/plugin-core@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- Updated dependencies [dd7db4b]
- Updated dependencies [1489a30]
- Updated dependencies [709997a]
- Updated dependencies [5d4d977]
- Updated dependencies [2fd1c83]
  - hot-updater@1.2.0-rc.5
  - @hot-updater/cli-tools@1.2.0-rc.5
  - @hot-updater/plugin-core@1.2.0-rc.5
  - @hot-updater/bare@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- Updated dependencies [ebb223a]
  - hot-updater@1.2.0-rc.4
  - @hot-updater/cli-tools@1.2.0-rc.4
  - @hot-updater/bare@1.2.0-rc.4
  - @hot-updater/plugin-core@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- Updated dependencies [3c00e7a]
  - hot-updater@1.2.0-rc.3
  - @hot-updater/cli-tools@1.2.0-rc.3
  - @hot-updater/bare@1.2.0-rc.3
  - @hot-updater/plugin-core@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- Updated dependencies [76090c3]
  - hot-updater@1.2.0-rc.2
  - @hot-updater/cli-tools@1.2.0-rc.2
  - @hot-updater/bare@1.2.0-rc.2
  - @hot-updater/plugin-core@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- Updated dependencies [939651e]
- Updated dependencies [cd5fa07]
- Updated dependencies [bcc239a]
  - hot-updater@1.2.0-rc.1
  - @hot-updater/cli-tools@1.2.0-rc.1
  - @hot-updater/bare@1.2.0-rc.1
  - @hot-updater/plugin-core@1.2.0-rc.1

## 1.2.0-rc.0

### Patch Changes

- 8c675a2: CLI prompts refuse to ask without a terminal instead of waiting: `keys export-public` names `-y` and `-p`, `keys remove`, `db migrate`, `db generate`, and `native-build ios|android` without `--scheme` name the option that skips the prompt, and every other prompt fails with an error. `native-build find` no longer runs the build adapter's prebuild, so a lookup leaves `ios/` and `android/` as they are: the Expo adapter reports the app version and channel `expo prebuild` would write from the Expo config (`nativeBuild.getNativeProjectValues`), and other adapters' native projects are read as they are. `hot-updater native-build delete <id>` deletes a registered native build, its built-in bundle, and its stored artifact, through core's new `deleteNativeBuild` and the admin API's `DELETE /native-builds/:id`.
- Updated dependencies [6276804]
- Updated dependencies [3462a9a]
- Updated dependencies [d7f02a6]
- Updated dependencies [8c675a2]
- Updated dependencies [28dfe97]
- Updated dependencies [e97d063]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [43b0a61]
- Updated dependencies [fbe5798]
- Updated dependencies [1ad0ebe]
- Updated dependencies [89cd5ce]
- Updated dependencies [f5cffc0]
- Updated dependencies [288f6a9]
- Updated dependencies [79c81f6]
- Updated dependencies [4d8e0d2]
- Updated dependencies [ed37acf]
- Updated dependencies [6f9313b]
- Updated dependencies [bcc6f20]
- Updated dependencies [b78660b]
- Updated dependencies [4e4ddfb]
- Updated dependencies [f017e61]
- Updated dependencies [5e7a045]
- Updated dependencies [32de3ce]
  - hot-updater@1.2.0-rc.0
  - @hot-updater/cli-tools@1.2.0-rc.0
  - @hot-updater/plugin-core@1.2.0-rc.0
  - @hot-updater/bare@1.2.0-rc.0

## 1.1.22

### Patch Changes

- 2735af4: Bump dependencies with open advisories (#2038): `hono` 4.12.34 → 4.13.21, which the Cloudflare Worker bundle and the AWS, Supabase, and Firebase functions ship; `fast-xml-parser` → 5.12.1 in `@hot-updater/apple-helper` and the bundled CLI; and `@babel/core` 7.26.0 → 7.29.13 in `@hot-updater/expo`. A deployed Worker or function keeps its old `hono` until you re-run `npx hot-updater init` after upgrading.
- @hot-updater/cli-tools@1.1.22
  - @hot-updater/bare@1.1.22
  - @hot-updater/plugin-core@1.1.22

## 1.1.21

### Patch Changes

- @hot-updater/cli-tools@1.1.21
  - @hot-updater/bare@1.1.21
  - @hot-updater/plugin-core@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/cli-tools@1.1.20
  - @hot-updater/bare@1.1.20
  - @hot-updater/plugin-core@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/cli-tools@1.1.19
  - @hot-updater/bare@1.1.19
  - @hot-updater/plugin-core@1.1.19

## 1.1.18

### Patch Changes

- Updated dependencies [fd9bc70]
  - @hot-updater/plugin-core@1.1.18
  - @hot-updater/cli-tools@1.1.18
  - @hot-updater/bare@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/cli-tools@1.1.17
  - @hot-updater/bare@1.1.17
  - @hot-updater/plugin-core@1.1.17

## 1.1.16

### Patch Changes

- Updated dependencies [df8792a]
  - @hot-updater/plugin-core@1.1.16
  - @hot-updater/cli-tools@1.1.16
  - @hot-updater/bare@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/cli-tools@1.1.15
  - @hot-updater/bare@1.1.15
  - @hot-updater/plugin-core@1.1.15

## 1.1.14

### Patch Changes

- Updated dependencies [a250d09]
- Updated dependencies [d58dcfa]
  - @hot-updater/plugin-core@1.1.14
  - @hot-updater/cli-tools@1.1.14
  - @hot-updater/bare@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/cli-tools@1.1.13
  - @hot-updater/bare@1.1.13
  - @hot-updater/plugin-core@1.1.13

## 1.1.12

### Patch Changes

- Updated dependencies [ab5d8b7]
  - @hot-updater/cli-tools@1.1.12
  - @hot-updater/bare@1.1.12
  - @hot-updater/plugin-core@1.1.12

## 1.1.11

### Patch Changes

- Updated dependencies [06b6564]
  - @hot-updater/cli-tools@1.1.11
  - @hot-updater/bare@1.1.11
  - @hot-updater/plugin-core@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/cli-tools@1.1.10
  - @hot-updater/bare@1.1.10
  - @hot-updater/plugin-core@1.1.10

## 1.1.9

### Patch Changes

- Updated dependencies [949c024]
  - @hot-updater/cli-tools@1.1.9
  - @hot-updater/bare@1.1.9
  - @hot-updater/plugin-core@1.1.9

## 1.1.8

### Patch Changes

- Updated dependencies [c6abcd6]
  - @hot-updater/cli-tools@1.1.8
  - @hot-updater/bare@1.1.8
  - @hot-updater/plugin-core@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/cli-tools@1.1.7
  - @hot-updater/bare@1.1.7
  - @hot-updater/plugin-core@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/cli-tools@1.1.6
  - @hot-updater/bare@1.1.6
  - @hot-updater/plugin-core@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/cli-tools@1.1.5
  - @hot-updater/bare@1.1.5
  - @hot-updater/plugin-core@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/cli-tools@1.1.4
  - @hot-updater/bare@1.1.4
  - @hot-updater/plugin-core@1.1.4

## 1.1.3

### Patch Changes

- 16cfa7b: The Expo config plugin no longer leaves invalid Kotlin behind when it replaces an existing `getJSBundleFile()` override in `MainApplication.kt`. The override is now removed up to its matching closing brace, so a body with nested blocks such as `if`/`else` is removed whole instead of being cut at the first line that starts with `}`.
- @hot-updater/cli-tools@1.1.3
  - @hot-updater/bare@1.1.3
  - @hot-updater/plugin-core@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [5b6e176]
- Updated dependencies [007e0c5]
  - @hot-updater/bare@1.1.2
  - @hot-updater/cli-tools@1.1.2
  - @hot-updater/plugin-core@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/cli-tools@1.1.1
  - @hot-updater/bare@1.1.1
  - @hot-updater/plugin-core@1.1.1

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

- 7eaad78: Fingerprint Expo apps with Hot Updater's interface engine and drop `@expo/fingerprint`.
  - The Expo build adapter now provides its own fingerprint with the bare and Rock adapters' engine. It reads the native packages from Expo's autolinking (React Native CLI on SDKs before 52 or with `EXPO_USE_COMMUNITY_AUTOLINKING=1`), and `jsEngine` and `newArchEnabled` from the app config. It never reads the generated `ios/` and `android/` folders, so `fingerprint create` before `expo prebuild` and the native build after it compute the same fingerprint. Changing `jsEngine` or `newArchEnabled` now changes the fingerprint; it didn't before. `jsEngine` counts as `hermes` when the app config leaves it out, as Expo builds. Config plugins don't count, like edits to a bare app's native projects: bump `fingerprint.nativeVersion` when one changes what JavaScript can call.
  - `fingerprint hash` embeds the recorded fingerprint with a warning when the build adapter `fingerprint.json` records is not installed.
  - The interface engine no longer reads `Podfile.lock`, which only exists after `pod install` and depends on the machine that ran it. An iOS engine choice made by an environment variable at `pod install` goes through `fingerprint.nativeVersion`.
  - `hot-updater` no longer depends on `@expo/fingerprint`. A build adapter without its own fingerprint gets React Native CLI's.
  - Expo projects and bare iOS fingerprints change once, so builds made before the upgrade need a rebuild to keep receiving updates.

### Patch Changes

- Updated dependencies [ffc0e23]
- Updated dependencies [7eaad78]
- Updated dependencies [60db3ea]
  - @hot-updater/bare@1.1.0
  - @hot-updater/cli-tools@1.1.0
  - @hot-updater/plugin-core@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/cli-tools@1.0.8
  - @hot-updater/bare@1.0.8
  - @hot-updater/plugin-core@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/cli-tools@1.0.7
  - @hot-updater/bare@1.0.7
  - @hot-updater/plugin-core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [5702bf5]
  - @hot-updater/plugin-core@1.0.6
  - @hot-updater/cli-tools@1.0.6
  - @hot-updater/bare@1.0.6

## 1.0.5

### Patch Changes

- @hot-updater/cli-tools@1.0.5
  - @hot-updater/bare@1.0.5
  - @hot-updater/plugin-core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [33bdc32]
  - @hot-updater/cli-tools@1.0.4
  - @hot-updater/bare@1.0.4
  - @hot-updater/plugin-core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [407ec2c]
  - @hot-updater/cli-tools@1.0.3
  - @hot-updater/bare@1.0.3
  - @hot-updater/plugin-core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [ddfb139]
- Updated dependencies [d4d1d07]
  - @hot-updater/cli-tools@1.0.2
  - @hot-updater/bare@1.0.2
  - @hot-updater/plugin-core@1.0.2

## 1.0.1

### Patch Changes

- @hot-updater/cli-tools@1.0.1
  - @hot-updater/plugin-core@1.0.1
  - @hot-updater/bare@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/bare@1.0.0
  - @hot-updater/cli-tools@1.0.0
  - @hot-updater/plugin-core@1.0.0

## 1.0.0-rc.47

### Patch Changes

- Updated dependencies [5891d9b]
- Updated dependencies [ccf3e2f]
- Updated dependencies [7132080]
- Updated dependencies [ccf3e2f]
  - @hot-updater/plugin-core@1.0.0-rc.47
  - hot-updater@1.0.0-rc.47
  - @hot-updater/cli-tools@1.0.0-rc.47
  - @hot-updater/bare@1.0.0-rc.47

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

- 19be90f: Remove options and messages left over from v0.
  - `drizzleAdapter` no longer takes `schema`, which it ignored. TypeScript now reports it: delete it.
  - `MigrateOptions` no longer has `mode`: every migration already ran from the schema. Delete `mode: "from-schema"` from `migrateToLatest` calls.
  - `@hot-updater/js` is no longer published. It only copied `semverSatisfies` and `filterCompatibleAppVersions` from `@hot-updater/plugin-core`.
  - Messages say what is wrong without naming a version:
    - `createHotUpdater` refuses a `database` that is not a Hot Updater database adapter, such as `kyselyAdapter(...)` or `postgres(...)`.
    - The Kysely, Drizzle, and Prisma adapters list the supported providers.
    - `standaloneRepository` refuses a server whose `/version` does not report admin API protocol 2, and asks for the path where the server mounts `handlers.admin`.
    - Firebase `init` refuses an incompatible Function `hot-updater-v1` with its own message.
    - `hot-updater doctor` names `com.hotupdater.FINGERPRINT_HASH` in `AndroidManifest.xml` when it does not match `fingerprint.json`.
  - The Expo config plugin no longer deletes `hot_updater_*` strings from `strings.xml`. They have no effect: prebuild writes the manifest meta-data the app reads.

- Updated dependencies [47638d6]
- Updated dependencies [19be90f]
  - @hot-updater/cli-tools@1.0.0-rc.46
  - hot-updater@1.0.0-rc.46
  - @hot-updater/plugin-core@1.0.0-rc.46
  - @hot-updater/bare@1.0.0-rc.46

## 1.0.0-rc.45

### Patch Changes

- hot-updater@1.0.0-rc.45
  - @hot-updater/cli-tools@1.0.0-rc.45
  - @hot-updater/bare@1.0.0-rc.45
  - @hot-updater/plugin-core@1.0.0-rc.45

## 1.0.0-rc.44

### Patch Changes

- Updated dependencies [92971a0]
- Updated dependencies [13d2119]
- Updated dependencies [13d2119]
- Updated dependencies [92971a0]
  - hot-updater@1.0.0-rc.44
  - @hot-updater/cli-tools@1.0.0-rc.44
  - @hot-updater/plugin-core@1.0.0-rc.44
  - @hot-updater/bare@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- @hot-updater/cli-tools@1.0.0-rc.43
  - hot-updater@1.0.0-rc.43
  - @hot-updater/bare@1.0.0-rc.43
  - @hot-updater/plugin-core@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- Updated dependencies [72fd2de]
  - hot-updater@1.0.0-rc.42
  - @hot-updater/cli-tools@1.0.0-rc.42
  - @hot-updater/bare@1.0.0-rc.42
  - @hot-updater/plugin-core@1.0.0-rc.42

## 1.0.0-rc.41

### Patch Changes

- Updated dependencies [545f059]
  - @hot-updater/plugin-core@1.0.0-rc.41
  - @hot-updater/cli-tools@1.0.0-rc.41
  - hot-updater@1.0.0-rc.41
  - @hot-updater/bare@1.0.0-rc.41

## 1.0.0-rc.40

### Patch Changes

- hot-updater@1.0.0-rc.40
  - @hot-updater/cli-tools@1.0.0-rc.40
  - @hot-updater/bare@1.0.0-rc.40
  - @hot-updater/plugin-core@1.0.0-rc.40

## 1.0.0-rc.39

### Patch Changes

- Updated dependencies [2071bc6]
  - hot-updater@1.0.0-rc.39
  - @hot-updater/cli-tools@1.0.0-rc.39
  - @hot-updater/plugin-core@1.0.0-rc.39
  - @hot-updater/bare@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- Updated dependencies [136dd83]
- Updated dependencies [bbbdd8c]
  - @hot-updater/bare@1.0.0-rc.38
  - hot-updater@1.0.0-rc.38
  - @hot-updater/cli-tools@1.0.0-rc.38
  - @hot-updater/plugin-core@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- Updated dependencies [5a5dd3e]
  - hot-updater@1.0.0-rc.37
  - @hot-updater/cli-tools@1.0.0-rc.37
  - @hot-updater/plugin-core@1.0.0-rc.37
  - @hot-updater/bare@1.0.0-rc.37

## 1.0.0-rc.36

### Patch Changes

- Updated dependencies [c527bb2]
  - hot-updater@1.0.0-rc.36
  - @hot-updater/cli-tools@1.0.0-rc.36
  - @hot-updater/plugin-core@1.0.0-rc.36
  - @hot-updater/bare@1.0.0-rc.36

## 1.0.0-rc.35

### Patch Changes

- @hot-updater/cli-tools@1.0.0-rc.35
  - hot-updater@1.0.0-rc.35
  - @hot-updater/bare@1.0.0-rc.35
  - @hot-updater/plugin-core@1.0.0-rc.35

## 1.0.0-rc.34

### Patch Changes

- Updated dependencies [48241d4]
  - hot-updater@1.0.0-rc.34
  - @hot-updater/cli-tools@1.0.0-rc.34
  - @hot-updater/plugin-core@1.0.0-rc.30
  - @hot-updater/bare@1.0.0-rc.34

## 1.0.0-rc.33

### Patch Changes

- Updated dependencies [9fe6dfd]
  - hot-updater@1.0.0-rc.33
  - @hot-updater/cli-tools@1.0.0-rc.33
  - @hot-updater/plugin-core@1.0.0-rc.29
  - @hot-updater/bare@1.0.0-rc.33

## 1.0.0-rc.32

### Patch Changes

- hot-updater@1.0.0-rc.32
  - @hot-updater/cli-tools@1.0.0-rc.32
  - @hot-updater/plugin-core@1.0.0-rc.29
  - @hot-updater/bare@1.0.0-rc.32

## 1.0.0-rc.31

### Patch Changes

- Updated dependencies [d846556]
  - hot-updater@1.0.0-rc.31
  - @hot-updater/cli-tools@1.0.0-rc.31
  - @hot-updater/plugin-core@1.0.0-rc.28
  - @hot-updater/bare@1.0.0-rc.31

## 1.0.0-rc.30

### Patch Changes

- Updated dependencies [0c884b7]
  - hot-updater@1.0.0-rc.30
  - @hot-updater/cli-tools@1.0.0-rc.30
  - @hot-updater/plugin-core@1.0.0-rc.28
  - @hot-updater/bare@1.0.0-rc.30

## 1.0.0-rc.29

### Patch Changes

- Updated dependencies [80bb792]
  - hot-updater@1.0.0-rc.29
  - @hot-updater/cli-tools@1.0.0-rc.29
  - @hot-updater/plugin-core@1.0.0-rc.28
  - @hot-updater/bare@1.0.0-rc.29

## 1.0.0-rc.28

### Patch Changes

- hot-updater@1.0.0-rc.28
  - @hot-updater/cli-tools@1.0.0-rc.28
  - @hot-updater/bare@1.0.0-rc.28

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.
- Updated dependencies
  - @hot-updater/bare@1.0.0-rc.27
  - @hot-updater/cli-tools@1.0.0-rc.27
  - @hot-updater/plugin-core@1.0.0-rc.27
  - hot-updater@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.
- Updated dependencies [c9cfed7]
  - @hot-updater/bare@1.0.0-rc.26
  - @hot-updater/cli-tools@1.0.0-rc.26
  - @hot-updater/plugin-core@1.0.0-rc.26
  - hot-updater@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.
- Updated dependencies [1bdc12f]
- Updated dependencies [c9cfed7]
  - @hot-updater/bare@1.0.0-rc.25
  - @hot-updater/cli-tools@1.0.0-rc.25
  - @hot-updater/plugin-core@1.0.0-rc.25
  - hot-updater@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- cc34295: Resolve Expo config and fingerprint dependencies from the target app with Node's package resolver. Remove Expo config file-path fallbacks, honor evaluated dynamic and platform-specific JavaScript engine settings, and preserve config and dependency errors.

  Resolve React Native metadata through its package manifest and legacy Hermes binaries from the app's dependencies, including hoisted installations.

- c9cfed7: Release the project-scoped Expo, fingerprint, React Native, and Hermes resolution fixes at 1.0.0-rc.24 so projects can install the same RC of every Hot Updater package.
- Updated dependencies [cc34295]
- Updated dependencies [c9cfed7]
  - @hot-updater/bare@1.0.0-rc.24
  - @hot-updater/cli-tools@1.0.0-rc.24
  - hot-updater@1.0.0-rc.24
  - @hot-updater/plugin-core@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- 8bef128: Resolve Expo config through its public package export so SDK 58 projects can build and sign OTA updates. Preserve legacy file and directory layouts and propagate errors from inside the config module.
- Updated dependencies [c9cfed7]
  - @hot-updater/bare@1.0.0-rc.23
  - @hot-updater/cli-tools@1.0.0-rc.23
  - @hot-updater/plugin-core@1.0.0-rc.23
  - hot-updater@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.
- Updated dependencies [4e1cb07]
- Updated dependencies [c9cfed7]
  - hot-updater@1.0.0-rc.22
  - @hot-updater/bare@1.0.0-rc.22
  - @hot-updater/cli-tools@1.0.0-rc.22
  - @hot-updater/plugin-core@1.0.0-rc.22

## 1.0.0-rc.21

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.
- bb57f25: What fills one slot of a config is now an adapter: storage, build, database, and signing. What you list in `plugins` stays a plugin: server plugins, client plugins, and the Sentry, Datadog, and BugSnag integration plugins that wrap a build adapter.
  - `@hot-updater/plugin-core`: `StoragePlugin` is `StorageAdapter`, `createStoragePlugin` is `createStorageAdapter`, `StoragePluginWith` is `StorageAdapterWith`, `CreateStoragePluginOptions` is `CreateStorageAdapterOptions`, `BuildPlugin` is `BuildAdapter`, `BuildPluginConfig` is `BuildAdapterConfig`, `BasePluginArgs` is `BuildAdapterArgs`, `BundleSigningPlugin` is `BundleSigningAdapter`, and `DatabasePluginInputError` is `DatabaseAdapterInputError`. There are no aliases.
  - `@hot-updater/bare`, `@hot-updater/expo`, and `@hot-updater/rock`: their options types are `BareAdapterConfig`, `ExpoAdapterConfig`, and `RockAdapterConfig`.
  - The CLI, the server, and the console say "storage adapter", "build adapter", "database adapter", and "signing adapter" in their messages, such as `Storage adapter "<name>" does not implement <operation>.` and `No storage adapter for protocol: <protocol>`. `hot-updater init --build <adapter>` names its option accordingly.

  Package names and factory names do not change: `s3Storage()`, `r2Storage()`, `bare()`, `expo()`, `rock()`, `postgres()`, and the rest are configured as before.

- Updated dependencies [c9cfed7]
- Updated dependencies [5ec6796]
- Updated dependencies [ab04e15]
- Updated dependencies [0d8d03b]
- Updated dependencies [eebe617]
- Updated dependencies [48cdd14]
- Updated dependencies [f185d6d]
- Updated dependencies [ab04e15]
- Updated dependencies [4d15862]
- Updated dependencies [b92970f]
- Updated dependencies [48cdd14]
- Updated dependencies [049fad1]
- Updated dependencies [61fcd51]
- Updated dependencies [bb57f25]
  - @hot-updater/bare@1.0.0-rc.21
  - @hot-updater/cli-tools@1.0.0-rc.21
  - @hot-updater/plugin-core@1.0.0-rc.21
  - hot-updater@1.0.0-rc.21

## 1.0.0-rc.17

### Patch Changes

- Updated dependencies [e696e69]
- Updated dependencies [e696e69]
- Updated dependencies [9574287]
- Updated dependencies [a084eda]
- Updated dependencies [9cd555b]
- Updated dependencies [9cd555b]
- Updated dependencies [9cd555b]
- Updated dependencies [d7f1688]
- Updated dependencies [1ddd5fc]
- Updated dependencies [14188a7]
- Updated dependencies [9cd555b]
- Updated dependencies [9a6715f]
- Updated dependencies [530cca5]
- Updated dependencies [9cd555b]
- Updated dependencies [530cca5]
  - @hot-updater/plugin-core@1.0.0-rc.17
  - hot-updater@1.0.0-rc.20
  - @hot-updater/cli-tools@1.0.0-rc.17
  - @hot-updater/bare@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [fe03f59]
- Updated dependencies [d482b13]
- Updated dependencies [8d60f68]
- Updated dependencies [d482b13]
- Updated dependencies [2431c0a]
- Updated dependencies [7ba867c]
- Updated dependencies [94b56f3]
- Updated dependencies [ad00722]
- Updated dependencies [d7df92c]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [d482b13]
- Updated dependencies [f6ffb68]
- Updated dependencies [c68e9f3]
- Updated dependencies [e542054]
- Updated dependencies [065c457]
- Updated dependencies [8a03eb2]
- Updated dependencies [d482b13]
- Updated dependencies [aee193e]
- Updated dependencies [228b6c7]
- Updated dependencies [3f30a23]
- Updated dependencies [065c457]
- Updated dependencies [df31037]
  - hot-updater@1.0.0-rc.18
  - @hot-updater/plugin-core@1.0.0-rc.16
  - @hot-updater/cli-tools@1.0.0-rc.16
  - @hot-updater/bare@1.0.0-rc.16

## 1.0.0-rc.15

### Patch Changes

- Updated dependencies [f5fffea]
- Updated dependencies [88add06]
- Updated dependencies [79c3eea]
- Updated dependencies [d99530b]
- Updated dependencies [39f60f9]
  - @hot-updater/plugin-core@1.0.0-rc.15
  - hot-updater@1.0.0-rc.17
  - @hot-updater/cli-tools@1.0.0-rc.15
  - @hot-updater/bare@1.0.0-rc.15

## 1.0.0-rc.14

### Patch Changes

- Align all Hot Updater packages on 1.0.0-rc.14 for a coordinated release candidate. Future releases continue to use independent package versions.
- Updated dependencies [479c1e5]
- Updated dependencies
- Updated dependencies [b23db5e]
- Updated dependencies [b23db5e]
- Updated dependencies [e828ecb]
  - @hot-updater/plugin-core@1.0.0-rc.14
  - @hot-updater/bare@1.0.0-rc.14
  - @hot-updater/cli-tools@1.0.0-rc.14
  - hot-updater@1.0.0-rc.14

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [663d8e9]
  - @hot-updater/plugin-core@1.0.0-rc.3
  - hot-updater@1.0.0-rc.8
  - @hot-updater/cli-tools@1.0.0-rc.3
  - @hot-updater/bare@1.0.0-rc.3

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [8c3c4f2]
- Updated dependencies [51300d4]
- Updated dependencies [6ccceec]
- Updated dependencies [590ca70]
- Updated dependencies [a837c71]
- Updated dependencies [f48521a]
- Updated dependencies [0546348]
  - hot-updater@1.0.0-rc.3
  - @hot-updater/plugin-core@1.0.0-rc.2
  - @hot-updater/cli-tools@1.0.0-rc.2
  - @hot-updater/bare@1.0.0-rc.2

## 1.0.0-rc.3

### Patch Changes

- f4de12f: Load the Expo config module through dynamic imports so the published build
  plugin resolves both the legacy and current Expo SDK layouts in ESM.

## 1.0.0-rc.2

### Patch Changes

- 8145d48: Separate bundle signer identity from the native trust anchor. Signing providers
  now expose public identity only through `getPublicKey()`, while Expo reads its
  public trust-anchor file exclusively from the app config plugin and includes it
  in native fingerprints. Add public-key materialization for Expo and validate
  Expo CNG trust anchors during deploy and doctor without loading signing
  credentials during prebuild.
- Updated dependencies [6d0cdc7]
- Updated dependencies [8145d48]
  - @hot-updater/plugin-core@1.0.0-rc.1
  - @hot-updater/cli-tools@1.0.0-rc.1
  - hot-updater@1.0.0-rc.2
  - @hot-updater/bare@1.0.0-rc.1

## 1.0.0-rc.1

### Patch Changes

- 4ae1bd1: Escape bundle signing public key newlines when writing AndroidManifest metadata.

## 1.0.0-rc.0

### Major Changes

- adb0e40: Release HotUpdater 1.0 with the Release Catalog architecture.

### Minor Changes

- f5f7de7: Move the Expo config plugin from `@hot-updater/react-native` to
  `@hot-updater/expo`. Configure Expo apps with `@hot-updater/expo` in the
  `plugins` array of `app.json` or `app.config.js`.

### Patch Changes

- a5ac9e0: Preserve Metro as the JavaScript bundle source for Android debug builds, migrate previously generated config-plugin output, and continue using Hot Updater bundles for release builds.
- c355c26: Extend Bundle Signing with plugins for a generic remote signing endpoint, AWS
  KMS, and Google Cloud KMS while preserving v0 local `enabled`/`privateKeyPath`
  configuration. Local `publicKeyPath` is optional; signing plugins require it.
  Support public-key-only native/Expo builds and sanitized read-only Console
  inspection. Local PEM is the standard baseline, while AWS KMS and Google Cloud
  KMS provide hardened, non-exportable key custody through optional SDK peers.

  Require RSA keys of at least 2048 bits, validate explicit public-key pins and
  native key matches before deployment, and verify signatures before upload.
  Prevent key generation from overwriting existing files and default to
  cancelling replacement of a different or invalid embedded public key. Existing
  v0 CLI-generated keys meet the key requirements; signing-key changes still
  require a native-first rollout.

- Updated dependencies [3b367e7]
- Updated dependencies [353e1ca]
- Updated dependencies [b424d47]
- Updated dependencies [3b367e7]
- Updated dependencies [9650748]
- Updated dependencies [88c163a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
- Updated dependencies [5a2e1cd]
- Updated dependencies [adb0e40]
- Updated dependencies [c387b0b]
- Updated dependencies [e2455c5]
- Updated dependencies [c06c7df]
- Updated dependencies [c8e24cd]
- Updated dependencies [25af6ef]
- Updated dependencies [c06c7df]
- Updated dependencies [c355c26]
- Updated dependencies [7ec1a46]
- Updated dependencies [3b367e7]
- Updated dependencies [a9ffb2a]
- Updated dependencies [a9ffb2a]
  - @hot-updater/plugin-core@1.0.0-rc.0
  - @hot-updater/cli-tools@1.0.0-rc.0
  - hot-updater@1.0.0-rc.0
  - @hot-updater/bare@1.0.0-rc.0

## 0.36.0

### Patch Changes

- Updated dependencies [9759e8a]
  - @hot-updater/cli-tools@0.36.0
  - @hot-updater/plugin-core@0.36.0
  - @hot-updater/bare@0.36.0

## 0.35.12

### Patch Changes

- Updated dependencies [fd30452]
- Updated dependencies [6e8b32e]
  - @hot-updater/cli-tools@0.35.12
  - @hot-updater/plugin-core@0.35.12
  - @hot-updater/bare@0.35.12

## 0.35.11

### Patch Changes

- Updated dependencies [1a3a621]
  - @hot-updater/plugin-core@0.35.11
  - @hot-updater/cli-tools@0.35.11
  - @hot-updater/bare@0.35.11

## 0.35.10

### Patch Changes

- Updated dependencies [ce8d254]
  - @hot-updater/plugin-core@0.35.10
  - @hot-updater/cli-tools@0.35.10
  - @hot-updater/bare@0.35.10

## 0.35.9

### Patch Changes

- Updated dependencies [8688b1a]
- Updated dependencies [f9bb26d]
  - @hot-updater/cli-tools@0.35.9
  - @hot-updater/bare@0.35.9
  - @hot-updater/plugin-core@0.35.9

## 0.35.8

### Patch Changes

- Updated dependencies [4f9fab2]
  - @hot-updater/cli-tools@0.35.8
  - @hot-updater/bare@0.35.8
  - @hot-updater/plugin-core@0.35.8

## 0.35.7

### Patch Changes

- @hot-updater/cli-tools@0.35.7
- @hot-updater/bare@0.35.7
- @hot-updater/plugin-core@0.35.7

## 0.35.6

### Patch Changes

- @hot-updater/cli-tools@0.35.6
- @hot-updater/bare@0.35.6
- @hot-updater/plugin-core@0.35.6

## 0.35.5

### Patch Changes

- @hot-updater/cli-tools@0.35.5
- @hot-updater/bare@0.35.5
- @hot-updater/plugin-core@0.35.5

## 0.35.4

### Patch Changes

- @hot-updater/cli-tools@0.35.4
- @hot-updater/bare@0.35.4
- @hot-updater/plugin-core@0.35.4

## 0.35.3

### Patch Changes

- 4c13662: fix(expo): disable minify when Hermes is enabled
  - @hot-updater/cli-tools@0.35.3
  - @hot-updater/bare@0.35.3
  - @hot-updater/plugin-core@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/cli-tools@0.35.2
- @hot-updater/bare@0.35.2
- @hot-updater/plugin-core@0.35.2

## 0.35.1

### Patch Changes

- @hot-updater/cli-tools@0.35.1
- @hot-updater/bare@0.35.1
- @hot-updater/plugin-core@0.35.1

## 0.35.0

### Patch Changes

- @hot-updater/cli-tools@0.35.0
- @hot-updater/bare@0.35.0
- @hot-updater/plugin-core@0.35.0

## 0.34.0

### Patch Changes

- Updated dependencies [088f6c1]
  - @hot-updater/plugin-core@0.34.0
  - @hot-updater/cli-tools@0.34.0
  - @hot-updater/bare@0.34.0

## 0.33.2

### Patch Changes

- d57a9cb: fix(expo): transform DOM components emitted by JSX runtime
  - @hot-updater/cli-tools@0.33.2
  - @hot-updater/bare@0.33.2
  - @hot-updater/plugin-core@0.33.2

## 0.33.1

### Patch Changes

- Updated dependencies [a5c4467]
  - @hot-updater/plugin-core@0.33.1
  - @hot-updater/cli-tools@0.33.1
  - @hot-updater/bare@0.33.1

## 0.33.0

### Patch Changes

- Updated dependencies [070a86f]
- Updated dependencies [e914f56]
  - @hot-updater/cli-tools@0.33.0
  - @hot-updater/plugin-core@0.33.0
  - @hot-updater/bare@0.33.0

## 0.32.0

### Patch Changes

- Updated dependencies [4e6d2ec]
  - @hot-updater/cli-tools@0.32.0
  - @hot-updater/plugin-core@0.32.0
  - @hot-updater/bare@0.32.0

## 0.31.4

### Patch Changes

- @hot-updater/cli-tools@0.31.4
- @hot-updater/bare@0.31.4
- @hot-updater/plugin-core@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/cli-tools@0.31.3
- @hot-updater/bare@0.31.3
- @hot-updater/plugin-core@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/cli-tools@0.31.2
- @hot-updater/bare@0.31.2
- @hot-updater/plugin-core@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/cli-tools@0.31.1
- @hot-updater/bare@0.31.1
- @hot-updater/plugin-core@0.31.1

## 0.31.0

### Patch Changes

- @hot-updater/cli-tools@0.31.0
- @hot-updater/plugin-core@0.31.0
- @hot-updater/bare@0.31.0

## 0.30.12

### Patch Changes

- @hot-updater/cli-tools@0.30.12
- @hot-updater/bare@0.30.12
- @hot-updater/plugin-core@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/cli-tools@0.30.11
- @hot-updater/bare@0.30.11
- @hot-updater/plugin-core@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/cli-tools@0.30.10
- @hot-updater/bare@0.30.10
- @hot-updater/plugin-core@0.30.10

## 0.30.9

### Patch Changes

- @hot-updater/cli-tools@0.30.9
- @hot-updater/bare@0.30.9
- @hot-updater/plugin-core@0.30.9

## 0.30.8

### Patch Changes

- Updated dependencies [6019156]
  - @hot-updater/cli-tools@0.30.8
  - @hot-updater/plugin-core@0.30.8
  - @hot-updater/bare@0.30.8

## 0.30.7

### Patch Changes

- Updated dependencies [03fd179]
  - @hot-updater/cli-tools@0.30.7
  - @hot-updater/bare@0.30.7
  - @hot-updater/plugin-core@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/cli-tools@0.30.6
- @hot-updater/bare@0.30.6
- @hot-updater/plugin-core@0.30.6

## 0.30.5

### Patch Changes

- @hot-updater/cli-tools@0.30.5
- @hot-updater/bare@0.30.5
- @hot-updater/plugin-core@0.30.5

## 0.30.4

### Patch Changes

- @hot-updater/cli-tools@0.30.4
- @hot-updater/bare@0.30.4
- @hot-updater/plugin-core@0.30.4

## 0.30.3

### Patch Changes

- @hot-updater/cli-tools@0.30.3
- @hot-updater/bare@0.30.3
- @hot-updater/plugin-core@0.30.3

## 0.30.2

### Patch Changes

- @hot-updater/cli-tools@0.30.2
- @hot-updater/bare@0.30.2
- @hot-updater/plugin-core@0.30.2

## 0.30.1

### Patch Changes

- @hot-updater/cli-tools@0.30.1
- @hot-updater/bare@0.30.1
- @hot-updater/plugin-core@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/cli-tools@0.30.0
  - @hot-updater/bare@0.30.0
  - @hot-updater/plugin-core@0.30.0

## 0.29.8

### Patch Changes

- @hot-updater/cli-tools@0.29.8
- @hot-updater/bare@0.29.8
- @hot-updater/plugin-core@0.29.8

## 0.29.7

### Patch Changes

- @hot-updater/cli-tools@0.29.7
- @hot-updater/bare@0.29.7
- @hot-updater/plugin-core@0.29.7

## 0.29.6

### Patch Changes

- Updated dependencies [80cce61]
  - @hot-updater/cli-tools@0.29.6
  - @hot-updater/bare@0.29.6
  - @hot-updater/plugin-core@0.29.6

## 0.29.5

### Patch Changes

- Updated dependencies [52208f4]
  - @hot-updater/plugin-core@0.29.5
  - @hot-updater/cli-tools@0.29.5
  - @hot-updater/bare@0.29.5

## 0.29.4

### Patch Changes

- @hot-updater/cli-tools@0.29.4
- @hot-updater/bare@0.29.4
- @hot-updater/plugin-core@0.29.4

## 0.29.3

### Patch Changes

- Updated dependencies [d1ffb83]
  - @hot-updater/plugin-core@0.29.3
  - @hot-updater/cli-tools@0.29.3
  - @hot-updater/bare@0.29.3

## 0.29.2

### Patch Changes

- Updated dependencies [2a1bc80]
  - @hot-updater/cli-tools@0.29.2
  - @hot-updater/plugin-core@0.29.2
  - @hot-updater/bare@0.29.2

## 0.29.1

### Patch Changes

- c283b5f: feat: add resetCache option to `bare` and `expo` plugin configurations
- Updated dependencies [c283b5f]
  - @hot-updater/bare@0.29.1
  - @hot-updater/cli-tools@0.29.1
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
  - @hot-updater/bare@0.29.0

## 0.28.0

### Patch Changes

- @hot-updater/cli-tools@0.28.0
- @hot-updater/bare@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/cli-tools@0.27.1
- @hot-updater/bare@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/cli-tools@0.27.0
  - @hot-updater/bare@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/cli-tools@0.26.2
- @hot-updater/bare@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- @hot-updater/cli-tools@0.26.1
- @hot-updater/bare@0.26.1
- @hot-updater/plugin-core@0.26.1

## 0.26.0

### Patch Changes

- @hot-updater/cli-tools@0.26.0
- @hot-updater/bare@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/cli-tools@0.25.14
- @hot-updater/bare@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/cli-tools@0.25.13
- @hot-updater/bare@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/cli-tools@0.25.12
- @hot-updater/bare@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- @hot-updater/cli-tools@0.25.11
- @hot-updater/bare@0.25.11
- @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- Updated dependencies [90f9610]
- Updated dependencies [03c5adc]
  - @hot-updater/cli-tools@0.25.10
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/bare@0.25.10

## 0.25.9

### Patch Changes

- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9
  - @hot-updater/cli-tools@0.25.9
  - @hot-updater/bare@0.25.9

## 0.25.8

### Patch Changes

- @hot-updater/cli-tools@0.25.8
- @hot-updater/bare@0.25.8
- @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- @hot-updater/cli-tools@0.25.7
- @hot-updater/bare@0.25.7
- @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/cli-tools@0.25.6
- @hot-updater/bare@0.25.6
- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/cli-tools@0.25.5
- @hot-updater/bare@0.25.5
- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- Updated dependencies [8c83ff2]
  - @hot-updater/cli-tools@0.25.4
  - @hot-updater/bare@0.25.4
  - @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/cli-tools@0.25.3
- @hot-updater/bare@0.25.3
- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- @hot-updater/cli-tools@0.25.2
- @hot-updater/bare@0.25.2
- @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- @hot-updater/cli-tools@0.25.1
- @hot-updater/bare@0.25.1
- @hot-updater/plugin-core@0.25.1

## 0.25.0

### Minor Changes

- d22b48a: feat(expo): expo 'use dom' correct ota update

### Patch Changes

- @hot-updater/cli-tools@0.25.0
- @hot-updater/bare@0.25.0
- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/cli-tools@0.24.7
  - @hot-updater/bare@0.24.7
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- Updated dependencies [9d7b6af]
- Updated dependencies [a8a27e2]
  - @hot-updater/cli-tools@0.24.6
  - @hot-updater/bare@0.24.6
  - @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- @hot-updater/cli-tools@0.24.5
- @hot-updater/bare@0.24.5
- @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4
  - @hot-updater/cli-tools@0.24.4
  - @hot-updater/bare@0.24.4

## 0.24.3

### Patch Changes

- @hot-updater/cli-tools@0.24.3
- @hot-updater/bare@0.24.3
- @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- @hot-updater/cli-tools@0.24.2
- @hot-updater/bare@0.24.2
- @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- @hot-updater/cli-tools@0.24.1
- @hot-updater/bare@0.24.1
- @hot-updater/plugin-core@0.24.1

## 0.24.0

### Patch Changes

- @hot-updater/cli-tools@0.24.0
- @hot-updater/bare@0.24.0
- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- @hot-updater/cli-tools@0.23.1
- @hot-updater/bare@0.23.1
- @hot-updater/plugin-core@0.23.1

## 0.23.0

### Patch Changes

- @hot-updater/plugin-core@0.23.0
- @hot-updater/cli-tools@0.23.0
- @hot-updater/bare@0.23.0

## 0.22.2

### Patch Changes

- @hot-updater/cli-tools@0.22.2
- @hot-updater/bare@0.22.2
- @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- @hot-updater/cli-tools@0.22.1
- @hot-updater/bare@0.22.1
- @hot-updater/plugin-core@0.22.1

## 0.22.0

### Patch Changes

- @hot-updater/cli-tools@0.22.0
- @hot-updater/bare@0.22.0
- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- @hot-updater/cli-tools@0.21.15
- @hot-updater/plugin-core@0.21.15
- @hot-updater/bare@0.21.15

## 0.21.14

### Patch Changes

- @hot-updater/cli-tools@0.21.14
- @hot-updater/bare@0.21.14
- @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- @hot-updater/cli-tools@0.21.13
- @hot-updater/bare@0.21.13
- @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- Updated dependencies [5c4b98e]
  - @hot-updater/plugin-core@0.21.12
  - @hot-updater/cli-tools@0.21.12
  - @hot-updater/bare@0.21.12

## 0.21.11

### Patch Changes

- e2b67d7: fix(cli-tools): esm only package bundle
- Updated dependencies [d6c3a65]
- Updated dependencies [e2b67d7]
  - @hot-updater/cli-tools@0.21.11
  - @hot-updater/bare@0.21.11
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- @hot-updater/cli-tools@0.21.10
- @hot-updater/plugin-core@0.21.10
- @hot-updater/bare@0.21.10

## 0.21.9

### Patch Changes

- Updated dependencies [aa399a6]
  - @hot-updater/plugin-core@0.21.9
  - @hot-updater/cli-tools@0.21.9
  - @hot-updater/bare@0.21.9

## 0.21.8

### Patch Changes

- Updated dependencies [3fe8c81]
  - @hot-updater/plugin-core@0.21.8
  - @hot-updater/cli-tools@0.21.8
  - @hot-updater/bare@0.21.8

## 0.21.7

### Patch Changes

- Updated dependencies [2b408f2]
  - @hot-updater/plugin-core@0.21.7
  - @hot-updater/bare@0.21.7

## 0.21.6

### Patch Changes

- @hot-updater/bare@0.21.6
- @hot-updater/plugin-core@0.21.6

## 0.21.5

### Patch Changes

- @hot-updater/bare@0.21.5
- @hot-updater/plugin-core@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [5d3070a]
  - @hot-updater/plugin-core@0.21.4
  - @hot-updater/bare@0.21.4

## 0.21.3

### Patch Changes

- @hot-updater/bare@0.21.3
- @hot-updater/plugin-core@0.21.3

## 0.21.2

### Patch Changes

- @hot-updater/bare@0.21.2
- @hot-updater/plugin-core@0.21.2

## 0.21.1

### Patch Changes

- Updated dependencies [7b7bc48]
  - @hot-updater/plugin-core@0.21.1
  - @hot-updater/bare@0.21.1

## 0.22.0

### Minor Changes

- 036f8f0: feat: support `@hot-updater/server` for self-hosted (WIP)

### Patch Changes

- Updated dependencies [610b2dd]
- Updated dependencies [afb084b]
- Updated dependencies [036f8f0]
  - @hot-updater/plugin-core@0.22.0
  - @hot-updater/bare@0.22.0

## 0.20.15

### Patch Changes

- Updated dependencies [526a5ba]
- Updated dependencies [ddf6f2c]
  - @hot-updater/plugin-core@0.20.15
  - @hot-updater/bare@0.20.15

## 0.20.14

### Patch Changes

- Updated dependencies [a61fa0e]
  - @hot-updater/plugin-core@0.20.14
  - @hot-updater/bare@0.20.14

## 0.20.13

### Patch Changes

- @hot-updater/bare@0.20.13
- @hot-updater/plugin-core@0.20.13

## 0.20.12

### Patch Changes

- @hot-updater/bare@0.20.12
- @hot-updater/plugin-core@0.20.12

## 0.20.11

### Patch Changes

- Updated dependencies [cb9c05b]
  - @hot-updater/plugin-core@0.20.11
  - @hot-updater/bare@0.20.11

## 0.20.10

### Patch Changes

- @hot-updater/bare@0.20.10
- @hot-updater/plugin-core@0.20.10

## 0.20.9

### Patch Changes

- @hot-updater/bare@0.20.9
- @hot-updater/plugin-core@0.20.9

## 0.20.8

### Patch Changes

- Updated dependencies [ad7c999]
  - @hot-updater/plugin-core@0.20.8
  - @hot-updater/bare@0.20.8

## 0.20.7

### Patch Changes

- a92992c: chore(tsdown): failOnWarn true
- Updated dependencies [a92992c]
  - @hot-updater/plugin-core@0.20.7
  - @hot-updater/bare@0.20.7

## 0.20.6

### Patch Changes

- Updated dependencies [6a905d8]
  - @hot-updater/plugin-core@0.20.6
  - @hot-updater/bare@0.20.6

## 0.20.5

### Patch Changes

- @hot-updater/bare@0.20.5
- @hot-updater/plugin-core@0.20.5

## 0.20.4

### Patch Changes

- Updated dependencies [5314b31]
- Updated dependencies [711392b]
  - @hot-updater/plugin-core@0.20.4
  - @hot-updater/bare@0.20.4

## 0.20.3

### Patch Changes

- Updated dependencies [e63056a]
  - @hot-updater/plugin-core@0.20.3
  - @hot-updater/bare@0.20.3

## 0.20.2

### Patch Changes

- Updated dependencies [0e78fb0]
  - @hot-updater/plugin-core@0.20.2
  - @hot-updater/bare@0.20.2

## 0.20.1

### Patch Changes

- Updated dependencies [a3a4a28]
  - @hot-updater/plugin-core@0.20.1
  - @hot-updater/bare@0.20.1

## 0.20.0

### Patch Changes

- Updated dependencies [bc8e23d]
  - @hot-updater/plugin-core@0.20.0
  - @hot-updater/bare@0.20.0

## 0.19.10

### Patch Changes

- Updated dependencies [2bc52e8]
  - @hot-updater/plugin-core@0.19.10
  - @hot-updater/bare@0.19.10

## 0.19.9

### Patch Changes

- @hot-updater/bare@0.19.9
- @hot-updater/plugin-core@0.19.9

## 0.19.8

### Patch Changes

- @hot-updater/bare@0.19.8
- @hot-updater/plugin-core@0.19.8

## 0.19.7

### Patch Changes

- @hot-updater/bare@0.19.7
- @hot-updater/plugin-core@0.19.7

## 0.19.6

### Patch Changes

- 657a10e: Android Native Build - Gradle Build
- Updated dependencies [657a10e]
  - @hot-updater/plugin-core@0.19.6
  - @hot-updater/bare@0.19.6

## 0.19.5

### Patch Changes

- 40d28c2: bump rnef
- Updated dependencies [40d28c2]
  - @hot-updater/bare@0.19.5
  - @hot-updater/plugin-core@0.19.5

## 0.19.4

### Patch Changes

- Updated dependencies [0ddc955]
  - @hot-updater/plugin-core@0.19.4
  - @hot-updater/bare@0.19.4

## 0.19.3

### Patch Changes

- Updated dependencies [0c0ab1d]
  - @hot-updater/plugin-core@0.19.3
  - @hot-updater/bare@0.19.3

## 0.19.2

### Patch Changes

- @hot-updater/bare@0.19.2
- @hot-updater/plugin-core@0.19.2

## 0.19.1

### Patch Changes

- @hot-updater/bare@0.19.1
- @hot-updater/plugin-core@0.19.1

## 0.19.0

### Minor Changes

- 886809d: fix(babel): make sure the backend can handle channel changes for a bundle and still receive updates correctly

### Patch Changes

- Updated dependencies [886809d]
  - @hot-updater/plugin-core@0.19.0
  - @hot-updater/bare@0.19.0

## 0.18.5

### Patch Changes

- Updated dependencies [494ce31]
  - @hot-updater/plugin-core@0.18.5
  - @hot-updater/bare@0.18.5

## 0.18.4

### Patch Changes

- @hot-updater/bare@0.18.4
- @hot-updater/plugin-core@0.18.4

## 0.18.3

### Patch Changes

- @hot-updater/bare@0.18.3
- @hot-updater/plugin-core@0.18.3

## 0.18.2

### Patch Changes

- Updated dependencies [437c98e]
  - @hot-updater/plugin-core@0.18.2
  - @hot-updater/bare@0.18.2

## 0.18.1

### Patch Changes

- @hot-updater/bare@0.18.1
- @hot-updater/plugin-core@0.18.1

## 0.18.0

### Patch Changes

- Updated dependencies [73ec434]
  - @hot-updater/plugin-core@0.18.0
  - @hot-updater/bare@0.18.0
