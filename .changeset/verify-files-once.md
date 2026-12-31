---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

An install verifies each file once, on Android and iOS. A file it reuses from an installed bundle is hashed once instead of before and after the copy.
