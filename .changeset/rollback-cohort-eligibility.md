---
"@hot-updater/protocol": patch
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
"@hot-updater/test-utils": patch
---

When the active Release is disabled, a device now rolls back only to an older Release its cohort is eligible for. Before, a device could roll back onto a Release that targets another cohort (for example a canary-only Release), then roll back a second time on the next check because that Release was not eligible as its current one. If no older Release is eligible, the device falls back to the built-in bundle as before.
