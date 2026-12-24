---
"hot-updater": patch
"@hot-updater/protocol": patch
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
---

`native-build import` no longer fails with `AMBIGUOUS_MIN_BUNDLE_ID`, or on iOS takes the wrong ID, when a library in the app contains UUIDv7 strings of its own. The native SDK now marks the MIN_BUNDLE_ID it compiles into the app, on Android and iOS, and import reads the marked one. Rebuild the native app with this version for import to find it; a build from an earlier version is read as before.
