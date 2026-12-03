---
"@hot-updater/nitro-ui": minor
"@hot-updater/native-core": patch
---

Connect a Nitro UI app with one line per platform, as in React Native: return `HotUpdater.bundleURL()` from `releaseBundleURL()` on iOS and `HotUpdater.getJSBundleFile(this) ?: super.releaseBundleFile()` from `releaseBundleFile()` on Android, then pass the server to `HotUpdater.init({ baseURL, requestHeaders })` in JavaScript. The SDK creates the process's client from the native build settings, confirms each launch when Nitro UI shows its window, and retries once with the previous bundle when a new one fails to start. Update the bundled Nitro UI runtime patch. Hosts that register their own `HotUpdaterClient` keep working.
