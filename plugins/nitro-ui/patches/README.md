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

## `nitro-ui-cli-0.3.0.patch`

Images in an update, [margelo/nitro-ui#1120](https://github.com/margelo/nitro-ui/pull/1120): `nitro-ui bundle
--bundle-assets-dir <directory>`.

## Not patched

An update compiling against the store build's static framework needs Nitro UI
to expose that framework's identity, such as the companion bundler API returning
the Static Hermes framework ID proposed in
[margelo/nitro-ui#1027](https://github.com/margelo/nitro-ui/issues/1027). The
store build stays Nitro UI's default Release output, and an update carries
standalone bytecode, so the first update after a store build downloads close to
its full size, images included.

Until then, the Nitro UI E2E suite skips the three store install scenarios that
patch from the built-in bundle (`needsNitroUIStoreBuildPatchBase` in
`e2e/mobile/scenarios.e2e.ts`). Remove that set once an update compiles against
the store build, so they pass as they do for React Native.
