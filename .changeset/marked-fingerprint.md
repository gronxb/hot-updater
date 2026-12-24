---
"hot-updater": patch
"@hot-updater/protocol": patch
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

`native-build import` no longer fails with `AMBIGUOUS_FINGERPRINT` when a library in the app, such as BouncyCastle, contains SHA-256 strings of its own. The native SDK now marks the fingerprint it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.
