---
"@hot-updater/nitro-ui": minor
"@hot-updater/native-core": patch
---

Connect a Nitro UI app with one line per platform, as in React Native: return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS and `HotUpdater.bundle(this)` from `releaseBundleFile()` on Android, then pass the server to `HotUpdater.init({ baseURL, requestHeaders })` in JavaScript. The SDK creates the process's client from the native build settings, confirms each launch when a scene shows its main window, and runs the previous bundle in the same process when a new one throws while it starts.

The bundled Nitro UI runtime patch now matches the change proposed to Nitro UI, so a host written for 1.2.0-rc.65 needs edits when it updates:

- Copy the new runtime patch over the one in your `patches/` directory with the copy step in the Nitro UI setup guide, run `bun install`, and commit the patch and lockfile. The Android host doesn't compile with the old patch.
- Return `HotUpdater.bundle()` from `releaseBundleURL()` on iOS. On Android, return `HotUpdater.bundle(this)` from `releaseBundleFile()`; it returns null for the embedded bundle.
- Remove overrides of `shouldRetryReleaseBundle`, `didMountRootWindow` (iOS) and `onReleaseWindowShown` (Android); the SDK handles them.
- Replace `startsRuntimeAtLaunch` and `startRuntime()` with the deferred start in the iOS setup guide.

A host that registers its own `HotUpdaterClient` with `HotUpdaterBridge.configure` keeps doing so.
