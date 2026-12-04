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

Images in an update, the runtime half of the `feat/bundle-assets-dir` proposal:

- `Sources/NitroUIRuntimeCxx/JSRuntime.cpp` and
  `android/src/main/cpp/AndroidRuntime.cpp`: set `__nitroUIBundlePath` before
  evaluating a bundle file.

## `nitro-ui-bundler-0.3.0.patch`

Images in an update, the `feat/bundle-assets-dir` proposal: `bundleAssetsDirectory`
writes each imported bitmap to `<directory>/<name>.<format>`, and the image module
loads the native resource when the app has it, otherwise the file in `assets/`
beside `__nitroUIBundlePath`.

## `nitro-ui-cli-0.3.0.patch`

Images in an update, the `feat/bundle-assets-dir` proposal: `nitro-ui bundle
--bundle-assets-dir <directory>`.

## Not patched

An update compiling against the store build's static framework needs Nitro UI
to expose that framework's identity, such as the companion bundler API returning
the Static Hermes framework ID proposed in
[margelo/nitro-ui#1027](https://github.com/margelo/nitro-ui/issues/1027). The
store build stays Nitro UI's default Release output, and an update carries
standalone bytecode, so the first update after a store build downloads close to
its full size, images included.

The E2E scenario `store-install-patches-from-built-in` expects that for Nitro UI:
no patch from the built-in bundle, and the first update downloads whole
(`patchesBuiltIn` in `e2e/shared/scenarios/store-install-patches-from-built-in.ts`).
Once an update compiles against the store build, remove that branch so Nitro UI
passes the patch path React Native does.
