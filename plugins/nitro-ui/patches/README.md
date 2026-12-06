# Nitro UI patches

The SDK needs three pull requests to Nitro UI. They change four Nitro UI 0.3.0
packages, and Bun's `patchedDependencies` takes one patch per package, so each
file holds the pull requests' changes to that package, backported to 0.3.0.
To adopt a release that includes all three changes and the Android image
density fix, verify the [patch-free Release OTA suite](../../../e2e/nitro-ui/README.md#verify-a-nitro-ui-release-without-patches).
Once both platforms pass on the published packages, update the pinned example
and setup guide, then remove the backport files.

| Pull request | `runtime` | `bundler` | `cli` | `renderer` |
| --- | --- | --- | --- | --- |
| [#1101](https://github.com/margelo/nitro-ui/pull/1101) Bundle selection and start failure | ✓ | | | |
| [#1120](https://github.com/margelo/nitro-ui/pull/1120) Images in an update | ✓ | ✓ | ✓ | ✓ |
| [#1192](https://github.com/margelo/nitro-ui/pull/1192) A static framework ID app code doesn't change | | ✓ | | |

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
  bitmap's largest file to `<directory>/<name>@<scale>x.<format>`, in a plain
  Release build and in a static framework build (`bundleStaticFramework`). The
  image module loads the native resource when the app has it, otherwise the
  file in `assets/` beside `__nitroUIBundlePath`. A build with only
  `bundleAssetsDirectory` fails when it imports a font or SVG.
- `nitro-ui-renderer-0.3.0.patch`: `ImageFactory.loadFromFile` on Android loads
  a `@2x` or `@3x` file at that scale, as `UIImage(contentsOfFile:)` does on
  iOS.
- `nitro-ui-cli-0.3.0.patch`: `nitro-ui bundle --bundle-assets-dir
  <directory>`, also with `--static-framework-output`, which takes
  `--asset-catalog` on iOS as it takes `--android-assets-dir` on Android.

0.3.0 has no `appPlugins`, so the backport passes none.

## [margelo/nitro-ui#1192](https://github.com/margelo/nitro-ui/pull/1192): a static framework ID app code doesn't change

- `nitro-ui-bundler-0.3.0.patch`: `splitStaticFramework` makes the entry import
  a module that re-exports every public entry point of `react`, the
  `nitro-ui-*` packages the app lists, and the packages they depend on that the
  app lists in any dependency field, such as `nitro-core`, without evaluating
  them. Tree-shaking
  no longer removes framework exports the app doesn't import, and the build
  runs from the app's package directory, so neither app code nor the working
  directory changes the framework or its ID. `staticFrameworkId` builds the
  framework with an empty module in the entry's place and returns its ID.

## How an update reaches the store build

A deploy runs the same static framework build a Release build of the app runs
(`nitro-ui bundle --static-framework-output`), keeps its app bytecode and
images, and records the compatibility key derived from `staticFrameworkId`, the ID that
build gives its framework, prefixed with `nitro-ui.static-framework.v1:`. The SDK
derives the same key from `globalThis.__nitroUIFramework.id` and selects only releases whose key
is the same, or that have none, so a build with another framework keeps the
bundle it runs. Editing app code keeps the ID. Updating `react`, a
`nitro-ui-*` package, or the bundler changes it, and only a new binary takes
that update.

Build updates with the package manager the store build used. Module paths in
the framework, and so its ID, follow how it lays out `node_modules`.
