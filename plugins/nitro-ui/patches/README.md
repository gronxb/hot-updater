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

Updates compiled against the store build's static framework, proposed for
[margelo/nitro-ui#1027](https://github.com/margelo/nitro-ui/issues/1027): a
Release build writes its framework's ID to `NitroUIFramework.id` next to its
bytecode, `staticFrameworkId` returns the ID an entry compiles, and
`bundleForStaticFramework` emits app bytecode for an installed framework.

## `nitro-ui-cli-0.3.0.patch`

Images in an update, [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120): `nitro-ui bundle
--bundle-assets-dir <directory>`.

Updates compiled against the store build's static framework, proposed for
[margelo/nitro-ui#1027](https://github.com/margelo/nitro-ui/issues/1027):
`nitro-ui framework-id --platform <platform>` and `nitro-ui bundle
--static-framework-id <id>`.

## How an update reaches the store build

Registering a native build records the `NitroUIFramework.id` its artifact
carries. A deploy compares it with the ID the current sources compile: when they
match, the update carries app bytecode for that framework, which patches from
the built-in bundle as React Native's does. When they differ, as after the app
first imports framework code the store build left out, or when no registered
build recorded one, the update carries standalone bytecode and downloads close
to its full size. A build of the same scope with another framework rejects app
bytecode at start and keeps the bundle it runs.
