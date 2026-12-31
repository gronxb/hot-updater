---
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

An install hashes each file it keeps once, on Android and iOS. A file it copies from an installed bundle, takes from the app, or patches is checked as it is written, and not again. Android no longer hashes the whole bundle again after moving it into place.
