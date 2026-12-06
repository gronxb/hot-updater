---
"hot-updater": patch
"@hot-updater/cli-tools": patch
"@hot-updater/android-helper": patch
"@hot-updater/react-native": patch
"@hot-updater/expo": patch
"@hot-updater/rock": patch
---

Read build-adapter declarations from each package's root `metadata.json` instead of a custom `package.json` field. The CLI uses the packaged JSON without requiring a new package export. Existing adapter names and fingerprint fallbacks still work, and native build and runtime dependency wiring is unchanged.
