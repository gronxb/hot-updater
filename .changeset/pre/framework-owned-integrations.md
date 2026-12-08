---
"hot-updater": minor
"@hot-updater/cli-tools": minor
"@hot-updater/plugin-core": minor
"@hot-updater/protocol": minor
"@hot-updater/server": minor
"@hot-updater/native-core": minor
"@hot-updater/react-native": minor
"@hot-updater/nitro-ui": minor
"@hot-updater/expo": minor
"@hot-updater/rock": minor
"@hot-updater/apple-helper": patch
"@hot-updater/android-helper": patch
"@hot-updater/test-utils": minor
"@hot-updater/plugin-insights": patch
"@hot-updater/plugin-remote-config": patch
---

Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.
