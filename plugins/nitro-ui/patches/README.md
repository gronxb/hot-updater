# Nitro UI patches

Bun's `patchedDependencies` takes one patch per package, so each file holds every
change the SDK needs from that Nitro UI 0.3.0 package. Each change is a proposal
to Nitro UI. Delete a patch, or its hunks, once a Nitro UI release includes the
pull request below, and bump the Nitro UI version.

## `nitro-ui-runtime-0.3.0.patch`

Bundle selection and start failure, [margelo/nitro-ui#1101](https://github.com/margelo/nitro-ui/pull/1101):

- `Sources/NitroUIRuntime/NitroUIAppDelegate.swift`: `releaseBundleURL()`,
  `runtimeDidFailToStartNotification`, `reloadRuntimeNotification` and a
  pending-flag `reloadRuntime()`.
- `android/src/main/java/com/margelo/nitroui/runtime/NitroActivity.kt`:
  `releaseBundleFile()`, `startErrorListeners`, `NitroStartErrorListener` and a
  public, pending-flag `reloadRuntime()`.

Images in an update, the runtime half of [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120):

- `Sources/NitroUIRuntimeCxx/JSRuntime.cpp` and
  `android/src/main/cpp/AndroidRuntime.cpp`: set `__nitroUIBundlePath` before
  evaluating a bundle file.

## `nitro-ui-bundler-0.3.0.patch`

Images in an update, [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120): `bundleAssetsDirectory`
writes each imported bitmap to `<directory>/<name>.<format>`, and the image module
loads the native resource when the app has it, otherwise the file in `assets/`
beside `__nitroUIBundlePath`.

Updates compiled against an installed build's static framework, item 3 of
[margelo/nitro-ui#1159](https://github.com/margelo/nitro-ui/issues/1159):
`staticFrameworkId` returns the ID a Release build of an entry compiles, and
`bundleForStaticFramework` emits app bytecode for an installed framework with
that ID. The framework builds apart from the app, like shared modules in Module
Federation: it holds every public entry point of `react` and the `nitro-ui-*`
packages the app depends on, and the app build leaves them external, so app
code never changes the ID.

## `nitro-ui-cli-0.3.0.patch`

Images in an update, [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120): `nitro-ui bundle
--bundle-assets-dir <directory>`.

Updates compiled against an installed build's static framework, item 3 of
[margelo/nitro-ui#1159](https://github.com/margelo/nitro-ui/issues/1159):
`nitro-ui framework-id --platform <platform> [--json]` and `nitro-ui bundle
--static-framework-id <id>`.

## `nitro-ui-core-0.3.0.patch`

Updates compiled against an installed build's static framework, item 3 of
[margelo/nitro-ui#1159](https://github.com/margelo/nitro-ui/issues/1159):
`staticFrameworkId()` returns the ID of the static framework the running
Release build installed.

## How an update reaches the store build

A deploy compiles the update as app bytecode for the static framework its
sources compile, and records that framework's ID on the release as its native
target. A device reads its own build's ID with `staticFrameworkId()` and
selects only releases whose native target is the same, or that have none, so
a build with another framework keeps the bundle it runs. Editing app code
keeps the ID. Updating `react`, a `nitro-ui-*` package, or the bundler changes
it, and only a new binary takes that update.
