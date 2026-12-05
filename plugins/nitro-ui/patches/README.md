# Nitro UI patches

The SDK needs three pull requests to Nitro UI. They change four Nitro UI 0.3.0
packages, and Bun's `patchedDependencies` takes one patch per package, so the
three pull requests are four files. Each file is the pull requests' changes to
that package, backported to 0.3.0. Once a Nitro UI release includes all three,
delete the four files and bump the Nitro UI version.

| Pull request | `runtime` | `bundler` | `cli` | `core` |
| --- | --- | --- | --- | --- |
| [#1101](https://github.com/margelo/nitro-ui/pull/1101) Bundle selection and start failure | ✓ | | | |
| [#1120](https://github.com/margelo/nitro-ui/pull/1120) Images in an update | ✓ | ✓ | ✓ | |
| [#1191](https://github.com/margelo/nitro-ui/pull/1191) App bytecode for an installed static framework | | ✓ | ✓ | ✓ |

## [margelo/nitro-ui#1101](https://github.com/margelo/nitro-ui/pull/1101): bundle selection and start failure

`nitro-ui-runtime-0.3.0.patch`:

- `Sources/NitroUIRuntime/NitroUIAppDelegate.swift`: `releaseBundleURL()`,
  `runtimeDidFailToStartNotification`, `reloadRuntimeNotification` and a
  pending-flag `reloadRuntime()`.
- `android/src/main/java/com/margelo/nitroui/runtime/NitroActivity.kt`:
  `releaseBundleFile()`, `startErrorListeners`, `NitroStartErrorListener` and a
  public, pending-flag `reloadRuntime()`. The embedded bundle still runs from
  the copy 0.3.0 makes, and `NitroStartErrorListener` sits in this file.

## [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120): images in an update

- `nitro-ui-runtime-0.3.0.patch`: `JSRuntime.cpp` and `AndroidRuntime.cpp` set
  `__nitroUIBundlePath` before evaluating a bundle file.
- `nitro-ui-bundler-0.3.0.patch`: `bundleAssetsDirectory` writes each imported
  bitmap to `<directory>/<name>.<format>`, and the image module loads the
  native resource when the app has it, otherwise the file in `assets/` beside
  `__nitroUIBundlePath`.
- `nitro-ui-cli-0.3.0.patch`: `nitro-ui bundle --bundle-assets-dir <directory>`.

## [margelo/nitro-ui#1191](https://github.com/margelo/nitro-ui/pull/1191): app bytecode for an installed static framework

- `nitro-ui-bundler-0.3.0.patch`: `staticFrameworkId` returns the ID a Release
  build of an entry compiles, and `bundleForStaticFramework` emits app bytecode
  for an installed framework with that ID. The framework builds apart from the
  app, like shared modules in Module Federation: it holds every public entry
  point of `react` and the `nitro-ui-*` packages the app depends on, and the
  app build leaves them external, so app code never changes the ID.
- `nitro-ui-cli-0.3.0.patch`: `nitro-ui framework-id --platform <platform>
  [--json]` and `nitro-ui bundle --static-framework-id <id>`.
- `nitro-ui-core-0.3.0.patch`: `staticFrameworkId()` returns the ID of the
  static framework the running Release build installed.

The pull request also passes Nitro UI's `appPlugins`, which 0.3.0 doesn't have.

## How an update reaches the store build

A deploy compiles the update as app bytecode for the static framework its
sources compile, and records that framework's ID on the release as its native
target. A device reads its own build's ID with `staticFrameworkId()` and
selects only releases whose native target is the same, or that have none, so
a build with another framework keeps the bundle it runs. Editing app code
keeps the ID. Updating `react`, a `nitro-ui-*` package, or the bundler changes
it, and only a new binary takes that update.
