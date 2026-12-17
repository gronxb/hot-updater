---
"@hot-updater/protocol": patch
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
"@hot-updater/test-utils": patch
---

Fix 1-hop selection idempotency when migrating a bare bundle (`activeReleaseId === null`) while a newer Release promotes or reuses an older `bundleId`, across TypeScript, Android, and iOS.
