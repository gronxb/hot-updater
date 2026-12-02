---
"@hot-updater/react-native": patch
---

A native build never launches a stored OTA bundle older than the bundle it embeds (#2053). With the `appVersion` strategy, a build installed over another of the same app version, such as a TestFlight or Play update that only raises the build number, kept running the previous build's downloaded bundle even when the new build's own JavaScript was newer, and disabling that bundle's release could not roll the device back. On its first start, a build now discards stored bundles older than its embedded one and starts from the embedded bundle; a stored bundle newer than the embedded one is kept. The fix is native, so it reaches devices with the next native build.
